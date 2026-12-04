// 쌓아 두고 다시 보기: Leitner deck. Pure — `today` (local YYYY-MM-DD) is always injected.
export const INTERVALS = [1, 3, 7, 14, 30];
export const DECK_KEY = 'ttak.v3.deck';

export function emptyDeck() { return { v: 1, cards: {} }; }

export function cardId(course, week, q) {
  const s = `${String(course ?? '').trim()}\u0001${week}\u0001${String(q ?? '').trim()}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}

export function loadDeck(raw) {
  try {
    const d = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!d || d.v !== 1 || !d.cards || typeof d.cards !== 'object' || Array.isArray(d.cards)) return emptyDeck();
    const cards = {};
    for (const [id, c] of Object.entries(d.cards)) {
      if (c && typeof c === 'object' && typeof c.q === 'string' && c.q && typeof c.due === 'string') {
        cards[id] = { ...c, id, week: Number(c.week) || 1, course: String(c.course || ''), slide: Number.isFinite(+c.slide) && c.slide !== null && c.slide !== '' ? +c.slide : null, box: Math.min(5, Math.max(1, Number(c.box) || 1)), seen: Number(c.seen) || 0, log: Array.isArray(c.log) ? c.log : [] };
      }
    }
    return { v: 1, cards };
  } catch { return emptyDeck(); }
}

export function addDays(ymd, n) {
  const [y, m, d] = ymd.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear().toString().padStart(4, '0')}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`;
}

export function localYmd(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** Returns a new deck. New cards are due the day after they are added. */
export function addQuiz(deck, { course, week, quiz, demo = false, today }) {
  const cards = { ...deck.cards };
  const t = today || localYmd();
  let added = 0;
  const keep = new Set();
  for (const it of quiz || []) {
    const q = it.question ?? it.q;
    if (q) keep.add(cardId(course, week, q));
  }
  if (keep.size) for (const [id, c] of Object.entries(cards)) if (String(c.course || '') === String(course || '') && c.week === (Number(week) || 1) && c.seen === 0 && !keep.has(id)) delete cards[id];
  for (const it of quiz || []) {
    const q = it.question ?? it.q;
    if (!q) continue;
    const id = cardId(course, week, q);
    if (cards[id]) continue;
    cards[id] = { id, course, week: Number(week), slide: it.slide ?? null, q, a: it.answer ?? it.a ?? '', demo: !!demo, box: 1, due: addDays(t, 1), seen: 0, log: [] };
    added++;
  }
  if (added && !demo) for (const [id, c] of Object.entries(cards)) if (c.demo) delete cards[id];
  return { v: 1, cards };
}

export function grade(card, g, today) {
  let box = card.box, days;
  if (g === 'o') { box = Math.min(5, card.box + 1); days = INTERVALS[card.box - 1]; }
  else if (g === 't') { days = Math.max(1, Math.floor(INTERVALS[card.box - 1] / 2)); }
  else { box = 1; days = 1; g = 'x'; }
  return { ...card, box, due: addDays(today, days), seen: (card.seen || 0) + 1, log: [...(card.log || []), [today, g]] };
}

const byBoxThenId = (a, b) => a.box - b.box || a.week - b.week || (a.slide ?? 0) - (b.slide ?? 0) || (a.id < b.id ? -1 : 1);

export function dueCards(deck, today, { course } = {}) {
  return Object.values(deck.cards).filter((c) => c.due <= today && (course == null || c.course === course)).sort(byBoxThenId);
}

export function lastIsX(c) { const l = c.log && c.log[c.log.length - 1]; return !!l && l[1] === 'x'; }

export function examCards(deck, { course, fromWeek, toWeek }) {
  return Object.values(deck.cards).filter((c) => c.course === course && c.week >= fromWeek && c.week <= toWeek);
}

export function examSet(deck, { course, fromWeek, toWeek, limit = 30 }) {
  return examCards(deck, { course, fromWeek, toWeek })
    .sort((a, b) => (lastIsX(b) - lastIsX(a)) || byBoxThenId(a, b))
    .slice(0, limit);
}

export function stats(deck, today) {
  const cards = Object.values(deck.cards);
  const by = new Map();
  const first = { o: 0, t: 0, x: 0 };
  for (const c of cards) {
    const e = by.get(c.course) || { course: c.course, weeks: [], total: 0 };
    if (!e.weeks.includes(c.week)) e.weeks.push(c.week);
    e.total++;
    by.set(c.course, e);
    const f = c.log && c.log[0];
    if (f && f[1] in first) first[f[1]]++;
  }
  const courses = [...by.values()].map((e) => ({ ...e, weeks: e.weeks.sort((a, b) => a - b) }));
  return { total: cards.length, due: cards.filter((c) => c.due <= today).length, courses, first };
}
