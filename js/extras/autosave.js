import { saveSnapshot, loadResumable, KEY } from '../lib/session.js';
import { idbAdapter } from './idb.js';

const AUTOSAVE_DEFAULT = true;
const $ = (id) => document.getElementById(id);

function describeSnap(snap) {
  const c = (snap && snap.counts) || {};
  const d = new Date(snap && snap.savedAt);
  const date = isNaN(d) ? '' : ` (${d.getMonth() + 1}월 ${d.getDate()}일)`;
  const course = String((snap && snap.course) || '').trim() || '이름 없는 수업';
  const week = Number(snap && snap.week);
  const name = week > 0 ? `${course} ${week}주차` : course;
  const lines = Number(c.noteLines) || 0;
  let note;
  if (lines > 0) note = `필기 ${lines}줄`;
  else if (snap && snap.ink) note = snap.inkKind === 'pan' ? '교수님 판서본 PDF' : '필기한 교안 PDF';
  else note = '필기 없음';
  return `하던 작업이 남아 있어요 — ${name} · ${c.pages ? `교안 ${c.pages}쪽 · ` : ''}${note}${date}`;
}

export function mount() {
  try {
    const box = $('x-resume');
    if (!box || !AUTOSAVE_DEFAULT || typeof indexedDB === 'undefined') return;
    let progress = null, total = 0, timer = null, restoring = false, pendingProgress = null;
    let applyingSnapshot = false;

    const lines = () => ($('notes').value || '').split('\n').filter((l) => l.trim()).length;
    const kind = () => (document.querySelector('input[name="ink-kind"]:checked') || {}).value || 'mine';
    const fileOf = (id) => { const f = $(id) && $(id).files && $(id).files[0]; return f ? { name: f.name, blob: f } : null; };

    async function save() {
      try {
        if (restoring || $('tab-pdf').getAttribute('aria-selected') !== 'true') return;
        const slides = fileOf('pdf-file');
        if (!slides) return; // demo path / nothing chosen: never save
        const ink = fileOf('ink-file');
                await saveSnapshot(idbAdapter, {
          v: 1, savedAt: Date.now(),
          course: $('course').value, week: $('week').value, inkKind: kind(),
          notesText: $('notes').value, slides, ink, progress, singleInk: $('single-ink').checked,
          counts: { pages: total, noteLines: lines() },
        });
      } catch (e) { void e }
    }
    const later = () => { clearTimeout(timer); timer = setTimeout(save, 800); };

    function resetPending() {
      clearTimeout(timer);
      progress = pendingProgress = null;
      total = 0;
      restoring = false;
    }
    document.addEventListener('ttak:input-reset', resetPending);
    document.addEventListener('change', (e) => {
      const id = e.target?.id;
      if (!['pdf-file', 'ink-file', 'notes-file'].includes(id)) return;
      if (id !== 'notes-file' && !applyingSnapshot) resetPending();
      later();
    }, true);
    document.addEventListener('change', (e) => { if (e.target?.name === 'ink-kind' || e.target?.id === 'single-ink') later(); }, true);
    for (const id of ['notes', 'course', 'week']) document.addEventListener('input', (e) => { if (e.target && e.target.id === id) later(); }, true);
    document.addEventListener('input', (e) => {
      if (e.target && e.target.id === 'progress-range' && !restoring) { progress = Number(e.target.value); later(); }
    }, true);

    const applyProgress = () => {
      if (pendingProgress == null) return;
      const want = pendingProgress;
      pendingProgress = null; restoring = false; progress = want;
      const r = $('progress-range');
      r.value = String(want);
      r.dispatchEvent(new Event('input', { bubbles: true }));
      r.dispatchEvent(new Event('change', { bubbles: true }));
    };
    // analysis ("진도 찾기") resizes the slider; ttak:ready only comes later. Whichever is first.
    try {
      new MutationObserver(() => {
        if (pendingProgress != null) setTimeout(applyProgress, 0);
      }).observe($('progress-range'), { attributes: true, attributeFilter: ['max'] });
    } catch { /* ignore */ }

    let handledReady = null;
    const onReady = (e) => {
      try {
        if (e.detail && e.detail === handledReady) return;
        handledReady = e.detail;
        const d = e.detail || {};
        if (typeof d.total === 'number') total = d.total;
        if (pendingProgress != null) { applyProgress(); return; }
        if (restoring) return;
        if (typeof d.progress === 'number') progress = d.progress;
        later();
      } catch { /* ignore */ }
    };
    document.addEventListener('ttak:ready', onReady);
    document.addEventListener('ttak:wipe', async () => {
      try {
        clearTimeout(timer); pendingProgress = null;
        await idbAdapter.del(KEY);
      } catch { /* ignore */ }
      box.hidden = true; box.replaceChildren();
    });

    function setFile(id, f) {
      const dt = new DataTransfer();
      dt.items.add(new File([f.blob], f.name, { type: f.blob.type || 'application/pdf' }));
      const el = $(id);
      el.files = dt.files;
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
    function setVal(id, v) {
      const el = $(id);
      el.value = v;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }

    function restore(s) {
      restoring = true;
      pendingProgress = typeof s.progress === 'number' ? s.progress : null;
      setVal('course', s.course || '');
      setVal('week', s.week || '1');
      const radio = document.querySelector(`input[name="ink-kind"][value="${s.inkKind}"]`);
      if (radio) { radio.checked = true; radio.dispatchEvent(new Event('change', { bubbles: true })); }
      setVal('notes', s.notesText || '');
      $('notes-status').textContent = '';
      applyingSnapshot = true;
      try {
        $('tab-pdf').click();
        setFile('pdf-file', s.slides);
        if (s.ink) setFile('ink-file', s.ink);
        else {
          $('ink-file').value = '';
          $('ink-file').dispatchEvent(new Event('change', {bubbles:true}));
        }
        $('single-ink').checked = !!s.singleInk;
        $('single-ink').dispatchEvent(new Event('change', {bubbles:true}));
      } finally { applyingSnapshot = false; }
      setTimeout(() => { restoring = false; }, 15000); // 진도를 누르지 않아도 이후 편집은 저장한다.
    }

    function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; }
    function btn(text, cls) { const b = el('button', cls, text); b.type = 'button'; return b; }

    loadResumable(idbAdapter, Date.now()).then((snap) => {
      if (!snap) return;
      const panel = el('div', 'x-panel');
      panel.append(el('p', 'x-panel__title', describeSnap(snap)));
      panel.append(el('p', 'x-hint', '마지막 PDF 입력은 이 브라우저에서 7일간 이어서 열 수 있어요. 만료되면 다음 실행 때 지워요. 같이 쓰는 컴퓨터라면 「지우기」를 누르세요.'));
      const acts = el('div', 'x-actions');
      const go = btn('이어서 하기', 'btn btn--primary btn--small');
      const del = btn('지우기', 'btn btn--ghost btn--small');
      go.addEventListener('click', () => {
        try {
          restore(snap);
          panel.replaceChildren(el('p', 'x-hint', '이전 작업을 불러왔어요.'));
        } catch (err) { restoring = false; console.warn('resume failed', err); }
      });
      del.addEventListener('click', async () => {
        try { await idbAdapter.del(KEY); } catch { /* ignore */ }
        box.hidden = true; box.replaceChildren();
      });
      acts.append(go, del);
      panel.append(acts);
      box.replaceChildren(panel);
      box.hidden = false;
    }).catch(() => {});
    const lr = window.__ttakLast && window.__ttakLast.ready;
    if (lr) onReady({ detail: lr });
  } catch (e) { console.warn('autosave failed', e); }
}
