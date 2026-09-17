// llm-providers.js - 🌐 메인 LLM 제공자 표 (Ollama + 클라우드 API)
//
// 유저 요청: *"메인 LLM을 AI 제공업체의 API로 쓸 수 있게 해줄 수 있어?
//            Vertex나 OpenAI, 앤트로픽, AI Studio, 게이트웨이(버셀) 같은 곳."*
//
// 지금까지 메인 LLM은 **로컬 Ollama 하나**였다. 그래서 4B 모델의 한계가 곧 게임의 한계였고,
// 프롬프트를 고칠 때마다 "이건 4B가 못 따라온다"가 제약이었다 (규칙 44·157·197).
//
// ── 이 파일의 규칙 ────────────────────────────────────────────
// ⚠️ **아무것도 import하지 않는다.** `ai-service.js`가 이걸 읽는데, 그 파일은 storage를
//    import한다 — 여기서 storage를 import하면 순환이 된다 (card-keywords와 같은 사정).
// ⚠️ 요청 조립(`buildRequest`)과 응답 해석(`extractText`)은 **순수 함수**다. 그래야
//    하네스가 네트워크·API 키 없이 계약을 검사한다 (규칙 153의 주입 패턴과 같은 이유).
//
// ── ⚠️ 브라우저에서 부르는 것에 대해 (정직하게) ───────────────
// 이 게임은 빌드 스텝이 없는 순수 브라우저 앱이다. 그래서 API 키가 **localStorage에 평문으로**
// 저장되고 **요청이 브라우저에서 직접** 나간다. 뜻하는 바:
//   · 키는 이 브라우저를 쓰는 사람에게 노출된다 (NovelAI 키가 이미 그렇다)
//   · 제공자가 CORS를 허용하지 않으면 **브라우저에서는 못 부른다** — 서버가 필요하다
// 각 제공자의 `browserNote`에 아는 만큼 적어 두고, 확인 못 한 것은 **확인 못 했다고** 적는다.

/** JSON 강제가 필요할 때 붙이는 지시 — 네이티브 JSON 모드가 없는 제공자용 */
export const JSON_NUDGE = '\n\n(Output exactly one raw JSON object. No prose, no code fences.)';

/** system 역할 메시지를 하나로 합친다 (제공자마다 두는 자리가 달라서 먼저 분리한다) */
function splitSystem(messages = []) {
  const sys = messages.filter(m => m && m.role === 'system').map(m => m.content).join('\n\n');
  const rest = messages.filter(m => m && m.role !== 'system');
  return { system: sys, rest };
}

/**
 * 🌍 Vertex의 **글로벌** 호스트. 지역 엔드포인트와 달리 지역 접두가 없다
 * (`us-central1-aiplatform…` ↔ `aiplatform…`). 위치도 `locations/global`이어야 짝이 맞는다.
 * 실측(2026-09-14): 목록·생성 GET/POST 모두 브라우저 CORS 통과(가짜 토큰에 401 JSON).
 */
const VERTEX_GLOBAL_HOST = 'https://aiplatform.googleapis.com';

export const LLM_PROVIDERS = {
  // ── 🖥️ 로컬 ────────────────────────────────────────────────
  ollama: {
    label: 'Ollama (로컬)',
    needsKey: false,
    defaultUrl: 'http://127.0.0.1:11434',
    defaultModel: 'hf.co/bartowski/Qwen_Qwen3.5-4B-GGUF:Q4_K_M',
    // 🖥️ 로컬은 getInstalledOllamaModels가 실제 설치 목록을 준다 — 기본 목록은 참고용이다
    models: ['hf.co/bartowski/Qwen_Qwen3.5-4B-GGUF:Q4_K_M', 'qwen3.5:4b', 'qwen2.5:7b', 'qwen2.5:3b'],
    // 🧠 Ollama만 네이티브 thinking 필드(`think`)를 갖는다 (DECISIONS #96)
    supportsThinkFlag: true,
    browserNote: '로컬이라 CORS 문제가 없습니다. 기본값이며 API 키가 필요 없습니다.',
    // ⚠️ Ollama는 기존 경로(callOllamaChat)가 그대로 처리한다 — 모델 자동 대체·think·options가
    //    전부 Ollama 전용이라 공통 조립기로 뭉뚱그리면 그 처리들이 죽는다.
    native: true
  },

  // ── ☁️ OpenAI 호환 ─────────────────────────────────────────
  openai: {
    label: 'OpenAI',
    needsKey: true,
    defaultUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    lister: 'openaiStyle',
    models: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini', 'gpt-4.1', 'o4-mini'],
    keyHint: 'sk-로 시작하는 키',
    browserNote: '브라우저에서 직접 호출됩니다(CORS 허용). 키가 이 브라우저에 평문 저장됩니다.',
    buildRequest({ baseUrl, apiKey, model, messages, temperature, jsonMode, maxTokens }) {
      return {
        url: `${trimSlash(baseUrl)}/chat/completions`,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: {
          model,
          messages,                       // system 메시지를 그대로 둔다 (OpenAI는 messages 안에 넣는다)
          temperature,
          max_tokens: maxTokens,
          ...(jsonMode ? { response_format: { type: 'json_object' } } : {})
        }
      };
    },
    extractText: (data) => (data && data.choices && data.choices[0]
      && data.choices[0].message && data.choices[0].message.content) || ''
  },

  // 🌉 Vercel AI Gateway — OpenAI 호환 규격이라 조립기를 공유한다.
  //    모델 이름에 제공자를 붙인다: "openai/gpt-4o", "anthropic/claude-…"
  gateway: {
    label: 'Vercel AI Gateway',
    needsKey: true,
    defaultUrl: 'https://ai-gateway.vercel.sh/v1',
    defaultModel: 'openai/gpt-4o-mini',
    lister: 'openaiStyle',
    models: ['openai/gpt-4o-mini', 'openai/gpt-4o', 'anthropic/claude-sonnet-4', 'google/gemini-2.0-flash'],
    keyHint: 'AI Gateway API 키',
    // ✅ 실측(2026-09-14): `/v1/chat/completions`에 POST(json+Authorization)가 400 JSON을 돌려줬다
    //    = 브라우저에서 도달한다. 🐛 처음 한 번은 `Failed to fetch`가 나서 "CORS 막힘"으로
    //    적었는데, 다시 재 보니 통과였다 — **일시적 네트워크 오류**였다. 한 번의 실패로
    //    단정하면 안 된다 (이 주석을 남기는 이유다).
    browserNote: '✅ 브라우저에서 직접 호출됩니다(실측 확인). OpenAI 호환 규격이라 모델 이름에 제공자를 붙입니다 — 예: "openai/gpt-4o-mini". 키가 평문 저장됩니다.',
    openaiCompatible: true
  },

  // ── 🅰️ Anthropic ───────────────────────────────────────────
  anthropic: {
    label: 'Anthropic',
    needsKey: true,
    defaultUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-sonnet-5',
    lister: 'anthropic',
    models: ['claude-sonnet-5', 'claude-opus-5', 'claude-haiku-4-5-20251001'],
    keyHint: 'sk-ant-로 시작하는 키',
    browserNote: '브라우저 직접 호출에는 `anthropic-dangerous-direct-browser-access` 헤더가 필요합니다 — 자동으로 붙입니다. 키가 평문 저장됩니다.',
    buildRequest({ baseUrl, apiKey, model, messages, temperature, jsonMode, maxTokens }) {
      // ⚠️ Anthropic은 system을 **메시지가 아니라 최상위 필드**로 받는다.
      //    messages에 role:'system'을 넣으면 400이 난다.
      const { system, rest } = splitSystem(messages);
      const body = {
        model,
        // ⚠️ max_tokens는 **필수**다 (OpenAI와 달리 생략할 수 없다)
        max_tokens: maxTokens,
        temperature,
        messages: rest.map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content }))
      };
      // 네이티브 JSON 모드가 없다 — 지시문으로 유도하고 우리 복구 파서가 받는다
      if (system || jsonMode) body.system = (system || '') + (jsonMode ? JSON_NUDGE : '');
      return {
        url: `${trimSlash(baseUrl)}/messages`,
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
          // 🔓 이 헤더가 없으면 브라우저에서 CORS로 막힌다
          'anthropic-dangerous-direct-browser-access': 'true'
        },
        body
      };
    },
    extractText: (data) => {
      const parts = (data && Array.isArray(data.content)) ? data.content : [];
      return parts.filter(p => p && p.type === 'text').map(p => p.text).join('') || '';
    }
  },

  // ── 🔷 Google ──────────────────────────────────────────────
  aistudio: {
    label: 'Google AI Studio (Gemini)',
    needsKey: true,
    defaultUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.0-flash',
    lister: 'google',
    models: ['gemini-2.0-flash', 'gemini-2.0-flash-lite', 'gemini-1.5-pro', 'gemini-1.5-flash'],
    keyHint: 'AI Studio API 키',
    browserNote: '브라우저에서 직접 호출됩니다. 키가 **URL 질의 문자열**이 아니라 헤더로 나갑니다.',
    buildRequest({ baseUrl, apiKey, model, messages, temperature, jsonMode, maxTokens }) {
      const { system, rest } = splitSystem(messages);
      const body = {
        contents: rest.map(m => ({
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: m.content }]
        })),
        generationConfig: {
          temperature,
          maxOutputTokens: maxTokens,
          // Gemini는 네이티브 JSON 모드가 있다
          ...(jsonMode ? { responseMimeType: 'application/json' } : {})
        }
      };
      if (system) body.systemInstruction = { parts: [{ text: system }] };
      return {
        url: `${trimSlash(baseUrl)}/models/${model}:generateContent`,
        // ⚠️ 키를 쿼리스트링(?key=)에 넣지 않는다 — URL은 로그·히스토리에 남는다.
        //    헤더 방식(x-goog-api-key)을 쓴다.
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body
      };
    },
    extractText: (data) => {
      const c = data && data.candidates && data.candidates[0];
      const parts = (c && c.content && Array.isArray(c.content.parts)) ? c.content.parts : [];
      return parts.map(p => (p && p.text) || '').join('') || '';
    }
  },

  vertex: {
    label: 'Vertex AI (Google Cloud)',
    needsKey: true,
    // 지역·프로젝트가 URL에 들어가므로 유저가 통째로 적는다.
    // 🌍 기본 위치는 **global**이다 (DECISIONS #170) — 지역 엔드포인트는 그 지역에 배치된
    //    모델만 받고, 신형 Gemini는 한동안 global에만 올라온다. global은 호스트에 지역
    //    접두가 **없다**(`aiplatform.googleapis.com`). 지역을 쓰고 싶으면 유저가 고치면 된다.
    defaultUrl: `${VERTEX_GLOBAL_HOST}/v1/projects/PROJECT/locations/global/publishers/google`,
    defaultModel: 'gemini-2.0-flash',
    lister: 'vertex',
    models: ['gemini-2.0-flash', 'gemini-1.5-pro', 'gemini-1.5-flash'],
    keyHint: '서비스 계정 JSON 전체를 붙여 넣거나, 액세스 토큰(gcloud auth print-access-token)을 붙여 넣으세요',
    // ✅ 실측(2026-09-14): Vertex API와 구글 토큰 엔드포인트 모두 브라우저 CORS를 **통과**했다.
    //    그래서 서비스 계정 JSON → JWT 서명 → 토큰 교환까지 서버 없이 된다 (gcp-auth.js).
    // 🔴 다만 개인키가 브라우저에 남는다 — API 키보다 훨씬 위험하다는 점을 반드시 말한다.
    browserNote: '✅ 브라우저에서 직접 호출됩니다(실측 확인). **서비스 계정 JSON**을 붙여 넣으면 액세스 토큰을 자동으로 받아 갱신합니다. 🔴 그 JSON에는 **개인키**가 들어 있고 이 브라우저에 평문으로 남습니다 — API 키보다 위험합니다. 최소 권한(Vertex AI User) 계정만 쓰고 공용 PC에는 넣지 마세요. 부담되면 1시간짜리 액세스 토큰만 붙여 넣어도 됩니다. 🌍 기본 위치는 **global**입니다 — 신형 모델이 먼저 올라오는 곳입니다. 특정 지역에만 있는 모델을 쓰려면 URL의 호스트와 locations를 그 지역으로 함께 고치세요.',
    // 🔑 이 제공자만 키가 JSON일 수 있다 — 설정 화면이 여러 줄 입력을 내어 준다
    acceptsServiceAccountJson: true,
    buildRequest({ baseUrl, apiKey, model, messages, temperature, jsonMode, maxTokens }) {
      // 본문 규격은 AI Studio(Gemini)와 같다 — 인증과 URL만 다르다
      const built = LLM_PROVIDERS.aistudio.buildRequest({
        baseUrl, apiKey, model, messages, temperature, jsonMode, maxTokens
      });
      return {
        url: `${trimSlash(baseUrl)}/models/${model}:generateContent`,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: built.body
      };
    },
    extractText: (data) => LLM_PROVIDERS.aistudio.extractText(data)
  }
};

function trimSlash(u) {
  return String(u || '').replace(/\/+$/, '');
}

// ============================================================
// 📋 모델 목록 (DECISIONS #165)
// ------------------------------------------------------------
// 유저 요청: *"모델이 로컬만 있는데 각 서비스 제공자에 맞게 추가하거나
//            실시간으로 받아와서 고를 수 있나?"*
//
// 둘 다 한다:
//   ① `models` — 손으로 고른 **기본 목록**. 키가 없거나 목록 호출이 실패해도 고를 게 있다.
//   ② `listRequest`/`extractModels` — **실시간 조회**. 제공자가 지금 주는 것을 그대로 본다.
//
// ✅ 실측(2026-09-14): 네 제공자의 목록 엔드포인트가 모두 브라우저에서 **CORS 통과**했다
//    (키 없이 401/403이 오면 도달한 것이다). Gateway는 키 없이도 200으로 목록을 준다.
// ⚠️ 목록 조회는 **GET이고 토큰을 안 쓴다** — 눌러도 돈이 나가지 않는다. 그래서 버튼이다
//    (자동으로 부르면 설정 창을 열 때마다 네트워크를 탄다).
// ⚠️ Vertex 목록은 응답 모양을 **확인하지 못했다** — 못 읽으면 기본 목록으로 떨어진다.
// ============================================================

/**
 * Vertex 엔드포인트에서 **호스트만** 뽑는다 (지역이 호스트에 들어 있다).
 * 목록 조회는 프로젝트 경로를 쓸 수 없어서(위 주석) 호스트 + 퍼블리셔 경로로 다시 만든다.
 * ⚠️ 못 파싱하면 기본 지역으로 떨어진다 — 목록을 못 보는 것보다 낫다.
 */
function vertexOrigin(baseUrl) {
  try { return new URL(String(baseUrl)).origin; }
  catch (e) { return VERTEX_GLOBAL_HOST; }   // 🌍 기본 위치와 같은 호스트로 떨어진다
}

/** OpenAI 규격 `{data:[{id}]}` — OpenAI·Gateway·Anthropic이 공유한다 */
function extractOpenAiStyleModels(data) {
  const arr = (data && Array.isArray(data.data)) ? data.data : [];
  return arr.map(m => (m && m.id) || '').filter(Boolean);
}

/** 구글 규격 `{models:[{name:'models/gemini-…'}]}` — 접두를 떼어 낸다 */
function extractGoogleModels(data) {
  const arr = (data && (Array.isArray(data.models) ? data.models
    : Array.isArray(data.publisherModels) ? data.publisherModels : [])) || [];
  return arr
    .map(m => String((m && m.name) || ''))
    // 🐛 `/^.*\/models\//`로 썼다가 `'models/gemini-…'`(앞에 슬래시가 없다)를 못 잡았다.
    //    앞 경로를 **선택적**으로 둬야 두 모양을 다 잡는다.
    .map(n => n.replace(/^(?:.*\/)?models\//, ''))   // 'models/x' · 'publishers/google/models/x' → 'x'
    .filter(Boolean);
}

const MODEL_LISTERS = {
  openaiStyle: {
    listRequest: ({ baseUrl, apiKey }) => ({
      url: `${trimSlash(baseUrl)}/models`,
      headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {}
    }),
    extractModels: extractOpenAiStyleModels
  },
  anthropic: {
    listRequest: ({ baseUrl, apiKey }) => ({
      url: `${trimSlash(baseUrl)}/models`,
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true'
      }
    }),
    extractModels: extractOpenAiStyleModels
  },
  google: {
    listRequest: ({ baseUrl, apiKey }) => ({
      url: `${trimSlash(baseUrl)}/models`,
      headers: { 'x-goog-api-key': apiKey }
    }),
    extractModels: extractGoogleModels
  },
  vertex: {
    // 🐛 유저 신고: *"버텍스 코스에러 뜨는데?"* — 목록 조회에서만 났다.
    //    실측(2026-09-14)으로 가른 결과:
    //      · `/v1/projects/…/locations/…/publishers/google/models` (GET) → **CORS 막힘**
    //      · `/v1beta1/publishers/google/models`                  (GET) → **통과** (401 JSON)
    //      · `…/publishers/google/models/X:generateContent`       (POST) → **통과** (401 JSON)
    //    즉 구글은 **엔드포인트마다** CORS를 따로 연다. 프로젝트 경로의 GET은 안 열려 있다.
    //    목록은 프로젝트와 무관한 **퍼블리셔 경로**를 쓴다 (모델 목록은 프로젝트마다 다르지 않다).
    //    ⚠️ `mode:'no-cors'`로 재 보니 서버에는 **닿았다** — 네트워크 문제가 아니라 CORS다 (규칙 231).
    listRequest: ({ baseUrl, apiKey }) => ({
      url: `${vertexOrigin(baseUrl)}/v1beta1/publishers/google/models`,
      headers: { Authorization: `Bearer ${apiKey}` }
    }),
    extractModels: extractGoogleModels
  }
};

/** 이 제공자의 목록 조회 요청. 못 만들면 null (Ollama는 기존 경로가 따로 있다). */
export function buildModelListRequest(providerKey, { baseUrl, apiKey = '' } = {}) {
  const spec = providerSpec(providerKey);
  const lister = MODEL_LISTERS[spec.lister];
  if (!lister) return null;
  return lister.listRequest({ baseUrl: baseUrl || spec.defaultUrl, apiKey });
}

/** 목록 응답에서 모델 이름만 뽑는다. 모르는 모양이면 빈 배열 (예외를 던지지 않는다). */
export function extractModelList(providerKey, data) {
  const lister = MODEL_LISTERS[providerSpec(providerKey).lister];
  if (!lister) return [];
  try { return lister.extractModels(data) || []; } catch (e) { return []; }
}

/** 손으로 고른 기본 목록 — 키가 없거나 조회가 실패해도 고를 것이 있다 */
export function curatedModels(providerKey) {
  return (providerSpec(providerKey).models || []).slice();
}

/**
 * 🔁 Vertex 404 재시도 URL (DECISIONS #169).
 *
 * 🐛 유저 신고: 토큰·프로젝트까지 다 맞았는데 `gemini-3.8-flash`가 **404**였다.
 *    원인은 **버전 경로**다 — Vertex는 GA 모델을 `/v1`으로, 신형·프리뷰 모델을
 *    `/v1beta1`으로 받는다. 우리 기본 URL은 `/v1`이라 신형 모델이 404가 난다.
 *
 * 한 번만 바꿔 본다. 그래도 404면 진짜로 **그 지역·프로젝트에 없는 모델**이다
 * (목록 조회는 전역 카탈로그를 주므로 못 쓰는 모델도 섞여 있다 — #166).
 *
 * @returns 바꿀 URL, 바꿀 것이 없으면 null
 */
export function vertexFallbackUrl(url) {
  const s = String(url || '');
  if (!/aiplatform\.googleapis\.com/.test(s)) return null;
  if (!/\/v1\//.test(s)) return null;          // 이미 v1beta1이면 더 볼 것이 없다
  return s.replace('/v1/', '/v1beta1/');
}

/**
 * 저장된 옛 기본 URL을 지금 기본값으로 올린다 (DECISIONS #170).
 *
 * 🐛 기본값만 바꾸면 **이미 쓰던 사람에게는 아무 일도 일어나지 않는다** — 설정에 저장된
 *    옛 기본값이 그대로 이깁니다. 그래서 부팅 때 한 번 갈아 준다.
 * ⚠️ 갈아 주는 것은 **손대지 않은 옛 기본값 하나**뿐이다. 유저가 직접 고른 지역
 *    (europe-west4 등)까지 global로 끌고 가면 "내가 고른 것이 조용히 바뀌는" 일이 된다.
 *
 * @returns 승격된 URL (해당 없으면 받은 값 그대로, 빈 값이면 '')
 */
/**
 * 제한 시간이 있는 `fetch`. (DECISIONS #209)
 *
 * 🐛 가용성 탐색 셋(`checkEmbeddingAvailable`·`checkTagSlmAvailable`·`getInstalledOllamaModels`)이
 *    **맨 fetch**였다. `checkOllamaOnline`만 AbortController를 쓰고 있었다.
 *    `main.js`가 부팅 중에 이걸 await하므로, 설정된 호스트가 패킷을 **삼키면**
 *    (틀린 LAN IP · 방화벽 DROP) 연결 거부와 달리 오류가 안 나고 **부팅이 무한 정지**한다.
 *    "안 되면 오류가 나겠지"가 통하지 않는 경우다 — 네트워크는 조용히 안 돌아올 수 있다.
 *
 * ⚠️ 이 파일은 import 0이다(규칙 227). 그래서 세 모듈이 전부 여기서 가져간다.
 * @param _fetch 시험용 주입 자리 — 하네스가 "절대 응답하지 않는 fetch"를 넣어 잰다 (규칙 153).
 */
export async function fetchWithTimeout(url, opts = {}, ms = 4000, _fetch = fetch) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), ms);
  try {
    return await _fetch(url, { ...opts, signal: ac.signal });
  } finally {
    clearTimeout(timer);
  }
}

export function upgradeLegacyLlmUrl(url) {
  const s = String(url || '');
  return LEGACY_LLM_URLS[s] || s;
}

/** 옛 기본값 → 지금 기본값. 기본값을 또 바꾸면 여기에 한 줄 더한다. */
const LEGACY_LLM_URLS = {
  'https://us-central1-aiplatform.googleapis.com/v1/projects/PROJECT/locations/us-central1/publishers/google':
    LLM_PROVIDERS.vertex.defaultUrl
};

export const LLM_PROVIDER_KEYS = Object.keys(LLM_PROVIDERS);
export const DEFAULT_LLM_PROVIDER = 'ollama';

export function isLlmProvider(key) {
  return Object.prototype.hasOwnProperty.call(LLM_PROVIDERS, key);
}

/** 모르는 값이면 기본(로컬 Ollama)으로 떨어진다 — 클라우드로 조용히 새지 않는다 */
export function readLlmProvider(settings) {
  const k = settings && settings.llmProvider;
  return isLlmProvider(k) ? k : DEFAULT_LLM_PROVIDER;
}

export function providerSpec(key) {
  return LLM_PROVIDERS[isLlmProvider(key) ? key : DEFAULT_LLM_PROVIDER];
}

/** 로컬 Ollama 기본 주소 — 임베딩·태그 SLM이 쓰는 곳 */
export const DEFAULT_OLLAMA_URL = 'http://127.0.0.1:11434';

/**
 * 🖥️ **로컬 Ollama 주소** — 임베딩(bge-m3)·태그 SLM(TIPO)처럼 **항상 로컬인** 기능이 쓴다.
 *
 * 🐛 이 함수가 생긴 이유 (DECISIONS #168): `llmUrl`을 "메인 LLM 주소"로 바꾸면서,
 *    그걸 **로컬 Ollama 주소로 읽고 있던** `embedding-service`·`tag-slm`이 같이 끌려갔다.
 *    제공자를 Vertex로 바꾸면 임베딩이
 *    `…/publishers/google/api/tags`를 불러 CORS·404가 났다 (유저 신고).
 *
 * ⚠️ 메인 LLM 제공자와 **무관하게** 로컬을 가리켜야 한다. 제공자가 Ollama면 `llmUrl`이
 *    곧 그 주소이므로 그걸 쓰고(기존 설정 호환), 아니면 별도 `ollamaUrl`을 쓴다.
 */
export function localOllamaUrl(settings) {
  const s = settings || {};
  if (readLlmProvider(s) === 'ollama' && s.llmUrl) return s.llmUrl;
  return s.ollamaUrl || DEFAULT_OLLAMA_URL;
}

/** 이 제공자가 로컬 Ollama 경로를 쓰는가 (모델 자동 대체·think 등 전용 처리) */
export function isNativeOllama(key) {
  return !!providerSpec(key).native;
}

// ============================================================
// 🪜 **모델 등급** (DECISIONS #186)
//
// 유저 지적: *"지금은 모델을 무조건 4B만 쓰는 게 아니잖아? API를 쓰면 고급 모델도
//   쓸 수 있으니까 너무 제약하는 건 안 좋을 것 같아"*
//
// 맞다. 이 저장소의 프롬프트 처방 상당수(규칙 108·123·197·240 — "코드가 굴려 사실로
// 지시한다")는 **4B가 메뉴를 주면 평균으로 수렴한다**는 실측에서 나왔다. 큰 모델에는
// 그 제약이 그냥 손해다 — 고를 줄 아는 모델에게서 고를 기회를 뺏는 것이다.
//
// ⚠️ 등급이 **추첨을 없애지는 않는다.** 코드는 여전히 굴려서 값을 준다 — 큰 모델에는
//    그 값을 "권장"으로 말하고 더 어울리는 것이 있으면 바꾸라고 허락한다. 굴림 자체를
//    없애면 모델이 값을 안 주는 순간 기본값으로 떨어져 다양성이 통째로 죽는다.
// ⚠️ 판정은 **제공자**로 한다. 모델 이름으로 크기를 재려다 보면 목록을 계속 손봐야 하고
//    (규칙 232), 로컬에 70B를 띄운 사람을 잘못 재도 손해는 "제약이 조금 남는 것"뿐이다.
// ============================================================

/** 이 크기부터는 "메뉴를 주면 고를 줄 안다"고 본다 (B = 십억 파라미터) */
export const LARGE_MODEL_PARAMS_B = 20;

/**
 * 모델 이름에서 파라미터 수(B)를 읽는다. 못 읽으면 null.
 *
 * ⚠️ **모델 목록을 두지 않는다** (규칙 232 — 목록은 계속 손봐야 한다). 이름에 크기가
 *    적혀 있는 관례를 읽을 뿐이다: `gemma-3-31b`, `Qwen3.5-4B-GGUF`, `llama3.1:70b`.
 *    양자화 꼬리(`Q4_K_M`)는 숫자 뒤에 b가 없어 걸리지 않는다.
 */
export function modelParamsB(model) {
  const m = /(\d{1,3}(?:\.\d+)?)\s*b\b/i.exec(String(model || ''));
  return m ? Number(m[1]) : null;
}

/**
 * 'small' = 메뉴를 주면 평균으로 수렴하는 작은 모델 · 'large' = 고를 줄 아는 모델.
 *
 * 순서: 유저 지정(`llmTier`) > 이름의 파라미터 수 > 제공자.
 * 🐛 처음엔 제공자만 봐서 **로컬 31B를 small로 깎았다** (유저 신고: "지금 쓰는 건 gemma 31b").
 *    로컬이냐 클라우드냐는 크기와 다른 축이다 — 클라우드에는 프런티어 모델도 있고,
 *    로컬에도 31B가 있다.
 */
export function modelTier(settings, effectiveModel = null) {
  const s = settings || {};
  if (s.llmTier === 'large' || s.llmTier === 'small') return s.llmTier;
  // 🐛 설정값은 거짓일 수 있다 — Ollama가 설치 안 된 모델을 **자동 대체**한다 (실측: 설정은
  //    4B인데 설치된 건 gemma4:31b·qwen3.8:27b뿐이라 실제로는 그쪽이 불렸다).
  //    그래서 호출부가 `state._effectiveLlmModel`을 넘긴다 — 이 파일은 import 0이다(규칙 227).
  const b = modelParamsB(effectiveModel || s.llmModel);
  if (b != null) return b >= LARGE_MODEL_PARAMS_B ? 'large' : 'small';
  // 이름에 크기가 없으면 제공자로 짐작한다 — 클라우드는 대개 크다
  return isNativeOllama(readLlmProvider(s)) ? 'small' : 'large';
}

/** 큰 모델인가 — 프롬프트를 느슨하게 할지 정하는 단일 판정 */
export function isLargeModel(settings, effectiveModel = null) {
  return modelTier(settings, effectiveModel) === 'large';
}

/**
 * 요청을 조립한다. **순수 함수** — 네트워크·설정을 보지 않는다.
 * @returns {{url, headers, body}} 또는 못 만들면 null
 */
export function buildLlmRequest(providerKey, opts = {}) {
  const spec = providerSpec(providerKey);
  if (spec.native) return null;   // Ollama는 기존 경로가 처리한다
  // 🌉 OpenAI 호환 제공자는 조립기를 **공유한다** — 복제하면 반드시 갈라진다 (규칙 26)
  const build = spec.buildRequest || (spec.openaiCompatible ? LLM_PROVIDERS.openai.buildRequest : null);
  if (typeof build !== 'function') return null;
  const {
    baseUrl = spec.defaultUrl, apiKey = '', model = spec.defaultModel,
    messages = [], temperature = 0.8, jsonMode = false, maxTokens = 2048
  } = opts;
  if (!apiKey) return null;       // 키 없이 보내지 않는다 — 401을 받으러 갈 이유가 없다
  return build({ baseUrl, apiKey, model, messages, temperature, jsonMode, maxTokens });
}

/** 응답에서 본문 텍스트를 꺼낸다. **순수 함수** */
export function extractLlmText(providerKey, data) {
  const spec = providerSpec(providerKey);
  const take = spec.extractText || (spec.openaiCompatible ? LLM_PROVIDERS.openai.extractText : null);
  if (typeof take !== 'function') return '';
  try { return String(take(data) || '').trim(); } catch (e) { return ''; }
}

/** 화면·프롬프트에 쓸 선택지 (표에서 파생 — 규칙 199) */
export function llmProviderOptions() {
  return LLM_PROVIDER_KEYS.map(k => ({
    key: k,
    label: LLM_PROVIDERS[k].label,
    needsKey: !!LLM_PROVIDERS[k].needsKey,
    defaultUrl: LLM_PROVIDERS[k].defaultUrl,
    defaultModel: LLM_PROVIDERS[k].defaultModel,
    keyHint: LLM_PROVIDERS[k].keyHint || '',
    browserNote: LLM_PROVIDERS[k].browserNote || ''
  }));
}
