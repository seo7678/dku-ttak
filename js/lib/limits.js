// Size limits that keep the page responsive. Pure.
export const MAX_NOTES_BYTES = 512 * 1024;
export const NOTES_TOO_BIG = '필기 파일이 너무 커요(최대 500KB). 필요한 주차 부분만 남겨서 다시 넣어 주세요.';
export const DOM_LIST_CAP = 50;

export const notesBytes = (text) => new TextEncoder().encode(String(text ?? '')).length;
export const notesTooLarge = (text) => String(text ?? '').length > MAX_NOTES_BYTES / 3 && notesBytes(text) > MAX_NOTES_BYTES;

/** First `max` items to draw plus how many were left out (data itself is never cut). */
export function capList(items, max = DOM_LIST_CAP) {
  return { shown: items.slice(0, max), rest: Math.max(0, items.length - max) };
}
