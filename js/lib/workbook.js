// Original page extraction and admission checks.
const list = x => Array.isArray(x) ? x : [];
const plain = x => typeof x === 'string' ? x.trim() : '';
const positive = n => Number.isFinite(n) && n > 0;
const pageId = n => Number.isSafeInteger(n) && n > 0;
const cleanLine = line => oneLine(line).replace(/[\u0000-\u001f\u007f]/g, '');
// Generated teacher quotations and forecasts are not source evidence. Reasoning
// questions about a physical result (the app's 예측 type) remain eligible.
const lectureClaim = /(?:교수님?|강사|선생님).{0,35}(?:말씀|말했|강조|설명했|언급|하셨|하실|하신)|(?:출제|시험에\s*(?:나올|나온|나오))|다음\s*(?:수업|강의).{0,25}(?:배울|배운|다룰|다룬)/u;
const oneLine = s => plain(s).replace(/\s+/gu, ' ');
function ids(values) {
  if (values == null) return null;
  if (!Array.isArray(values) && !(values instanceof Set)) throw Error('쪽 번호 목록이 필요합니다.');
  const set = new Set(values);
  if (![...set].every(pageId)) throw Error('범위의 쪽 번호를 확인해 주세요.');
  return set;
}
function refPage(ref) {
  const match = /^(?:P|ink-p|pan-p)(\d+)$/u.exec(ref);
  return match ? Number(match[1]) : null;
}
// Select before invoking the renderer. Slide indices are not physical PDF numbers.
export function workbookScope(doc, { includedPages, excludedPages } = {}) {
  if (!Number.isSafeInteger(doc?.progress) || doc.progress < 0) throw Error('확정한 진도선이 필요합니다.');
  const include = ids(includedPages ?? doc.scopeIndices);
  const exclude = new Set([...(ids(doc.excludedPages) || []), ...(ids(excludedPages) || [])]);
  const slides = list(doc.slides).filter(s => pageId(s?.slide) && s.slide <= doc.progress &&
    !s.excluded && !exclude.has(s.slide) && (!include || include.has(s.slide))).sort((a,b) => a.slide-b.slide);
  const selected = new Set(slides.map(s=>s.slide));
  if (!slides.length) throw Error('인쇄 범위에 교안 쪽이 없습니다.');
  if (selected.size !== slides.length) throw Error('교안 쪽 번호가 중복됩니다.');
  const notes = new Map();
  for (const s of slides) {
    const local = Array.isArray(s.localNoteIds) ? s.localNoteIds : list(s.evidence).filter(e=>e?.origin==='typed').map(e=>e.id);
    for (const ref of local) if (/^n\d+$/u.test(ref)) notes.set(ref,s.slide);
  }
  const owner = ref => refPage(ref) ?? notes.get(ref);
  const allowedRefs = refs => Array.isArray(refs) && refs.every(ref=>selected.has(owner(ref)));
  const questions = [];
  for (const q of list(doc.questions)) {
    if (!q || !plain(q.question) || !plain(q.answer) || q.excluded || lectureClaim.test(q.question+' '+q.answer)) continue;
    const refs = list(q.refs);
    const n = q.slide ?? owner(refs[0]);
    if (!selected.has(n) || !allowedRefs(refs) || (refs.length && !refs.some(r=>owner(r)===n))) continue;
    questions.push({ ...q, slide:n });
  }
  return {slides,questions,allowedRefs,notes};
}

/** Capture the displayed PDF page including embedded ink/highlight annotations. */
export async function captureWorkbookPage(page, {width=1600, kind='base', ocr, signal}={}) {
  signal?.throwIfAborted();
  if (!positive(width)) throw Error('원본 이미지 너비가 올바르지 않습니다.');
  const size = page.getViewport({scale:1});
  const viewport = page.getViewport({scale:width/size.width});
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  signal?.throwIfAborted();
  const task=page.render({canvasContext:canvas.getContext('2d'),viewport,background:'#fff',annotationMode:1});
  const cancel=()=>task.cancel();signal?.addEventListener('abort',cancel,{once:true});
  try {
    try {await task.promise;} finally {signal?.removeEventListener('abort',cancel);}
    signal?.throwIfAborted();
    const textContent=await page.getTextContent();
    signal?.throwIfAborted();
    return {canvas,viewport,textContent,kind,ocr,pageNumber:page.pageNumber};
  } catch(error) {
    canvas.width=canvas.height=1;
    signal?.throwIfAborted();
    throw error;
  }
}

function guideEntry(slide,scope){
  const entry={kind:'slide',label:'원본',refs:['P'+slide.slide]};
  if(slide.nonContent==='pending')return {...entry,lead:'해설 보류',text:'근거가 분명한 핵심 해설을 받지 못해 이 쪽은 교안과 필기 칸만 실었습니다. 웹에서 보류한 쪽만 다시 만들 수 있습니다.'};
  if(slide.nonContent==='unreadable')return {...entry,lead:'판독 불가',text:'내용을 판독할 수 없어 해설을 덧붙이지 않았습니다. 위 원본을 직접 확인하세요.'};
  const pages=scope.slides??[slide],index=pages.findIndex(s=>s.slide===slide.slide);
  const range=pages.length===1 ? `${slide.slide}쪽` : `첫 쪽 ${pages[0].slide}쪽 · 마지막 쪽 ${pages.at(-1).slide}쪽`;
  return {...entry,lead:'선택 범위',text:`${range} · 선택한 ${pages.length}쪽 중 ${index+1}번째입니다. 위쪽의 p. 번호는 원본 교안의 쪽수입니다.`};
}

// Give the panel to the actual class materials first. Keep explanatory prose distinct.
export function materials(slide,scope) {
  if(['cover','divider','unreadable','pending'].includes(slide.nonContent))return {brief:[guideEntry(slide,scope)],more:[]};
  const entries=[],seen=new Set();
  const labels={slide:'교안',note:'필기',ai:'AI 해설'};
  for (const k of ['summary','notes','pitfalls']) for (const s of list(slide[k])) {
    const text=cleanLine(s.text);
    if (!text || seen.has(text) || lectureClaim.test(text) || s.check==='downgraded' || !scope.allowedRefs(s.refs)) continue;
    const kind=s.source;
    if (!Object.hasOwn(labels,kind)) continue;
    const refs=[...new Set(s.refs)];
    const imageNote=kind==='note' && refs.some(ref=>/^ink-p\d+$/u.test(ref));
    const label=s.check==='unverified'?(imageNote?'필기 판독 · 원본 대조':'원본 대조'):imageNote?'필기 판독 · 대조 필요':labels[kind];
    const lead=cleanLine(s.lead);
    const detail=kind==='ai' && (s.detail || k==='pitfalls' || (!lead && entries.some(e=>e.kind==='ai')));
    entries.push({kind,label,lead:lectureClaim.test(lead)?'':lead,text,refs,detail});seen.add(text);
  }
  const written=entries.find(e=>e.kind==='note');
  const source=entries.find(e=>e.kind==='slide');
  const bridge=entries.find(e=>e.kind==='ai');
  if (!source && !written) {
    const lines=plain(slide.originalText).split('\n').map(cleanLine).filter(s=>s && s.length>2 && !/^week\s*\d/i.test(s));
    entries.unshift({kind:'slide',label:lines.length?'교안 원문':'이미지 원본',text:lines.find(t=>t!==slide.title) || lines[0] || '원본을 그대로 실었습니다. 판독되지 않은 글씨는 옮기지 않았습니다.',refs:['P'+slide.slide]});
  }
  const evidence=entries.filter(e=>e.kind!=='ai');
  const teaching=entries.filter(e=>e.kind==='ai' && (!e.detail || e===bridge));
  // Ensure the source and the first explanation fit before additional evidence.
  const brief=[source || (!written && evidence[0]),written,...teaching].filter(Boolean);
  return {brief,more:entries.filter(e=>!brief.includes(e))};
}

