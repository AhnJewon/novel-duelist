// card-sex.js - ⚥ 성별: **몸이 무엇을 할 수 있는가** (DECISIONS #140)
//
// 왜 사이클 역할에서 떼어냈나.
//   기본 게임에서 `cycleRole`(무관/숙주/매개/양쪽)은 **기생 여부**를 뜻했다. 그런데 화면에는
//   그게 "역할(성별)"로 보였고, 기생 카드가 적다 보니 대부분이 `숙주`나 `무관`이 됐다.
//   성인 팩을 켜면 그 값이 그대로 성별 노릇을 해서 **성별이 완전히 어긋났다** (유저 신고).
//
//   두 축은 원래 다른 것이다 (DECISIONS #141에서 경계를 다시 그었다):
//     · 성별 = **받는 쪽**. 임신은 몸의 문제다 — 여성체·양성체만 숙주가 된다.
//     · 파종 = **하는 일**. 몸과 무관하다 — 기계·골렘도 포자를 뿌리고 인공 생명체를
//              살포하고 마법으로 기생시킬 수 있다. 그래서 이 표에 `canSeed`가 없다.
//
//   ⚠️ 둘은 **상충하지 않는다.** 옮길 수 있으면서 자기도 걸릴 수 있다.
//      "안 걸리는 몸"은 그것대로 따로 있고(`hostImmune`), 그건 옮기는 능력을 막지 않는다.
//
// ⚠️ 성별은 **기본 모드에서도 정해진다.** 화면에는 `숙주 가능/불가` 한 낱말로만 보인다 —
//    4분류를 저장하는 이유는 **그림** 때문이다: 남성 컨셉 카드에 `1girl`이 붙는 사고를 막는다.
//    ⚠️ 이 뱃지를 "가임/불임"이라 쓰지 마세요 — 가임은 임신**시키는** 쪽까지 포함하는 말이라
//       남성체에 붙으면 거짓이 됩니다 (유저 지적 → #141).
//
// 🎭 팩은 이름·아이콘·태그를 덮을 수 있다 (속성·종족과 같은 경로). `canHost`는 규칙이라
//    덮을 수 없다 — 팩이 전투 규칙을 건드리면 안 된다 (규칙 109).

import { readRaces } from './races.js';

/**
 * 성별 표.
 *
 * `canHost`가 곧 **받을 수 있는가**다. 성인물의 관례대로 대부분을 받을 수 있게 두고,
 * 못 받는 몸은 남성체와 **진짜로 임신과 무관한 형상**뿐이다 — 종족이 아니라 **형태**로
 * 판단한다 (사람 모습의 정령은 받고, 위습 모양은 못 받는다).
 */
// ⚠️ 여기 있는 것은 **받는 쪽(숙주)** 하나뿐이다.
//    옮기는 쪽(파종)은 몸이 아니라 **능력**이라 이 표에 없다 — 기계·골렘도 포자를 뿌리거나
//    인공 생명체를 살포하거나 마법으로 기생시킬 수 있다 (유저 지적 → DECISIONS #141).
//    임신은 몸의 문제이고, 기생시키는 것은 하는 일의 문제다.
// ⚠️ `desc`는 **몸 자체**만 말한다 — 게임에서 무슨 일이 일어나는지는 `describeSexForGate()`가
//    **활성 래퍼에서 유도**한다 (DECISIONS #230).
//    🐛 예전엔 여기 `desc`에 "임신당할 수 있다"가 박혀 있었고, 연성소 성별 칸의 툴팁이 그걸 썼다.
//       그런데 **기본 게임에는 임신이 없다** — 기본 래퍼는 감염(infection)이고 번식(breeding)은
//       팩이 갈아 끼울 때만 쓴다(규칙 184). 유저 신고: *"기본모드에서는 임신 없는데 툴팁으로 보이네."*
//       뱃지는 규칙 142대로 래퍼를 따라가고 있었는데 **툴팁만 안 따라갔다.**
export const CARD_SEXES = {
  female: { name: '여성체', icon: '♀', canBear: true,  canSire: false, alive: true,  personTag: '1girl', tags: [],
            desc: '여성의 몸.' },
  futa:   { name: '양성체', icon: '⚥', canBear: true,  canSire: true,  alive: true,  personTag: '1girl', tags: ['androgynous'],
            desc: '양쪽을 겸한 몸 (마족·슬라임 같은).' },
  male:   { name: '남성체', icon: '♂', canBear: false, canSire: true,  alive: true,  personTag: '1boy',  tags: [],
            desc: '남성의 몸.' },
  neuter: { name: '무성',   icon: '⊘', canBear: false, canSire: false, alive: false, personTag: null,    tags: [],
            desc: '몸이 없다 (기계·구조물·위습).' }
};

/**
 * 이 성별이 **지금 규칙에서** 무슨 뜻인지 한 줄. (DECISIONS #230)
 *
 * 래퍼에서 **유도한다** — 낱말을 여기 다시 적지 않는다(규칙 26·147과 같은 사정).
 * 기본(감염)이면 "숙주 가능/불가", 팩이 번식으로 갈아 끼우면 "임신 가능/불가"가 저절로 나온다.
 *
 * @param gate `cycle-roles.js`의 `gateFor(사이클종류)`. 없으면 몸 설명만 돌려준다.
 */
export function describeSexForGate(key, gate = null) {
  const spec = CARD_SEXES[key];
  if (!spec) return '';
  if (!gate) return spec.desc;
  const probe = { sex: key, cardType: 'unit' };
  const labels = gate.hostLabel || { yes: '숙주 가능', no: '숙주 불가' };
  const 받음 = gate.canReceive(probe) ? labels.yes : labels.no;
  const 검 = typeof gate.canSeed === 'function' ? gate.canSeed(probe) : true;
  return `${spec.desc} ${받음}${검 ? '' : ' · 옮기지 못함'}`;
}

/** 살아 있는 몸인가 — **감염** 래퍼가 보는 것. 성별의 방향과는 무관하다. */
export function isLivingBody(card) {
  const spec = CARD_SEXES[readCardSex(card)];
  return !!(spec && spec.alive);
}

/** 임신당할 수 있는가 — **번식** 래퍼가 보는 것 */
export function canBear(card) {
  const spec = CARD_SEXES[readCardSex(card)];
  return !!(spec && spec.canBear);
}

/** 임신시킬 수 있는가 — **번식** 래퍼가 보는 것 */
export function canSire(card) {
  const spec = CARD_SEXES[readCardSex(card)];
  return !!(spec && spec.canSire);
}

export const CARD_SEX_KEYS = Object.keys(CARD_SEXES);
/** 아무 단서가 없을 때. 성인 기준으로 "대부분 받을 수 있다"이므로 여성체다. */
export const DEFAULT_CARD_SEX = 'female';

export function isCardSex(key) {
  return Object.prototype.hasOwnProperty.call(CARD_SEXES, key);
}

// ── 컨셉 사전 ────────────────────────────────────────────────
// ⚠️ 한 글자 낱말을 넣지 마세요 (규칙 133) — "왕"은 "왕관·여왕·왕국"을 잡습니다.
// ⚠️ **종족이 아니라 형태**를 봅니다. "정령"은 여기 없습니다 — 사람 모습이면 숙주가 되고,
//    위습 모양이면 못 되므로 종족만으로는 정할 수 없기 때문입니다 (유저 지적).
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
 * **숙주가 될 수 있는가** — 사이클을 받을 수 있는가.
 *
 * ⚠️ 이걸 "가임"이라 부르지 마세요. 가임은 임신**시키는** 쪽까지 포함하는 말이라,
 *    남성체를 "불임"으로 찍으면 뜻이 어긋납니다 (유저 지적 → DECISIONS #141).
 *    규칙이 실제로 정하는 것은 **받을 수 있는가** 하나뿐입니다.
 *
 * `hostImmune`은 성별과 무관하게 **숙주만** 막는 예외 문이다 (부화한 기생체·특수 개체).
 * 🐛 예전 `cycleImmune`은 옮기는 능력까지 함께 막았다 — 그 둘은 상충하지 않는다.
 */
export function canBeHost(card) {
  if (!card) return false;
  if (card.hostImmune === true || card.cycleImmune === true) return false;   // cycleImmune은 유산 별칭
  return isLivingBody(card);
}


/**
 * 카드에 찍을 몸 뱃지. **유저에게는 4분류가 아니라 한 낱말만** 보인다 —
 * 성별 자체는 그림을 맞추기 위한 저장값이고, 게임에서 의미 있는 것은 숙주 가능 여부뿐이다.
 * (성인 팩은 이름 표를 덮어 자기 낱말을 쓸 수 있다)
 */
export function bodyBadge(card, gate = null) {
  if (!isSexSubject(card)) return '';
  // 🔄 문구도 **래퍼**를 따른다 (DECISIONS #142): 기본(감염)은 "숙주 가능", 팩이 번식으로
  //    갈아 끼우면 "임신 가능"이 된다. 조건이 바뀌었는데 문구만 그대로면 거짓말이 된다.
  const labels = (gate && gate.hostLabel) || HOST_LABELS_FALLBACK;
  const ok = gate ? gate.canReceive(card) : canBeHost(card);
  const blocked = card.hostImmune === true || card.cycleImmune === true;
  return `${ok && !blocked ? '🥚' : '⊘'} ${ok && !blocked ? labels.yes : labels.no}`;
}

const HOST_LABELS_FALLBACK = { yes: '숙주 가능', no: '숙주 불가' };

/**
 * 🎭 팩이 덮을 수 있는 표시 낱말.
 * ⚠️ "가임/불임"으로 되돌리지 마세요 — 뜻이 넓어서 남성체에 붙으면 거짓이 됩니다 (#141).
 */
export const HOST_LABELS = {
  host:   { name: '숙주 가능', icon: '🥚' },
  immune: { name: '숙주 불가', icon: '⊘' }
};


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
