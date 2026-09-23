// card-design-roll.js - 카드 **성향**과 **함정 발동조건**을 코드가 먼저 굴린다 (DECISIONS #102)
//
// 왜 코드가 굴리나: 4B 모델에게 "다양하게 만들어라"는 말은 통하지 않는다. 늘 같은 것을 고른다 —
//   · 효과: 소환수·주문 가릴 것 없이 **적 피해**를 단다 (실측: 보관함 대부분이 damage 카드, 바닐라 0장에 가깝다)
//   · 함정: 발동조건을 안 적거나 늘 foePlaysUnit — sanitize 기본값도 foePlaysUnit이라 전부 "상대가 소환수를 낼 때"였다
// 그래서 카드팩 #93(새 카드군 슬롯)처럼 **슬롯마다 코드가 하나를 굴려 지시하고, 응답 뒤 코드로 강제**한다.
// 카드군·속성·등급도 이미 그렇게 정한다 — 성향과 함정 조건만 LLM 취향에 맡겨져 있었다.
//
// ⚠️ 여기서는 효과를 **지어내지 않는다**(규칙 35). 성향에 안 맞는 효과를 **빼고**, 소환수가 빈손이면 바닐라다.
//    주문·함정은 효과가 전부라 빈손이면 성향에 맞는 **최소 1개**(방어막/드로우/피해)만 굴려 넣는다 — 호출부의 몫.

import { TRAP_TRIGGERS } from './trap-system.js';
import { RACE_CONFIG, canHaveRaces } from './races.js';   // 🧬 커스텀 종족 판별용 (races.js는 import 0이라 순환 없음)
// 🎭 카드군의 컨셉 디자인(커브·타입 성향)은 표 하나에서 나온다 (DECISIONS #182).
//    config는 archetype-identity를 import하지만 그 반대는 없어서 순환이 아니다.
import { ARCHETYPE_PLAYSTYLES, ELEMENT_POLICIES, ELEMENT_OPPOSITES } from './archetype-identity.js';
import { COST_CURVE_WEIGHTS, ACTIVATED_RULES } from './config.js';
import { activationCostEnum } from './activation-cost.js';   // ⚡ 기동 비용 enum은 표에서 (규칙 199)

/** 효과 성향 — 타입별 가중치. 소환수는 바닐라·방어·유틸을 합쳐 70%로 "소환수 = 몸"이 되게 한다. */
export const EFFECT_ROLE_WEIGHTS = {
  unit:      { vanilla: 25, defensive: 25, utility: 20, offensive: 30 },
  spell:     { defensive: 25, utility: 30, offensive: 45 },
  trap:      { defensive: 35, utility: 25, offensive: 40 },
  structure: null   // 건축물은 패시브가 정체성 — 성향을 굴리지 않는다
};

/** 성향별 허용 효과 필드. 목록에 없는 효과는 응답에서 뺀다. */
export const ROLE_ALLOWED_FIELDS = {
  defensive: new Set(['shield', 'heal', 'damageReduction', 'invulnerableTurns', 'maxHpGain']),
  utility:   new Set(['drawCards', 'manaGain', 'searchDeck', 'summonToken', 'doubleCastNext', 'shield']),
  offensive: null   // 제한 없음
};

const OFFENSIVE_FIELDS = ['damage', 'multiHit', 'destroy', 'attackDown', 'silence', 'lifestealPercent', 'critChance',
  'executeThreshold', 'pierceShield', 'directAttack', 'isAoeSpell'];
// 🐛 여기 빠진 효과는 "효과가 아닌 것"이 된다 (DECISIONS #212).
//    `destroyStructure`·`disableStructure`·`transform`·`evolve`가 빠져 있어서:
//      · destroyStructure만 가진 주문 → `hasAnyEffect` false → **폴백 효과가 덧붙었다**
//      · transform만 가진 소환수 → `isVanilla`로 찍혀 🃏 바닐라로 **표시되면서 실제로는 변신했다**
//    ⚠️ 새 효과를 `EFFECT_COSTS`에 넣으면(금지사항 8) 여기에도 넣으세요 —
//       하네스가 `EFFECT_COSTS` 전체와 대조해 지킵니다(`trapTrigger`만 예외 — 규칙 41).
const ALL_EFFECT_FIELDS = [...OFFENSIVE_FIELDS, 'shield', 'heal', 'damageReduction', 'thornsPercent', 'invulnerableTurns', 'maxHpGain',
  'destroyStructure', 'disableStructure', 'transform', 'evolve', 'elementShift', 'fuseSummon', 'aura',
  'drawCards', 'manaGain', 'searchDeck', 'summonToken', 'doubleCastNext', 'discardCard'];

function weightedPick(weights, rng) {
  const entries = Object.entries(weights);
  const total = entries.reduce((s, [, w]) => s + w, 0);
  let r = rng() * total;
  for (const [k, w] of entries) { r -= w; if (r < 0) return k; }
  return entries[entries.length - 1][0];
}

/** 이 카드의 효과 성향. 건축물은 null. (이미지·기획 코드라 Math.random을 써도 락스텝과 무관하다) */
export function rollEffectRole(cardType = 'unit', rng = Math.random) {
  const w = EFFECT_ROLE_WEIGHTS[cardType] || EFFECT_ROLE_WEIGHTS.unit;
  return w ? weightedPick(w, rng) : null;
}

/** 성향을 LLM에게 지시하는 문장. 프롬프트 끝에 붙인다. */
export function effectRoleDirective(role, cardType = 'unit') {
  if (!role) return '';
  const head = `\n\n🎭 이 카드의 효과 성향은 **${role}**이다 (시스템이 정했다 — 반드시 따를 것):\n`;
  if (role === 'vanilla') {
    // 🃏 바닐라는 "덜 만드는 카드"가 아니라 **효과 대신 인물로 값을 하는 카드**다.
    //    🐛 예전 문구는 이 자리(프롬프트 맨 끝, 가장 힘이 실린다)에서 "효과 수치는 전부
    //       0/생략"이라 말하고 채울 필드로 둘만 들었다. 4B 모델에게 "생략"은 프라이밍이라
    //       (규칙 157) 이름·그림 시드까지 빠진 응답이 왔고, 카드가 팩 컨셉 이름과 정해진
    //       폴백 문구로 떨어져 **한 팩에 같은 이름이 여럿** 나왔다 (유저 신고).
    //       그래서 부정문("생략")을 없애고 **채워야 할 것을 이름으로** 말한다.
    return head +
      `- 효과 수치(damage/shield/heal/statusEffect 등)는 전부 0이고 "isVanilla": true 다.\n` +
      `- 효과가 없는 만큼 **스탯을 등급 상한 가까이** 준다.\n` +
      `- ⚠️ 나머지 항목은 **평소와 똑같이 전부 채운다.** 특히 "name"(독창적인 카드 이름),\n` +
      `  "visualSeeds"(그림 묘사), "themeName"은 반드시 쓴다 — 효과가 없을수록 이름과 그림이\n` +
      `  이 카드의 전부다.\n` +
      `- "flavorText"에 세계관 한 줄(40자 이내). 효과처럼 읽히면 안 된다.`;
  }
  if (role === 'defensive') {
    return head +
      `- 방어·회복 계열만: shield / heal / damageReduction / invulnerableTurns / maxHpGain 중 1~2개.\n` +
      `- ❌ damage·multiHit·destroy·attackDown·상태이상(statusEffect)은 넣지 않는다. 피해가 있으면 시스템이 지운다.\n` +
      `- targetSide는 heal이 있으면 "ally", 아니면 "self".`;
  }
  if (role === 'utility') {
    return head +
      `- 자원·전개 계열만: drawCards / manaGain / searchDeck / summonToken / doubleCastNext 중 1~2개 (+작은 shield 가능).\n` +
      `- ❌ damage·상태이상·destroy는 넣지 않는다. 피해가 있으면 시스템이 지운다.\n` +
      `- targetSide는 "self".`;
  }
  // offensive
  return head +
    `- 공격 계열: damage(+multiHit/상태이상/destroy/attackDown 중 0~1개). ${cardType === 'unit' ? '소환수는 효과 1개로 절제.' : ''}\n` +
    `- targetSide는 "foe".`;
}

/**
 * 성향에 안 맞는 효과를 **뺀다** (지어내지 않는다). 응답 뒤 코드 강제.
 * @returns {{ skill, removed: string[], hasEffect: boolean }}
 */
export function enforceEffectRole(skill, role) {
  const s = { ...(skill || {}) };
  if (s.statusEffect) s.statusEffect = { ...s.statusEffect };
  const removed = [];
  if (!role) return { skill: s, removed, hasEffect: hasAnyEffect(s) };

  if (role === 'vanilla') {
    for (const k of ALL_EFFECT_FIELDS) {
      if (s[k] && s[k] !== 0 && s[k] !== false) removed.push(k);
      if (k === 'multiHit') s[k] = 1; else if (typeof s[k] === 'boolean') s[k] = false; else if (s[k] !== undefined) s[k] = 0;
    }
    if (s.statusEffect && s.statusEffect.type && s.statusEffect.type !== 'none') removed.push('statusEffect');
    s.statusEffect = { type: 'none', duration: 0, value: 0 };
    if (s.activated) { removed.push('activated'); delete s.activated; }   // ⚡ 바닐라는 기동도 없다 (#261)
    s.isVanilla = true;
    return { skill: s, removed, hasEffect: false };
  }

  const allowed = ROLE_ALLOWED_FIELDS[role];
  if (allowed) {
    for (const k of ALL_EFFECT_FIELDS) {
      if (allowed.has(k)) continue;
      const on = k === 'multiHit' ? (s[k] || 1) > 1 : (typeof s[k] === 'boolean' ? s[k] : (s[k] || 0) > 0);
      if (on) removed.push(k);
      if (k === 'multiHit') s[k] = 1; else if (typeof s[k] === 'boolean') s[k] = false; else if (s[k] !== undefined) s[k] = 0;
    }
    // 상태이상은 전부 공격 계열이다
    if (s.statusEffect && s.statusEffect.type && s.statusEffect.type !== 'none') { removed.push('statusEffect'); s.statusEffect = { type: 'none', duration: 0, value: 0 }; }
    if (s.isVanilla) s.isVanilla = false;
  }
  return { skill: s, removed, hasEffect: hasAnyEffect(s) };
}

export function hasAnyEffect(s = {}) {
  return ALL_EFFECT_FIELDS.some(k => k === 'multiHit' ? (s[k] || 1) > 1 : (typeof s[k] === 'boolean' ? s[k] : (s[k] || 0) > 0))
    || !!(s.statusEffect && s.statusEffect.type && s.statusEffect.type !== 'none')
    || !!s.passiveEffect
    || !!s.activated;   // ⚡ 기동만 가진 카드도 효과가 있다 (DECISIONS #261)
}

// ── 🪤 함정 발동조건 ─────────────────────────────────────────
const TRAP_TRIGGER_WEIGHTS = {
  foePlaysUnit: 18, foePlaysSpell: 14, foePlaysStructure: 7, foeTrapActivates: 5,
  foePlaysElement: 12, foePlaysArchetype: 8, foePlaysKeyword: 8, foeAttacks: 15, selfLowHp: 8, foeShielded: 5
};
const ELEMENTS = ['fire', 'water', 'lightning', 'holy', 'dark', 'nature'];
const KEYWORD_CONDITIONS = ['pierceShield', 'doubleCastNext', 'statusEffect', 'multiHit', 'drawCards', 'directAttack'];

/**
 * 함정 하나의 발동조건을 굴린다. 조건값이 필요한 종류는 문맥에서 채운다.
 * @param ctx { element, themeName, themeKeyword } — 카드 속성·카드군(있으면)
 * @returns {{ trapTrigger, condition: object|undefined, label }}
 */
export function rollTrapTrigger(ctx = {}, rng = Math.random) {
  const key = weightedPick(TRAP_TRIGGER_WEIGHTS, rng);
  const spec = TRAP_TRIGGERS[key];
  let condition;
  if (spec && spec.needs === 'element') {
    // 상대 속성 — 내 속성과 다른 것을 고른다 (같은 속성이면 "내 카드군 상대" 함정이 아니다)
    const pool = ELEMENTS.filter(e => e !== ctx.element);
    condition = { element: pool[Math.floor(rng() * pool.length)] };
  } else if (spec && spec.needs === 'archetype') {
    const want = ctx.foeThemeName || ctx.themeName || ctx.themeKeyword;
    if (!want) return rollFallback(ctx, rng);   // 카드군 문맥이 없으면 카드군 조건은 뺀 채 다시 굴린다
    condition = { archetype: want };
  } else if (spec && spec.needs === 'keyword') {
    condition = { keyword: KEYWORD_CONDITIONS[Math.floor(rng() * KEYWORD_CONDITIONS.length)] };
  }
  return { trapTrigger: key, condition, label: spec ? spec.label : key };
}

function rollFallback(ctx, rng) {
  const { foePlaysArchetype, ...rest } = TRAP_TRIGGER_WEIGHTS;
  const key = weightedPick(rest, rng);
  const spec = TRAP_TRIGGERS[key];
  let condition;
  if (spec && spec.needs === 'element') condition = { element: ELEMENTS.filter(e => e !== ctx.element)[Math.floor(rng() * 5)] };
  else if (spec && spec.needs === 'keyword') condition = { keyword: KEYWORD_CONDITIONS[Math.floor(rng() * KEYWORD_CONDITIONS.length)] };
  return { trapTrigger: key, condition, label: spec ? spec.label : key };
}

/** 함정 발동조건을 LLM에게 지시하는 문장 */
export function trapTriggerDirective(plan) {
  if (!plan) return '';
  const cond = plan.condition ? ` "condition": ${JSON.stringify(plan.condition)},` : '';
  return `\n\n🪤 이 함정의 발동조건은 **${plan.label}**이다 (시스템이 정했다 — 반드시 따를 것):\n` +
    `- "trapTrigger": "${plan.trapTrigger}",${cond} 그대로 쓴다. 효과와 설명문은 이 조건에서 발동하는 장면으로 짓는다.`;
}

// ============================================================
// 🧬 새 종족 슬롯 — 코드가 굴리고 LLM은 따른다 (DECISIONS #108)
// ============================================================
//
// 규칙 93과 같은 사정이다: "기존 것을 재사용하라"와 "새로 만들어도 된다"를 **함께** 주면
// 4B 모델은 늘 재사용을 고른다 (카드군이 실제로 한 번도 안 생겼다). 그래서 확률을 코드가 굴려
// 그 슬롯에만 창작 지시문을 넣는다.
//
// 확률이 낮은 이유: 종족의 값은 "같은 종족이 여럿 모인다"에서 나온다. 자주 만들면
// 시너지가 희석된다. 등록 쪽에도 유사도 게이트와 총량 상한이 따로 있다(race-service.js).

export const NEW_RACE_CHANCE = 0.15;

/** 이번 카드가 새 종족을 만들 슬롯인가 */
export function rollNewRaceSlot(rng = Math.random) {
  return rng() < NEW_RACE_CHANCE;
}

/**
 * 종족 **추첨** — LLM에게 고르게 하지 않는다 (DECISIONS #109).
 *
 * 🐛 효과 성향·함정 조건과 **완전히 같은 사정**이다(규칙 108): 4B 모델에게 목록을 주고 고르라고 하면
 *    거의 전부 human이 나온다. 다양성은 코드가 굴려 만들고, LLM은 그 종족에 맞게 **그리게** 한다.
 *
 * 타입별 가중치가 다른 이유: 주문·함정은 개체가 아니라 사건이라 대개 종족이 없고,
 * 건축물은 있다면 기물이다. 종족이 붙어야 자연스러운 것은 소환수다.
 */
const RACE_ROLL_WEIGHTS = {
  unit:      { __none: 6, human: 26, beast: 13, undead: 10, demon: 10, construct: 9, fae: 9, aberration: 9, dragon: 8 },
  spell:     { __none: 85, human: 5, demon: 4, fae: 3, aberration: 3 },
  // 🏞️ 건축물은 **필드·배경**이라 종족이 없다 (DECISIONS #172). 표를 비우지 않고
  //    `__none: 100`으로 남겨 둔다 — 표에 항목이 없으면 unit 규칙으로 떨어진다(규칙 163).
  structure: { __none: 100 },
  trap:      { __none: 80, aberration: 8, fae: 6, undead: 6 }
};

/** LLM이 만든 종족에도 추첨 기회를 준다 — 안 그러면 한 번 만들고 다시는 안 쓰인다 */
const CUSTOM_RACE_WEIGHT = 6;

/**
 * ⏳ 진화 조건 추첨 (DECISIONS #179).
 *
 * 유저 지적: *"진화는 조건이 있어야 하지 않을까?"* — 맞다. 조건이 없으면 진화는
 * "주문을 쓸 때만 되는 것"이거나 "그냥 되는 것" 둘 중 하나라 긴장이 없다.
 *
 * ⚠️ **표를 새로 만들지 않는다** — 연계 발동조건(`COMBO_TRIGGERS`)을 그대로 쓴다.
 *    두 벌이 되면 표에 조건을 더해도 진화가 못 고르는 죽은 선택지가 된다 (규칙 199).
 * 🚫 `boardEmpty`만 뺀다 — "내 전장이 비었을 때"는 전장에 서 있는 그 몸에게 **영원히 거짓**이다.
 *    나머지는 전부 진화 조건으로 말이 된다.
 * 🎲 코드가 굴려 **사실로 지시**한다 (규칙 108·123) — 4B 모델에게 고르라고 하면 늘 같은 것을 고른다.
 */
const EVOLVE_CONDITION_WEIGHTS = {
  always: 22,          // 다음 턴에 자란다 — 가장 순한 조건
  lateGame: 20,        // 5턴 이후
  lowHp: 12,           // 몰렸을 때 각성한다
  foeBoardFull: 10,    // 상대 전장이 꽉 찼을 때
  handRich: 10,        // 손패가 넉넉할 때
  deckLow: 8,          // 덱이 얇아졌을 때
  statusOnBoard: 8,    // 상대에게 상태이상이 깔렸을 때
  charged: 5,          // 카드군 충전이 쌓였을 때
  earlyGame: 5         // 초반에만 — 못 키우면 영영 못 키운다(도박)
};

/**
 * 🏷️ 새 카드군이 가질 **이름 키워드 개수** (DECISIONS #181).
 *
 * 🐛 유저 신고: *"멀티 키워드 카드군이 나오나? … 지금은 아예 안 나오네"* — 실측으로
 *    카드군 9개가 **전부 1개**였다. 정규화(`sanitizeThemeKeywords`)는 2~3개를 멀쩡히
 *    살리는데, **창설 지시문이 단수 필드 하나만** 요구하고 있었다 (규칙 198).
 *
 * ⚠️ "여러 개도 좋다"라고 말해 봐야 소용없다 — 4B 모델은 메뉴를 주면 가장 익숙한 틀로
 *    수렴한다(규칙 197). 개수를 **굴려서 사실로** 지시한다.
 * ⚠️ 기본은 여전히 **1개**다. 다중 키워드가 흔해지면 카드군 정체성이 흐려지고,
 *    속성 추첨 가중(규칙 239)과 달리 여기서는 "드물어서 특별한" 것이 맞다.
 */
const THEME_KEYWORD_COUNT_WEIGHTS = { 1: 72, 2: 21, 3: 7 };

export function rollThemeKeywordCount(rng = Math.random) {
  return Number(weightedPick(THEME_KEYWORD_COUNT_WEIGHTS, rng));
}

/** 키워드 개수를 LLM에게 **사실로** 알린다 (고르라고 하지 않는다) */
export function themeKeywordCountDirective(n) {
  if (!(n > 1)) {
    return `- "themeKeyword"는 2~4글자 한국어 명사 하나. "themeKeywords"에는 그 하나만 넣는다.`;
  }
  return `- 이 카드군은 이름 키워드를 **${n}개** 가진다 (시스템이 정했다).\n`
    + `  · "themeKeywords"에 ${n}개를 모두 적고, "themeKeyword"에는 그중 **대표 하나**를 적는다.\n`
    + `  · 서로 **다른 축**의 낱말을 골라라 — 한 세계관을 이루되 같은 말의 변형이면 안 된다\n`
    + `    (좋은 예: "메테오"+"천체" · "서리"+"뇌정" / 나쁜 예: "화염"+"불꽃").\n`
    + `  · 카드 이름에는 ${n}개 중 **아무거나 하나**만 써도 된다 — 다 넣으면 이름이 길어진다.`;
}

// ═══════════════════════════════════════════════════════════════════
// 🎭 카드군의 **컨셉 디자인**이 실제 추첨을 기울인다 (DECISIONS #182)
//
// 유저 질문: *"저코스트 전개 덱이다 · 고코스트 지속 운영 덱이다 · 함정 위주 덱이다 —
//   이런 컨셉이 저장되고 유지되냐"*. 저장은 되고 있었다(`theme.playstyle`).
//   🐛 유지가 안 됐다: 커브는 `COST_CURVE_WEIGHTS`, 타입은 22/13/10% 고정 상수로 굴러서
//      **어느 카드군이든 같은 덱**이 나왔다. 프롬프트로는 말하고 있었지만 코드가 이긴다(규칙 240).
//
// ⚠️ 기울이되 **없애지는 않는다** — 곱셈 가중이라 어떤 타입·코스트도 확률이 0이 되지 않는다.
//    "함정 위주 덱"도 소환수를 낸다. 축을 죽이면 카드군이 아니라 단일 타입 더미가 된다.
// ⚠️ 컨셉 자체를 고르는 것은 **LLM의 자유**다(유저 요청). 코드는 고른 것을 **지킬** 뿐이다.
// ═══════════════════════════════════════════════════════════════════

/** 표의 가중치에 성향 배율을 곱해 하나 고른다 (배율이 없으면 표 그대로) */
function tiltedPick(entries, tilt, rng) {
  const pool = entries.map(([k, w]) => [k, w * (tilt && tilt[k] != null ? tilt[k] : 1)]);
  const total = pool.reduce((s, e) => s + e[1], 0);
  let roll = rng() * total;
  for (const [k, w] of pool) { roll -= w; if (roll <= 0) return k; }
  return pool[pool.length - 1][0];
}

function tiltOf(playstyle, field) {
  const p = ARCHETYPE_PLAYSTYLES[playstyle];
  return p ? p[field] : null;
}

/**
 * 💎 카드군의 커브 성향을 반영해 코스트를 굴린다.
 * @param maxCost 등급이 허용하는 상한 (그 위는 아예 후보가 아니다)
 * @param playstyle 카드군의 플레이스타일 키 (없으면 기본 커브)
 */
export function rollCostForPlaystyle(maxCost = 6, playstyle = null, rng = Math.random) {
  const entries = COST_CURVE_WEIGHTS.filter(e => e.cost <= maxCost).map(e => [e.cost, e.w]);
  if (!entries.length) return 1;
  return Number(tiltedPick(entries, tiltOf(playstyle, 'costTilt'), rng));
}

/** 기본 타입 배분 — 소환수 55 · 주문 22 · 건축물 13 · 함정 10 (카드팩에 박혀 있던 값) */
export const CARD_TYPE_WEIGHTS = { unit: 55, spell: 22, structure: 13, trap: 10 };

/** 🃏 카드군의 성향을 반영해 카드 타입을 굴린다 (함정 위주 카드군은 함정이 많이 나온다) */
export function rollCardTypeForPlaystyle(playstyle = null, rng = Math.random) {
  return tiltedPick(Object.entries(CARD_TYPE_WEIGHTS), tiltOf(playstyle, 'typeTilt'), rng);
}

// ═══════════════════════════════════════════════════════════════════
// 🪜 큰 모델에게는 **재량**을 준다 (DECISIONS #186)
//
// 유저 지적: *"지금은 모델을 무조건 4B만 쓰는 게 아니잖아. API를 쓰면 고급 모델도
//   쓸 수 있으니까 너무 제약하는 건 안 좋을 것 같아"*
//
// 이 파일의 처방("코드가 굴려 **사실로** 지시한다")은 4B 실측에서 나왔다 — 메뉴를 주면
// 늘 같은 것을 고른다(규칙 108·123·197). 큰 모델에는 그 제약이 그냥 손해다.
//
// ⚠️ 굴림은 **그대로 둔다.** 큰 모델에도 값을 주되 "권장"이라고 말하고 바꿀 수 있게 한다 —
//    굴림을 없애면 모델이 값을 안 주는 순간 기본값으로 떨어져 다양성이 통째로 죽는다.
// ⚠️ 바꿀 수 **없는 것**을 함께 적는다. 소속·속성·타입·등급·코스트는 규칙이고, 이것까지
//    열면 슬롯 추첨(#112·#171·#182)이 무의미해진다.
// ═══════════════════════════════════════════════════════════════════

/** 굴린 값들을 "권장"으로 풀어 주는 한 문단. 작은 모델에는 빈 문자열(제약 유지). */
export function modelDiscretionDirective(large) {
  if (!large) return '';
  return `\n\n🪜 **재량 안내 (이 모델에만 해당)**
- 위에서 "시스템이 정했다"고 못 박은 값들 — 이름 키워드 개수 · 효과 성향 · 개체 수 ·
  이름 모양 · 진화 조건 — 은 **권장값**이다. 이 카드에 더 어울리는 선택이 있으면 바꿔도 된다.
  대신 **바꾼 값을 JSON에 정확히 적어라** (코드가 그 값을 읽는다).
- ⛔ 바꿀 수 없는 것: 카드군 소속 · 속성 · 카드 타입 · 등급 · 코스트. 이건 규칙이다.`;
}

/**
 * 🗒️ JSON 스키마에 넣는 `proposedEffects` 한 줄 (DECISIONS #189).
 *
 * 🐛 지시문에서 필드 이름을 부르기만 하고 **스키마에 안 넣었더니 15장 연속 0건**이었다.
 *    모델은 스키마를 채운다 — 규칙 42("프롬프트가 요구하면 응답을 읽어라")의 반대편이다:
 *    **응답에서 읽을 값이면 스키마에도 있어야 한다.**
 * 작은 모델에는 빈 줄 — 쓸 줄도 모르는 칸이 스키마를 늘리면 다른 칸의 정확도만 떨어진다.
 */
export function proposeEffectSchemaLine(large) {
  if (!large) return '';
  return `"proposedEffects": [{"name": "없는 효과의 이름", "description": "무엇을 하는 효과인가"}],   // 선택 — 구현에 없는 효과가 필요할 때만`;
}

/**
 * 🎭 카드군이 연계를 **여러 개** 선언하는 칸 (DECISIONS #240 · #241).
 *
 * ⚠️ **큰 모델에만 연다** (규칙 278). 작은 모델에 칸을 늘리면 쓸 줄 모르는 칸이 다른 칸의
 *    정확도만 깎는다 — `proposedEffects`와 같은 사정이다. 작은 모델이 `discharge` 하나만
 *    골라도 코드가 `stockpile`을 짝으로 붙이므로(#240) **동작에 구멍은 없다.**
 * ⚠️ 비워도 된다 — 평평한 `themeComboAction` 한 벌이 그대로 대표가 된다(규칙 206).
 */
export function themeCombosSchemaLine(large) {
  if (!large) return '';
  return `"themeCombos": [{"action": "연계", "trigger": "발동조건", "scaling": "증가방식", "statuses": ["선택 — 방출에 얹을 상태이상, 없으면 생략"]}],   // 선택 — 두 연계가 서로를 살릴 때만 (아래 🎭 참고)`;
}

/**
 * 💫 상태이상 **목록** 칸 (DECISIONS #256) — `themeCombosSchemaLine`과 같은 패턴이다.
 * ⚠️ 큰 모델에만 연다(규칙 278) — 작은 모델에는 쓸 줄 모르는 칸이 다른 칸의 정확도만 깎는다.
 * ⚠️ "둘이면 세다"로 읽히면 전부 둘이 된다(규칙 324) — 지속 턴을 **나눠 갖는다**고 못 박는다.
 */
export function themeStatusesSchemaLine(large) {
  if (!large) return '';
  return `"comboStatuses": ["comboStatus와 같은 선택지"],   // 선택 — 컨셉이 상태이상 **둘을 함께** 다룰 때만(예: 뇌염 = shock + burn). 최대 4개, 첫째가 comboStatus와 같아야 한다. 여럿이면 지속 턴과 세기를 나눠 가지므로 더 세지지 않는다 — 컨셉이 하나면 비워라`;
}

/**
 * 아직 없는 효과를 **대놓고 제안**하게 한다 (장부에 쌓여 구현 후보가 된다).
 *
 * 🐛 처음엔 "쓰고 싶으면 적어라"는 **선택**이었다 — 20장 연속 0건이었다(실측).
 *    지시문도 스키마 칸도 갖췄는데 모델은 선택 칸을 그냥 비운다. 규칙 197과 같은 사정:
 *    **고르라고 하면 안 고른다. 코드가 굴려 "이 슬롯은 제안 슬롯이다"라고 말해야 한다.**
 * @param mode 'off' | 'allow'(선택) | 'require'(이 슬롯은 반드시 하나)
 */
export function proposeEffectDirective(large, mode = 'allow') {
  if (!large || mode === 'off') return '';
  if (mode === 'require') {
    return `\n- 🆕 **이 카드는 "제안 슬롯"이다 (시스템이 정했다).** "proposedEffects"에 지금 엔진에 없는
  효과를 **정확히 하나** 적어라: [{"name":"영문_키_또는_짧은_이름","description":"무엇을 하는가"}].
  이 카드의 컨셉에서 자연스럽게 나오는 것으로, **기존 효과 목록으로는 표현할 수 없는** 것을 골라라.
  ⚠️ 그 효과는 **이번 카드에 적용되지 않는다**(엔진이 아직 모른다). 실제 효과 필드나 설명문에
     넣지 마라 — 카드에 적힌 것과 동작이 달라진다. 카드 자체는 기존 효과로 완성해라.`;
  }
  return `\n- 🆕 구현에 없는 효과를 쓰고 싶으면 "proposedEffects"에 [{"name":"…","description":"…"}] 로 적어라.
  그 효과는 **이번 카드에 적용되지 않지만**(엔진이 아직 모른다) 기록되어 다음 구현 후보가 된다.
  ⚠️ 실제 효과 필드나 설명문에는 넣지 마라 — 카드에 적힌 것과 동작이 달라진다.`;
}

/** 팩당 제안 슬롯은 **한 칸**이다 (창작 슬롯 #93과 같은 처방 — 도배하면 장부가 쓰레기가 된다) */
export const PACK_PROPOSE_SLOT_CHANCE = 1.0;

// ═══════════════════════════════════════════════════════════════════
// 🔑 **이름이 소속을 말하게 한다** (DECISIONS #197)
//
// 유저: *"홍련의 검사단이면 홍련의 어쩌구 저쩌구 이런 식으로 네이밍 되어야 하는 거 아니야?
//   근데 굳이 같은 카드군이라도 무조건 이 네이밍 규칙을 따를 필요 없잖아"*
//
// 실측이 그 말을 뒷받침했다 — 소속 카드 19장 중 **6장(32%)만** 이름에 키워드가 있었다.
// 원인은 프롬프트다: 소속 지시문이 *"키워드를 이름에 억지로 넣지는 마라"*라고 말하고 있었다.
// 그 문장은 #17(소속 판정 권위는 `themeId`)에서 왔는데, **판정과 표기를 구별하지 못했다.**
//
//   · 소속을 **정하는** 것은 `themeId`다 — 이름으로 판정하지 않는다 (그대로 유지).
//   · 소속이 **읽히는** 것은 이름이다 — 실제 TCG가 그렇게 한다 (여기가 비어 있었다).
//   · 키워드가 **하는 일**은 연계다 (`keywordVariety`·`perKeywordKind`) — 그대로 유지.
//
// 셋은 다른 축이다. "무조건은 아니게"는 확률로 표현한다 — 코드가 굴려 사실로 지시한다(규칙 197).
//
// ⚠️ **사후에 끼워 넣지 않는다** (금지사항 7b). 완성된 한국어 이름에 낱말을 밀어 넣으면
//    "천계기둥의 심판" → "의 심판" 같은 사고가 난다 (규칙 195 — 실제로 났다).
//    지시는 **작명 시점**에 하고, 어겨도 고치지 않는다.
// ═══════════════════════════════════════════════════════════════════

/** 소속 카드 10장 중 7장쯤은 이름에 키워드를 담는다 — 나머지는 분위기로만 잇는다 */
const KEYWORD_IN_NAME_CHANCE = 0.7;

export function rollKeywordInName(rng = Math.random) {
  return rng() < KEYWORD_IN_NAME_CHANCE;
}

/**
 * 🔤 **하위 키워드** — 컨셉이 부를 때만 LLM이 짓는다 (DECISIONS #202).
 *
 * 🐛 처음엔 속성에 묶고 **다속성이면 확률로 강제**했다. 유저가 잡았다:
 *    *"모든 멀티 속성 카드군이 그런 세부 키워드를 갖기를 바란 게 아닌데? 그냥 색채만
 *    그러면 좋은 건데. 꼭 속성에 한정될 필요도 없고 — 예를 들면 **천체의 하위로
 *    메테오나 유성** 이런 식도 가능하다는 거지"*
 *
 * 세 가지를 풀었다: **속성 무관** · **기반을 안 품어도 됨** · **강제하지 않음**.
 * ⚠️ 그래서 여기엔 **굴림이 없다.** "갈래가 있는 카드군인가"는 다양성 문제가 아니라
 *    그 카드군의 컨셉이다 — 규칙 197은 다양성이 필요한 축에 쓰는 처방이고, 여기 쓰면
 *    갈래가 안 어울리는 카드군에까지 갈래가 붙는다(실제로 그렇게 만들었다가 되돌렸다).
 */
export function subKeywordDirective() {
  return `\n- 🔤 **필요하면** 이 카드군에 **하위 키워드**를 둘 수 있다 (선택). 실제 TCG의
  「HERO」 밑 「E・HERO」·「D・HERO」, 또는 "천체" 밑 "메테오"·"유성" 같은 구조다.
  · 컨셉이 **여러 갈래로 나뉘는 카드군일 때만** 써라. 한 덩어리인 카드군에는 두지 않는다.
  · 쓸 거면 "subKeywords"에 2~6개: ["메테오", "유성", "혜성"]
  · ⚠️ 기반 키워드를 **품지 않아도 된다** — "메테오"는 "천체"를 안 품는다. 같은 세계관의
    **다른 이름**이면 된다.
  · ⚠️ 무엇으로 가를지는 네가 정한다 — 속성이어도 좋고 계보·분대·현상이어도 좋다.
  · ⚠️ 서로 한쪽이 다른 쪽에 포함되면 안 된다 (종류를 세는 데 쓴다). 각 2~12자.
  · 안 쓸 거면 "subKeywords"를 비워 둔다.`;
}


/**
 * 🆕 **창설 슬롯의 작명 지시** (DECISIONS #200).
 *
 * 🐛 `keywordInNameDirective`는 **소속이 못 박힌 슬롯에만** 붙어 있었다 — 창설 슬롯은
 *    키워드를 그 응답에서 짓느라 지시할 값이 없었기 때문이다. 그 결과 **카드군을 만든
 *    첫 카드가 자기 키워드를 안 다는** 일이 생긴다 (실측: [천공의 기록서]의 첫 카드
 *    "심연을 기록한 서판"은 갈래 "암야의 기록"을 안 달았다).
 *    값이 없으면 **값을 가리키는 말**로 지시하면 된다 — "네가 지은 themeKeyword".
 *
 * ⚠️ 창설 슬롯은 **늘 담게** 한다(확률을 굴리지 않는다). 첫 카드가 그 카드군의 본보기라,
 *    여기서 안 담으면 뒤따르는 카드들이 무엇을 흉내 낼지 알 수 없다.
 */
export function newArchetypeNameDirective(hasSubKeywords) {
  if (hasSubKeywords) {
    return `\n- 🔑 이 카드는 이 카드군의 **첫 카드**다. 위 "subKeywords"를 지었다면 그중\n`
      + `  **이 카드에 어울리는 하나**를 골라 이름에 **통째로** 담아라.\n`
      + `  · 뒤따르는 카드들이 이 이름을 본보기로 삼는다.`;
  }
  return `\n- 🔑 이 카드는 이 카드군의 **첫 카드**다. 네가 지은 **"themeKeyword"를 이름에 담아라**.\n`
    + `  · 위치는 자유다 (접두·가운데·뒤). 뒤따르는 카드들이 이 이름을 본보기로 삼는다.`;
}

/**
 * 🔤 이 카드군이 **파생형 키워드**를 쓰는가 (DECISIONS #199).
/**
 * 이름에 카드군 키워드를 담을지 **사실로** 알린다.
 * @param keywords 그 카드군의 이름 키워드 전부 (여럿이면 아무거나 하나)
 * @param carry    담을 것인가 (`rollKeywordInName`이 굴린 값)
 */
/**
 * 🎨 **속성을 수식어로 붙여 키워드를 변주하게 한다** (DECISIONS #198).
 *
 * 유저 제안: *"색채에 속성을 앞에 붙인 걸 키워드로 하든가 — 붉은 색채는 화염,
 *   검은 색채는 어둠 이런 식으로"*
 *
 * 카드군 **키워드**를 그렇게 쪼개지는 않았다. 이름 키워드는 상한이 3종인데(#152) 속성은
 * 6종이라 담기지 않고, 늘리면 작명·병합·소속 판정이 함께 끌려간다(규칙 206·208).
 * 대신 **이름에서** 그렇게 부르게 한다 — 비용이 0이고 효과는 유저가 말한 그대로다:
 * 카드 이름만 보고 그 카드의 속성까지 읽힌다. 다속성 카드군에서 특히 값을 한다
 * (`elementVariety` 연계가 눈에 보이게 된다).
 *
 * @param words 이 카드 속성의 한국어 낱말들 (`card-naming.js`의 표에서 온다 — 손으로 적지 않는다)
 */
function elementFlavorHint(words = []) {
  const list = (words || []).filter(Boolean).slice(0, 4);
  if (!list.length) return '';
  return `\n  · 🎨 이 카드의 속성을 **수식어로 앞에 붙이면** 좋다 — 같은 키워드라도 속성마다\n`
    + `    다르게 불리면 이름만 보고 속성이 읽힌다 (쓸 만한 낱말: ${list.join(' · ')}).`;
}

export function keywordInNameDirective(keywords = [], carry = true, elementWords = [], subKeywords = []) {
  const list = (keywords || []).filter(Boolean);
  if (!list.length) return '';
  // 🔤 **하위 키워드가 있으면 그중 하나를 담게 한다** (DECISIONS #199·#202).
  //    기반만 주면 갈래가 영영 안 생기고, 다양성 연계는 갈래를 센다.
  //    ⚠️ **어느 갈래인지는 모델이 고른다** — 무엇으로 가르는 카드군인지(속성·계보·현상…)는
  //       그 카드군마다 다르므로 코드가 고를 수 없다.
  const subs = (subKeywords || []).filter(Boolean);
  if (carry && subs.length) {
    return `\n- 🔑 이 카드군은 기반 키워드 **${list[0]}** 아래 갈래를 둔다: ${subs.map(s => `**${s}**`).join(' / ')}\n`
      + `  · 이 카드에 **어울리는 갈래 하나를 골라** 이름에 **통째로** 담아라 (앞·가운데 어디든).\n`
      + `  · ⚠️ 갈래를 쪼개거나 기반 키워드만 쓰면 안 된다 — 갈래가 드러나야 연계가 읽힌다.`;
  }
  // ⚠️ 조사가 받침에 따라 갈리는 문장을 쓰지 않는다 (규칙 220) — "홍련을"/"메테오를"을
  //    한 문장으로 못 쓴다. 프롬프트는 `korean-grammar.js`가 닿지 않는 자리다.
  const 하나 = list.length > 1
    ? `**${list.join(' / ')}** 중 **아무거나 하나만**`
    : `**${list[0]}**`;
  if (carry) {
    return `\n- 🔑 이 카드의 이름에 담을 키워드: ${하나} (시스템이 정했다).\n`
      + `  · 위치는 자유다 — 접두("${list[0]}의 …")여도, 이름 **가운데**여도, 뒤여도 된다.\n`
      + `    한 카드군의 카드가 전부 "${list[0]}의 ○○"이면 그것대로 지루하다.\n`
      + `  · 어색하게 붙이지 말고 **낱말이 뜻을 갖도록** 녹여라.${elementFlavorHint(elementWords)}`;
  }
  return `\n- 🔑 이 카드의 이름에는 키워드를 **담지 않는다** (시스템이 정했다).\n`
    + `  · 대신 **같은 결의 낱말**로 소속이 읽히게 하라 — 이 카드군의 세계관·분위기에서\n`
    + `    나온 이름이면 키워드가 없어도 같은 덱의 카드로 보인다.`;
}

// ═══════════════════════════════════════════════════════════════════
// 🎨 새 카드군의 **속성 정책**도 코드가 굴린다 (DECISIONS #190)
//
// 유저 지적: *"그러면 멀티 속성 카드군 같은 것도 좀 생각해야 하는 거 아니야?
//   내가 전에 만들라고 했던 것 같은데?"*
//
// 기능은 있었다 — `ELEMENT_POLICIES`(mono·dual·multi)와 `elements[]`, 그리고 다속성
// 카드군에 맞춘 추첨 가중(#171)까지. 🐛 그런데 **LLM이 만든 카드군 4개가 전부 mono**였다.
// 기본 카드군 8개 중 둘(보옥수·엘리멘틀 히어로)만 multi인데 그건 손으로 쓴 것이다.
// 원인은 늘 같다: `elementPolicy`가 **메뉴**라서 모델이 가장 단순한 것을 고른다(규칙 197).
//
// 부작용도 실측됐다 — 새 카드군 넷 중 물 둘·번개 둘로 **속성이 몰렸다.** 단일 속성만
// 나오면 카드군이 늘어도 속성 칸은 여섯 개뿐이라 컨셉이 겹칠 수밖에 없다.
// ═══════════════════════════════════════════════════════════════════

/** 단일이 여전히 다수다 — 정체성이 가장 뚜렷하고 연계도 설계하기 쉽다 */
const ELEMENT_POLICY_WEIGHTS = { mono: 60, dual: 30, multi: 10 };

export function rollElementPolicy(rng = Math.random) {
  return weightedPick(ELEMENT_POLICY_WEIGHTS, rng);
}

/**
 * 🎨 그 정책에 맞는 **실제 속성 집합**을 굴린다.
 *
 * @param primary 이 슬롯이 이미 뽑은 대표 속성 (이름·일러스트가 여기 맞춰져 있다)
 * @param pool    고를 수 있는 속성 전부
 * ⚠️ dual은 **상극을 피한다**(`ELEMENT_OPPOSITES`) — 넣어 봐야 `sanitizeElementPolicy`가
 *    떼어 내서 조용히 mono가 된다. 버릴 값을 굴리면 분포가 거짓말이 된다.
 */
export function rollElementSet(policy, primary, pool = [], rng = Math.random) {
  const all = (pool && pool.length) ? pool.slice() : Object.keys(ELEMENT_OPPOSITES);
  if (policy === 'multi') return all;
  if (policy !== 'dual') return [primary];
  const 상극 = ELEMENT_OPPOSITES[primary];
  const 후보 = all.filter(e => e !== primary && e !== 상극);
  if (!후보.length) return [primary];
  return [primary, 후보[Math.floor(rng() * 후보.length)]];
}

/** 속성 정책을 LLM에게 **사실로** 알린다 (고르라고 하지 않는다 — 규칙 197) */
export function elementPolicyDirective(policy, elements = []) {
  const spec = ELEMENT_POLICIES[policy] || ELEMENT_POLICIES.mono;
  const 목록 = elements.join(', ');
  const base = `- 🎨 이 카드군의 속성 정책은 **${spec.label}**이다 (시스템이 정했다).\n`
    + `  · "elementPolicy": "${policy}", "elements": [${elements.map(e => `"${e}"`).join(', ')}]\n`;
  if (policy === 'mono') return base + `  · 한 속성(${목록})으로만 구성된다.`;
  if (policy === 'dual') {
    return base
      + `  · **두 속성(${목록})을 함께 다루는 카드군**이다 — 둘 중 하나만 있는 것이 아니라\n`
      + `    두 힘이 만나는 지점이 이 카드군의 정체성이다. 컨셉과 이름에 그 만남이 보여야 한다.\n`
      + `    (예: 번개+자연 = 폭풍우 숲, 어둠+불 = 지옥불 / ❌ "번개 기사단"처럼 한쪽만 말하는 이름)`;
  }
  return base
    + `  · **여섯 속성을 모두 아우르는 카드군**이다 (엘리멘틀 히어로 같은 구성).\n`
    + `    속성마다 다른 얼굴을 가진 한 집단이고, **속성 전환·조합 자체가 컨셉**이어야 한다.`;
}

export function rollEvolveCondition(rng = Math.random) {
  return weightedPick(EVOLVE_CONDITION_WEIGHTS, rng);
}

/** 진화 조건을 LLM에게 **사실로** 알린다 (고르라고 하지 않는다 — 규칙 197) */
export function evolveConditionDirective(cond, label) {
  if (!cond) return '';
  return `\n\n⏳ 이 카드의 **진화 조건**은 "${cond}"(${label || cond})다 (시스템이 정했다).\n`
    + `- "evolveCondition": "${cond}" 를 그대로 쓴다.\n`
    + `- 플레이버와 그림에 **그 조건이 읽히게** 하라 — 무엇을 기다리는 존재인지가 카드에 보여야 한다.`;
}

// 🐛 여기에 **기본 종족**을 넘기면 안 된다. 타입 표가 일부러 뺀 종족(주문에 용족 같은)이
//    가중치 6으로 되살아나 "주문은 대개 종족이 없다"가 무너진다 (실측: 종족 없음 85% → 68%).
//    그래서 인자 이름이 customKeys다 — custom:true인 것만 넘기세요.

/**
 * 이 카드의 종족을 굴린다.
 * @param opts.allowed 카드군이 선호하는 종족 (있으면 **그 안에서만** 굴린다 — 카드군이 추첨보다 위다)
 * @param opts.customKeys LLM이 만든 종족 키만 (기본 8종을 넘기면 타입별 가중치가 무너진다)
 * @returns 종족 키, 또는 null(종족 없음)
 */
export function rollCardRace(cardType = 'unit', { allowed = [], customKeys = [], rng = Math.random } = {}) {
  // 🏞️ 종족을 못 갖는 타입(건축물)은 **카드군이 대표 종족을 선언했어도** 없음이다.
  //    호출부 규약에 기대지 않고 함수가 스스로 막는다 (규칙 124 — `allowed`가 먼저 이긴다).
  if (!canHaveRaces(cardType)) return null;
  if (Array.isArray(allowed) && allowed.length > 0) {
    return allowed[Math.floor(rng() * allowed.length)] || null;
  }
  const table = { ...(RACE_ROLL_WEIGHTS[cardType] || RACE_ROLL_WEIGHTS.unit) };
  for (const k of customKeys) {
    // 🐛 호출부를 믿지 않는다. **기본 종족**이 섞여 들어오면 타입 표가 일부러 뺀 종족이
    //    가중치 6으로 되살아나 "주문은 대개 종족이 없다"가 무너진다 (실측: 85% → 68%).
    if (!k || k === '__none' || table[k] !== undefined) continue;
    if (!RACE_CONFIG[k] || !RACE_CONFIG[k].custom) continue;
    table[k] = CUSTOM_RACE_WEIGHT;
  }
  const total = Object.values(table).reduce((a, b) => a + b, 0);
  let roll = rng() * total;
  for (const [k, w] of Object.entries(table)) {
    roll -= w;
    if (roll <= 0) return k === '__none' ? null : k;
  }
  return null;
}

/**
 * 종족 지시문. **고르라고 하지 않는다** — 코드가 정한 종족을 알려주고 그리게 한다 (DECISIONS #109).
 * @param rolled rollCardRace의 결과 (null이면 종족 없음)
 * @param label  그 종족의 한국어 이름 (플레이버 팩이 바꾼 이름이 들어온다)
 */
export function raceDirective(rolled, label, isNewSlot) {
  if (isNewSlot) {
    return `\n\n🧬 이 카드는 **새 종족을 만드는 슬롯**이다 (시스템이 정했다).\n` +
      `컨셉에 어울리는 종족을 하나 지어 "newRace"로 제안하라.\n` +
      `  "newRace": { "key": "영문 소문자 3~12자", "name": "한국어 종족명(2~5자)", "icon": "이모지 1개",\n` +
      `               "tags": ["그 종족을 그림으로 만드는 danbooru 태그 3~5개 — 이게 종족의 정의다"],\n` +
      `               "cycleRole": "none(기계 등) | host(걸리기만) | vector(걸기만) | both" }\n` +
      `- ⚠️ 이미 있는 종족과 태그가 비슷하면 시스템이 **흡수**한다. 정말 다른 그림일 때만 제안하라.`;
  }
  if (!rolled) {
    return `\n\n🧬 이 카드는 **종족이 없다** (시스템이 정했다). "races"는 빈 배열로 두고,` +
      ` 그림도 특정 종족의 생김새가 아니라 사건·사물·현상으로 묘사하라.`;
  }
  return `\n\n🧬 이 카드의 종족은 **${label}**("${rolled}")이다 (시스템이 정했다 — 반드시 따를 것).\n` +
    `- "races": ["${rolled}"] 그대로 쓴다. 다른 종족으로 바꾸지 마라.\n` +
    `- 이름·서사·그림 묘사(visualSeeds)를 **${label}답게** 짓는다. 종족은 그림에 직접 반영된다.`;
}

// ============================================================
// 👥 개체 수 — 일러스트에 몇 명이 나오는가 (DECISIONS #113)
// ============================================================
//
// 🐛 `solo`가 세 곳에 **박혀** 있었다: 소환수 구도 태그, 자연어→태그 패턴(1girl+solo),
//    폴백 시드. 그래서 카드 일러스트가 **예외 없이** 1인 초상이었다 —
//    유저 지적: "카드들 보면 개체가 여러 개 있는 카드 일러스트도 있잖아?"
//
// 다인 구도는 카드 게임에서 흔하다 (군단·쌍둥이·군체·의식 장면). 다만 **기본은 1인**이다:
//   · 카드는 205px로 작아서 여러 명을 넣으면 얼굴이 뭉개진다
//   · NovelAI도 인원이 늘수록 해부가 무너진다
// 그래서 소환수만, 낮은 확률로 늘린다. 주문·건축물은 대개 `no_humans`라 건드리지 않는다.

export const SUBJECT_COUNT_WEIGHTS = {
  // 소환수는 그 개체의 초상이다 — 대개 1인
  unit:      { 1: 78, 2: 17, 3: 5 },
  // 🎴 마법·함정은 **상황**이다 (DECISIONS #132). 시전자와 대상, 덮치는 쪽과 걸리는 쪽이
  //    함께 나오는 편이 유희왕식 일러스트에 가깝다. 그래서 2인 이상에 무게를 뒀다.
  //    🐛 예전에는 1인 고정(1:100)이라 인물이 나와도 혼자였고, 구도가 `no_humans`라 아예
  //       효과광만 나왔다 — "상황을 나타낸 이미지"가 될 수 없었다 (유저 지적).
  //    0인(인물 없는 순수 현상)도 남겨 둔다 — 폭발·결계처럼 그게 맞는 카드가 있다.
  spell:     { 0: 20, 1: 30, 2: 35, 3: 15 },
  trap:      { 0: 15, 1: 30, 2: 40, 3: 15 },
  // 건축물은 장소다 — 그 건조물이 주인공이므로 인물을 넣지 않는다
  structure: { 0: 100 }
};

/** 이 카드 일러스트에 등장할 개체 수 */
export function rollSubjectCount(cardType = 'unit', rng = Math.random) {
  const table = SUBJECT_COUNT_WEIGHTS[cardType] || SUBJECT_COUNT_WEIGHTS.unit;
  const total = Object.values(table).reduce((a, b) => a + b, 0);
  let roll = rng() * total;
  for (const [n, w] of Object.entries(table)) {
    roll -= w;
    if (roll <= 0) return parseInt(n, 10);
  }
  return 1;
}

/** LLM에게 인원을 알려 준다 — 서사·구도를 그 인원에 맞게 짓게 (규칙 108) */
export function subjectCountDirective(count = 1) {
  // 👥 0인 = 인물 없는 그림. 이것도 **말해 줘야 한다** (DECISIONS #134).
  //    🐛 0을 도입했는데 지시문이 `count <= 1`에서 빈 문자열을 돌려줘, LLM은 인물을 묘사하고
  //       태그 쪽만 `no_humans`를 세웠다 — 서로 싸우는 프롬프트가 됐다.
  if (count === 0) {
    return `\n\n👥 이 카드의 일러스트에는 **인물이 등장하지 않는다** (시스템이 정했다).\n` +
      `- 그림 묘사(visualSeeds)를 **현상·풍경·구조물**만으로 지어라 (폭발, 무너지는 유적, 솟아오른 결계 등).\n` +
      `- ❌ 사람·생물을 넣지 마라. 그것이 주인공이 아니다.`;
  }
  if (count === 1) return '';
  return `\n\n👥 이 카드의 일러스트에는 **${count}명**이 등장한다 (시스템이 정했다).\n` +
    `- 이름·서사·그림 묘사(visualSeeds)를 **${count}인 구도**로 지어라.\n` +
    `- 마법·함정이라면 **누가 누구에게** 무엇을 하는 장면인지 쓰는 편이 좋다 (시전자와 대상, 덮치는 쪽과 걸리는 쪽).\n` +
    `- ❌ "고독한 …", "홀로 선 …" 처럼 1인을 전제하는 표현은 쓰지 마라.`;
}

// ============================================================
// ⚡ 기동 효과 슬롯 (DECISIONS #261)
// ------------------------------------------------------------
// 칸을 "쓰고 싶으면 써라"로만 열면 모델은 비운다(규칙 197 — `proposedEffects`가 20장 연속 0건이었다).
// 그래서 코드가 **이 카드는 기동 슬롯**이라고 굴려서 사실로 지시한다.
// ⚠️ 큰 모델에만 연다(규칙 278) — 작은 모델에게 중첩 객체 칸은 다른 칸의 정확도만 깎는다.
// ⚠️ 몸이 있는 카드(소환수·건축물)만 — 마법·함정은 전장에 남지 않는다. 바닐라 성향이면 굴리지 않는다.
// ============================================================
export const ACTIVATED_SLOT_CHANCE = 0.3;

export function rollActivatedSlot(cardType, effectRole = null, rng = Math.random) {
  if (cardType !== 'unit' && cardType !== 'structure') return false;
  if (effectRole === 'vanilla') return false;
  return rng() < ACTIVATED_SLOT_CHANCE;
}

/** 스키마 칸 한 줄 — 기동 슬롯이고 큰 모델일 때만 */
export function activatedSchemaLine(large, on) {
  if (!large || !on) return '';
  // 🐛 처음엔 예시를 `"damage": 0, "shield": 0 …`으로 적었다 — 4B가 그대로 **전부 0**을 채워 기동이 떼였다(실험실 실측).
  //    예시가 곧 문법이다(규칙 198). 본 스키마처럼 **범위**로 적고, 하나 이상은 채우라고 말한다.
  return `"activated": {"name": "기동 이름", "damage": 0-15, "shield": 0-12, "heal": 0-12, "drawCards": 0-1, "attackDown": 0-3, "targetSide": "foe|ally|self", "activationCost": "${activationCostEnum()}"},   // ⚡ 기동 효과 — 효과 칸 중 **적어도 하나는 0보다 크게**. 아래 ⚡ 지시 참고`;
}

/** 지시문 — 규칙은 `ACTIVATED_RULES`에서 읽는다(규칙 168·199: 손으로 적으면 표와 갈라진다) */
export function activatedDirective(large, on) {
  if (!large || !on) return '';
  const R = ACTIVATED_RULES;
  return `\n- ⚡ **이 카드는 "기동 슬롯"이다 (시스템이 정했다).** "activated"에 **전장에 있는 동안 눌러 쓰는 두 번째 효과**를 하나 적어라.
  등장 효과(위 skill)와는 **따로** 동작한다 — 컨셉에서 "서 있는 동안 계속 할 수 있는 일"을 골라라(포탑이 쏜다 · 사제가 치유한다).
  · 기본은 한 턴 1번. 아주 작은 효과(피해 5 이하·방어막 4 이하 하나)는 한 턴 2번이 된다. 어떤 경우도 ${R.maxUses}번을 넘지 않는다.
  · 큰 효과(피해 15쯤 이상)는 **비용이 필수**다 — activationCost를 골라라. 안 고르면 시스템이 체력 희생을 붙인다.
  · ❌ 토큰 소환·덱 서치·진화·합체·더블캐스트·무적은 기동에 못 담는다(반복하면 판이 무너진다) — 적어도 떼인다.
  · 기동은 카드 값에 들어간다 — 강한 기동은 마나를 올린다.`;
}
