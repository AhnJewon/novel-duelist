// card-keywords.js - 카드가 가진 **규칙 변경 키워드**를 읽는 단일 소스
//
// 왜 별도 모듈인가:
//   이 판정은 전투 엔진(규칙 강제), 카드 렌더러(뱃지), 카드 상세(설명)가
//   모두 필요로 한다. 엔진에 두면 렌더러가 엔진을 import해야 하는데
//   엔진이 이미 렌더러를 import하고 있어 순환이 된다.
//   그래서 **아무것도 import하지 않는** 이 파일에 모은다.
//
// 🗑️ 도발(taunt)은 **게임에서 제거됐다.** → DECISIONS #84
//    전장에 소환수가 있으면 본체를 칠 수 없는 규칙(#81)이 들어오면서
//    도발이 하던 "본체를 막는다"는 일을 전장 자체가 하게 됐다.
//    남겨두니 "전장의 누구부터 맞는가"만 정하는 반쪽 규칙이 되어,
//    하스스톤식 도발과 유희왕식 전장 차단이 한 판에 섞이는 위화감만 남았다.
//    이제 공격자는 상대 전장의 소환수 중 **아무나** 고른다.

/** 스킬 객체 꺼내기 (카드마다 skills[0] / skill 두 형태가 섞여 있다) */
function skillOf(card) {
  if (!card) return null;
  return card.skill || (Array.isArray(card.skills) && card.skills[0]) || null;
}

/**
 * ⚔️ 이 카드가 **직접 공격**(상대 전장을 무시하고 본체 타격)을 갖는가.
 *
 * ⚠️ `directAttack`이 사는 곳이 두 군데다 — 최상위와 skill 안.
 *    한쪽만 읽으면 조용히 무효가 된다. 반드시 이 함수를 쓰세요.
 */
export function readDirectAttack(card) {
  if (!card) return false;
  if (card.directAttack) return true;
  const skill = skillOf(card);
  return !!(skill && skill.directAttack);
}

// ============================================================
// 🔑 키워드 표 — 이 파일의 본래 일 (DECISIONS #150)
// ------------------------------------------------------------
// 유저 요청: *"키워드 카드군 같은 것도 좋을 것 같은데?"*
//
// 이 파일은 "카드가 가진 **규칙 변경 키워드**를 읽는 단일 소스"라고 스스로 적어 놓고
// `readDirectAttack` 하나만 갖고 있었다. 나머지 키워드는 각자 스킬 필드를 직접 읽었고,
// 그래서 **"이 카드가 무슨 키워드를 갖는가"를 묻는 방법이 없었다.**
//
// 표가 생기면 `comboScope: 'keyword'`가 성립한다 — 카드군·속성·종족을 넘나들어
// **관통 덱 · 흡혈 덱 · 드로우 덱**이 만들어진다. 유희왕의 "카운터 함정" 묶음 같은 자리다.
//
// ⚠️ 여기 담는 것은 **플레이어에게 뱃지로 보이는** 것만이다. 안 보이는 것으로 덱을 묶으면
//    무엇이 기여하는지 알 수 없다 (규칙 71).
// ⚠️ 값의 문턱을 표에 적는다 — `multiHit: 1`은 연타가 아니다.
// ============================================================
export const CARD_KEYWORDS = {
  multiHit:     { label: '연타',     has: (s) => (parseInt(s.multiHit) || 1) > 1 },
  lifesteal:    { label: '흡혈',     has: (s) => (parseFloat(s.lifestealPercent) || 0) > 0 },
  pierceShield: { label: '실드 관통', has: (s) => s.pierceShield === true },
  crit:         { label: '치명타',   has: (s) => (parseFloat(s.critChance) || 0) > 0 },
  drawCards:    { label: '드로우',   has: (s) => (parseInt(s.drawCards) || 0) > 0 },
  manaGain:     { label: '마나 수급', has: (s) => (parseInt(s.manaGain) || 0) > 0 },
  doubleCast:   { label: '더블캐스트', has: (s) => s.doubleCastNext === true },
  invulnerable: { label: '무적',     has: (s) => (parseInt(s.invulnerableTurns) || 0) > 0 },
  execute:      { label: '처형',     has: (s) => (parseFloat(s.executeThreshold) || 0) > 0 },
  destroy:      { label: '파괴',     has: (s) => (parseInt(s.destroy) || 0) > 0 },
  searchDeck:   { label: '덱 서치',  has: (s) => (parseInt(s.searchDeck) || 0) > 0 },
  summonToken:  { label: '토큰 소환', has: (s) => (parseInt(s.summonToken) || 0) > 0 },
  // ⚠️ 직접공격은 최상위와 skill 양쪽에 산다 — 그래서 카드를 함께 본다 (위 주석 참고)
  directAttack: { label: '직접공격',  has: (s, card) => readDirectAttack(card) }
};

export const CARD_KEYWORD_KEYS = Object.keys(CARD_KEYWORDS);

/**
 * 🎁 **연계로 부여할 수 있는** 키워드 (DECISIONS #153).
 *
 * 13종 중 둘뿐이다. 엔진이 전투 중에 읽는 것이 그 둘밖에 없기 때문이다 — 실측:
 *   · `directAttack`  → `canAttackFace(defenderMinions, attacker)`가 **소환수에서** 읽는다
 *   · `pierceShield`  → `dealFaceDamage`가 **진영 버프**(`side.buffs.pierceShield`)에서 소모한다
 *   · 나머지 11종(연타·흡혈·치명타·드로우·마나·더블캐스트·무적·처형·파괴·덱서치·토큰)은
 *     **카드 효과 해석기 전용**이다. 소환수에 얹어도 아무도 읽지 않는다.
 *
 * ⚠️ 여기에 "읽히지 않는" 키워드를 넣지 마세요 — 화면에는 부여됐다고 뜨는데 아무 일도
 *    일어나지 않는 죽은 기능이 됩니다 (규칙 92·163). 읽는 자리를 먼저 만들고 넣으세요.
 * ⚠️ 무적은 넣지 마세요 — legendary 전용 프리미엄이고, 매 턴 터지는 연계에 얹으면
 *    밸런스를 잡을 수 없습니다 (archetype-combos.js의 설계 원칙).
 *
 * 컨셉(`comboKeywords`)은 13종 전부를 쓸 수 있다 — 그쪽은 **부여**가 아니라
 * "그 키워드를 실제로 깔았는가"를 읽는 조건·비례이므로 새 엔진 훅이 필요 없다.
 */
export const GRANTABLE_KEYWORDS = ['pierceShield', 'directAttack'];

export function isGrantableKeyword(key) {
  return GRANTABLE_KEYWORDS.includes(key);
}

/** 프롬프트 enum — 표에서 파생한다 (규칙 199) */
export function cardKeywordEnum() {
  return CARD_KEYWORD_KEYS.join('|');
}

export function isCardKeyword(key) {
  return Object.prototype.hasOwnProperty.call(CARD_KEYWORDS, key);
}

/** 이 카드가 가진 키워드 키 목록. 없으면 빈 배열. */
export function readCardKeywords(card) {
  if (!card) return [];
  const s = skillOf(card) || {};
  return CARD_KEYWORD_KEYS.filter(k => {
    try { return !!CARD_KEYWORDS[k].has(s, card); } catch (e) { return false; }
  });
}

/** 이 카드가 그 키워드를 갖는가. 모르는 키는 **항상 false**다 (아래 주석 참고). */
export function hasCardKeyword(card, key) {
  // 🐛 모르는 키에 true를 돌려주면 `comboScope: 'keyword'`가 `any`와 같아지면서
  //    위력 배수만 높은 상위호환이 된다. 안 밝혔으면 아무도 기여하지 않는다.
  if (!isCardKeyword(key)) return false;
  return readCardKeywords(card).includes(key);
}

/** 사람이 읽는 이름 (뱃지·안내문이 같은 표를 읽는다 — 규칙 147과 같은 사정) */
export function describeCardKeyword(key) {
  return isCardKeyword(key) ? CARD_KEYWORDS[key].label : '';
}

/**
 * 🔩 **합체 재료** — 이 카드를 내려면 전장(또는 손패)에 있어야 하는 카드 이름들 (DECISIONS #180).
 *
 * 유저 안: *"필드에 특정 카드들이 있으면 합체한 강력한 카드 나오기"*.
 * 이름으로 가리킨다 — id는 팩마다 새로 생기고(`pack-…`) 유저 카드끼리 맞출 수가 없다.
 *
 * ⚠️ **읽는 자리는 여기 하나**다. `card.fusionMaterials`를 직접 읽으면 공백·중복·상한 처리가
 *    호출부마다 갈린다 (규칙 116·202와 같은 사정).
 */
export const FUSION_MAX_MATERIALS = 3;

export function readFusionMaterials(card) {
  const raw = card && card.fusionMaterials;
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const v of raw) {
    const s = String(v || '').trim();
    if (!s || out.includes(s)) continue;   // 같은 재료를 두 번 요구하지 않는다(한 장으로 둘을 못 낸다)
    out.push(s);
    if (out.length >= FUSION_MAX_MATERIALS) break;
  }
  return out;
}

/** 이 카드가 합체 소환을 요구하는가 */
export function needsFusion(card) {
  return readFusionMaterials(card).length > 0;
}
