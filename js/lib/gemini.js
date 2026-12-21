// Gemini REST call straight from the browser with the user's own key (BYOK). fetch is injectable for tests.
// Optional images: pages of an annotated deck, each preceded by a text label such as "ink-p5" so the model can cite it.

import { pacificReset } from './retry.js';

export const DEFAULT_MODEL = 'gemini-3.6-flash';
export const FALLBACK_MODELS = ['gemini-3.1-flash-lite', 'gemini-flash-latest'];
const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models/';

export class GeminiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'GeminiError';
    this.status = status;
  }
}

/** 429 본문의 QuotaFailure·RetryInfo에서 하루 한도 여부와 권장 대기 시간을 읽는다. */
export function geminiQuota(body) {
  const details = Array.isArray(body?.error?.details) ? body.error.details : [];
  const ids = details.flatMap(d => (Array.isArray(d?.violations) ? d.violations : []).map(v => `${v?.quotaId || ''} ${v?.quotaMetric || ''}`)).join(' ');
  const delay = details.map(d => d?.retryDelay).find(v => typeof v === 'string');
  const seconds = delay && /^\d+(\.\d+)?s$/.test(delay) ? parseFloat(delay) : NaN;
  const out = {};
  if (/PerDay/i.test(ids)) out.quota = 'day';
  else if (/PerMinute/i.test(ids) || Number.isFinite(seconds)) out.quota = 'minute';
  if (Number.isFinite(seconds)) out.retryAfterMs = Math.round(seconds * 1000);
  if (/free_tier|FreeTier/i.test(ids)) out.freeTier = true;
  return out;
}

export function friendlyGeminiError(status, apiMessage = '', quota = {}) {
  const m = String(apiMessage);
  if (status === 429 && quota.quota === 'day') return `오늘 쓸 수 있는 Gemini${quota.freeTier ? ' 무료' : ''} 요청을 다 썼어요(하루 한도). ${pacificReset().label}에 다시 채워져요. 다른 모델로 전환하지 않았어요.`;
  if (status === 429 && quota.quota === 'minute') return `Gemini${quota.freeTier ? ' 무료' : ''} 분당 한도에 걸렸어요(429). 잠시 기다린 뒤 이어서 보낼 수 있어요.`;
  if (status === 400 && /api key/i.test(m)) return '키가 올바르지 않아요. Google AI Studio에서 복사한 키 전체를 붙여넣었는지 확인해 주세요.';
  if (status === 413) return '보내는 내용이 너무 커요 (413). 선택한 쪽 수를 줄여 다시 시도해 주세요.';
  if (status === 400) {
    return '요청을 처리하지 못했어요 (400). 모델 이름이 맞는지 확인하거나 잠시 뒤 다시 시도해 주세요.';
  }
  if (status === 401 || status === 403) return '이 키로는 사용할 수 없어요 (권한 없음). 키가 비활성화되었거나 API가 꺼져 있을 수 있어요.';
  if (status === 404) return `모델을 찾지 못했어요 (404). 모델 이름을 확인해 주세요. 기본 모델은 ${DEFAULT_MODEL}이에요.`;
  if (status === 429) return '사용량 한도에 걸렸어요 (429). 잠시 뒤 다시 시도해 주세요. 다른 모델로 전환하지 않았어요.';
  if (status === 503) return `Gemini 서버가 지금 붐벼요 (503). 무료 등급은 사용자가 몰리는 시간에 자주 생겨요.`;
  if (status === 504) return 'Gemini 서버가 시간 안에 답하지 못했어요 (504).';
  if (status >= 500) return `Gemini 서버 오류 (${status}). 잠시 뒤 다시 시도해 주세요.`;
  return `Gemini 요청이 실패했어요 (${status}). 연결 설정을 확인한 뒤 다시 시도해 주세요.`;
}

/** Request parts: the prompt, then for each image a label part and an inline JPEG/PNG part. */
export function buildParts(prompt, images = []) {
  const parts = [{ text: prompt }];
  for (const im of images) {
    if (im.label) parts.push({ text: im.label });
    parts.push({ inline_data: { mime_type: im.mimeType || 'image/jpeg', data: im.data } });
  }
  return parts;
}

export function geminiEfforts(model) {
  if (['gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'].includes(model)) return ['minimal','low','medium','high'];
  if (model === 'gemini-3.8-flash') return ['low','medium','high'];
  return [];
}

/** Gemini 3 이상은 생각하는 모델이다. 이 모델에만 생각 요약을 요청해 긴 추론 중에도 진행 신호를 받는다. */
const thinkingModel = (id) => geminiEfforts(id).length > 0 || /^gemini-(3|4)/.test(id);
const CUT = 'Gemini 응답이 끝까지 도착하지 않았어요. 중간에 받은 답은 사용하지 않았어요.';

// alt=sse 스트림: 줄마다 `data: {GenerateContentResponse}`. 생각 요약과 본문 조각이 올 때마다 진행을 알린다.
async function readEvents(res, onActivity, signal) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  const chunks = [];
  let buffer = '', thought = 0, written = 0;
  const take = (line) => {
    if (!line.startsWith('data:')) return;
    const raw = line.slice(5).trim();
    if (!raw || raw === '[DONE]') return;
    const chunk = JSON.parse(raw);
    if (chunk?.error) {
      const status = Number(chunk.error.code) || 500;
      throw Object.assign(new GeminiError(friendlyGeminiError(status, chunk.error.message), status), { uncertain: true });
    }
    chunks.push(chunk);
    for (const p of chunk?.candidates?.[0]?.content?.parts || []) {
      if (typeof p?.text !== 'string') continue;
      if (p.thought === true) thought += p.text.length; else written += p.text.length;
    }
    onActivity?.(written ? 'writing' : 'processing', written || thought);
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (signal?.aborted) throw new GeminiError('요청을 취소했어요.', 0);
      if (done) break;
      const lines = (buffer + decoder.decode(value, { stream: true })).split(/\r?\n/);
      buffer = lines.pop();
      lines.forEach(take);
    }
    take(buffer + decoder.decode());
  } catch (e) {
    if (signal?.aborted) throw new GeminiError('요청을 취소했어요.', 0);
    if (e instanceof GeminiError) throw e;
    throw Object.assign(new GeminiError(e instanceof SyntaxError ? CUT : 'Gemini 응답이 중간에 끊겼어요. 네트워크 연결을 확인하세요.', 0), { uncertain: true, network: !(e instanceof SyntaxError) });
  } finally {
    reader.cancel().catch(() => {});
  }
  return chunks;
}

export async function generateWithGemini({ apiKey, model = DEFAULT_MODEL, effort = '', prompt, images = [], fetchImpl = globalThis.fetch, signal, onActivity }) {
  if (!apiKey) throw new GeminiError('Gemini API 키를 먼저 넣어 주세요.', 0);
  const id = String(model || DEFAULT_MODEL).trim().replace(/^models\//, '');
  if (!/^[\w.\-]+$/.test(id)) throw new GeminiError('모델 이름에 쓸 수 없는 글자가 있어요.', 0);
  const generationConfig = { responseMimeType: 'application/json' };
  if (effort && !geminiEfforts(id).includes(effort)) throw new GeminiError('이 모델에서 사용할 수 없는 추론 수준이에요.', 0);
  if (effort || thinkingModel(id)) {
    generationConfig.thinkingConfig = { ...(effort ? { thinkingLevel: effort.toUpperCase() } : {}), ...(thinkingModel(id) ? { includeThoughts: true } : {}) };
  }
  let res;
  try {
    res = await fetchImpl(`${ENDPOINT}${encodeURIComponent(id)}:streamGenerateContent?alt=sse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: buildParts(prompt, images) }],
        generationConfig,
      }),
      redirect: 'error', credentials: 'omit', cache: 'no-store',
      signal,
    });
  } catch (e) {
    if (e?.name === 'AbortError') throw new GeminiError('요청을 취소했어요.', 0);
    throw Object.assign(new GeminiError('네트워크 연결을 확인해 주세요. 이미 보낸 요청은 사용량에 포함될 수 있어요.', 0), {uncertain:true, network:true});
  }
  if (!res.ok) {
    // 스트림 요청의 오류 본문은 JSON, JSON 배열, `data: {...}` 가운데 하나로 온다.
    let body = null;
    try {
      if (typeof res.text === 'function') {
        const raw = (await res.text()).replace(/^\s*data:\s*/gm, '').trim();
        body = JSON.parse(raw.startsWith('[') || raw.startsWith('{') ? raw : `[${raw.split(/\n\s*\n/).join(',')}]`);
      } else body = await res.json();
      if (Array.isArray(body)) body = body.find(x => x?.error) || body[0];
    } catch { /* non-JSON error body */ }
    // 진단용: 사용자 문구에는 영어 원문을 넣지 않고 콘솔에만 남긴다(키는 남기지 않는다).
    globalThis.console?.warn?.('[gemini]', res.status, body?.error?.status || '', String(body?.error?.message || '').slice(0, 200));
    const quota = res.status === 429 ? geminiQuota(body) : {};
    const after = Number(res.headers?.get?.('Retry-After'));
    if (res.status === 429 && !quota.retryAfterMs && Number.isFinite(after) && after > 0) quota.retryAfterMs = after * 1000;
    throw Object.assign(new GeminiError(friendlyGeminiError(res.status, body?.error?.message, quota), res.status), quota, res.status >= 500 ? { uncertain: true } : {});
  }
  const streaming = /event-stream/i.test(res.headers?.get?.('Content-Type') || '') && typeof res.body?.getReader === 'function';
  let chunks;
  if (streaming) chunks = await readEvents(res, onActivity, signal);
  else {
    try { chunks = [await res.json()].flat(); } catch { throw Object.assign(new GeminiError(CUT, 0), { uncertain: true }); }
  }
  const parts = chunks.flatMap(c => c?.candidates?.[0]?.content?.parts || []);
  const finish = chunks.map(c => c?.candidates?.[0]?.finishReason).filter(Boolean).at(-1);
  const blocked = chunks.map(c => c?.promptFeedback?.blockReason).find(Boolean);
  if (finish && finish !== 'STOP') {
    throw Object.assign(new GeminiError(finish === 'MAX_TOKENS' ? 'Gemini 응답이 중간에 끊겼어요. 범위를 줄여 다시 시도해 주세요.' : 'Gemini가 답변을 완성하지 못했어요. 입력을 확인해 주세요.', res.status), finish === 'MAX_TOKENS' ? { reason: 'length' } : {});
  }
  const text = parts.filter(p => p?.thought !== true && typeof p?.text === 'string').map(p => p.text).join('');
  if (!text) {
    throw new GeminiError(`Gemini가 내용을 돌려주지 않았어요 (${finish || blocked ? '답변이 막혔어요' : '빈 응답'}).`, res.status);
  }
  // 스트림이 마지막 조각(finishReason) 없이 닫히면 잘린 JSON일 수 있어 쓰지 않는다.
  if (streaming && !finish) throw Object.assign(new GeminiError(CUT, 0), { uncertain: true });
  return text;
}

/** Saved model ids from old app versions (gemini-1.x / 2.x are retired for new users) fall back to the default. */
export function currentModel(saved) {
  const v = String(saved || '').trim();
  return !v || /^gemini-(1\.|2\.)/.test(v) || v === 'gemini-3.5-flash' ? DEFAULT_MODEL : v;
}

/** True when trying another model could help: model missing (404), server trouble (>=500) or timeout (-1). */
export function shouldFallBack(err) {
  return err instanceof GeminiError && (err.status === 404 || err.status >= 500 || err.status === -1);
}

/** Try `model`, then each fallback. Each try has its own timeout. Resolves { text, model }. */
export async function generateWithFallback({ model = DEFAULT_MODEL, fallbacks = FALLBACK_MODELS, perTryMs = 90000, signal, onTry, ...rest }) {
  const first = String(model || DEFAULT_MODEL).trim().replace(/^models\//, '');
  const ids = [first, ...fallbacks.filter((f) => f !== first)];
  let lastErr;
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    if (signal?.aborted) throw lastErr || new GeminiError('요청을 취소했어요.', 0);
    if (onTry) onTry(id, i, first);
    const ctl = new AbortController();
    let timedOut = false;
    const onOuter = () => ctl.abort();
    signal?.addEventListener('abort', onOuter, { once: true });
    const timer = setTimeout(() => {
      timedOut = true;
      ctl.abort();
    }, perTryMs);
    try {
      const text = await generateWithGemini({ ...rest, model: id, signal: ctl.signal });
      return { text, model: id };
    } catch (e) {
      if (signal?.aborted) throw e;
      lastErr = timedOut ? new GeminiError(`${id} 응답이 너무 늦어요.`, -1) : e;
      if (!shouldFallBack(lastErr)) throw lastErr;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onOuter);
    }
  }
  throw lastErr;
}
