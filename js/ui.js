// ui.js - 탭 전환 및 설정

import { state, saveSettingsToStorage } from './storage.js';
import { resetTagSlmCache } from './tag-slm.js';
// 🌐 메인 LLM 제공자 (DECISIONS #163)
import { llmProviderOptions, readLlmProvider, isLlmProvider, providerSpec,
         curatedModels, buildModelListRequest, extractModelList, DEFAULT_OLLAMA_URL } from './llm-providers.js';
import { getInstalledOllamaModels, llmApiKeyFor, resolveLlmAuth } from './ai-service.js';
import { escapeHtml } from './dom-utils.js';

export function switchTab(tabId) {
  document.querySelectorAll('.tab-content').forEach(el => el.classList.add('hidden'));
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.classList.remove('bg-gradient-to-r', 'from-amber-500', 'to-yellow-600', 'text-black', 'shadow-md');
    btn.classList.add('text-slate-300');
  });

  const tabContent = document.getElementById(`tab-${tabId}`);
  if (tabContent) tabContent.classList.remove('hidden');

  const activeBtn = document.getElementById(`nav-${tabId}`);
  if (activeBtn) {
    activeBtn.classList.add('bg-gradient-to-r', 'from-amber-500', 'to-yellow-600', 'text-black', 'shadow-md');
    activeBtn.classList.remove('text-slate-300');
  }

  if (tabId === 'deck' && window._renderGrimoire) window._renderGrimoire();
  if (tabId === 'forge') {
    if (window._updateForgePromptPreview) window._updateForgePromptPreview();
    if (window._refreshCustomThemes) window._refreshCustomThemes();   // ⚜️ 기존 카드군 목록 갱신
  }
  if (tabId === 'battle' && window._renderBattleUI) window._renderBattleUI();
  if (tabId === 'versus' && window._renderBattleUI) window._renderBattleUI();
  if (tabId === 'pack' && window._renderPackShop) window._renderPackShop();
  if (tabId === 'versus') {
    if (window._renderPvpPanel) window._renderPvpPanel();
    if (window._renderProfilePanel) window._renderProfilePanel();
    if (window.lucide) window.lucide.createIcons();
  }
}

export function checkCustomModelInput() {
  const select = document.getElementById('setting-model');
  const customInput = document.getElementById('setting-custom-model');
  if (select.value === 'custom') {
    customInput.classList.remove('hidden');
  } else {
    customInput.classList.add('hidden');
  }
}

export function checkCustomLlmInput() {
  const select = document.getElementById('setting-llm-model-select');
  const customInput = document.getElementById('setting-llm-model');
  if (select.value === 'custom') {
    customInput.classList.remove('hidden');
  } else {
    customInput.classList.add('hidden');
    customInput.value = select.value;
  }
}

export function openSettingsModal() {
  document.getElementById('setting-api-key').value = state.settings.apiKey || '';
  
  const modelSelect = document.getElementById('setting-model');
  const customInput = document.getElementById('setting-custom-model');
  const knownModels = ['nai-diffusion-4-5-full', 'nai-diffusion-4-5-curated', 'nai-diffusion-4-full', 'nai-diffusion-4-curated', 'nai-diffusion-3'];
  
  if (knownModels.includes(state.settings.model)) {
    modelSelect.value = state.settings.model;
    customInput.classList.add('hidden');
  } else {
    modelSelect.value = 'custom';
    customInput.value = state.settings.model || '';
    customInput.classList.remove('hidden');
  }

  // LLM 모델 선택기 동기화
  const llmSelect = document.getElementById('setting-llm-model-select');
  const llmInput = document.getElementById('setting-llm-model');
  const curLlm = state.settings.llmModel || 'hf.co/bartowski/Qwen_Qwen3.5-4B-GGUF:Q4_K_M';
  const knownLlms = [
    'hf.co/bartowski/Qwen_Qwen3.5-4B-GGUF:Q4_K_M',
    'hf.co/bartowski/Qwen_Qwen3.5-4B-GGUF:Q5_K_M',
    'hf.co/AtomicChat/Qwen3.5-4B-GGUF:Q4_K_M',
    'qwen3.5:4b',
    'qwen2.5:3b',
    'qwen2.5:7b',
    'qwen2.5:1.5b'
  ];

  if (knownLlms.includes(curLlm)) {
    if (llmSelect) llmSelect.value = curLlm;
    if (llmInput) {
      llmInput.value = curLlm;
      llmInput.classList.add('hidden');
    }
  } else {
    if (llmSelect) llmSelect.value = 'custom';
    if (llmInput) {
      llmInput.value = curLlm;
      llmInput.classList.remove('hidden');
    }
  }

  document.getElementById('setting-resolution').value = state.settings.resolution || 'square-normal';
  document.getElementById('setting-steps').value = state.settings.steps || 28;
  document.getElementById('setting-scale').value = state.settings.scale || 5.0;
  document.getElementById('setting-llm-url').value = state.settings.llmUrl || 'http://localhost:11434';
  paintLlmProvider();   // 🌐 제공자 선택칸·키 칸·안내 (DECISIONS #163)
  paintModelChoices();  // 📋 그 제공자의 모델 목록 (DECISIONS #165)
  const embedEl = document.getElementById('setting-embed-model');
  if (embedEl) embedEl.value = state.settings.embedModel || 'bge-m3';
  const slmPreset = document.getElementById('setting-tag-slm-preset');
  if (slmPreset) slmPreset.value = state.settings.tagSlmPreset || 'tipo';
  const slmModel = document.getElementById('setting-tag-slm-model');
  if (slmModel) slmModel.value = state.settings.tagSlmModel || '';
  const slmIp = document.getElementById('setting-tag-slm-ip');
  if (slmIp) slmIp.value = state.settings.tagSlmIpPolicy || 'auto';
  const slmArtist = document.getElementById('setting-tag-slm-artist');
  if (slmArtist) slmArtist.value = state.settings.tagSlmArtistMode || 'slm';
  const slmArtists = document.getElementById('setting-tag-slm-artists');
  if (slmArtists) slmArtists.value = state.settings.tagSlmArtists || '';

  const rModeEl = document.getElementById('setting-reasoning-mode');
  if (rModeEl) rModeEl.value = state.settings.reasoningMode || 'fast';

  document.getElementById('settings-modal').classList.remove('hidden');
  document.getElementById('settings-modal').classList.add('flex');
}

/**
 * 🧠 추론 모드 선택칸 넷(설정·연성·카드팩·보스 연성)을 저장된 설정으로 맞춘다.
 * 🐛 예전엔 저장 시 연성 칸만 맞췄고 부팅 시엔 아무 칸도 맞추지 않았다 — 설정에서 "심층"을 골라도
 *    카드팩·보스 연성은 HTML 기본값 "초고속"으로 돌았다 (DECISIONS #96). 각 화면 칸은 그 자리에서 바꿔 쓸 수 있다.
 */
export function syncReasoningSelects() {
  const mode = state.settings.reasoningMode || 'fast';
  for (const id of ['setting-reasoning-mode', 'forge-reasoning-mode', 'pack-reasoning-select', 'boss-forge-reasoning-mode']) {
    const el = document.getElementById(id);
    if (el) el.value = mode;
  }
}

export function closeSettingsModal() {
  document.getElementById('settings-modal').classList.add('hidden');
  document.getElementById('settings-modal').classList.remove('flex');
}

export function saveSettingsFromModal() {
  state.settings.apiKey = document.getElementById('setting-api-key').value.trim();
  
  const modelSelect = document.getElementById('setting-model');
  if (modelSelect.value === 'custom') {
    state.settings.model = document.getElementById('setting-custom-model').value.trim() || 'nai-diffusion-4-5-full';
  } else {
    state.settings.model = modelSelect.value;
  }

  // LLM 모델 저장
  const llmSelect = document.getElementById('setting-llm-model-select');
  const llmInput = document.getElementById('setting-llm-model');
  if (llmSelect && llmSelect.value === 'custom') {
    state.settings.llmModel = llmInput.value.trim() || 'qwen2.5:3b';
  } else if (llmSelect) {
    state.settings.llmModel = llmSelect.value;
  } else {
    state.settings.llmModel = llmInput ? llmInput.value.trim() : 'qwen2.5:3b';
  }

  const rModeEl = document.getElementById('setting-reasoning-mode');
  if (rModeEl) state.settings.reasoningMode = rModeEl.value;
  syncReasoningSelects();

  state.settings.resolution = document.getElementById('setting-resolution').value;
  state.settings.steps = Math.min(28, parseInt(document.getElementById('setting-steps').value) || 28);
  state.settings.scale = parseFloat(document.getElementById('setting-scale').value) || 5.0;
  // 🌐 제공자·키를 먼저 확정한다 — URL 기본값이 제공자마다 다르다 (DECISIONS #163)
  const provEl = document.getElementById('setting-llm-provider');
  if (provEl && isLlmProvider(provEl.value)) state.settings.llmProvider = provEl.value;
  const keyEl = document.getElementById('setting-llm-key');
  if (keyEl) {
    const prov = readLlmProvider(state.settings);
    if (!state.settings.llmKeys) state.settings.llmKeys = {};
    // ⚠️ 빈 칸으로 저장했다고 **지우지 않는다** — 칸은 비어 보여도 키는 남아 있을 수 있다
    //    (password 칸이라 값을 안 되쓰는 경우가 있다). 지우려면 "삭제"를 따로 만들어야 한다.
    const typed = keyEl.value.trim();
    if (typed) state.settings.llmKeys[prov] = typed;
  }
  const provSpec = providerSpec(readLlmProvider(state.settings));
  state.settings.llmUrl = document.getElementById('setting-llm-url').value.trim() || provSpec.defaultUrl;
  // 🖥️ 로컬 Ollama 주소는 **따로** 저장한다 (DECISIONS #168) — 임베딩·태그 SLM이 쓴다
  const ollamaUrlEl2 = document.getElementById('setting-ollama-url');
  if (ollamaUrlEl2) state.settings.ollamaUrl = ollamaUrlEl2.value.trim() || DEFAULT_OLLAMA_URL;
  const embedInput = document.getElementById('setting-embed-model');
  if (embedInput) state.settings.embedModel = embedInput.value.trim() || 'bge-m3';
  const slmPresetEl = document.getElementById('setting-tag-slm-preset');
  if (slmPresetEl) state.settings.tagSlmPreset = slmPresetEl.value;
  const slmModelEl = document.getElementById('setting-tag-slm-model');
  if (slmModelEl) state.settings.tagSlmModel = slmModelEl.value.trim();
  const slmIpEl = document.getElementById('setting-tag-slm-ip');
  if (slmIpEl) state.settings.tagSlmIpPolicy = slmIpEl.value;
  const slmArtistEl = document.getElementById('setting-tag-slm-artist');
  if (slmArtistEl) state.settings.tagSlmArtistMode = slmArtistEl.value;
  const slmArtistsEl = document.getElementById('setting-tag-slm-artists');
  if (slmArtistsEl) state.settings.tagSlmArtists = slmArtistsEl.value.trim();

  // 모델·프리셋이 바뀌었을 수 있으므로 설치 여부 캐시를 버린다
  // (안 하면 모델을 새로 깔아도 계속 규칙 기반으로 폴백한다)
  resetTagSlmCache();

  saveSettingsToStorage();
  closeSettingsModal();
  alert(`설정이 저장되었습니다!\n적용된 이미지 모델: ${state.settings.model}\n적용된 LLM: ${state.settings.llmModel}\n추론 모드: ${state.settings.reasoningMode === 'deep' ? '🧠 심층 추론 (생각 무제한 · 카드당 1.5~3분)' : '⚡ 초고속 모드 (3~6초)'}`);
}

// ============================================================
// 🌐 메인 LLM 제공자 선택 (DECISIONS #163)
// ------------------------------------------------------------
// 선택지·기본 URL·기본 모델·브라우저 제약은 전부 `LLM_PROVIDERS` 표에서 온다 (규칙 199).
// ⚠️ 브라우저 제약(CORS·키 평문 저장)을 **반드시 화면에 보여야** 한다 — 안 보이면
//    "왜 안 되는지" 알 수 없는 실패가 된다 (규칙 71).
// ============================================================

/** 제공자 선택칸·키 칸·안내문을 지금 설정에 맞춘다 */
export function paintLlmProvider() {
  const sel = document.getElementById('setting-llm-provider');
  if (!sel) return;
  const opts = llmProviderOptions();
  if (sel.options.length !== opts.length) {
    sel.innerHTML = opts.map(o => `<option value="${o.key}">${escapeHtml(o.label)}</option>`).join('');
  }
  const cur = readLlmProvider(state.settings);
  sel.value = cur;

  const spec = opts.find(o => o.key === cur) || opts[0];
  const note = document.getElementById('setting-llm-note');
  if (note) note.innerText = spec.browserNote || '';

  const keyRow = document.getElementById('setting-llm-key-row');
  if (keyRow) keyRow.classList.toggle('hidden', !spec.needsKey);
  const hint = document.getElementById('setting-llm-key-hint');
  if (hint) hint.innerText = spec.keyHint ? `— ${spec.keyHint}` : '';
  const keyEl = document.getElementById('setting-llm-key');
  if (keyEl) {
    // 🔐 저장된 키를 그대로 되쓰지 않는다 — 화면에 평문으로 띄울 이유가 없다.
    //    대신 **있다/없다**만 알려 준다. 새로 입력하면 그때 덮어쓴다.
    const has = !!((state.settings.llmKeys || {})[cur] || '').trim();
    keyEl.value = '';
    keyEl.placeholder = has ? '저장된 키가 있습니다 (바꾸려면 새로 입력)' : '여기에 붙여 넣으세요';
  }
  const urlLabel = document.getElementById('setting-llm-url-label');
  if (urlLabel) urlLabel.innerText = cur === 'ollama' ? '로컬 LLM 엔드포인트 URL' : '엔드포인트 URL (기본값 그대로 두어도 됩니다)';

  // 🖥️ 메인 LLM이 클라우드일 때만 "로컬 Ollama 주소" 칸을 보인다 (DECISIONS #168).
  //    Ollama일 때는 위 URL이 곧 그 주소라 칸이 둘이면 헷갈린다 (규칙 85).
  const ollamaRow = document.getElementById('setting-ollama-url-row');
  if (ollamaRow) ollamaRow.classList.toggle('hidden', cur === 'ollama');
  const ollamaUrlEl = document.getElementById('setting-ollama-url');
  if (ollamaUrlEl) ollamaUrlEl.value = state.settings.ollamaUrl || DEFAULT_OLLAMA_URL;
}

/** 제공자를 바꾸면 URL·모델 기본값을 그 제공자의 것으로 갈아 끼운다 */
export function onLlmProviderChange(key) {
  if (!isLlmProvider(key)) return;
  state.settings.llmProvider = key;
  const spec = providerSpec(key);
  // ⚠️ URL·모델은 제공자마다 완전히 다르다. 안 바꾸면 Ollama 주소로 OpenAI를 부르게 된다.
  const urlEl = document.getElementById('setting-llm-url');
  if (urlEl) urlEl.value = spec.defaultUrl;
  const modelEl = document.getElementById('setting-llm-model');
  if (modelEl) modelEl.value = spec.defaultModel;
  paintLlmProvider();
  paintModelChoices();   // 📋 제공자가 바뀌면 모델 목록도 그 제공자 것으로 (DECISIONS #165)
}

// ============================================================
// 📋 모델 목록 — 제공자별 기본 목록 + 실시간 조회 (DECISIONS #165)
// ------------------------------------------------------------
// 유저 요청: *"모델이 로컬만 있는데 각 서비스 제공자에 맞게 추가하거나
//            실시간으로 받아와서 고를 수 있나?"*
//
// ⚠️ 실시간 조회는 **버튼**이다. 설정 창을 열 때마다 자동으로 부르면 매번 네트워크를 타고,
//    키가 틀렸을 때 창을 열 수도 없게 된다. (조회는 GET이라 돈은 안 나간다)
// ⚠️ **직접 입력 칸을 없애지 않는다.** 목록에 없는 모델을 쓰는 사람이 막히면 안 된다 —
//    셀렉트의 `custom`이 그 자리다 (규칙 92: 셀렉트를 만들면 읽는 코드도 만들 것).
// ============================================================

/** 셀렉트를 이 목록으로 채운다. 지금 값은 목록에 없어도 **살려 둔다**. */
function fillModelSelect(models, { keepCurrent = true } = {}) {
  const sel = document.getElementById('setting-llm-model-select');
  const input = document.getElementById('setting-llm-model');
  if (!sel) return;
  const cur = (input && input.value.trim()) || state.settings.llmModel || '';
  const list = [...new Set(models.filter(Boolean))];
  // 🐛 지금 쓰는 모델이 목록에 없으면 셀렉트가 그걸 **조용히 버린다** — 저장 때 다른 모델로
  //    바뀐다. 그래서 앞에 끼워 넣는다.
  if (keepCurrent && cur && !list.includes(cur)) list.unshift(cur);
  sel.innerHTML = list.map(m => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join('')
    + '<option value="custom">✏️ 직접 입력…</option>';
  if (cur && list.includes(cur)) sel.value = cur;
  if (input) input.value = cur;
}

/** 제공자를 바꿨을 때 그 제공자의 기본 목록으로 갈아 끼운다 */
export function paintModelChoices() {
  const prov = readLlmProvider(state.settings);
  fillModelSelect(curatedModels(prov));
  const st = document.getElementById('setting-llm-model-status');
  if (st) st.innerText = prov === 'ollama'
    ? '로컬 설치 목록은 "목록 불러오기"로 가져옵니다.'
    : '기본 목록입니다. "목록 불러오기"를 누르면 제공자가 지금 주는 목록을 받아옵니다.';
}

/**
 * 🔄 제공자에게 모델 목록을 **실시간으로** 받아 온다.
 * 실패해도 기본 목록은 그대로 남는다 — 창이 죽지 않는다.
 */
export async function refreshLlmModels() {
  const st = document.getElementById('setting-llm-model-status');
  const say = (msg) => { if (st) st.innerText = msg; };
  const prov = readLlmProvider(state.settings);
  const urlEl = document.getElementById('setting-llm-url');
  const baseUrl = (urlEl && urlEl.value.trim()) || providerSpec(prov).defaultUrl;
  say('불러오는 중…');

  try {
    if (prov === 'ollama') {
      // 🖥️ 로컬은 전용 경로가 있다 — 실제 **설치된** 모델을 준다
      const models = await getInstalledOllamaModels(baseUrl);
      if (models.length === 0) { say('설치된 모델을 찾지 못했습니다 (Ollama가 떠 있는지 확인하세요).'); return; }
      fillModelSelect(models);
      say(`설치된 모델 ${models.length}개를 불러왔습니다.`);
      return;
    }
    // ☁️ 클라우드 — 입력 중인 키를 우선 쓴다(아직 저장 전일 수 있다)
    const keyEl = document.getElementById('setting-llm-key');
    const apiKey = ((keyEl && keyEl.value.trim()) || llmApiKeyFor(prov) || '').trim();
    // 🐛 키가 없다고 **미리 막지 않는다.** 실측: Vercel Gateway의 `/v1/models`는 인증 헤더가
    //    **없을 때** 공개 목록을 준다(200). 틀린 키를 보내면 오히려 401이다. 미리 막으면
    //    키를 넣기 전에는 목록을 볼 수 없게 된다 — 그냥 보내고 제공자의 답을 보여 준다.
    // 🔑 인증은 **한 자리**에서 얻는다 (DECISIONS #167). 🐛 예전엔 여기서 키를 그대로
    //    Bearer에 실어, 서비스 계정 JSON을 넣은 사람은 목록 조회가 **401**이었다 —
    //    생성 호출만 토큰 교환을 하고 있었다.
    const auth = await resolveLlmAuth(prov, apiKey, baseUrl);
    const req = buildModelListRequest(prov, { baseUrl: auth.baseUrl, apiKey: auth.bearer });
    if (!req) { say('이 제공자는 목록 조회를 지원하지 않습니다.'); return; }
    const resp = await fetch(req.url, { headers: req.headers });
    if (!resp.ok) {
      const t = await resp.text().catch(() => '');
      say(`목록 조회 실패 (HTTP ${resp.status}): ${t.slice(0, 120)}`);
      return;
    }
    const models = extractModelList(prov, await resp.json());
    if (models.length === 0) { say('응답에서 모델을 찾지 못했습니다 — 기본 목록을 그대로 씁니다.'); return; }
    fillModelSelect(models);
    // ⚠️ Vertex 목록은 **전역 카탈로그**다 (DECISIONS #166: 프로젝트 경로 GET이 CORS로 막혀
    //    퍼블리셔 경로를 쓴다). 그래서 이 지역·프로젝트에서 못 쓰는 모델이 섞여 있다 —
    //    유저가 거기서 고른 모델이 404가 났다 (#169). 목록을 줄일 방법이 없으니 **말해 준다**.
    say(prov === 'vertex'
      ? `${models.length}개를 불러왔습니다. ⚠️ 이 목록은 구글의 **전역 카탈로그**라 이 지역·프로젝트에서 못 쓰는 모델도 있습니다 — 404가 나면 gemini-2.0-flash 같은 GA 모델로 시험해 보세요.`
      : `${models.length}개를 불러왔습니다.`);
  } catch (e) {
    // 🌐 CORS·네트워크는 브라우저에서 TypeError로만 보인다 (규칙 231)
    say(`목록 조회 실패: ${e.message}. 기본 목록을 그대로 씁니다.`);
  }
}
