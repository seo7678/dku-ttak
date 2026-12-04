// Session snapshot logic (pure; storage is injected through an adapter {get,put,del}).
export const KEY = 'current';
export const VERSION = 1;
const DAY = 86400000;

export async function saveSnapshot(adapter, snap) {
  try {
    await adapter.put(KEY, snap);
    return { saved: true };
  } catch {
    return { saved: false };
  }
}

export async function loadResumable(adapter, now, maxAgeDays = 7) {
  let snap;
  try { snap = await adapter.get(KEY); } catch { return null; }
  if (snap == null) return null;
  const ok = snap && typeof snap === 'object' && snap.v === VERSION
    && snap.slides && snap.slides.blob
    && typeof snap.savedAt === 'number' && now - snap.savedAt <= maxAgeDays * DAY;
  if (ok) return snap;
  try { await adapter.del(KEY); } catch { /* ignore */ }
  return null;
}

export function describe(snap) {
  const c = (snap && snap.counts) || {};
  const d = new Date(snap && snap.savedAt);
  const date = isNaN(d) ? '' : `${d.getMonth() + 1}월 ${d.getDate()}일`;
  const course = String((snap && snap.course) || '').trim() || '과목 미정';
  return `하던 작업이 남아 있어요 — ${course} ${snap && snap.week}주차 · 교안 ${c.pages || 0}쪽 · 필기 ${c.noteLines || 0}줄 (${date})`;
}
