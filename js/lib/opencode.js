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
    case 504: return 'OpenCode 응답 시간이 초과됐어요. 잠시 뒤 다시 시도해 주세요.';
    default: return status >= 500 ? 'OpenCode 서버에 문제가 생겼어요. 잠시 뒤 다시 시도해 주세요.' : 'OpenCode 요청에 실패했어요.';
  }
}

export async function generateWithOpenCode({apiKey, model = 'deepseek-v4.1-flash', route = 'console', prompt, signal, fetchImpl = globalThis.fetch} = {}) {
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

  let response;
  try {
    response = await fetchImpl(goRelay || new URL('/api/opencode', location.origin).href, {
      method: 'POST',
      headers: !goRelay && hostedConsole ? {'Content-Type':'application/json','X-Study-Client':'hosted-web','X-Study-API-Key':key} : { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key,
        ...(route === 'go' ? {'X-OpenCode-Session': conversation ||= crypto.randomUUID()} : {}) },
      body: JSON.stringify({ route, model, prompt }),
      signal,
      redirect: 'error',
      mode: goRelay ? 'cors' : 'same-origin',
      credentials: !goRelay && hostedConsole ? 'same-origin' : 'omit',
      cache: 'no-store',
    });
  } catch (err) {
    if (signal?.aborted || err?.name === 'AbortError') throw new Error(CANCELED);
    const target = goRelay ? '네트워크 연결' : hostedConsole ? '웹 로그인과 네트워크' : '이 PC의 로컬 서버';
    throw Object.assign(new Error(`${target}를 확인하세요. 이미 보낸 요청은 사용량에 포함될 수 있어요.`), {uncertain:true});
  }

  if (signal?.aborted) throw new Error(CANCELED);
  if (!response || typeof response.ok !== 'boolean') throw new Error(INVALID_REPLY);
  if (!response.ok) {
    const message = hostedConsole && response.status===401 ? '웹 로그인과 OpenCode API 키를 확인하세요. 자동으로 재전송하지 않아요.' : statusMessage(response.status);
    throw Object.assign(new Error(message), {status:response.status, uncertain:[408,504].includes(response.status)});
  }

  let body;
  try {
    body = await response.json();
  } catch (err) {
    if (signal?.aborted || err?.name === 'AbortError') throw new Error(CANCELED);
    throw new Error(INVALID_REPLY);
  }
  if (signal?.aborted) throw new Error(CANCELED);
  if (body?.error !== undefined || typeof body?.text !== 'string' || !body.text.trim() || body.model !== model) {
    throw new Error(INVALID_REPLY);
  }
  return { text: body.text, model: body.model };
}
