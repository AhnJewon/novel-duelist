// card-pack.js - 5장 부스터 팩 개봉 및 LLM / NovelAI 실시간 순차 연성 시스템

import { state, saveCardsToStorage, saveActiveDeckToStorage, saveSettingsToStorage, optimizeCardImage, MAX_DECK_SIZE } from './storage.js';
import { createCardElement } from './card-renderer.js';
import { audio } from './audio.js';
import { rollRandomRarity, RARITY_BALANCE_CAPS, RARITY_STYLE, ELEMENT_CONFIG, sanitizeAndClampCardData, buildStructurePassive, describeStructurePassive, normalizeStructurePassive } from './config.js';

import { checkOllamaOnline, callOllamaChat, generateNovelAIImage } from './ai-service.js';
import { createPromptSpec, recordUsedPrompt } from './image-prompt.js';   // 🖼️ 프롬프트 명세 (DECISIONS #120)
import { buildVisualPromptFromCard } from './dan-tag-gen.js';
import { registerNewArchetype, buildArchetypePayload, findMatchingArchetype, getRelevantArchetypesPrompt, enforceKeywordInName, pickArchetypeForElement } from './archetype-service.js';
import { escapeHtml } from './dom-utils.js';
import { coerceCardElement, getAllowedElements, playstyleGuide, playstyleOptionsForPrompt, inferPlaystyle } from './archetype-identity.js';
// ⚡ 연계 액션 안내·enum은 손으로 베끼지 않고 표에서 파생한다 (DECISIONS #135)
import { comboActionGuide, comboActionEnum, multiComboGuide } from './archetype-combos.js';
import { COMBO_TRIGGERS } from './archetype-identity.js';   // ⏳ 진화 조건 라벨 (DECISIONS #179)
import { readThemeKeywords, readArchetypeConcept, readSubKeywords } from './archetype-identity.js';   // 🔑 이름 키워드는 여러 개일 수 있다 (규칙 206) · 📝 자연어 설계 컨셉 (#183)
import { trapTriggerEnum } from './trap-system.js';      // 🪤 발동조건 enum은 표에서 (규칙 199 · #225)
import { statusTypeEnum } from './status-effects.js';    // 💫 상태이상 enum도 표에서 (#225)
import { comboStatusGuide, comboStatusEnum, comboTriggerEnum, comboScalingEnum, comboScopeEnum,
         comboTriggerGuide, comboScalingGuide, comboScopeGuide } from './archetype-identity.js';
import { coerceCardRaces, RACE_CONFIG, getAllowedRaces } from './races.js';   // 🧬 종족 (DECISIONS #106)
import { isCycleRole } from './cycle-roles.js';   // 📜 유산 역할 (DECISIONS #107)
import { activationCostEnum, activationCostGuide, isActivationCost } from './activation-cost.js';
import { cardKeywordEnum } from './card-keywords.js';
import { isCardSex } from './card-sex.js';        // ⚥ 성별 축 (DECISIONS #140)
import { buildNamingRule, nameMatchesType, fixCardName, conceptTypeHint, retuneNameToElement, MAX_CARD_NAME_LEN, rollNameShape, ELEMENT_NAME_WORDS } from './card-naming.js';
import { battleRng } from './rng.js';
import { acquireCard, pickExistingCardForDuplicate, getDust } from './card-copies.js';
import { applyLlmDescription } from './card-describe.js';
import { cardTypeRules, cardTypeVisualRule } from './card-type-rules.js';
import { rollEffectRole, effectRoleDirective, enforceEffectRole, rollTrapTrigger, trapTriggerDirective, hasAnyEffect,
         rollNewRaceSlot, raceDirective, rollCardRace, rollSubjectCount, subjectCountDirective,
         rollEvolveCondition, evolveConditionDirective,
         rollThemeKeywordCount, themeKeywordCountDirective, themeCombosSchemaLine, themeStatusesSchemaLine, rollActivatedSlot, activatedSchemaLine, activatedDirective,
         rollCostForPlaystyle, rollCardTypeForPlaystyle,
         modelDiscretionDirective, proposeEffectDirective, proposeEffectSchemaLine, PACK_PROPOSE_SLOT_CHANCE,
         rollElementPolicy, rollElementSet, elementPolicyDirective,
         rollKeywordInName, keywordInNameDirective, subKeywordDirective, newArchetypeNameDirective } from './card-design-roll.js';
import { isLargeModel } from './llm-providers.js';   // 🪜 모델 등급별 제약 (DECISIONS #186)
import { registerNewRace } from './race-service.js';   // 🧬 새 종족 등록·게이트 (DECISIONS #108)
import { readProposedEffects } from './card-validator.js';   // 🗒️ 제안된 효과 읽기 (DECISIONS #191)
import { recordEffectRequest } from './effect-requests.js';   // 🗒️ 미구현 효과 장부 (DECISIONS #186)
import { flavorConceptDirective, flavorStatusTypes } from './local-flavor.js';   // 🎭 로컬 플레이버 팩

export const PACK_THEMES = {
  fire_dark: {
    id: 'fire_dark',
    name: '칠흑의 화염 부스터 팩',
    icon: '🔥',
    elements: ['fire', 'dark'],
    bg: 'from-red-950 via-purple-950 to-black',
    border: 'border-red-500/70',
    glow: 'shadow-red-600/40',
    desc: '작열하는 화염과 심연의 암흑 속성 소환수 및 공격 주문 집중'
  },
  water_holy: {
    id: 'water_holy',
    name: '서리와 성역 부스터 팩',
    icon: '💧',
    elements: ['water', 'holy'],
    bg: 'from-cyan-950 via-amber-950 to-black',
    border: 'border-cyan-500/70',
    glow: 'shadow-cyan-600/40',
    desc: '빙결 제어, 신성한 무적 방어막 및 수호 건축물 집중'
  },
  lightning_nature: {
    id: 'lightning_nature',
    name: '천둥과 대자연 부스터 팩',
    icon: '⚡',
    elements: ['lightning', 'nature'],
    bg: 'from-yellow-950 via-emerald-950 to-black',
    border: 'border-yellow-500/70',
    glow: 'shadow-yellow-600/40',
    desc: '초고속 번개 연타, 마나 증폭 및 세계수의 맹독 패시브 집중'
  },
  allround: {
    id: 'allround',
    name: '차원의 마스터 올라운더 팩',
    icon: '🌌',
    elements: ['fire', 'water', 'lightning', 'holy', 'dark', 'nature'],
    bg: 'from-purple-950 via-indigo-950 to-black',
    border: 'border-amber-400/80',
    glow: 'shadow-amber-500/50',
    desc: '6대 모든 원소와 소환수/주문/건축물이 고루 등장하는 특수 팩'
  },
  // 🎯 5번째 팩 — 카드군을 직접 지정해서 뽑는다.
  //    카드군마다 팩을 만들면 종류가 폭발하므로, 이 팩 하나에서 셀렉트로 고른다.
  archetype_focus: {
    id: 'archetype_focus',
    name: '카드군 집중 부스터 팩',
    icon: '⚜️',
    elements: ['fire', 'water', 'lightning', 'holy', 'dark', 'nature'],
    bg: 'from-amber-950 via-slate-900 to-black',
    border: 'border-cyan-400/70',
    glow: 'shadow-cyan-500/40',
    desc: '원하는 카드군을 지정해 그 카드군 카드와 범용 카드만 집중적으로 뽑습니다',
    needsArchetypePick: true   // 이 팩만 카드군 선택 UI를 띄운다
  }
};

let currentPackTheme = 'allround';
let isPackOpening = false;
let openedPackCards = [];

// ⚠️ 컨셉은 카드 타입별로 고르게 넣으세요.
//    pickConceptForType()이 타입에 맞는 컨셉을 찾는데, 그 타입 컨셉이 하나도 없으면
//    중립 컨셉으로 폴백하고 결국 이름이 어긋납니다.
//    타입 판정은 **끝 단어**로 합니다 (card-naming.js의 head 목록).
const THEME_CONCEPTS = {
  fire_dark: [
    '지옥불을 휘감은 흑염룡의 검사', '종말의 헬파이어 메테오 스트라이크', '심연의 마왕 벨제부브 제단',
    '그림자 속의 암흑 뱀파이어', '작열하는 화염의 포탑', '칠흑의 영혼 수확술',
    '업화의 불길 올가미', '어둠에 잠긴 배신의 함정'
  ],
  water_holy: [
    '서리 궁전의 빙결 여왕', '아이기스의 수호 결계 요새', '시간을 되돌리는 빛의 신전',
    '절대영도의 눈보라 주술', '성역의 대천사 발키리', '치유와 정화의 신성 분수대',
    '얼어붙은 심판의 봉인', '성역을 침범한 자의 올가미'
  ],
  lightning_nature: [
    '천벌의 뇌창을 든 발키리', '세계수의 마나 증폭 수정탑', '맹독을 품은 엘프 대궁수',
    '초전도 번개 폭풍 스트라이크', '대자연의 에메랄드 골렘', '연쇄 감전의 비전 결계',
    '가시덩굴의 매복', '천둥이 내리치는 역습'
  ],
  allround: [
    '환상의 원소 마도사', '시공간 균열의 마나 첨탑', '천체의 비전 폭격',
    '심연의 암살자 레이븐', '빛의 수호 성벽', '천둥의 무투가 안드로이드',
    '차원을 가르는 반격', '운명을 뒤집는 계략'
  ]
};

/**
 * 이번에 뽑을 카드 타입에 어울리는 컨셉을 고른다.
 *
 * 컨셉 목록에는 소환수·주문·건축물이 섞여 있다. 타입과 무관하게 집으면
 * 건축물 카드에 인물 컨셉이 들어가 이름이 어긋난다.
 * 타입 힌트가 없는(중립) 컨셉은 아무 타입에나 써도 되므로 후보에 포함한다.
 */
export function pickConceptForType(concepts, cardType, seedIdx = 0, used = null) {
  if (!Array.isArray(concepts) || concepts.length === 0) return null;
  const exact = [];
  const neutral = [];
  for (const c of concepts) {
    const hint = conceptTypeHint(c);
    if (hint === cardType) exact.push(c);
    else if (!hint) neutral.push(c);
  }
  // 🐛 예전엔 `exact.length ? exact : neutral`이었다. 전용 컨셉이 **하나라도** 있으면
  //    중립을 통째로 버려서, allround의 소환수 전용이 1개뿐인 탓에 **소환수 네 장이
  //    전부 같은 이름**으로 나왔다 (유저 신고). 바로 위 주석이 "중립은 아무 타입에나
  //    써도 되므로 후보에 포함한다"라고 적혀 있었는데 코드가 정반대였다.
  //    전용을 앞에 두어 우선순위는 그대로 지킨다.
  const pool = [...exact, ...neutral];
  if (!pool.length) return null;
  // 🏷️ 한 팩 안에서는 같은 컨셉을 다시 쓰지 않는다 — 아직 안 쓴 것이 남아 있는 동안은.
  //    seedIdx만으로는 `i % pool.length`라 풀이 작으면 곧바로 겹친다.
  if (used) {
    const fresh = pool.filter(c => !used.has(c));
    if (fresh.length) {
      const pick = fresh[seedIdx % fresh.length];
      used.add(pick);
      return pick;
    }
  }
  return pool[seedIdx % pool.length];
}

// ============================================================
// 🖼️ 등급별 이미지 생성 선택 (DECISIONS #143)
// ------------------------------------------------------------
// 팩 한 번에 5장인데 NovelAI 생성은 장당 수십 초다. 유저가 "레전더리만 그린다"처럼
// 고를 수 있게 한다. 끈 등급은 목업으로 나오고, 크롭 모달에서 언제든 뽑을 수 있다.
//
// ⚠️ 선택지는 `RARITY_STYLE` 표에서 유도한다 — 등급을 추가해도 화면이 따라온다 (규칙 26).
// ============================================================

/** 기본값: 전부 생성 (지금까지의 동작) */
export function packImageRarities() {
  const saved = state.settings && state.settings.packImageRarities;
  if (Array.isArray(saved)) return saved;
  return Object.keys(RARITY_STYLE);
}

export function shouldGenerateImageFor(rarity) {
  return packImageRarities().includes(rarity || 'common');
}

/** 체크박스를 표에서 그린다. 팩 화면을 열 때마다 설정과 맞춘다. */
export function refreshPackImageRarityUI() {
  const host = document.getElementById('pack-image-rarities');
  if (!host) return;
  const on = packImageRarities();
  host.innerHTML = Object.entries(RARITY_STYLE).map(([key, spec]) => `
    <label class="flex items-center gap-1 cursor-pointer select-none" title="${escapeHtml(key)}">
      <input type="checkbox" data-rarity="${key}" ${on.includes(key) ? 'checked' : ''} class="accent-emerald-500">
      <span class="px-1 rounded ${spec.badge || 'bg-slate-700 text-slate-200'} text-[9px] font-bold">${escapeHtml(spec.name || key)}</span>
    </label>`).join('');
  host.querySelectorAll('input[data-rarity]').forEach(box => {
    box.addEventListener('change', () => {
      const picked = [...host.querySelectorAll('input[data-rarity]')]
        .filter(b => b.checked).map(b => b.dataset.rarity);
      state.settings.packImageRarities = picked;
      saveSettingsToStorage();
    });
  });
}

const MOCK_PACK_IMAGES = {
  fire: 'https://images.unsplash.com/photo-1578632767115-351597cf2477?w=600&auto=format&fit=crop&q=80',
  water: 'https://images.unsplash.com/photo-1534447677768-be436bb09401?w=600&auto=format&fit=crop&q=80',
  lightning: 'https://images.unsplash.com/photo-1563089145-599997674d42?w=600&auto=format&fit=crop&q=80',
  holy: 'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?w=600&auto=format&fit=crop&q=80',
  dark: 'https://images.unsplash.com/photo-1579783902614-a3fb3927b675?w=600&auto=format&fit=crop&q=80',
  nature: 'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?w=600&auto=format&fit=crop&q=80'
};

export function onPackResolutionChange(res) {
  state.settings.resolution = res;
  saveSettingsToStorage();
}

export function renderPackShop() {
  const shopGrid = document.getElementById('pack-shop-grid');
  if (!shopGrid) return;
  shopGrid.innerHTML = '';

  refreshPackImageRarityUI();   // 🖼️ 등급별 이미지 생성 체크 (DECISIONS #143)

  // 팩 해상도 선택기 현재 상태 동기화
  const packResSelect = document.getElementById('pack-resolution-select');
  if (packResSelect && state.settings.resolution) {
    packResSelect.value = state.settings.resolution;
  }

  Object.values(PACK_THEMES).forEach(theme => {
    const isSelected = theme.id === currentPackTheme;
    const card = document.createElement('div');
    card.className = `relative rounded-2xl p-5 bg-gradient-to-b ${theme.bg} border-2 ${isSelected ? 'border-amber-400 shadow-xl ' + theme.glow : theme.border} flex flex-col justify-between select-none cursor-pointer transition hover:scale-105 hover:border-amber-300`;
    
    card.onclick = () => {
      currentPackTheme = theme.id;
      renderPackShop();
    };

    card.innerHTML = `
      <div class="space-y-2">
        <div class="flex items-center justify-between">
          <span class="text-3xl">${theme.icon}</span>
          ${isSelected ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-500 text-black animate-pulse">선택됨</span>' : ''}
        </div>
        <h4 class="font-black text-sm text-slate-100">${theme.name}</h4>
        <p class="text-[11px] text-slate-300 leading-tight">${theme.desc}</p>
        ${theme.needsArchetypePick && isSelected ? archetypePickerHtml() : ''}
      </div>
      <div class="mt-4 pt-3 border-t border-white/10 flex items-center justify-between text-xs">
        <span class="text-amber-300 font-bold">5장 봉입</span>
        <span class="text-[10px] text-emerald-300 font-bold bg-emerald-950/80 px-2 py-0.5 rounded border border-emerald-500/50">✨ 희귀 이상 1장 확정</span>
      </div>
    `;
    shopGrid.appendChild(card);
  });
}

/**
 * ⚜️ 그 카드군이 **무엇인가**를 지시문에 싣는다 (DECISIONS #181).
 *
 * 🐛 유저 질문: *"카드군의 컨셉을 llm이 만들고 이게 카드 생성할 때 넘어가나?"* — 절반만이었다.
 *    소속 지시문에는 **이름·id·대표 키워드**뿐이라 "이 카드군답게 지어라"가 공허했다.
 *    컨셉은 `description`에 저장돼 있었고 목록 줄에 60자로 잘려 섞여 있었을 뿐이다 —
 *    모델이 아홉 줄 중에서 찾아 연결해야 했다 (규칙 198: 지시문에 있는 것이 이긴다).
 *
 * ⚠️ 키워드는 **목록 전부**를 싣는다. 대표만 주면 다중 키워드 카드군의 카드가
 *    한 낱말로만 쏠린다 (규칙 206과 같은 사정).
 */
function archetypeBrief(a) {
  if (!a) return '';
  const kws = readThemeKeywords(a);
  const lines = [];
  if (kws.length > 1) lines.push(`- 이 카드군의 이름 키워드는 **${kws.join(' · ')}** 다 — 그중 아무 것이나 써도 된다.`);
  // 📝 자연어 컨셉을 **통째로** 싣는다 (DECISIONS #183) — 요약하면 정체성이 흐려진다.
  //    없는 옛 카드군은 `readArchetypeConcept`가 연계 설명으로 떨어뜨린다.
  const concept = readArchetypeConcept(a);
  if (concept) {
    lines.push(`- 이 카드군은 이런 것이다: "${concept}"`);
    lines.push(`  · ⭐ 이 카드는 **그 컨셉 안의 한 장**이다 — 다른 카드들과 같은 세계, 같은 그림의 결,`);
    lines.push(`    그리고 **서로 맞물리는 효과**여야 한다. 혼자 강한 카드가 아니라 그 덱의 부품을 만들어라.`);
  }
  const tone = [];
  if (a.playstyle) tone.push(`스타일 ${a.playstyle}`);
  if (a.comboAction) tone.push(`연계 ${a.comboAction}`);
  const els = Array.isArray(a.elements) && a.elements.length ? a.elements.join('/') : a.element;
  if (els) tone.push(`속성 ${els}`);
  if (tone.length) lines.push(`- 결: ${tone.join(' · ')} — 이 방향에 보탬이 되는 카드를 만들어라.`);
  return lines.join('\n');
}


/**
 * 팩 열기의 **관문**. 실제 개봉은 `runPackOpen`이 한다. (DECISIONS #210)
 *
 * 🐛 예전엔 둘이 한 함수였고 **try/catch/finally가 하나도 없었다.** 본문 248줄에 await가
 *    5개(LLM 2회 포함, 31B 기준 9~10분)인데, 어디서든 던지면:
 *      · `isPackOpening`이 true로 굳고
 *      · 열기 버튼 둘이 `disabled`로 남고
 *      · 진행 표시줄이 켜진 채 멈춘다
 *    → **새로고침 전까지 상점이 죽는다.** 실제로 `#pack-reveal-arena`가 없을 때
 *    `arena.innerHTML`에서 던지는 것을 하네스로 재현했다.
 *
 * 긴 작업일수록 실패 확률이 높은데, 이 저장소에서 가장 긴 작업에만 가드가 없었다.
 */
export async function openBoosterPack(fastMode = false) {
  if (isPackOpening) return;
  isPackOpening = true;
  try {
    await runPackOpen(fastMode);
  } catch (e) {
    console.error('[카드팩] 개봉 중 오류 — 상점을 되돌립니다:', e);
    alert(`카드팩 개봉 중 문제가 생겼습니다: ${e.message}\n(상점은 다시 쓸 수 있습니다)`);
  } finally {
    // ⚠️ 반드시 finally다. 여기가 "상점이 죽지 않는다"의 유일한 보장이다.
    isPackOpening = false;
    const progressBox = document.getElementById('pack-progress-box');
    const openBtn = document.getElementById('btn-open-pack');
    const fastOpenBtn = document.getElementById('btn-fast-pack');
    if (progressBox) progressBox.classList.add('hidden');
    if (openBtn) openBtn.disabled = false;
    if (fastOpenBtn) fastOpenBtn.disabled = false;
  }
}

async function runPackOpen(fastMode = false) {
  openedPackCards = [];

  const theme = PACK_THEMES[currentPackTheme] || PACK_THEMES.allround;
  const arena = document.getElementById('pack-reveal-arena');
  // 🧭 없는 노드를 조용히 넘기지 않는다 — 원인을 이름으로 말한다 (규칙 196)
  if (!arena) throw new Error('개봉 무대(#pack-reveal-arena)를 찾지 못했습니다.');
  const progressBox = document.getElementById('pack-progress-box');
  const progressBar = document.getElementById('pack-progress-bar');
  const progressText = document.getElementById('pack-progress-text');
  const actionBox = document.getElementById('pack-action-box');
  const openBtn = document.getElementById('btn-open-pack');
  const fastOpenBtn = document.getElementById('btn-fast-pack');

  if (openBtn) openBtn.disabled = true;
  if (fastOpenBtn) fastOpenBtn.disabled = true;
  if (actionBox) actionBox.classList.add('hidden');
  // 새 팩이므로 지난 팩에서 잠갔던 저장 버튼과 선택 상태를 되돌린다
  resetPackActionButtons();
  if (progressBox) progressBox.classList.remove('hidden');

  audio.playMagic();

  // 1. 5개의 미공개 카드 뒷면 슬롯 배치
  arena.innerHTML = '';
  for (let i = 0; i < 5; i++) {
    const slot = document.createElement('div');
    slot.id = `pack-slot-${i}`;
    slot.className = 'w-[205px] h-[335px] rounded-2xl border-2 border-slate-700 bg-gradient-to-b from-[#1a1d33] via-[#0e101f] to-black flex flex-col items-center justify-center p-4 text-center shadow-2xl relative overflow-hidden transition duration-500';
    slot.innerHTML = `
      <div class="absolute inset-0 bg-[radial-gradient(circle,_var(--tw-gradient-stops))] from-purple-500/10 via-transparent to-transparent animate-pulse"></div>
      <div class="w-16 h-16 rounded-2xl bg-black/60 border border-slate-700 flex items-center justify-center text-3xl mb-3 shadow-inner">
        🎴
      </div>
      <span class="text-xs font-black text-slate-300">미공개 카드 #${i + 1}</span>
      <span class="text-[10px] text-slate-500 mt-1">${i === 4 ? '✨ 희귀 이상 확정 슬롯' : '연성 대기 중...'}</span>
      <div class="slot-spinner hidden absolute inset-0 bg-black/75 flex flex-col items-center justify-center gap-2 px-3 text-center">
        <div class="w-7 h-7 border-2 border-amber-400 border-t-transparent rounded-full animate-spin"></div>
        <span class="slot-loading-label text-[10px] text-amber-300 font-bold">AI 연성 중...</span>
      </div>
    `;
    arena.appendChild(slot);
  }

  // 2. Ollama 상태 점검 (3.5초 타임아웃으로 안정적 체크)
  const ollamaOnline = !fastMode && await checkOllamaOnline(3500);

  // 3. 5장의 카드 순차적 생성 및 공개 (중복 없이 5종 분배)
  const rawConcepts = THEME_CONCEPTS[currentPackTheme] || THEME_CONCEPTS.allround;
  const shuffledConcepts = [...rawConcepts].sort(() => 0.5 - Math.random());
  // 🏷️ 이 팩에서 이미 쓴 컨셉 — 같은 이름이 여러 장 나오지 않게 한다 (DECISIONS #147)
  const usedConcepts = new Set();

  // 🆕 이 팩에서 "새 카드군을 창작하라"는 지시를 받을 슬롯 (없으면 -1).
  //    🐛 수정: 프롬프트의 ARCHETYPE REUSE RULE이 "조금이라도 겹치면 기존에 편입"을 최우선으로
  //       두자, 4B 모델은 목록에 6개가 보이는 한 **한 번도** 새 카드군을 만들지 않았다
  //       (유저 실측: 팩을 계속 뽑아도 카드군이 늘지 않는다). 난립을 막던 규칙이 정체를
  //       만든 것이다. 규칙은 기본으로 두고, 확률적으로 **한 슬롯만** 지시를 뒤집는다 —
  //       팩당 최대 1개라 난립으로 되돌아가지 않는다. 범용 팩·카드군 집중 팩은 제외한다
  //       (둘 다 "새 카드군 금지"가 팩의 정의다) → DECISIONS #93
  // ✨ **창설 팩은 0번 칸이 확정 창작 슬롯이다** (DECISIONS #233) — 확률이 아니라 약속이다.
  //    파이프라인이 한 칸만 앞서므로(#177) 0번이어야 나머지 넷이 그 카드군을 쓸 수 있다.
  clearFoundedArchetype();
  const newArchetypeSlot = getSelectedPackMode().mode === 'newArchetype' ? 0
    : (getSelectedPackMode().mode === 'random' && Math.random() < PACK_NEW_ARCHETYPE_CHANCE)
      ? Math.floor(Math.random() * 5) : -1;
  // 🗒️ 🆕 **제안 슬롯** — 팩당 한 칸만 "없는 효과를 하나 제안하라"고 시킨다 (DECISIONS #190).
  //    🐛 선택으로 두자 20장 연속 0건이었다. 모델은 선택 칸을 비운다 — 창작 슬롯(#93)·
  //       성향(#102)·키워드 개수(#181)와 **같은 처방**이다: 코드가 굴려 사실로 지시한다(규칙 197).
  //    ⚠️ 큰 모델에만. 작은 모델은 제안 대신 카드 자체를 망가뜨린다(규칙 44·157).
  //    ⚠️ 한 칸만. 다섯 칸 전부 시키면 장부가 한 팩의 잡음으로 덮인다.
  const proposeSlot = isLargeModel(state.settings, state._effectiveLlmModel)
    && Math.random() < PACK_PROPOSE_SLOT_CHANCE ? Math.floor(Math.random() * 5) : -1;
  // 🏷️ 팩 이름은 카드군의 소재가 아니다. 범용·카드군 집중 팩의 이름("차원의 마스터 올라운더 팩")을 Pack Theme로 넘기자
  //    4B 모델이 새 카드군을 전부 "차원…"으로 지었다 (유저 실측). 속성 팩만 이름을 테마 단서로 준다 (DECISIONS #102)
  const packThemeCue = (theme.id === 'allround' || theme.id === 'archetype_focus') ? '' : theme.name;

  // 🧬 진화 짝 — 연속한 두 칸을 밑재료/진화형으로 잡는다 (DECISIONS #178).
  //    유저 제안: *"진화형은 그 효과를 가지면 한번에 같이 만들면 되지 않을까?"*
  const evolvePair = rollEvolvePairSlots(newArchetypeSlot);
  // ⏳ 조건도 코드가 굴린다 (DECISIONS #179) — 프롬프트엔 사실로 알리고, 카드엔 링크와 함께 박는다
  const evolveCond = evolvePair ? rollEvolveCondition() : null;
  let evolveBaseCard = null;   // 앞칸이 만들어지면 여기에 담아 두고, 뒷칸이 나오면 잇는다
  //  뒷칸 **기획**에 줄 단서 — 앞칸 기획이 끝난 직후 채운다(그래야 파이프라인이 안 멈춘다).
  //  ⚠️ 여기 이름은 교정 **전** 값이다. 세계관을 이어 주는 용도일 뿐, 규칙상의 링크가 아니다.
  let evolveBaseHint = null;
  //  🧬 밑재료 칸이 굴린 소속·속성 — 진화형 칸이 물려받는다 (DECISIONS #188)
  let evolveSlotPin = null;
  //  🧬 밑재료 칸의 등급 — 진화형 칸의 **하한**이 된다 (DECISIONS #206)
  let evolveBaseRarity = null;


  /**
   * 🎲 슬롯 하나의 추첨을 굴려 기획에 넘길 인자를 만든다 (DECISIONS #177).
   * 기획을 **한 칸 앞서** 띄우려면 인자가 먼저 있어야 해서 따로 뺐다.
   */
  const rollSlotArgs = (i) => {
    const slot = document.getElementById(`pack-slot-${i}`);
    const loadingLabel = slot ? slot.querySelector('.slot-loading-label') : null;

    // 5번째 카드는 최소 RARE 이상 확정 룰 적용
    let rarity = rollRandomRarity(i === 4 ? 'rare' : null);
    // 🧬 진화형 칸은 **밑재료보다 낮은 등급이 될 수 없다** (DECISIONS #206).
    //    밑재료 칸이 먼저 굴려지므로(연속한 두 칸, 기획은 한 칸만 앞선다) 그 등급을 기억해 둔다.
    if (evolvePair && i === evolvePair.evolved && evolveBaseRarity) {
      const 올림 = evolvedRarityFloor(evolveBaseRarity, rarity);
      if (올림 !== rarity) console.info(`[카드팩] 🧬 진화형 등급을 밑재료에 맞춥니다: ${rarity} → ${올림}`);
      rarity = 올림;
    }
    if (evolvePair && i === evolvePair.base) evolveBaseRarity = rarity;
    let element = theme.elements[Math.floor(Math.random() * theme.elements.length)];

    // ⚜️ 카드군을 **타입보다 먼저** 정한다 — 타입 배분이 그 카드군의 컨셉을 따라야 하기 때문이다
    //    (DECISIONS #182). 이름보다 먼저 정하는 이유는 따로 있다 (DECISIONS #112).
    //    창작 슬롯은 제외한다 (그 슬롯의 일은 새 카드군을 만드는 것이다).
    //    🌐 **범용도 후보다** (DECISIONS #171) — 예전엔 슬롯마다 무조건 카드군을 박아서
    //       새로 만드는 카드의 범용 비율이 0%였다. 팩 모드(집중·범용 전용)도 여기서 따른다.
    const 굴림 = rollSlotArchetype(getSelectedPackMode(), element, { isNewArchetypeSlot: i === newArchetypeSlot });
    // 🧬 진화형 칸은 밑재료의 소속·속성을 물려받는다 (DECISIONS #188) — 같은 존재의 다음 단계다.
    const 앞칸역할 = evolvePair ? (i === evolvePair.base ? 'base' : (i === evolvePair.evolved ? 'evolved' : null)) : null;
    const slotPick = (앞칸역할 === 'evolved') ? evolvePairPin(evolveSlotPin, 굴림) : 굴림;
    if (앞칸역할 === 'base') evolveSlotPin = { archetype: 굴림.archetype, element: 굴림.element, generic: 굴림.generic };
    const pinnedArchetype = slotPick.archetype;
    element = slotPick.element;   // 고른 카드군이 안 받는 속성이면 여기서 이미 맞춰져 있다
    // 🎭 카드 타입 배분도 카드군의 컨셉을 따른다 (DECISIONS #182) — 기본은 소환수 55·주문 22·건축물 13·함정 10.
    //    🐛 예전엔 고정 상수라 "함정 위주 덱"이라 적어 둔 카드군도 함정이 10%였다.
    let cardType = rollCardTypeForPlaystyle(pinnedArchetype ? inferPlaystyle(pinnedArchetype) : null);
    // 🧬 진화 짝의 두 칸은 **소환수 고정**이다 — 진화는 전장에 선 몸에만 일어난다 (DECISIONS #178).
    //    추첨에 맡기면 "함정이 진화한다"는 말이 안 되는 짝이 나온다.
    const evolveRole = 앞칸역할;   // 위에서 이미 정했다 (소속 물려받기에 필요했다)
    // 🎨 창작 슬롯의 속성 정책 — 메뉴로 두면 LLM이 전부 mono를 고른다 (DECISIONS #190)
    const 창작 = i === newArchetypeSlot;
    const 정책 = 창작 ? rollElementPolicy() : null;
    const 정책속성 = 창작 ? rollElementSet(정책, element, theme.elements) : [];
    // 🔤 파생형 축 — 다속성일 때만 (DECISIONS #199). 「HERO」 밑 「E・HERO」식 갈래다.
    if (evolveRole) cardType = 'unit';

    // 🐛 수정: 예전에는 컨셉을 cardType과 **무관하게** 골랐다.
    //    그래서 건축물 롤인데 "그림자 속의 암흑 뱀파이어" 컨셉을 받고
    //    LLM이 그대로 "심연의 그림자 암살자"라는 소환수 이름을 지었다.
    //    타입에 어울리는 컨셉을 먼저 찾고, 없으면 중립 컨셉을 쓴다.
    const baseConcept = pickConceptForType(shuffledConcepts, cardType, i, usedConcepts)
      || shuffledConcepts[i % shuffledConcepts.length]
      || rawConcepts[0];

    if (loadingLabel) {
      loadingLabel.innerText = ollamaOnline
        ? `🤖 [${i + 1}/5] Ollama LLM 기획 중...`
        : `🏷️ [${i + 1}/5] DanTagGen 태그 생성 중...`;
    }

    // 🐛 종족 추첨의 `allowed`는 **카드군**을 봐야 한다. 예전엔 팩 테마(`theme`)를 넘겼는데
    //    PACK_THEMES에는 `races`가 없어 항상 빈 배열이었다 — 즉 종족을 선언한 카드군
    //    (예: 종족 덱 카드군)이 무작위 종족을 받았다. 규칙 123이 약속한
    //    "유저 지정 > 카드군 races > 추첨" 우선순위가 가운데 칸에서 끊겨 있었다.
    return [baseConcept, element, rarity, cardType, fastMode, ollamaOnline, loadingLabel, progressText, i, packThemeCue,
      {
        newArchetype: i === newArchetypeSlot,
        // 🎭 효과 성향·🪤 함정 조건은 코드가 슬롯마다 굴린다 — 4B 모델에 맡기면 늘 "적 피해"·"소환수를 낼 때"다 (DECISIONS #102)
        effectRole: rollEffectRole(cardType),
        trapPlan: cardType === 'trap' ? rollTrapTrigger({ element, themeName: theme.name }) : null,
        // 🧬 종족과 새 종족 슬롯도 코드가 굴린다 — LLM에게 고르게 하면 거의 전부 인간이다 (DECISIONS #108·#109)
        packNewRaceSlot: rollNewRaceSlot(),
        packRolledRace: rollCardRace(cardType, {
          allowed: getAllowedRaces(pinnedArchetype),
          customKeys: Object.entries(RACE_CONFIG).filter(([, v]) => v.custom).map(([k]) => k)
        }),
        pinnedArchetype,
        forceGeneric: slotPick.generic,   // 🌐 이 슬롯은 소속 없는 범용 카드다 (DECISIONS #171)
        // 👥 개체 수도 코드가 굴린다 — solo가 박혀 있어 모든 일러스트가 1인 초상이었다 (DECISIONS #113)
        subjectCount: rollSubjectCount(cardType),
        // 🧬 진화 짝에서 이 칸이 맡은 역할 (DECISIONS #178). 밑재료는 작고, 진화형은 크다.
        //    ⚠️ 이름을 LLM에게 맞추게 하지 않는다 — 링크는 둘 다 만든 뒤 코드가 건다.
        evolveRole,
        evolveBaseHint: (evolveRole === "evolved" && evolveBaseHint) ? evolveBaseHint : null,
        evolveCondition: evolveRole === "base" ? evolveCond : null,
        // 🗒️ 이 칸이 제안 슬롯인가 (DECISIONS #190)
        proposeMode: i === proposeSlot ? 'require' : 'allow',
        // 🎨 새 카드군의 속성 정책·속성 집합도 코드가 굴린다 (DECISIONS #190)
        elementPolicy: 창작 ? 정책 : null,
        elementSet: 창작 ? 정책속성 : [],
        // 🔤 하위 키워드는 굴리지 않는다 — 컨셉이 부를 때만 LLM이 짓는다 (DECISIONS #202)
      }];
  };

  // ⏩ **기획을 한 칸 앞서 띄운다** (DECISIONS #177).
  //    유저 제안: *"이미지 생성할 때 그다음 카드 llm 에게 요청하면 안되나?"* — 기획은 로컬 LLM,
  //    그림은 NovelAI 원격이라 **다른 자원**이다. 겹치면 4장분의 대기가 사라진다.
  //    ⚠️ 조립은 그대로 **순차**다 — 카드군·종족 등록이 공유 상태를 쓰기 때문이다.
  //    ⚠️ 대가 하나: 슬롯 i가 만든 새 카드군을 슬롯 i+1이 못 고른다(그때 이미 기획이 떴다).
  //       창작은 팩당 최대 1회라 영향이 작고, i+2부터는 다시 보인다.
  const startPlan = (i) => {
    const args = rollSlotArgs(i);
    return { args, promise: planPackCard(...args) };
  };

  let ahead = startPlan(0);
  for (let i = 0; i < 5; i++) {
    const slot = document.getElementById(`pack-slot-${i}`);
    const spinner = slot.querySelector('.slot-spinner');
    if (spinner) spinner.classList.remove('hidden');
    if (progressBar) progressBar.style.width = `${((i + 0.3) / 5) * 100}%`;

    const { args, promise } = ahead;
    if (progressText) progressText.innerText = `[${i + 1}/5] 🤖 '${args[0]}' 기획을 기다리는 중...`;
    const planned = await promise;
    // 🧬 앞칸이 진화 짝의 밑재료였다면, 뒷칸 기획이 세계관을 이어받도록 단서를 넘긴다.
    //    ⚠️ **다음 기획을 띄우기 전에** 채워야 한다 — 뒤면 이미 프롬프트가 나간 뒤다.
    if (evolvePair && i === evolvePair.base) {
      evolveBaseHint = {
        name: (planned.cardJson && planned.cardJson.name) || args[0],
        concept: args[0], element: args[1]
      };
    }
    // ✨ **창설 칸 뒤에서는 파이프라인을 한 번 멈춘다** (DECISIONS #233).
    //    다음 칸이 "방금 만든 카드군"에 속해야 하는데, 기획을 미리 띄우면 그 시점엔 아직
    //    카드군이 없다(#177이 적어 둔 그 대가). 유저가 원한 것이 바로 "그다음부터는 그
    //    카드군"이므로, 여기서는 한 칸분의 겹침을 포기한다 — 팩당 딱 한 번이다.
    const 창설대기 = i === newArchetypeSlot && getSelectedPackMode().mode === 'newArchetype';
    // 🚀 다음 카드 기획을 **지금** 띄운다 — 아래 조립·이미지가 도는 동안 함께 돈다
    ahead = (!창설대기 && i + 1 < 5) ? startPlan(i + 1) : null;
    if (progressText) progressText.innerText = `[${i + 1}/5] 🎨 '${args[0]}' 조립·일러스트 중` + (ahead ? ` (다음 카드 기획 동시 진행)` : '');

    const cardData = await generateSinglePackCardWithAI(...args, planned);

    // ✨ 창설 칸이 만든 카드군을 이 팩의 소속으로 잡는다 — 이제 남은 칸이 여기 속한다
    if (창설대기) {
      adoptFoundedArchetype(cardData && cardData.themeId);
      if (i + 1 < 5) ahead = startPlan(i + 1);
    }

    if (progressText) progressText.innerText = `[${i + 1}/5] ✨ [${cardData.rarity.toUpperCase()}] ${cardData.name} 완성!`;
    if (progressBar) progressBar.style.width = `${((i + 1) / 5) * 100}%`;

    // 🔗 진화 짝을 **코드가** 잇는다 — 이름 교정이 끝난 뒤라야 링크가 실제로 맞는다 (DECISIONS #178)
    if (evolvePair && i === evolvePair.base) evolveBaseCard = cardData;
    if (evolvePair && i === evolvePair.evolved && evolveBaseCard) {
      if (linkEvolvePair(evolveBaseCard, cardData, evolveCond)) {
        console.info(`[카드팩] 🧬 진화 짝: [${evolveBaseCard.name}] → [${cardData.name}]`);
        // 앞칸은 이미 공개됐다 — **카드 그림만** 다시 그린다.
        //    ⚠️ `revealSingleCardSlot`을 다시 부르면 안 된다: 효과음·색종이가 또 터지고
        //       선택 버튼이 새로 만들어져 **유저가 고른 상태가 풀린다**.
        repaintPackCard(document.getElementById(`pack-slot-${evolvePair.base}`), evolveBaseCard);
      }
    }

    openedPackCards.push(cardData);

    // 4. 카드 뒤집기 (Flip) 및 공개 연출
    //    ⚠️ 인덱스를 넘긴다 — 선택 식별을 카드 id로 하면 중복 카드에서 깨진다
    await revealSingleCardSlot(slot, cardData, i);
    await new Promise(r => setTimeout(r, fastMode ? 100 : 350));
  }

  // 5. 개봉 완료
  //    ⚠️ 진행 표시줄·버튼 되돌리기는 `openBoosterPack`의 finally가 **반드시** 한다.
  //       여기서 또 하는 것은 터지지 않았을 때의 순서를 위해서다 (요약은 성공했을 때만).
  if (progressBox) progressBox.classList.add('hidden');
  if (openBtn) openBtn.disabled = false;
  if (fastOpenBtn) fastOpenBtn.disabled = false;
  if (actionBox) {
    actionBox.classList.remove('hidden');
    renderPackSummary();
  }
}

/**
 * 🆕 팩당 **한 슬롯**이 "새 카드군을 창작하라"는 지시를 받을 확률.
 * 0이면 예전처럼 LLM이 알아서(= 거의 안 만든다), 1이면 매 팩마다 새 카드군 하나.
 * 난립(DECISIONS #1)과 정체 사이의 다이얼이다 — 카드군이 충분히 쌓였으면 내리면 된다.
 */
const PACK_NEW_ARCHETYPE_CHANCE = 0.35;

// 🧪 마지막 기획의 프롬프트·응답 (실험실 전용, DECISIONS #191). 저장에 새지 않는 모듈 지역 변수다.
let lastPlanDebug = null;

/**
 * 🌐 새로 만드는 카드가 **범용**(소속 없음)일 확률 (DECISIONS #171).
 *
 * 🐛 유저 신고: *"범용이 잘 안나온다"*. 실측하니 0%였다 — 슬롯마다 `pickArchetypeForElement`가
 *    카드군을 못 박았고(#112) 그 값이 LLM 응답을 덮어써서, **범용이 추첨 후보에 아예 없었다.**
 *    연성소 프롬프트는 이미 "35~40%는 범용"이라고 말하고 있었는데 팩 경로에만 그 축이 없었다.
 * 실제 TCG에서 범용은 덱의 절반 가까이를 차지한다 — 굿스터프가 있어야 카드군 카드가 돋보인다.
 */
export const PACK_GENERIC_CHANCE = 0.35;

/**
 * 🧬 팩에서 **진화 짝**(밑재료 + 진화형)이 나올 확률 (DECISIONS #178).
 *
 * 유저 제안: *"진화형은 그 효과를 가지면 한번에 같이 만들면 되지 않을까?"* — 맞다.
 * 진화는 덱에 진화형이 있어야 발동하는데(#176), 4B 모델이 팩 5장 안에서 우연히 짝을 맞출 리가 없다.
 * 그래서 **코드가 두 칸을 잡아** 앞칸은 밑재료, 뒷칸은 그 진화형으로 만든다 (규칙 108·240).
 */
export const PACK_EVOLVE_PAIR_CHANCE = 0.35;

/** 진화 짝의 밑재료가 받을 코스트 상한 / 진화형이 받을 하한 — "작은 것이 큰 것이 된다"가 보이게 */
export const EVOLVE_BASE_MAX_COST = 3;
export const EVOLVE_EVOLVED_MIN_COST = 4;

/** 등급의 세기 순서 — 진화형이 밑재료보다 낮으면 안 된다 (DECISIONS #206) */
const RARITY_RANK = { common: 0, rare: 1, epic: 2, legendary: 3 };

/**
 * 🧬 진화형 칸의 등급 하한 = **밑재료의 등급** (DECISIONS #206).
 *
 * 🐛 유저 지적: *"진화체는 기존 것보다 성능이 좋아야 하는 거 아니야?"* — 맞다.
 *    등급을 칸마다 **독립**으로 굴려서 레전더리 3마나가 커먼 4마나로 "진화"할 수 있었다.
 *    실측: 진화체의 스탯 상한이 밑재료보다 **낮거나 같은 경우가 72%**였다.
 *    진화는 몸을 **교체**한다(#176) — 약해지면 진화할 이유가 없다.
 *
 * ⚠️ 스탯을 직접 올리지 않는다. 등급을 올리면 `RARITY_BALANCE_CAPS`가 스탯 범위를 올리고,
 *    예산 정산(`enforcePowerBudget`)이 그 안에서 값을 정한다 — 규칙 34·91이 정한 순서다.
 *    스탯을 손으로 밀어 넣으면 정산이 다시 깎아 결국 어긋난다.
 */
export function evolvedRarityFloor(baseRarity, rolled) {
  if (!baseRarity || RARITY_RANK[baseRarity] == null) return rolled;
  return (RARITY_RANK[rolled] || 0) >= RARITY_RANK[baseRarity] ? rolled : baseRarity;
}

/**
 * 진화 짝이 들어갈 두 칸을 고른다. 없으면 null.
 * ⚠️ 창작 슬롯(#93)과 겹치지 않는다 — 그 칸의 일은 새 카드군을 만드는 것이라 둘을 겸할 수 없다.
 * ⚠️ **연속한 두 칸**이어야 한다: 파이프라인이 한 칸 앞서 기획하므로(#177) 뒷칸 기획이
 *    앞칸 기획 결과를 받아 "이것의 진화형"이라고 말할 수 있는 것은 바로 다음 칸뿐이다.
 */
export function rollEvolvePairSlots(newArchetypeSlot, { rand = Math.random, slots = 5 } = {}) {
  if (rand() >= PACK_EVOLVE_PAIR_CHANCE) return null;
  const 후보 = [];
  for (let i = 0; i + 1 < slots; i++) {
    if (i === newArchetypeSlot || i + 1 === newArchetypeSlot) continue;
    후보.push(i);
  }
  if (후보.length === 0) return null;
  const base = 후보[Math.floor(rand() * 후보.length)];
  return { base, evolved: base + 1 };
}

/**
 * 🔗 진화 짝을 **코드가** 잇는다 — 밑재료의 `evolvesTo`에 진화형의 **최종 이름**을 적는다.
 *
 * 🐛 LLM에게 이름을 맞추게 하면 안 된다: 이름은 생성 뒤에도 `fixCardName`·
 *    `retuneNameToElement`·`enforceKeywordInName`이 고친다(#112·#147). 그래서 **둘 다 만든 뒤**,
 *    교정이 끝난 이름으로 잇는다. 이게 "짝이 안 맞아 진화가 死효과"를 막는 유일한 방법이다.
 * @returns 이었으면 true
 */
/**
 * 🧬 진화형 슬롯은 **밑재료의 소속·속성을 물려받는다** (DECISIONS #188).
 *
 * 🐛 실기에서 짝이 카드군을 건너뛰었다: 밑재료 "물방울 정찰병"은 [서리 마법결사],
 *    진화형 "그림자를 걷는 밀탐자"는 [심연의 그림자단]이었다. 같은 존재의 다음 단계인데
 *    소속도 속성도 세계관도 갈라졌다 — 슬롯마다 소속을 따로 굴렸기 때문이다(#112·#171).
 *
 * ⚠️ 범용도 물려받는다. 한쪽만 소속이 있으면 그것도 갈라진 짝이다.
 * @param pin 밑재료 슬롯이 굴린 결과 (없으면 진화형이 자기 추첨을 쓴다)
 */
export function evolvePairPin(pin, own) {
  if (!pin) return own;
  return { archetype: pin.archetype || null, element: pin.element || own.element, generic: !!pin.generic };
}

export function linkEvolvePair(baseCard, evolvedCard, condition = null) {
  if (!baseCard || !evolvedCard) return false;
  if ((evolvedCard.cardType || 'unit') !== 'unit') return false;   // 진화형은 소환수여야 전장에 선다
  if (!evolvedCard.name || baseCard.name === evolvedCard.name) return false;
  // 🚫 **중복으로 뽑힌 카드는 짝이 될 수 없다** (DECISIONS #206). 슬롯 추첨이 이미 막지만
  //    관문에서도 막는다 — 규칙은 해결 지점에서 강제해야 다른 경로가 생겨도 안 뚫린다(규칙 49).
  //    이미 가진 카드에 없던 링크를 박으면 그 카드가 조용히 달라진다.
  if (baseCard.isDuplicatePull || evolvedCard.isDuplicatePull) {
    console.info('[카드팩] 🧬 중복으로 뽑힌 카드라 진화 짝을 잇지 않습니다 '
      + `([${baseCard.name}] → [${evolvedCard.name}])`);
    return false;
  }
  baseCard.evolvesTo = evolvedCard.name;
  // ⏳ 조건도 **여기서 함께** 박는다 (DECISIONS #179).
  //    🐛 조립 단계에서 박으면 안 된다: 그때는 `evolvesTo`가 아직 없어서 sanitize가
  //       "죽은 값"으로 보고 조건을 지운다. 링크와 조건은 한 쌍이다.
  if (condition) baseCard.evolveCondition = condition;
  // 되짚어 볼 수 있게 진화형에도 출신을 적어 둔다 (표시 전용 — 규칙은 `evolvesTo` 한 방향만 읽는다)
  evolvedCard.evolvedFrom = baseCard.name;
  return true;
}

/**
 * 이 슬롯의 소속을 정한다 — **팩 모드가 먼저, 그다음 추첨**이다.
 *
 * 🐛 예전엔 `pickArchetypeForElement(element)` 한 줄이라 `packMode`를 아예 안 봤다.
 *    그래서 ① 카드군을 골라도 무작위 카드군이 박혔고 ② "범용 전용 팩"도 카드군을 박았다 —
 *    둘 다 프롬프트는 정반대를 말하는 중이었다(코드가 이긴다).
 *
 * @returns {{archetype, generic, element}} 창작 슬롯은 둘 다 아니다(null·false).
 *          `element`는 고른 카드군이 안 받는 속성이면 그 카드군 것으로 바뀐다 — 이름·일러스트가
 *          처음부터 그 카드군다워야 하기 때문이다(#112). 나중 교정은 이름을 못 고친다.
 */
export function rollSlotArchetype(packMode, element, { isNewArchetypeSlot = false, rand = Math.random } = {}) {
  const 그대로 = (archetype, generic) => {
    const allowed = getAllowedElements(archetype);
    const el = (archetype && allowed.length && !allowed.includes(element))
      ? allowed[Math.floor(rand() * allowed.length)] || allowed[0]
      : element;
    return { archetype, generic, element: el };
  };
  // 창작 슬롯의 일은 **새 카드군을 만드는 것**이다 — 범용으로도 기존 소속으로도 돌리지 않는다
  if (isNewArchetypeSlot) return 그대로(null, false);
  // ✨ 창설 팩인데 아직 카드군이 안 생겼다 = 창설 슬롯이 실패했다 (DECISIONS #233).
  //    무작위 카드군으로 떨어뜨리지 않는다 — 유저가 고른 것은 "새 카드군"이지 "아무 카드군"이
  //    아니다. 범용이 정직한 폴백이다 (규칙 240: 코드가 프롬프트와 다른 말을 하면 코드가 이긴다).
  if (packMode && packMode.mode === 'newArchetype') return 그대로(null, true);
  if (packMode && packMode.mode === 'generic') return 그대로(null, true);
  if (rand() < PACK_GENERIC_CHANCE) return 그대로(null, true);
  if (packMode && packMode.mode === 'archetype' && packMode.theme) return 그대로(packMode.theme, false);
  const picked = pickArchetypeForElement(element);
  // 카드군이 하나도 없으면 범용이다 — 소속 없는 카드를 "소속 있음"이라 우기지 않는다
  return 그대로(picked, !picked);
}

// 🤖 LLM (기획) + DanTagGen (태그 확장) + NovelAI (이미지 연성) 파이프라인
/**
 * 🔁 이미 보유한 카드가 중복으로 나올 확률.
 *
 * 중복이 나오면 LLM·NovelAI 호출을 통째로 건너뛰므로 카드깡이 훨씬 빠르다.
 * 보유 카드가 많을수록 중복 확률이 자연스럽게 올라간다(실제 TCG와 같다).
 *
 * ⚠️ 뽑기 자체에는 제한을 두지 않는다 — 중복도 랜덤성의 일부다.
 *    상한(3장)을 넘긴 중복은 가루가 된다.
 */
function duplicateChance() {
  const owned = (state.cardsCollection || []).length;
  if (owned < 6) return 0;                 // 초반에는 새 카드 위주
  return Math.min(0.45, 0.1 + owned * 0.01); // 최대 45%
}

/**
 * 팩 조건에 맞는 기존 카드만 중복 후보로 삼는다.
 *
 * 🐛 **중복 경로가 소속:범용 비율을 통째로 망가뜨리고 있었다** (DECISIONS #205).
 *    유저 신고: *"드롭다운을 골라도 잘 안 나온다고. 아무래도 기존 중복을 뽑는 거에
 *    신생 카드군보다 범용이 많아서 생기는 것 같은데"* — 정확했다.
 *
 *    예전 필터는 카드군 팩에서 `그 카드군 카드 || 아무 범용 카드`였다. 보유 47장 중
 *    범용이 26장, 홍련은 4장이라 **중복의 87%가 범용**이었고, 중복 확률이 최대 45%라
 *    카드군 비율이 65% → **41%**로 떨어졌다 (실측).
 *
 * ⚠️ **슬롯이 이미 정한 것을 따른다.** 이 칸이 "범용"이면 범용 중에서, "소속"이면
 *    그 카드군 중에서 고른다 — 중복은 **같은 칸의 다른 결과**일 뿐이지 다른 추첨이 아니다.
 *    그래야 중복 확률을 올려도 비율이 흔들리지 않는다.
 * ⚠️ 후보가 없으면 `pickExistingCardForDuplicate`가 null을 돌려주고 새 카드를 만든다 —
 *    "소속 카드를 아직 한 장도 안 가진" 초반에 중복이 안 나오는 것은 정상이다.
 *
 * @param pinned 이 슬롯이 못 박은 카드군 (없으면 null)
 * @param forceGeneric 이 슬롯이 범용으로 정해졌는가
 */
function duplicateFilter(element, packMode, pinned = null, forceGeneric = false) {
  return (c) => {
    if (forceGeneric) return !c.themeId;
    if (pinned) return c.themeId === pinned.id;
    // 슬롯이 아무것도 안 정한 경로(창작 슬롯 등)만 팩 모드로 떨어진다
    // ✨ 창설 팩에는 중복이 없다 — 아직 없는 카드군의 카드를 이미 갖고 있을 수 없다 (#233)
    if (packMode.mode === 'newArchetype') return false;
    if (packMode.mode === 'generic') return !c.themeId;
    if (packMode.mode === 'archetype') return c.themeId === packMode.theme.id || !c.themeId;
    return c.element === element || !c.themeId;
  };
}

/**
 * 주문·함정이 효과 없이 나왔을 때 성향에 맞는 **최소 1개** 효과. 효과가 전부인 타입이라 백지 카드를 막는다.
 * 방어형은 방어막, 유틸은 드로우 1, 공격형은 굴린 피해. 값은 등급 캡의 하한이라 예산을 넘지 않는다.
 */
function fallbackEffectFor(role, rarity, spellDmg) {
  const caps = RARITY_BALANCE_CAPS[rarity] || RARITY_BALANCE_CAPS.common;
  if (role === 'defensive') return { shield: (caps.shieldValue && caps.shieldValue[0]) || 8 };
  if (role === 'utility') return { drawCards: 1 };
  return { damage: spellDmg };
}

/**
 * 🧠 **1단계: 기획** — 수치를 굴리고 LLM에게 카드 한 장을 설계시킨다 (DECISIONS #177).
 *
 * 유저 제안: *"카드팩 생성때 이미지 생성할때 그다음 카드 llm 에게 요청하면 안되나?"* — 맞다.
 * 기획(로컬 LLM)과 그림(NovelAI 원격)은 **다른 자원**이라 겹칠 수 있다. 그래서 둘로 나눴다.
 *
 * ⚠️ 이 단계는 **읽기만** 한다. 카드군 등록(`registerNewArchetype`)처럼 DB를 건드리는 일은
 *    조립 단계에 남겼다 — 앞 카드의 조립과 이 기획이 겹쳐 도는데, 둘 다 쓰면 경쟁이 난다.
 * ⚠️ 중복 뽑기도 여기서 판정한다(LLM을 아예 안 부른다).
 */
async function planPackCard(baseConcept, element, rarity, cardType, fastMode, ollamaOnline, loadingLabel, progressText, cardIndex, packThemeName = 'Fantasy Pack',
  { newArchetype = false, effectRole = null, trapPlan = null, packNewRaceSlot = false, packRolledRace = null, pinnedArchetype = null, forceGeneric = false, subjectCount = 1, evolveRole = null, evolveBaseHint = null, evolveCondition = null, proposeMode = 'allow', elementPolicy = null, elementSet = [], persistLedger = true, activatedSlot = null } = {}) {

  // 🔁 확률적으로 이미 가진 카드를 중복으로 뽑는다 — AI 호출을 건너뛰어 카드깡이 빨라진다
  const packMode = getSelectedPackMode();
  // 🚫 **일이 있는 슬롯은 중복으로 대체하지 않는다.**
  //    · 창작 슬롯 — 중복으로 바꾸면 이 팩의 창작 기회가 사라진다.
  //    · 진화 짝 슬롯 (DECISIONS #206) — 🐛 유저 신고: *"진화하는 게 기존에 있는 걸
  //      진화체로 정하는 경우가 있는데 이러면 안 되는 거 아님? **중복 카드 뽑힐 때**
  //      그렇게 되던데?"* 맞다. 짝의 한 칸이 중복이 되면 `linkEvolvePair`가 **이미 가진
  //      카드**를 진화형으로 잇는다. 세계관이 안 맞고(#178은 앞칸 컨셉을 단서로 뒷칸을
  //      만든다), 보유 카드에 없던 링크(`evolvesTo`/`evolvedFrom`)를 새로 박는 꼴이다.
  //      짝은 **둘 다 이 자리에서 만들어져야** 뜻이 있다.
  if (!newArchetype && !evolveRole && battleRng().chance(duplicateChance())) {
    const dup = pickExistingCardForDuplicate(battleRng(), duplicateFilter(element, packMode, pinnedArchetype, forceGeneric));
    if (dup) {
      if (loadingLabel) loadingLabel.innerText = `🔁 [${cardIndex + 1}/5] 중복 카드 발견 — 즉시 획득`;
      return { dup: { ...dup, isDuplicatePull: true } };
    }
  }
  const caps = RARITY_BALANCE_CAPS[rarity] || RARITY_BALANCE_CAPS.common;
  // 💎 덱 커브 분포 (등급이 아니라 커브가 정한다). 소속 카드군이 있으면 **그 컨셉의 커브**로
  //    기운다 (DECISIONS #182) — "고코스트 지속 운영 덱"에 1마나만 나오던 일을 막는다.
  let cost = rollCostForPlaystyle(caps.costRange[1], pinnedArchetype ? inferPlaystyle(pinnedArchetype) : null);
  // 🧬 진화 짝은 **작은 것이 큰 것이 된다**가 보여야 한다 (DECISIONS #178).
  //    커브 추첨을 그대로 두면 밑재료가 6마나, 진화형이 1마나로 나오는 일이 생긴다.
  //    ⚠️ 등급 캡 안에서만 민다 — 캡을 넘기면 정산이 도로 끌어내린다(규칙 33·34).
  if (evolveRole === 'base') cost = Math.max(caps.costRange[0], Math.min(cost, EVOLVE_BASE_MAX_COST));
  else if (evolveRole === 'evolved') cost = Math.min(caps.costRange[1], Math.max(cost, EVOLVE_EVOLVED_MIN_COST));
  let atk = caps.atkRange[0] + Math.floor(Math.random() * (caps.atkRange[1] - caps.atkRange[0] + 1));
  let def = caps.defRange[0] + Math.floor(Math.random() * (caps.defRange[1] - caps.defRange[0] + 1));
  let hp = caps.hpRange[0] + Math.floor(Math.random() * (caps.hpRange[1] - caps.hpRange[0] + 1));
  const spellDmg = caps.spellDamage[0] + Math.floor(Math.random() * (caps.spellDamage[1] - caps.spellDamage[0] + 1));

  // ⚡ 기동 슬롯 (DECISIONS #261) — 코드가 굴려 사실로 지시한다(규칙 197). 큰 모델에만 칸이 열린다(규칙 278).
  //    `activatedSlot`이 true/false면 그대로(실험실이 축을 지정한다), null이면 굴린다.
  const 기동슬롯 = typeof activatedSlot === 'boolean'
    ? (activatedSlot && (cardType === 'unit' || cardType === 'structure') && effectRole !== 'vanilla')
    : rollActivatedSlot(cardType, effectRole);
  // 🐛 강제로 켜도 바닐라 성향이면 닫는다 — 열어 두면 프롬프트는 기동을 요구하고 조립(`enforceEffectRole`)은 떼어,
  //    모델이 만든 기동이 **조용히** 사라졌다(실험실 실측: 응답엔 "뇌제 발차" 피해 5, 카드는 바닐라).
  if (activatedSlot === true && !기동슬롯) console.info(`[기동] ⚡ 기동 슬롯을 켰지만 ${effectRole === 'vanilla' ? '바닐라 성향' : cardType + ' 타입'}이라 닫습니다.`);
  const 큰모델 = isLargeModel(state.settings, state._effectiveLlmModel);

  // 함정도 스탯이 없다 (필드에 나오지 않고 효과만 터진다)
  if (cardType === 'spell' || cardType === 'trap') {
    atk = 0; def = 0; hp = 0;
  } else if (cardType === 'structure') {
    atk = 0;
    def = Math.floor(def * 1.3);
    hp = Math.floor(hp * 1.3);
  }

  let cardJson = null;
  if (!fastMode && ollamaOnline) {
    try {
      if (loadingLabel) loadingLabel.innerText = newArchetype
        ? `🆕 [${cardIndex + 1}/5] 새 카드군 창작 중...`
        : `🤖 [${cardIndex + 1}/5] Ollama 기획 중...`;
      
      // 팩 테마와 의미가 가까운 카드군만 싣는다
      const packDirective = packModeDirective(packMode);
      const knownThemes = await getRelevantArchetypesPrompt(`${packThemeName || ''} ${element} ${cardType}`, 6);
      const packSeeds = [
        'Invent a completely original, character or relic title with distinctive proper nouns (e.g. 벨루가스, 세피로스, 아르테미아, 발타자르, 카엘).',
        'Invent an atmospheric, poetic Korean title that avoids formulaic template words.',
        'Focus on ancient forbidden magic or mythical beast names tailored to the concept.'
      ];
      const seedText = packSeeds[Math.floor(Math.random() * packSeeds.length)];
      const nonce = `pack-${cardIndex}-${Date.now()}-${Math.floor(Math.random() * 10000)}`;

      // 🎯 이 타입에만 해당하는 규칙만 싣는다. 네 타입 규칙을 다 보내면
      //    LLM이 타입 특징을 섞는다 (소환수에 함정식 효과, 함정에 소환수 문구 등).
      //    🖼️ 그림 지시도 타입별이다 (DECISIONS #134) — 소환수는 초상, 마법·함정은 장면, 건축물은 장소.
      const typeRules = `${cardTypeRules(cardType)}\n\n${cardTypeVisualRule(cardType)}`;
      // 🔴/🆕 카드군 규칙. 기본은 **재사용**(난립 방지)이고, 이 팩의 창작 슬롯만 뒤집는다.
      //    같은 프롬프트에 둘을 다 실으면 4B 모델은 늘 재사용을 고른다 — 하나만 보낸다.
      // 🔑 이름 키워드를 **몇 개** 지을지는 코드가 굴려 사실로 지시한다 (규칙 197·240).
      //    🐛 예전엔 단수 "themeKeyword(2~4글자 명사)"만 요구해서, 복수 필드가 스키마에
      //       있는데도 카드군 9개가 전부 키워드 1개였다 — 멀티 키워드가 영영 안 나왔다.
      const themeKeywordCount = newArchetype ? rollThemeKeywordCount() : 1;
      // 🔑 이 카드의 이름이 소속을 말하는가 — 코드가 굴려 사실로 지시한다 (DECISIONS #197).
      //    무조건 넣으면 한 카드군 카드가 전부 같은 틀이 되고, 안 넣으면 소속이 안 읽힌다.
      const keywordInName = rollKeywordInName();
      // ✨ 유저가 적은 컨셉 — 있으면 **가장 앞**에 둔다 (DECISIONS #233).
      //    창설 규칙의 맨 앞이 이 팩에서 가장 힘이 실리는 자리다(규칙 198: 첫 예시가 가장 세다).
      //    ⚠️ 비었으면 한 줄도 넣지 않는다 — 빈 칸은 "네가 정하라"는 뜻이다(규칙 105·151).
      const 유저컨셉 = (packMode.mode === 'newArchetype' && String(packMode.concept || '').trim()) || '';
      const archetypeRule = newArchetype
        ? `🆕 NEW ARCHETYPE RULE (이 카드만 — 가장 중요, 반드시 지킬 것):
${유저컨셉 ? `- 📝 **유저가 직접 정한 카드군이다. 이 뜻을 그대로 살려라** (요약·치환 금지):
  "${유저컨셉}"
  "themeConcept"는 이 글을 바탕으로 쓰고, 이름·키워드·연계·그림을 여기에 맞춰라.\n` : ''}\
- 이 카드는 **새 카드군을 창설**한다. 위 목록의 어떤 카드군에도 편입시키지 말 것.
- "themeId": null 로 두고, 새 "themeName"과 이름 키워드를 지을 것.
${themeKeywordCountDirective(themeKeywordCount)}
- 새 이름·키워드는 위 목록의 이름·키워드와 **겹치거나 변형이면 안 된다** (예: "홍련"이 있으면 "홍련 기사단"·"붉은 연꽃" 금지).
- 컨셉은 위 목록과 뚜렷이 구별되는 새 세계관(종족·조직·현상·유물)으로 잡을 것.
- "themeConcept", "themePlaystyle", "themeComboAction", "themeComboDesc"를 모두 채울 것 (신규 카드군 필수 항목).
${elementPolicyDirective(elementPolicy, elementSet)}${subKeywordDirective()}${newArchetypeNameDirective(true)}
- 📝 **"themeConcept"에 이 카드군이 무엇인지 자연어 2~4문장으로 써라.** 이 글이 카드군의 정체성이고,
  앞으로 이 카드군의 카드를 만들 때마다 그대로 다시 읽힌다 — 여기 적은 것이 곧 다음 카드들이다.
  담을 것: ① 어떤 존재들인가 ② 덱으로서 무엇을 하는가 ③ 카드끼리 **어떻게 시너지를 내는가**
  ④ 그림의 공통 인상(무엇이 늘 보이는가).
  · 예: "다양한 속성을 가진 히어로들로 이루어진 카드군이다. 합체를 중심으로 하고, 마법과 함정을
    폭넓게 써서 카드 사이의 시너지를 잇는다. 카드군 안에 여러 이름 키워드를 두고 서로 다른
    속성의 히어로가 한 팀으로 묶인다. 그림은 늘 변신 포즈와 빛나는 문장이 함께 보인다."
  · ❌ 나쁜 예: "강력한 카드군이다" (아무것도 정하지 않았다), 효과 수치 나열
- 🎭 **이 카드군을 어떤 덱으로 만들지는 네가 정한다.** "themePlaystyle"에 아래 중 **위 컨셉에
  가장 가까운 것 하나**를 골라라 — 이것은 기계가 읽는 요약이다(커브와 카드 타입 배분을 정한다).
  정체성은 어디까지나 위의 "themeConcept"다.
${playstyleOptionsForPrompt()}`
        // 🧬 진화 짝 (DECISIONS #178) — 소속 규칙보다 **먼저** 본다. 짝의 정체성이 우선이다.
        //    ⚠️ 이름을 맞추라고 하지 않는다 — 링크는 둘 다 만든 뒤 코드가 건다(이름은 교정된다).
        : evolveRole === 'base'
        ? `🧬 EVOLUTION BASE RULE (시스템이 정했다 — 가장 중요, 반드시 지킬 것):
- 이 카드는 **진화 전 단계**다. 다음 카드가 이 카드의 진화형으로 만들어진다.
- 작고 어린 것으로 설계하라: 유충·묘목·견습·알·조각 같은 **아직 덜 자란** 모습.
- ⭐ 스탯은 작게, 효과는 **하나 이하**로. 값은 성장한 뒤에 나온다.
- ⭐ "visualSeeds"에 **자라날 여지**를 담아라 (고치·새싹·금이 간 알처럼).
- "cardType": "unit" 이어야 한다. 진화는 전장에 선 몸에만 일어난다.${evolveConditionDirective(evolveCondition, COMBO_TRIGGERS[evolveCondition] && COMBO_TRIGGERS[evolveCondition].label)}`
        : evolveRole === 'evolved'
        ? `🧬 EVOLVED FORM RULE (시스템이 정했다 — 가장 중요, 반드시 지킬 것):
- 이 카드는 **[${(evolveBaseHint && evolveBaseHint.name) || '앞 카드'}]가 자란 모습**이다.
- 같은 존재의 다음 단계다 — 이름·생김새·세계관이 **이어져야** 한다 (같은 이름을 쓰지는 마라).
  · 앞 단계의 소재: ${(evolveBaseHint && evolveBaseHint.concept) || '앞 카드의 컨셉'}
- ⭐ 크고 완성된 모습으로: 스탯을 등급 상한 가까이, 효과도 한 단계 화려하게.
- "cardType": "unit" 이어야 한다.`
        : forceGeneric
        // 🌐 범용 슬롯 (DECISIONS #171). ⚠️ "카드군을 만들지 마라"로 끝내지 않는다 —
        //    부정문으로 끝내면 4B 모델이 이름·서사까지 빼먹는다(규칙 193의 바닐라와 같은 사정).
        //    **무엇을 채울지**를 말한다: 어느 덱에나 들어가는 도구 카드.
        ? `🌐 GENERIC CARD RULE (시스템이 정했다 — 가장 중요, 반드시 지킬 것):
- 이 카드는 **어느 덱에나 들어가는 범용 카드**다. 실제 TCG에서 덱의 절반을 채우는 그 카드다.
- "themeId": null, "themeName": null, "themeKeyword": null 로 둘 것.
- ⭐ 소속이 없는 대신 **쓰임이 분명해야** 한다. 한 가지 일을 잘하는 도구로 설계하라
  (드로우 · 제거 · 방어막 · 마나 수급 · 관통 · 부활 · 패 교환 같은 보편적 쓸모).
- ⭐ 이름과 서사는 **세계관 전체에 걸친 보편적 소재**에서 가져온다 — 특정 조직·혈통·지역이
  아니라 현상·도구·계약·전승처럼 누구나 쓸 수 있는 것.
  · ✅ 좋은 예: "결계 분쇄의 일격", "욕망의 항아리", "방랑 용병", "전장의 나팔"
  · ❌ 나쁜 예: 위 목록 카드군의 낱말·세계관을 빌려 온 이름 (그건 그 카드군 카드다)
- "elementPolicy"·"elements"는 비워 둘 것.`
        : pinnedArchetype
        ? `⚜️ ARCHETYPE FIXED RULE (시스템이 정했다 — 가장 중요, 반드시 지킬 것):
- 이 카드는 **[${pinnedArchetype.name}]** 소속이다. 고르는 것이 아니다.
- "themeId": "${pinnedArchetype.id}" 를 그대로 복사하고 "themeName": "${pinnedArchetype.name}" 도 한 글자도 바꾸지 말 것.
- "themeKeyword": "${pinnedArchetype.keyword || ''}"
${archetypeBrief(pinnedArchetype)}
${playstyleGuide(pinnedArchetype, cardType)}
- ⭐ **카드 이름과 서사를 이 카드군답게** 지어라. 이 카드군의 세계관·분위기에서 나온 카드로 읽혀야 한다.
  · ❌ [${pinnedArchetype.name}] 소속인데 다른 세계관의 낱말로 짓는 것 (속성·분위기가 어긋난다)${keywordInNameDirective(readThemeKeywords(pinnedArchetype), keywordInName, ELEMENT_NAME_WORDS[element], readSubKeywords(pinnedArchetype))}
- 새 카드군을 만들지 말 것. "elementPolicy"·"elements"는 비워 둘 것 (기존 카드군의 값을 쓴다).`
        : `🔴 ARCHETYPE REUSE RULE (가장 중요 — 반드시 지킬 것):
- 위 목록에 이미 있는 카드군과 컨셉/속성/효과가 조금이라도 겹치면, 새로 만들지 말고 그 카드군의 id를 "themeId"에 그대로 복사하고 "themeName"에도 목록의 이름을 한 글자도 바꾸지 말고 그대로 쓸 것.
- ❌ 절대 금지: 기존 "홍련의 검사단"이 있는데 "홍련 검사단", "홍련기사단", "붉은 연꽃 검사단" 같은 변형 이름을 새로 만드는 행위.
- ✅ 진짜로 위 목록 어디에도 속하지 않는 완전히 새로운 컨셉일 때만 "themeId": null 로 두고 새 카드군을 창설할 것.
- 카드군은 적을수록 좋다. 애매하면 무조건 기존 카드군에 편입시킬 것.`;
      const promptMsg =`Create 1 authentic anime TCG card for Pack Theme: "${packThemeName || 'Fantasy Card Pack'}", Element: "${element}", Type: "${cardType}", Rarity: "${rarity}", Mana Cost: ${cost} (고정).

💎 이 카드의 마나 코스트는 **${cost}**로 이미 정해져 있다. 바꾸지 마라.
- **등급은 코스트를 정하지 않는다.** 등급이 정하는 건 그 코스트에서의 파워 밀도다.
  1마나 레전더리는 "아주 효율 좋은 작은 카드", 6마나 커먼은 "느리지만 효과가 많은 카드"다.
- ${cost}마나에 어울리는 규모로 설계하라:
  1~2마나 → 효과 1개, 작은 스탯 / 3~4마나 → 효과 1~2개 / 5마나 이상 → 효과 2~3개.
- ⚠️ 넘치면 시스템이 효과를 잘라내거나 수치를 깎고, 너무 빈약하면 마나를 내린다.

${typeRules}
Seed Nonce: ${nonce}
Existing Archetypes list:
${knownThemes}

${archetypeRule}


🏷️ CARD NAME & KEYWORD FORMAT:
- 카드군 키워드는 **2~4글자 한국어 명사**여야 한다. 한 글자 키워드는 절대 금지.
  * ✅ "홍련", "빙결", "심연", "세계수"    ❌ "절", "동", "균"
- 카드 이름은 **자연스러운 한국어 TCG 이름**으로 지을 것.
  카드군 소속은 시스템이 따로 표시하므로 키워드를 억지로 끼워 넣지 않아도 된다.
  다만 자연스럽게 녹아들면 더 좋다.
  * ✅ "홍련의 검성 아스카", "빙결 파수꾼", "달그림자 암살자 카엘"
  * ❌ "(절) [서리의 얼음술사]"   — 괄호·대괄호로 키워드를 따로 표시하지 말 것
  * ❌ "[동결의 수호자 - Frost Guardian]"  — 영어 부제는 "title" 필드에만

🎨 ARCHETYPE ELEMENT POLICY (카드군 속성 정책 — 신규 카드군일 때만 지정):
- "elementPolicy"로 카드군의 속성 구성을 정한다.
  * "mono"  : 단일 속성. 정체성이 가장 뚜렷하다. (예: 홍련 = 화염만)
  * "dual"  : 두 속성. 단 **상극 조합 금지** (화염↔물, 번개↔자연, 신성↔암흑)
  * "multi" : 3속성 이상. 속성 전환 자체가 컨셉인 카드군 (예: 엘리멘틀 히어로)
- "elements"에 허용 속성 배열을 넣는다. 예: ["fire"] 또는 ["fire","lightning"]
- ❌ 절대 금지: mono/dual 카드군에 상극 속성을 함께 넣기
- 이 카드군에 속하는 카드의 "element"는 반드시 "elements" 안의 값이어야 한다.

⚡ ARCHETYPE UNIQUE COMBO (카드군 고유 연계):
연계는 [무엇을] × [언제] × [얼마나] 세 축으로 정한다. 카드군마다 다르게 지어라.
- "themeComboAction" (무엇을) — 등급이 높을수록 강한 대신 위력 기본치가 낮아진다:
${comboActionGuide()}
- "comboTrigger" (언제 발동) — 표에서 파생된다 (규칙 168):
${comboTriggerGuide()}
- "comboScope" (무엇에 반응하는가) — 이게 덱 컨셉을 결정한다. 표에서 파생된다 (규칙 199):
${comboScopeGuide()}
  💡 범위가 넓을수록 위력이 낮아진다. 조건이 쉬운 만큼 값을 치르는 것이다.
  💡 element / cardType / any를 쓰면 범용 카드도 연계에 기여하므로 덱 구성이 다양해진다.
- "comboStatus" (무슨 상태이상) — inflict·spread·harvest 액션이 읽는다. 카드군 컨셉에 맞게 고르라:
${comboStatusGuide()}
  💡 "역병" 카드군이면 poison, "뇌전"이면 shock, "부패"면 corrosion, "기생충"이면 parasite처럼
     이름·설정과 이어지는 것을 고르라. 상태이상 축을 안 쓰는 액션이면 아무 값이나 무해하다.
- "comboScaling" (얼마나) — 표에서 파생된다 (규칙 168):
${comboScalingGuide()}
${isLargeModel(state.settings, state._effectiveLlmModel) ? multiComboGuide() : ''}
💡 카드군의 컨셉과 어울리게 고르라. "심연의 암살자"라면 lowHp + perTurn,
   "홍련 기사단"이라면 archetypePair + perAlly 같은 식이다.
   always + flat은 개성이 없으니 꼭 필요할 때만 쓸 것.

🌐 GENERIC CARD RATIO (범용 카드 비율 — 중요):
모든 카드가 카드군에 속할 필요는 없다. 실제 TCG는 **범용 카드가 덱의 절반 가까이** 차지한다.
- 약 **35~40%는 범용 카드**로 만들라. 범용은 "themeId": null, "themeName": null 로 둔다.
- 범용 카드는 특정 카드군에 얽매이지 않는 대신 자체 스펙이 깔끔해야 한다
  (드로우, 제거, 방어막, 마나 수급 같은 만능 도구).
- ✅ 좋은 범용 예: "결계 분쇄의 일격", "욕망의 항아리", "방랑 용병"
- ❌ 나쁜 예: 억지로 카드군을 붙인 범용 카드

⚖️ EFFECT BUDGET BY RARITY (등급별 효과 예산 — 반드시 지킬 것):
카드 성능은 스탯 수치가 아니라 **효과의 개수와 강도**로 결정된다.
- common    : 효과 1개. 피해 / 방어막 / 치유 / 상태이상 중 하나만.
- rare      : 효과 최대 2개. 드로우·마나수급·연타·치명타·흡혈·광역 가능.
- epic      : 효과 최대 3개. 실드관통·처형·더블캐스트 가능.
- legendary : 효과 최대 4개. 무적은 legendary만 가능.
❌ 절대 금지: common/rare 카드에 "무적", "모든 피해 무효화", "실드 관통", "처형" 부여
❌ 절대 금지: 한 카드에 "드로우 + 방어무시 피해 + 회복"처럼 서로 다른 역할을 3개 이상 몰아넣기
카드는 **하나의 역할**을 명확히 해야 한다. 만능 카드를 만들지 말 것.

Guidelines (100% CREATIVE FREEDOM):
- You have complete freedom to invent any original character, monster, spell, or relic.
- Invent an evocative, authentic Korean card name (up to ${MAX_CARD_NAME_LEN} Korean characters). Vary the shape every time — length, rhythm, and structure.
${buildNamingRule(cardType, rollNameShape(cardType))}
- Strict integer values only (NEVER use % percentages).
- Assign to an existing archetype above or create a new archetype keyword ("themeName", "themeKeyword", "themeComboAction": "${comboActionEnum()}").
${packDirective}
Return ONLY JSON:
{
  "name": "컨셉에 맞춘 독창적인 한국어 카드 이름",
  "themeId": "기존 카드군이면 위 목록의 id를 그대로 복사. 완전히 새로운 카드군일 때만 null",
  "themeName": "카드군 테마명 (기존 카드군이면 목록의 이름을 그대로 사용)",
  "themeKeyword": "카드군 **대표** 이름 키워드 (2~4글자 한국어). 이 카드군 카드 이름에 들어간다",
  "themeKeywords": ["대표를 포함한 이름 키워드 목록, 최대 3종. 여러 낱말을 아우르는 카드군이면 2~3개를 적는다 (예: 서리+뇌정). 한 낱말이면 대표만"],
  "elementPolicy": "mono|dual|multi (신규 카드군일 때만)",
  ${proposeEffectSchemaLine(isLargeModel(state.settings, state._effectiveLlmModel))}
  "themeConcept": "신규 카드군일 때만: 이 카드군이 무엇인지 자연어 2~4문장 (존재·덱의 역할·카드 간 시너지·그림의 공통 인상)",
  "subKeywords": ["갈래1", "갈래2"],   // 선택 — 컨셉이 여러 갈래로 나뉠 때만 (예: 천체 → 메테오·유성)
  "themePlaystyle": "신규 카드군일 때만: turtle|swarm|control|ace|burn|toolbox",
  "elements": ["허용 속성 배열, 예: fire 또는 fire,lightning"],
  "comboTrigger": "${comboTriggerEnum()}",
  "comboScaling": "${comboScalingEnum()}",
  "comboScope": "${comboScopeEnum()}",
  "comboStatus": "${comboStatusEnum()}",
  ${themeStatusesSchemaLine(isLargeModel(state.settings, state._effectiveLlmModel))}
  "comboKeywords": ["🎯 이 카드군이 다루는 효과 키워드, 최대 2종. 컨셉이 관통 덱이면 [\"pierceShield\"], 흡혈 덱이면 [\"lifesteal\"]. 고를 수 있는 값: ${cardKeywordEnum()}. 컨셉이 없으면 빈 배열"],
  "races": ["종족 — **시스템이 정해 준다**. 위 🧬 지시문이 준 값을 그대로 쓸 것"],
  "newRace": "새 종족 슬롯일 때만. { key, name, icon, tags[], cycleRole }. 아니면 생략",
  "sex": "⚥ 이 몸의 성별 — **컨셉으로** 정한다(종족만 보고 정하지 마라). female|male|futa|neuter. 사람 모습이면 female·male·futa, 위습·구체·기계처럼 몸이 임신과 무관한 형상만 neuter. 그림의 인물 태그(1girl/1boy)가 여기서 나오므로 남성 컨셉이면 반드시 male",
  "comboScopeValue": "comboScope가 cardType일 때만: unit|spell|structure|trap",
  "themeComboAction": "${comboActionEnum()}",
  ${themeCombosSchemaLine(isLargeModel(state.settings, state._effectiveLlmModel))}
  "themeComboDesc": "TCG 상호 연계 효과 설명",
  "visualSeeds": "이 카드의 그림을 묘사하는 영어 구절. 완성된 태그 목록이 아니라 핵심만 (위 그림 지시를 따를 것)",
  "skillName": "독창적인 스킬명",
  "isVanilla": "효과 없는 바닐라로 만들 때만 true (그러면 효과 수치는 전부 0)",
  "flavorText": "카드의 분위기 한 줄 (40자 이내). ⚠️ 효과·수치를 쓰지 마라 — 규칙 텍스트는 시스템이 데이터에서 만든다.",
  "targetSide": "foe|ally|self|any",
  "targetScope": "single|multi|all|random",
  "targetCount": 1-3,
  "activationCost": "${activationCostEnum()}",
  ${activatedSchemaLine(큰모델, 기동슬롯)}
  "damageTarget": "body|field|any — 💥 피해를 어디에 꽂는가. body(상대 본체만·비쌈) / field(전장 기물만·쌈) / any(둘 다)",
  "damage": 0-24,
  "shield": 0-18,
  "heal": 0-18,
  "multiHit": 1-3,
  "drawCards": 0-3,
  "manaGain": 0-2,
  "maxHpGain": 0-10,
  "lifestealPercent": 0,
  "critChance": 0,
  "executeThreshold": 0,
  "pierceShield": false,
  "doubleCastNext": false,
  "invulnerableTurns": 0,
  "damageReduction": 0-60,
  "thornsPercent": 0-0.5,    // 🌵 내 진영이 받은 피해의 x%를 공격자에게 반사 (2턴)
  "attackDown": 0-9,
  "silence": false,
  "destroy": 0-3,
  "evolve": 0-2,             // 🧬 내 소환수를 덱의 다른 카드로 진화시킨다
  "evolveInto": "카드 이름",  // 🧬 진화형을 지정할 때만. 그 카드가 덱에 있어야 발동한다
  "transform": 0-2,          // 🐑 상대 소환수를 약한 몸으로. 치우지 않아 자리는 남는다
  "elementShift": 0-2,       // 🎨 **내** 소환수의 속성을 바꾼다 (다속성 연계 조건을 맞추는 수단)
  "elementShiftTo": "fire|water|lightning|holy|dark|nature",  // 🎨 바꿀 속성. 비우면 이 카드의 속성
  "destroyStructure": 0-2,   // 🧨 상대 **필드(건축물)** 파괴. 소환수에는 안 통한다 — 그래서 싸다
  "disableStructure": 0-2,   // 🚫 상대 필드 무효화. 자리는 그대로 두고 효과만 멎는다
  "searchDeck": 0-3,
  "summonToken": 0-3,
  "hpTarget": "body|minion",
  "statusEffect": { "type": "${statusTypeEnum()}${flavorStatusTypes().map(t => '|' + t).join('')}", "duration": 1-3, "value": 0-10 },
  "passiveEffect": "건축물(structure)일 때만. 아래 🏛️ 규칙 참고. 다른 타입이면 null"
}

⚙️ 실제로 구현된 효과만 쓸 것 (위 목록에 없는 건 글자만 남고 동작하지 않는다).
- 쓰지 않는 효과는 0 / false / "none"으로 둘 것.
- ❌ 엔진에 **없는** 동작이라 설명문에도 쓰면 안 되는 것: 부활·되살리기, 카드 강탈,
  변신·둔갑. (묘지·소유권 이전·카드 교체가 없다)
- ✅ 파괴(destroy)·덱 서치(searchDeck)·토큰 소환(summonToken)은 **있다.** 쓰려면
  설명문이 아니라 위 필드에 숫자를 넣을 것.


💫 STATUS EFFECT — 하는 일이 각각 다르다 (value=위력, duration=턴):
  stun 행동 불가 · freeze **공격력 약화** · corrosion **방어력 약화** · burn/poison 매 턴 지속 피해
  · shock 맞으면 추가 피해 + **감전된 그 진영 전원**에게 번짐 · vulnerable 받는 피해 +50%
  빙결과 부식은 짝이다(공/방). 감전은 넓게 걸수록 세다.

💫 STATUS EFFECT 적용 범위 (중요):
- **stun(기절) / freeze(빙결) / corrosion(부식) / burn(화상) / poison(맹독)** 은 **소환수·건축물 전용**이다.
  본체에는 걸리지 않고, 상대 전장이 비어 있으면 **불발**한다.
  본체는 체력이 낮은데 행동 봉쇄와 지속 피해는 대응할 여지가 없기 때문이다.
  * ✅ "적 소환수 1체를 2턴간 빙결"    ❌ "상대를 2턴간 기절"
- **shock(감전) / vulnerable(취약)** 은 본체에도 걸린다 (증폭기라서).
- "maxHpGain"으로 **본체 최대 체력을 영구히 올리는** 카드도 만들 수 있다.

⚖️ 타입별 효과 예산 (카드 타입마다 넣을 수 있는 효과의 양이 다르다):
- **소환수**는 스탯(공/체/방)이 예산을 많이 쓴다 → 효과는 **1~2개**로 절제하라.
  낮은 등급 소환수는 효과가 아예 없는 것도 정상이다 (바닐라 카드).
- **건축물**은 공격하지 않으므로 체력이 싸다 → 지속 패시브 + 효과 1개 정도.
- **마법**은 스탯이 없어 예산 전부가 효과로 가지만, 일회용이라 총량이 낮다 → **1~2개**.
- **함정**은 조건부라 총량 보상을 받는다 → 같은 마나에서 가장 많은 효과 (**2~3개**).
💰 ACTIVATION COST (활성 비용) — 손패나 필드를 치르면 **같은 마나로 더 센 효과**를 담을 수 있다:
${activationCostGuide()}
   💡 컨셉에 맞을 때만 쓰라 ("제물을 바치는" 카드군, "패를 태우는" 카드군).
   ⚠️ 치를 것이 없으면 효과가 **발동하지 않는다** — 그 대가로 할인을 받는 것이다.

⚠️ 효과를 많이 넣으면 시스템이 **마나를 올리거나 효과를 잘라낸다.**
   반대로 효과가 너무 적으면 **마나를 내린다** — 값을 치를 것이 없는 고코스트 카드는
   死카드이기 때문이다. 마나와 효과량을 애초에 맞춰서 내라.

🎯 targetSide는 **누구를 겨냥하는가**다. 스킬 하나에 하나만 있다.
- 공격·디버프(damage / attackDown / silence / statusEffect / destroy) → "foe"
- 남을 치유하거나 버프 → "ally"        - 양쪽 다 고를 수 있게 → "any"
- "self"는 **겨냥하는 효과가 하나도 없을 때만** 쓴다.
  ⚠️ 방어막·마나 수급·드로우는 겨냥이 필요 없어 targetSide를 보지 않는다.
     그것들 때문에 "self"를 고르지 마라 — 같은 카드에 damage가 있으면
     "자신 1체에 12 피해"라는 이상한 카드가 된다 (자기 피해 메커니즘이 없다).
  * ✅ "적 1체에 12 피해 + 내 방어막 8" → "targetSide": "foe"

🎯 대상 규칙: 범위가 넓을수록 카드가 강해지고 마나도 비싸진다.
   single(1배) < 2체(1.5배) < 3체(2배) < 전체(2.2배), random은 0.8배.
   예산을 넘으면 시스템이 범위를 좁힌다. 낮은 등급에 전체 대상은 대부분 잘린다.${effectRoleDirective(effectRole, cardType)}${trapTriggerDirective(trapPlan)}${raceDirective(packRolledRace, packRolledRace ? RACE_CONFIG[packRolledRace].name : '', packNewRaceSlot)}${subjectCountDirective(subjectCount)}${flavorConceptDirective()}${proposeEffectDirective(isLargeModel(state.settings, state._effectiveLlmModel), proposeMode)}${activatedDirective(큰모델, 기동슬롯)}${modelDiscretionDirective(isLargeModel(state.settings, state._effectiveLlmModel))}`;

      const packReasoningSelect = document.getElementById('pack-reasoning-select');
      const packReasoningMode = packReasoningSelect ? packReasoningSelect.value : (state.settings.reasoningMode || 'fast');
      // 🧪 실험실이 볼 수 있게 **보낸 것과 받은 것**을 남긴다 (DECISIONS #191).
      //    모듈 지역 변수라 저장에 새지 않고, 마지막 한 건만 들고 있는다.
      lastPlanDebug = { prompt: promptMsg, response: null, at: new Date().toISOString() };
      cardJson = await callOllamaChat({
        messages: [
          { role: 'system', content: 'You are an authentic TCG card designer. Return ONLY a single valid raw JSON object.' },
          { role: 'user', content: promptMsg }
        ],
        timeoutMs: 300000, // 5분 타임아웃
        reasoningMode: packReasoningMode
      });
      lastPlanDebug.response = cardJson;
      // 🗒️ **제안된 효과를 장부에 적는다** (DECISIONS #191).
      //    🐛 여기가 빠져 있었다. `validateCardPlan`(장부에 적는 자리)은 **연성소에서만**
      //       불리고 카드팩 경로에는 아예 없다 — 그래서 20장 넘게 0건이었고, 실험실에서
      //       모델이 실제로 `proposedEffects`를 보낸 것을 확인하고서야 드러났다.
      //       규칙 42를 한 겹 더 들어간 형태다: 프롬프트가 요구했으면 **그 경로에서** 읽어야 한다.
      //    ⚠️ `persistLedger:false`면 저장하지 않는다 — 실험실(`__test.planAndBuild`)이 이 경로를
      //       그대로 지나므로, 없으면 **검증을 돌리는 것만으로 유저 저장소가 더러워진다.**
      //       종족(#108)·카드군(#183)·장부(#186)에 이어 같은 패턴의 네 번째다 (규칙 122·267·272).
      for (const p of readProposedEffects(cardJson)) {
        recordEffectRequest(p.name, { note: p.description, cardName: cardJson.name,
          source: 'proposed', persist: persistLedger })
          .catch(err => console.warn('[효과 요청] 기록 실패:', err.message));
      }
    } catch (e) {
      console.warn('카드팩 Ollama 응답 지연 -> DanTagGen 스마트 시드로 안전하게 완성:', e.message);
    }
  }
  return { nums: { caps, cost, atk, def, hp, spellDmg }, cardJson };
}

/**
 * 🎨 **2단계: 조립 + 그림** — 기획 결과를 카드로 만들고 일러스트를 뽑는다.
 * 카드군·종족 등록처럼 **공유 상태를 쓰는 일은 전부 여기**에 있다(순차 실행이 보장된다).
 */
async function generateSinglePackCardWithAI(baseConcept, element, rarity, cardType, fastMode, ollamaOnline, loadingLabel, progressText, cardIndex, packThemeName = 'Fantasy Pack',
  { newArchetype = false, effectRole = null, trapPlan = null, packNewRaceSlot = false, packRolledRace = null, pinnedArchetype = null, forceGeneric = false, subjectCount = 1, evolveRole = null, evolveBaseHint = null, evolveCondition = null, proposeMode = 'allow', elementPolicy = null, elementSet = [], persistLedger = true, activatedSlot = null } = {}, planned = null) {

  const plan = planned || await planPackCard(baseConcept, element, rarity, cardType, fastMode, ollamaOnline,
    loadingLabel, progressText, cardIndex, packThemeName,
    { newArchetype, effectRole, trapPlan, packNewRaceSlot, packRolledRace, pinnedArchetype, forceGeneric, subjectCount, evolveRole, evolveBaseHint, evolveCondition, proposeMode, elementPolicy, elementSet, activatedSlot });
  if (plan.dup) return plan.dup;
  const { caps, cost, atk: rolledAtk, def: rolledDef, hp: rolledHp, spellDmg } = plan.nums;
  let atk = rolledAtk, def = rolledDef, hp = rolledHp;
  const cardJson = plan.cardJson;


  let cardName = `${baseConcept}`;
  let visualPrompt = `, fantasy anime art`;
  let usedPromptSpec = null;   // 🖼️ 실제로 보낸 프롬프트 명세 (DECISIONS #120)
  // 🎯 대상 규칙 기본값 — LLM이 안 주면 '적 1체'. 광역은 예산을 통과해야만 붙는다.
  let skillTargetSide = 'foe';
  let skillTargetScope = 'single';
  let skillTargetCount = 1;
  let llmRaces = null;           // 🧬 LLM이 고른 종족 (races/race 어느 쪽으로 와도 readRaces가 걸러낸다)
  let llmCycleRole = null;       // 📜 유산: 사이클 역할 (규칙에는 더 쓰이지 않는다 — DECISIONS #140)
  let llmSex = null;             // ⚥ 성별 — 몸의 축. 비우면 컨셉에서 추론한다 (DECISIONS #140)
  let llmPassiveRaw = null;      // 🏛️ LLM이 설계한 건축물 패시브 (없으면 폴백)
  let llmVanilla = false;        // 🃏 LLM이 바닐라로 만들겠다고 했는가
  let llmFlavorText = null;      // 🃏 그때 쓸 플레이버 텍스트
  let llmTrapTrigger = null;     // 🪤 함정 발동조건 (없으면 sanitize가 기본값을 넣는다)
  let llmTrapCondition = null;   // 🪤 그 조건이 요구하는 값 (속성·카드군 등)
  let llmEffects = null;         // ⚙️ LLM이 정한 실제 효과 수치 (없으면 굴린 damage만)
  let skillDamageTarget = null;  // 💥 피해를 본체에 꽂는가 전장에 꽂는가
  // 🏷️ LLM이 스킬명을 안 주면 **그 카드의 최종 이름**에서 만든다 (조립부에서).
  //    🐛 예전엔 여기서 `${baseConcept}의 비기`로 미리 정했다. baseConcept는 팩 공용 컨셉
  //       목록에서 `pool[i % pool.length]`로 고르므로 같은 타입이 여러 장이면 **겹친다** —
  //       그래서 한 팩에서 여러 장이 같은 스킬명("…의 비기")을 달고 나왔다 (유저 신고).
  //       카드 이름은 장마다 다르니 폴백도 장마다 다르다.
  let skillName = null;
  // 🐛 수정: 예전에는 함정에도 소환수 문구를 붙여 **"0 공격을 가합니다"**가 나왔다
  //    (함정은 공격력이 0이다). 건축물 문구도 실제 패시브와 무관한 고정 문장이었다.
  //    이제 소환수·주문만 문구를 주고, 나머지는 **비워서** sanitize가
  //    확정된 수치로 만들게 한다 (describeSkillFromData).
  let skillDesc = cardType === 'spell'
    ? `[즉발 주문] 적에게 ${spellDmg}의 ${ELEMENT_CONFIG[element].name} 피해를 입힙니다.`
    : (cardType === 'unit'
      ? `${ELEMENT_CONFIG[element].name} 마력을 실어 ${atk} 공격을 가합니다.`
      : '');

  // 1단계: 로컬 LLM (Ollama)으로 개별 카드의 고유 이름, 스킬 및 핵심 단부루 시드 추출
  let themeObj = null;

  // 1단계: 카드 기획 (LLM 또는 스마트 폴백)
  // 📖 기획 결과 읽기 — **여기부터가 조립**이다 (공유 상태를 쓴다).
  if (cardJson) {
    try {
      // 🚨 **기획이 쓸 만한가**를 먼저 본다 (DECISIONS #200).
      //    🐛 응답이 토큰 예산에서 잘리면 추출기가 중첩 조각(`{type,duration,value}`)을 건져
      //       "카드"로 돌려준다. 그대로 조립하면 **컨셉 이름 그대로의 폴백 카드**가 나오는데
      //       아무도 아무 말을 안 했다 — 모델은 멀쩡한 기획을 세웠는데 결과만 쓰레기였다.
      //    ⚠️ 여기서 되살릴 방법은 없다(정보가 잘려 나갔다). 할 수 있는 것은 **말하는 것**뿐이다.
      if (!cardJson.name) {
        console.warn(`[카드팩] 🚨 LLM 기획에 카드 이름이 없다 — 응답이 잘렸거나 조각만 건졌다. `
          + `폴백으로 진행한다 (컨셉: "${baseConcept}", 받은 키: ${Object.keys(cardJson).join(',') || '없음'}).`
          + (window.__lastTruncated ? ' ✂️ 직전 응답이 토큰 예산에서 잘렸다 — num_predict를 의심하라.' : ''));
      }
      if (cardJson.name) cardName = cardJson.name;
      // 🏷️ 시각 프롬프트: LLM이 준 영어 핵심 키워드를 태그 제네레이터가 확장
      visualPrompt = buildVisualPromptFromCard({
        name: cardJson.name,
        themeName: cardJson.themeName,
        visualSeeds: cardJson.visualSeeds || cardJson.visualPrompt,
        // 🧬 추첨한 종족을 쓴다 — 그림과 카드 데이터가 갈리면 안 된다 (규칙 123)
        races: packRolledRace ? [packRolledRace] : (cardJson.races || cardJson.race),
        cycleRole: cardJson.cycleRole,
        subjectCount,
        skill: { name: cardJson.skillName, description: cardJson.skillDesc }
      }, element, cardType, packThemeName || '');
      if (cardJson.skillName) skillName = cardJson.skillName;
      if (cardJson.skillDesc) skillDesc = cardJson.skillDesc;
      // 🃏 바닐라 — 효과 대신 플레이버 텍스트를 담는 카드
      if (cardJson.races || cardJson.race) llmRaces = cardJson.races || cardJson.race;
      if (packRolledRace) llmRaces = [packRolledRace];   // 🧬 추첨이 LLM 답을 이긴다 (규칙 108)
      if (isCycleRole(cardJson.cycleRole)) llmCycleRole = cardJson.cycleRole;   // 📜 유산 — 이제 규칙에 쓰이지 않는다
      if (isCardSex(cardJson.sex)) llmSex = cardJson.sex;                       // ⚥ 성별 (DECISIONS #140)
      // 🧬 새 종족 제안 — 게이트가 흡수하면 기존 키를 돌려준다 (DECISIONS #108)
      if (cardJson.newRace && cardJson.newRace.name) {
        const reg = await registerNewRace(cardJson.newRace);
        if (reg) llmRaces = [reg.key];
      }
      if (cardJson.isVanilla) llmVanilla = true;
      if (cardJson.flavorText) llmFlavorText = String(cardJson.flavorText);
      if (cardJson.targetSide) skillTargetSide = cardJson.targetSide;
      if (cardJson.targetScope) skillTargetScope = cardJson.targetScope;
      if (cardJson.targetCount) skillTargetCount = parseInt(cardJson.targetCount) || 1;
      if (cardJson.damageTarget) skillDamageTarget = String(cardJson.damageTarget);
      if (cardJson.passiveEffect) llmPassiveRaw = cardJson.passiveEffect;
      // 🪤 🐛 이걸 읽지 않아서 **생성된 함정이 전부 발동조건 없이** 나왔다.
      //    프롬프트로는 요구해놓고 응답에서 버리고 있었다 (보관함 함정 6/6이 死카드).
      if (cardJson.trapTrigger) llmTrapTrigger = String(cardJson.trapTrigger);
      if (cardJson.condition) llmTrapCondition = cardJson.condition;

      // ⚙️ 🐛 **효과 필드를 하나도 읽지 않고 있었다.**
      //    프롬프트는 설명문만 요구했고, damage는 등급 범위에서 굴려 붙였다.
      //    그 결과 팩에서 나온 카드가 **전부 순수 피해 카드**였다 —
      //    실측: 유저 덱 14종 중 11종이 damage 하나뿐.
      //    LLM은 "소환수를 제거하고 드로우한다"는 화려한 문장을 쓰는데
      //    엔진에 들어가는 건 damage=14뿐이라, 설명문이 구조적으로 거짓이 됐다.
      //    → 프롬프트에 필드를 추가하면 **파싱·조립에도 반드시** 넣는다 (규칙 42)
      llmEffects = {};
      const num = (v, max) => {
        const n = parseFloat(v);
        return Number.isFinite(n) && n > 0 ? Math.min(max, n) : 0;
      };
      for (const [key, cap] of Object.entries({
        damage: 30, shield: 24, heal: 24, multiHit: 3, drawCards: 3, manaGain: 3,
        maxHpGain: 12, damageReduction: 60, attackDown: 12,
        destroy: 3, searchDeck: 3, summonToken: 3,
        destroyStructure: 2, disableStructure: 2,
        evolve: 2, transform: 2, elementShift: 2
      })) {
        const v = num(cardJson[key], cap);
        if (v > 0) llmEffects[key] = (key === 'multiHit') ? Math.round(v) : Math.round(v);
      }
      // 🧬 진화형 이름은 **문자열**이라 위 숫자 루프가 못 읽는다 (규칙 42 — 프롬프트에 요구했으면 읽어야 한다)
      if (typeof cardJson.evolveInto === 'string' && cardJson.evolveInto.trim() && llmEffects.evolve > 0) {
        llmEffects.evolveInto = cardJson.evolveInto.trim();
      }
      // 🎨 바꿀 속성도 문자열이다 (DECISIONS #236). 없는 속성이면 버린다 — 그러면 카드 자신의
      //    속성으로 떨어지고, 설명문도 그렇게 적힌다(거짓말이 되지 않는다).
      if (typeof cardJson.elementShiftTo === 'string' && ELEMENT_CONFIG[cardJson.elementShiftTo.trim()]
          && llmEffects.elementShift > 0) {
        llmEffects.elementShiftTo = cardJson.elementShiftTo.trim();
      }
      // 0~1 비율 계열 (LLM이 30처럼 퍼센트로 주기도 한다 — 1을 넘으면 100으로 나눈다)
      for (const key of ['lifestealPercent', 'critChance', 'executeThreshold', 'thornsPercent']) {
        let v = parseFloat(cardJson[key]);
        if (!Number.isFinite(v) || v <= 0) continue;
        if (v > 1) v = v / 100;
        llmEffects[key] = Math.min(1, v);
      }
      for (const key of ['pierceShield', 'doubleCastNext', 'silence']) {
        if (cardJson[key] === true) llmEffects[key] = true;
      }
      if (num(cardJson.invulnerableTurns, 3) > 0) llmEffects.invulnerableTurns = Math.round(num(cardJson.invulnerableTurns, 3));
      if (cardJson.hpTarget === 'minion' || cardJson.hpTarget === 'body') llmEffects.hpTarget = cardJson.hpTarget;
      // 💰 활성 비용 (규칙 42 — 프롬프트에 요구했으면 응답에서 읽어야 한다)
      if (isActivationCost(cardJson.activationCost)) llmEffects.activationCost = cardJson.activationCost;
      // ⚡ 기동 효과 (DECISIONS #261 · 규칙 42) — 요구했으면 읽는다. 모양 검사·정제는 sanitize가 한다(`sanitizeActivated`).
      if (cardJson.activated && typeof cardJson.activated === 'object') llmEffects.activated = cardJson.activated;
      const st = cardJson.statusEffect;
      if (st && st.type && st.type !== 'none') {
        llmEffects.statusEffect = {
          type: String(st.type),
          duration: Math.min(3, Math.max(1, parseInt(st.duration) || 1)),
          value: Math.max(0, parseInt(st.value) || 0)
        };
      }

      // 🌐 범용 슬롯이면 모델이 카드군 이름을 답해도 **등록하지 않는다** (DECISIONS #171).
      //    등록해 버리면 비우기 전에 카드군 DB가 먼저 늘어난다 — 지시를 어긴 값이 영구히 남는다.
      // ⚜️ **소속이 못 박힌 슬롯도 마찬가지다** (DECISIONS #189). 아래에서 `themeObj`를
      //    핀으로 덮으므로, 여기서 등록하면 **카드가 하나도 없는 유령 카드군**이 남는다.
      //    🐛 실기에서 [물방울 요정]이 그렇게 생겼다 — 카드 0장인데 DB에 있어서 다음 슬롯이
      //       그걸 소속으로 뽑을 수 있다. 4B도 31B도 못 박은 이름을 가끔 바꿔 답한다.
      if (cardJson.themeName && pinnedArchetype
          && String(cardJson.themeName).trim() !== String(pinnedArchetype.name).trim()) {
        console.warn(`[카드군] ⚜️ 못 박은 소속을 모델이 바꿨습니다: "${cardJson.themeName}" → [${pinnedArchetype.name}] (등록하지 않음)`);
      }
      if (cardJson.themeName && !forceGeneric && !pinnedArchetype) {
        // 🏗️ 조립은 `buildArchetypePayload` 한 곳 (DECISIONS #211) — 경로가 둘이면
        //    빠뜨릴 자리도 둘이다(규칙 283). 여기서는 **코드가 굴린 값만** 덮는다.
        // ⚠️ 실험실(`persistLedger:false`)에서는 **저장하지 않는다** — 규칙 122·267.
        //    🐛 장부만 막고 카드군 등록을 안 막아서, 실험실 한 번에 시험 카드군이 디스크에 남았다
        //       (실측: [심해의 순례단]). 같은 사고의 다섯 번째 — "저장 안 함"은 경로 전체여야 한다.
        themeObj = await registerNewArchetype(buildArchetypePayload(cardJson, {
          element: element,
          // 🎨 속성 정책은 **코드가 굴린 값이 이긴다** (DECISIONS #190 · 규칙 108).
          //    LLM 응답은 정책이 비었을 때만 쓴다 — 창작 슬롯이 아니면 굴린 값이 없다.
          elementPolicy: elementPolicy || undefined,
          elements: (elementSet && elementSet.length) ? elementSet : undefined
        }), { persist: persistLedger });
      }
    } catch (e) {
      console.warn('카드팩 기획 결과 해석 실패 -> DanTagGen 스마트 시드로 안전하게 완성:', e.message);
    }
  }

  // ⚜️ 카드군을 먼저 정한 슬롯은 **코드가 못을 박는다** (DECISIONS #112).
  //    프롬프트로만 말하면 4B 모델이 흘려서 다른 카드군을 답한다 (규칙 108과 같은 사정).
  //    이러면 이름·속성·소속이 처음부터 한 세트로 나온다.
  if (pinnedArchetype) {
    themeObj = pinnedArchetype;
  }

  // 🌐 범용 슬롯은 **소속을 비운다** (DECISIONS #171). 코드가 마지막 말을 한다 —
  //    프롬프트로만 말하면 4B 모델이 목록에 있는 카드군을 골라 답한다(규칙 108).
  if (forceGeneric) {
    themeObj = null;
  }

  // ⚠️ 범용 슬롯에서는 이름으로 카드군을 찾지 않는다 — 찾아 붙이면 방금 비운 것이 되살아난다.
  if (!themeObj && !forceGeneric) {
    themeObj = findMatchingArchetype(cardName, element);
  }

  // 🐛 수정: 카드군의 속성 정책을 강제한다.
  //
  //   카드팩은 **카드군을 알기 전에** 팩 속성 목록에서 element를 먼저 뽑는다.
  //   그 뒤 LLM이 "이 카드는 [심연의 그림자단] 소속"이라고 답하는데,
  //   그 카드군이 어둠/mono여도 팩이 뽑은 화염이 그대로 저장됐다.
  //   → 어둠 카드군에 🔥 카드, ⚡ 카드가 섞여 나왔다.
  //
  //   coerceCardElement가 card-forge.js(단일 생성)에만 걸려 있고
  //   이 경로에는 빠져 있었던 것이 원인이다.
  //
  //   ⚠️ 이미지 생성보다 **먼저** 교정해야 일러스트도 올바른 속성으로 그려진다.
  // 🧬 종족도 여기서 정제한다 — 이미지 생성보다 **먼저**여야 종족 태그가 일러스트에 실린다.
  //    (규칙 7과 같은 사정: 생성 경로가 셋이라 한 곳만 걸면 나머지가 샌다)
  const raceFix = coerceCardRaces(themeObj, { races: llmRaces }, cardType);
  const cardRaces = raceFix.races;
  if (raceFix.changed) console.info('[카드팩] 종족: ' + raceFix.reason);

  const elementFix = coerceCardElement(themeObj, element);
  if (elementFix.changed) {
    console.info(`[카드팩] 속성 교정: ${element} → ${elementFix.element} (${elementFix.reason})`);
    element = elementFix.element;
    // 폴백 스킬 설명은 교정 전 속성명으로 이미 만들어졌다. LLM이 설명을 준
    // 경우에는 건드리지 않고, 폴백 문구일 때만 속성명을 맞춰준다.
    for (const [from, to] of Object.entries(ELEMENT_CONFIG)) {
      if (to.name && from !== element && skillDesc.includes(to.name)) {
        skillDesc = skillDesc.split(to.name).join(ELEMENT_CONFIG[element].name);
        break;
      }
    }
  }

  // 2단계: 이미지 생성 (DanTagGen 태그 파이프라인 + NovelAI Diffusion V4.5)
  let imageUrl = MOCK_PACK_IMAGES[element] || MOCK_PACK_IMAGES.fire;

  // 선택된 해상도 동적 추출
  const packResSelect = document.getElementById('pack-resolution-select');
  const chosenRes = (packResSelect && packResSelect.value) ? packResSelect.value : (state.settings.resolution || 'square-normal');
  const isPortrait = chosenRes.includes('portrait');
  const defaultCrop = isPortrait ? { scale: 1.0, x: 50, y: 15 } : { scale: 1.0, x: 50, y: 50 };

  // 🖼️ 등급별 이미지 생성 선택 (DECISIONS #143). 팩 한 번에 5장이라 전부 뽑으면 오래 걸린다 —
  //    "레전더리만 그린다" 같은 선택을 유저가 한다. 안 뽑은 카드는 목업으로 두고, 나중에
  //    크롭 모달에서 언제든 뽑을 수 있다.
  const wantImage = shouldGenerateImageFor(rarity);
  if (!wantImage && progressText) {
    progressText.innerText = `[${cardIndex + 1}/5] 🖼️ ${rarity} 등급은 이미지 생성을 건너뜁니다 (설정).`;
  }

  if (wantImage && !fastMode && state.settings.apiKey) {
    if (loadingLabel) loadingLabel.innerText = `🎨 [${cardIndex + 1}/5] NovelAI V4.5 연성 중...`;
    if (progressText) progressText.innerText = `[${cardIndex + 1}/5] 🎨 NovelAI V4.5로 '${cardName}' 일러스트 연성 중 (${chosenRes})...`;
    try {
      // 🖼️ 카드팩은 **명세를 비운 채**로 돈다 — 유저가 손댈 화면이 없으므로 TIPO가 전부 채운다
      //    (DECISIONS #120). 대신 실제로 보낸 프롬프트를 카드에 남겨, 나중에 크롭 모달에서
      //    그대로 다시 뽑거나 고칠 수 있게 한다.
      imageUrl = await generateNovelAIImage({
        prompt: visualPrompt,
        element: element,
        cardType: cardType,
        resolution: chosenRes,
        timeoutMs: 120000,
        onResolved: (used) => { usedPromptSpec = recordUsedPrompt(createPromptSpec(), used); }
      });
    } catch (e) {
      console.warn('NovelAI 생성 통신 안내 -> 고화질 아트로 안전하게 대체:', e.message);
    }
  }

  const optimizedImg = await optimizeCardImage(imageUrl);

  // 🏛️ 건축물 패시브는 **속성별로** 만든다.
  //    🐛 수정: 예전에는 { manaPerTurn:1, endTurnShield:N }을 하드코딩해서
  //       화염 첨탑이든 세계수든 전부 똑같이 동작했다.
  //    패시브 내용을 엔진이 정하므로 설명문도 여기서 덮어쓴다 —
  //    LLM 플레이버를 남기면 실제로 안 일어나는 일이 카드에 적힌다.
  //    LLM이 설계한 패시브가 우선이고, 없으면 **카드군 플레이스타일**을 따른다.
  //    (속성으로 정하던 예전 방식은 자유도를 죽였다 — DECISIONS #67)
  let structPassive = null;
  if (cardType === 'structure') {
    structPassive = normalizeStructurePassive(llmPassiveRaw, rarity)
      || buildStructurePassive(inferPlaystyle(themeObj || {}), rarity);
    if (structPassive.aura && structPassive.aura.scope === 'element' && !structPassive.aura.scopeValue) {
      structPassive.aura.scopeValue = element;
    }
    skillDesc = describeStructurePassive(structPassive);
  }

  // 🃏 바닐라 — LLM이 그렇게 만들겠다고 했으면 효과 수치를 넣지 않는다.
  //    (건축물은 패시브가 정체성이라 바닐라로 두지 않는다)
  // ⚠️ 바닐라는 **소환수 전용**이다. 마법·함정·건축물은 효과가 전부라
  //    효과 없이 내면 발동해도 아무 일이 없는 백지 카드가 된다.
  // 🎭 성향(effectRole)이 바닐라거나 LLM이 바닐라라고 했으면 바닐라. 소환수만.
  //    🐛 예전엔 소환수 기본값이 `damage: atk`였다 — LLM이 효과를 안 줘도 공격력만큼의 피해 함성이 붙어 모든 소환수가
  //       "적 피해" 카드가 됐고 바닐라는 나올 수 없었다(규칙 35의 효과 지어내기). 소환수는 효과가 없으면 바닐라다.
  //       주문·함정만 효과가 전부라 성향에 맞는 최소 효과를 굴린다(fallbackEffectFor). (DECISIONS #102)
  const makeVanilla = (llmVanilla || effectRole === 'vanilla') && cardType === 'unit';
  // 🃏 바닐라는 효과가 없으니 **이름과 플레이버가 카드의 전부**다. 그 둘이 LLM에서 안 오면
  //    컨셉 이름 + 정해진 폴백 문구로 떨어져 한 팩에 같은 카드가 여럿 생긴다 — 조용히
  //    넘기지 말고 콘솔에 남긴다. (다음 신고 때 원인을 추측하지 않으려고)
  if (makeVanilla) {
    const 없는것 = [cardName === baseConcept ? '이름' : null, !llmFlavorText ? 'flavorText' : null].filter(Boolean);
    if (없는것.length) {
      console.warn(`[카드팩] 바닐라인데 LLM이 ${없는것.join('·')}을(를) 주지 않았다 → 폴백 (컨셉: "${baseConcept}")`);
    }
  }

  const skill = {
    name: skillName,
    description: skillDesc,
    cost: cost,
    isVanilla: makeVanilla || undefined,
    flavorText: llmFlavorText || undefined,
    // 🪤 함정도 피해를 준다. atk를 쓰면 함정은 공격력이 0이라 피해도 0이 된다.
    // (피해 기본값 없음 — LLM 효과 → 성향 정리 → 없으면 소환수는 바닐라, 주문·함정은 성향별 최소 효과)
    // 🎯 LLM이 정한 대상 규칙. 없으면 sanitizeAndClampCardData가 기본값(적 1체)으로 떨군다.
    //    isAoeSpell은 여기서 강제하지 않는다 — targetScope가 단일 소스다.
    targetSide: skillTargetSide,
    targetScope: skillTargetScope,
    targetCount: skillTargetCount,
    damageTarget: skillDamageTarget || undefined,
    passiveEffect: structPassive,
    // 🪤 함정 전용. sanitize가 비어 있으면 기본 조건을 채운다.
    // 코드가 굴린 조건(trapPlan)이 LLM 답보다 우선한다 — 안 그러면 전부 foePlaysUnit이다 (DECISIONS #102)
    trapTrigger: cardType === 'trap' ? ((trapPlan && trapPlan.trapTrigger) || llmTrapTrigger || undefined) : undefined,
    condition: cardType === 'trap' ? ((trapPlan && trapPlan.condition) || llmTrapCondition || undefined) : undefined,
    statusEffect: { type: 'none', duration: 0, value: 0 }
  };

  // ⚙️ LLM이 정한 효과를 얹는다.
  //    ⚠️ 위에서 굴린 damage는 **폴백**이다 — LLM이 damage를 줬으면 그쪽이 이긴다.
  //    바닐라는 효과가 없는 게 정의이므로 건너뛴다.
  //    예산 초과는 sanitizeAndClampCardData가 알아서 깎는다 (enforcePowerBudget).
  if (llmEffects && !makeVanilla) {
    Object.assign(skill, llmEffects);
    // LLM이 피해를 안 줬으면 굴린 값을 남긴다 (효과가 하나도 없는 카드 방지)
  }
  if (!makeVanilla && cardType !== 'structure') {
    // 🎭 성향에 안 맞는 효과는 뺀다 (지어내지 않는다)
    const shaped = enforceEffectRole(skill, effectRole);
    Object.assign(skill, shaped.skill);
    if (shaped.removed.length) console.info(`[Pack] 성향(${effectRole})에 맞춰 뺀 효과: ${shaped.removed.join(', ')}`);
    if (!hasAnyEffect(skill)) {
      if (cardType === 'unit') {
        skill.isVanilla = true;                       // 소환수: 효과가 없으면 바닐라
      } else {
        Object.assign(skill, fallbackEffectFor(effectRole, rarity, spellDmg));   // 주문·함정: 성향에 맞는 최소 1개
      }
    }
    // 대상 방향은 효과 성격을 따른다 (규칙 31)
    if (skill.damage > 0) skill.targetSide = skillTargetSide;
    else if (skill.heal > 0) skill.targetSide = 'ally';
    else skill.targetSide = 'self';
  }
  // 🏷️ 타입에 안 맞는 이름 교정 — LLM이 규칙을 어겨도 여기서 막는다.
  //    (건축물인데 "심연의 그림자 암살자" 같은 소환수 이름이 나오던 문제)
  //    수식어는 살리고 끝 단어만 타입에 맞게 바꾼다.
  if (!nameMatchesType(cardName, cardType)) {
    const fixed = fixCardName(cardName, cardType, () => battleRng().next());
    console.info(`[작명] ${cardType} 이름 교정: "${cardName}" → "${fixed}"`);
    cardName = fixed;
  }
  // 🏷️ 카드군 소속 카드는 이름에 키워드를 포함해야 덱 서치 콤보가 잡아낸다
  // 🏷️ 이 교정만 조용했다 — 옆의 `fixCardName`·`retuneNameToElement`는 둘 다 찍는데
  //    여기만 안 찍어서, 이름이 "의 심판"으로 잘려 나와도 **콘솔에 아무것도 안 떴다**
  //    (유저 신고). 이름을 바꾸는 곳은 전부 남긴다.
  {
    const before = cardName;
    cardName = enforceKeywordInName(cardName, themeObj, cardType);
    if (cardName !== before) console.info(`[작명] 카드군 접두 정리: "${before}" → "${cardName}"`);
  }
  // 🎨 이름의 속성 낱말을 **최종** 속성에 맞춘다 (DECISIONS #112).
  //    이름은 카드군·속성이 확정되기 **전에** 지어지므로, 흡수·교정 뒤에는 모순이 남는다.
  //    실측: "화염 …"인데 소속이 [심연의 그림자단]인 카드가 계속 나왔다.
  const nameFix = retuneNameToElement(cardName, element);
  if (nameFix.changed) {
    console.info(`[카드팩] 이름 속성 정합: ${cardName} → ${nameFix.name} (${nameFix.word} → ${element})`);
    cardName = nameFix.name;
  }
  // 🏷️ 스킬명 폴백은 **이름 교정이 다 끝난 뒤**에 붙인다 — 카드 이름이 여기서 확정되므로
  //    이보다 앞에서 만들면 교정 전 이름이 스킬명에 남는다.
  if (!skill.name) skill.name = `${cardName}의 비기`;

  const rawCard = {
    // 💎 코스트는 덱 커브에서 미리 굴려 LLM에 넘긴 값이다.
    //    예산이 이걸 올리거나 내리지 않고 **내용을 깎아서** 맞춘다.
    costLocked: true,
    id: `pack-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
    cardType: cardType,
    name: cardName,
    title: `${rarity.toUpperCase()} ${cardType.toUpperCase()}`,
    element: element,
    races: cardRaces,
    cycleRole: llmCycleRole || undefined,
    sex: llmSex || undefined,        // ⚥ 비우면 읽는 시점에 컨셉에서 추론한다
    subjectCount,
    themeId: themeObj ? themeObj.id : null,
    themeName: themeObj ? themeObj.name : null,
    themeKeyword: themeObj ? themeObj.keyword : null,
    rarity: rarity,
    cost: cost,
    attack: atk,
    defense: def,
    hp: hp,
    imageUrl: optimizedImg,
    // 🖼️ **실제로 보낸** 프롬프트를 남긴다 — 크롭 모달을 열면 그대로 뜬다 (DECISIONS #120)
    prompt: (usedPromptSpec && usedPromptSpec.positive) || visualPrompt,
    promptSpec: usedPromptSpec || undefined,
    crop: defaultCrop,
    skill: skill,
    skills: [skill]
  };

  const clampedCard = sanitizeAndClampCardData(rawCard);
  if (clampedCard.skill) {
    clampedCard.skills = [clampedCard.skill];
  }

  // ✍️ 2단계 — **확정된 수치**로 설명문을 다시 쓴다.
  //    1단계에서 받은 설명문은 예산 정산 전 수치를 기준으로 쓰인 것이라
  //    깎이거나 잘려나간 뒤에는 어긋난다. 이제 수치가 고정됐으므로
  //    그것만 보고 문장을 만든다.
  //    ⚠️ 실패하면 아무것도 안 한다 — sanitize가 맞춰둔 문장이 이미 정확하다.
  //    ⚠️ fastMode(오프라인 폴백)에서는 건너뛴다. 카드당 호출이 2배가 된다.
  if (!fastMode && ollamaOnline) {
    if (loadingLabel) loadingLabel.innerText = `✍️ [${cardIndex + 1}/5] 카드 텍스트 다듬는 중...`;
    await applyLlmDescription(clampedCard, { timeoutMs: 45000 });
  }

  return clampedCard;
}

/**
 * 이미 공개된 슬롯의 **카드 그림만** 다시 그린다 (선택 버튼과 그 상태는 그대로).
 * 진화 짝을 이은 뒤 앞칸 뱃지를 갱신할 때 쓴다 (DECISIONS #178).
 */
function repaintPackCard(slot, cardData) {
  if (!slot || !slot.firstElementChild) return;
  slot.replaceChild(createCardElement(cardData, null, false), slot.firstElementChild);
}

async function revealSingleCardSlot(slot, cardData, packIdx = 0) {
  audio.playDraw();

  // 등급에 따른 효과음 및 연출
  if (cardData.rarity === 'legendary') {
    audio.playVictory();
    if (window.confetti) confetti({ particleCount: 80, spread: 70, origin: { y: 0.6 } });
  } else if (cardData.rarity === 'epic') {
    audio.playCrit();
  }

  slot.style.transform = 'rotateY(90deg)';
  await new Promise(r => setTimeout(r, 180));

  slot.innerHTML = '';
  // 카드(335) + 선택 버튼이 들어가므로 높이를 고정하지 않는다 — 고정하면 카드가 눌려 스탯 바가 잘린다 (DECISIONS #102)
  slot.className = 'w-[205px] min-h-[335px] flex flex-col items-center justify-start gap-1.5 transition-all duration-300';

  const cardEl = createCardElement(cardData, null, false);
  slot.appendChild(cardEl);

  // ☑️ 카드별 선택 — 원하는 것만 보관함에 넣을 수 있게 한다.
  //    기본은 **전부 해제**. "5장 모두 저장" 버튼이 따로 있으므로
  //    미리 다 켜둘 이유가 없다 (켜두면 빼는 작업부터 해야 한다).
  //    🐛 수정: 식별자를 카드 id → **슬롯 인덱스**로 바꿨다.
  //       같은 카드가 2장 나오면 id가 같아서 querySelector가 첫 버튼만 찾았고,
  //       두 번째 카드를 눌러도 첫 번째가 토글됐다. 저장 대상 필터도
  //       id 기준이라 1장만 골라도 2장이 저장됐다.
  const pick = document.createElement('button');
  pick.className = 'pack-pick-btn w-full';
  pick.dataset.packIdx = String(packIdx);
  pick.dataset.cardId = cardData.id;     // 표시/디버그용 (식별에는 쓰지 않는다)
  pick.dataset.picked = '0';
  pick.onclick = () => togglePackPick(packIdx);
  slot.appendChild(pick);
  paintPickButton(pick);
  updatePickCount();          // 공개될 때마다 "선택한 N장" 표시를 맞춘다

  slot.style.transform = 'rotateY(0deg)';
}

// ── ☑️ 개봉 카드 선택 ────────────────────────────────────────
// 5장을 통째로 받거나 버리는 것 말고, **원하는 것만** 고를 수 있어야 한다.
const packPicked = new Set();

function paintPickButton(btn) {
  const on = btn.dataset.picked === '1';
  btn.className = `pack-pick-btn w-full px-2 py-1 rounded-lg text-[11px] font-black border transition ${
    on ? 'bg-emerald-600/90 border-emerald-400 text-white'
       : 'bg-[#191d33] border-slate-600 text-slate-400 hover:text-white'}`;
  btn.innerHTML = on ? '☑️ 보관함에 넣기' : '⬜ 선택 안 함';
}

/**
 * @param packIdx 개봉 순서(0~4). **카드 id가 아니다** —
 *   같은 카드가 두 장 나오면 id가 겹쳐 서로를 덮어썼다.
 */
export function togglePackPick(packIdx) {
  const btn = document.querySelector(`.pack-pick-btn[data-pack-idx="${Number(packIdx)}"]`);
  if (!btn || btn.disabled) return;
  const on = btn.dataset.picked !== '1';
  btn.dataset.picked = on ? '1' : '0';
  if (on) packPicked.add(Number(packIdx)); else packPicked.delete(Number(packIdx));
  paintPickButton(btn);
  updatePickCount();
}

/** 지금 선택된 카드들 (개봉 순서 기준 — 중복 카드도 각각 따로 센다) */
function pickedPackCards() {
  return openedPackCards.filter((_, i) => packPicked.has(i));
}

function updatePickCount() {
  const n = pickedPackCards().length;
  const el = document.getElementById('pack-pick-count');
  if (el) el.innerText = String(n);
  // 0장이면 누를 이유가 없다 — 눌러서 경고를 받는 것보다 비활성이 낫다
  ['btn-pack-save-picked', 'btn-pack-to-deck'].forEach(id => {
    const b = document.getElementById(id);
    if (!b || b.dataset.locked === '1') return;
    b.disabled = n === 0;
    b.classList.toggle('opacity-40', n === 0);
    b.classList.toggle('cursor-not-allowed', n === 0);
  });
}

function renderPackSummary() {
  const summaryEl = document.getElementById('pack-summary-text');
  if (!summaryEl) return;

  const counts = { legendary: 0, epic: 0, rare: 0, common: 0 };
  openedPackCards.forEach(c => {
    if (counts[c.rarity] !== undefined) counts[c.rarity]++;
  });

  summaryEl.innerHTML = `
    <div class="flex items-center justify-center gap-3 text-xs font-bold">
      ${counts.legendary > 0 ? `<span class="text-amber-400 font-black">🌟 전설 ${counts.legendary}장</span>` : ''}
      ${counts.epic > 0 ? `<span class="text-purple-400 font-black">✨ 영웅 ${counts.epic}장</span>` : ''}
      ${counts.rare > 0 ? `<span class="text-blue-400">🔹 희귀 ${counts.rare}장</span>` : ''}
      <span class="text-slate-400">⚪ 일반 ${counts.common}장</span>
    </div>
  `;
}

/**
 * 개봉한 카드를 보관함에 넣는다.
 * @param onlyPicked true면 선택된 카드만, false면 5장 전부
 */
export async function savePackCardsToCollection(onlyPicked = false) {
  if (openedPackCards.length === 0) return;
  const targets = onlyPicked ? pickedPackCards() : openedPackCards;
  if (targets.length === 0) {
    alert('보관함에 넣을 카드를 하나 이상 선택하세요.');
    return;
  }

  // 🃏 acquireCard가 신규/중복/가루를 판단한다
  const result = { new: 0, copy: 0, dust: 0, dustGained: 0 };
  for (const card of targets) {
    const r = await acquireCard(card);
    if (r.kind === 'new') result.new++;
    else if (r.kind === 'copy') result.copy++;
    else { result.dust++; result.dustGained += r.dust; }
  }

  await saveCardsToStorage();
  // ⚜️ 팩에서 새 카드군이 생겼을 수 있다 — 연성소 선택기도 최신으로
  if (window._refreshCustomThemes) window._refreshCustomThemes();
  audio.playDraw();

  const parts = [`🎉 신규 ${result.new}장`];
  if (result.copy > 0) parts.push(`🔁 중복 +${result.copy}장 (덱 편성 매수 증가)`);
  if (result.dust > 0) parts.push(`💎 가루 +${result.dustGained} (상한 초과 ${result.dust}장)`);
  alert(`${parts.join('\n')}\n\n보관함: ${state.cardsCollection.length}종 / 보유 가루: ${getDust()}`);

  // 🐛 예전에는 pack-action-box를 통째로 숨겼다. 그 안에 "한 팩 더 개봉"이
  //    같이 들어 있어서, 저장만 해도 재개봉 버튼이 사라졌다.
  //    저장 여부와 재개봉은 무관하다 — 저장 버튼만 잠근다.
  lockPackSaveButtons('보관함에 저장됨');
  if (window._renderGrimoire) window._renderGrimoire();
}

export async function addPackCardsToActiveDeck() {
  if (openedPackCards.length === 0) return;
  // 덱 투입도 **선택된 카드만** 대상으로 한다 (선택이 없으면 전부)
  const targets = pickedPackCards();
  if (targets.length === 0) {
    alert('덱에 넣을 카드를 하나 이상 선택하세요.');
    return;
  }
  for (const card of targets) await acquireCard(card);

  let addedCount = 0;
  targets.forEach(c => {
    if (state.activeDeckCardIds.length < MAX_DECK_SIZE && !state.activeDeckCardIds.includes(c.id)) {
      state.activeDeckCardIds.push(c.id);
      addedCount++;
    }
  });

  await saveCardsToStorage();
  await saveActiveDeckToStorage();
  audio.playDraw();
  alert(`✨ ${addedCount}장이 출전 덱에 편성되었습니다. (선택한 ${targets.length}장은 보관함에도 저장됨)`);

  // 여기서도 재개봉 버튼은 남긴다
  lockPackSaveButtons('덱에 편성됨');
  if (window._renderGrimoire) window._renderGrimoire();
}

/**
 * 저장/덱투입 버튼만 잠근다. **"한 팩 더 개봉"은 건드리지 않는다.**
 * 보관 여부와 다음 팩을 여는 것은 별개의 결정이다.
 */
function lockPackSaveButtons(label) {
  ['btn-pack-save-picked', 'btn-pack-save-all', 'btn-pack-to-deck'].forEach(id => {
    const b = document.getElementById(id);
    if (!b) return;
    b.disabled = true;
    // ⚠️ locked 표시가 없으면 updatePickCount가 다시 켜버린다
    b.dataset.locked = '1';
    b.classList.add('opacity-40', 'cursor-not-allowed');
  });
  const note = document.getElementById('pack-saved-note');
  if (note) {
    note.textContent = `✅ ${label}`;
    note.classList.remove('hidden');
  }
  // 선택 토글도 잠근다 — 이미 저장했는데 바꿀 수 있으면 혼란스럽다
  document.querySelectorAll('.pack-pick-btn').forEach(b => {
    b.disabled = true;
    b.classList.add('opacity-50', 'cursor-not-allowed');
  });
}

// ============================================================
// ============================================================
// 🎯 카드군 집중 팩 — 팩 카드 안의 셀렉트에서 카드군을 고른다
// ============================================================

let selectedPackArchetypeId = '';

/**
 * ✨ **"새 카드군 창설"을 명시적으로 고른 값** (DECISIONS #233).
 *
 * 유저 제안: *"특정 카드군 선택해서 뽑는 카드팩에서 사용자가 신카드군 컨셉 입력해서
 * 뽑게 하면 안 되나? 그다음에는 새롭게 만들어진 카드군으로 바뀌는 거고."*
 *
 * 빈 문자열("아직 안 골랐다")·`PACK_GENERIC_ONLY`("범용 전용")과 **구별되는 셋째 값**이다
 * (규칙 301과 같은 사정 — 세 뜻을 한 값으로 표현하면 기본값을 줄 수 없다).
 */
export const PACK_NEW_ARCHETYPE = '__new__';

/** 유저가 적은 새 카드군 컨셉 (자연어). 이 팩 한 번에만 쓰이고 저장되지 않는다. */
let packNewConcept = '';

/**
 * 🏗️ **이 팩이 방금 만든 카드군.** 창설 슬롯의 조립이 끝나면 채워지고, 남은 슬롯이 여기 속한다.
 *
 * ⚠️ `selectedPackArchetypeId`에 되쓰지 않는다 — 유저가 고른 것은 "새로 만든다"이지
 *    "이 카드군"이 아니다. 확정값을 셀렉트에 되쓰면 다음 팩이 조용히 다른 뜻이 된다
 *    (규칙 85·151). 그래서 **팩마다 비운다**.
 */
let foundedThisPack = null;

/** 새 카드군 컨셉 입력 (전역 노출 — 인라인 핸들러에서 호출) */
export function setPackNewConcept(text) {
  packNewConcept = String(text || '').slice(0, PACK_CONCEPT_MAX);
}

/** 유저가 적은 컨셉. 비어 있으면 "LLM이 알아서" — 칸을 비우는 것도 유효한 선택이다 (규칙 105) */
export function readPackNewConcept() {
  return packNewConcept.trim();
}

/** 프롬프트에 통째로 실리는 값이라 길이를 자른다 (#183의 `sanitizeArchetypeConcept`와 같은 사정) */
const PACK_CONCEPT_MAX = 400;

/** 카드군 집중 팩 카드 안에 넣을 셀렉트 HTML */
function archetypePickerHtml() {
  const counts = {};
  (state.cardsCollection || []).forEach(c => {
    if (c.themeId) counts[c.themeId] = (counts[c.themeId] || 0) + 1;
  });
  const sorted = [...(state.archetypesList || [])]
    .sort((a, b) => (counts[b.id] || 0) - (counts[a.id] || 0));

  // 🐛 "범용 전용"을 **맨 위 기본값**으로 두면 팩 이름이 약속한 것과 반대가 된다 (DECISIONS #204).
  //    카드군을 먼저 보이고(기본값 = 보유 카드가 가장 많은 것), 범용 전용은 **맨 아래 선택지**로.
  const 기본 = defaultPackArchetype();
  const 현재 = selectedPackArchetypeId || (기본 ? 기본.id : '');
  const 창설중 = selectedPackArchetypeId === PACK_NEW_ARCHETYPE;
  const opts = [
    ...sorted.map(a =>
      `<option value="${a.id}"${!창설중 && a.id === 현재 ? ' selected' : ''}>${a.icon || '⚜️'} ${escapeHtml(a.name)}</option>`),
    `<option value="${PACK_NEW_ARCHETYPE}"${창설중 ? ' selected' : ''}>✨ 새 카드군 창설 (컨셉 입력)</option>`,
    `<option value="${PACK_GENERIC_ONLY}"${selectedPackArchetypeId === PACK_GENERIC_ONLY ? ' selected' : ''}>🌐 범용 전용 (카드군 없음)</option>`
  ].join('');

  // ✨ 컨셉 칸은 "새 카드군 창설"을 골랐을 때만 보인다. 비워 두면 LLM이 알아서 잡는다 —
  //    **빈 칸을 미리 채우지 않는다** (규칙 151: 비어 있음이 곧 "네가 정하라"는 뜻이다).
  const 컨셉칸 = `
    <textarea id="pack-new-concept" oninput="window._setPackNewConcept(this.value)"
              onclick="event.stopPropagation()" rows="3" maxlength="${PACK_CONCEPT_MAX}"
              placeholder="어떤 카드군을 만들까요? (비우면 AI가 정합니다)&#10;예: 시간을 되감는 시계탑의 사서들. 낸 카드를 덱으로 되돌려 다시 쓰는 덱."
              class="w-full mt-1.5 bg-black/80 border border-fuchsia-500/60 text-fuchsia-100 text-[11px] rounded-lg px-2 py-1.5 outline-none resize-none leading-snug${창설중 ? '' : ' hidden'}">${escapeHtml(packNewConcept)}</textarea>
    <p class="text-[9.5px] text-fuchsia-300/80 leading-tight${창설중 ? '' : ' hidden'}" id="pack-new-concept-hint">
      1번 카드가 이 카드군을 창설하고, <b>나머지 4장은 그 카드군</b>으로 나옵니다.
    </p>`;

  return `
    <select onchange="window._setPackArchetype(this.value)" onclick="event.stopPropagation()"
            class="w-full mt-2 bg-black/80 border border-cyan-500/60 text-cyan-200 text-[11px] font-bold rounded-lg px-2 py-1.5 outline-none cursor-pointer">
      ${opts}
    </select>${컨셉칸}`;
}

/** 셀렉트 변경 (전역 노출 — 인라인 핸들러에서 호출) */
export function setPackArchetype(id) {
  selectedPackArchetypeId = id || '';
  // ✨ 컨셉 칸을 함께 여닫는다. 셀렉트를 만들면 읽는 코드도 만든다(규칙 92) —
  //    칸만 만들고 안 보이게 두면 유저는 무엇을 적어야 할지 알 수 없다.
  const 보임 = selectedPackArchetypeId === PACK_NEW_ARCHETYPE;
  ['pack-new-concept', 'pack-new-concept-hint'].forEach(id2 => {
    const el = document.getElementById(id2);
    if (el) el.classList.toggle('hidden', !보임);
  });
}

/** 현재 팩 모드 */
/** 🌐 "범용 전용"을 **명시적으로** 고른 값. 빈 문자열은 "아직 안 골랐다"는 뜻이라 구별해야 한다. */
export const PACK_GENERIC_ONLY = '__generic__';

/**
 * 카드군 집중 팩의 **기본 카드군** — 보유 카드가 가장 많은 것 (DECISIONS #204).
 *
 * 🐛 예전엔 기본값이 없어서 `selectedPackArchetypeId`가 빈 채로 `mode:'generic'`이 됐다.
 *    셀렉트 첫 항목이 "🌐 범용 전용"이었으므로, 유저가 **팩 카드만 고르고 드롭다운을
 *    안 만지면** 이름은 "카드군 집중 부스터 팩"인데 **전부 범용**이 나왔다 (유저 신고).
 *    "선택이 비면 아무것도 안 한다"가 아니라 **그 팩의 이름이 약속한 것**을 해야 한다.
 */
export function defaultPackArchetype() {
  const counts = {};
  (state.cardsCollection || []).forEach(c => { if (c.themeId) counts[c.themeId] = (counts[c.themeId] || 0) + 1; });
  const list = state.archetypesList || [];
  if (!list.length) return null;
  return [...list].sort((a, b) => (counts[b.id] || 0) - (counts[a.id] || 0))[0];
}

export function getSelectedPackMode() {
  return getSelectedPackModeFor(currentPackTheme);
}

/** @param themeId 팩 종류. 하네스가 현재 선택과 무관하게 검사할 수 있게 인자로 뺐다. */
export function getSelectedPackModeFor(themeId) {
  if (themeId !== 'archetype_focus') return { mode: 'random', theme: null };
  // 🌐 명시적으로 "범용 전용"을 골랐을 때만 범용 팩이다
  if (selectedPackArchetypeId === PACK_GENERIC_ONLY) return { mode: 'generic', theme: null };
  // ✨ 새 카드군 창설 (DECISIONS #233). **창설되고 나면 그 카드군 팩이 된다** —
  //    유저가 말한 "그다음에는 새롭게 만들어진 카드군으로 바뀌는 거고"가 바로 이 줄이다.
  if (selectedPackArchetypeId === PACK_NEW_ARCHETYPE) {
    return foundedThisPack
      ? { mode: 'archetype', theme: foundedThisPack, founded: true }
      : { mode: 'newArchetype', theme: null, concept: readPackNewConcept() };
  }
  const theme = (state.archetypesList || []).find(a => a.id === selectedPackArchetypeId)
    || defaultPackArchetype();        // 안 골랐거나 없는 id면 **기본 카드군**으로 (범용이 아니라)
  return theme ? { mode: 'archetype', theme } : { mode: 'generic', theme: null };
}

/**
 * ✨ 창설 슬롯이 만든 카드군을 이 팩의 소속으로 못 박는다 (DECISIONS #233).
 * @returns {boolean} 잡았는가. 못 잡으면 남은 슬롯은 범용으로 떨어진다.
 */
export function adoptFoundedArchetype(themeId) {
  foundedThisPack = (state.archetypesList || []).find(a => a.id === themeId) || null;
  if (foundedThisPack) {
    console.info(`[카드팩] ✨ 이 팩이 창설한 카드군: [${foundedThisPack.name}] — 남은 슬롯은 여기 속합니다.`);
  } else {
    // 🔇 조용히 넘어가지 않는다 (규칙 196) — 유저는 "새 카드군 팩인데 왜 범용만 나오지"를 묻게 된다
    console.warn('[카드팩] ✨ 창설 슬롯이 카드군을 만들지 못했습니다 (LLM 오프라인·응답 누락). 남은 슬롯은 범용으로 나옵니다.');
  }
  return !!foundedThisPack;
}

/** 팩을 새로 열 때 비운다 — 지난 팩이 만든 카드군이 다음 팩으로 새면 안 된다 */
export function clearFoundedArchetype() {
  foundedThisPack = null;
}

/** 🧪 하네스용 — 지금 잡혀 있는 창설 카드군 */
export function foundedArchetypeOfPack() {
  return foundedThisPack;
}

/** 팩 종류에 맞는 LLM 지시문 */
export function packModeDirective(packMode) {
  // ✨ 창설 팩 — 유저가 적은 컨셉이 있으면 **그것이 이 카드군이다** (DECISIONS #233).
  //    ⚠️ 비었으면 아무 말도 하지 않는다 — 빈 칸은 "네가 정하라"는 뜻이다(규칙 105·151).
  //       여기서 기본 컨셉을 지어 넣으면 유저가 고르지 않은 것이 고정값이 된다.
  if (packMode.mode === 'newArchetype') {
    const c = String(packMode.concept || '').trim();
    return `\n✨ 이 팩은 **새 카드군 창설 팩**이다. 1번 카드가 카드군을 창설하고 나머지는 거기 속한다.
- ❌ 위 목록의 기존 카드군에 편입시키지 말 것.
${c ? `- 📝 **유저가 원하는 카드군이다. 이 뜻을 그대로 살려라 (요약하거나 다른 소재로 바꾸지 말 것):**
  "${c}"
  이 글을 "themeConcept"의 바탕으로 삼고, 이름·키워드·연계를 여기에 맞춰라.` : '- 컨셉은 네가 자유롭게 잡아라.'}\n`;
  }
  if (packMode.mode === 'generic') {
    return `\n🌐 이 팩은 **범용 전용 팩**이다. 모든 카드를 범용으로 만들어라.
- "themeId": null, "themeName": null 로 둘 것.
- 특정 카드군에 얽매이지 않는 만능 도구 카드를 만들어라
  (드로우, 제거, 방어막, 마나 수급, 실드 관통 등).
- ❌ 카드군을 새로 만들지 말 것.\n`;
  }
  if (packMode.mode === 'archetype') {
    const t = packMode.theme;
    return `\n⚜️ 이 팩은 **[${t.name}] 카드군 전용 팩**이다.
- 카드의 약 70%는 반드시 이 카드군에 속하게 하라:
  "themeId": "${t.id}", "themeName": "${t.name}", "themeKeyword": "${t.keyword}"
- 나머지 30%는 **범용 카드**로 만들어라 ("themeId": null).
- ❌ 다른 카드군을 새로 만들지 말 것.
- 이 카드군의 속성은 ${(t.elements || [t.element]).join('/')} 이다. 소속 카드는 이 안에서 고를 것.
- 이 카드군의 연계는 "${t.comboAction}" 이다. 카드 효과가 이 연계와 어울리게 하라.

${playstyleGuide(t)}\n`;
  }
  return '';
}

/** 새 팩을 열 때 저장 버튼 잠금과 선택 상태를 되돌린다 */
function resetPackActionButtons() {
  ['btn-pack-save-picked', 'btn-pack-save-all', 'btn-pack-to-deck'].forEach(id => {
    const b = document.getElementById(id);
    if (!b) return;
    b.disabled = false;
    delete b.dataset.locked;
    b.classList.remove('opacity-40', 'cursor-not-allowed');
  });
  const note = document.getElementById('pack-saved-note');
  if (note) note.classList.add('hidden');
  packPicked.clear();
  updatePickCount();   // 0장이므로 "선택 저장"/"덱 편성"은 여기서 비활성으로 떨어진다
}

/**
 * 🧪 실기 검증용 훅 — LLM이 끼는 경로는 하네스가 못 보므로(규칙 154) 콘솔에서 직접 눌러 본다.
 * ⚠️ 저장은 하지 않는다. 카드 객체를 돌려줄 뿐이다.
 */
export const __test = {
  isPackOpening: () => isPackOpening,   // 🔒 개봉이 터져도 플래그가 풀리는지 (DECISIONS #210)
  planPackCard,
  generateSinglePackCardWithAI,
  archetypeBrief,   // ⚜️ 소속 지시문이 카드군의 **무엇을** 싣는지 (DECISIONS #181)
  evolvePairPin,    // 🧬 진화형은 밑재료의 소속을 물려받는다 (DECISIONS #188)
  duplicateFilter,  // 🔁 중복 후보 필터 — 창설 팩에는 중복이 없다 (DECISIONS #233)
  /** 🧪 마지막 기획이 **보낸 프롬프트와 받은 응답** (실험실이 읽는다 — DECISIONS #191) */
  lastPlan: () => lastPlanDebug,
  /**
   * 기획 → 조립을 한 번에. **모든 추첨 축을 인자로 열어 둔다** (DECISIONS #191).
   *
   * 🧪 카드 실험실(`_verify/card-lab.html`)이 쓰는 입구다 — 팩을 열면 5장·이미지·연출까지
   *    딸려 와서 한 번에 9분이 걸린다. 한 장만, 그림 없이, 축 하나만 바꿔 보려고 만들었다.
   * ⚠️ 여기서 축을 추가하면 `planPackCard`의 opts와 **이름이 같아야** 한다 — 다르면
   *    조용히 기본값으로 떨어진다(규칙 92의 죽은 UI와 같은 사정).
   */
  async planAndBuild({ concept = '시험체', element = 'nature', rarity = 'rare', cardType = 'unit',
    role = null, hint = null, ollamaOnline = true, packThemeCue = '', persistLedger = false, ...axes } = {}) {
    // 🧪 실험실은 **기본이 저장 안 함**이다 (규칙 122·267 · DECISIONS #211).
    //    장부에 실제로 쌓고 싶으면 `persistLedger: true`를 명시한다.
    const opts = { evolveRole: role, evolveBaseHint: hint, subjectCount: 1, persistLedger, ...axes };
    const args = [concept, element, rarity, cardType, false, ollamaOnline, null, null, 0, packThemeCue, opts];
    const plan = await planPackCard(...args);
    return generateSinglePackCardWithAI(...args, plan);
  }
};
