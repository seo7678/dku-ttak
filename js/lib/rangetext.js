// 진도선 결과 문장 — 순수 함수. 숫자는 모두 입력(전체 쪽수 n, 진도선 p)에서 계산한다.
export function clampProgress(p, n) {
  const v = Math.round(Number(p));
  if (!Number.isFinite(v)) return 0;
  return Math.min(Math.max(v, 0), Math.max(0, n | 0));
}

/** @returns {string[]} 0~2개의 문장 (p=0이면 빈 배열, p=n이면 첫 문장만) */
export function rangeStatement(n, p) {
  const t = Math.max(0, n | 0);
  const q = clampProgress(p, t);
  if (!t || !q) return [];
  const out = [`전체 ${t}쪽 중 1–${q}쪽만 복습해요`];
  if (q < t) out.push(`${q + 1}–${t}쪽은 다음 수업으로 넘겨요`);
  return out;
}
