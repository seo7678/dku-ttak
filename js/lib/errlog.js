// Pure helpers for the error boundary. No DOM / window access.

/** @returns 'app' | 'ignore' */
export function classifyError({ message, filename, stack } = {}, origin) {
  const msg = String(message || '');
  if (/ResizeObserver loop/i.test(msg)) return 'ignore';
  const o = origin || '';
  const file = String(filename || '');
  const st = String(stack || '');
  if (!o) return 'ignore';
  if (file) return file.startsWith(o) ? 'app' : 'ignore';
  if (st.includes(o)) return 'app';
  // Code typed in the devtools console has no file and an <anonymous> stack; extensions always show their scheme.
  if (/<anonymous>/.test(st) && !st.includes('-extension://')) return 'app';
  return 'ignore';
}

/** Returns a new list with e appended, keeping only the last `max`. */
export function pushError(list, e, max = 20) {
  return [...(Array.isArray(list) ? list : []), e].slice(-max);
}

/** Plain text for 「진단 정보 복사」. */
export function formatDiagnostics({ errors = [], checks = [], env = {} } = {}) {
  const out = ['[환경]'];
  for (const [k, v] of Object.entries(env)) out.push(`${k}: ${v}`);
  out.push('', '[자가 점검]');
  if (!checks.length) out.push('(실행 안 함)');
  for (const c of checks) out.push(`${c.ok === true ? 'OK  ' : c.ok === false ? 'FAIL' : '--  '} ${c.id} ${c.label || ''}${c.detail ? ' — ' + c.detail : ''}`);
  out.push('', `[오류 ${errors.length}건]`);
  if (!errors.length) out.push('(없음)');
  for (const e of errors) out.push(`${e.time || ''} ${e.message || ''}${e.filename ? ' @ ' + e.filename + (e.line ? ':' + e.line : '') : ''}${e.stack ? '\n' + e.stack : ''}`);
  return out.join('\n');
}
