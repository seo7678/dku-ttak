const MODELS = ['deepseek-v4.1-flash', 'deepseek-v4-pro'];
let conversation;
const CANCELED = '요청을 취소했어요.';
const INVALID_REPLY = 'OpenCode 응답을 읽을 수 없어요. 잠시 뒤 다시 시도해 주세요.';

function statusMessage(status) {
  switch (status) {
    case 400: return 'OpenCode 요청을 처리할 수 없어요. 선택한 모델과 입력 내용을 확인해 주세요.';
    case 401: return 'OpenCode API 키를 확인해 주세요.';
    case 402: return '선택한 OpenCode 경로의 요금제와 사용 가능한 잔액을 확인해 주세요.';
    case 403: return 'OpenCode 접근 권한과 워크스페이스의 모델·지역 설정을 확인해 주세요.';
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
  if (!['http:', 'https:'].includes(location?.protocol) || !['localhost', '127.0.0.1'].includes(location.hostname)) {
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
    response = await fetchImpl(new URL('/api/opencode', location.origin).href, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key,
        ...(route === 'go' ? {'X-OpenCode-Session': conversation ||= crypto.randomUUID()} : {}) },
      body: JSON.stringify({ route, model, prompt }),
      signal,
      redirect: 'error',
      mode: 'same-origin',
      credentials: 'omit',
      cache: 'no-store',
    });
  } catch (err) {
    if (signal?.aborted || err?.name === 'AbortError') throw new Error(CANCELED);
    throw new Error('로컬 앱에 연결할 수 없어요. 앱이 실행 중인지 확인해 주세요.');
  }

  if (signal?.aborted) throw new Error(CANCELED);
  if (!response || typeof response.ok !== 'boolean') throw new Error(INVALID_REPLY);
  if (!response.ok) throw new Error(statusMessage(response.status));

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
