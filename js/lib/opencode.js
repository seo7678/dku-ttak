const MODELS = ['deepseek-v4.1-flash', 'deepseek-v4-pro'];
// Only an authenticated deployment adds this marker to its HTML. The gateway verifies every POST.
export const hostedConsole = globalThis.location?.protocol === 'https:' && globalThis.document?.documentElement?.dataset.opencodeGateway === 'console';
// 공개 주소는 OpenCode Go 중계 Worker를 거친다(OpenCode API가 브라우저 직접 호출을 허용하지 않음). 키는 요청마다 그대로 전달만 한다.
export const RELAY_URL = 'https://ttak-opencode-relay.seo7678.workers.dev/';
export const goRelay = globalThis.location?.origin === 'https://seo7678.github.io' ? RELAY_URL : '';
let conversation;
const CANCELED = '요청을 취소했어요.';
const INVALID_REPLY = 'OpenCode 응답을 읽을 수 없어요. 잠시 뒤 다시 시도해 주세요.';

function statusMessage(status) {
  switch (status) {
    case 400: return 'OpenCode 요청을 처리할 수 없어요. 선택한 모델과 입력 내용을 확인해 주세요.';
    case 401: return 'OpenCode API 키를 확인해 주세요.';
    case 402: return '선택한 OpenCode 경로의 요금제와 사용 가능한 잔액을 확인해 주세요.';
    case 403: return 'DeepSeek 접근 권한과 OpenCode 워크스페이스의 Privacy → Regions 설정을 확인하세요. 다른 경로로 보내지 않았어요.';
    case 404: return 'OpenCode 요청 경로 또는 모델을 찾을 수 없어요.';
    case 413: return '입력이 너무 길어요. 보낼 텍스트를 줄여 주세요.';
    case 429: return 'OpenCode 사용 한도에 도달했어요. 잠시 뒤 다시 시도해 주세요.';
    case 408:
    case 504: return `OpenCode 서버에서 응답 시간 초과를 알렸어요(HTTP ${status}).`;
    default: return status >= 500 ? 'OpenCode 서버에 문제가 생겼어요. 잠시 뒤 다시 시도해 주세요.' : 'OpenCode 요청에 실패했어요.';
  }
}

const PROGRESS = 'application/x-ndjson';
async function readStream(response, onActivity, signal) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', {fatal:true});
  let buffer = '';
  try {
    for (;;) {
      const {done,value} = await reader.read();
      signal?.throwIfAborted();
      if (done) break;
      const lines = (buffer + decoder.decode(value, {stream:true})).split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        if (!line.trim()) continue;
        const part = JSON.parse(line);
        if ('error' in part) {
          const reasons={
            length:'DeepSeek 답이 길어 중간에 잘렸어요. 한 번에 선택하는 쪽 수를 줄여 주세요.',
            model:'선택한 모델과 응답 모델이 달라 사용하지 않았어요. AI 연결에서 모델을 확인하세요.',
            upstream:'OpenCode가 해설 작성 중 오류를 보냈어요. 잠시 후 다시 시도해 주세요.',
            format:INVALID_REPLY,
          };
          if (Object.hasOwn(reasons,part.reason)) throw Object.assign(new Error(reasons[part.reason]), {uncertain:true, reason:part.reason});
          throw Error();
        }
        if ('text' in part) return part;
        if (!['processing','writing'].includes(part.state) || !Number.isSafeInteger(part.chars) || part.chars < 0) throw Error();
        onActivity?.(part.state, part.chars);
      }
    }
  } catch (err) {
    if (signal?.aborted) throw new Error(CANCELED);
    if (err.uncertain) throw err;
  } finally {
    reader.cancel().catch(()=>{});
  }
  throw Object.assign(new Error('DeepSeek 응답이 끝까지 도착하지 않았어요. 중간에 받은 답은 사용하지 않았어요.'), {uncertain:true});
}

export async function generateWithOpenCode({apiKey, model = 'deepseek-v4.1-flash', route = 'console', prompt, images=[], signal, onActivity, fetchImpl = globalThis.fetch} = {}) {
  const location = globalThis.location;
  if (goRelay) route = 'go';
  else if (hostedConsole && route !== 'console') throw new Error('웹에서는 OpenCode Console API만 사용할 수 있어요.');
  if (!goRelay && !hostedConsole && (!['http:', 'https:'].includes(location?.protocol) || !['localhost', '127.0.0.1'].includes(location.hostname))) {
    throw new Error('OpenCode를 사용하려면 localhost 또는 127.0.0.1에서 로컬 학습 앱을 열어 주세요.');
  }

  const key = typeof apiKey === 'string' ? apiKey.trim() : '';
  if (!/^[!-~]+$/.test(key)) throw new Error('OpenCode API 키를 확인해 주세요.');
  if (!MODELS.includes(model)) throw new Error('지원되는 DeepSeek 모델을 선택해 주세요.');
  if (route !== 'console' && route !== 'go') throw new Error('OpenCode 경로를 다시 선택해 주세요.');
  if (typeof prompt !== 'string' || !prompt.trim()) throw new Error('보낼 텍스트를 입력해 주세요.');
  if (signal?.aborted) throw new Error(CANCELED);

  const payload = {route,model,prompt};
  if (images.length) {
    if (!goRelay || model !== 'deepseek-v4.1-flash') throw new Error('그림을 보내려면 OpenCode Go의 V4.1 Flash를 선택하세요.');
    if (images.length>3) throw new Error('이미지는 한 묶음에 세 쪽까지 보낼 수 있어요.');
    payload.images=images.map(({page,mimeType,data})=>{
      if (!Number.isSafeInteger(page) || page<1 || mimeType!=='image/jpeg' || !data?.startsWith('/9j/')) throw new Error('교안 이미지를 확인하지 못해 전송을 멈췄어요.');
      if (data.length>2*1024*1024) throw new Error(`${page}쪽 이미지가 너무 커서 보내지 못했어요.`);
      return {page,data};
    });
  }
  let response;
  try {
    response = await fetchImpl(goRelay || new URL('/api/opencode', location.origin).href, {
      method: 'POST',
      headers: !goRelay && hostedConsole ? {'Content-Type':'application/json','X-Study-Client':'hosted-web','X-Study-API-Key':key} : { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key,
        ...(goRelay ? {Accept:PROGRESS} : {}),
        ...(route === 'go' ? {'X-OpenCode-Session': conversation ||= crypto.randomUUID()} : {}) },
      body: JSON.stringify(payload),
      signal,
      redirect: 'error',
      mode: goRelay ? 'cors' : 'same-origin',
      credentials: !goRelay && hostedConsole ? 'same-origin' : 'omit',
      cache: 'no-store',
    });
  } catch (err) {
    if (signal?.aborted || err?.name === 'AbortError') throw new Error(CANCELED);
    const target = goRelay ? '네트워크 연결을' : hostedConsole ? '웹 로그인과 네트워크를' : '이 PC의 로컬 서버를';
    throw Object.assign(new Error(`${target} 확인하세요. 이미 보낸 요청은 사용량에 포함될 수 있어요.`), {uncertain:true, network:true});
  }

  if (signal?.aborted) throw new Error(CANCELED);
  if (!response || typeof response.ok !== 'boolean') throw new Error(INVALID_REPLY);
  if (!response.ok) {
    const message = hostedConsole && response.status===401 ? '웹 로그인과 OpenCode API 키를 확인하세요. 자동으로 재전송하지 않아요.' : statusMessage(response.status);
    const after = Number(response.headers?.get?.('Retry-After'));
    throw Object.assign(new Error(message), {status:response.status, uncertain:[408,504].includes(response.status),
      ...(response.status===429 && Number.isFinite(after) && after>0 ? {retryAfterMs:after*1000} : {})});
  }

  let body;
  try {
    const streaming = goRelay && response.headers?.get('Content-Type')?.startsWith(PROGRESS);
    body = streaming ? await readStream(response, onActivity, signal) : await response.json();
  } catch (err) {
    if (signal?.aborted || err?.name === 'AbortError') throw new Error(CANCELED);
    if (err.uncertain) throw err;
    throw new Error(INVALID_REPLY);
  }
  if (signal?.aborted) throw new Error(CANCELED);
  if (body?.error !== undefined || typeof body?.text !== 'string' || !body.text.trim() || body.model !== model) {
    throw new Error(INVALID_REPLY);
  }
  return { text: body.text, model: body.model };
}
