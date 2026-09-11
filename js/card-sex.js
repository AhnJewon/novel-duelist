// card-sex.js - ⚥ 성별: **몸이 무엇을 할 수 있는가** (DECISIONS #140)
//
// 왜 사이클 역할에서 떼어냈나.
//   기본 게임에서 `cycleRole`(무관/숙주/매개/양쪽)은 **기생 여부**를 뜻했다. 그런데 화면에는
//   그게 "역할(성별)"로 보였고, 기생 카드가 적다 보니 대부분이 `숙주`나 `무관`이 됐다.
//   성인 팩을 켜면 그 값이 그대로 성별 노릇을 해서 **성별이 완전히 어긋났다** (유저 신고).
//
//   두 축은 원래 다른 것이다:
//     · 성별  = 몸의 성질. 숙주가 될 수 있는가(가임), 그림에 어떤 인물 태그를 쓸 것인가.
//     · 기생  = 능력. 남에게 사이클을 **옮길 수 있는가**(매개) — 그건 효과를 가졌는지의 문제다.
//
//   그래서 저장도 적용도 완전히 가른다. 기생 여부는 기생 여부대로, 성별은 성별대로.
//
// ⚠️ 성별은 **기본 모드에서도 정해진다.** 값은 성인 기준(대부분 가임)으로 잡되 화면에는
//    `가임/불임` 한 낱말로만 보인다 — 유저에게 필요한 정보는 그것뿐이다. 4분류를 저장하는
//    이유는 **그림** 때문이다: 남성 컨셉 카드에 `1girl`이 붙는 사고를 막는다.
//
// 🎭 팩은 이름·아이콘·태그를 덮을 수 있다 (속성·종족·역할과 같은 경로). `fertile`은 규칙이라
//    덮을 수 없다 — 팩이 전투 규칙을 건드리면 안 된다 (규칙 109).

import { readRaces } from './races.js';

/**
 * 성별 표.
 *
 * `fertile`이 곧 **숙주가 될 수 있는가**다. 성인물의 관례대로 대부분을 가임으로 두고,
 * 불임은 **진짜로 임신과 무관한 몸**에만 준다 — 종족이 아니라 **형태**로 판단한다
 * (사람 모습의 정령은 가임, 위습 모양은 불임).
 */
export const CARD_SEXES = {
  female: { name: '여성체', icon: '♀', fertile: true,  personTag: '1girl', tags: [],
            desc: '숙주가 될 수 있다. 그림에 여성 인물 태그를 쓴다.' },
  futa:   { name: '양성체', icon: '⚥', fertile: true,  personTag: '1girl', tags: ['androgynous'],
            desc: '숙주가 될 수 있다. 마족·슬라임처럼 양쪽을 겸하는 몸.' },
  male:   { name: '남성체', icon: '♂', fertile: false, personTag: '1boy',  tags: [],
            desc: '숙주가 될 수 없다. 그림에 남성 인물 태그를 쓴다.' },
  neuter: { name: '무성',   icon: '⊘', fertile: false, personTag: null,    tags: [],
            desc: '몸이 임신과 무관하다 (기계·구조물·위습 같은 형상).' }
};

export const CARD_SEX_KEYS = Object.keys(CARD_SEXES);
/** 아무 단서가 없을 때. 성인 기준으로 "대부분 가임"이므로 여성체다. */
export const DEFAULT_CARD_SEX = 'female';

export function isCardSex(key) {
  return Object.prototype.hasOwnProperty.call(CARD_SEXES, key);
}

// ── 컨셉 사전 ────────────────────────────────────────────────
// ⚠️ 한 글자 낱말을 넣지 마세요 (규칙 133) — "왕"은 "왕관·여왕·왕국"을 잡습니다.
// ⚠️ **종족이 아니라 형태**를 봅니다. "정령"은 여기 없습니다 — 사람 모습이면 가임,
//    위습 모양이면 불임이라 종족만으로는 정할 수 없기 때문입니다 (유저 지적).
const SEX_HINTS = [
  // 🐛 여기 낱말은 **주어**여야 한다. `tower`를 넣었더니 "tower shield"(방패)를 든 병사가
  //    무성이 됐다 (실측). `orb`·`sphere`도 "구체를 든 마법사"를 잡으므로 넣지 않는다.
  //    규칙 133과 같은 사정 — 겹치는 뜻이 있으면 빼는 편이 낫다.
  ['neuter', ['위습', '광구', '골렘', '기계', '기계장치', '자동인형', '포탑',
              '제단', '성벽', '요새', '망루', '비석', '토템', '결계석',
              'wisp', 'will-o', 'golem', 'turret', 'obelisk', 'totem', 'automaton',
              'machinery', 'no_humans']],
  ['futa',   ['양성', '자웅동', '후타', 'futanari', 'hermaphrod', 'androgyn']],
  ['female', ['여왕', '무녀', '마녀', '성녀', '소녀', '처녀', '여신', '여제', '발키리', '자매',
              '어머니', '모체', '여기사', '여사제', '여전사', '공주', '왕녀', '아가씨',
              '1girl', 'female', 'girl', 'woman', 'lady', 'priestess', 'witch', 'valkyrie',
              'queen', 'princess', 'maiden', 'heroine', 'sorceress', 'enchantress', 'huntress',
              'nun', 'succubus', 'miko']],
  ['male',   ['남작', '군주', '대공', '황제', '왕자', '사내', '노인', '형제', '남성', '수컷',
              '검성', '무사', '기사단장', '대장군', '족장', '교주',
              '1boy', 'male', 'boy', 'man', 'lord', 'king', 'prince', 'knight', 'warrior',
              'paladin', 'samurai', 'monk', 'berserker', 'assassin', 'hero', 'emperor']]
];

/** 카드에서 컨셉 문자열을 모은다 — 이름·제목·플레이버·LLM 시드 */
function conceptTextOf(card) {
  const skill = (card && ((card.skills && card.skills[0]) || card.skill)) || {};
  return [card && card.name, card && card.title, card && card.themeName,
          skill.name, skill.flavorText, card && (card.visualSeeds || card.visualPrompt),
          card && card.prompt]
    .filter(Boolean).join(' ');
}

/**
 * 성별을 **컨셉에서** 추론한다. 카드가 직접 말하지 않았을 때만 쓴다.
 *
 * 순서: 개체가 아닌가 → 형태(무성) → 양성 → 여성 → 남성 → 기본값(여성체).
 * 🐛 종족만 보면 "인간형 정령"과 "위습형 정령"을 가를 수 없다. 종족은 마지막 보정일 뿐이다.
 */
export function inferCardSex(card) {
  if (!card) return DEFAULT_CARD_SEX;
  // 개체가 아닌 것(주문·함정·건축물)은 몸이 없다
  const type = card.cardType || 'unit';
  if (type !== 'unit') return 'neuter';

  const text = conceptTextOf(card).toLowerCase();

  // ① 명시적 인물 태그가 **가장 강한 신호**다 — LLM이나 유저가 직접 적은 것이다.
  //    🐛 형태 힌트를 먼저 보다가, `1boy`가 적혀 있는 방패병이 "tower shield" 때문에
  //       무성이 됐다 (실측). 사람이라고 적힌 것을 형태 추측이 이기면 안 된다.
  if (/\bfutanari\b/.test(text)) return 'futa';
  const hasGirl = /\b1girl\b|\b\dgirls\b/.test(text);
  const hasBoy = /\b1boy\b|\b\dboys\b/.test(text);
  if (hasBoy && !hasGirl) return 'male';
  if (hasGirl && !hasBoy) return 'female';

  for (const [sex, hints] of SEX_HINTS) {
    if (hints.some(h => text.includes(h))) return sex;
  }
  // 종족은 **마지막** 보정이다 — 기물(기계)만 몸이 없다고 본다
  if (readRaces(card).includes('construct')) return 'neuter';
  return DEFAULT_CARD_SEX;
}

/** 이 카드의 성별. 카드가 말한 것 > 컨셉 추론. */
export function readCardSex(card) {
  if (!card) return DEFAULT_CARD_SEX;
  if (isCardSex(card.sex)) return card.sex;
  return inferCardSex(card);
}

/**
 * 숙주가 될 수 있는가(= 가임).
 *
 * ⚠️ 이게 **사이클을 받을 수 있는가**의 유일한 근거다. 예전에는 `cycleRole.canHost`였다.
 *    `cycleImmune`은 성별과 무관하게 사이클에서 빼는 예외 문이다 (성녀 모습의 자동인형 등).
 */
export function isFertile(card) {
  if (!card) return false;
  if (card.cycleImmune === true) return false;
  const spec = CARD_SEXES[readCardSex(card)];
  return !!(spec && spec.fertile);
}

/** 화면에 보일 한 낱말. 유저에게 필요한 것은 4분류가 아니라 이것뿐이다. */
export function describeFertility(card) {
  return isFertile(card) ? '가임' : '불임';
}

/**
 * 카드에 찍을 몸 뱃지. **유저에게는 4분류가 아니라 가임/불임 한 낱말만** 보인다 —
 * 성별 자체는 그림을 맞추기 위한 저장값이고, 게임에서 의미 있는 것은 숙주 가능 여부뿐이다.
 * (성인 팩은 이름 표를 덮어 자기 낱말을 쓸 수 있다)
 */
export function bodyBadge(card) {
  if (!isSexSubject(card)) return '';
  return isFertile(card) ? `${FERTILITY_LABELS.fertile.icon} ${FERTILITY_LABELS.fertile.name}`
                         : `${FERTILITY_LABELS.infertile.icon} ${FERTILITY_LABELS.infertile.name}`;
}

/** 🎭 팩이 덮을 수 있는 표시 낱말 */
export const FERTILITY_LABELS = {
  fertile:   { name: '가임', icon: '🥚' },
  infertile: { name: '불임', icon: '⊘' }
};

/** 성인 팩 등에서 4분류를 그대로 보여줄 때 */
export function describeCardSex(card) {
  const spec = CARD_SEXES[readCardSex(card)];
  return spec ? `${spec.icon} ${spec.name}` : '';
}

/**
 * 그림에 실을 성별 태그.
 * `personTag`는 인원 태그(`1girl`/`2girls`)를 정하는 축이라 따로 돌려준다.
 */
export function sexImageTags(card) {
  const spec = CARD_SEXES[readCardSex(card)];
  if (!spec) return [];
  const out = Array.isArray(spec.tags) ? spec.tags.slice() : [];
  if (spec.personTag) out.unshift(spec.personTag);
  return out;
}

/** 인원 태그를 남성형으로 쓸 것인가 */
export function isMaleBodied(card) {
  return readCardSex(card) === 'male';
}

/**
 * 이 카드가 **개체**인가 — 성별을 가질 대상인가.
 * 🐛 `isCycleSubject`가 "종족이 있는가"로 판정했는데(#113), 성별은 종족이 없어도 있어야 한다
 *    (이름만 "방랑의 용병"인 카드도 남녀가 있다). 개체 여부는 **카드 타입**이 정한다.
 */
export function isSexSubject(card) {
  return (card && (card.cardType || 'unit') === 'unit');
}
