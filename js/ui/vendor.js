// Pinned third-party code, bundled under vendor/ (works offline): pdf.js (PDF text + page images for ink detection)
// and qrcode-generator (발표 모드 QR).

export const PDFJS_VERSION = '4.10.38';
const PDF_BASE = new URL('../../vendor/pdfjs/', import.meta.url).href;
const QR_URL = new URL('../../vendor/qrcode/qrcode.js', import.meta.url).href;
const QR_SRI = 'sha384-8FWZA6BGMXhsfO+BLtrJK0We6gg5o1JyO8xQm6peWDEUs17ACA5ziE/NIAkl9z2k';

let pdfPromise;
export function loadPdfjs() {
  pdfPromise ||= import(PDF_BASE + 'build/pdf.min.mjs').then((lib) => {
    lib.GlobalWorkerOptions.workerSrc = PDF_BASE + 'build/pdf.worker.min.mjs';
    return lib;
  });
  pdfPromise.catch(() => {
    pdfPromise = null;
  });
  return pdfPromise;
}

/** Open a PDF File with pdf.js. Fails loudly (instead of hanging) if the worker cannot start. */
export async function openDoc(file) {
  const lib = await loadPdfjs();
  const data = file instanceof Uint8Array ? file : new Uint8Array(await file.arrayBuffer());
  const task = lib.getDocument({
    data,
    isEvalSupported: false,
    cMapUrl: PDF_BASE + 'cmaps/',
    cMapPacked: true,
    standardFontDataUrl: PDF_BASE + 'standard_fonts/',
  });
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      task.destroy();
      pdfPromise = null;
      reject(new Error('PDF 처리기가 응답하지 않아요'));
    }, 45000);
  });
  return Promise.race([task.promise, timeout]).finally(() => clearTimeout(timer));
}

async function paintPage(page, viewport, width, height, signal, transform = null) {
  signal?.throwIfAborted();
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  try {
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    const task = page.render({ canvasContext: ctx, viewport, transform });
    const stop = () => task.cancel();
    signal?.addEventListener('abort', stop, { once: true });
    try { await task.promise; } finally { signal?.removeEventListener('abort', stop); }
    signal?.throwIfAborted();
    return c;
  } catch (err) {
    c.width = c.height = 1;
    throw err;
  }
}

/** Render one page onto a white canvas `width` px wide (height from the page ratio, or forced to `height`). */
async function renderPage(page, width, height, signal) {
  const base = page.getViewport({ scale: 1 });
  const vp = page.getViewport({ scale: width / base.width });
  const c = await paintPage(page, vp, Math.round(vp.width), Math.round(vp.height), signal);
  if (!height || height === c.height) return c;
  // Annotated exports sometimes have a slightly different page box: resample to the clean page's size.
  const out = document.createElement('canvas');
  out.width = c.width;
  out.height = height;
  const octx = out.getContext('2d', { willReadFrequently: true });
  octx.fillStyle = '#ffffff';
  octx.fillRect(0, 0, out.width, out.height);
  octx.drawImage(c, 0, 0, out.width, out.height);
  return out;
}

/**
 * Per-page grayscale renders (Uint8Array, 0..255) for ink detection.
 * @param {File} file
 * @param {{width?:number, sizes?:{width:number,height:number}[], onProgress?:(i:number,n:number)=>void}} [o]
 *   sizes: force page i to this size (used to match the annotated deck to the clean deck pixel for pixel)
 */
export async function renderGrayPages(file, { width = 320, sizes = null, onProgress } = {}) {
  const doc = await openDoc(file);
  const out = [];
  try {
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const target = sizes?.[i - 1];
      const c = await renderPage(page, target ? target.width : width, target ? target.height : null);
      const { data } = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height);
      const gray = new Uint8Array(c.width * c.height);
      for (let k = 0, p = 0; k < gray.length; k++, p += 4) gray[k] = (data[p] * 299 + data[p + 1] * 587 + data[p + 2] * 114) / 1000;
      out.push({ gray, width: c.width, height: c.height });
      page.cleanup();
      onProgress?.(i, doc.numPages);
    }
  } finally {
    await doc.destroy();
  }
  return out;
}

// Only discard large, exactly opaque-white outer margins. Scan strips rather than
// copying a second full-size bitmap. Even a single faint pixel expands the box.
function detailBox(c) {
  const { width: w, height: h } = c;
  const ctx = c.getContext('2d');
  let left = w, right = 0, top = h, bottom = 0;
  for (let y = 0; y < h; y += 128) {
    const { data } = ctx.getImageData(0, y, w, Math.min(128, h - y));
    const pixels = new Uint32Array(data.buffer, data.byteOffset, data.byteLength / 4);
    for (let i = 0; i < pixels.length; i++) {
      if (pixels[i] === 0xffffffff) continue;
      const x = i % w, row = y + Math.floor(i / w);
      left = Math.min(left, x);
      right = Math.max(right, x + 1);
      top = Math.min(top, row);
      bottom = row + 1;
    }
    if (right && (right - left) * (bottom - top) > w * h * .6) return null;
  }
  if (!right) return null;
  const pad = Math.ceil(Math.min(w, h) * .02);
  const x = Math.max(0, left - pad), y = Math.max(0, top - pad);
  return { x, y, width: Math.min(w, right + pad) - x, height: Math.min(h, bottom + pad) - y };
}

// Round dimensions outward, including on rotated pages. Leave one row/column of
// headroom for rounding within the 6.4 MP budget.
function fitScale({ width, height }, maxWidth) {
  return Math.min(maxWidth / width, 3072 / height, Math.sqrt(6390000 / (width * height)));
}

async function renderEnhanced(page, signal) {
  const scale = fitScale(page.getViewport({ scale: 1 }), 2160);
  const vp = page.getViewport({ scale });
  const full = await paintPage(page, vp, Math.min(2160, Math.ceil(vp.width)), Math.min(3072, Math.ceil(vp.height)), signal);
  let box;
  try {
    box = detailBox(full);
  } catch (err) {
    full.width = full.height = 1;
    throw err;
  }
  const zoom = box && Math.min(2, fitScale(box, 2880));
  if (!box || zoom < 1.2) return full;
  full.width = full.height = 1;
  // Repaint the same PDF page at the new scale, not an enlarged JPEG. Canvas
  // clipping removes only the verified margins; there is no inset or duplication.
  return paintPage(page, page.getViewport({ scale: scale * zoom }),
    Math.ceil(box.width * zoom), Math.ceil(box.height * zoom), signal,
    [1, 0, 0, 1, -box.x * zoom, -box.y * zoom]);
}

function encodePage(c, quality, limit, enhance, signal) {
  let data;
  for (const q of enhance ? [.93, .85, .76, .66] : [quality, .80, .70, .60]) {
    signal?.throwIfAborted();
    data = c.toDataURL('image/jpeg', q).split(',')[1];
    if (!data || data.length <= limit) return data;
  }
  if (!enhance) return null;
  // No further PDF renders for unusually noisy scans. Resize from the source.
  const smaller = document.createElement('canvas');
  try {
    let factor = 1;
    for (let i = 0; i < 3; i++) {
      signal?.throwIfAborted();
      factor *= Math.min(.85, .9 * Math.sqrt(limit / data.length));
      smaller.width = Math.max(1, Math.floor(c.width * factor));
      smaller.height = Math.max(1, Math.floor(c.height * factor));
      const ctx = smaller.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(c, 0, 0, smaller.width, smaller.height);
      data = smaller.toDataURL('image/jpeg', .72).split(',')[1];
      if (!data || data.length <= limit) return data;
    }
    return null;
  } finally {
    smaller.width = smaller.height = 1;
  }
}

/** One JPEG per selected original. A supplied pdfDoc remains caller-owned. */
export async function renderJpegPages(file, pageNumbers, { width = 1024, quality = 0.82, maxEncoded = Infinity, onProgress, signal, pdfDoc, enhance = false } = {}) {
  signal?.throwIfAborted();
  const doc = pdfDoc ?? await openDoc(file);
  const limit = enhance ? Math.min(maxEncoded, 2 * 1024 * 1024) : maxEncoded;
  const out = [];
  try {
    const want = pageNumbers.filter((p) => p >= 1 && p <= doc.numPages);
    for (const [k, p] of want.entries()) {
      signal?.throwIfAborted();
      const page = await doc.getPage(p);
      let c;
      try {
        signal?.throwIfAborted();
        if (enhance) {
          c = await renderEnhanced(page, signal);
        } else {
          const size = page.getViewport({ scale: 1 });
          const target = Number.isFinite(maxEncoded) ? Math.min(width, Math.ceil(2400 * size.width / size.height)) : width;
          c = await renderPage(page, target, null, signal);
        }
        const data = encodePage(c, quality, limit, enhance, signal);
        if (!data || data.length > limit) throw Error(`${p}쪽 이미지를 준비하지 못했어요. 다른 쪽에 섞거나 빼지 않고 멈췄어요.`);
        out.push({ page: p, mimeType: 'image/jpeg', data });
      } finally {
        if (c) c.width = c.height = 1;
        page.cleanup();
      }
      onProgress?.(k + 1, want.length);
    }
  } finally {
    if (!pdfDoc) await doc.destroy();
  }
  return out;
}

/** Extract per-page text. Items on the same line are joined without inserting spaces inside Korean words. */
export async function extractPdfPages(file, onProgress, { marks, signal, pdfDoc } = {}) {
  signal?.throwIfAborted();
  const doc = pdfDoc ?? await openDoc(file);
  const pages = [];
  try {
    for (let i = 1; i <= doc.numPages; i++) {
      signal?.throwIfAborted();
      const page = await doc.getPage(i);
      try {
        signal?.throwIfAborted();
        const tc = await page.getTextContent();
        signal?.throwIfAborted();
        pages.push(pageText(tc));
        if (marks) {
          let mark = '';
          try { mark = await pageMark(page); } catch { /* optional hint */ }
          signal?.throwIfAborted();
          marks.push(mark);
        }
        onProgress?.(i, doc.numPages);
      } finally {
        page.cleanup();
      }
    }
    return pages;
  } finally {
    if (!pdfDoc) await doc.destroy();
  }
}

function pageText(tc) {
    let out = '';
    let lastY = null;
    let lastEnd = null;
    for (const it of tc.items) {
      if (!('str' in it)) continue;
      const x = it.transform[4];
      const y = it.transform[5];
      const size = Math.hypot(it.transform[2], it.transform[3]) || 10;
      if (lastY !== null && Math.abs(y - lastY) > size * 0.6) out += '\n';
      else if (lastEnd !== null && x - lastEnd > size * 0.18 && !out.endsWith(' ') && !out.endsWith('\n')) out += ' ';
      out += it.str;
      if (it.hasEOL) {
        out += '\n';
        lastY = null;
        lastEnd = null;
      } else {
        lastY = y;
        lastEnd = x + (it.width || 0);
      }
    }
    return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/ {2,}/g, ' ').trim();
}

// Native annotations are useful evidence. Flattened paths are only a weak hint:
// a diagram can have many curves too. Neither establishes attendance or authorship.
async function pageMark(page) {
  const annotations = await page.getAnnotations({ intent: 'display' });
  if (annotations.some(a => ['Ink', 'Highlight', 'Underline', 'FreeText'].includes(a.subtype))) return 'annotation';
  const { OPS } = await loadPdfjs();
  const { fnArray, argsArray } = await page.getOperatorList();
  let strokes = 0, curves = 0;
  for (let j = 0; j < fnArray.length; j++) {
    if (fnArray[j] !== OPS.constructPath || ![OPS.stroke, OPS.closeStroke].includes(fnArray[j + 1])) continue;
    const path = argsArray[j]?.[0];
    if (!path?.length || path.length < 3) continue;
    strokes++;
    if (path.length >= 8) curves++;
  }
  return strokes >= 5 && curves >= 3 ? 'paths' : '';
}

let qrPromise;
function loadQrLib() {
  if (globalThis.qrcode) return Promise.resolve(globalThis.qrcode);
  qrPromise ||= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = QR_URL;
    s.integrity = QR_SRI;
    s.crossOrigin = 'anonymous';
    s.onload = () => (globalThis.qrcode ? resolve(globalThis.qrcode) : reject(new Error('qrcode missing')));
    s.onerror = () => {
      qrPromise = null;
      reject(new Error('QR 라이브러리를 불러오지 못했어요'));
    };
    document.head.append(s);
  });
  return qrPromise;
}

/** Build an <svg> QR code for text using DOM APIs (no innerHTML). */
export async function qrSvg(text) {
  const qrcode = await loadQrLib();
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const margin = 2;
  const size = n + margin * 2;
  const NS = 'http://www.w3.org/2000/svg';
  const el = document.createElementNS(NS, 'svg');
  el.setAttribute('viewBox', `0 0 ${size} ${size}`);
  el.setAttribute('shape-rendering', 'crispEdges');
  el.setAttribute('aria-hidden', 'true');
  const bg = document.createElementNS(NS, 'rect');
  bg.setAttribute('width', size);
  bg.setAttribute('height', size);
  bg.setAttribute('fill', '#ffffff');
  el.append(bg);
  let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + margin} ${r + margin}h1v1h-1z`;
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', d);
  path.setAttribute('fill', '#202020');
  el.append(path);
  return el;
}
