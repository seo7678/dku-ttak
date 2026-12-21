// 묶음 하나의 자동 재요청. 끊김·서버 오류·분당 한도만 같은 쪽을 다시 보낸다.
// 키·권한·요청 형식 오류, 사용자의 중단, 하루 한도, 답이 길어 잘린 경우는 다시 보내지 않는다.
// 태블릿 Wi-Fi에서 첫 두 번이 연결 오류로 끊기고 세 번째에 성공한 실제 사례(2026-12-21)가 있어 3번까지 다시 보낸다.
export const MAX_RETRIES = 3;
const BACKOFF = [5000, 15000, 30000];
const LIMIT_BACKOFF = [20000, 40000, 60000];
const LONGEST_WAIT = 65000;
const NEVER = new Set([400, 401, 402, 403, 404, 413]);

/** 다시 보내기까지 기다릴 ms. 다시 보내지 않으면 null. attempt는 이미 실패한 횟수 - 1. */
export function retryDelay(err, attempt, max = MAX_RETRIES) {
  if (!err || attempt >= max) return null;
  if (err.quota === 'day' || NEVER.has(err.status)) return null;
  if (err.reason === 'length' || err.reason === 'model') return null;
  if (err.status === 429) {
    const wait = Number.isFinite(err.retryAfterMs) && err.retryAfterMs > 0 ? err.retryAfterMs + 1000 : LIMIT_BACKOFF[attempt] ?? LIMIT_BACKOFF.at(-1);
    return wait <= LONGEST_WAIT ? Math.max(1000, Math.round(wait)) : null;
  }
  if (err.status >= 500 || err.status === 408 || err.uncertain || err.stalled) return BACKOFF[attempt] ?? BACKOFF.at(-1);
  return null;
}

function pause(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new DOMException('aborted', 'AbortError'));
    const done = () => { clearTimeout(timer); signal?.removeEventListener('abort', stop); };
    const stop = () => { done(); reject(signal.reason ?? new DOMException('aborted', 'AbortError')); };
    const timer = setTimeout(() => { done(); resolve(); }, ms);
    signal?.addEventListener('abort', stop, { once: true });
  });
}

/** sendOnce(attempt)를 실패 종류에 따라 최대 max번 더 부른다. 마지막 오류에는 retries(다시 보낸 횟수)를 붙인다. */
export async function sendWithRetry(sendOnce, { signal, max = MAX_RETRIES, onWait = () => {}, sleep = pause } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await sendOnce(attempt);
    } catch (err) {
      if (signal?.aborted) throw err;
      const wait = retryDelay(err, attempt, max);
      if (err && typeof err === 'object') err.retries = attempt;
      if (wait == null) throw err;
      onWait({ attempt: attempt + 1, max, waitMs: wait, error: err });
      await sleep(wait, signal);
    }
  }
}

/** 태평양 시간 자정(Gemini 하루 한도 초기화)까지 남은 ms와 이 기기 시각 "HH:MM". */
export function pacificReset(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour12: false,
    hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(now).map(p => [p.type, p.value]));
  const passed = (Number(parts.hour) % 24) * 3600 + Number(parts.minute) * 60 + Number(parts.second);
  const ms = (86400 - passed) * 1000 - now.getMilliseconds();
  const at = new Date(now.getTime() + ms);
  const time = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
  return { ms, at, label: at.toDateString() === now.toDateString() ? `오늘 ${time}` : `내일 ${time}` };
}
