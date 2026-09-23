// activation-cost.js - 💰 효과의 **활성 비용**: 손패나 필드를 치르고 효과를 쓴다
//
// 유저 요청: *"효과에 코스트 같은 게 있으면 좋겠네. 필드 카드나 손패나."*
//            *"코스트의 정도에 따라 카드의 성능 포인트에도 영향을 줄 수 있잖아?"*
//
// 지금까지 카드의 대가는 **마나 하나**였다. 그래서 모든 카드가 "몇 마나인가"로만 갈렸고,
// 실제 TCG의 "이 카드를 쓰려면 손패를 버려라 / 필드를 바쳐라" 같은 축이 없었다.
// (예외가 하나 있었다 — 연계 `sacrificeStrike`. 하지만 그건 액션 하나에 박힌 것이라
//  다른 효과는 대가를 붙일 방법이 없었다.)
//
// ── 두 가지 일을 한다 ────────────────────────────────────────
//   ① **예산 할인**: 비용을 치르는 효과는 파워 포인트를 덜 먹는다. 그래서 **같은 마나로
//      더 센 효과**를 쓸 수 있다 — 이게 유저가 말한 "성능 포인트에 영향"이다.
//   ② **실행 시 관문**: 치를 것이 없으면 효과가 **발동하지 않는다**.
//
// ⚠️ 이 파일은 **import 0인 모듈만** import한다. `config.js`(예산)와 `skill-effects.js`(실행)가
//    양쪽에서 읽어야 하는데, 그 둘은 서로를 import하고 있어 여기에 두지 않으면 순환이 된다
//    (card-keywords.js와 같은 사정).
//    유일한 예외가 `battle-rules.js`인데 그건 **자신도 import가 0**이라 잎 노드다 —
//    "몸을 가진 것(소환수)과 판에 깔리는 것(건축물)"의 판정을 복제하지 않으려고 가져온다
//    (규칙 26과 같은 사정: 분류 목록을 손으로 복제하지 말 것). DECISIONS #212

/**
 * 비용 표.
 *
 *   discount — 효과 파워에 곱하는 값. **낮을수록 크게 할인**된다.
 *   canPay   — 지금 치를 수 있는가 (실행 시 관문)
 *   pay      — 실제로 치른다. 치른 것의 설명을 돌려준다 (로그용). 못 치르면 null.
 *
 * 💰 할인 폭을 정한 근거:
 *   · 손패 1장(0.75) — 카드 한 장은 대체로 "1드로우"의 값이다. `drawCards` 효과가 cost 2인
 *     것과 짝을 맞춰, 중간 크기 효과 하나쯤을 덜 먹게 했다.
 *   · 소환수 1체(0.6) — 필드의 몸은 손패 한 장보다 비싸다. 이미 마나를 치르고 놓은
 *     것이고 다음 턴에 공격할 수 있었기 때문이다.
 *
 * ⚠️ 할인을 더 키우지 마세요. 0.5 밑으로 내리면 "비용을 붙이고 효과를 두 배로"가 늘
 *    이득이 되어 **모든 카드가 비용 카드**가 됩니다. 비용은 선택지여야 합니다.
 */
import { isStructureEntity, PAY_HP_COST } from './battle-rules.js';

export const ACTIVATION_COSTS = {
  none: {
    label: '없음',
    discount: 1.0,
    desc: '대가 없이 발동한다 (기본).',
    canPay: () => true,
    pay: () => ''
  },
  discardHand: {
    label: '손패 1장',
    discount: 0.75,
    desc: '내 손패 1장을 무작위로 버리고 발동한다. 손이 비면 발동하지 않는다.',
    // ⚠️ 발동 카드 자신은 이미 손에서 빠진 뒤다(playCardFor가 먼저 제거한다) —
    //    그래서 "손패 1장"이 자기 자신을 먹는 일은 없다.
    canPay: (ctx) => handOf(ctx).length > 0,
    pay: (ctx) => {
      const discard = ctx && ctx.helpers && ctx.helpers.discardFromSelf;
      if (typeof discard !== 'function') return null;
      const gone = discard();
      return gone ? `손패 [${gone.name}]` : null;
    }
  },
  sacrificeMinion: {
    label: '내 소환수 1체',
    discount: 0.6,
    desc: '내 소환수 1체를 희생하고 발동한다. 전장이 비면 발동하지 않는다.',
    canPay: (ctx) => aliveMinions(ctx).length > 0,
    pay: (ctx) => {
      const field = (ctx && ctx.game && ctx.game.playerMinions) || [];
      const alive = aliveMinions(ctx);
      if (alive.length === 0) return null;
      // 🩸 **가장 약한 것**을 바친다. 무작위면 에이스가 사라져 카드가 도박이 되고,
      //    "가장 센 것"이면 아무도 안 쓴다. 약한 것부터가 유일하게 쓸 만한 규칙이다.
      //    ⚠️ 무작위를 쓰지 않으므로 PvP 락스텝과 무관하다 (규칙 5·217).
      let victim = alive[0];
      for (const m of alive) {
        if ((m.attack || 0) + (m.currentHp || 0) < (victim.attack || 0) + (victim.currentHp || 0)) victim = m;
      }
      const idx = field.indexOf(victim);
      if (idx === -1) return null;
      field.splice(idx, 1);
      return `소환수 [${victim.name}]`;
    }
  },
  // 🏗️ 필드 카드(건축물) 제물 (DECISIONS #259) — 유저: *"필드 카드 제물"*
  //    💰 0.7: 건축물은 공격을 안 하고 맞지도 않지만(#174) 패시브·오라가 **매 턴** 값을 낸다.
  //       소환수(0.6)보다는 싸고 손패(0.75)보다는 비싸다.
  sacrificeStructure: {
    label: '내 필드 1장',
    discount: 0.7,
    desc: '내 건축물(필드) 1장을 무너뜨리고 발동한다. 필드가 없으면 발동하지 않는다.',
    canPay: (ctx) => aliveStructures(ctx).length > 0,
    pay: (ctx) => {
      const field = (ctx && ctx.game && ctx.game.playerMinions) || [];
      const alive = aliveStructures(ctx);
      if (alive.length === 0) return null;
      // 🏚️ **가장 싼 것**을 바친다 — 소환수 제물이 가장 약한 것을 고르는 것과 같은 이유(무작위 없음 → 락스텝 무관)
      let victim = alive[0];
      for (const s of alive) if ((s.cost || 0) < (victim.cost || 0)) victim = s;
      const idx = field.indexOf(victim);
      if (idx === -1) return null;
      field.splice(idx, 1);
      return `필드 [${victim.name}]`;
    }
  },
  // 🩸 본체 체력 희생 (DECISIONS #259) — 유저: *"본체 체력 희생"*
  //    💰 0.8: 체력은 되돌릴 수 있는 자원(회복·방어막)이고 손패처럼 **선택지**를 잃지 않는다 — 가장 가벼운 비용.
  //    ⚠️ 체력이 `PAY_HP_COST` 이하면 못 치른다 — 비용으로 스스로 죽는 길을 열지 않는다.
  //    ⚠️ 차감은 엔진의 본체 피해 마지막 구간을 지난다(`paySelfHp`) — 격노·"체력이 낮을 때" 함정이 따라온다.
  payHp: {
    label: `내 체력 ${PAY_HP_COST}`,
    discount: 0.8,
    desc: `내 본체 체력을 ${PAY_HP_COST}만큼 깎고 발동한다. 체력이 ${PAY_HP_COST} 이하면 발동하지 않는다.`,   // 조사 없이 — 값이 바뀌어도 안 깨진다(규칙 220)
    canPay: (ctx) => {
      const hp = ctx && ctx.helpers && typeof ctx.helpers.selfHp === 'function' ? ctx.helpers.selfHp() : 0;
      return hp > PAY_HP_COST && typeof ctx.helpers.paySelfHp === 'function';
    },
    pay: (ctx) => {
      if (!ACTIVATION_COSTS.payHp.canPay(ctx)) return null;
      const paid = ctx.helpers.paySelfHp(PAY_HP_COST);
      return paid > 0 ? `체력 ${paid}` : null;
    }
  }
};

/** 살아 있는 **건축물** — 발동하는 자신은 뺀다(자기를 바쳐 자기 효과를 쓰는 길은 기동에서 막는다) */
function aliveStructures(ctx) {

  return ((ctx && ctx.game && ctx.game.playerMinions) || [])
    .filter(m => m && !isSelf(m, ctx) && m.currentHp > 0 && isStructureEntity(m));
}

function handOf(ctx) {
  return (ctx && ctx.game && ctx.game.playerHand) || [];
}
/**
 * 살아 있는 **소환수**. (DECISIONS #212)
 *
 * 🐛 예전엔 건축물을 안 걸렀다. 전장 배열(`playerMinions`)에는 건축물도 함께 서 있고
 *    (`battle-rules.js`가 명시한다), 희생자는 `attack + currentHp`가 최소인 것을 고르는데
 *    **건축물은 공격력이 0이라 거의 항상 뽑힌다.** 라벨은 "내 소환수 1체"인데 실제로는
 *    내 필드가 무너졌다 — 규칙 241·243이 "몸을 가진 것"과 "판에 깔리는 것"을 가른 그 축이다.
 */
function aliveMinions(ctx) {
  return ((ctx && ctx.game && ctx.game.playerMinions) || [])
    .filter(m => m && !isSelf(m, ctx) && m.currentHp > 0 && !isStructureEntity(m));   // 발동하는 자신은 제물이 못 된다 (#259)
}

export const ACTIVATION_COST_KEYS = Object.keys(ACTIVATION_COSTS);
export const DEFAULT_ACTIVATION_COST = 'none';

export function isActivationCost(key) {
  return Object.prototype.hasOwnProperty.call(ACTIVATION_COSTS, key);
}

/** 이 스킬의 활성 비용. 모르는 값이면 '없음'으로 떨어진다. */
export function readActivationCost(skill) {
  const k = skill && skill.activationCost;
  return isActivationCost(k) ? k : DEFAULT_ACTIVATION_COST;
}

/**
 * 💰 효과 파워에 곱할 할인율. `config.js`의 `evaluateCardPower`가 읽는다.
 * 비용이 클수록 작은 값이 나오고, 그만큼 같은 마나로 더 센 효과를 담을 수 있다.
 */
export function activationDiscount(skill) {
  return ACTIVATION_COSTS[readActivationCost(skill)].discount;
}

/** 지금 이 비용을 치를 수 있는가 (실행 시 관문) */
export function canPayActivation(skill, ctx) {
  return ACTIVATION_COSTS[readActivationCost(skill)].canPay(ctx);
}

/** 실제로 치른다. 치른 것의 설명(로그용)을 돌려준다. 비용이 없으면 빈 문자열. */
export function payActivation(skill, ctx) {
  return ACTIVATION_COSTS[readActivationCost(skill)].pay(ctx);
}

/**
 * 사람이 읽는 문구. 규칙 텍스트가 이걸 앞에 붙인다 — 안 적으면 조용히 불발하는 카드가 된다.
 *
 * ⚠️ 조사를 붙이지 않는다. 🐛 처음엔 `"…을(를) 치르고"`라고 썼는데 실기에서
 *    **`"내 종속체 1체을(를) 치르고"`** 가 화면에 그대로 나왔다 — `을(를)`은 사람이 읽을
 *    글이 아니다. 받침에 따라 갈리는 조사를 쓰려면 `korean-grammar.js`를 거쳐야 하는데
 *    (규칙 170) 이 파일은 import가 0이어야 한다(순환 회피). 그래서 **조사가 필요 없는
 *    문장**으로 바꿨다 — 애초에 조사가 붙지 않게 쓰는 것이 가장 안전하다.
 */
export function describeActivationCost(skill) {
  const key = readActivationCost(skill);
  if (key === DEFAULT_ACTIVATION_COST) return '';
  return `[비용: ${ACTIVATION_COSTS[key].label}]`;
}

/** 프롬프트 enum·안내문 — 표에서 파생한다 (규칙 199) */
export function activationCostEnum() {
  return ACTIVATION_COST_KEYS.join('|');
}
export function activationCostGuide() {
  return ACTIVATION_COST_KEYS.map(k => {
    const s = ACTIVATION_COSTS[k];
    const pct = Math.round((1 - s.discount) * 100);
    return `  * "${k}" — ${s.label}: ${s.desc}`
      + (pct > 0 ? ` (효과 예산 ${pct}% 할인 — 같은 마나로 더 센 효과를 담을 수 있다)` : '');
  }).join('\n');
}

/**
 * 🪞 **발동하는 자신**인가 (DECISIONS #259) — 제물 비용이 자기 몸을 고르면 안 된다.
 * 손에서 낸 카드(`ctx.card`)와 전장에 선 몸은 **다른 객체**다(`makeFieldEntity`가 복사한다) —
 * 그래서 객체 비교만으로는 못 가린다. `instanceId`로도 본다.
 * 🐛 안 가리면 "소환수 1체를 바치고 등장"하는 소환수가 가장 약한 자기 자신을 바쳤다.
 */
function isSelf(m, ctx) {
  if (!ctx) return false;
  if (ctx.sourceEntity && m === ctx.sourceEntity) return true;
  const id = ctx.card && ctx.card.instanceId;
  return !!id && m.instanceId === id;
}
