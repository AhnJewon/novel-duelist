// cycle-roles.js - 🧬 사이클 역할: **누가 걸 수 있고 누가 걸릴 수 있는가** (DECISIONS #107)
//
// 사이클(기생 → 성장 → 부화, `status-cycles.js`)은 다른 상태이상과 달리
// **아무한테나 걸리면 설정이 무너진다.** 기계에 기생충이 자랄 수는 없고,
// 인간이 남의 몸에 알을 심지도 않는다. 반대로 "기생하는 기계"는 만들 수 있어야 한다.
//
// ⚠️ 그래서 이건 **종족과 별개의 파라미터**다. 종족은 기본값만 제안하고,
//    최종 판단은 카드의 `cycleRole`이 한다. 종족으로 하드코딩하면
//    "기생 기계"·"알을 낳는 인간" 같은 예외 카드를 영영 만들 수 없다.
//
//   race(무엇인가)  →  기본 역할 제안  →  card.cycleRole(이 개체는 어떤가)  →  최종
//
// ── 두 방향을 **다른 층에서** 막는다 ──────────────────────────
//   받는 쪽 (host)  : **실행 시**. 걸 수 없는 대상이면 걸 수 있는 소환수로 넘긴다.
//                     대상이 하나도 없으면 불발하고 이유를 로그에 남긴다.
//   거는 쪽 (vector): **설계 시**(sanitize). 못 거는 카드에서 사이클 효과를 아예 뗀다.
//                     실행 시에 막으면 손에 든 순간부터 죽은 카드가 된다 — 그건 나쁜 카드지 규칙이 아니다.
//
// 이 파일은 races.js만 import한다 (races.js는 import 0). 순환이 없다.

import { RACE_CONFIG, readRaces } from './races.js';
// ⚥ 숙주 가능 여부는 성별이 정한다 (DECISIONS #140). card-sex는 races만 import하므로 순환이 없다.
import { canBeHost, readCardSex, isSexSubject, isLivingBody, canBear, canSire } from './card-sex.js';
// 🦠 매개는 "사이클 효과를 실제로 가졌는가"다. status-cycles는 status-effects·battle-rules만 본다.
import { isCycleStatus, STATUS_CYCLES } from './status-cycles.js';

/**
 * 역할 표. `canGive`/`canHost` 두 불리언의 네 조합이 전부다.
 * 🎭 로컬 플레이버 팩이 이름·아이콘을 덮을 수 있다 (속성·종족과 같은 경로).
 */
export const CYCLE_ROLES = {
  none:   { name: '무관', icon: '🚫', canGive: false, canHost: false, tags: [],
            desc: '사이클과 무관하다. 걸지도, 걸리지도 않는다 (기계·구조물).' },
  host:   { name: '숙주', icon: '🥚', canGive: false, canHost: true, tags: [],
            desc: '걸릴 수만 있다. 남에게 옮기지는 못한다.' },
  vector: { name: '매개', icon: '🦟', canGive: true,  canHost: false, tags: [],
            desc: '걸 수만 있다. 자기는 걸리지 않는다.' },
  both:   { name: '양쪽', icon: '♾️', canGive: true,  canHost: true, tags: [],
            desc: '걸 수도, 걸릴 수도 있다.' }
};

/**
 * 종족도 카드도 아무 말이 없을 때의 값.
 * `both`(제약 없음)인 이유: 종족이 없는 카드는 대부분 주문·건축물이고, 그건 **개체가 아니라
 * 외부에서 오는 힘**이다. 생물학적 제약을 걸 근거가 없다. 제약은 몸을 가진 것에만 건다.
 */
export const DEFAULT_CYCLE_ROLE = 'both';

export const CYCLE_ROLE_KEYS = Object.keys(CYCLE_ROLES);

export function isCycleRole(key) {
  return Object.prototype.hasOwnProperty.call(CYCLE_ROLES, key);
}

/**
 * 이 카드/개체의 사이클 역할. 우선순위: 카드가 직접 말한 것 > 종족 기본값 > DEFAULT.
 *
 * 종족이 둘이면 **더 넓은 쪽**을 쓴다 (canGive/canHost를 각각 OR).
 * 좁은 쪽을 쓰면 다종족 카드가 두 종족의 제약을 **동시에** 받아 거의 항상 `none`이 된다.
 */
export function readCycleRole(card) {
  if (!card) return DEFAULT_CYCLE_ROLE;
  if (isCycleRole(card.cycleRole)) return card.cycleRole;

  const races = readRaces(card);
  if (races.length === 0) return DEFAULT_CYCLE_ROLE;

  let give = false, host = false, sawAny = false;
  for (const r of races) {
    const key = RACE_CONFIG[r] && RACE_CONFIG[r].cycleRole;
    if (!isCycleRole(key)) continue;
    sawAny = true;
    give = give || CYCLE_ROLES[key].canGive;
    host = host || CYCLE_ROLES[key].canHost;
  }
  if (!sawAny) return DEFAULT_CYCLE_ROLE;
  return roleFor(give, host);
}

/** 두 불리언 → 역할 키 */
export function roleFor(canGive, canHost) {
  if (canGive && canHost) return 'both';
  if (canGive) return 'vector';
  if (canHost) return 'host';
  return 'none';
}

/** 이 개체에게 사이클을 **걸 수 있는가** (숙주가 될 수 있는가) */
/**
 * 숙주가 될 수 있는가 — 이제 **성별**이 정한다 (DECISIONS #140).
 *
 * 🐛 예전에는 `cycleRole.canHost`였다. 그 값은 화면에 "역할(성별)"로 보였는데 실제로는
 *    기생 여부라, 성인 팩에서 성별이 통째로 어긋났다. 몸의 문제는 몸이 정한다.
 */
/**
 * 🔄 **조건 래퍼** — 사이클마다 기믹은 같고 조건이 다르다 (DECISIONS #142).
 *
 * 씨 → 자람 → 부화라는 기계는 하나지만, "누가 걸리고 누가 거는가"는 사이클의 성격이 정한다.
 *   · 감염(기생) — **살아 있으면** 걸린다. 성별과 무관하다. 남성체 기사도 기생충에 감염된다.
 *                  거는 쪽에는 몸 조건이 없다 — 기계도 포자를 뿌리고 마법으로 심는다.
 *   · 번식(임신) — 받는 쪽은 여성체·양성체, 거는 쪽은 남성체·양성체. 몸의 방향이 조건이다.
 *
 * ⚠️ 몸 조건은 **몸을 가진 것(소환수)에만** 건다. 주문·함정·건축물은 외부에서 오는 힘이라
 *    성별이 없다 — 촉수 함정·음충 마법·기생 제단이 걸 수 있어야 한다 (DECISIONS #147).
 *
 * 🐛 예전에는 래퍼가 **하나**였다. 성별이 기생 숙주까지 정해서 남성체는 기생충에도
 *    감염되지 않았다 (유저 지적: "임신과 기생은 기믹은 같으나 조건이 상이하다").
 *
 * 🎭 어느 래퍼를 쓰는지는 `STATUS_CYCLES[type].gate`에 적힌다 — 팩이 기생을 임신으로
 *    재해석하면(`cycles.parasite.gate = 'breeding'`) 조건이 통째로 바뀐다. 데이터 주도다.
 */
export const CYCLE_GATES = {
  infection: {
    label: '감염',
    hostLabel: { yes: '숙주 가능', no: '숙주 불가' },
    canReceive: (entity) => isLivingBody(entity),
    canSeed: () => true
  },
  breeding: {
    label: '번식',
    hostLabel: { yes: '임신 가능', no: '임신 불가' },
    canReceive: (entity) => canBear(entity),
    // ⚠️ 몸 조건은 **몸을 가진 것에만** 건다 (DECISIONS #147).
    //    주문·함정·건축물은 개체가 아니라 **외부에서 오는 힘**이다 — 촉수 함정·음충 마법·
    //    기생 제단에 성별을 물을 근거가 없다. 소환수의 조건(남성체·양성체)은 그대로 남는다.
    //    🐛 예전엔 `canSire` 하나였다. 몸이 없는 카드가 무성으로 추론돼 sanitize가 효과를
    //       통째로 떼서, "기생 함정" 같은 카드를 **만들 수 없었다** (유저 지적).
    canSeed: (card) => (isSexSubject(card) ? canSire(card) : true)
  }
};

export const DEFAULT_CYCLE_GATE = 'infection';

/** 이 사이클이 쓰는 래퍼. 표에 없거나 모르는 값이면 감염으로 본다. */
export function gateFor(cycleType) {
  const spec = cycleType && STATUS_CYCLES[cycleType];
  const key = (spec && spec.gate) || DEFAULT_CYCLE_GATE;
  return CYCLE_GATES[key] || CYCLE_GATES[DEFAULT_CYCLE_GATE];
}

/**
 * 이 개체가 **받을 수 있는가**. 사이클 종류를 넘겨야 올바른 래퍼가 판정한다.
 * `hostImmune`은 래퍼와 무관하게 받는 쪽만 막는 예외 문이다 (#141).
 */
export function canHostCycle(entity, cycleType = null) {
  if (!entity) return false;
  if (entity.hostImmune === true || entity.cycleImmune === true) return false;
  return gateFor(cycleType).canReceive(entity);
}

/**
 * 이 카드가 사이클을 **걸 수 있는가** (= 매개).
 *
 * 🐛 예전에는 `cycleRole.canGive`라는 별도 표시였다. 그래서 **기생 능력도 없는 카드가
 *    매개·양쪽**을 달고 있었다 (유저 지적). 매개는 표시가 아니라 **능력의 결과**다 —
 *    사이클 상태이상을 실제로 거는 카드만 매개다.
 *
 * ⚠️ **몸을 보지 않는다.** 기계·골렘도 포자를 뿌리고 인공 생명체를 살포하고 마법으로
 *    기생시킬 수 있다 (유저 지적 → DECISIONS #141). 임신은 몸의 문제지만 기생시키는 것은
 *    하는 일의 문제다 — 그래서 성별도, 숙주 면역도 여기에 영향을 주지 않는다.
 *    🐛 예전 `cycleImmune`은 두 축을 함께 막아, 부화한 기생체가 남에게 옮기지도 못했다.
 */
export function canSeedCycle(card, cycleType = null) {
  if (!card) return false;
  if (!hasCycleSeedingEffect(card, cycleType)) return false;
  return gateFor(cycleType).canSeed(card);
}

/** 카드의 효과가 사이클 상태이상을 거는가 (종류를 주면 그 종류만 본다) */
export function hasCycleSeedingEffect(card, cycleType = null) {
  if (!card) return false;
  const skills = Array.isArray(card.skills) ? card.skills : (card.skill ? [card.skill] : []);
  return skills.some(s => {
    const st = s && s.statusEffect;
    if (!st || !st.type) return false;
    return cycleType ? st.type === cycleType : isCycleStatus(st.type);
  });
}

/**
 * 이 상태이상을 이 개체에게 걸 수 있는가.
 * 사이클이 **아닌** 상태이상은 이 축과 무관하므로 항상 true다 — 화상·기절까지 막으면 안 된다.
 *
 * @param cycleType 사이클이면 그 종류(`'parasite'`…), 아니면 null/false.
 *                  🐛 예전엔 불리언만 받아 **어느 래퍼로 판정할지 알 수 없었다** (#142).
 */
export function canReceiveCycleStatus(entity, cycleType) {
  if (!cycleType) return true;
  return canHostCycle(entity, typeof cycleType === 'string' ? cycleType : null);
}

/**
 * 전장에서 **받을 수 있는** 첫 소환수를 고른다.
 * 사이클이 아니면 그냥 맨 앞(기존 규칙)을 돌려준다.
 */
export function pickCycleHost(minions, cycleType) {
  const alive = (minions || []).filter(m => m && m.currentHp > 0);
  if (!cycleType) return alive[0] || null;
  const type = typeof cycleType === 'string' ? cycleType : null;
  return alive.find(m => canHostCycle(m, type)) || null;
}

/**
 * 이 카드가 **개체**인가 — 역할을 보여 줄 대상인가.
 *
 * 🐛 예전엔 `both`면 무조건 숨겼다. 그런데 `both`는 두 가지를 겸한다:
 *      · 종족 없는 카드(주문·건축물) = "제약 없음" → 숨기는 게 맞다
 *      · 마족·요정 = **실제로 양쪽** → 숨기면 안 된다
 *    그래서 마족 소환수의 역할이 화면에서 사라졌다 ("성별이 안 붙을 때가 있다" — DECISIONS #113).
 *    판단 기준을 값이 아니라 **종족이 있는가**로 바꾼다. 개체만 역할을 가진다.
 */
export function isCycleSubject(card) {
  return readRaces(card).length > 0;
}

/** 사람이 읽는 문구 — 카드 상세·앞면용. 개체가 아니면(주문·건축물) 빈 문자열이다. */
export function describeCycleRole(card) {
  if (!isCycleSubject(card)) return '';
  const spec = CYCLE_ROLES[readCycleRole(card)];
  return `${spec.icon} ${spec.name}`;
}

/**
 * 🖼️ 역할이 그림에 실을 태그. **개체에만** 붙는다 (주문에 성별 태그는 무의미하다).
 *
 * 기본(SFW)은 전부 비어 있다 — 숙주/매개는 성별이 아니라 생태적 역할이라 그림 단서가 없다.
 * 🎭 플레이버 팩이 이 축을 성별로 재해석하면(`cycleRoles[].tags`) 그때 태그가 생긴다.
 */
export function cycleRoleImageTags(card) {
  if (!isCycleSubject(card)) return [];
  const spec = CYCLE_ROLES[readCycleRole(card)];
  return Array.isArray(spec && spec.tags) ? spec.tags.slice() : [];
}
