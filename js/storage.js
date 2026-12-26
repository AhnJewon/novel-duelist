// storage.js - IndexedDB 저장소 & 전역 게임 상태 관리

import { DEFAULT_STARTER_CARDS } from './data.js';
import { ensureCopiesField, loadDust, MAX_CARD_COPIES } from './card-copies.js';
// ✏️ 유저가 고친 항목은 마이그레이션이 건드리지 않는다 (DECISIONS #138)
import { isUserEdited, captureUserEdits, applyUserEdits } from './card-user-edits.js';
// 🌐 저장된 옛 LLM 엔드포인트 승격 (DECISIONS #170) — llm-providers는 import 0이라 순환이 없다
import { upgradeLegacyLlmUrl } from './llm-providers.js';

/**
 * 기본 카드 규칙 판. **판단 기준이 아니다** — 언제 갈렸는지 남기는 기록용이다 (DECISIONS #110).
 * 갱신 여부는 `needsRefresh`가 **정의와 실제로 다른가**로 판단한다 (번호를 올릴 필요가 없다).
 * ⚠️ STARTER_V1_TEXT는 그 판의 문구로 유지하세요. 안 하면 유저가 붙인 이름을 못 지킵니다 —
 *    v1 문구와 다르면 "유저가 고쳤다"로 보고 남기는 방식이기 때문이다.
 */
export const STARTER_RULES_VERSION = 2;

/**
 * ⚖️ 저장된 기본 카드를 새 정의로 갈아준다 (DECISIONS #110).
 *
 * `loadInitialData` 안에 인라인으로 있던 것을 꺼냈다 — 하네스가 부를 수 있어야
 * "유저가 고친 것이 살아남는가"를 검사할 수 있다 (DECISIONS #138).
 *
 * @returns 갱신한 장수
 */
export function refreshStarterCards(cards) {
  const RULE_FIELDS = ['cardType', 'cost', 'attack', 'defense', 'hp', 'rarity', 'element'];
  const needsRefresh = (card, def) => {
    for (const k of RULE_FIELDS) if (JSON.stringify(card[k]) !== JSON.stringify(def[k])) return true;
    // 🧬 종족은 유저가 고칠 수 있게 열려 있다 (#131). 고친 카드에서 이 차이는 "정의가 바뀌었다"가
    //    **아니다** — 그렇게 읽으면 수정이 스스로 초기화를 부른다 (🐛 실측 → DECISIONS #138).
    if (!isUserEdited(card, 'races')
        && JSON.stringify(card.races || []) !== JSON.stringify(def.races || [])) return true;
    const a = (card.skills && card.skills[0]) || {};
    const b = (def.skills && def.skills[0]) || {};
    for (const k of Object.keys(b)) {
      if (k === 'description' || k === 'name' || k === 'flavorText') continue;   // 문구는 유저 몫
      if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) return true;
    }
    return false;
  };

  let changed = 0;
  (cards || []).forEach(card => {
    const def = DEFAULT_STARTER_CARDS.find(s => s.id === card.id);
    if (!def || !needsRefresh(card, def)) return;
    // ✏️ 유저가 고쳤다고 **기록된** 것은 값 그대로 되돌려 놓는다 (추측하지 않는다).
    const userSnap = captureUserEdits(card);
    const userMarks = card.userEdited ? { ...card.userEdited } : null;
    // 📜 기록이 생기기 전에 고친 카드를 위해 v1 문구 추측은 폴백으로 남긴다.
    const v1 = STARTER_V1_TEXT[card.id];
    const keptName = (v1 && card.name && card.name !== v1.name) ? card.name : def.name;
    const keptTitle = (v1 && card.title && card.title !== v1.title) ? card.title : def.title;
    const art = { imageUrl: card.imageUrl, crop: card.crop, prompt: card.prompt, promptSpec: card.promptSpec };
    // 🖼️ 성인용 그림도 유저의 것이다 — 정의에 없는 키라 아래 삭제 루프가 지운다 (DECISIONS #143)
    const artAdult = card.artAdult;

    const fresh = JSON.parse(JSON.stringify(def));
    Object.keys(card).forEach(k => { if (!(k in fresh)) delete card[k]; });
    Object.assign(card, fresh);
    card.name = keptName;
    card.title = keptTitle;
    if (art.imageUrl) card.imageUrl = art.imageUrl;
    if (art.crop) card.crop = art.crop;
    if (art.prompt) card.prompt = art.prompt;
    if (art.promptSpec) card.promptSpec = art.promptSpec;   // 🖼️ 유저가 적은 프롬프트 명세는 보존 (DECISIONS #120)
    if (artAdult) card.artAdult = artAdult;                 // 🖼️ 성인용 그림 묶음도 보존 (DECISIONS #143)
    // ⚠️ 기록 자체도 정의에 없는 키라 위 삭제 루프가 지운다 — 되살려야 다음 부팅에도 지켜진다.
    if (userMarks) card.userEdited = userMarks;
    applyUserEdits(card, userSnap);
    card._starterRules = STARTER_RULES_VERSION;
    changed++;
  });
  return changed;
}

/** v1(예산 개편 전) 기본 문구. 유저가 이름을 고쳤는지 판별하는 **유일한** 근거다. */
const STARTER_V1_TEXT = {
  'starter-1':         { name: '홍련의 검성 아스카',       title: 'Crimson Blademaster' },
  'starter-2':         { name: '빙결의 대마도사 루시아',   title: 'Archmage of Frost' },
  'starter-3':         { name: '뇌제 발키리 브륀힐트',     title: 'Valkyrie of Thunder' },
  'starter-4':         { name: '성역의 수호사제 세라피나', title: 'Sanctuary Priestess' },
  'starter-5':         { name: '심연의 암살자 레이븐',     title: 'Abyssal Assassin' },
  'starter-spell-1':   { name: '종말의 메테오 스트라이크', title: 'Apocalypse Meteor' },
  'starter-spell-2':   { name: '시공의 왜곡: 타임 리프',   title: 'Time Leap' },
  'starter-struct-1':  { name: '신비의 마나 수정탑',       title: 'Arcane Mana Spire' },
  'starter-struct-2':  { name: '아이기스의 수호 철옹성',   title: 'Aegis Citadel' },
  'starter-generic-1': { name: '방랑의 용병 검사',         title: 'Wandering Mercenary' },
  'starter-generic-2': { name: '욕망의 비전 항아리',       title: 'Pot of Greed' },
  'starter-generic-3': { name: '결계 분쇄의 일격',         title: 'Barrier Breaker' },
  'starter-generic-4': { name: '고대의 바위 골렘',         title: 'Ancient Stone Golem' }
};

/** 브륀힐트와 세라피나가 잘못 들고 있던 카드군 id. 이 id를 가진 카드군은 있었던 적이 없다. */
const RETIRED_STARTER_THEME_IDS = new Set(['theme_thunder_valkyries', 'theme_holy_sanctuary']);

// 덱 규칙. 중복을 허용하되 같은 카드는 MAX_COPIES까지만 (유희왕식 3장 제한)
export const MAX_DECK_SIZE = 20;
export const RECOMMENDED_DECK_SIZE = 16;
export const MAX_COPIES_PER_CARD = 3;

export const state = {
  cardsCollection: [], // 전체 보유 카드 보관함
  activeDeckCardIds: [], // 현재 전투 출전 덱에 편성된 카드 ID 목록
  archetypesList: [], // 누적 카드군(Theme Archetype) DB
  customRaces: {},    // 🧬 LLM이 만든 종족 (기본 8종은 races.js가 소유 — DECISIONS #108)
  effectRequests: {},   // 🗒️ LLM이 요청한 미구현 효과 장부 (DECISIONS #186)
  settings: {
    apiKey: '',
    model: 'nai-diffusion-4-5-full',
    resolution: 'square-normal',
    steps: 28,
    scale: 5.0,
    safeMode0Anlas: true,
    // 🌐 메인 LLM 제공자 (DECISIONS #163). 기본은 **로컬 Ollama** — 설정을 안 만진 사람에게
    //    돈이 나가지 않게. 키는 제공자마다 따로 둔다(갈아탈 때 다시 붙여 넣지 않게).
    llmProvider: 'ollama',
    llmKeys: {},
    llmUrl: 'http://localhost:11434',
    // 🖥️ **로컬 Ollama 주소** — 임베딩(bge-m3)·태그 SLM(TIPO) 전용 (DECISIONS #168).
    //    🐛 그 둘이 `llmUrl`을 읽고 있었는데, 그 필드가 "메인 LLM 주소"가 되면서
    //       제공자를 클라우드로 바꾸면 같이 끌려가 CORS·404가 났다. 축을 나눈다.
    ollamaUrl: 'http://127.0.0.1:11434',
    llmModel: 'hf.co/bartowski/Qwen_Qwen3.5-4B-GGUF:Q4_K_M',
    reasoningMode: 'fast', // 'fast' (초고속 3~6초) | 'deep' (심층 추론 25~40초)
    embedModel: 'bge-m3',  // 카드군 의미 유사도용 임베딩 모델 (없으면 문자열 판정으로 폴백)
    tagSlmPreset: 'tipo',  // 태그 확장 SLM 프리셋 (tipo|dart|custom)
    tagSlmModel: ''        // 직접 지정 시 모델 이름 (비우면 프리셋 기본값)
  },
  bossesList: [],
  dust: 0,              // 💎 중복 카드 분해로 얻는 가루 (사용처는 추후)
  currentBossIdx: 0,
  playerHp: 50,
  playerMaxHp: 50,
  playerMana: 3,
  playerMaxMana: 3,
  playerMaxShield: 0,
  playerDeck: [],
  playerHand: [],
  playerMinions: [],
  bossMinions: [],
  // 💎 상대 진영 마나 — Side(combat-side.js)가 읽고 쓰는 **한 집**.
  //    🐛 예전엔 클로저(pvpMana)와 이 필드 두 집이어서 거울의 manaGain이 죽은 필드에 썼다.
  bossMana: 1,
  bossMaxMana: 1,
  currentBoss: null,
  turnCount: 1,
  isAnimating: false
};

const STORAGE_KEY_CARDS = 'novel_duelist_cards';
const STORAGE_KEY_ACTIVE_DECK = 'novel_duelist_active_deck';
const STORAGE_KEY_SETTINGS = 'novel_duelist_settings';
export const STORAGE_KEY_BOSSES = 'novel_duelist_bosses';
const DB_NAME = 'NovelDuelistDB';
const DB_STORE = 'game_store';

export function openAppDB() {
  return new Promise((resolve) => {
    if (!window.indexedDB) return resolve(null);
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(DB_STORE)) {
          req.result.createObjectStore(DB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch (e) {
      resolve(null);
    }
  });
}

export async function dbSave(key, data) {
  try {
    const db = await openAppDB();
    if (!db) return;
    return new Promise((resolve) => {
      const tx = db.transaction(DB_STORE, 'readwrite');
      tx.objectStore(DB_STORE).put(data, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch (e) {}
}

export async function dbLoad(key) {
  try {
    const db = await openAppDB();
    if (!db) return null;
    return new Promise((resolve) => {
      const tx = db.transaction(DB_STORE, 'readonly');
      const req = tx.objectStore(DB_STORE).get(key);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    });
  } catch (e) {
    return null;
  }
}

/**
 * base64 이미지를 줄여 저장 용량을 아낀다.
 *
 * @param opts.maxSize 긴 변 최대 픽셀 (기본 800 — 카드 일러스트 기준)
 * @param opts.quality webp 품질 0~1 (기본 0.85)
 *
 * 프로필 초상처럼 더 작게 줄여야 할 때가 있어 옵션을 받는다.
 * 인자를 안 주면 기존과 완전히 동일하게 동작한다.
 */
export async function optimizeCardImage(url, { maxSize = 800, quality = 0.85 } = {}) {
  if (!url || typeof url !== 'string' || !url.startsWith('data:image')) return url;
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      let w = img.width, h = img.height;
      const maxDim = maxSize;
      if (w > maxDim || h > maxDim) {
        if (w > h) { h = Math.round((h * maxDim) / w); w = maxDim; }
        else { w = Math.round((w * maxDim) / h); h = maxDim; }
      }
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);
      const optUrl = canvas.toDataURL('image/webp', quality);
      resolve(optUrl || url);
    };
    img.onerror = () => resolve(url);
    img.src = url;
  });
}

/**
 * 기본 카드 정의의 **깊은 사본**. (DECISIONS #207)
 *
 * 🐛 예전엔 `state.cardsCollection = DEFAULT_STARTER_CARDS` / `[...DEFAULT_STARTER_CARDS]`였다.
 *    전자는 배열째, 후자는 **카드 객체를** 모듈 상수와 공유한다. 그래서:
 *      · `acquireCard`의 `unshift`가 상수 배열을 늘려, 다음 부팅에 팩 카드가 스타터 취급(3장)을 받았다.
 *      · 크롭 모달에서 스타터 이름을 고치면 `refreshStarterCards`의 `needsRefresh`가 대조하는
 *        **정의 자체가 함께 바뀌어** "달라진 적 없음"이 되어 갱신이 영영 안 돌았다.
 *    상수는 정의이지 상태가 아니다 — 상태로 쓰려면 반드시 사본을 떠야 한다.
 */
export function cloneStarterCards() {
  return DEFAULT_STARTER_CARDS.map(c => structuredClone(c));
}

/**
 * 저장된 설정 문자열을 `state.settings`에 **병합**한다. (DECISIONS #207)
 *
 * 🐛 예전엔 이 일이 카드·덱과 **같은 try 안**에 있었다. 설정 키의 JSON이 깨지면 바깥 catch가
 *    이미 채워진 `state.cardsCollection`을 스타터 13장으로 갈아치웠고 **로그도 없었다** —
 *    다음 저장이 그걸 IndexedDB에 덮으면 영구 손실이다. 실패는 여기서 끝나야 한다.
 *
 * @returns {boolean} 적용됐는가 (깨졌거나 비었으면 false)
 */
export function applyStoredSettings(raw) {
  if (!raw) return false;
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    console.warn('[저장소] 설정이 깨져 있어 기본 설정으로 시작합니다 — 보관함은 그대로입니다:', e.message);
    return false;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    console.warn('[저장소] 설정이 객체가 아니라 무시합니다:', typeof parsed);
    return false;
  }
  state.settings = { ...state.settings, ...parsed };
  if (!state.settings.model || state.settings.model === 'nai-diffusion-4-5') {
    state.settings.model = 'nai-diffusion-4-5-full';
  }
  if (!state.settings.llmModel || state.settings.llmModel === 'qwen3.5:4b') {
    state.settings.llmModel = 'hf.co/bartowski/Qwen_Qwen3.5-4B-GGUF:Q4_K_M';
  }
  // 🌍 손대지 않은 옛 기본 엔드포인트는 지금 기본값으로 올린다 (DECISIONS #170).
  //    기본값만 바꾸면 이미 저장된 값이 이겨서 쓰던 사람에게는 아무 일도 안 일어난다.
  state.settings.llmUrl = upgradeLegacyLlmUrl(state.settings.llmUrl);
  return true;
}

export async function loadInitialData() {
  try {
    // 1. 전체 보유 카드 보관함 로드
    const idbCards = await dbLoad(STORAGE_KEY_CARDS);
    let loadedCards = [];
    if (idbCards && Array.isArray(idbCards) && idbCards.length > 0) {
      const existingIds = new Set(idbCards.map(c => c.id));
      // 🧬 사본으로 넣는다 — 상수를 보관함에 섞으면 이후 수정이 정의를 오염시킨다 (#207)
      const newStarters = cloneStarterCards().filter(c => !existingIds.has(c.id));
      loadedCards = [...idbCards, ...newStarters];
    } else {
      // 💾 미러는 **최후의 수단**이다 — IndexedDB가 비었을 때만 여기 온다 (DECISIONS #215).
      //    두 모양을 다 읽는다: 옛 판(배열 그대로)과 새 판(`{savedAt, cards}` 요약).
      //    ⚠️ 새 판에는 **그림이 없다.** 그래도 설계는 살아 있으니 스타터로 떨어지는 것보다 낫다.
      //       조용히 복구하지 않는다 — 언제 것인지·무엇이 빠졌는지 반드시 말한다.
      const stored = localStorage.getItem(STORAGE_KEY_CARDS);
      let parsed = cloneStarterCards();
      if (stored) {
        const raw = JSON.parse(stored);
        if (Array.isArray(raw)) {
          parsed = raw;
          console.warn(`[저장소] IndexedDB가 비어 localStorage 백업(옛 판, ${raw.length}장)에서 복구합니다.`);
        } else if (raw && Array.isArray(raw.cards)) {
          parsed = raw.cards;
          console.warn(`[저장소] IndexedDB가 비어 localStorage 백업에서 복구합니다 — `
            + `${raw.savedAt || '시점 미상'} 기준 ${raw.cards.length}장, `
            + `${raw.imagesStripped ? '**일러스트는 복구되지 않습니다**' : ''}`);
        }
      }
      if (Array.isArray(parsed)) {
        const existingIds = new Set(parsed.map(c => c.id));
        // 🧬 상수를 그대로 섞지 않는다 — 사본이어야 보관함 수정이 정의를 오염시키지 않는다 (#207)
        const newStarters = cloneStarterCards().filter(c => !existingIds.has(c.id));
        parsed = [...parsed, ...newStarters];
      } else {
        parsed = cloneStarterCards();
      }
      loadedCards = parsed;
    }

    // 💡 기존 저장된 카드들 중 테마 정보가 누락된 스타터 카드 실시간 테마 동기화
    let cardsUpdated = false;
    loadedCards.forEach(card => {
      const starterMatch = DEFAULT_STARTER_CARDS.find(s => s.id === card.id);
      if (starterMatch) {
        // 🐛 수정: 두 스타터가 없는 카드군을 가리켜 연계가 한 번도 안 터졌다. 정의만 고치면
        //    이미 저장된 카드에는 닿지 않으므로(규칙 238), 그 옛 id를 든 카드만 함께 올린다.
        const pointsNowhere = RETIRED_STARTER_THEME_IDS.has(card.themeId);
        if ((!card.themeName || pointsNowhere) && starterMatch.themeName) {
          card.themeName = starterMatch.themeName;
          card.themeId = starterMatch.themeId;
          card.themeKeyword = starterMatch.themeKeyword;
          cardsUpdated = true;
        }
      }
    });

    // ⚖️ 기본 카드 규칙 갱신 (DECISIONS #110)
    //
    // 예전 기본 카드는 예산을 넘겼고(13장 중 10장), 부팅 때 `rebalanceExistingCards`가
    // **코스트를 올려서** 맞췄다. 3마나로 적힌 카드가 손에서는 6마나였다. 게다가 종족·사이클
    // 역할·함정·바닐라·신규 상태이상이 하나도 없었다.
    //
    // 그래서 저장된 기본 카드를 새 정의로 갈아준다. 단 **유저의 것은 남긴다**:
    //   · 일러스트(imageUrl·crop·prompt)는 유저가 다시 뽑았을 수 있다 → 보존
    //   · 이름·영문 제목·플레이버는 크롭 모달에서 고칠 수 있다(#100 ⑦) → **v1 기본값과 다르면** 보존
    // v1 문구 표를 들고 있는 이유가 그것이다. 이게 없으면 유저가 붙인 이름을 조용히 지운다.
    //
    // 🐛 판 번호(`_starterRules`)만 보고 건너뛰면 **어떤 정의로 갈렸는지**를 기록하지 않는다.
    //    실측: 구버전 data.js가 로드된 상태로 마이그레이션이 돌아 카드 13장이 "v2 완료"로 찍혔고,
    //    새 정의로 되돌린 뒤에는 갱신이 건너뛰어져 종족·코스트가 옛 값에 남았다.
    //    그래서 번호가 아니라 **정의와 실제로 다른가**를 본다 — 자기 교정되고 판 번호를 올릴 필요가 없다.
    //    수치·효과는 유저가 고칠 수 없으므로(고칠 수 있는 건 이름·플레이버·일러스트뿐 — #100 ⑦)
    //    다르면 곧 "정의가 바뀌었다"는 뜻이다.
    if (refreshStarterCards(loadedCards) > 0) cardsUpdated = true;

    // 🃏 매수 필드 보정 — 스타터 카드는 3장씩 지급한다.
    //    덱 최대 편성이 3장이라 스타터만으로도 중복 덱을 짤 수 있어야 한다.
    loadedCards.forEach(c => {
      if (!Number.isFinite(parseInt(c.copies))) {
        c.copies = DEFAULT_STARTER_CARDS.some(s => s.id === c.id) ? MAX_CARD_COPIES : 1;
        cardsUpdated = true;
      }
    });

    state.cardsCollection = loadedCards;
    if (cardsUpdated || (idbCards && idbCards.length === 0)) {
      await dbSave(STORAGE_KEY_CARDS, state.cardsCollection);
    }

  } catch (e) {
    // ⚠️ **카드 단계만** 스타터로 되돌린다. 예전엔 이 catch가 덱·설정까지 감싸고 있어서,
    //    설정 키 하나가 깨진 것만으로 보관함이 통째로 갈렸다 (DECISIONS #207).
    console.error('[저장소] 보관함을 읽지 못해 기본 카드로 시작합니다 — '
      + '덮어쓰기 전에 콘솔에서 dbLoad("novel_duelist_cards")로 확인하세요:', e);
    state.cardsCollection = cloneStarterCards();
  }

  // 2. 출전 덱 (Active Deck) 로드 — 여기서 실패해도 보관함은 그대로다.
  try {
    const idbActiveDeck = await dbLoad(STORAGE_KEY_ACTIVE_DECK);
    if (idbActiveDeck && Array.isArray(idbActiveDeck) && idbActiveDeck.length > 0) {
      // 보관함에 존재하는 ID만 유효하게 필터링
      const validIds = new Set(state.cardsCollection.map(c => c.id));
      state.activeDeckCardIds = idbActiveDeck.filter(id => validIds.has(id));
      if (state.activeDeckCardIds.length === 0) {
        state.activeDeckCardIds = state.cardsCollection.slice(0, RECOMMENDED_DECK_SIZE).map(c => c.id);
      }
    } else {
      const storedActive = localStorage.getItem(STORAGE_KEY_ACTIVE_DECK);
      if (storedActive) {
        try {
          const parsed = JSON.parse(storedActive);
          const validIds = new Set(state.cardsCollection.map(c => c.id));
          state.activeDeckCardIds = parsed.filter(id => validIds.has(id));
        } catch (e) {
          // 🔇 조용히 넘어가면 "덱이 왜 초기화됐는지"를 영영 알 수 없다 (규칙 196)
          console.warn('[저장소] localStorage의 출전 덱이 깨져 있어 기본 덱으로 갑니다:', e.message);
        }
      }
      if (!state.activeDeckCardIds || state.activeDeckCardIds.length === 0) {
        // 기본 8장 스타터 카드를 출전 덱으로 지정
        state.activeDeckCardIds = DEFAULT_STARTER_CARDS.map(c => c.id);
      }
      await dbSave(STORAGE_KEY_ACTIVE_DECK, state.activeDeckCardIds);
    }
  } catch (e) {
    console.error('[저장소] 출전 덱을 읽지 못해 기본 덱으로 시작합니다 — 보관함은 그대로입니다:', e);
    state.activeDeckCardIds = DEFAULT_STARTER_CARDS.map(c => c.id);
  }

  // 3. 설정 로드 — 실패는 `applyStoredSettings` 안에서 끝난다 (카드·덱을 건드리지 않는다).
  applyStoredSettings(localStorage.getItem(STORAGE_KEY_SETTINGS));


  await loadDust();
  updateDeckCountNav();
  if (window._renderGrimoire) window._renderGrimoire();
}

/**
 * localStorage 미러에 남길 것. **그림은 뺀다.** (DECISIONS #215)
 *
 * 🐛 예전엔 보관함 **전체**를 `JSON.stringify`해서 넣었다. 실측 보관함이 6.4MB
 *    (base64 그림 32장)이고 한도는 5MB라 **카드 25장쯤부터 반드시 QuotaExceededError**였다.
 *    크롭 저장·그림 업로드·카드 삭제·팩 저장·부팅 정산이 매번 수 MB를 문자열로 만들고,
 *    던지고, 경고를 찍었다 — 화면이 그때마다 수백 ms 멈췄다.
 *
 * 게다가 그 미러는 한도를 넘는 순간부터 **갱신되지 않는 낡은 사본**이다. IndexedDB가
 *    비는 날(사생활 모드·저장소 회수) 그 낡은 사본이 조용히 되살아나 **몇 달 전 상태로
 *    돌아간다** — 아무 오류도 없이. 낡은 미러는 없는 미러보다 위험하다.
 *
 * 그래서 그림을 뺀 **요약**만 남긴다: IndexedDB가 비었을 때 "무엇을 가지고 있었는지"는
 * 말해 줄 수 있고(#194의 개발 스냅샷과 같은 판단), 크기 때문에 던질 일은 없다.
 * 권위는 언제나 IndexedDB다.
 */
export function cardsMirrorPayload(cards = []) {
  const slim = (cards || []).map(c => {
    const { imageUrl, artAdult, crop, promptSpec, prompt, ...rest } = c || {};
    return rest;
  });
  return JSON.stringify({ savedAt: new Date().toISOString(), imagesStripped: true, cards: slim });
}

export async function saveCardsToStorage() {
  await dbSave(STORAGE_KEY_CARDS, state.cardsCollection);
  try {
    localStorage.setItem(STORAGE_KEY_CARDS, cardsMirrorPayload(state.cardsCollection));
  } catch (e) {
    // 요약만 넣으므로 여기 오는 일은 거의 없다 — 와도 IndexedDB가 권위라 게임은 멀쩡하다.
    console.warn('[저장소] localStorage 미러를 남기지 못했습니다 (IndexedDB에는 저장됨):', e.message);
  }
  updateDeckCountNav();
}

export async function saveActiveDeckToStorage() {
  await dbSave(STORAGE_KEY_ACTIVE_DECK, state.activeDeckCardIds);
  try {
    localStorage.setItem(STORAGE_KEY_ACTIVE_DECK, JSON.stringify(state.activeDeckCardIds));
  } catch (e) {}
  updateDeckCountNav();
}

export function updateDeckCountNav() {
  const el = document.getElementById('nav-deck-count');
  if (el) {
    el.innerText = `${state.activeDeckCardIds.length}/${MAX_DECK_SIZE}`;
  }
}

export function saveSettingsToStorage() {
  localStorage.setItem(STORAGE_KEY_SETTINGS, JSON.stringify(state.settings));
}
