// archetype-identity.js - 카드군 고유 정체성 (속성 정책 + 고유 연계)
//
// 문제 1. 카드군과 카드 속성이 따로 놀았다.
//         "홍련(화염) 카드군"에 물 속성 카드가 들어가도 아무도 막지 않았다.
// 문제 2. 연계가 8종 공통 액션뿐이라 카드군마다 개성이 없었다.
//         "이 카드군은 서치 카드군"이라는 것 외에 할 말이 없었다.
//
// 해결. 카드군에 두 축을 더한다.
//   - 속성 정책: 단일 / 이중 / 다속성 (실제 TCG처럼)
//   - 고유 연계: 액션 × 발동조건 × 증가방식 조합으로 카드군마다 다른 느낌

// ============================================================
// 🎨 속성 정책
// ============================================================

import { readRaces, getAllowedRaces, RACE_CONFIG } from './races.js';   // 🧬 종족 (DECISIONS #106)
// 🎯 카드군 컨셉 키워드 — card-keywords.js는 import가 0이라 순환이 없다 (DECISIONS #153)
import { isCardKeyword, readCardKeywords } from './card-keywords.js';


/** 서로 상극인 속성 쌍. 단일·이중 카드군은 이 조합을 가질 수 없다. */
export const ELEMENT_OPPOSITES = {
  fire: 'water',
  water: 'fire',
  lightning: 'nature',
  nature: 'lightning',
  holy: 'dark',
  dark: 'holy'
};

export const ELEMENT_POLICIES = {
  mono: {
    label: '단일 속성',
    maxElements: 1,
    allowOpposites: false,
    desc: '한 속성으로만 구성된다. 정체성이 가장 뚜렷하다.'
  },
  dual: {
    label: '이중 속성',
    maxElements: 2,
    allowOpposites: false,
    desc: '두 속성을 오간다. 단 상극 조합(화염/물 등)은 불가.'
  },
  multi: {
    label: '다속성',
    maxElements: 6,
    allowOpposites: true,
    desc: '여러 속성을 아우른다. 엘리멘틀 히어로처럼 속성 전환이 컨셉인 카드군.'
  }
};

/** 카드군이 실제로 허용하는 속성 목록 */
export function getAllowedElements(theme) {
  if (!theme) return [];
  if (Array.isArray(theme.elements) && theme.elements.length > 0) return theme.elements;
  return theme.element ? [theme.element] : [];
}

export function isElementAllowed(theme, element) {
  if (!theme || !element) return true;
  const allowed = getAllowedElements(theme);
  return allowed.length === 0 || allowed.includes(element);
}

/**
 * 카드군의 속성 구성을 정책에 맞게 교정한다.
 * 상극 조합이 들어오면 대표 속성만 남긴다.
 */
export function sanitizeElementPolicy(theme) {
  const policy = ELEMENT_POLICIES[theme.elementPolicy] ? theme.elementPolicy : 'mono';
  const spec = ELEMENT_POLICIES[policy];

  let elements = Array.isArray(theme.elements) && theme.elements.length > 0
    ? [...new Set(theme.elements)]
    : (theme.element ? [theme.element] : ['fire']);

  // 개수 상한
  elements = elements.slice(0, spec.maxElements);

  // 상극 조합 제거 (다속성 카드군은 예외)
  if (!spec.allowOpposites) {
    const kept = [];
    for (const el of elements) {
      const opposite = ELEMENT_OPPOSITES[el];
      if (opposite && kept.includes(opposite)) continue; // 상극이 이미 있으면 버린다
      kept.push(el);
    }
    elements = kept;
  }

  if (elements.length === 0) elements = [theme.element || 'fire'];

  return {
    elementPolicy: policy,
    elements,
    element: elements[0]   // 대표 속성 (기존 필드 호환)
  };
}

/**
 * 카드 속성을 카드군 정책에 맞게 교정한다.
 * @returns { element, changed, reason }
 */
export function coerceCardElement(theme, requestedElement) {
  if (!theme) return { element: requestedElement, changed: false };
  const allowed = getAllowedElements(theme);
  if (allowed.length === 0 || allowed.includes(requestedElement)) {
    return { element: requestedElement, changed: false };
  }
  return {
    element: allowed[0],
    changed: true,
    reason: `[${theme.name}]은(는) ${allowed.join('/')} 카드군이라 ${requestedElement}를 허용하지 않습니다`
  };
}

// ============================================================
// ⚡ 카드군 고유 연계 = 액션 × 발동조건 × 증가방식
// ============================================================
//
// 액션(8종)만으로는 카드군이 8가지 맛밖에 안 난다.
// 여기에 "언제 터지는가"와 "얼마나 세지는가"를 더하면
// 같은 search 카드군이라도 완전히 다르게 느껴진다.
//
//   홍련: 필드에 같은 카드군 2장 이상일 때만 폭발 (onArchetypePair × perAlly)
//   심연: 내 체력이 절반 이하일 때 강해짐        (onLowHp × perTurn)
//
// 조건이 안 맞으면 콤보는 발동하지 않는다 — 이게 덱 빌딩의 재미를 만든다.

// ── 진영 시점 ────────────────────────────────────────────────
// 발동조건과 증가방식은 "나"와 "상대"를 본다. 누가 "나"인지는 **게임 뷰**가 정한다:
// 플레이어 카드는 state를, 상대 카드는 진영을 뒤집은 거울 뷰를 받는다
// (battle-engine의 viewFor). 그래서 `playerHp`가 곧 자기, `currentBoss`가 곧 상대다.
//
// 🐛 예전에는 전부 game.playerHp / game.currentBoss를 직접 읽었다. 그래서
//    보스에게 조건을 걸 수가 없었고(플레이어 기준으로 판정됐다),
//    runArchetypeCombo가 `side === 'player'`일 때만 검사하는 비대칭이 남았다.
//    그 뒤 `ctx.side`로 분기해 보스 전용 구현이 raw state를 읽게 했지만, 그 구현이
//    사라지면서(DECISIONS #94) 분기도 사라졌다 — 뷰 하나면 양 진영이 같은 규칙을 쓴다.
//
// ⚠️ game 필드를 직접 읽지 말고 이 뷰를 쓰세요. 직접 읽으면 PvE 봇 경로와
//    PvP 거울 경로에서 조용히 틀린 진영을 봅니다.

/**
 * 손패 상한. handRich를 진영별 비율로 판정하는 데 쓴다.
 * 🐛 예전엔 { player: 7, boss: 5 }로 보스만 작았다. 양 진영 한 값 — battle-rules.js가 단일 소스.
 *    (이 파일은 원래 import가 없어 순환 걱정이 없는 상수 모듈만 끌어온다)
 */
import { HAND_CAP as HAND_LIMIT, SLOT_CAP, countUnits, CHARGED_THRESHOLD } from './battle-rules.js';
export const HAND_CAP = { player: HAND_LIMIT, boss: HAND_LIMIT };

/** `deckLow` 조건의 기준. 덱이 이만큼 남으면 "막바지"다. */
export const DECK_LOW = 5;

// ============================================================
// 🏷️ 다중 이름 키워드 카드군 (DECISIONS #152)
// ------------------------------------------------------------
// 유저 요청: *"단일 키워드뿐만 아니라 다양한 키워드를 종합해서 쓰는 카드군도 필요하다"*
// (여기서 키워드는 **서리·심연·뇌정·홍염** — `theme.keyword`다)
//
// 지금까지 카드군은 이름 키워드를 **하나**만 가졌다. 그래서 "서리와 뇌정을 함께 다루는
// 카드군"을 만들 수 없었고, 카드군 하나 = 낱말 하나라 컨셉의 폭이 낱말 길이에 묶였다.
//
// 모양은 **속성 축을 그대로 따른다** — `element`(대표) + `elements`(목록)이 이미 그 패턴이다.
//   `keyword`(대표, 기존 필드 그대로) + `keywords`(목록)
// 대표를 남기는 이유: 병합·UI·작명 교정이 전부 `keyword` 하나를 읽고 있다. 그걸 배열로
// 바꾸면 그 전부를 동시에 고쳐야 하고, 한 곳만 빠뜨리면 조용히 깨진다 (규칙 116과 같은 사정).
// ============================================================

/** 한 카드군이 가질 수 있는 이름 키워드 수. 넘기면 컨셉이 흐려지고 이름 교정이 싸운다. */
export const THEME_KEYWORD_CAP = 3;

// ============================================================
// 📝 카드군의 **자연어 설계 컨셉** (DECISIONS #183)
//
// 유저 요청: *"컨셉을 지금은 지정하고 있잖아, 그러면 카드마다 독창성이 떨어지잖아.
//   나는 그 컨셉을 자연어로 LLM이 만들어서 저장했으면 좋겠다는 거야 —
//   '엘레멘틀 히어로는 다양한 속성을 가진 히어로들로 이루어진 덱이고 합체 위주고
//   다양한 마법·함정을 사용해 각 카드 간 시너지를 내는 게 컨셉인 카드군이다' 같은 식으로.
//   그래야 비슷한 컨셉을 가진 이미지, 시너지를 가진 카드들이 카드군에 들어갈 거 아니야"*
//
// 왜 enum(플레이스타일)으로는 부족한가: 6종은 **덱의 모양**만 말한다. "합체 위주"·
// "여러 속성의 히어로"·"마법과 함정으로 잇는다" 같은 것은 6칸에 들어가지 않는다.
// enum은 커브·타입 추첨을 기울이는 **기계용 요약**으로 남고(#182), 정체성은 이 자연어다.
//
// ⚠️ `description`과 다르다. `description`은 **연계 한 줄**("[서리] 카드를 낼 때 …")이고
//    자동 생성된다. 컨셉은 사람이 읽는 카드군 소개문이다. 없는 옛 카드군은 설명으로 떨어진다.
// ============================================================

/** 프롬프트에 통째로 실리는 값이라 상한을 둔다 — 길면 다른 지시문을 밀어낸다 */
export const ARCHETYPE_CONCEPT_MAX = 400;

/** LLM이 쓴 컨셉을 프롬프트에 실을 수 있게 다듬는다 (개행 접기 · 상한 · 너무 짧으면 버림) */
export function sanitizeArchetypeConcept(text) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (s.length < 10) return '';   // 낱말 하나짜리는 컨셉이 아니다 (이름을 다시 적은 것뿐)
  return s.slice(0, ARCHETYPE_CONCEPT_MAX);
}

/**
 * 이 카드군이 **무엇인가**를 자연어로. 읽는 자리는 여기 하나다 (규칙 116·206과 같은 사정).
 * 컨셉이 없는 옛 카드군은 연계 설명으로 떨어진다 — 빈손으로 두면 지시문이 공허해진다.
 */
export function readArchetypeConcept(theme) {
  if (!theme) return '';
  return sanitizeArchetypeConcept(theme.concept)
    || sanitizeArchetypeConcept(theme.description)
    || sanitizeArchetypeConcept(theme.synergy && theme.synergy.desc)
    || '';
}

/** 카드군의 이름 키워드 전부. 목록이 없으면 대표 하나로 읽는다 (기존 카드군 호환). */
export function readThemeKeywords(theme) {
  if (!theme) return [];
  const list = Array.isArray(theme.keywords) ? theme.keywords : [];
  const out = (list.length > 0 ? list : [theme.keyword])
    .map(k => String(k || '').trim())
    .filter(k => k.length >= 2);
  return [...new Set(out)];
}

// ============================================================
// 🔤 **파생형 키워드** (DECISIONS #199)
//
// 유저 제안: *"붉은 색채 검은 색채 이런 건 일종의 파생형 취급하면 안 되나?
//   같은 키워드도 세부 정보를 갖는 거지"*
//
// 실제 TCG의 구조다 — 「HERO」 밑에 「E・HERO」·「D-HERO」·「V・HERO」가 있고 전부 HERO다.
// 이 구조가 세 가지를 한 번에 푼다:
//   ① **개수 상한과 싸울 일이 없다** — 기반 키워드는 하나면 된다 (상한 3종 < 속성 6종)
//   ② **다양성 연계가 산다** — 키워드 1종짜리 카드군도 파생형으로 종류를 센다 (#196의 그 문제)
//   ③ **이름 매칭이 공짜다** — 파생형은 기반 키워드를 품으므로 `includes('색채')`가 다 잡는다
//
// ⚠️ 파생형은 **저장하지 않고 유도한다.** 목록으로 들고 있으면 속성이 바뀔 때 갈라진다
//    (규칙 26). `elements` + 수식어 표에서 읽는 시점에 만든다.
// ⚠️ 단일 속성 카드군에는 만들지 않는다 — 파생형이 1종이면 다양성이 아니다.
// ============================================================

/** 한 카드군이 가질 수 있는 하위 키워드 수. 전장이 4칸이라 그 이상은 셀 일이 없다. */
export const SUB_KEYWORD_CAP = 6;

/**
 * 이 카드군의 **하위 키워드**. 없으면 빈 배열.
 *
 * 🐛 처음엔 **속성에 묶고 다속성이면 확률로 강제**했다가 유저가 잡았다:
 *    *"모든 멀티 속성 카드군이 그런 세부 키워드를 갖기를 바란 게 아닌데? 그냥 색채만
 *    그러면 좋은 건데. 꼭 속성에 한정될 필요도 없고 하위 키워드도 가능하게 하려는 거였어 —
 *    예를 들면 **천체의 하위로 메테오나 유성** 이런 식도 가능하다는 거지"*
 *
 * 그래서 축을 셋 다 풀었다:
 *   · **속성과 무관**하다 — 무엇으로 가르는지는 그 카드군의 컨셉이 정한다
 *   · **기반을 품지 않아도 된다** — 메테오는 천체를 안 품는다
 *   · **강제하지 않는다** — 컨셉이 부를 때만 LLM이 짓는다 (확률 굴림 없음)
 */
export function readSubKeywords(theme) {
  if (!theme) return [];
  const base = String(theme.keyword || readThemeKeywords(theme)[0] || '').trim();
  return sanitizeSubKeywords(theme.subKeywords, base);
}

/**
 * LLM이 지은 하위 키워드를 쓸 수 있게 다듬는다.
 *
 * ⚠️ **서로 부분 문자열이면 안 된다** — 이름 안에서 부분 일치로 세므로 한쪽이 다른 쪽에
 *    포함되면 종류 세기가 틀린다 ("메테오"와 "메테오샤워"가 그런 짝이다).
 * ⚠️ 기반 키워드와 **같으면** 하위가 아니다.
 * ⚠️ **한 글자는 버린다** — 이름 아무 데서나 걸려 오탐한다 (규칙 133의 `불`·`물`과 같은 사정).
 */
export function sanitizeSubKeywords(raw, base = '') {
  const list = Array.isArray(raw) ? raw : [];
  const ok = [];
  for (const v of list) {
    const k = String((v && v.keyword) || v || '').trim().replace(/\s+/g, ' ');
    if (k.length < 2 || k.length > 12) continue;
    if (base && k === base) continue;
    if (ok.some(o => o.includes(k) || k.includes(o))) continue;
    ok.push(k);
    if (ok.length >= SUB_KEYWORD_CAP) break;
  }
  return ok;
}


/**
 * 목록을 정규화한다. **대표 키워드가 늘 첫째**다 — 병합·작명이 대표를 읽으므로
 * 목록의 순서가 대표와 어긋나면 화면과 규칙이 갈린다.
 */
export function sanitizeThemeKeywords(theme) {
  const rep = String((theme && theme.keyword) || '').trim();
  const rest = readThemeKeywords(theme).filter(k => k !== rep);
  const keywords = [...(rep.length >= 2 ? [rep] : []), ...rest].slice(0, THEME_KEYWORD_CAP);
  return { keyword: keywords[0] || rep || '', keywords };
}

// ============================================================
// 🎯 카드군 **컨셉 키워드** (DECISIONS #153)
// ------------------------------------------------------------
// 유저: *"카드군의 컨셉이 관통덱인 건 좋아"* / *"컨셉은 관통 말고도 많은 거 알지?"*
//
// #151에서 확인한 경계: 효과 키워드로 카드를 **묶는** 것(소속)은 아니다 — 그건 굿스터프다.
// 대신 카드군이 그 키워드를 **다룬다**고 선언하고, 연계가 "그걸 실제로 깔았는가"를 읽는다.
// 그래서 관통 덱·흡혈 덱·드로우 덱·처형 덱… 13종 전부가 카드군 컨셉이 될 수 있다.
//
// ⚠️ 이 축은 새 엔진 훅이 필요 없다 — `readCardKeywords`로 전장을 읽을 뿐이다.
//    **부여**(`empower`)는 다르다: 엔진이 읽는 둘(`GRANTABLE_KEYWORDS`)만 가능하다.
// ============================================================

/** 한 카드군이 다룰 수 있는 컨셉 키워드 수. 둘을 넘으면 "무슨 덱인지" 말할 수 없게 된다. */
export const THEME_CONCEPT_CAP = 2;

/** 카드군이 다루는 효과 키워드. 없으면 빈 배열 — 컨셉을 안 밝힌 카드군이다. */
export function readThemeConceptKeywords(theme) {
  if (!theme) return [];
  const list = Array.isArray(theme.comboKeywords) ? theme.comboKeywords : [];
  return [...new Set(list.map(k => String(k || '').trim()).filter(isCardKeyword))];
}

export function sanitizeThemeConceptKeywords(theme) {
  return { comboKeywords: readThemeConceptKeywords(theme).slice(0, THEME_CONCEPT_CAP) };
}

/** 내 전장에서 이 카드군의 컨셉 키워드를 **실제로 가진** 카드 수 */
function conceptKeywordCount(ctx) {
  const concept = readThemeConceptKeywords(ctx && ctx.theme);
  if (concept.length === 0) return 0;
  return selfView(ctx).minions
    .filter(m => readCardKeywords(m).some(k => concept.includes(k))).length;
}

/** 이 이름이 카드군의 키워드 중 **하나라도** 담고 있는가 */
export function nameHasThemeKeyword(name, theme) {
  const n = String(name || '');
  if (!n) return false;
  return readThemeKeywords(theme).some(k => n.includes(k));
}

/**
 * 내 전장에 이 카드군의 키워드가 **몇 종** 모였는가 (개수가 아니라 종류 수).
 * 🔗 여러 키워드를 **모으는 것** 자체가 값이 되는 지점이다 — 같은 카드 도배와 구별된다.
 */
function keywordKindsOnBoard(ctx) {
  const theme = ctx && ctx.theme;
  const names = selfView(ctx).minions.map(m => String((m && m.name) || ''));
  // 🔤 **하위 키워드가 있으면 그것을 센다** (DECISIONS #199·#202). 기반 키워드 하나짜리
  //    카드군도 "메테오 / 유성 / 혜성"으로 종류가 갈리므로 다양성 연계가 산다.
  //    ⚠️ 기반 키워드만 있는 이름("천체의 무희")은 **세지 않는다** — 갈래가 없는 카드다.
  const subs = readSubKeywords(theme);
  if (subs.length > 0) {
    return subs.filter(k => names.some(n => n.includes(k))).length;
  }
  const kws = readThemeKeywords(theme);
  if (kws.length === 0) return 0;
  return kws.filter(k => names.some(n => n.includes(k))).length;
}

/**
 * 🎨 내 전장에 **서로 다른 속성**이 몇 종인가 (DECISIONS #198).
 *
 * 유저 지적: *"색채 그거, 서로 다른 색채를 서로 다른 **속성**의 색채로 바꾸면 되는 거 아님?
 *   그게 의도인 것 같은데"*
 * 맞다. [색채의 균열]의 컨셉은 *"다양한 속성의 개체를 전장에 모아 서로 다른 원소의 공명을
 * 일으킨다"*였다. 다속성 카드군에는 **키워드 다양성이 아니라 속성 다양성**이 자연스럽다.
 *
 * ⚠️ 카드군을 가리지 않는다 — 전장 **전체**의 속성 종류를 센다. 소속을 따지면 다속성
 *    카드군조차 자기 카드만으로 여러 속성을 깔아야 해서 조건이 두 겹이 된다.
 */
function elementKindsOnBoard(ctx) {
  const kinds = new Set();
  for (const m of selfView(ctx).minions) {
    const e = m && m.element;
    if (e) kinds.add(String(e));
  }
  return kinds.size;
}

function viewOf(ctx, who) {
  const g = (ctx && ctx.game) || {};
  // 뷰의 player* 필드 = 발동한 진영 자신, currentBoss/boss* = 그 상대 (이름은 유산, 의미는 self/foe)
  if (who === 'foe') {
    const b = g.currentBoss || {};
    return {
      hp: b.currentHp || 0, maxHp: b.maxHp || 0, shield: b.shield || 0,
      hand: g.bossHand || [], minions: g.bossMinions || [], handCap: HAND_CAP.boss,
      // 🃏 덱도 뷰가 뒤집어 준다 (거울이 playerDeck/bossDeck을 맞바꿔 준다 — deckLow가 읽는다)
      deck: g.bossDeck || []
    };
  }
  return {
    hp: g.playerHp || 0, maxHp: g.playerMaxHp || 0, shield: g.playerMaxShield || 0,
    hand: g.playerHand || [], minions: g.playerMinions || [], handCap: HAND_CAP.player,
    deck: g.playerDeck || []
  };
}

/** 연계를 발동한 진영 자신의 상태 */
export function selfView(ctx) { return viewOf(ctx, 'self'); }
/** 그 상대 진영의 상태 */
export function foeView(ctx) { return viewOf(ctx, 'foe'); }

/** 같은 카드군 아군 수. 없으면 0 — turnOf와 같은 이유(NaN 차단)다. */
function alliesOf(ctx) {
  const n = ctx && ctx.allies;
  return Number.isFinite(n) ? n : 0;
}

/** 턴 수. 없으면 0 — NaN이 위력 계산으로 새어 나가면 안 된다. */
function turnOf(ctx) {
  const t = ctx && ctx.game && ctx.game.turnCount;
  return Number.isFinite(t) ? t : 0;
}

export const COMBO_TRIGGERS = {
  always: {
    label: '항상',
    desc: '카드를 낼 때마다 발동',
    test: () => true
  },
  archetypePair: {
    label: '같은 카드군 2장 이상',
    desc: '필드에 같은 카드군 아군이 있을 때만',
    test: (ctx) => alliesOf(ctx) >= 1
  },
  lowHp: {
    label: '체력 절반 이하',
    desc: '내 체력이 50% 이하로 떨어졌을 때만',
    test: (ctx) => { const s = selfView(ctx); return s.maxHp > 0 && s.hp <= s.maxHp * 0.5; }
  },
  bossShielded: {
    // ⚠️ 키 이름은 세이브 호환 때문에 남긴다. 뜻은 "상대"다 — 보스가 써도 성립한다.
    label: '상대 방어막 보유 시',
    desc: '상대가 방어막을 두르고 있을 때만',
    test: (ctx) => foeView(ctx).shield > 0
  },
  handRich: {
    // 손패 상한이 진영마다 다르다(플레이어 7 / 보스 5). 고정 5장으로 재면
    // 보스는 영원히 만족할 수 없다 — **비율**로 재야 같은 조건이 된다.
    label: '손패가 두둑할 때',
    desc: '손패가 상한의 70% 이상일 때만',
    test: (ctx) => { const s = selfView(ctx); return s.hand.length >= Math.ceil(s.handCap * 0.7); }
  },
  lateGame: {
    label: '5턴 이후',
    desc: '장기전에서 진가를 발휘',
    test: (ctx) => turnOf(ctx) >= 5
  },
  earlyGame: {
    label: '3턴 이내',
    desc: '초반 속공 특화',
    test: (ctx) => { const t = turnOf(ctx); return t > 0 && t <= 3; }
  },

  // ── 🧭 판을 읽는 조건 (DECISIONS #149) ────────────────────────
  // 유저 요청: *"카드군 기믹이 조금 더 다채롭고 유기적이었으면"*
  //
  // 기존 7종은 **내 형편**(체력·손패·턴)만 봤다. 그래서 조건이 "언제 세지나"였고
  // 판을 어떻게 만들지와는 무관했다. 아래 넷은 **전장을 읽는다** — 특히
  // `statusOnBoard`는 inflict·spread가 깔아 둔 것을 조건으로 삼아, 연계가
  // 서로를 먹이는 첫 고리가 된다.
  foeBoardFull: {
    label: '상대 전장이 꽉 찼을 때',
    desc: '상대가 자리를 다 채웠을 때만 — 전개를 마친 상대를 노린다',
    test: (ctx) => countUnits(foeView(ctx).minions) >= SLOT_CAP
  },
  deckLow: {
    label: '내 덱이 얕을 때',
    desc: `내 덱이 ${DECK_LOW}장 이하로 줄었을 때만 — 장기전 막바지에 값을 한다`,
    test: (ctx) => selfView(ctx).deck.length <= DECK_LOW
  },
  statusOnBoard: {
    label: '상대가 이미 앓고 있을 때',
    desc: '상대 전장에 상태이상이 하나라도 걸려 있을 때만 — 부여 연계와 짝이 된다',
    test: (ctx) => countBoardStatuses(foeView(ctx).minions) > 0
  },
  boardEmpty: {
    label: '내 전장이 비었을 때',
    desc: '내 전장에 소환수가 없을 때만 — 밀린 판을 되돌리는 조건',
    test: (ctx) => selfView(ctx).minions.length === 0
  },
  // 🏷️ 여러 키워드를 **모으는 것**이 조건이 된다 (DECISIONS #152).
  //    같은 카드 도배로는 만족할 수 없다 — 서로 다른 키워드를 골라 섞어야 한다.
  //    키워드가 하나뿐인 카드군에서는 만족할 수 없으므로, 다중 키워드 카드군 전용 조건이다.
  keywordVariety: {
    label: '키워드를 2종 이상 모았을 때',
    desc: '내 전장에 이 카드군의 서로 다른 이름 키워드가 2종 이상 있을 때만 (다중 키워드 카드군용)',
    test: (ctx) => keywordKindsOnBoard(ctx) >= 2
  },
  // 🎨 속성 다양성 — **다속성 카드군의 축**이다 (DECISIONS #198).
  //    키워드 다양성과 짝을 이루지만 세는 것이 다르다: 이름이 아니라 속성이고,
  //    카드군을 가리지 않는다. "여러 색을 섞어야 강해진다"가 컨셉인 카드군을 위한 것.
  elementVariety: {
    label: '속성을 2종 이상 모았을 때',
    desc: '내 전장에 서로 다른 속성의 소환수가 2종 이상 있을 때만 (다속성 카드군용)',
    test: (ctx) => elementKindsOnBoard(ctx) >= 2
  },
  // 🎯 컨셉 키워드를 **실제로 깔았는가** (DECISIONS #153).
  //    "관통 덱 컨셉"이라고 선언만 하고 관통 카드를 안 넣으면 연계가 안 터진다 —
  //    선언과 덱이 맞아야 값을 하는 유일한 조건이다.
  keywordSynergy: {
    label: '컨셉 키워드를 깔았을 때',
    desc: '내 전장에 이 카드군이 다루는 키워드(comboKeywords)를 가진 카드가 있을 때만',
    test: (ctx) => conceptKeywordCount(ctx) >= 1
  },
  // ⚡ 충전이 쌓였을 때만 (DECISIONS #154). `stockpile`이 쌓은 것을 조건으로 읽는다 —
  //    액션끼리 자원을 주고받는 고리다.
  // ⚡ 🐛 **문턱이 1이면 은행이 안 찬다** (DECISIONS #240). 카드군이 연계를 하나만 가질 때는
  //    `stockpile`과 `charged`가 서로 다른 카드군에 있었으니 1로도 뜻이 있었다. 그런데 한
  //    카드군이 생산과 소비를 함께 갖게 되자(#240) "1 쌓고 바로 터뜨리기"가 매 턴 반복돼
  //    **언제 터뜨릴지 고르는** 재미(#154)가 통째로 사라졌다 — 실측: 매 턴 1충전 3 피해.
  //    문턱은 `OVERLOAD_THRESHOLD`(과부하가 터지는 값)에서 **유도**한다 (규칙 70).
  charged: {
    label: `충전이 ${CHARGED_THRESHOLD} 이상 쌓였을 때`,
    desc: `이 카드군의 충전이 ${CHARGED_THRESHOLD} 이상일 때만 (stockpile이 쌓는다)`,
    test: (ctx) => chargeOf(ctx) >= CHARGED_THRESHOLD
  }
};

/**
 * ⚡ 이 카드군에 쌓인 충전. 조건·비례가 함께 읽는다 (DECISIONS #154).
 *
 * 충전은 진영 버프(`side.buffs.charges`)에 살고 게임 뷰에는 없다. 그래서 **헬퍼**를 경유한다 —
 * `runArchetypeCombo`의 ctx에 helpers가 들어 있다.
 * ⚠️ 못 읽으면 0이다. NaN이 위력으로 새면 카드가 "NaN 피해"를 찍는다 (규칙 200).
 */
function chargeOf(ctx) {
  const c = ctx && ctx.helpers && ctx.helpers.charge;
  const id = ctx && ctx.theme && ctx.theme.id;
  if (!c || typeof c.get !== 'function' || !id) return 0;
  const n = c.get(id);
  return Number.isFinite(n) ? n : 0;
}

/** 이 전장에 걸려 있는 상태이상의 총 개수. 비례·조건이 함께 읽는다. */
function countBoardStatuses(minions) {
  return (minions || []).reduce((n, m) => {
    const st = m && m.statuses;
    if (!st) return n;
    return n + Object.values(st).filter(s => s && (s.turns > 0 || s.stacks > 0)).length;
  }, 0);
}

// ============================================================
// 💫 상태이상 축 — 연계의 네 번째 축 (DECISIONS #136)
// ------------------------------------------------------------
// 예전에는 상태이상을 거는 연계가 `freeze` **하나**였고, 그래서 카드군이 무엇을 하든
// 걸 수 있는 것은 빙결뿐이었다. "역병" 카드군도 "뇌전" 카드군도 빙결을 걸었다.
//
// 이제 카드군이 **무슨 상태이상을 다루는가**를 고른다. 액션(inflict·spread·harvest)이
// 그 값을 읽으므로, 같은 액션이라도 카드군마다 완전히 다르게 느껴진다.
//
// 🎭 목록은 `STATUS_EFFECTS`를 **읽는 시점에** 유도한다 — 플레이버 팩이 추가한 상태이상도
//    그대로 선택지가 된다 (규칙 26·109). 손으로 복제하지 마세요.
// ============================================================

import { STATUS_EFFECTS } from './status-effects.js';

/** 연계가 걸 수 없는 것: 행동 봉쇄. 매 턴 터지는 연계에 한 턴 박탈은 과하다 (규칙 57·#84와 같은 사정). */
function comboStatusAllowed(spec) {
  return !!spec && !spec.blocksTurn;
}

/** 지금 고를 수 있는 상태이상 목록 (팩 포함). **읽는 시점에** 만든다. */
export function comboStatusList() {
  return Object.keys(STATUS_EFFECTS).filter(t => comboStatusAllowed(STATUS_EFFECTS[t]));
}

export const DEFAULT_COMBO_STATUS = 'shock';

export function normalizeComboStatus(s) {
  const list = comboStatusList();
  if (list.includes(s)) return s;
  return list.includes(DEFAULT_COMBO_STATUS) ? DEFAULT_COMBO_STATUS : list[0];
}

/**
 * 💫 카드군이 다루는 상태이상 **목록** (DECISIONS #256).
 *
 * 유저 질문: *"상태 이상 칸이 왜 하나야? 여러 개여야 하는 거 아니야?"* — 맞다. [태양폭풍의 잔영]의
 * "뇌염"은 감전 + 화상인데 담을 칸이 하나뿐이었다. #136이 축을 열 때 하나로 만들었고, 그 뒤
 * 키워드(#152)·연계(#240)는 목록으로 넓혔는데 **상태이상만 남아 있었다.**
 *
 * 저장 모양은 `keyword`/`keywords`·`comboAction`/`combos`와 같다 (규칙 206):
 * `comboStatus`가 **대표(첫째)**, `comboStatuses`가 목록. 옛 카드군은 목록이 없으므로 대표로
 * 한 칸짜리를 만든다.
 * ⚠️ **읽기는 여기 한 곳이다.** `theme.comboStatus`를 직접 읽으면 둘째를 못 본다(규칙 116·206·321).
 * ⚠️ 못 쓰는 값(봉쇄·없는 이름)은 걸러낸다 — 하나도 안 남으면 대표를 정규화해 한 칸을 준다.
 * @returns {string[]} 최소 1칸, 최대 `MAX_THEME_STATUSES`칸
 */
// 📈 #256은 2였다. 유저: *"상태 이상도 많이 가질 수 있는데 대신 많을수록 위력이 줄면 되지 않아?"* (#258)
//    그래서 상한을 넓히고 `statusPackage`가 하나하나를 깎는다. 4에서 멈추는 이유: 값이 `2/n`배라
//    5종부터는 대부분의 상태이상이 1~2짜리가 되어 **걸렸다는 표시만 있고 하는 일이 없다.**
export const MAX_THEME_STATUSES = 4;
export function readThemeStatuses(theme = {}) {
  // 🔑 **대표가 늘 첫째**다 (규칙 206) — 목록이 대표를 빠뜨렸거나(연성소가 대표만 골랐다)
  //    순서가 어긋나도 대표를 앞에 세운다. 어긋난 채 두면 화면(대표)과 규칙(목록)이 갈린다.
  const 원본 = [theme.comboStatus, ...(Array.isArray(theme.comboStatuses) ? theme.comboStatuses : [])];
  const 허용 = comboStatusList();
  const out = [];
  for (const s of 원본) {
    if (허용.includes(s) && !out.includes(s)) out.push(s);
  }
  if (out.length === 0) out.push(normalizeComboStatus(theme.comboStatus));
  return out.slice(0, MAX_THEME_STATUSES);
}

/** 선택지 안의 것만, 중복 없이, 상한까지. **빈 배열은 빈 배열로** 둔다 — "없음"을 적은 것이다. */
export function filterComboStatuses(list) {
  const 허용 = comboStatusList();
  const out = [];
  for (const s of (Array.isArray(list) ? list : [])) {
    if (허용.includes(s) && !out.includes(s)) out.push(s);
  }
  return out.slice(0, MAX_THEME_STATUSES);
}

/**
 * ⚖️ **상태이상 여러 개를 한 번에 걸 때의 값** (DECISIONS #258) — 부여·방출이 같은 규칙을 쓴다.
 *
 * 총량(개수 × 턴 × 세기)을 1종×2턴과 같게 둔다. 그래야 많이 든 쪽이 그냥 세지 않다(규칙 212):
 *   1종 → 2턴 · 세기 ×1    2종 → 1턴 · ×1    3종 → 1턴 · ×0.67    4종 → 1턴 · ×0.5
 * @param n 걸 상태이상 수
 * @returns {{ turns: number, valueMult: number }}
 */
export const COMBO_STATUS_TOTAL_TURNS = 2;
export function statusPackage(n) {
  const k = Math.max(1, n | 0);
  const turns = Math.max(1, Math.round(COMBO_STATUS_TOTAL_TURNS / k));
  return { turns, valueMult: Math.min(1, COMBO_STATUS_TOTAL_TURNS / (k * turns)) };
}

/**
 * 💥 방출에 상태이상을 얹으면 피해가 준다 — 얹은 것이 그만큼의 값을 하기 때문이다 (DECISIONS #258).
 * 없으면 ×1(유저: *"없으면 데미지만 주는 방식"*). 1종 0.8 · 2종 0.67 · 3종 0.57 · 4종 0.5.
 */
export function statusDamageMult(n) {
  return 1 / (1 + 0.25 * Math.max(0, n | 0));
}

/**
 * 💫 **이 연계가 거는 상태이상** (DECISIONS #258). 읽기는 여기 한 곳이다.
 *   ① 연계에 `statuses`를 적었으면 그것(빈 배열 = 없음)
 *   ② 안 적었고 상태이상을 쓰는 액션(부여·전염·회수)이면 카드군 목록(`readThemeStatuses`)
 *   ③ 나머지는 없음 — 방출이 카드군 목록을 **몰래** 읽으면 방출 카드군 전부가 바뀐다(유저가 거절한 A안).
 * @param usesStatus 그 액션이 상태이상을 쓰는가 (`ARCHETYPE_COMBO_ACTIONS[a].usesStatus` — 순환 import를 피해 호출부가 넘긴다)
 */
export function comboStatusesOf(theme = {}, combo = null, usesStatus = false) {
  if (combo && Array.isArray(combo.statuses)) return filterComboStatuses(combo.statuses);
  return usesStatus ? readThemeStatuses(theme) : [];
}

/** 저장할 모양으로 정규화한다 — 대표 = 목록의 첫째 (`sanitizeThemeKeywords`와 같은 짝). */
export function sanitizeThemeStatuses(theme = {}) {
  const comboStatuses = readThemeStatuses(theme);
  return { comboStatus: comboStatuses[0], comboStatuses };
}

/**
 * 이 상태이상이 하는 일 한 줄. **표의 플래그에서** 유도하므로 팩이 넣은 것도 설명이 나온다.
 * 🐛 여기 문장을 손으로 적으면 #119(빙결이 약화가 된 뒤에도 팝업은 "행동 봉쇄"였다)가 재발한다.
 */
export function describeStatusAxis(type) {
  const s = STATUS_EFFECTS[type];
  if (!s) return '';
  const axes = [];
  if (s.dot) axes.push(s.ignoresShield ? '지속 피해(방어막 무시)' : '지속 피해');
  if (s.weakensAttack) axes.push('공격력 약화');
  if (s.weakensDefense) axes.push('방어력 약화');
  if (s.chains) axes.push('진영 연쇄');
  else if (s.bonusOnHit) axes.push('피격 시 추가 피해');
  if (s.damageTakenMultiplier) axes.push(`받는 피해 ×${s.damageTakenMultiplier}`);
  if (s.forcedTarget) axes.push('공격 대상 강제');
  if (s.entityOnly) axes.push('소환수 전용');
  return axes.join(' · ') || '특수';
}

/**
 * 카드군 이름·설명에서 다루는 상태이상을 **추론한다.**
 *
 * 왜 필요한가: 이 축은 나중에 생겼다. 기존 카드군을 전부 기본값으로 밀면 "산란의 모체"가
 * 감전을 다루게 된다 — 유저가 요청한 "카드군 컨셉에 맞게"의 정반대다.
 * (`inferComboActionFromText`·`inferPlaystyle`과 같은 자리다)
 *
 * ⚠️ 한 글자 낱말은 넣지 마세요 (규칙 133) — "독"은 "독수리"·"고독"을 잡고,
 *    "알"은 거의 모든 문장을 잡습니다. 두 글자 이상만.
 */
const STATUS_KEYWORD_HINTS = [
  ['poison', ['맹독', '역병', '독액', '독초', '부패', '오염', '창궐']],
  ['burn', ['화염', '홍련', '작열', '화상', '불꽃', '염화', '용암', '재앙의 불']],
  ['shock', ['뇌전', '번개', '감전', '전격', '벼락', '천둥']],
  ['freeze', ['빙결', '서리', '얼음', '한기', '동결', '설원']],
  ['corrosion', ['부식', '산성', '침식', '녹슨', '삭아']],
  ['charm', ['매혹', '유혹', '매료', '요염', '색욕']],
  // 🐛 여기 '충'을 넣었더니 "보옥수" 카드군이 설명의 **"충전"** 때문에 기생이 됐다 (실측).
  //    규칙 133이 말하는 그 함정이다 — 두 글자 이상만.
  ['parasite', ['기생', '산란', '포자', '군체', '숙주', '벌레', '촉수', '유충']],
  ['symbiosis', ['공생', '수태', '씨앗', '세계수', '개화', '결실', '풍요']],
  ['vulnerable', ['저주', '취약', '파열', '균열', '나락', '심연']]
];

export function inferComboStatusFromText(text = '') {
  const t = String(text || '');
  const list = comboStatusList();
  for (const [type, hints] of STATUS_KEYWORD_HINTS) {
    if (!list.includes(type)) continue;      // 팩이 표를 갈아치웠을 수도 있다
    if (hints.some(h => t.includes(h))) return type;
  }
  return normalizeComboStatus(null);
}

/** JSON 스키마에 넣을 enum 문자열 */
export function comboStatusEnum() {
  return comboStatusList().join('|');
}

/** LLM 프롬프트에 실을 상태이상 선택지 */
export function comboStatusGuide() {
  return comboStatusList().map(t => {
    const s = STATUS_EFFECTS[t];
    const where = s.beneficial ? ' ⚠️ 이로운 효과라 **아군에게** 걸린다' : '';
    return `  * "${t}" ${s.icon} ${s.name} — ${describeStatusAxis(t)}${where}`;
  }).join('\n');
}

export const COMBO_SCALINGS = {
  flat: {
    label: '고정',
    desc: '항상 같은 위력',
    value: (base) => base
  },
  perAlly: {
    label: '같은 카드군 수 비례',
    desc: '같은 카드군을 많이 깔수록 강해진다',
    // 🐛 `allies`를 그대로 곱하다가, 호출부가 안 넘기면 **NaN이 위력으로 샜다**.
    //    `applyScaling`의 `Math.max(1, Math.round(NaN))`도 NaN이라 막지 못한다 (규칙 53).
    value: (base, ctx) => base + alliesOf(ctx) * Math.max(2, Math.round(base * 0.4))
  },
  perTurn: {
    label: '턴 수 비례',
    desc: '길어질수록 강해진다',
    value: (base, ctx) => base + Math.min(12, turnOf(ctx) * 2)
  },
  perHand: {
    label: '손패 수 비례',
    desc: '손패를 아낄수록 강해진다',
    value: (base, ctx) => base + selfView(ctx).hand.length
  },
  // ── 🧭 상대 판을 읽는 비례 (DECISIONS #149) ───────────────────
  // 기존 넷은 전부 **내 형편**에 비례했다 — 이기고 있을 때 더 세지는 방향이라
  // 눈덩이만 만들고 역전을 못 만들었다. 아래 둘은 상대 판을 읽는다.
  perFoeMinion: {
    label: '상대 전개 수 비례',
    desc: '상대가 많이 깔았을수록 강해진다 — 밀릴 때 따라붙는다',
    value: (base, ctx) => base + foeView(ctx).minions.length * Math.max(2, Math.round(base * 0.3))
  },
  // 🔗 유기성의 고리 — inflict·spread가 깔아 둔 상태이상을 **다음 연계가 먹는다**.
  //    한 덱 안에서 "먼저 뿌리고 나중에 거둔다"는 순서가 생긴다.
  perStatus: {
    label: '깔린 상태이상 수 비례',
    desc: '상대 전장에 걸린 상태이상이 많을수록 강해진다 — 부여·전이 연계와 이어진다',
    value: (base, ctx) => base + countBoardStatuses(foeView(ctx).minions) * Math.max(2, Math.round(base * 0.35))
  },
  // 🏷️ **종류** 수에 비례한다 — 개수가 아니다 (DECISIONS #152).
  //    같은 키워드 3장은 1종이다. "고르게 섞는" 덱이 강해지는 유일한 비례다.
  perKeywordKind: {
    label: '모은 키워드 종류 수 비례',
    desc: '내 전장에 모인 이 카드군 키워드의 종류가 많을수록 강해진다 (같은 키워드 여러 장은 1종)',
    value: (base, ctx) => base + keywordKindsOnBoard(ctx) * Math.max(3, Math.round(base * 0.5))
  },
  // 🎨 속성 종류 수 비례 (DECISIONS #198). `perKeywordKind`와 계수가 같다 — 같은 모양의
  //    축이고, 다른 것은 **무엇을 세느냐**뿐이다. 계수를 따로 두면 한쪽이 상위호환이 된다.
  perElementKind: {
    label: '모은 속성 종류 수 비례',
    desc: '내 전장에 모인 속성의 종류가 많을수록 강해진다 (같은 속성 여러 장은 1종)',
    value: (base, ctx) => base + elementKindsOnBoard(ctx) * Math.max(3, Math.round(base * 0.5))
  },
  // 🎯 컨셉 키워드를 가진 카드 **수**에 비례 (DECISIONS #153).
  //    선언한 컨셉대로 덱을 짜면 보상받는다 — 관통 덱이 관통을 많이 넣을 이유가 생긴다.
  perThemeKeyword: {
    label: '컨셉 키워드 보유 카드 수 비례',
    desc: '내 전장에 이 카드군의 컨셉 키워드를 가진 카드가 많을수록 강해진다',
    value: (base, ctx) => base + conceptKeywordCount(ctx) * Math.max(2, Math.round(base * 0.35))
  },
  // ⚡ 쌓아 둔 충전에 비례 (DECISIONS #154). `stockpile`이 쌓고 이 비례가 값으로 바꾼다 —
  //    방출(`discharge`) 없이도 충전이 값을 하는 두 번째 출구다.
  perCharge: {
    label: '쌓인 충전 비례',
    desc: '이 카드군의 충전이 많을수록 강해진다 (stockpile이 쌓는다 — 소모하지는 않는다)',
    value: (base, ctx) => base + chargeOf(ctx) * Math.max(3, Math.round(base * 0.5))
  }
};

// ============================================================
// 🧭 프롬프트 enum은 **표에서 파생**한다 (규칙 168)
// ------------------------------------------------------------
// 🐛 `comboAction`·`comboStatus`는 파생됐는데 조건·비례·범위는 프롬프트에 손으로
//    적혀 있었다(`"always|archetypePair|…"`). 그래서 표에 조건을 추가해도 LLM은
//    영영 고를 수 없는 **죽은 선택지**가 됐다 — 규칙 92·168과 같은 사정이다.
// ============================================================
export function comboTriggerEnum() { return Object.keys(COMBO_TRIGGERS).join('|'); }
export function comboScalingEnum() { return Object.keys(COMBO_SCALINGS).join('|'); }
export function comboScopeEnum() { return Object.keys(COMBO_SCOPES).join('|'); }

/** 범위가 `comboScopeValue`를 읽는다면 그 값의 선택지. 안 읽으면 빈 문자열. */
export function comboScopeValueEnum(scope) {
  if (scope === 'cardType') return CARD_TYPE_SCOPE_VALUES.join('|');

  return '';
}

export function comboScopeGuide() {
  return Object.entries(COMBO_SCOPES).map(([k, v]) => {
    const mult = Math.round((SCOPE_POWER_MULT[k] || 1) * 100);
    const values = comboScopeValueEnum(k);
    return `  * "${k}" ${v.label} (위력 ${mult}%) — ${v.desc}`
      + (values ? `\n      → "comboScopeValue": ${values}` : '');
  }).join('\n');
}

/** 조건·비례 선택지 안내문. 프롬프트에 그대로 끼운다 (액션·상태이상 안내와 같은 모양). */
export function comboTriggerGuide() {
  return Object.entries(COMBO_TRIGGERS)
    .map(([k, v]) => `  * "${k}" — ${v.label}: ${v.desc}`).join('\n');
}
export function comboScalingGuide() {
  return Object.entries(COMBO_SCALINGS)
    .map(([k, v]) => `  * "${k}" — ${v.label}: ${v.desc}`).join('\n');
}

export function normalizeTrigger(t) {
  return COMBO_TRIGGERS[t] ? t : 'always';
}

export function normalizeScaling(s) {
  return COMBO_SCALINGS[s] ? s : 'flat';
}

/** 이름 키워드가 2종 이상일 때만 뜻이 있는 축 — 단일 키워드 카드군에서는 영원히 거짓이다 */
export const KEYWORD_VARIETY_AXES = { trigger: 'keywordVariety', scaling: 'perKeywordKind' };

/**
 * 🔑 **못 쓰는 다양성 축을 내린다** (DECISIONS #196).
 *
 * 🐛 실기에서 [색채의 균열]이 키워드 1종인데 `keywordVariety`(2종 이상 모았을 때) +
 *    `perKeywordKind`(종류 수 비례)를 받았다. `keywordKindsOnBoard`가 최대 1이라
 *    **연계가 영원히 안 터지는 카드군**이 조용히 만들어졌다 — 화면에는 멀쩡히 적혀 있다.
 *
 * ⚠️ 값을 추측해 채우지 말고 **축을 내린다** (규칙 203과 같은 처방). 컨셉이 조금
 *    어긋나는 것이 죽은 카드군보다 낫고, 죽은 쪽은 알아채기가 훨씬 어렵다.
 * ⚠️ 키워드를 늘려서 맞추지 않는다 — 이름 키워드는 작명·병합·소속 판정이 함께 읽는
 *    값이라(규칙 206·208) 여기서 늘리면 다른 것이 딸려 움직인다.
 *
 * @returns {{comboTrigger, comboScaling, demoted?: string}}
 */
export function demoteKeywordVarietyAxes(theme = {}) {
  const trigger = normalizeTrigger(theme.comboTrigger);
  const scaling = normalizeScaling(theme.comboScaling);
  // 🔤 하위 키워드가 있으면 기반이 하나여도 종류가 갈린다 — 손댈 필요가 없다 (#199·#202)
  if (readSubKeywords(theme).length >= 2) return { comboTrigger: trigger, comboScaling: scaling };
  if (readThemeKeywords(theme).length >= 2) return { comboTrigger: trigger, comboScaling: scaling };

  // 🎨 **속성이 여럿이면 내리지 말고 옮긴다** (DECISIONS #198).
  //    유저 지적: *"서로 다른 색채를 서로 다른 속성의 색채로 바꾸면 되는 거 아님?"* — 맞다.
  //    [색채의 균열]의 컨셉은 "다양한 속성의 개체를 모아 원소의 공명을 일으킨다"였다.
  //    모델이 고른 것은 **다양성**이라는 축이었고, 세는 대상만 틀렸다.
  //    축을 죽이는 것보다 **옳은 축으로 옮기는** 것이 컨셉을 지킨다.
  const 속성수 = (Array.isArray(theme.elements) ? theme.elements : [theme.element]).filter(Boolean).length;
  const 옮길수있나 = 속성수 >= 2;

  const 바뀐것 = [];
  let t = trigger, s = scaling;
  if (t === KEYWORD_VARIETY_AXES.trigger) {
    t = 옮길수있나 ? 'elementVariety' : 'always';
    바뀐것.push(`발동조건 keywordVariety → ${t}`);
  }
  if (s === KEYWORD_VARIETY_AXES.scaling) {
    s = 옮길수있나 ? 'perElementKind' : 'flat';
    바뀐것.push(`증가방식 perKeywordKind → ${s}`);
  }
  if (!바뀐것.length) return { comboTrigger: t, comboScaling: s };
  return { comboTrigger: t, comboScaling: s,
           demoted: 옮길수있나
             ? `이름 키워드는 1종이지만 속성이 ${속성수}종이라 **속성 다양성**으로 옮겼습니다 (${바뀐것.join(', ')})`
             : `이름 키워드가 1종이라 다양성 축을 내렸습니다 (${바뀐것.join(', ')})` };
}

/**
 * 🎭 **이 카드군이 가진 연계들.** 하나일 수도 여럿일 수도 있다. (DECISIONS #240)
 *
 * 유저 지적: *"아니 하나 말고 여러 개 갖는 걸 허용하면 되잖아."* — 맞다. #238에서 `discharge`
 * 카드군이 죽은 이유는 **한 카드군이 연계를 하나만 가질 수 있어서** 생산과 소비를 함께 담지
 * 못했기 때문이다. 축을 내리는 것보다 그릇을 넓히는 쪽이 옳다.
 *
 * 저장 모양은 `keyword`/`keywords`·`element`/`elements`와 **같은 패턴**이다 (규칙 206):
 * 평평한 `comboAction`/`comboTrigger`/`comboScaling`이 **대표(첫째)**이고, `combos`가 목록이다.
 * 옛 카드군은 `combos`가 없으므로 평평한 필드에서 한 칸짜리 목록을 만든다.
 *
 * ⚠️ **읽기는 여기 한 곳이다.** `theme.comboAction`을 직접 읽으면 다중 연계 카드군에서
 *    첫째만 보게 된다 (규칙 116·206이 종족·키워드에서 이미 겪은 그것).
 * ⚠️ 대표는 늘 첫째다 — 어긋나면 화면과 규칙이 갈린다.
 *
 * @returns {Array<{action, trigger, scaling}>} 최소 1칸. 못 쓰는 액션은 걸러진다.
 */
export function readThemeCombos(theme = {}) {
  const 만들기 = (a, t, s, st) => ({
    action: a,
    trigger: normalizeTrigger(t),
    scaling: normalizeScaling(s),
    // 💫 연계마다 따로 드는 상태이상 목록 (DECISIONS #258) — **적었을 때만** 싣는다.
    //    없으면 `comboStatusesOf`가 액션에 맞게 정한다(부여류는 카드군 목록, 나머지는 없음).
    ...(Array.isArray(st) ? { statuses: filterComboStatuses(st) } : {})
  });
  const list = Array.isArray(theme.combos) ? theme.combos : null;
  const out = [];
  if (list) {
    for (const c of list) {
      if (!c) continue;
      const a = typeof c === 'string' ? c : c.action;
      if (!a) continue;
      out.push(만들기(a, (c && c.trigger) || 'always', (c && c.scaling) || 'flat', c && c.statuses));
    }
  }
  if (out.length === 0) {
    out.push(만들기(theme.comboAction || (theme.synergy && theme.synergy.type),
      theme.comboTrigger, theme.comboScaling));
  }
  // 같은 액션을 두 번 담지 않는다 — 같은 일을 두 번 하는 것은 축이 아니라 배수다(규칙 169)
  const 본것 = new Set();
  return out.filter(c => c.action && !본것.has(c.action) && 본것.add(c.action))
            .slice(0, MAX_THEME_COMBOS);
}

/**
 * 한 카드군이 가질 수 있는 연계 수 상한.
 * ⚠️ 늘리기 전에 생각할 것: 조건이 맞는 것이 **전부** 터지므로, 늘리면 한 번의 발동이
 *    하는 일이 늘어난다. 위력은 `comboCountMult`가 깎지만 **복잡도는 안 깎인다.**
 */
export const MAX_THEME_COMBOS = 3;

/**
 * ⚖️ 연계가 여럿일 때 **각각의 위력 배수** (DECISIONS #240).
 *
 * 조건이 맞는 것이 전부 터지므로, 안 깎으면 연계를 많이 단 카드군이 그냥 강해진다.
 * ⚠️ 조건이 **진짜 제약**이라는 점은 인정한다 — 그래서 반으로 자르지는 않는다.
 *    둘이면 각 80%, 셋이면 각 65%다 (합계 1.6 / 1.95 — 늘수록 이득이 줄어든다).
 */
export function comboCountMult(n) {
  if (!(n > 1)) return 1;
  return n === 2 ? 0.8 : 0.65;
}

/**
 * ⚡ **충전 경제가 성립하는가** — 잔고를 만드는 액션이 있어야 쓰는 축이 산다. (DECISIONS #238)
 *
 * 🐛 유저 카드군 [태양폭풍의 잔영]이 `discharge`(충전을 **쓰기만** 한다) + `perCharge`였다.
 *    그런데 충전을 **만드는** 것은 `stockpile` 하나이고 카드군은 `comboAction`을 **하나만**
 *    가진다 — 잔고가 영원히 0이라 `discharge`가 매번 `null`로 빠졌다.
 *    실측: 조건을 채우고 5번 발동해도 전부 불발, 상대 체력 130 → 130.
 *    화면에는 "축적된 충전량에 비례해 강력한 뇌염 피해"라고 멀쩡히 적혀 있었다.
 *    #196(키워드 1종에 다양성 축)과 **같은 모양**이다 — 규칙 290이 경고한 그것이다.
 *
 * 충전을 **스스로 쌓는** 액션은 둘뿐이다:
 *   · `stockpile` — 쌓기만 한다 (소비는 다른 카드가 한다)
 *   · `overload`  — 쌓다가 임계치에서 스스로 터진다 (**닫힌** 형태)
 */
const CHARGE_PRODUCERS = new Set(['stockpile', 'overload']);

/**
 * 못 쓰는 충전 축을 **옮기거나 내린다.** (DECISIONS #238)
 *
 * ⚠️ `discharge`는 죽이지 않고 **`overload`로 옮긴다** (규칙 292: 옮길 곳이 있으면 옮겨라).
 *    둘 다 "충전을 모아 한 번에 터뜨린다"는 같은 컨셉이고, `overload`는 생산과 소비를 겸한
 *    닫힌 형태라 **혼자서도 돈다.** 내리면 카드군의 컨셉을 통째로 버리게 된다.
 * ⚠️ 옮긴 뒤에는 `charged`·`perCharge`가 **살아난다**(overload가 잔고를 만든다) — 그래서
 *    조건·비례는 액션을 고친 **다음에** 판정한다.
 */
export function demoteChargeAxes(theme = {}) {
  const combos = readThemeCombos(theme);
  const 바뀐것 = [];

  // ⚡ **카드군 전체에** 잔고를 만드는 연계가 하나라도 있으면 소비·조건·비례가 전부 산다.
  //    (DECISIONS #240) 🐛 예전엔 연계가 하나뿐이라 `stockpile`과 `discharge`를 함께 담을 수
  //    없었고, 그래서 `discharge`를 `overload`로 **옮겨야만** 했다. 이제 그릇이 넓어졌으므로
  //    둘을 함께 가진 카드군은 **그대로 둔다** — 그게 유저가 원한 모양이다.
  // ⚠️ **순서가 중요하다.** 짝을 먼저 붙이고, 그 결과로 "잔고가 생기는가"를 판정해야 한다.
  //    🐛 반대로 하면 `perCharge`를 먼저 내려 버린 뒤에 생산을 붙여, 살릴 수 있던 축을
  //       죽인 채로 남는다 (실측으로 유저 카드군이 그렇게 flat이 됐다).
  let 고친것 = combos.slice();

  // ① 🔗 **소비만 있으면 생산을 붙여 준다** (DECISIONS #240).
  //    유저 지적: *"하나 말고 여러 개 갖는 걸 허용하면 되잖아."* — 축을 내리거나 다른 액션으로
  //    바꾸는 것보다 **모자란 쪽을 채우는** 것이 카드군의 컨셉을 그대로 지킨다(규칙 292의 한 걸음 앞).
  //    쌓는 쪽은 `always`여야 시작할 수 있고(아래 ②와 같은 사정), 소비는 자기 조건을 지킨다.
  const 소비만 = 고친것.some(c => c.action === 'discharge')
    && !고친것.some(c => CHARGE_PRODUCERS.has(c.action));
  if (소비만 && 고친것.length < MAX_THEME_COMBOS) {
    고친것.unshift({ action: 'stockpile', trigger: 'always', scaling: 'flat' });
    바뀐것.push('충전을 쌓는 연계(stockpile)를 짝으로 붙였습니다');
  } else if (소비만) {
    // 자리가 없으면 닫힌 형태로 옮긴다 (규칙 292 — 죽이기 전에 옮길 곳을 본다)
    고친것 = 고친것.map(c => (c.action === 'discharge' ? { ...c, action: 'overload' } : c));
    바뀐것.push('연계 discharge → overload (자리가 없어 닫힌 형태로)');
  }

  const 생산있나 = 고친것.some(c => CHARGE_PRODUCERS.has(c.action));
  고친것 = 고친것.map(c => {
    let { action, trigger, scaling } = c;
    // ② **쌓는 연계가 "충전이 쌓였을 때"를 조건으로 가지면 영영 시작하지 못한다.**
    //    잔고를 만들려면 먼저 잔고가 있어야 하는 꼴이다 — 부트스트랩이 안 된다.
    //    (#196·#238과 같은 모양: 조건이 자기 자신을 막는다)
    if (CHARGE_PRODUCERS.has(action) && trigger === 'charged') {
      trigger = 'always';
      바뀐것.push(`발동조건 charged → always (${action}은 잔고를 **만드는** 쪽이라 스스로를 막는다)`);
    }
    // ③ 그래도 잔고가 없으면 충전을 **읽는** 축이 영원히 빈손이다
    if (!생산있나 && trigger === 'charged') { trigger = 'always'; 바뀐것.push('발동조건 charged → always'); }
    if (!생산있나 && scaling === 'perCharge') { scaling = 'flat'; 바뀐것.push('증가방식 perCharge → flat'); }
    return { action, trigger, scaling, ...(Array.isArray(c.statuses) ? { statuses: c.statuses.slice() } : {}) };   // 💫 연계별 상태이상은 보존 (#258)
  });

  // 대표(첫째)는 평평한 필드로도 돌려준다 — 호출부·저장 호환 (규칙 206)
  const 대표 = 고친것[0] || { action: theme.comboAction, trigger: 'always', scaling: 'flat' };
  const out = { combos: 고친것, comboAction: 대표.action, comboTrigger: 대표.trigger, comboScaling: 대표.scaling };
  if (!바뀐것.length) return out;
  return { ...out, demoted: `충전을 쌓는 연계가 없어 축을 고쳤습니다 (${바뀐것.join(', ')})` };
}

/** 발동 조건 판정 */
/**
 * ⚠️ 조건·비례는 `ctx.theme`을 읽을 수 있다 (keywordVariety·perKeywordKind가 그렇다).
 *    호출부가 theme을 따로 넘기므로 **여기서 ctx에 넣어 준다** — 호출부마다 챙기게 두면
 *    한 곳을 빠뜨리고 그 조건만 조용히 불발한다 (규칙 53과 같은 사정).
 */
function withTheme(theme, ctx) {
  return (ctx && ctx.theme) ? ctx : { ...(ctx || {}), theme };
}

export function checkTrigger(theme, ctx) {
  const key = normalizeTrigger(theme.comboTrigger);
  return { key, spec: COMBO_TRIGGERS[key], passed: COMBO_TRIGGERS[key].test(withTheme(theme, ctx)) };
}

/** 위력 계산 */
export function applyScaling(theme, base, ctx) {
  const key = normalizeScaling(theme.comboScaling);
  return Math.max(1, Math.round(COMBO_SCALINGS[key].value(base, withTheme(theme, ctx))));
}

/** 카드군 연계를 사람이 읽는 문장으로 */
export function describeCombo(theme, actionLabel = '연계') {
  const trig = COMBO_TRIGGERS[normalizeTrigger(theme.comboTrigger)];
  const scale = COMBO_SCALINGS[normalizeScaling(theme.comboScaling)];
  // 🐛 라벨 9개가 이미 "…때"로 끝나서(`충전이 3 이상 쌓였을 때`) 뒤에 "일 때"를 또 붙이면
  //    "쌓였을 때일 때"가 됐다 (DECISIONS #255). 이미 때로 끝나면 그대로 쓴다.
  const cond = trig.label === '항상' ? '카드를 낼 때'
    : (/때$/.test(trig.label) ? trig.label : `${trig.label}일 때`);
  const amount = scale.label === '고정' ? '' : ` (${scale.label})`;
  // 💫 상태이상 축을 쓰는 카드군이면 무엇을 다루는지 함께 말한다 — 안 그러면 키워드 팝업이
  //    "상태 부여 발동"이라고만 적어 유저가 무슨 상태이상인지 알 수 없다 (규칙 148).
  //    목록이면 전부 말한다 — "뇌염" = [⚡ 감전 · 🔥 화상] (DECISIONS #256).
  //    ⚠️ 아무것도 안 넘겼으면 말하지 않는다 — `readThemeStatuses`는 빈 입력에 기본값을 채우므로,
  //       그대로 부르면 상태이상을 안 쓰는 연계에 기본값을 약속한다(#255의 재발).
  const 있나 = theme.comboStatus || (Array.isArray(theme.comboStatuses) && theme.comboStatuses.length > 0);
  const sts = 있나 ? readThemeStatuses(theme).map(t => STATUS_EFFECTS[t]).filter(Boolean) : [];
  const statusPart = sts.length ? ` [${sts.map(s => `${s.icon} ${s.name}`).join(' · ')}]` : '';
  return `${cond} ${actionLabel}${statusPart} 발동${amount}`;
}
// ============================================================
// 🎯 연계 대상 범위 (Combo Scope)
// ------------------------------------------------------------
// 예전에는 연계가 **같은 카드군**에만 반응했다. 그래서 범용 카드는
// 어떤 연계에도 걸리지 않아 덱에서 겉돌았다.
//
// 이제 카드군이 "무엇에 반응하는가"를 고를 수 있다.
//   archetype — 같은 카드군 (기존)
//   element   — 같은 속성       → 속성 덱이 성립한다
//   cardType  — 같은 카드 타입   → 소환수 덱 / 주문 덱 / 함정 덱이 성립한다
//   any       — 아무 카드나      → 범용 카드도 연계에 기여한다
//
// 결과: 범용 카드의 가치가 올라간다. "홍련"이 아니어도 fire 속성이면
//       화염 덱의 연계를 터뜨릴 수 있다.
// ============================================================

export const COMBO_SCOPES = {
  archetype: {
    label: '같은 카드군',
    desc: '카드군 정체성이 가장 뚜렷하다. 범용 카드는 기여하지 못한다.',
    match: (card, theme) => {
      if (!card || !theme) return false;
      if (card.themeId && card.themeId === theme.id) return true;
      if (card.themeName && card.themeName === theme.name) return true;
      // 🏷️ 이름 키워드는 **여러 개일 수 있다** — 하나라도 담겨 있으면 기여한다 (DECISIONS #152)
      if (!card.themeId && nameHasThemeKeyword(card.name, theme)) return true;
      return false;
    }
  },
  element: {
    label: '같은 속성',
    desc: '속성만 맞으면 카드군이 달라도 기여한다. 속성 덱이 성립한다.',
    match: (card, theme) => {
      if (!card || !theme) return false;
      const allowed = (Array.isArray(theme.elements) && theme.elements.length > 0)
        ? theme.elements : [theme.element];
      return allowed.includes(card.element);
    }
  },
  // 🧬 종족 덱 — 속성 덱과 같은 자리다. "수인만 모은 덱"이 성립한다.
  //    ⚠️ 종족이 **없는** 카드는 기여하지 않는다 (건축물·주문 대부분). 그래서 조건이
  //       속성보다 조금 더 빡빡하고, 그만큼 위력 감산이 덜하다.
  race: {
    label: '같은 종족',
    desc: '종족만 맞으면 카드군이 달라도 기여한다. 종족 덱이 성립한다. 종족이 없는 카드는 기여하지 못한다.',
    match: (card, theme) => {
      if (!card || !theme) return false;
      const mine = readRaces(card);
      if (mine.length === 0) return false;
      const allowed = getAllowedRaces(theme);
      // 카드군이 종족을 안 밝혔으면 **카드군 대표 종족**이 없으니 아무 종족이나 기여한다
      if (allowed.length === 0) return true;
      return mine.some(r => allowed.includes(r));
    }
  },
  cardType: {
    label: '같은 카드 타입',
    desc: '소환수/주문/성물/함정 중 하나에만 반응한다. 타입 덱이 성립한다.',
    match: (card, theme) => {
      if (!card || !theme) return false;
      const want = theme.comboScopeValue || 'unit';
      return (card.cardType || 'unit') === want;
    }
  },
  // 🗑️ `keyword` 범위는 **만들었다가 제거했다** (DECISIONS #151).
  //    효과 키워드(관통·흡혈)로 카드를 묶어 "관통 덱"을 카드군으로 만들었는데, 유저 판단:
  //    *"키워드 덱도 좋은데 그건 일종의 굿스터프로 만들어야 하는 거지 카드군화는 아닌 것
  //    같아. 대신 카드군의 컨셉이 관통덱인 건 좋아."*
  //    맞는 판단이다 — 관통을 가진 카드는 소속이 달라도 그냥 좋은 카드(굿스터프)이고,
  //    그걸 소속으로 묶으면 카드군 정체성이 사라진다. 카드군이 관통 **컨셉**을 갖는 것은
  //    `comboKeywords`(부여)로 표현한다. 이 자리에 되살리지 마세요.
  any: {
    label: '모든 아군 카드',
    desc: '무엇이든 기여한다. 범용 카드 중심 덱에 어울린다. 대신 위력이 낮다.',
    match: () => true
  }
};

export function normalizeComboScope(s) {
  return COMBO_SCOPES[s] ? s : 'archetype';
}

/** `comboScope: 'cardType'`이 받을 수 있는 값. 표에서 파생되게 한 곳에 둔다. */
export const CARD_TYPE_SCOPE_VALUES = ['unit', 'spell', 'structure', 'trap'];

/**
 * 🚧 범위와 그 값을 **함께** 정규화한다 — 못 쓰는 값이면 **범위를 내린다**.
 *
 * 🐛 `comboScopeValue`는 범위마다 뜻이 다른데(cardType은 카드 타입, keyword는 키워드 키)
 *    등록부가 `themeData.comboScopeValue || 'unit'` 한 줄로 처리했다. 그래서 keyword
 *    카드군이 값을 안 주면 `'unit'`이 들어가고 `hasCardKeyword(card,'unit')`은 늘 false다 —
 *    **연계가 영영 안 터지는 카드군**이 조용히 만들어진다.
 *
 * 값을 찍어 맞추지 않고 `archetype`으로 내린다. 키워드를 추측해 넣으면 카드군 컨셉이
 * 엉뚱해지고, 그건 죽은 카드군보다 알아채기 어렵다 (규칙 119 — 설계 시에 막는다).
 */
export function normalizeComboScopePair(scope, value) {
  const s = normalizeComboScope(scope);
  if (s === 'cardType') {
    return { comboScope: s,
             comboScopeValue: CARD_TYPE_SCOPE_VALUES.includes(value) ? value : 'unit' };
  }
  // 나머지 범위는 값을 보지 않는다 — 있어도 무해하므로 그대로 둔다
  return { comboScope: s, comboScopeValue: value || null };
}

/**
 * 이 카드가 해당 카드군의 연계 대상에 포함되는가.
 * 기존 belongsToTheme를 대체한다 — scope에 따라 판정 기준이 달라진다.
 */
export function matchesScope(card, theme) {
  const scope = normalizeComboScope(theme && theme.comboScope);
  return COMBO_SCOPES[scope].match(card, theme);
}

/** 범위가 넓을수록 위력을 낮춘다 — 조건이 쉬운 만큼 값을 치른다 */
export const SCOPE_POWER_MULT = {
  archetype: 1.0,   // 가장 어려운 조건 → 위력 그대로
  element: 0.8,
  race: 0.85,      // 종족 없는 카드는 기여 못 하므로 속성보다 조금 좁다
  cardType: 0.8,
  any: 0.6          // 아무 카드나 → 위력 크게 감소
};

export function scopeAdjustedBase(theme, base) {
  const scope = normalizeComboScope(theme && theme.comboScope);
  return Math.max(1, Math.round(base * (SCOPE_POWER_MULT[scope] || 1)));
}

/** 사람이 읽는 범위 설명 */
export function describeScope(theme) {
  const scope = normalizeComboScope(theme && theme.comboScope);
  const spec = COMBO_SCOPES[scope];
  if (scope === 'cardType') {
    const t = theme.comboScopeValue || 'unit';
    const names = { unit: '소환수', spell: '주문', structure: '성물', trap: '함정' };
    return `같은 ${names[t] || t} 카드`;
  }
  return spec.label;
}

// ============================================================
// 🎭 플레이스타일 — 카드군의 "어떻게 이기는가"
// ------------------------------------------------------------
// 기존의 속성 정책과 고유 연계는 **카드 한 장**의 성격만 정했다.
// 그래서 같은 카드군 안에서도 1마나 잡졸과 6마나 거신이 뒤섞이고,
// 건축물·함정·마법은 카드군과 무관한 범용 효과를 달고 나왔다.
//
// 플레이스타일은 카드군 전체의 **덱 설계도**다.
// LLM에게 "이 카드군은 저코스트로 몰아치는 전개형"이라고 알려주면
// 소환수뿐 아니라 건축물·함정·마법도 그 방향으로 맞춰 만든다.
//
// ⚠️ 유저에게는 노출하지 않는다. 카드 텍스트에 "이 카드군은 전개형"이라고
//    적히면 설정이 새어 나온 것처럼 보인다. LLM 가이드 전용이다.
// ============================================================

export const ARCHETYPE_PLAYSTYLES = {
  turtle: {
    label: '방어 버티기',
    short: '높은 체력과 방어막으로 버티다가 상대가 지쳤을 때 역습한다',
    costBias: '2~4 마나 중심. 스탯은 공격력보다 **체력/방어력**에 몰아준다',
    favor: ['shield', 'damageReduction', 'heal', 'attackDown'],
    avoid: ['multiHit', 'executeThreshold', 'drawCards'],
    costTilt: { 1: 0.7, 2: 1.4, 3: 1.4, 4: 1.3, 5: 0.8, 6: 0.5, 7: 0.3 },
    typeTilt: { unit: 0.85, spell: 0.9, structure: 2.6, trap: 1.2 },
    typeGuide: {
      unit:      '공격력은 낮고 체력이 두껍다. 전장에 오래 남아 벽 노릇을 한다',
      spell:     '방어막을 두르거나 체력을 회복한다. 피해 주문은 드물다',
      structure: '매 턴 방어막을 쌓거나 본체를 회복한다. 이 카드군의 핵심이다',
      trap:      '받는 피해를 줄이거나 공격을 무디게 한다'
    }
  },

  swarm: {
    label: '저코스트 전개',
    short: '1~3 마나 카드를 한 턴에 여러 장 뿌려 수적 우위로 밀어붙인다',
    costBias: '1~3 마나가 대부분. **4 마나를 넘는 카드는 예외적**이어야 한다',
    favor: ['drawCards', 'manaGain', 'damage', 'multiHit'],
    avoid: ['invulnerableTurns', 'passiveEffect'],
    costTilt: { 1: 2.2, 2: 2.0, 3: 1.3, 4: 0.5, 5: 0.25, 6: 0.15, 7: 0.08 },
    typeTilt: { unit: 1.35, spell: 1.1, structure: 0.3, trap: 0.6 },
    typeGuide: {
      unit:      '싸고 가볍다. 한 장의 위력보다 여러 장을 까는 속도가 중요하다',
      spell:     '즉발이고 싸다. 드로우나 마나 수급을 겸하는 경우가 많다',
      structure: '드물다. 있다면 마나나 카드를 공급해 전개 속도를 올린다',
      trap:      '싸고 즉각적이다. 무거운 조건부 함정은 이 카드군에 안 맞는다'
    }
  },

  control: {
    label: '고코스트 장악',
    short: '한 장 한 장이 무겁고 강하다. 오래 유지하며 후반에 압도한다',
    costBias: '4~6 마나 중심. **싼 카드는 시간을 버는 용도**로만 넣는다',
    favor: ['isAoeSpell', 'silence', 'heal', 'shield', 'damage'],
    avoid: ['manaGain'],
    costTilt: { 1: 0.25, 2: 0.45, 3: 0.85, 4: 1.7, 5: 2.0, 6: 2.2, 7: 2.0 },
    typeTilt: { unit: 0.8, spell: 1.5, structure: 1.25, trap: 1.15 },
    typeGuide: {
      unit:      '수가 적은 대신 스탯과 효과가 크다. 쉽게 죽지 않아야 한다',
      spell:     '광역 제거나 판을 뒤집는 큰 효과. 비싸도 된다',
      structure: '오래 살아남아 매 턴 이득을 쌓는다. 내구도가 높다',
      trap:      '상대의 결정적 한 수를 되받아친다. 비싸고 강하다'
    }
  },

  ace: {
    label: '에이스 서포트',
    short: '강력한 소환수 하나를 마법·함정·건축물이 둘러싸고 지켜낸다',
    costBias: '에이스는 5~6 마나, 서포트 카드는 1~3 마나로 가볍게',
    favor: ['shield', 'heal', 'damageReduction', 'attackDown'],
    avoid: ['isAoeSpell'],
    // 🎯 에이스만 두 봉우리다 — 산문도 "5~6 / 1~3"이라 적혀 있다 (숫자와 산문이 같은 모양)
    costTilt: { 1: 1.4, 2: 1.5, 3: 1.2, 4: 0.6, 5: 1.5, 6: 1.6, 7: 0.9 },
    typeTilt: { unit: 1.15, spell: 1.15, structure: 1.0, trap: 0.95 },
    typeGuide: {
      unit:      '**소수의 에이스**는 크고 강하게. 나머지는 에이스를 지키는 호위다',
      spell:     '아군을 강화하거나 지킨다 (targetSide를 ally로). 적을 때리는 건 부차적',
      structure: '전장에 있는 동안 아군을 계속 보조한다',
      trap:      '에이스가 노려질 때 대신 막아준다'
    }
  },

  burn: {
    label: '본체 직격',
    short: '상대 소환수를 무시하고 본체 체력을 직접 태워 끝낸다',
    costBias: '1~4 마나. 피해 효율이 최우선이다',
    favor: ['damage', 'multiHit', 'critChance', 'pierceShield', 'executeThreshold'],
    avoid: ['damageReduction', 'heal'],
    costTilt: { 1: 1.4, 2: 1.5, 3: 1.3, 4: 1.1, 5: 0.6, 6: 0.35, 7: 0.2 },
    typeTilt: { unit: 0.95, spell: 2.2, structure: 0.3, trap: 0.9 },
    typeGuide: {
      unit:      '체력은 얇아도 좋다. 공격력과 연타가 핵심이다',
      spell:     '이 카드군의 주력. 본체를 직접 노린다 (hpTarget: body)',
      structure: '드물다. 있다면 매 턴 상대를 갉아먹는다',
      trap:      '되받아치며 본체에 피해를 꽂는다'
    }
  },

  toolbox: {
    label: '대응 함정',
    short: '상대의 수를 읽고 되받아친다. 상황마다 다른 해답을 꺼낸다',
    costBias: '2~4 마나. 상황 대응이라 극단적인 커브를 만들지 않는다',
    favor: ['trapTrigger', 'silence', 'drawCards', 'attackDown', 'damageReduction'],
    avoid: ['invulnerableTurns'],
    costTilt: { 1: 0.7, 2: 1.3, 3: 1.5, 4: 1.4, 5: 0.8, 6: 0.45, 7: 0.25 },
    typeTilt: { unit: 0.7, spell: 1.2, structure: 0.9, trap: 3.0 },
    typeGuide: {
      unit:      '평범한 스탯에 유틸리티 효과를 단다. 몸으로 이기지 않는다',
      spell:     '상대 효과를 지우거나 카드를 찾아온다',
      structure: '함정과 대응 카드를 뒷받침한다',
      trap:      '**이 카드군의 주력.** 발동 조건이 다양하고 결정적이다'
    }
  }
};

export const DEFAULT_PLAYSTYLE = 'control';

/**
 * 연계 액션 → 플레이스타일. **가장 강한 신호**라 이름·설명보다 먼저 본다.
 *
 * ⚠️ 키는 archetype-combos.js의 `ARCHETYPE_COMBO_ACTIONS`와 **정확히** 같아야 한다.
 *    (한 번 'guard'/'summon'/'negate' 같은 없는 이름을 써서 전부 기본값으로 떨어졌다)
 *    새 액션을 추가하면 여기도 채우세요 — 빠지면 이름·설명이 비었을 때 조용히
 *    control로 떨어져 새 액션 카드군이 전부 같은 성격이 됩니다 (하네스가 순회해 잡습니다).
 */
export const PLAYSTYLE_BY_ACTION = {
  shieldHeal: 'turtle',      archetypeGuard: 'turtle',
  specialSummon: 'swarm',    draw: 'swarm',          doubleCast: 'swarm',
  chainDamage: 'burn',       shieldBreak: 'burn',
  freeze: 'toolbox',         handDisrupt: 'toolbox', search: 'toolbox',
  // 마력 공명은 램프다 — 마나를 불려 무거운 카드를 빨리 꺼내는 쪽이 자연스럽다
  manaCharge: 'control',     archetypeSalvage: 'control',
  archetypeRally: 'ace',     sacrificeStrike: 'ace',
  // 🆕 새 축 (DECISIONS #135)
  overload: 'burn',          // 세 번 참고 한 번 크게 — 본체를 태워 끝낸다
  vanguard: 'turtle',        // 전열을 돌려 버틴다
  shieldToBlade: 'turtle',   // 벽으로 시작해 벽을 칼로 바꾼다
  plunder: 'toolbox',        // 상대 자원을 가로채는 대응형
  pact: 'control',           // 미래를 담보로 무거운 카드를 빨리 꺼낸다
  // 💫 상태이상 축 (DECISIONS #136)
  inflict: 'toolbox',        // 디버프를 깔아 판을 다스린다
  spread: 'control',         // 판 전체를 물들인다
  harvest: 'burn',           // 깔아 둔 디버프를 본체 피해로 회수한다
  cleanse: 'turtle',         // 걷어내고 버틴다
  fusion: 'ace',             // 둘을 합쳐 하나의 에이스로
  // 🧬 변태 축 (DECISIONS #176)
  evolve: 'ace',             // 작은 몸을 키워 하나의 에이스로 — 덱이 곧 진화 트리다
  transform: 'toolbox',      // 상대의 위협만 갈아 끼우는 대응형 (치우지는 않는다)
  // 🎯 컨셉 키워드 축 (DECISIONS #153)
  empower: 'ace',            // 한 기에 컨셉을 입혀 뚫는다 — 에이스를 키우는 방향
  // ⚡ 충전 경제 (DECISIONS #154)
  stockpile: 'turtle',       // 쌓는 동안 아무것도 안 한다 — 버티는 덱의 일이다
  discharge: 'burn',         // 모아서 한 번에 태운다
  // 🔁 반향 (DECISIONS #155)
  echo: 'toolbox',           // 앞에 무엇을 냈는지로 색이 바뀐다 — 상황 대응형이다
  // 🗂️ 덱 순서 축 (DECISIONS #156)
  stackDeck: 'toolbox',      // 필요한 것을 확정해 꺼낸다
  bury: 'control',           // 상대의 다음 수를 미룬다
  // ♻️ 순환 축 (DECISIONS #159)
  recycle: 'turtle',         // 몸을 잃지 않고 버틴다 — 교환을 두려워하지 않는 쪽
  // ⏳ 영속 축 (DECISIONS #160)
  ephemeral: 'swarm',        // 매 턴 폈다 접는다 — 전개로 밀어붙이는 쪽
  // 🃏 비용 축 (DECISIONS #161)
  deckCast: 'ace'            // 덱 맨 위를 공짜로 꺼낸다 — 한 방을 노리는 쪽
};

export function normalizePlaystyle(p) {
  return ARCHETYPE_PLAYSTYLES[p] ? p : null;
}

/**
 * 기존 카드군에 플레이스타일을 **추론해서** 채운다.
 *
 * 플레이스타일 필드가 생기기 전에 만들어진 카드군은 값이 없다.
 * 전부 기본값으로 밀면 모든 카드군이 똑같아지므로,
 * 이미 가진 연계·설명에서 성격을 읽어낸다.
 */
export function inferPlaystyle(theme = {}) {
  const known = normalizePlaystyle(theme.playstyle);
  if (known) return known;

  const text = `${theme.name || ''} ${theme.description || ''} ${theme.keyword || ''}`;
  const action = theme.comboAction || '';

  if (PLAYSTYLE_BY_ACTION[action]) return PLAYSTYLE_BY_ACTION[action];

  // 그다음은 이름·설명의 어휘
  if (/방어|수호|요새|성벽|철벽|방벽|가호|성역/.test(text)) return 'turtle';
  if (/군단|무리|전개|속공|돌격|떼|병사|잡졸/.test(text)) return 'swarm';
  if (/폭격|화염|작열|번개|일격|처형|섬멸/.test(text)) return 'burn';
  if (/함정|계략|매복|봉인|역습|반격/.test(text)) return 'toolbox';
  if (/왕|주군|영웅|에이스|계승|용사/.test(text)) return 'ace';

  return DEFAULT_PLAYSTYLE;
}

/** LLM 프롬프트에 실을 한 줄 요약 (카드군 목록용) */
export function playstyleTag(theme = {}) {
  const key = inferPlaystyle(theme);
  return ARCHETYPE_PLAYSTYLES[key].label;
}

/**
 * LLM에게 줄 **전체 설계 가이드**.
 * 카드군을 지정해서 카드를 만들 때 프롬프트에 통째로 싣는다.
 *
 * @param cardType 이 카드의 타입. 해당 타입 지침을 강조해서 보여준다.
 */
export function playstyleGuide(theme = {}, cardType = null) {
  const key = inferPlaystyle(theme);
  const p = ARCHETYPE_PLAYSTYLES[key];
  const lines = [
    `🎭 이 카드군의 플레이스타일: **${p.label}**`,
    `   ${p.short}`,
    `   마나 커브: ${p.costBias}`,
    `   즐겨 쓰는 효과: ${p.favor.join(', ')}`,
    `   피해야 할 효과: ${p.avoid.join(', ')}`
  ];
  if (cardType && p.typeGuide[cardType]) {
    lines.push(`   ▶ 지금 만드는 ${cardType} 카드는: ${p.typeGuide[cardType]}`);
  } else {
    lines.push('   타입별 지침:');
    for (const [t, g] of Object.entries(p.typeGuide)) lines.push(`     - ${t}: ${g}`);
  }
  lines.push('   ⚠️ 이 설정을 카드 이름이나 설명문에 직접 적지 마라. 효과로만 드러내라.');
  return lines.join('\n');
}

/**
 * 플레이스타일의 **한국어 이름**. 프롬프트에 키(`toolbox`)를 그대로 넣지 마세요 —
 * 4B가 그 영어 낱말을 산문에 흉내 냅니다 (규칙 47과 같은 사정).
 */
export function playstyleLabel(key) {
  const p = ARCHETYPE_PLAYSTYLES[normalizePlaystyle(key) || DEFAULT_PLAYSTYLE];
  return p ? p.label : '';
}

/** LLM이 새 카드군을 만들 때 고를 수 있는 선택지 목록 */
export function playstyleOptionsForPrompt() {
  return Object.entries(ARCHETYPE_PLAYSTYLES)
    .map(([k, p]) => `  - "${k}" (${p.label}): ${p.short}`)
    .join('\n');
}
