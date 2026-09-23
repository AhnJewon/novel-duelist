// card-user-edits.js - 카드에서 **유저가 고친 것**을 기록한다
//
// 왜 필요한가.
//   크롭 모달은 이름·영문 제목·플레이버·종족·역할을 고칠 수 있게 열려 있다 (#100 ⑦, #131).
//   그런데 기본 카드 새로고침(#110)은 "유저가 고쳤는지"를 **추측**했다 — v1 문구 표와
//   다르면 유저 것으로 봤다. 이름·제목은 그 표가 있어서 됐지만 종족·역할·플레이버는
//   표가 없어서 판별할 방법이 없었고, 그래서 조용히 정의로 되돌아갔다.
//
//   🐛 게다가 종족은 `needsRefresh`의 비교 대상이기도 해서, **유저가 종족을 고치면
//      그 차이가 새로고침을 유발하고 그 새로고침이 수정을 지웠다.** 수정이 스스로
//      초기화를 부른 것이다 (실측 재현 → DECISIONS #138).
//
// 그래서 추측을 그만두고 **사실을 적는다.** 고친 순간 `card.userEdited[필드] = true`를
// 남기고, 마이그레이션은 그 표시가 있는 필드를 건드리지 않는다.
//
// ⚠️ 크롭 모달에 편집 항목을 추가하면 `USER_EDITABLE_CARD_FIELDS`에도 넣으세요.
//    빠지면 그 항목만 조용히 초기화됩니다 — 이 파일이 그걸 막는 유일한 자리입니다.

/** 유저가 고칠 수 있는 카드 항목. 크롭 모달(card-cropper.js)의 편집 칸과 한 쌍이다. */
// ⚙️ 정체 축(등급·속성·타입·소속)과 스탯도 유저가 고칠 수 있다 (DECISIONS #244).
export const USER_EDITABLE_CARD_FIELDS = ['name', 'title', 'skillName', 'flavorText', 'races', 'sex', 'hostImmune',
  'rarity', 'element', 'cardType', 'themeId', 'cost', 'attack', 'defense', 'hp'];

/** 플레이버는 스킬 안에 산다 — 읽는 자리를 한 곳으로 모은다 */
export function readFlavorText(card) {
  if (!card) return '';
  const s = (card.skills && card.skills[0]) || card.skill || null;
  return (s && s.flavorText) || '';
}

export function writeFlavorText(card, text) {
  if (!card) return;
  if (card.skill) card.skill.flavorText = text;
  if (Array.isArray(card.skills) && card.skills[0]) card.skills[0].flavorText = text;
}

/**
 * ⚔️ 효과명도 스킬 안에 산다 (DECISIONS #257) — 플레이버와 같은 짝으로 읽고 쓴다.
 * 이름표일 뿐 성능과 무관하다: 엔진은 `skill.name`을 로그·표시에만 쓴다.
 * ⚠️ `skill`과 `skills[0]`을 **함께** 쓴다 (규칙 62) — 엔진은 `skills[0]`을, 옛 경로는 `skill`을 읽는다.
 */
export function readSkillName(card) {
  if (!card) return '';
  const s = (card.skills && card.skills[0]) || card.skill || null;
  return (s && s.name) || '';
}

export function writeSkillName(card, text) {
  if (!card) return;
  if (card.skill && typeof card.skill === 'object') card.skill.name = text;
  if (Array.isArray(card.skills) && card.skills[0]) card.skills[0].name = text;
}

/**
 * 유저가 고친 항목을 기록한다.
 * @param changes 크롭 모달의 변경 묶음 — **키가 있으면** 고친 것으로 본다
 */
export function markUserEdits(card, changes) {
  if (!card || !changes) return card;
  const marked = card.userEdited && typeof card.userEdited === 'object' ? card.userEdited : {};
  for (const f of USER_EDITABLE_CARD_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(changes, f)) marked[f] = true;
  }
  if (Object.keys(marked).length > 0) card.userEdited = marked;
  return card;
}

export function isUserEdited(card, field) {
  return !!(card && card.userEdited && card.userEdited[field]);
}

/**
 * 개명하기 **전** 이름을 한 번만 기억한다.
 *
 * 🐛 보관함의 중복 판정은 `이름 + 카드군`이다. 유저가 이름을 고치면 그 판정이 빗나가,
 *    팩에서 같은 카드가 다시 나올 때 **원래 이름으로 한 장 더** 들어왔다 — 유저 눈에는
 *    "고친 게 초기화됐다"로 보인다 (DECISIONS #139).
 *
 * ⚠️ **처음** 이름만 남긴다. 두 번째 개명이 덮으면 팩이 내는 원래 이름과 다시 어긋난다.
 */
export function rememberOriginalName(card, nextName) {
  if (!card || !nextName || nextName === card.name) return card;
  if (!card.originalName) card.originalName = card.name;
  return card;
}

/** 이 카드가 팩의 `newCard`와 같은 카드인가 — 유저가 붙인 이름과 원래 이름을 함께 본다 */
export function sameCardName(card, otherName) {
  if (!card || !otherName) return false;
  return card.name === otherName || card.originalName === otherName;
}

/** 유저가 고쳤다고 표시된 항목의 **현재 값**을 떠 둔다 (마이그레이션 전에 부른다) */
export function captureUserEdits(card) {
  const snap = {};
  if (!card || !card.userEdited) return snap;
  for (const f of USER_EDITABLE_CARD_FIELDS) {
    if (!isUserEdited(card, f)) continue;
    if (f === 'flavorText') snap[f] = readFlavorText(card);
    else if (f === 'skillName') snap[f] = readSkillName(card);
    else if (f === 'races') snap[f] = Array.isArray(card.races) ? card.races.slice() : [];
    else snap[f] = card[f];
  }
  return snap;
}

/** 떠 둔 값을 되돌려 놓는다 (마이그레이션 후에 부른다) */
export function applyUserEdits(card, snap) {
  if (!card || !snap) return card;
  for (const f of Object.keys(snap)) {
    if (f === 'flavorText') writeFlavorText(card, snap[f]);
    else if (f === 'skillName') writeSkillName(card, snap[f]);
    else if (f === 'races') card.races = Array.isArray(snap[f]) ? snap[f].slice() : [];
    else if (snap[f] === undefined) delete card[f];
    else card[f] = snap[f];
  }
  return card;
}
