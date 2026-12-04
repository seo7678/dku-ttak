// In-browser self-check: runs the real pipeline/verifier on the shipped demo and reports pass/fail.
// Pure: everything is injected, no DOM/window at import time.
import { normalizeGuide } from './reply.js';

const LABELS = {
  'progress-demo': '예시 수업의 진도선이 8쪽으로 나오는지',
  'preview-line': '"다음 시간" 예고가 진도선을 옮기지 않는지',
  'bad-cite': '없는 근거 번호(n99)를 잡아내는지',
  'untaught-drop': '안 배운 9쪽 내용을 빼는지',
  'demo-clean': '예시 복습 노트가 그대로 통과하는지',
};

export function runSelfChecks({ demo, demoGuide, pipeline, verifyGuide } = {}) {
  const results = [];
  const add = (id, fn) => {
    let ok = null;
    let detail = '';
    try {
      const r = fn();
      ok = r.ok;
      detail = r.detail || '';
    } catch (e) {
      ok = false;
      detail = `오류: ${e && e.message ? e.message : e}`;
    }
    results.push({ id, label: LABELS[id], ok, detail });
  };
  const ready = demo && pipeline?.analyzeLecture;
  const analyze = (notesText) => pipeline.analyzeLecture({ slidesText: demo.slidesText, notesText, ink: null });
  const verifyReady = ready && demoGuide && verifyGuide;
  const verify = (rawGuide) => {
    const a = analyze(demo.notesText);
    const v = verifyGuide(normalizeGuide(rawGuide), { slides: a.slides, notes: a.notes.items, progress: a.coverage.progress, coverage: a.coverage });
    return { v, a };
  };
  const clone = () => JSON.parse(JSON.stringify(demoGuide));
  const run = (id, cond, fn) => (cond ? add(id, fn) : results.push({ id, label: LABELS[id], ok: null, detail: '입력이 없어 건너뛰었어요' }));

  run('progress-demo', ready, () => {
    const p = analyze(demo.notesText).coverage.progress;
    return { ok: p === 8, detail: `진도선 ${p}` };
  });
  run('preview-line', ready, () => {
    const p = analyze(`${demo.notesText}\np.9\n다음 시간: 뉴턴-랩슨법의 수렴, 2차 수렴, 유효숫자 두 배\n`).coverage.progress;
    return { ok: p === 8, detail: `진도선 ${p}` };
  });
  run('bad-cite', verifyReady, () => {
    // Try note statements until one has no fuzzy-match rescue; the check is about the citation, not luck.
    const base = clone();
    let last = '';
    for (let si = 0; si < base.slides.length; si++) {
      const arr = base.slides[si].notes || [];
      for (let ni = 0; ni < arr.length; ni++) {
        const g = clone();
        g.slides[si].notes[ni].refs = ['n99'];
        const { v } = verify(g);
        const down = v.slides.flatMap((s) => [...s.summary, ...s.notes, ...s.emphasis, ...s.pitfalls]).filter((x) => x.check === 'downgraded');
        last = `내려간 문장 ${down.length}개`;
        if (down.length === 1 && v.stats.downgraded === 1) {
          const target = v.slides.find((s) => s.slide === base.slides[si].slide)?.notes[ni];
          return { ok: target?.check === 'downgraded', detail: last };
        }
        if (down.length === 0) return { ok: false, detail: last };
      }
    }
    return { ok: false, detail: last || '필기 문장이 없어요' };
  });
  run('untaught-drop', verifyReady, () => {
    const g = clone();
    g.slides.push({ slide: 9, title: '2차 수렴', summary: [{ text: '2차 수렴: 유효숫자 자릿수가 반복마다 두 배', source: '교안', refs: ['P9'] }], notes: [], emphasis: [], pitfalls: [] });
    const { v } = verify(g);
    const ok = !v.slides.some((s) => s.slide === 9) && v.stats.droppedSlides.includes(9);
    return { ok, detail: `뺀 쪽: ${v.stats.droppedSlides.join(', ') || '없음'}` };
  });
  run('demo-clean', verifyReady, () => {
    const { v } = verify(clone());
    return { ok: v.stats.downgraded === 0, detail: `내려간 문장 ${v.stats.downgraded}개` };
  });
  return results;
}

const OPTS = { expectedInputs: [{ type: 'text', languages: ['ko'] }], expectedOutputs: [{ type: 'text', languages: ['ko'] }] };

/** Availability only. Never calls create() — that can start a multi-GB model download. */
export async function probeBuiltinAI(g = globalThis) {
  try {
    const LM = g.LanguageModel;
    if (!LM || typeof LM.availability !== 'function') return 'none';
    const r = await LM.availability(OPTS);
    return typeof r === 'string' ? r : 'error';
  } catch {
    return 'error';
  }
}
