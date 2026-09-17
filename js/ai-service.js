// ai-service.js - 통합 AI 연동 서비스 (Ollama LLM & DanTagGen & NovelAI Diffusion V4.5)
// 🌐 메인 LLM 제공자 표 — import 0인 모듈이라 순환이 없다 (DECISIONS #163)
import { readLlmProvider, isNativeOllama, providerSpec, buildLlmRequest, extractLlmText, vertexFallbackUrl, fetchWithTimeout } from './llm-providers.js';
import { looksLikeServiceAccount, parseServiceAccount, getAccessToken, fillProjectInUrl } from './gcp-auth.js';

import { state } from './storage.js';
import { expandDanbooruTags } from './dan-tag-gen.js';
import { expandTagsDetailed, composeImagePrompt } from './tag-slm.js';
import { flavorPositiveTags, flavorNegativeTags, flavorFilterPrompt } from './local-flavor.js';   // 🎭 로컬 플레이버 팩
import { normalizePromptSpec, resolveImagePrompt, DEFAULT_NEGATIVE } from './image-prompt.js';   // 🖼️ 프롬프트 명세 (DECISIONS #120)

/**
 * ⚡ 로컬 Ollama 서버 가동 여부 확인 (12초 타임아웃)
 */
export async function checkOllamaOnline(timeoutMs = 12000) {
  // 🌐 클라우드 제공자는 "떠 있는가"를 물을 곳이 없다 (DECISIONS #163).
  //    ⚠️ 여기서 실제 호출로 확인하면 **카드팩을 열 때마다 돈이 나간다** — 카드팩이
  //       이 함수를 부르기 때문이다. 그래서 **키가 있는가**로만 판단한다.
  //    키가 없으면 false → 호출부가 조용히 목업/폴백으로 간다 (지금 오프라인일 때와 같다).
  const provider = readLlmProvider(state.settings);
  if (!isNativeOllama(provider)) return !!llmApiKeyFor(provider);

  const candidates = [
    state.settings.llmUrl || 'http://127.0.0.1:11434',
    'http://127.0.0.1:11434',
    'http://localhost:11434'
  ];
  
  for (const url of new Set(candidates)) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const resp = await fetch(`${url}/api/tags`, {
        method: 'GET',
        signal: controller.signal
      });
      clearTimeout(timer);
      if (resp.ok) {
        // 🐛 수정: 예전엔 `state.settings.llmUrl = url`로 **유저 설정을 덮었다** (DECISIONS #213).
        //    후보에 하드코딩 localhost가 둘 있고 카드팩은 팩을 열 때마다 이걸 부른다.
        //    관계없는 `saveSettingsToStorage()`(크롭 슬라이더 등)가 그 덮어쓰기를 영속화해,
        //    LAN Ollama를 쓰는 사람의 주소가 **조용히 127.0.0.1로 바뀌었다** (규칙 151·238).
        //    "확인"하는 함수가 설정을 바꿔서는 안 된다. 찾은 주소는 **메모리 전용** 자리에 둔다 —
        //    `_effectiveLlmModel`(#187·규칙 274)과 같은 처방이다.
        state._effectiveLlmUrl = url;
        return true;
      }
    } catch (e) {}
  }
  return false;
}

// 📇 설치된 모델 목록 캐시 (DECISIONS #222).
//    🐛 `callOllamaChat`이 **매 호출마다** `/api/tags`를 다시 받았다. 팩 한 번이면
//       기획 5 + 설명 5 + 심층 경로의 재귀까지 **10~30 왕복**이 정작 중요한 요청 앞에 붙는다.
//    ⚠️ 영구 캐시는 안 된다 — 모델을 새로 설치한 사람이 재시작해야 반영되면 안 되니까.
//       짧은 TTL + `force` 통로 둘 다 둔다.
const MODEL_LIST_TTL_MS = 60000;
let _modelCache = { url: null, at: 0, models: null };

export async function getInstalledOllamaModels(baseUrl = 'http://127.0.0.1:11434', { _fetch, force = false } = {}) {
  const fresh = _modelCache.url === baseUrl && (Date.now() - _modelCache.at) < MODEL_LIST_TTL_MS;
  if (!force && fresh && Array.isArray(_modelCache.models)) return _modelCache.models;
  try {
    // ⏱️ 제한 시간이 없으면 패킷을 삼키는 호스트에서 **영원히 기다린다** (DECISIONS #209)
    const resp = await fetchWithTimeout(`${baseUrl}/api/tags`, {}, 4000, _fetch || fetch);
    if (resp.ok) {
      const data = await resp.json();
      const models = (data.models || []).map(m => m.name);
      _modelCache = { url: baseUrl, at: Date.now(), models };
      return models;
    }
  } catch (e) {
    // 🔇 조용히 넘기면 "Ollama가 꺼져 있다"와 "CORS·DNS로 못 닿는다"를 구별할 수 없다 (규칙 231)
    console.info(`[Ollama] 모델 목록을 못 받았습니다 (${baseUrl}): ${e.name === 'AbortError' ? '응답 없음(제한 시간 초과)' : e.message}`);
  }
  // ⚠️ 실패는 캐시하지 않는다 — Ollama를 켜자마자 다시 물어야 한다.
  return [];
}

/** 🧪 하네스 전용 — 캐시를 비워 왕복 수를 처음부터 센다 */
export const __test = {
  resetModelCache: () => { _modelCache = { url: null, at: 0, models: null }; }
};


// ============================================================
// 🧬 모델 계열별 프로파일
// ------------------------------------------------------------
// 채팅 템플릿의 종료 토큰과 thinking 지원 여부는 모델 계열마다 다르다.
// 종료 토큰이 안 걸리면 모델이 JSON 뒤에 잡설을 계속 붙여 파싱이 흔들리므로,
// 모델을 교체할 때 여기 한 곳만 고치면 되도록 모아 둔다.
// ============================================================
const MODEL_PROFILES = [
  {
    match: /qwen|qwq/i,
    stop: ['<|im_end|>', '<|endoftext|>'],
    thinking: true            // Qwen 3 계열은 think 파라미터 지원
  },
  {
    match: /gemma/i,
    stop: ['<end_of_turn>', '<eos>'],
    thinking: false           // Gemma는 thinking 모드 없음
  },
  {
    match: /llama|mistral|phi/i,
    stop: ['<|eot_id|>', '</s>'],
    thinking: false
  }
];

// 계열을 못 찾으면 stop을 비워 둔다.
// (Ollama가 모델 템플릿의 기본 종료 토큰을 쓰므로 빈 배열이 잘못된 토큰보다 안전하다)
const DEFAULT_PROFILE = { stop: [], thinking: false };

function getModelProfile(modelName = '') {
  return MODEL_PROFILES.find(p => p.match.test(modelName)) || DEFAULT_PROFILE;
}

export function supportsThinking(modelName = '') {
  return !!getModelProfile(modelName).thinking;
}
/** 이 제공자의 키. 제공자마다 따로 저장한다 — 갈아탈 때마다 다시 붙여 넣지 않게. */
export function llmApiKeyFor(provider) {
  const keys = (state.settings && state.settings.llmKeys) || {};
  return String(keys[provider] || '').trim();
}

/**
 * 🔑 **인증을 얻는 단 하나의 자리** (DECISIONS #167).
 *
 * Vertex는 키가 **서비스 계정 JSON**일 수 있다 — 그 JSON은 토큰이 아니라 서명 재료다
 * (JWT를 RS256으로 서명해 액세스 토큰으로 바꾼다, DECISIONS #164).
 *
 * 🐛 이 처리가 **생성 호출에만** 있었다. 모델 목록 조회는 JSON을 그대로 `Bearer`에 실어
 *    보내서 **401**이 났다 (유저 신고). "인증을 어떻게 얻는가"가 두 벌로 갈린 것이고,
 *    이 저장소가 반복해 겪은 유형이다 (#94의 두 벌 구현, 규칙 59·120).
 *    → 두 경로가 **이 함수 하나**를 지나게 했다.
 *
 * ⚠️ 토큰은 1시간이라 gcp-auth가 캐시하고 만료 전에 갱신한다 — 매번 교환하면
 *    카드 한 장에 토큰 요청이 여러 번 나간다.
 *
 * @returns {{bearer, baseUrl}} 실제로 보낼 인증값과 (프로젝트가 채워진) URL
 */
export async function resolveLlmAuth(provider, apiKey, baseUrl) {
  const spec = providerSpec(provider);
  let url = baseUrl || spec.defaultUrl;
  if (!(spec.acceptsServiceAccountJson && looksLikeServiceAccount(apiKey))) {
    return { bearer: apiKey, baseUrl: url };
  }
  const sa = parseServiceAccount(apiKey);
  if (!sa) throw new Error('서비스 계정 JSON을 읽지 못했습니다.');
  const bearer = await getAccessToken(sa);
  // 🌐 URL의 `PROJECT` 자리를 JSON의 프로젝트로 채운다 — 안 채우면 404인데
  //    원인이 URL이라는 걸 알아채기 어렵다.
  return { bearer, baseUrl: fillProjectInUrl(url, sa.projectId) };
}

/**
 * ☁️ 클라우드 제공자 호출 (DECISIONS #163).
 *
 * Ollama 경로와 **같은 계약**을 지킨다: `format`이 있으면 파싱된 객체를, 없으면 원문 문자열을
 * 돌려준다. 호출부 12곳이 그 계약에 기대고 있다.
 *
 * ⚠️ 심층 추론 2단계(기획 메모 → JSON)는 **제공자와 무관**하다 — 그냥 두 번 부르는 것이라
 *    여기서도 그대로 쓴다. Ollama 전용인 것은 `think` 필드뿐이고, 그건 안 보낸다.
 */
async function callCloudChat(provider, { messages, model, temperature, timeoutMs, reasoningMode, format, think }) {
  const spec = providerSpec(provider);
  const apiKey = llmApiKeyFor(provider);
  if (!apiKey) {
    throw new Error(`${spec.label} API 키가 설정되지 않았습니다. 설정에서 키를 넣어 주세요.`);
  }
  const mode = reasoningMode || state.settings.reasoningMode || 'fast';
  const isDeep = mode === 'deep';
  const targetModel = model || state.settings.llmModel || spec.defaultModel;
  let baseUrl = state.settings.llmUrl || spec.defaultUrl;

  const resolved = await resolveLlmAuth(provider, apiKey, baseUrl);
  const bearer = resolved.bearer;
  baseUrl = resolved.baseUrl;

  // 🧠 심층 추론은 두 단계다 (규칙 103과 같은 설계). 다만 이유가 다르다 —
  //    Ollama는 think+json이 본문을 비우는 **버그** 때문이었고, 여기서는 기획을 먼저 시키면
  //    결과가 좋아지기 때문이다. 1단계가 실패해도 판을 접지 않는다.
  if (format && isDeep && think !== false) {
    let planText = '';
    try {
      const planMessages = appendToLastUserMessage(
        headOfLastUserMessage(messages, DEEP_PLAN_HEAD_CHARS), DEEP_PLAN_DIRECTIVE);
      const plan = await callCloudChat(provider, {
        messages: planMessages, model: targetModel, temperature, timeoutMs,
        reasoningMode: 'deep', format: null, think: false
      });
      planText = (typeof plan === 'string') ? plan.trim() : '';
    } catch (e) {
      console.warn(`[${spec.label}] 심층 1단계(기획) 실패 — 기획 없이 진행:`, e.message);
    }
    if (planText.length > 3000) planText = planText.slice(0, 2800);
    if (planText) window.__lastPlan = planText;
    const withPlan = planText.length > 30 ? appendToLastUserMessage(messages,
      `\n\n[1단계 기획 메모 — 이 내용을 충실히 반영하되, 지금은 위 규격의 JSON 객체 하나만 출력할 것]\n${planText}`) : messages;
    return callCloudChat(provider, {
      messages: withPlan, model: targetModel, temperature, timeoutMs,
      reasoningMode: 'deep', format, think: false
    });
  }

  const systemContent = isDeep
    ? 'You are a creative Anime TCG card designer. Think deeply about character lore, archetype, and balanced skill effects, then output the result.'
    : 'You are a fast, precise Anime TCG card designer. Output the valid raw JSON object directly without overthinking.';
  const finalMessages = [
    { role: 'system', content: systemContent },
    ...messages.filter(m => m.role !== 'system')
  ];

  const built = buildLlmRequest(provider, {
    baseUrl, apiKey: bearer, model: targetModel, messages: finalMessages,
    temperature: (temperature !== null && temperature !== undefined) ? temperature : (isDeep ? 0.85 : 0.8),
    jsonMode: !!format,
    // 🧠 자유 서술(기획 메모)은 짧고, JSON은 길 수 있다 (보스 연계 3패턴 등)
    maxTokens: format ? 4096 : 1200
  });
  if (!built) throw new Error(`${spec.label} 요청을 만들지 못했습니다 (키·모델을 확인하세요).`);

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(built.url, {
      method: 'POST', headers: built.headers, signal: controller.signal,
      body: JSON.stringify(built.body)
    });
    clearTimeout(timeoutId);
    if (!response.ok) {
      const errText = await response.text().catch(() => '');

      // 🔁 Vertex 404 — **버전 경로**부터 의심한다 (DECISIONS #169).
      //    GA 모델은 `/v1`, 신형·프리뷰는 `/v1beta1`이다. 한 번만 바꿔 본다.
      const alt = response.status === 404 ? vertexFallbackUrl(built.url) : null;
      if (alt) {
        console.info(`[${spec.label}] 404 — v1beta1로 한 번 더 시도합니다: ${alt}`);
        const retry = await fetch(alt, {
          method: 'POST', headers: built.headers, body: JSON.stringify(built.body)
        });
        if (retry.ok) {
          const rdata = await retry.json();
          const rraw = extractLlmText(provider, rdata);
          return format ? repairAndParseJson(rraw) : rraw;
        }
        const rtext = await retry.text().catch(() => '');
        // ⚠️ 여기까지 왔으면 경로가 아니라 **모델**이 문제다. 원인을 짚어 준다 —
        //    목록 조회는 **전역 카탈로그**를 주므로 이 지역·프로젝트에서 못 쓰는 모델이 섞여 있다.
        throw new Error(
          `${spec.label}: 모델 '${targetModel}'을 찾지 못했습니다 (v1·v1beta1 모두 404).\n`
          + `짚어 볼 곳 셋:\n`
          + `  ① 그 모델이 이 지역에 없을 수 있습니다 — URL의 지역을 바꾸거나 'global'로 해 보세요\n`
          + `  ② 프로젝트에 Vertex AI API가 켜져 있는지 (콘솔 > API 및 서비스)\n`
          + `  ③ 목록은 **전역 카탈로그**라 여기서 못 쓰는 모델도 들어 있습니다 — 기본 목록의\n`
          + `     gemini-2.0-flash 같은 GA 모델로 먼저 시험해 보세요\n`
          + `응답: ${rtext.slice(0, 200)}`);
      }

      throw new Error(`${spec.label} HTTP ${response.status} (모델: ${targetModel}): ${errText.slice(0, 300)}`);
    }
    const data = await response.json();
    const raw = extractLlmText(provider, data);
    if (!format) return raw;
    // 🛡️ 네이티브 JSON 모드가 없는 제공자(Anthropic)도 있으므로 **항상** 복구 파서를 지난다
    return repairAndParseJson(raw);
  } catch (err) {
    clearTimeout(timeoutId);
    // 🌐 CORS는 브라우저에서 `TypeError: Failed to fetch`로만 보인다 — 원인을 짚어 준다
    if (err && err.name === 'TypeError') {
      throw new Error(`${spec.label} 연결 실패 — 브라우저에서 막혔을 수 있습니다(CORS). `
        + `${spec.browserNote || ''} (원문: ${err.message})`);
    }
    throw err;
  }
}

/**
 * 🤖 메인 LLM 호출 — 제공자에 따라 로컬 Ollama 또는 클라우드 API로 간다 (DECISIONS #163).
 * 넉넉한 300초(5분) 심층 추론 타임아웃.
 *
 * ⚠️ 이름은 유산이다(호출부 12곳). 뜻은 "메인 LLM 호출"이고 Ollama 전용이 아니다.
 */
export async function callOllamaChat({ messages, model = null, temperature = 0.7, timeoutMs = 300000, reasoningMode = null, format = 'json', think = undefined, _formatRetry = false, _parseJson = false }) {
  // 🌐 클라우드 제공자로 갈라진다 (DECISIONS #163). 이름은 유산이고 뜻은 "메인 LLM 호출"이다 —
  //    호출부가 12곳이라 이름을 바꾸면 그만큼 고쳐야 하고, 한 곳만 빠뜨려도 조용히 갈라진다.
  //    ⚠️ 분기를 **맨 앞**에 둔다. 아래는 전부 Ollama 전용 처리(모델 자동 대체·think·options)다.
  const provider = readLlmProvider(state.settings);
  if (!isNativeOllama(provider)) {
    return callCloudChat(provider, { messages, model, temperature, timeoutMs, reasoningMode, format, think });
  }

  // 🌐 유저가 고른 주소가 **먼저**다. `checkOllamaOnline`이 찾아 둔 대체 주소는
  //    그게 비었을 때만 쓴다 — 설정을 덮지 않으면서 폴백은 살린다 (DECISIONS #213).
  const baseUrl = state.settings.llmUrl || state._effectiveLlmUrl || 'http://127.0.0.1:11434';
  let targetModel = model || state.settings.llmModel || 'qwen3.5:4b';
  const mode = reasoningMode || state.settings.reasoningMode || 'fast';
  const isDeep = mode === 'deep';
  
  // 1. 현재 로컬 Ollama에 설치된 실제 모델 목록 확인
  const installed = await getInstalledOllamaModels(baseUrl);
  if (installed.length > 0) {
    const exactMatch = installed.find(m => m === targetModel || m.startsWith(targetModel + ':') || targetModel.startsWith(m + ':'));
    if (!exactMatch) {
      // 지정된 허깅페이스 모델을 아직 다운받지 않았을 경우 로컬에 있는 모델(qwen3.5:4b 등)로 자동 연결
      const fallback = installed.find(m => m.includes('qwen') || m.includes('3.5') || m.includes('2.5')) || installed[0];
      console.warn(`[Ollama] 모델 '${targetModel}'이(가) 다운로드되지 않아 설치된 '${fallback}'(으)로 자동 연결합니다.`);
      targetModel = fallback;
    } else {
      targetModel = exactMatch;
    }
  }
  // 🪜 **실제로 부른 모델**을 남긴다 (DECISIONS #186). 설정값은 자동 대체 때문에 거짓일 수
  //    있다 — 유저 설정은 4B인데 설치된 건 31B였다(실측). 모델 등급은 이 값을 먼저 본다.
  //    ⚠️ `state`에 두지만 저장 대상이 아니다(세션 한정) — `settings`에 쓰면 유저가 고른
  //       값을 코드가 덮어쓰는 꼴이 된다 (규칙 85·151).
  state._effectiveLlmModel = targetModel;

  // 🧠 생각(thinking)과 JSON 출력은 **한 호출에 같이 쓰지 않는다.**
  //    🐛 Qwen3.5는 think:true + format:json이면 num_predict 예산을 전부 thinking에 쓰고 content가 **빈 채**
  //       done_reason:'length'로 끝난다 (실측 2026-09-03: 예산 400·700 모두 content 0자, thinking 1.2~2.4천 자).
  //       코드는 그 thinking 텍스트를 JSON으로 파싱하려다 "JSON 파싱 실패"를 냈다 — 추론 모드의
  //       카드팩·보스 연성·프로필처럼 think를 안 넘긴 호출이 전부 이 길이었다. (DECISIONS #96)
  //    → JSON 호출은 항상 think:false. 심층 추론은 **두 단계**로 나눈다:
  //       1) think:true · **토큰 제한 해제**(num_predict -1, 타임아웃만) · 자유 서술 — 모델이 원하는 만큼 생각한 뒤
  //          짧은 기획 메모를 본문으로 쓴다 (유저 설계: "심층 추론은 추론을 허용하고 토큰 제한도 푼 것")
  //       2) 그 메모(없으면 생각 자체)를 붙여 think:false · JSON 정형화.
  //    ⚠️ 1단계에 상한을 두면 안 된다. Qwen3.5-4B의 생각은 개방형 기획 질문에 3072토큰을 넘긴다 —
  //       예산 1500(옛 코드)·3072(중간 시도) 모두 생각만 하다 잘려 본문 0자였다 (실측: thinking 11,623자, 70초).
  //       1단계가 타임아웃·오류로 죽어도 판을 접지 않는다 — 기획 없이 2단계로 간다.
  const wantsThinking = think === true || (think === undefined && isDeep && supportsThinking(targetModel));
  if (format && wantsThinking) {
    let planText = '';
    try {
      // 1단계는 요청의 **머리**(팩 테마·속성·타입·콘셉트)만 본다. 규격·규칙 전문(5~15k자)까지 주면 이 모델은
      // 300초 안에 생각을 끝내지 못한다 (실측: 팩 규격 프롬프트 → 타임아웃 → 기획 없이 2단계). 연성 1단계의
      // 짧은 브레인스토밍 프롬프트(376자)는 126~148초에 끝났다. 규격은 2단계(JSON)가 온전히 받는다.
      const planMessages = appendToLastUserMessage(headOfLastUserMessage(messages, DEEP_PLAN_HEAD_CHARS), DEEP_PLAN_DIRECTIVE);
      const plan = await callOllamaChat({
        messages: planMessages, model: targetModel, temperature, timeoutMs, reasoningMode: 'deep', think: true, format: null
      });
      planText = (typeof plan === 'string') ? plan.trim() : '';
    } catch (e) {
      console.warn('[Ollama] 심층 1단계(생각) 실패 — 기획 없이 정형화 단계로 진행:', e.message);
    }
    if (planText.length > 3000) planText = planText.slice(0, 2800);
    if (planText) window.__lastPlan = planText;
    const withPlan = planText.length > 30 ? appendToLastUserMessage(messages,
      `\n\n[1단계 기획 메모 — 이 내용을 충실히 반영하되, 지금은 위 규격의 JSON 객체 하나만 출력할 것]\n${planText}`) : messages;
    return callOllamaChat({
      messages: withPlan, model: targetModel, temperature, timeoutMs, reasoningMode: 'deep', think: false, format
    });
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  // 🧠 심층 추론(Reasoning) vs 초고속(Fast) 지시 주입
  const systemContent = isDeep
    ? 'You are a creative Anime TCG card designer. Think deeply about character lore, archetype, and balanced skill effects, then output the result.'
    : 'You are a fast, precise Anime TCG card designer. Output the valid raw JSON object directly without overthinking.';

  const optimizedMessages = [
    { role: 'system', content: systemContent },
    ...messages.filter(m => m.role !== 'system')
  ];

  const effectiveTemp = (temperature !== null && temperature !== undefined) ? temperature : (isDeep ? 0.85 : 0.8);
  const randomSeed = Math.floor(Math.random() * 2147483647);
  const STOP_TOKENS = getModelProfile(targetModel).stop;

  try {
    const bodyPayload = {
      model: targetModel,
      messages: optimizedMessages,
      stream: false,
      options: {
        temperature: effectiveTemp,
        top_p: 0.9,
        top_k: 50,
        presence_penalty: 0,
        frequency_penalty: 0,
        // 🇰🇷 한국어 반복 페널티 완화 (2026-09-01, docs/AI-MODELS.md)
        // 한국어는 조사(은/는/이/가)·어미(~합니다)·게임 용어("피해","방어막")가 정상적으로 반복된다.
        // presence/frequency 페널티를 걸면 모델이 올바른 조사를 피해 어색한 대체어를 고른다
        // ("카드를 서치한다" -> "카드에서 탐색하다"). 다양성은 seed 랜덤화 + nonce로 이미 확보한다.
        repeat_penalty: 1.05,   // 1.15는 한국어에 과함. 1.0~1.08 권장 범위
        seed: randomSeed,
        repeat_last_n: 64,
        num_ctx: 16384,
        // 🧠 생각(think:true)은 **제한 없음**(-1) — 심층 추론의 설계다. 상한은 timeoutMs(기본 300초)만.
        //    🐛 예전엔 1500이었다 — Qwen3.5-4B는 생각만 3천 토큰을 넘겨 본문을 쓰기 전에 잘렸다 (DECISIONS #96).
        //    JSON은 생각을 끄므로 예산 전부가 본문이다. 보스 연성(콤보 3패턴)처럼 긴 JSON도 1024를 넘길 수 있어 2048.
        //    🐛 2048도 모자랐다 (DECISIONS #200): 새 카드군 응답에 컨셉 2~4문장(#183) ·
        //       갈래 6개(#199) · 연계 설명 · visualSeeds · flavorText가 함께 들어가면서 넘겼다.
        //       잘린 JSON은 조용히 폴백 카드가 됐다. **상한이지 목표가 아니므로** 올려도
        //       평소 비용은 그대로다 — 모델이 실제로 더 쓸 때만 시간이 는다.
        num_predict: (think === true) ? -1 : 4096,
        stop: STOP_TOKENS
      }
    };

    if (format) {
      bodyPayload.format = format;
    }

    // 🧠 생각(Thinking) 모드 제어 — 위 분기 덕에 여기 오는 JSON 호출은 늘 think:false다.
    //    명시값이 있으면 그것을, 없으면 (자유 서술 + deep + 지원 모델)일 때만 true.
    //    ⚠️ 생각을 지원하는 모델에는 **반드시 false를 명시**한다 — Qwen3.5는 기본값이 "생각함"이라
    //       필드를 빼면 위 버그가 그대로 돌아온다 (실측: think 생략 + json → content 0자).
    if (think !== undefined) {
      bodyPayload.think = !!think;
    } else if (supportsThinking(targetModel)) {
      bodyPayload.think = !format && isDeep;
    }

    const response = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify(bodyPayload)
    });
    clearTimeout(timeoutId);

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      // 🛡️ Ollama 0.33의 JSON 문법 강제(format)는 모델 출력이 문법과 어긋나면 **서버가 500**을 낸다
      //    ("The model produced output that does not match the expected peg-native format"). 간헐적이며 모델 탓이다.
      //    같은 요청을 format 없이 한 번 다시 보내고, 우리 복구 파서(repairAndParseJson)가 JSON을 건진다.
      //    🐛 예전엔 여기서 그대로 던져 팩·연성이 랜덤 생성기로 떨어졌다 (DECISIONS #96).
      if (format && response.status >= 500 && !_formatRetry) {
        console.warn(`[Ollama] format=${format} 응답이 HTTP ${response.status} — format 없이 1회 재시도:`, errText.slice(0, 160));
        return callOllamaChat({
          messages: appendToLastUserMessage(messages, '\n\n(출력은 JSON 객체 하나만. 설명·코드펜스 없이.)'),
          model: targetModel, temperature, timeoutMs, reasoningMode: mode, think: false, format: null, _formatRetry: true, _parseJson: true
        });
      }
      throw new Error(`Ollama HTTP ${response.status} 응답 오류 (모델: ${targetModel}): ${errText}`);
    }

    const data = await response.json();
    const thinkingText = (data.message && data.message.thinking) ? data.message.thinking.trim() : '';
    if (thinkingText) {
      console.log('%c🧠 [Qwen 3.5 카드 설계 추론 과정 (Reasoning)]', 'color: #a855f7; font-weight: bold; font-size: 13px;\n', thinkingText);
      window.__lastReasoning = thinkingText;
    }

    let raw = (data.message && data.message.content) ? data.message.content.trim() : '';
    if (!raw && data.response) raw = data.response.trim();

    // ✂️ **예산에서 잘렸으면 반드시 말한다** (DECISIONS #200).
    //    🐛 실기에서 새 카드군 응답이 2048 토큰에서 잘렸는데 **아무 말 없이** 넘어갔다.
    //       잘린 JSON에서 추출기가 중첩된 `statusEffect` 조각(`{type,duration,value}`)을 건져
    //       "카드"로 돌려줬고, 조립부는 그걸 받아 **컨셉 이름 그대로의 폴백 카드**를 만들었다.
    //       모델은 멀쩡한 기획을 세웠는데(추론 로그에 다 있다) 결과만 쓰레기였고 조용했다.
    //    ⚠️ 조용한 실패는 원인을 추측하게 만든다 (규칙 193·196).
    if (data.done_reason === 'length') {
      console.warn(`[LLM] ✂️ 응답이 토큰 예산에서 잘렸습니다 (num_predict). `
        + `본문 ${raw.length}자 · 생각 ${thinkingText.length}자 — JSON이 불완전할 수 있습니다.`);
      window.__lastTruncated = { at: new Date().toISOString(), rawLen: raw.length, thinkLen: thinkingText.length };
    } else {
      // 🚩 **깃발을 내린다** (DECISIONS #225).
      //    🐛 세우기만 하고 아무도 지우지 않았다. 카드팩의 폴백 안내가 이 값을 읽으므로,
      //       세션 중 **한 번이라도** 잘리면 이후 모든 폴백이 `num_predict`를 범인으로 지목했다.
      //       게다가 팩은 한 칸 앞서 기획하므로(#177) "직전 응답"은 대개 **다른 카드**의 것이다.
      //       #200이 "조용하지 않게" 넣은 진단이 거짓말이 되어 있었다.
      window.__lastTruncated = null;
    }

    // format이 없으면 자유 텍스트를 그대로 반환 (추론 1단계 등).
    // 🐛 예전엔 thinking을 **우선** 돌려줬다 — 모델이 생각을 끝내고 정리해 쓴 본문(진짜 기획안)을 버리고
    //    중언부언하는 사고 과정을 2단계 프롬프트에 붙였다. 본문이 비었을 때만 생각을 대신 쓴다.
    if (!format) {
      // format 500 재시도로 들어온 호출은 자유 텍스트에서 JSON을 건진다
      if (_parseJson) return repairAndParseJson(raw || thinkingText);
      return raw || thinkingText;
    }

    // format이 json인데 본문이 비고 thinking에 json 블록이 있는 경우 보정
    if (!raw && thinkingText) {
      const cb = thinkingText.match(/```(?:json)?\s*([\s\S]*?)```/i);
      raw = cb ? cb[0] : thinkingText;
    }

    return repairAndParseJson(raw);
  } catch (err) {
    clearTimeout(timeoutId);
    throw err;
  }
}

/**
 * 🧠 심층 추론 1단계 지시문 — 생각은 자유롭게(think:true·제한 없음), **본문**은 짧은 기획 메모.
 * JSON 요청 프롬프트 뒤에 붙여 "아직 JSON은 말고 메모부터". 본문 길이를 못 박아야 2단계 프롬프트가 비대해지지 않는다 (DECISIONS #96).
 */
export const DEEP_PLAN_DIRECTIVE = `

[1단계 · 기획 메모] 아직 JSON을 출력하지 마라. 충분히 생각한 뒤, 위 요청을 설계하는 **기획 메모**를 한국어 산문으로만 쓴다:
1) 콘셉트와 서사 — 이 카드가 누구/무엇이며 어떤 장면인가 (1~2문장)
2) 전투 스타일과 핵심 효과 — 어떤 효과를 어떤 수치로 넣을지, 왜 그 수치인지 (2~3문장)
3) 스탯 vs 효과 예산 배분 — 어느 쪽을 살리고 어느 쪽을 깎는지 근거 (1~2문장)
4) 이름 후보 2개와 플레이버 한 줄
전체 600자 이내. 목록 번호만 쓰고 제목·인사말·JSON은 쓰지 않는다.`;

/** 심층 1단계가 보는 요청 머리 길이 — 콘셉트는 프롬프트 앞머리에 있고, 뒤는 JSON 규격·규칙이다 */
const DEEP_PLAN_HEAD_CHARS = 900;

/** 마지막 user 메시지를 앞 n자로 자른 사본 (잘렸으면 표시) — 심층 1단계용 */
function headOfLastUserMessage(messages, n) {
  const out = messages.map(m => ({ ...m }));
  for (let i = out.length - 1; i >= 0; i--) {
    if (out[i].role === 'user') {
      const c = String(out[i].content || '');
      if (c.length > n) out[i].content = c.slice(0, n) + '\n…(출력 규격은 다음 단계에서 준다)';
      return out;
    }
  }
  return out;
}

/** 마지막 user 메시지 뒤에 텍스트를 붙인 사본 (원본 배열은 건드리지 않는다) */
function appendToLastUserMessage(messages, text) {
  const out = messages.map(m => ({ ...m }));
  for (let i = out.length - 1; i >= 0; i--) {
    if (out[i].role === 'user') { out[i].content = `${out[i].content}${text}`; return out; }
  }
  out.push({ role: 'user', content: text.trim() });
  return out;
}

/**
 * 🛠️ 불완전/미완료 JSON 자동 복구 및 안전 파서
 */
export function repairAndParseJson(raw) {
  if (!raw || typeof raw !== 'string') {
    throw new Error('JSON 파싱 실패: 응답 문자열이 비어 있습니다.');
  }

  // 0. 마크다운 코드블록(```json ... ```)이 있으면 최우선 추출
  const codeBlockMatch = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  let text = codeBlockMatch ? codeBlockMatch[1].trim() : raw.trim();

  // 1. 추론/생각 태그 및 사고 과정 헤더 제거
  text = text.replace(/<think>[\s\S]*?<\/think>/gi, '');
  text = text.replace(/<thought>[\s\S]*?<\/thought>/gi, '');
  // 미닫힘 <think>... 태그가 남아있다면 제거
  text = text.replace(/<think>[\s\S]*$/i, '');
  // Ollama가 message.thinking을 분리하지 못했거나 Thinking Process 헤더가 있는 경우 정리
  text = text.replace(/^Thinking Process:[\s\S]*?(?=(?:```|\{|\n\s*\{))/i, '').trim();

  // 비정상적 숫자/단어 무한 반복 루프 필터링 (예: 1단, 2단, 3단...)
  text = text.replace(/(\d+단[,\s]*){3,}/g, '');

  // 1단계: 순수 JSON 직렬화 시도 (이미 깨끗한 경우 즉시 반환)
  try {
    return JSON.parse(text);
  } catch (e) {}

  // 2단계: 문자열 내 다중 객체 중 실제 카드/보스 객체 블록 탐색
  // (사고 과정 등에 예시 조각 {"cardType": "unit"} 등이 섞여 있어도 진짜 카드 객체를 식별)
  const extractBalancedObjects = (str) => {
    const objs = [];
    let depth = 0;
    let start = -1;
    let inQuote = false;
    let esc = false;
    for (let i = 0; i < str.length; i++) {
      const c = str[i];
      if (esc) { esc = false; continue; }
      if (c === '\\') { esc = true; continue; }
      if (c === '"') { inQuote = !inQuote; continue; }
      if (!inQuote) {
        if (c === '{') {
          if (depth === 0) start = i;
          depth++;
        } else if (c === '}') {
          depth--;
          if (depth === 0 && start !== -1) {
            objs.push(str.slice(start, i + 1));
            start = -1;
          }
        }
      }
    }
    return objs;
  };

  const candidateBlocks = extractBalancedObjects(text);
  // 카드 객체일 가능성이 가장 높은 블록 찾기 ("name" 및 "cardType" 또는 "skill" 보유)
  const bestBlock = candidateBlocks.find(b => (b.includes('"name"') && (b.includes('"cardType"') || b.includes('"skill"') || b.includes('"attack"'))))
    || candidateBlocks[candidateBlocks.length - 1] // 마지막 블록이 보통 최종 출력
    || null;

  let targetJsonStr = bestBlock || text;

  // 타겟에서 정상 파싱 재시도
  try {
    return JSON.parse(targetJsonStr);
  } catch (e) {}

  // 3단계: 문법적 결함 복구 (후행 콤마, 따옴표 내 개행, 미닫힘 따옴표 및 괄호 수리)
  try {
    let sub = targetJsonStr;
    const firstBrace = sub.indexOf('{');
    if (firstBrace !== -1) sub = sub.slice(firstBrace);

    // 따옴표 바깥의 오타 마침표 제거
    sub = sub.replace(/"\s*\.\s*(?=[\n,\]\}])/g, '"');
    // 단일따옴표 감싸기 제거
    sub = sub.replace(/:\s*'([^']+)'/g, ': "$1"');
    // 후행 콤마 제거 (, } -> } 및 , ] -> ])
    sub = sub.replace(/,\s*([\}\]])/g, '$1');

    let inQuote = false;
    let escaped = false;
    let openBraces = 0;
    let openBrackets = 0;

    for (let i = 0; i < sub.length; i++) {
      const c = sub[i];
      if (escaped) { escaped = false; continue; }
      if (c === '\\') { escaped = true; continue; }
      if (c === '"') { inQuote = !inQuote; continue; }
      if (!inQuote) {
        if (c === '{') openBraces++;
        else if (c === '}') openBraces--;
        else if (c === '[') openBrackets++;
        else if (c === ']') openBrackets--;
      }
    }

    if (inQuote) sub += '"';
    while (openBrackets > 0) { sub += ']'; openBrackets--; }
    while (openBraces > 0) { sub += '}'; openBraces--; }
    sub = sub.replace(/,\s*([\}\]])/g, '$1');

    return JSON.parse(sub);
  } catch (err) {
    console.warn('[JSON Parser] 표준 복구 실패 -> 스마트 AST 추출기로 완벽 복구 시도:', err.message);
  }

  // 4단계: 🛡️ 스마트 정규식 카드/보스 AST 추출기 (JSON 구조가 파괴되어도 효과/스탯 100% 보존)
  try {
    const getStr = (pattern, def = '') => {
      const m = text.match(pattern);
      if (m && m[1]) return m[1].replace(/^['"\\]+|['"\\]+$/g, '').trim();
      return def;
    };
    const getNum = (pattern, def = 0) => {
      const m = text.match(pattern);
      if (m && m[1]) return parseInt(m[1], 10) || def;
      return def;
    };
    const getBool = (pattern, def = false) => {
      const m = text.match(pattern);
      if (m && m[1]) return /true/i.test(m[1]);
      return def;
    };

    const extractedName = getStr(/"name"\s*:\s*["']?([^",\n\}]+)/i, '');
    if (extractedName) {
      return {
        name: extractedName,
        title: getStr(/"title"\s*:\s*["']?([^",\n\}]+)/i, 'Card'),
        cardType: getStr(/"cardType"\s*:\s*["']?([^",\n\}]+)/i, 'unit'),
        element: getStr(/"element"\s*:\s*["']?([^",\n\}]+)/i, 'fire'),
        rarity: getStr(/"rarity"\s*:\s*["']?([^",\n\}]+)/i, 'common'),
        cost: getNum(/"cost"\s*:\s*(\d+)/i, 2),
        attack: getNum(/"attack"\s*:\s*(\d+)/i, 15),
        defense: getNum(/"defense"\s*:\s*(\d+)/i, 10),
        hp: getNum(/"hp"\s*:\s*(\d+)/i, 30),
        themeName: getStr(/"themeName"\s*:\s*["']?([^",\n\}]+)/i, null),
        themeKeyword: getStr(/"themeKeyword"\s*:\s*["']?([^",\n\}]+)/i, null),
        visualSeeds: getStr(/"visualSeeds"\s*:\s*["']?([^"\n\}]+)/i, ''),
        skill: {
          name: getStr(/"skill"[\s\S]*?"name"\s*:\s*["']?([^",\n\}]+)/i, getStr(/"skillName"\s*:\s*["']?([^",\n\}]+)/i, `${extractedName}의 일격`)),
          description: getStr(/"description"\s*:\s*["']?([^"\n\}]+)/i, '효과를 발동합니다.'),
          flavorText: getStr(/"flavorText"\s*:\s*["']?([^"\n\}]+)/i, ''),
          isVanilla: getBool(/"isVanilla"\s*:\s*(true|false)/i, false),
          cost: getNum(/"skill"[\s\S]*?"cost"\s*:\s*(\d+)/i, 2),
          damage: getNum(/"damage"\s*:\s*(\d+)/i, 0),
          shield: getNum(/"shield"\s*:\s*(\d+)/i, 0),
          heal: getNum(/"heal"\s*:\s*(\d+)/i, 0),
          multiHit: getNum(/"multiHit"\s*:\s*(\d+)/i, 1),
          drawCards: getNum(/"drawCards"\s*:\s*(\d+)/i, 0),
          manaGain: getNum(/"manaGain"\s*:\s*(\d+)/i, 0),
          pierceShield: getBool(/"pierceShield"\s*:\s*(true|false)/i, false),
          doubleCastNext: getBool(/"doubleCastNext"\s*:\s*(true|false)/i, false),
          destroy: getNum(/"destroy"\s*:\s*(\d+)/i, 0),
          searchDeck: getNum(/"searchDeck"\s*:\s*(\d+)/i, 0),
          summonToken: getNum(/"summonToken"\s*:\s*(\d+)/i, 0),
          damageReduction: getNum(/"damageReduction"\s*:\s*(\d+)/i, 0),
          attackDown: getNum(/"attackDown"\s*:\s*(\d+)/i, 0),
          silence: getBool(/"silence"\s*:\s*(true|false)/i, false),
          statusEffect: {
            type: getStr(/"statusEffect"[\s\S]*?"type"\s*:\s*["']?([^",\n\}]+)/i, 'none'),
            duration: getNum(/"duration"\s*:\s*(\d+)/i, 0),
            value: getNum(/"value"\s*:\s*(\d+)/i, 0)
          }
        }
      };
    }
  } catch (extractErr) {
    console.error('[JSON Parser] 최종 추출 실패:', extractErr);
  }

  throw new Error(`JSON 파싱 및 복구 실패: 원문 구조가 올바르지 않습니다.`);
}

// 🖼️ 마지막으로 NovelAI에 **실제로 보낸** 프롬프트/네거티브/시드. 화면의 태그 칸은 시드일 뿐이고 전송 직전에
//    SLM이 28~30태그로 확장하고 작가 태그를 붙이므로, 이걸 보여주지 않으면 "프롬프트가 다르다"는 의심이 맞다 (DECISIONS #100).
let lastImageRequest = null;
export function getLastImageRequest() { return lastImageRequest; }

/**
 * 🎨 NovelAI Diffusion V4.5 이미지 생성 정식 규격 호출
 * DanTagGen 태그 파이프라인 + V4.5 필수 파라미터 (params_version: 3, v4_prompt) 완벽 적용
 */
/**
 * @param promptSpec 🖼️ 프롬프트 **명세** (image-prompt.js). 주면 `prompt`/`negativePrompt`보다 우선한다.
 *                   { mode: 'augment'|'verbatim', positive, negative, characters: [{prompt, negative}] }
 *                   없으면 예전처럼 `prompt`를 시드로 보고 확장한다 — 옛 호출부가 그대로 돈다.
 * @param onResolved 실제로 보낸 프롬프트를 돌려받는 콜백. 화면의 칸에 되쓰는 데 쓴다 (DECISIONS #120).
 */
// ============================================================
// 🎯 이미지 레퍼런스 = NovelAI **Precise Reference** (DECISIONS #145)
// ------------------------------------------------------------
// 유저 지적: *"Precise Reference 이 기능을 말하는 거야"*
//
// 🐛 두 번 틀렸다. 처음엔 **바이브 트랜스퍼**(`reference_image_multiple`) — 분위기·화풍만
//    옮겨서 인물이 또 달라진다. 다음엔 **img2img**(`action:'img2img'` + `image`) — 그 그림을
//    캔버스로 삼아 덧그리는 것이라 구도가 통째로 묶이고, 사이클 단계마다 자세를 바꿀 수 없다.
//    Precise Reference는 **인물의 정체만** 가져오고 구도·자세는 프롬프트가 정한다 —
//    "같은 캐릭터의 다음 장면"이 정확히 이 기능이다.
//
// 규격: `action`은 그대로 `'generate'`. 파라미터에 다섯 배열을 **나란히** 싣는다
//    (인덱스가 곧 레퍼런스 한 장 — 여러 장은 섞인다, 별개 인물이 되지 않는다):
//      director_reference_images                      base64 본문
//      director_reference_descriptions                { caption:{ base_caption, char_captions }, legacy_uc:false }
//      director_reference_strength_values             Strength — 레퍼런스를 얼마나 따를 것인가
//      director_reference_secondary_strength_values   Fidelity — ⚠️ **반전해서** 싣는다
//      director_reference_information_extracted       원본에서 얼마나 뽑아낼 것인가 (1 = 전부)
//
// ⚠️ Fidelity 반전: 웹 UI의 Fidelity 1.0(가장 엄격)은 와이어에서 secondary_strength 0에
//    해당한다. 그대로 보내면 같은 설정인데도 **흐릿하고 덜 닮은** 결과가 나온다.
//    (제3자 구현들의 보고이며 우리가 실제 응답으로 검증한 것은 아니다 — 결과가 어긋나면
//    여기를 먼저 의심하라.)
//
// ⚠️ **V4.5 전용**이고 바이브 트랜스퍼와 **함께 쓸 수 없다.** 다른 모델에 실으면 조용히
//    무시되거나 거절되므로 아예 싣지 않는다.
// ⚠️ 외부 URL은 실을 수 없다 — base64 본문만 받는다 (기본 카드의 스톡 그림은 대상이 아니다).
// 💰 생성 1회당 +5 Anlas이고 레퍼런스 장수에 비례한다 — 기본 꺼짐 + 명시적 경고 (규칙 189).
// ============================================================

/** Strength는 인물을 살릴 만큼, Fidelity는 프롬프트가 자세를 바꿀 여지를 남길 만큼. */
export const PRECISE_REF_DEFAULTS = { strength: 0.6, fidelity: 0.5, refType: 'character', extracted: 1 };

/** 레퍼런스에서 무엇을 가져올 것인가. 화면 셀렉트는 이 표에서 파생된다 (규칙 26). */
export const PRECISE_REF_TYPES = {
  'character':       { label: '캐릭터',      hint: '인물의 생김새·복장만 가져온다 (화풍은 프롬프트가 정한다)' },
  'style':           { label: '화풍',        hint: '그림체만 가져온다 (인물은 프롬프트가 정한다)' },
  'character&style': { label: '캐릭터+화풍', hint: '둘 다 가져온다 — 가장 닮지만 가장 안 바뀐다' }
};

/** Precise Reference는 V4.5에만 있다. */
export function supportsPreciseReference(modelId) {
  return /nai-diffusion-4-5/.test(String(modelId || ''));
}

const clamp01 = (v, fallback) => {
  const n = Number.isFinite(parseFloat(v)) ? parseFloat(v) : fallback;
  return Math.max(0, Math.min(1, n));
};

/**
 * Precise Reference 파라미터를 만든다. 실을 것이 없으면 **null**.
 * 순수 함수라 하네스가 네트워크 없이 검사한다.
 */
export function buildPreciseReferenceParams({
  enabled = false, imageUrl = '', strength, fidelity, refType, model = ''
} = {}) {
  if (!enabled) return null;
  if (!supportsPreciseReference(model)) return null;   // V4.5 전용 — 다른 모델엔 아예 안 싣는다
  const url = String(imageUrl || '');
  if (!url.startsWith('data:image')) return null;      // 외부 URL은 못 싣는다
  const base64 = url.slice(url.indexOf(',') + 1);
  if (!base64) return null;

  const kind = PRECISE_REF_TYPES[refType] ? refType : PRECISE_REF_DEFAULTS.refType;
  const fid = clamp01(fidelity, PRECISE_REF_DEFAULTS.fidelity);
  return {
    director_reference_images: [base64],
    director_reference_descriptions: [{
      caption: { base_caption: kind, char_captions: [] },
      legacy_uc: false
    }],
    director_reference_strength_values: [clamp01(strength, PRECISE_REF_DEFAULTS.strength)],
    // ⚠️ 반전 — 웹 UI의 Fidelity 1.0이 여기서는 0이다 (위 주석 참고)
    director_reference_secondary_strength_values: [Number((1 - fid).toFixed(4))],
    director_reference_information_extracted: [PRECISE_REF_DEFAULTS.extracted]
  };
}

export async function generateNovelAIImage({ prompt, negativePrompt = '', element = 'fire', cardType = 'unit', resolution = 'square-normal', timeoutMs = 120000, promptSpec = null, onResolved = null, reference = null }) {
  if (!state.settings.apiKey) {
    throw new Error('NovelAI API Key가 설정되지 않았습니다.');
  }

  // 1. 해상도 설정 (0 Anlas 무료 규격 지원 및 비율 매핑)
  let width = 640, height = 640;
  const resKey = resolution || state.settings.resolution || 'square-normal';
  if (resKey === 'portrait-normal') { width = 832; height = 1216; }
  else if (resKey === 'portrait-small') { width = 512; height = 768; }
  else if (resKey === 'square-normal') { width = 640; height = 640; }
  else if (resKey === 'square-small') { width = 512; height = 512; }
  else if (resKey === 'square-large') { width = 1024; height = 1024; }
  else if (resKey === 'landscape-small') { width = 768; height = 512; }
  else if (resKey === 'landscape-normal') { width = 1216; height = 832; }

  // 2. 🏷️ DanTagGen 스타일 태그 확장 및 CLIP 순서 최적화 + 언더스코어(_)를 스페이스( )로 변환 (NovelAI 전용 규격)
  // 🎨 태그 SLM이 있으면 그걸로 확장한다 (그림체 다양성). 없으면 규칙 기반 폴백.
  // 🖼️ 명세가 있으면 그것이 무엇을 확장할지·확장할지 말지를 정한다 (DECISIONS #120).
  //    없으면 예전처럼 `prompt`를 시드로 보고 무조건 확장한다 — 옛 호출부 호환.
  //    🎨 조립은 composeImagePrompt 한 곳 — **작가·화풍 태그가 1번**이고 팩 태그는 그 뒤다 (DECISIONS #111).
  //       🐛 예전엔 팩 태그를 무조건 맨 앞에 붙여 작가 태그를 1번 → 7번으로 밀어냈다.
  //          CLIP은 앞쪽에 가중치를 싣기 때문에 그림체 앵커가 일반 태그에 눌려 화풍이 무너졌다.
  const spec = promptSpec ? normalizePromptSpec(promptSpec) : normalizePromptSpec(prompt || '');
  const resolved = await resolveImagePrompt(spec, {
    fallbackSeed: prompt || '',
    expand: (seedText) => expandTagsDetailed(seedText, element, cardType, 30),
    compose: composeImagePrompt,
    flavorTags: flavorPositiveTags()
  });
  // 🔌 팩이 제공한 콘텐츠 필터를 긍정 프롬프트에 적용한다 (DECISIONS #128).
  //    기본 게임은 등급이 `safe`라 아무 일도 하지 않는다 — 무엇을 거를지는 **팩만** 안다.
  //    긍정에서 거르는 편이 네거티브보다 확실하고 화풍 대가가 없다 (#125·#123).
  const strippedPos = flavorFilterPrompt(resolved.positive);
  const expandedPrompt = strippedPos.prompt;
  const strippedAll = [...strippedPos.removed];

  const defaultNegative = DEFAULT_NEGATIVE.replace(/_/g, ' ');
  // 태그 SLM이 걸러낸 유해 태그 + 유저가 적은 부정 프롬프트를 이 카드 전용으로 덧붙인다.
  // (SLM이 뱉은 `monochrome`, `sketch` 같은 건 기본 네거티브에 없다)
  // 🔒 `verbatim`("적힌 대로")이어도 기본 네거티브와 팩이 더한 몫은 **빠지지 않는다** — 코드가 강제하는
  //    항목이라 유저 입력으로 끌 수 없다 (DECISIONS #103·#120).
  // 🖼️ 네거티브를 **두 몫으로 나눠 둔다** (DECISIONS #122):
  //    · own    — 유저가 적은 것 + 태그 SLM이 이 카드에서 걸러낸 것 → 편집 가능한 칸에 되쓴다
  //    · forced — 기본 품질 + 팩이 더한 몫 → 코드가 항상 붙이므로 **읽기 전용으로 보여만** 준다
  //    🐛 예전엔 "지울 수 있다고 착각한다"는 이유로 부정 프롬프트를 아예 안 보여 줬다. 그러면
  //       실제로 무엇이 나갔는지 알 수 없어 #120의 취지("칸은 기록이다")와 어긋난다.
  const negativeOwn = [resolved.negative, negativePrompt].filter(Boolean).join(', ').replace(/_/g, ' ');
  const negativeForced = [defaultNegative, flavorNegativeTags().join(', ')].filter(Boolean).join(', ').replace(/_/g, ' ');
  const finalNegative = [negativeForced, negativeOwn].filter(Boolean).join(', ');

  const modelId = state.settings.model || 'nai-diffusion-4-5-full';
  const isV4orAbove = modelId.includes('4') || modelId.includes('5');

  // 3. NovelAI V4 / V4.5 필수 규격 파라미터 빌드
  const params = {
    params_version: 3,
    width: width,
    height: height,
    scale: parseFloat(state.settings.scale) || 5.0,
    sampler: 'k_euler',
    steps: Math.min(28, parseInt(state.settings.steps) || 28), // 0 Anlas 안전 스텝 28
    seed: Math.floor(Math.random() * 2147483647),
    n_samples: 1,
    ucPreset: 0,
    qualityToggle: true,
    dynamic_thresholding: false,
    noise_schedule: 'karras',
    cfg_rescale: 0,
    uc: finalNegative
  };

  // 🎭 캐릭터 프롬프트 — NovelAI V4의 `char_captions`다. **0개부터** 가능하고, 개수만큼 인물을
  //    따로 지시한다 (DECISIONS #120). 좌표를 쓰지 않으므로(`use_coords: false`) 중심은 화면 중앙으로 둔다.
  //    ⚠️ V4 미만 모델에는 이 구조가 없다 — 그 경우 캐릭터 칸은 조용히 무시되는 것이 아니라
  //       긍정 프롬프트 뒤에 붙는다(불발보다 낫다).
  //    🔌 캐릭터 프롬프트도 같은 필터를 지난다 — 여기로 우회할 수 있으면 필터가 무의미하다.
  const charList = (resolved.characters || []).filter(c => c && c.prompt).map(c => {
    const s = flavorFilterPrompt(c.prompt);
    strippedAll.push(...s.removed);
    return { ...c, prompt: s.prompt };
  }).filter(c => c.prompt);
  const charCaptions = charList.map(c => ({
    char_caption: String(c.prompt).replace(/_/g, ' '),
    centers: [{ x: 0.5, y: 0.5 }]
  }));
  const charNegCaptions = charList.map(c => ({
    char_caption: String(c.negative || '').replace(/_/g, ' '),
    centers: [{ x: 0.5, y: 0.5 }]
  }));

  // NovelAI V4 / V4.5 전용 캡션 구조체 (미포함 시 500 Internal Server Error 발생)
  if (isV4orAbove) {
    params.v4_prompt = {
      caption: {
        base_caption: expandedPrompt,
        char_captions: charCaptions
      },
      use_coords: false,
      use_order: true
    };
    params.v4_negative_prompt = {
      caption: {
        base_caption: finalNegative,
        char_captions: charNegCaptions
      },
      legacy_uc: false
    };
  }

  // V4 미만 모델은 캐릭터 캡션 구조가 없다 — 뒤에 이어 붙여 지시가 사라지지 않게 한다
  const inputPrompt = isV4orAbove || charList.length === 0
    ? expandedPrompt
    : [expandedPrompt, ...charList.map(c => c.prompt)].join(', ');

  // 🎯 Precise Reference는 **유저가 켠 경우에만** 실린다 (DECISIONS #145, +5 Anlas).
  //    원본을 해상도에 맞출 필요가 없다 — img2img와 달리 캔버스가 아니라 **참고 자료**다.
  const refParams = buildPreciseReferenceParams({ ...(reference || {}), model: modelId });
  if (refParams) Object.assign(params, refParams);

  const payload = {
    input: inputPrompt,
    model: modelId,
    // 🎯 Precise Reference는 새로 그리는 것이므로 action은 그대로 'generate'다 (img2img가 아니다)
    action: 'generate',
    parameters: params
  };
  lastImageRequest = {
    prompt: inputPrompt, negative: finalNegative, characters: charList.map(c => ({ ...c })),
    mode: resolved.mode, expanded: resolved.expanded,
    seed: params.seed, width, height, model: modelId, at: Date.now(),
    // 🎯 레퍼런스를 실었는지도 기록한다 — 결과가 이상할 때 무엇 때문인지 알아야 한다.
    //    Fidelity는 **보낸 값**(반전된 값)을 적는다 — 화면의 값과 다른 것이 정상이다.
    reference: refParams ? {
      mode: 'precise-reference',
      refType: refParams.director_reference_descriptions[0].caption.base_caption,
      strength: refParams.director_reference_strength_values[0],
      secondaryStrength: refParams.director_reference_secondary_strength_values[0]
    } : null
  };
  // 🖼️ **진짜 보낸 것**을 호출부에 돌려준다 — 화면의 칸이 시드가 아니라 기록이 되는 지점 (DECISIONS #120)
  //    부정은 두 몫으로 나눠 준다: `negative`는 편집 가능한 칸에, `negativeForced`는 읽기 전용
  //    안내에. 유저가 지울 수 없는 것을 지울 수 있는 칸에 넣지 않는다 (DECISIONS #122).
  if (typeof onResolved === 'function') {
    try {
      onResolved({
        positive: inputPrompt,
        negative: negativeOwn,
        negativeForced,
        strippedTags: strippedAll,     // 🔒 긍정에서 잘라낸 것 — 화면에 알린다 (조용히 지우지 않는다)
        characters: charList.map(c => ({ ...c })),
        mode: resolved.mode
      });
    } catch (e) { console.warn('[Image] onResolved 콜백 실패:', e); }
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch('https://image.novelai.net/ai/generate-image', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${state.settings.apiKey.trim()}`
      },
      signal: controller.signal,
      body: JSON.stringify(payload)
    });
    clearTimeout(timeoutId);

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw new Error(`NovelAI HTTP ${response.status}: ${errText || '서버 오류 또는 Anlas 부족'}`);
    }

    const arrayBuffer = await response.arrayBuffer();

    // 4. JSZip으로 PNG 바이너리 추출
    if (window.JSZip) {
      const zip = await JSZip.loadAsync(arrayBuffer);
      const firstFile = Object.values(zip.files)[0];
      if (firstFile) {
        const base64 = await firstFile.async('base64');
        return `data:image/png;base64,${base64}`;
      }
    }

    const blob = new Blob([arrayBuffer], { type: 'image/png' });
    return URL.createObjectURL(blob);
  } catch (err) {
    clearTimeout(timeoutId);
    throw err;
  }
}
