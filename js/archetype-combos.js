// archetype-combos.js - 카드군(Archetype) 콤보 액션 정의 테이블
//
// 이전에는 triggerArchetypeCombo / triggerBossArchetypeCombo 두 함수가
// 각각 8개의 if 분기를 통째로 들고 있었고(약 280줄), 액션 별칭 검사
// (action === 'search' || action === 'hero_search')가 16번 반복됐다.
// 그 뒤 액션 1개 = 엔트리 1개가 됐지만 player/boss 구현이 **두 벌**로 나란히 있었다.
//
// 🐛 두 벌은 이미 갈라져 있었다 (DECISIONS #94): manaCharge.boss는 마나 대신 방어막을 줬고,
//    보스 draw는 덱 **앞**에서 뽑았고(플레이어는 뒤), 손패 상한 5 vs 7, 슬롯 3 vs 4,
//    토큰 모양도 달랐다. 같은 카드군 설명이 한쪽에서는 거짓말이었다.
//
// 이제 액션마다 구현은 **하나**(`run`)다. 상대 진영은 진영을 뒤집은 게임 뷰와 진영 상대적
// 헬퍼(battle-engine의 viewFor / helpersFor)로 같은 구현을 돌린다 — PvP 거울이 이미 그렇게 했다.
// 구현 안의 `game.playerHp`는 "발동한 진영 자신", `game.bossMinions`는 "그 상대"다.
// 이름은 유산이고 의미는 self/foe다.
//
// ⚠️ 설계 원칙: **콤보 하나는 효과 하나만 한다.**
//    예전에는 draw 콤보가 '드로우 + 실드 관통'을, shieldHeal이 '무적 + 방어막'을
//    한꺼번에 했다. 매 턴 카드를 낼 때마다 터지는 효과에 무적·관통 같은 프리미엄
//    키워드를 얹으면 밸런스를 잡을 수 없고 카드군의 정체성도 흐려진다.
//    위력 조절은 '전개 수 비례'로만 한다 (chainDamage 참고).

import { applyStatus, clearStatus, STATUS_EFFECTS } from './status-effects.js';
import { escapeHtml } from './dom-utils.js';
import { isGrantableKeyword, describeCardKeyword } from './card-keywords.js';
import { checkTrigger, applyScaling, matchesScope, scopeAdjustedBase, describeScope,
         readThemeConceptKeywords,
         readThemeCombos, comboCountMult, comboStatusesOf, statusPackage, statusDamageMult } from './archetype-identity.js';
import { SLOT_CAP, HAND_CAP, countUnits, OVERLOAD_THRESHOLD, CHARGE_CAP, DISCHARGE_PER_CHARGE, CHARGED_THRESHOLD } from './battle-rules.js';
// 💫 상태이상 축 — 사이클(기생·공생)은 걸 수 있는 쪽·받을 수 있는 쪽이 정해져 있다 (규칙 118·119)
import { isCycleStatus } from './status-cycles.js';
import { canReceiveCycleStatus, gateFor } from './cycle-roles.js';

// 기본 테마가 쓰던 예전 액션명 -> 정규 액션명
export const COMBO_ACTION_ALIASES = {
  hero_search: 'search',
  crystal_resonance: 'manaCharge',
  crimson_chain: 'chainDamage',
  frost_freeze: 'freeze',
  thunder_overcharge: 'doubleCast',
  sanctuary_barrier: 'shieldHeal',
  abyssal_salvage: 'draw',
  worldtree_growth: 'specialSummon'
};

// 콤보 로그 카드 (색상만 다르고 구조가 같아 반복되던 HTML)
const LOG_TONES = {
  amber: ['bg-amber-950/90 border-amber-500 text-amber-200', 'text-amber-300'],
  cyan: ['bg-cyan-950/90 border-cyan-400 text-cyan-200', 'text-cyan-300'],
  red: ['bg-red-950/90 border-red-500 text-red-200', 'text-red-400'],
  blue: ['bg-blue-950/90 border-cyan-400 text-cyan-200', 'text-cyan-300'],
  yellow: ['bg-yellow-950/90 border-yellow-400 text-yellow-200', 'text-yellow-300'],
  purple: ['bg-purple-950/90 border-purple-500 text-purple-200', 'text-purple-300'],
  emerald: ['bg-emerald-950/90 border-emerald-500 text-emerald-200', 'text-emerald-300']
};

/**
 * 로그에서 "상대"를 뭐라고 부를지.
 *
 * 로그는 늘 **내 화면** 기준이다. 상대 카드를 거울로 재생할 때는 피해를 받는 쪽이 나라서
 * 헬퍼가 '나'를 넘긴다. PvE는 보스 이름, PvP는 상대 이름이 온다. 호출부가 넘기는 값이 우선이다.
 */
function foeLabel(helpers) {
  return (helpers && helpers.foeLabel) || '상대';
}

/** 배지에 찍을 "누구의 연계인가". 내 연계면 카드군 이름만, 상대 연계면 이름 앞에 상대를 붙인다. */
function who(theme, helpers) {
  return helpers && helpers.selfLabel ? `${helpers.selfLabel} ${theme.name}` : theme.name;
}

function comboLog(tone, badge, body) {
  const [boxCls, badgeCls] = LOG_TONES[tone] || LOG_TONES.amber;
  return `
    <div class="p-1.5 rounded-lg ${boxCls} border text-xs shadow-md my-1">
      <span class="font-black ${badgeCls}">${badge}</span> ${body}
    </div>
  `;
}

/**
 * 카드가 이 카드군의 **연계 대상**인가.
 *
 * 판정 기준은 theme.comboScope가 정한다:
 *   archetype(기본) — 같은 카드군만
 *   element        — 같은 속성이면 카드군이 달라도 OK  (속성 덱)
 *   cardType       — 같은 카드 타입이면 OK             (타입 덱)
 *   any            — 아무 카드나 OK                    (범용 덱)
 */
export function belongsToTheme(card, theme) {
  return matchesScope(card, theme);
}

// ============================================================
// 💫 상태이상 축을 쓰는 액션의 공용 부품 (DECISIONS #136)
// ------------------------------------------------------------
// 상태이상 자체의 규칙(어디에 걸리나·누가 걸 수 있나)은 status-effects·cycle-roles가
// 이미 정한다. 여기서는 **어느 진영에** 거는가만 정한다.
// ============================================================

/** 연계가 거는 상태이상은 `comboStatusesOf()` 한 곳에서 읽는다 (카드군 목록 · 연계별 목록 — DECISIONS #256·#258). */

/**
 * 이로운 상태이상은 **내 쪽**에 건다 (규칙 141·143).
 * 🐛 이걸 빠뜨리면 공생 카드군이 "적에게 아군 토큰을 선물하는" 카드가 된다.
 */
function statusGoesToSelf(type) {
  const spec = STATUS_EFFECTS[type];
  return !!(spec && spec.beneficial);
}

/** 상태이상 지속 턴. 봉쇄는 애초에 선택지에 없으므로(archetype-identity) 한 값이다. */
const COMBO_STATUS_TURNS = 2;

// ⚡ 충전 경제 상수는 `battle-rules.js`(import 0)가 **단일 소스**다 (DECISIONS #240) —
//    발동조건을 판정하는 `archetype-identity`도 같은 값을 읽어야 하는데, 그쪽에서 이 파일을
//    import하면 순환이다(이 파일이 identity를 import한다). 재수출은 기존 호출부·하네스를 위해 남긴다.
//    ⚠️ 사본을 만들지 마세요 (규칙 26) — 문턱이 갈리면 "쌓였다"의 뜻이 두 개가 됩니다.
export { OVERLOAD_THRESHOLD, CHARGE_CAP, DISCHARGE_PER_CHARGE } from './battle-rules.js';
/**
 * 🔁 반향이 되풀이할 때의 위력 배수 (DECISIONS #155).
 * 1.0이면 그냥 두 번 터지는 것이라 밸런스를 잡을 수 없다 — 되풀이는 **덤**이어야 한다.
 */
export const ECHO_POWER = 0.6;
/** 🚧 반향이 반향을 부르지 않게 막는 문. 모듈 지역이어야 한다 (진영이 갈려도 한 판에 하나다). */
let _echoGuard = false;
/** pact가 사는 마나와 치르는 취약 턴 */
export const PACT_MANA = 2;
export const PACT_TURNS = 2;

// 액션 1개 = 구현 1개(run). ctx = { theme, card, game, helpers, allies, scale }
export const ARCHETYPE_COMBO_ACTIONS = {
  // 덱에서 같은 카드군 카드를 패로 서치 — 그것만 한다.
  search: {
    label: '덱 서치', tier: 2,
    run({ theme, game, helpers }) {
      const { addBattleLog, audio } = helpers;
      if (game.playerHand.length >= HAND_CAP) return null;
      const idx = (game.playerDeck || []).findIndex(c => belongsToTheme(c, theme));
      if (idx === -1) return null;

      const searched = game.playerDeck.splice(idx, 1)[0];
      game.playerHand.push(searched);
      addBattleLog(comboLog('amber', `⚜️ [${escapeHtml(who(theme, helpers))} 덱 서치]`,
        `덱에서 <b>[${escapeHtml(searched.name)}]</b> 카드를 패로 가져왔습니다.`));
      audio.playDraw();
      return { name: `${theme.name} 덱 서치`, triggered: true };
    }
  },

  // 마나 충전 — 그것만 한다.
  // 🐛 예전 보스 구현은 "보스는 마나를 쓰지 않는다"며 방어막을 줬다. 보스도 마나를 쓴다.
  manaCharge: {
    label: '마력 공명', tier: 1,
    run({ theme, game, helpers }) {
      const { addBattleLog, audio } = helpers;
      if (game.playerMana >= game.playerMaxMana) return null;
      game.playerMana = Math.min(game.playerMaxMana, game.playerMana + 1);
      audio.playShield();
      addBattleLog(comboLog('cyan', `💎 [${escapeHtml(who(theme, helpers))} 마력 공명]`, '마나 +1 충전.'));
      return { name: `${theme.name} 마력 공명`, triggered: true };
    }
  },

  // 연계 피해 — 위력 증가 방식은 카드군마다 다르다
  chainDamage: {
    label: '연쇄 폭격', tier: 1,
    run({ theme, helpers, allies, scale }) {
      const { addBattleLog, audio, dealDamageToFoe } = helpers;
      // 🐛 수정: 로그가 **요청한** 값을 찍고 있었다. 방어막·경감이 붙으면 거짓이 된다 (규칙 30).
      const dealt = dealDamageToFoe(scale(6), `${theme.name} 연계`);
      audio.playSlash();
      addBattleLog(comboLog('red', `🔥 [${escapeHtml(who(theme, helpers))} 연쇄]`,
        dealt > 0
          ? `${foeLabel(helpers)}에게 ${dealt} 연계 피해. (같은 카드군 전개 ${allies + 1}장)`
          : `${foeLabel(helpers)}의 방어가 연계를 모두 받아냈습니다. (같은 카드군 전개 ${allies + 1}장)`));
      return { name: `${theme.name} 연쇄`, triggered: true };
    }
  },

  // 결빙 — 공격력 약화(#105). 상태이상 관문이 상대 **최전방 소환수**에 건다. 전장이 비면 불발.
  //
  // 📜 유산: 이제 이건 `inflict` + `comboStatus:'freeze'`의 특수한 경우다(DECISIONS #136).
  //    키는 저장 호환 때문에 남기고 **구현은 공유한다** — 두 벌로 두면 반드시 갈라진다(#94).
  //    새 카드군은 `inflict`를 쓰라. 재기준선: 1턴 → 2턴(일반 규칙과 같게).
  freeze: {
    label: '결빙', tier: 3,
    run(ctx) { return inflictStatus(ctx, 'freeze'); }
  },

  // 더블캐스트 예약 — 그것만 한다. (감전 부여 제거)
  doubleCast: {
    label: '과충전', tier: 4,
    run({ theme, helpers }) {
      const { addBattleLog, audio, setSelfBuff } = helpers;
      setSelfBuff('doubleCast', true);
      audio.playCrit();
      addBattleLog(comboLog('yellow', `⚡ [${escapeHtml(who(theme, helpers))} 과충전]`,
        '다음 카드가 2연속 발동됩니다.'));
      return { name: `${theme.name} 과충전`, triggered: true };
    }
  },

  // 방어막 전개 — 무적은 제거. 매 턴 터지는 콤보에 무적은 과했다.
  shieldHeal: {
    label: '수호 결계', tier: 1,
    run({ theme, game, helpers, scale }) {
      const { addBattleLog, audio } = helpers;
      const amount = scale(10);
      game.playerMaxShield += amount;
      audio.playShield();
      addBattleLog(comboLog('amber', `✨ [${escapeHtml(who(theme, helpers))} 수호 결계]`, `방어막 +${amount} 전개.`));
      return { name: `${theme.name} 수호 결계`, triggered: true };
    }
  },

  // 드로우 — 그것만 한다. (실드 관통 제거)
  // 🐛 예전 보스 구현은 덱 **앞**(shift)에서 뽑아 같은 덱이라도 플레이어와 순서가 달랐다.
  draw: {
    label: '영혼 회수', tier: 2,
    run({ theme, game, helpers }) {
      const { addBattleLog, audio, drawCards } = helpers;
      if (game.playerHand.length >= HAND_CAP) return null;
      drawCards(1);
      audio.playMagic();
      addBattleLog(comboLog('purple', `🌑 [${escapeHtml(who(theme, helpers))} 영혼 회수]`, '카드 1장 드로우.'));
      return { name: `${theme.name} 영혼 회수`, triggered: true };
    }
  },

  // 토큰 특수 소환 — 그것만 한다. (체력 회복 제거)
  specialSummon: {
    label: '특수 소환', tier: 3,
    run({ theme, card, game, helpers }) {
      const { addBattleLog, audio } = helpers;
      if (countUnits(game.playerMinions) >= SLOT_CAP) return null;
      const id = `token-${theme.id}-${game.turnCount}-${game.playerMinions.length}`;
      game.playerMinions.push({
        id,
        instanceId: id,
        name: `${theme.name}의 정령`,
        cardType: 'unit',
        element: card.element || 'nature',
        themeId: theme.id,
        themeName: theme.name,
        themeKeyword: theme.keyword,
        attack: 5,
        defense: 3,
        maxHp: 14,
        currentHp: 14,
        canAttack: false,
        // ⚠️ 소환 후유증. 없으면 상대 진영에서 이번 턴 합동 공격에 곧바로 낀다
        //    (예전에는 보스 토큰에만 있고 플레이어 토큰에는 없던 안전장치다).
        summonedTurn: game.turnCount,
        statuses: {},
        isToken: true,
        imageUrl: card.imageUrl
      });
      audio.playSummon();
      addBattleLog(comboLog('emerald', `🌿 [${escapeHtml(who(theme, helpers))} 특수 소환]`,
        `[${escapeHtml(theme.name)}의 정령] 소환. (5/3/14)`));
      return { name: `${theme.name} 특수 소환`, triggered: true };
    }
  },

  // ── 카드군을 한정하는 특수 연계 ──────────────────────────────

  // 같은 카드군 소환수 전체를 강화 (이 카드군에만 적용 — 범용 버프가 아니다)
  archetypeRally: {
    label: '카드군 결집',
    tier: 2,
    run({ theme, game, helpers, scale }) {
      const { addBattleLog, audio } = helpers;
      const targets = (game.playerMinions || []).filter(m => belongsToTheme(m, theme));
      if (targets.length === 0) return null;
      const amount = scale(2);
      targets.forEach(m => { m.attack += amount; });
      audio.playSummon();
      addBattleLog(comboLog('amber', `⚜️ [${escapeHtml(who(theme, helpers))} 결집]`,
        `[${escapeHtml(theme.name)}] 소환수 ${targets.length}체의 공격력 +${amount}. (이 카드군 전용)`));
      return { name: `${theme.name} 결집`, triggered: true };
    }
  },

  // 묘지(덱 하단)에서 같은 카드군 카드를 되살린다
  archetypeSalvage: {
    label: '카드군 회수',
    tier: 3,
    run({ theme, game, helpers }) {
      const { addBattleLog, audio } = helpers;
      if (game.playerHand.length >= HAND_CAP) return null;
      // 덱 아래쪽(이미 지나간 영역)에서 같은 카드군을 찾아 되살린다
      const idx = (game.playerDeck || []).findIndex(c => belongsToTheme(c, theme));
      if (idx === -1) return null;
      const revived = game.playerDeck.splice(idx, 1)[0];
      game.playerHand.push(revived);
      audio.playMagic();
      addBattleLog(comboLog('purple', `🪦 [${escapeHtml(who(theme, helpers))} 회수]`,
        `[${escapeHtml(revived.name)}]을(를) 되살렸습니다. (같은 카드군만 가능)`));
      return { name: `${theme.name} 회수`, triggered: true };
    }
  },

  // 같은 카드군 소환수의 방어력을 올린다 — 벽 카드군
  //
  // 🗑️ 예전에는 **도발 부여 + 방어력**이었다. 도발이 제거되면서(DECISIONS #84)
  //    방어력만 남았다. 전장에 서 있는 것 자체가 이미 벽이므로 연계의 뜻은
  //    "그 벽을 더 단단하게"로 그대로 성립한다.
  archetypeGuard: {
    label: '카드군 수호',
    tier: 2,
    run({ theme, game, helpers, scale }) {
      const { addBattleLog, audio } = helpers;
      const targets = (game.playerMinions || []).filter(m => belongsToTheme(m, theme));
      if (targets.length === 0) return null;
      const bonus = scale(4);
      targets.forEach(m => { m.defense = (m.defense || 0) + bonus; });
      audio.playShield();
      addBattleLog(comboLog('blue', `🛡️ [${escapeHtml(who(theme, helpers))} 수호]`,
        `[${escapeHtml(theme.name)}] ${targets.length}체의 방어력 +${bonus}.`));
      return { name: `${theme.name} 수호`, triggered: true };
    }
  },

  // 상대 방어막을 깎는다 — 방어 카드군 카운터
  // `game.currentBoss`는 뷰에서 "상대 본체"다 — 거울에서는 내 본체(playerMaxShield)로 이어진다.
  shieldBreak: {
    label: '결계 파쇄',
    tier: 3,
    run({ theme, game, helpers, scale }) {
      const { addBattleLog, audio } = helpers;
      const foe = game.currentBoss;
      if (!foe || !foe.shield) return null;
      const amount = scale(12);
      const broken = Math.min(foe.shield, amount);
      foe.shield -= broken;
      audio.playCrit();
      addBattleLog(comboLog('yellow', `💥 [${escapeHtml(who(theme, helpers))} 결계 파쇄]`,
        `${foeLabel(helpers)} 방어막 ${broken} 파괴. (잔여 ${foe.shield})`));
      return { name: `${theme.name} 결계 파쇄`, triggered: true };
    }
  },

  // 상대 손패를 파기 — 자원 압박 카드군
  // 🐛 예전 플레이어 구현은 헬퍼가 없으면 `bossHand.pop()`(결정적), 보스 구현은 무작위였다.
  //    이제 한 구현이고, 무작위는 반드시 battleRng를 거치는 헬퍼(discardFromFoe)가 한다.
  handDisrupt: {
    label: '패 교란',
    tier: 3,
    run({ theme, game, helpers }) {
      const { addBattleLog, audio, discardFromFoe } = helpers;
      if (!game.bossHand || game.bossHand.length === 0) return null;
      const discarded = typeof discardFromFoe === 'function' ? discardFromFoe() : game.bossHand.pop();
      if (!discarded) return null;
      audio.playSlash();
      addBattleLog(comboLog('purple', `🃏 [${escapeHtml(who(theme, helpers))} 패 교란]`,
        `${foeLabel(helpers)}의 손패 [${escapeHtml(discarded.name)}]을(를) 파기했습니다.`));
      return { name: `${theme.name} 패 교란`, triggered: true };
    }
  },

  // 소환수 하나를 희생해 큰 피해 — 자기 자원을 태우는 카드군
  sacrificeStrike: {
    label: '제물 강타',
    tier: 4,
    run({ theme, card, game, helpers, scale }) {
      const { addBattleLog, audio, dealDamageToFoe } = helpers;
      // 방금 낸 카드 자신은 제물이 될 수 없다. id가 없는 토큰·보스 소환수는 이름으로 가른다.
      const keyOf = (c) => c.instanceId || c.id || c.name;
      const fodder = (game.playerMinions || []).find(m => keyOf(m) !== keyOf(card) && belongsToTheme(m, theme));
      if (!fodder) return null;
      const dmg = scale(14) + (fodder.attack || 0);
      game.playerMinions = game.playerMinions.filter(m => m !== fodder);
      // 🐛 수정: 요청값을 찍고 있었다 (규칙 30). 제물은 이미 사라졌으니 0이면 더 아프게 알린다.
      const dealt = dealDamageToFoe(dmg, `${theme.name} 제물 강타`);
      audio.playCrit();
      addBattleLog(comboLog('red', `🔥 [${escapeHtml(who(theme, helpers))} 제물 강타]`,
        dealt > 0
          ? `[${escapeHtml(fodder.name)}]을(를) 제물로 바쳐 ${dealt} 피해!`
          : `[${escapeHtml(fodder.name)}]을(를) 바쳤지만 ${foeLabel(helpers)}의 방어가 모두 받아냈습니다.`));
      return { name: `${theme.name} 제물 강타`, triggered: true };
    }
  },

  // ── 🆕 없던 축을 여는 연계 (DECISIONS #135) ──────────────────
  //
  // 위 14개는 형태는 달라도 전부 **그 순간 끝나는 단발 효과**였다. 피해·방어막·드로우·
  // 소환·파기 — 값만 다른 같은 문법이다. 그래서 카드군이 14가지가 아니라 "센 것 / 약한 것"
  // 두 가지로 느껴졌다. 아래 다섯은 값이 아니라 **축**을 더한다.
  //
  //   축적 overload      — 유일하게 턴을 넘어 상태가 쌓인다
  //   위치 vanguard      — 유일하게 최전방(=피격 대상)을 조작한다
  //   전환 shieldToBlade — 유일하게 자기 방어막을 **소비**한다
  //   탈취 plunder       — 유일하게 상대 자원을 내 것으로 만든다
  //   지연 pact          — 유일하게 미래를 담보로 현재를 산다

  // ⚡ 축적 — 발동마다 충전이 쌓이고 임계치에서만 방출한다.
  //    "매 턴 조금"이 아니라 "세 번 참고 한 번 크게"다. 상대에게 세는 재미를,
  //    쓰는 쪽에 치사 타이밍을 만든다.
  overload: {
    label: '과부하 충전', tier: 3,
    hint: '축적: 발동할 때마다 충전되고 3번째에 한 번에 터진다',
    run({ theme, helpers, scale }) {
      const { addBattleLog, audio, dealDamageToFoe, charge } = helpers;
      if (!charge) return null;   // 충전을 저장할 곳이 없으면 조용히 불발
      const next = charge.get(theme.id) + 1;
      if (next < OVERLOAD_THRESHOLD) {
        charge.set(theme.id, next);
        audio.playShield();
        addBattleLog(comboLog('yellow', `⚡ [${escapeHtml(who(theme, helpers))} 과부하]`,
          `충전 <b>${next}/${OVERLOAD_THRESHOLD}</b> — 아직 방출되지 않습니다.`));
        return { name: `${theme.name} 과부하 충전`, triggered: true };
      }
      charge.set(theme.id, 0);
      // ⚠️ 로그에는 **실제로 들어간 값**을 찍는다(규칙 30). 요청값을 찍으면 방어막·경감이
      //    붙는 순간 로그가 거짓이 된다 — 실측으로 "21 피해"라 적고 14가 들어갔다.
      const dealt = dealDamageToFoe(scale(30), `${theme.name} 과부하 방출`);
      audio.playCrit();
      addBattleLog(comboLog('red', `💥 [${escapeHtml(who(theme, helpers))} 과부하 방출]`,
        dealt > 0
          ? `충전 ${OVERLOAD_THRESHOLD}단계 완충 — ${foeLabel(helpers)}에게 <b>${dealt}</b> 피해!`
          : `충전 ${OVERLOAD_THRESHOLD}단계 완충 — 그러나 ${foeLabel(helpers)}의 방어가 모두 받아냈습니다.`));
      return { name: `${theme.name} 과부하 방출`, triggered: true };
    }
  },

  // 🔄 위치 — 내 전열을 회전시켜 맨 뒤를 최전방으로 보낸다.
  //    이 게임에서 최전방은 곧 **맞는 자리**다(대상 미지정 공격은 최전방을 친다).
  //    그런데 그 자리를 바꾸는 수단이 지금까지 하나도 없었다 — 소환 순서가 곧 운명이었다.
  //    ⚠️ 봇의 공격 단계는 슬롯 인덱스 스냅샷으로 돈다. 그 사이 회전이 일어나면 봇은
  //       다른 소환수를 때린다 — 엔진이 canAttack을 다시 확인하므로 안전하고, 이건 버그가
  //       아니라 이 기믹의 값이다.
  vanguard: {
    label: '선봉 교대', tier: 2,
    hint: '위치: 내 전열을 회전시켜 맨 뒤를 최전방으로 (최전방 = 맞는 자리)',
    run({ theme, game, helpers }) {
      const { addBattleLog, audio } = helpers;
      const field = game.playerMinions || [];
      if (field.length < 2) return null;
      const wasFront = field[0];
      field.unshift(field.pop());   // 게터가 같은 배열을 돌려주므로 제자리 회전으로 충분하다
      audio.playSummon();
      addBattleLog(comboLog('blue', `🔄 [${escapeHtml(who(theme, helpers))} 선봉 교대]`,
        `[${escapeHtml(field[0].name)}]이(가) 선봉에 서고 [${escapeHtml(wasFront.name)}]은(는) 뒤로 물러납니다.`));
      return { name: `${theme.name} 선봉 교대`, triggered: true };
    }
  },

  // 🗡️ 전환 — 방어막 절반을 소진해 같은 카드군 소환수의 공격력으로 바꾼다.
  //    방어막을 **쓰는** 액션이 하나도 없었다. 다들 쌓기만 했다.
  //    벽 카드군이 마지막에 벽을 칼로 바꾸는 선택지가 생긴다.
  shieldToBlade: {
    label: '결계 전이', tier: 3,
    hint: '전환: 내 방어막 절반을 소진해 같은 카드군 소환수의 공격력으로',
    run({ theme, game, helpers, scale }) {
      const { addBattleLog, audio } = helpers;
      const shield = game.playerMaxShield || 0;
      const targets = (game.playerMinions || []).filter(m => belongsToTheme(m, theme));
      if (shield <= 0 || targets.length === 0) return null;
      const spent = Math.max(1, Math.floor(shield / 2));
      game.playerMaxShield = shield - spent;
      const bonus = scale(Math.max(1, Math.round(spent / 4)));
      targets.forEach(m => { m.attack = (m.attack || 0) + bonus; });
      audio.playSlash();
      addBattleLog(comboLog('yellow', `🗡️ [${escapeHtml(who(theme, helpers))} 결계 전이]`,
        `방어막 ${spent}을(를) 칼날로 바꿔 ${targets.length}체의 공격력 +${bonus}. (잔여 방어막 ${game.playerMaxShield})`));
      return { name: `${theme.name} 결계 전이`, triggered: true };
    }
  },

  // 🪝 탈취 — 상대가 **다음에 뽑을** 카드를 가로챈다.
  //    파기(handDisrupt)는 없애는 것이고 이건 내 것으로 만드는 것이다. 훔친 카드는
  //    내 카드군이 아니니 내 연계에 기여하지 못한다 — 그게 이 액션의 값이다.
  //    ⚠️ 덱의 **끝**이 맨 위다 (drawTo는 pop한다). 앞에서 가져가면 상대는 아무 손해가 없다.
  plunder: {
    label: '전리 탈취', tier: 3,
    hint: '탈취: 상대가 다음에 뽑을 카드를 가로채 내 손패로',
    run({ theme, game, helpers }) {
      const { addBattleLog, audio } = helpers;
      if ((game.playerHand || []).length >= HAND_CAP) return null;
      const deck = game.bossDeck || [];
      if (deck.length === 0) return null;
      const stolen = deck.pop();
      if (!stolen) return null;
      game.playerHand.push(stolen);
      audio.playDraw();
      addBattleLog(comboLog('purple', `🪝 [${escapeHtml(who(theme, helpers))} 전리 탈취]`,
        `${foeLabel(helpers)}이(가) 뽑을 <b>[${escapeHtml(stolen.name)}]</b>을(를) 가로챘습니다. (상대 덱 ${deck.length}장)`));
      return { name: `${theme.name} 전리 탈취`, triggered: true };
    }
  },

  // 📜 지연 — 지금 마나를 사고 **다음 두 턴**으로 값을 치른다.
  //    ⚠️ "콤보 하나는 효과 하나만 한다"를 어기는 것처럼 보이지만, 이건 효과 둘이 아니라
  //       **대가가 붙은 거래 하나**다. 원칙이 막으려던 건 공짜로 얹히는 프리미엄 키워드다.
  //       마나가 꽉 찼으면 발동하지 않는다 — 이득 없이 취약만 사는 일은 없다.
  //    취약은 본체에 허용된 상태이상이다(행동 봉쇄·지속 피해와 달리). 그래서 새 인프라가 필요 없다.
  pact: {
    label: '대가의 계약', tier: 4,
    hint: '지연: 즉시 마나 +2, 대가로 자신이 2턴 취약해진다',
    run({ theme, game, helpers }) {
      const { addBattleLog, audio, setSelfStatus } = helpers;
      const room = (game.playerMaxMana || 0) - (game.playerMana || 0);
      if (room <= 0) return null;
      const gain = Math.min(PACT_MANA, room);
      game.playerMana += gain;
      setSelfStatus('vulnerable', PACT_TURNS);
      audio.playMagic();
      addBattleLog(comboLog('purple', `📜 [${escapeHtml(who(theme, helpers))} 대가의 계약]`,
        `마나 +${gain}. 대가로 ${PACT_TURNS}턴간 받는 피해가 늘어납니다.`));
      return { name: `${theme.name} 대가의 계약`, triggered: true };
    }
  },

  // ── 💫 상태이상 축을 쓰는 연계 (DECISIONS #136) ───────────────
  //
  // 예전에는 상태이상을 다루는 연계가 `freeze` **하나**였다. 그래서 "역병" 카드군도
  // "뇌전" 카드군도 걸 수 있는 것은 빙결뿐이었고, 상태이상 12종이 카드 효과에서만 쓰였다.
  // 아래 넷은 카드군의 `comboStatus`를 읽으므로 **같은 액션이 카드군마다 다르게** 동작한다.

  // 💫 부여 — 카드군이 다루는 상태이상을 건다. `freeze` 액션의 일반화다.
  //    어디에 걸리는가(본체/최전방)는 엔진 관문이 정한다 — 여기서 다시 판단하지 않는다.
  inflict: {
    label: '상태 부여', tier: 2, usesStatus: true,
    hint: '상태: 카드군의 comboStatuses를 **전부** 건다 (감전·기생·부식… 컨셉에 맞게 고르라)',
    // 💫 목록을 전부 건다 (DECISIONS #256) — "뇌염" = 감전 + 화상.
    //    ⚖️ **상태이상×턴 총량을 보존한다**: 1종×2턴 = 2종×1턴. 그대로 두면 2종 카드군의 부여가
    //       1종 카드군의 두 배가 되어 상위호환이 된다(규칙 212). 새 상수 없이 기존 값에서 유도한다.
    //    📈 3종 이상은 세기도 깎는다 — `statusPackage` 한 곳 (DECISIONS #258).
    run(ctx) {
      return inflictPackage(ctx, comboStatusesOf(ctx.theme, ctx.combo, true));
    }
  },

  // 🌊 전염 — 이미 걸린 것을 전장 **전체**로 퍼뜨린다.
  //    상태이상을 결과가 아니라 **소재**로 쓰는 첫 액션이다. inflict와 짝이 되어
  //    "하나 걸고 → 퍼뜨린다"는 2단 전개를 만든다. 아무도 안 걸렸으면 불발한다.
  spread: {
    label: '전염', tier: 3, usesStatus: true,
    hint: '확산: 이미 걸린 comboStatuses를 전장 전체로 퍼뜨린다 (하나도 없으면 불발)',
    // 🌊 목록의 **종류마다** 퍼뜨린다 (DECISIONS #256). 걸려 있는 것만 번지므로 부여가 없으면
    //    그대로 불발이다 — 부여·전염의 2단 전개는 목록에서도 같다.
    run({ theme, game, helpers, combo }) {
      const { addBattleLog, audio } = helpers;
      const 번진것 = [];
      for (const type of comboStatusesOf(theme, combo, true)) {
        const spec = STATUS_EFFECTS[type];
        if (!spec) continue;
        // 이로운 것은 내 전장에서, 해로운 것은 상대 전장에서 퍼진다
        const board = (statusGoesToSelf(type) ? game.playerMinions : game.bossMinions) || [];
        const src = board.find(m => m && m.statuses && m.statuses[type]);
        if (!src) continue;
        const cycle = isCycleStatus(type);
        const seed = src.statuses[type];
        let spreadTo = 0;
        for (const m of board) {
          if (m === src || !m || m.currentHp <= 0) continue;
          // 🧬 기계에 기생충이 자라지 않는다 — 받을 수 없는 쪽은 건너뛴다 (규칙 118)
          if (!canReceiveCycleStatus(m, cycle ? type : null)) continue;
          if (!m.statuses) m.statuses = {};
          if (m.statuses[type]) continue;          // 이미 있으면 바꾸는 것이 없다
          applyStatus(m.statuses, type, seed.turns, seed.value);
          spreadTo++;
        }
        if (spreadTo > 0) 번진것.push(`[${escapeHtml(src.name)}]의 ${spec.icon} ${spec.name}이(가) ${spreadTo}체에게`);
      }
      if (번진것.length === 0) return null;
      audio.playMagic();
      addBattleLog(comboLog('emerald', `🌊 [${escapeHtml(who(theme, helpers))} 전염]`,
        `${번진것.join(' · ')} 번졌습니다.`));
      return { name: `${theme.name} 전염`, triggered: true };
    }
  },

  // 🌾 수확 — 깔아 둔 상태이상을 **본체 피해로 회수한다.**
  //    디버프에 값을 매기는 축이다. 걸린 수가 곧 위력이라 inflict·spread가 준비 동작이 된다.
  harvest: {
    label: '역병 수확', tier: 2, usesStatus: true,
    hint: '회수: comboStatuses 중 하나라도 걸린 수에 비례해 상대 본체를 친다 (아무도 없으면 불발)',
    // 🌾 목록 중 **하나라도** 걸린 소환수를 **한 번씩** 센다 (DECISIONS #256). 종류마다 세면
    //    2종 카드군은 같은 소환수를 두 번 거둬 1종 카드군의 두 배를 친다 — 상위호환(규칙 212).
    run({ theme, game, helpers, scale, combo }) {
      const { addBattleLog, audio, dealDamageToFoe } = helpers;
      const 목록 = comboStatusesOf(theme, combo, true).filter(t => STATUS_EFFECTS[t]);
      if (목록.length === 0) return null;
      const 걸린 = new Set();
      for (const type of 목록) {
        const board = (statusGoesToSelf(type) ? game.playerMinions : game.bossMinions) || [];
        for (const m of board) if (m && m.statuses && m.statuses[type]) 걸린.add(m);
      }
      const afflicted = 걸린.size;
      if (afflicted === 0) return null;
      const spec = { icon: 목록.map(t => STATUS_EFFECTS[t].icon).join(''),
                     name: 목록.map(t => STATUS_EFFECTS[t].name).join('·') };
      // 로그에는 **실제로 들어간 값**을 찍는다 (규칙 30)
      const dealt = dealDamageToFoe(scale(5 * afflicted), `${theme.name} 역병 수확`);
      audio.playSlash();
      addBattleLog(comboLog('red', `🌾 [${escapeHtml(who(theme, helpers))} 역병 수확]`,
        dealt > 0
          ? `${spec.icon} ${spec.name} ${afflicted}체를 거둬 ${foeLabel(helpers)}에게 ${dealt} 피해.`
          : `${spec.icon} ${spec.name} ${afflicted}체를 거뒀지만 ${foeLabel(helpers)}의 방어가 받아냈습니다.`));
      return { name: `${theme.name} 역병 수확`, triggered: true };
    }
  },

  // 🕊️ 정화 — 내 본체·전장의 **해로운** 상태이상을 걷어내고 그만큼 방어막을 얻는다.
  //    🐛 이 게임에는 상태이상 해제 수단이 **하나도 없었다** — `clearStatus`는 아무도 부르지
  //       않는 죽은 코드였다(규칙 92와 같은 사정). 기생 사이클처럼 시간이 갈수록 나빠지는
  //       것에 대응할 방법이 없었다는 뜻이다.
  //    이로운 것(공생·결실)은 남긴다 — 그걸 걷으면 자기 카드군을 해체하는 셈이다.
  cleanse: {
    label: '정화', tier: 2,
    hint: '해제: 내 본체·전장의 해로운 상태이상을 걷고 그 수만큼 방어막 (이로운 것은 남긴다)',
    run({ theme, game, helpers, scale }) {
      const { addBattleLog, audio, selfStatuses } = helpers;
      const removed = [];
      const purge = (statuses) => {
        for (const t of Object.keys(statuses || {})) {
          const spec = STATUS_EFFECTS[t];
          if (!spec || spec.beneficial) continue;
          clearStatus(statuses, t);
          removed.push(spec.name);
        }
      };
      if (typeof selfStatuses === 'function') purge(selfStatuses());
      (game.playerMinions || []).forEach(m => purge(m && m.statuses));
      if (removed.length === 0) return null;
      const shield = scale(3 * removed.length);
      game.playerMaxShield += shield;
      audio.playShield();
      addBattleLog(comboLog('cyan', `🕊️ [${escapeHtml(who(theme, helpers))} 정화]`,
        `${removed.length}건(${escapeHtml([...new Set(removed)].join(', '))})을 걷어내고 방어막 +${shield}.`));
      return { name: `${theme.name} 정화`, triggered: true };
    }
  },

  // 🧬 융합 — 같은 카드군 소환수 둘을 합쳐 하나로. 슬롯을 비우고 몸을 키운다.
  //    카드 둘을 하나로 바꾸는 축(합체)은 지금까지 없었다. 제물 강타와 달리 **잃지 않는다** —
  //    스탯이 합쳐지므로 손해가 아니라 형태 변경이고, 대신 광역·다중 대상에 약해진다.
  fusion: {
    label: '융합', tier: 4,
    hint: '합체: 같은 카드군 소환수 둘을 하나로 합친다 (스탯 합산, 슬롯 하나가 빈다)',
    run({ theme, card, game, helpers }) {
      const { addBattleLog, audio } = helpers;
      const keyOf = (c) => c.instanceId || c.id || c.name;
      const pool = (game.playerMinions || [])
        .filter(m => m && m.currentHp > 0 && keyOf(m) !== keyOf(card) && belongsToTheme(m, theme));
      if (pool.length < 2) return null;
      const [base, fodder] = pool;
      base.attack = (base.attack || 0) + (fodder.attack || 0);
      base.defense = (base.defense || 0) + (fodder.defense || 0);
      base.maxHp = (base.maxHp || 0) + (fodder.maxHp || 0);
      base.currentHp = (base.currentHp || 0) + (fodder.currentHp || 0);
      game.playerMinions = game.playerMinions.filter(m => m !== fodder);
      audio.playSummon();
      addBattleLog(comboLog('emerald', `🧬 [${escapeHtml(who(theme, helpers))} 융합]`,
        `[${escapeHtml(fodder.name)}]이(가) [${escapeHtml(base.name)}]에 융합 — ` +
        `${base.attack}/${base.defense}/${base.currentHp}.`));
      return { name: `${theme.name} 융합`, triggered: true };
    }
  },

  // ── 🎯 컨셉 키워드 축 (DECISIONS #153) ────────────────────────
  //
  // 🎁 부여 — 카드군이 다루는 키워드를 자기 카드에 **입힌다**.
  //    카드군이 "관통 덱 컨셉"이라는 말이 실제 규칙이 되는 지점이다.
  //
  // ⚠️ **엔진이 읽는 것만 부여한다** (`GRANTABLE_KEYWORDS`). 13종 중 둘뿐이다 —
  //    나머지는 카드 효과 해석기 전용이라 소환수에 얹어도 아무도 읽지 않는다.
  //    화면에는 부여됐다고 뜨는데 아무 일도 없는 죽은 기능이 되므로 넣지 않는다 (규칙 163).
  //      · directAttack → 소환수에 직접 (canAttackFace가 읽는다)
  //      · pierceShield → **진영 버프** (dealFaceDamage가 소모한다)
  // ⚠️ 소환수당 **한 번만** 부여한다 (`keywordGranted`). 영구 중첩은 눈덩이가 된다 (규칙 102).
  empower: {
    label: '컨셉 부여', tier: 3, usesConcept: true,
    hint: '부여: 카드군이 다루는 키워드(관통·직접공격)를 내 카드군 소환수에 입힌다',
    run({ theme, game, helpers }) {
      const { addBattleLog, audio, setSelfBuff } = helpers;
      const concept = readThemeConceptKeywords(theme).filter(isGrantableKeyword);
      if (concept.length === 0) return null;   // 부여할 수 있는 컨셉이 없으면 조용히 불발

      const given = [];
      for (const k of concept) {
        if (k === 'pierceShield') {
          // 진영 버프다 — 소환수에 얹으면 아무도 안 읽는다 (위 주석 참고)
          if (!setSelfBuff) continue;
          setSelfBuff('pierceShield', true);
          given.push(describeCardKeyword(k));
          continue;
        }
        // directAttack — 아직 못 받은 같은 카드군 소환수 하나에만
        const target = (game.playerMinions || []).find(m =>
          m && m.currentHp > 0 && belongsToTheme(m, theme) && !(m.keywordGranted && m.keywordGranted[k]));
        if (!target) continue;
        if (!target.keywordGranted) target.keywordGranted = {};
        target.keywordGranted[k] = true;
        target.directAttack = true;   // canAttackFace가 읽는 자리
        given.push(`${escapeHtml(target.name)}에 ${describeCardKeyword(k)}`);
      }
      if (given.length === 0) return null;
      audio.playShield();
      addBattleLog(comboLog('yellow', `🎯 [${escapeHtml(who(theme, helpers))} 컨셉 부여]`,
        `${given.join(' · ')}.`));
      return { name: `${theme.name} 컨셉 부여`, triggered: true };
    }
  },

  // ── ⚡ 충전 경제 (DECISIONS #154) ─────────────────────────────
  //
  // 🐛 `charges` 풀은 #135부터 있었는데 `overload` **하나**만 썼다. 그래서 액션 24개가
  //    서로를 모르는 fire-and-forget이었다 — 유저가 말한 "다채로운데 유기적이지 않다"의 정체다.
  //
  // 이제 같은 풀을 **생산·조건·비례·소비** 넷이 함께 읽는다:
  //      stockpile(생산) → charged(조건) / perCharge(비례) → discharge(소비)
  //    `overload`는 자기 임계치로 자동 방출하는 **닫힌** 형태로 남는다 — 둘은 다른 맛이다.
  //
  // ⚠️ 충전은 **카드군마다 따로**다(`charge.get(theme.id)`). 한 풀을 공유하면 다른 카드군이
  //    남의 충전을 써 버린다 — 덱에 카드군을 섞을수록 이득이 되면 정체성이 무너진다.

  // 🔋 축적 — 쌓는 것만 한다. 이번 턴에는 아무 일도 일어나지 않는다.
  //    ⚠️ 여기에 즉발 이득(방어막 등)을 얹지 마세요 — "콤보 하나는 효과 하나만" 원칙입니다.
  //       쌓는 동안 아무것도 안 하는 것이 이 액션이 치르는 값입니다.
  stockpile: {
    label: '충전 축적', tier: 2,
    hint: '축적: 발동마다 충전 +1 (턴을 넘어 남는다). charged 조건·perCharge 비례·discharge가 쓴다',
    run({ theme, helpers }) {
      const { addBattleLog, audio, charge } = helpers;
      if (!charge) return null;
      const cur = charge.get(theme.id);
      if (cur >= CHARGE_CAP) return null;   // 상한 — 헛발동으로 로그를 더럽히지 않는다
      const next = cur + 1;
      charge.set(theme.id, next);
      audio.playShield();
      addBattleLog(comboLog('cyan', `🔋 [${escapeHtml(who(theme, helpers))} 충전 축적]`,
        `충전 <b>${next}/${CHARGE_CAP}</b> — 쌓아 둡니다.`));
      return { name: `${theme.name} 충전 축적`, triggered: true };
    }
  },

  // 💥 소비 — 쌓인 충전을 **전부** 써서 그만큼 때린다. 없으면 발동하지 않는다.
  //    overload와 다른 점: 터뜨릴 **시점을 고른다**. 1충전에 쓰면 약하고, 5까지 참으면 세다.
  discharge: {
    label: '충전 방출', tier: 3,
    hint: '소비: 쌓인 충전을 전부 소모해 충전량만큼 피해 (언제 터뜨릴지 고른다). 연계에 statuses를 적으면 그것도 건다',
    // 💫 방출은 **상태이상 목록을 들 수 있다** (DECISIONS #258). 유저 제안:
    //    *"방출을 배열처럼 해서 배열 안에 상태이상 종류를 넣어서 있으면 있는 것들로 적용하고 없으면 데미지만"*
    //    ⚠️ 연계에 **적은** `statuses`만 읽는다 — 카드군 목록(`comboStatus`)을 읽으면 기본값 감전을 든
    //       방출 카드군 **전부**가 감전을 걸기 시작한다(`comboStatusesOf`의 ③).
    //    ⚖️ 얹을수록 피해가 준다(`statusDamageMult`) — 얹은 상태이상이 그만큼 값을 한다.
    run(ctx) {
      const { theme, helpers, scale, combo } = ctx;
      const { addBattleLog, audio, dealDamageToFoe, charge } = helpers;
      if (!charge) return null;
      const stacks = charge.get(theme.id);
      if (stacks <= 0) return null;   // 빈손으로 터지지 않는다
      charge.set(theme.id, 0);
      const 얹을것 = comboStatusesOf(theme, combo, false);
      // ⚠️ 로그에는 **실제로 들어간 값**을 찍는다 (규칙 30)
      const dealt = dealDamageToFoe(
        scale(Math.max(1, Math.round(stacks * DISCHARGE_PER_CHARGE * statusDamageMult(얹을것.length)))),
        `${theme.name} 충전 방출`);
      audio.playCrit();
      addBattleLog(comboLog('red', `💥 [${escapeHtml(who(theme, helpers))} 충전 방출]`,
        dealt > 0
          ? `충전 ${stacks}을(를) 모두 소모 — ${foeLabel(helpers)}에게 <b>${dealt}</b> 피해!`
          : `충전 ${stacks}을(를) 모두 소모 — 그러나 ${foeLabel(helpers)}의 방어가 받아냈습니다.`));
      // 피해 **뒤에** 건다 — 로그가 "방출 → 감전·화상" 순으로 읽힌다(규칙 343)
      if (얹을것.length) inflictPackage(ctx, 얹을것);
      return { name: `${theme.name} 충전 방출`, triggered: true };
    }
  },

  // ── 🔁 반향 (DECISIONS #155) ──────────────────────────────────
  //
  // 이 카드군이 **직전에 터뜨린 연계**를 위력을 깎아 한 번 더 실행한다.
  // 액션이 **다른 액션을 입력으로 받는** 유일한 구조다 — 그래서 "무엇을 먼저 터뜨릴까"가
  // 플레이 선택이 된다. 같은 반향 카드군이라도 앞에 무엇을 냈는지에 따라 전혀 다르게 된다.
  //
  // ⚠️ 재귀 가드가 셋이다. 하나라도 빠지면 판이 멈춘다:
  //    ① `_echoGuard` — 되풀이 도중에 또 반향이 불리면 거절 (중첩 차단)
  //    ② `echo`는 **기억에 남지 않는다** (runArchetypeCombo가 기록에서 제외)
  //    ③ 기억이 어쩌다 `echo`여도 되풀이하지 않는다 (저장·팩이 이상한 값을 넣어도 안전)
  echo: {
    label: '반향', tier: 3,
    hint: '반향: 이 카드군이 직전에 터뜨린 연계를 위력을 깎아 한 번 더 (무엇을 먼저 낼지가 선택이 된다)',
    run(ctx) {
      const { theme, helpers } = ctx;
      if (_echoGuard) return null;                       // ① 중첩 차단
      const recall = helpers && helpers.recall;
      if (!recall) return null;
      const prev = recall.get(theme.id);
      if (!prev || prev === 'echo') return null;         // ③ 기억이 echo면 거절
      const spec = ARCHETYPE_COMBO_ACTIONS[prev];
      if (!spec || typeof spec.run !== 'function') return null;   // 모르는 액션이면 조용히 불발

      _echoGuard = true;
      try {
        // ⚠️ 위력은 **되풀이하는 액션의 등급**으로 다시 계산한다 — `ctx.scale`은 echo의
        //    등급 보정이 걸려 있어서 그대로 쓰면 엉뚱한 값이 된다.
        const out = spec.run({
          ...ctx,
          scale: (base) => Math.max(1, Math.round(
            applyScaling(theme, scopeAdjustedBase(theme, tierAdjustedBase(prev, base)), ctx) * ECHO_POWER))
        });
        if (!out) return null;   // 되풀이한 연계가 불발이면 반향도 불발이다 (헛로그 금지)
        helpers.addBattleLog(comboLog('purple', `🔁 [${escapeHtml(who(theme, helpers))} 반향]`,
          `직전 연계 <b>[${escapeHtml(spec.label)}]</b>을(를) 위력 ${Math.round(ECHO_POWER * 100)}%로 되풀이했습니다.`));
        return { name: `${theme.name} 반향`, triggered: true };
      } finally {
        _echoGuard = false;
      }
    }
  },

  // ── 🗂️ 덱 순서 축 (DECISIONS #156) ───────────────────────────
  //
  // 지금까지 덱 조작은 **가져오는 것**뿐이었다: `plunder`(덱탑을 내 손으로) ·
  // `search`(덱에서 손으로). 아래 둘은 **순서만** 건드린다 — 아무것도 없애지 않는데도
  // "무엇을 뽑을지 아는" 플레이가 생긴다.
  //
  // 🗑️ 손패 털기(`ransack`)는 여기 있었다가 **제거됐다** (DECISIONS #157).
  //    무작위 파기는 `handDisrupt`가 이미 한다 — "확정 선택"만 얹은 것은 새 축이 아니라
  //    **값이 더 큰 같은 것**이었다(규칙 169). 손패 파기는 `handDisrupt` 하나다.


  // 🗂️ 내 덱탑 주작 — 같은 카드군 카드를 덱 맨 위로 올린다. **다음 드로우를 확정한다.**
  //    search와 다른 점: 손패로 가져오지 않으므로 **손패 상한을 먹지 않는다.**
  //    손이 꽉 찬 상태에서도 쓸 수 있는 유일한 서치이고, 대신 한 턴을 기다려야 한다.
  //    ⚠️ 덱의 **끝**이 맨 위다 (drawTo는 pop한다 — plunder와 같은 사정).
  stackDeck: {
    label: '덱탑 조작', tier: 3,
    hint: '정보: 같은 카드군 카드를 내 덱 맨 위로 (다음 드로우 확정 — 손패 상한을 안 먹는다)',
    run({ theme, game, helpers }) {
      const { addBattleLog, audio } = helpers;
      const deck = game.playerDeck || [];
      if (deck.length < 2) return null;
      const top = deck.length - 1;
      if (belongsToTheme(deck[top], theme)) return null;   // 이미 맨 위면 헛발동하지 않는다
      const idx = deck.findIndex(c => belongsToTheme(c, theme));
      if (idx === -1) return null;
      const [picked] = deck.splice(idx, 1);
      deck.push(picked);
      audio.playDraw();
      addBattleLog(comboLog('amber', `🗂️ [${escapeHtml(who(theme, helpers))} 덱탑 조작]`,
        `<b>[${escapeHtml(picked.name)}]</b>을(를) 덱 맨 위로 올렸습니다 — 다음에 뽑습니다.`));
      return { name: `${theme.name} 덱탑 조작`, triggered: true };
    }
  },

  // ⛏️ 상대 덱탑 주작 — 맨 위를 **맨 아래로** 보낸다.
  //    plunder(가져온다)·handDisrupt(파기한다)와 다른 축이다: 아무것도 없애지 않고
  //    **순서만** 어긋나게 한다. 상대가 준비한 다음 수가 덱 바닥으로 간다.
  bury: {
    label: '덱탑 매장', tier: 3,
    hint: '정보: 상대 덱 맨 위를 맨 아래로 (없애지 않고 순서만 어긋나게 한다)',
    run({ theme, game, helpers }) {
      const { addBattleLog, audio } = helpers;
      const deck = game.bossDeck || [];
      if (deck.length < 2) return null;   // 한 장이면 순서가 안 바뀐다
      const moved = deck.pop();
      if (!moved) return null;
      deck.unshift(moved);
      audio.playShield();
      addBattleLog(comboLog('blue', `⛏️ [${escapeHtml(who(theme, helpers))} 덱탑 매장]`,
        `${foeLabel(helpers)}이(가) 다음에 뽑을 카드를 덱 맨 아래로 묻었습니다. (덱 ${deck.length}장)`));
      return { name: `${theme.name} 덱탑 매장`, triggered: true };
    }
  },

  // ── ♻️ 순환 축 — 필드 → 덱 (DECISIONS #159) ───────────────────
  //
  // 유저 요청: *"묘지가 없다 — 죽으니 덱으로 돌아간다."*
  //
  // ⚠️ **진짜 사망 가로채기는 하지 않았다.** 죽음 처리(`removeDead`)가 **13곳**에 흩어져
  //    있어서, 거기를 가로채면 일부 경로에서만 되돌아오는 반쪽 기능이 된다 — 이 저장소가
  //    계속 싸워 온 유형이다(#94의 두 벌 구현, 규칙 120의 두 경로). 사망 훅을 만들려면
  //    소유 진영을 소환수에 새겨야 하고(지금은 `instanceId` 접두에만 있다) 13곳을 전부
  //    한 지점으로 모아야 한다 — 그건 별도 작업이다.
  //
  // 대신 **죽기 전에 회수한다.** "잃지 않고 순환한다"는 느낌은 같고 위험이 없다.
  // 그리고 방향 자체가 새 축이다 — 지금까지 **필드 → 덱**은 하나도 없었다
  // (search 덱→손 · plunder 상대덱→손 · stackDeck 덱 내부 · fusion 필드 합침).
  //
  // 값과 대가: 다친 몸을 **온전하게** 되살리지만 **덱**으로 간다 — 다시 뽑아야 한다.
  //   `stackDeck`(맨 위로)과 이으면 다음 턴에 되찾고, `deckLow`와는 반대로 작용한다.
  recycle: {
    label: '회수 순환', tier: 3,
    hint: '순환: 가장 다친 카드군 소환수를 **온전한 몸**으로 내 덱에 되돌린다 (손패가 아니다)',
    run({ theme, game, helpers }) {
      const { addBattleLog, audio } = helpers;
      const field = game.playerMinions || [];
      const deck = game.playerDeck;
      if (!Array.isArray(deck)) return null;
      const mine = field.filter(m => m && m.currentHp > 0 && belongsToTheme(m, theme));
      if (mine.length === 0) return null;

      // 🩹 **가장 다친 것**을 회수한다 — 멀쩡한 것을 뺄 이유가 없다.
      //    비율로 재야 큰 몸과 작은 몸을 공평하게 비교한다. 무작위를 안 쓰므로 락스텝 무관(규칙 217).
      let victim = mine[0];
      const ratio = (m) => (m.currentHp || 0) / Math.max(1, m.maxHp || m.currentHp || 1);
      for (const m of mine) { if (ratio(m) < ratio(victim)) victim = m; }

      const idx = field.indexOf(victim);
      if (idx === -1) return null;
      field.splice(idx, 1);

      // ♻️ **전장 상태를 벗기고** 온전한 몸으로 되돌린다.
      //    🐛 그대로 넣으면 체력 3짜리가 덱에 남아 다시 뽑아도 死카드다. 상태이상·소환
      //       후유증·부여 기록도 전장에서만 의미가 있으므로 함께 벗긴다.
      const fresh = { ...victim };
      delete fresh.statuses; delete fresh.summonedTurn; delete fresh.canAttack;
      delete fresh.keywordGranted; delete fresh.stepBuffed; delete fresh.blockedBy;
      if (fresh.maxHp) fresh.currentHp = fresh.maxHp;
      deck.push(fresh);   // ⚠️ 덱의 끝이 맨 위다 — 회수한 것을 바로 다시 뽑는다 (규칙 215)

      audio.playSummon();
      addBattleLog(comboLog('emerald', `♻️ [${escapeHtml(who(theme, helpers))} 회수 순환]`,
        `[${escapeHtml(victim.name)}](${victim.currentHp}/${victim.maxHp || '?'})을(를) 온전한 몸으로 `
        + `덱 맨 위에 되돌렸습니다 — 다음에 다시 뽑습니다. (덱 ${deck.length}장)`));
      return { name: `${theme.name} 회수 순환`, triggered: true };
    }
  },

  // ── ⏳ 영속 축 — 후유증 없음, 대신 턴 끝에 사라진다 (DECISIONS #160) ──
  //
  // 유저 요청: *"소환 후유증 없음 — 대신 턴 끝에 사라진다."*
  //
  // 이 게임의 소환수는 **낸 턴에 공격할 수 없고**(소환 후유증) 대신 **계속 남는다.**
  // 이 축은 그 거래를 뒤집는다: 지금 때리고 사라진다. 전장을 깔 이유가 없어지므로
  // 플레이가 통째로 달라진다 — 매 턴 폈다 접는다.
  //
  // ⚠️ 그래서 **오라·건축물·버프 연계와 전혀 안 맞는다.** 그게 이 축의 값이다 —
  //    다른 길을 포기하고 얻는 것이지, 공짜로 얹는 것이 아니다.
  // ⚠️ 소멸은 `endTurn(side)` **한 곳**에서 쓸어 간다. 여러 곳에서 지우면 진영마다
  //    다르게 사라진다 (규칙 222와 같은 사정 — 처리 지점을 늘리지 않는다).
  ephemeral: {
    label: '찰나 전개', tier: 3,
    hint: '영속: 이번 턴에 나온 카드군 소환수가 즉시 공격한다. 대신 내 턴 끝에 사라진다',
    run({ theme, game, helpers }) {
      const { addBattleLog, audio } = helpers;
      const turn = Number.isFinite(game.turnCount) ? game.turnCount : 0;
      // 이번 턴에 소환돼 **아직 못 움직이는** 카드군 소환수만 대상이다.
      //    이미 움직일 수 있는 고참에게 걸면 소멸만 얹는 손해다.
      const fresh = (game.playerMinions || []).filter(m =>
        m && m.currentHp > 0 && belongsToTheme(m, theme)
        && Number.isFinite(m.summonedTurn) && m.summonedTurn >= turn);
      if (fresh.length === 0) return null;

      for (const m of fresh) {
        // 🐛 `summonedTurn`을 **지워야** 한다. 남겨 두면 `refreshMinions`가
        //    (`summonedTurn >= turnCount`) 다시 묶어서, "즉시 공격"이 한 프레임만
        //    사는 거짓이 된다 — 실기가 아니라 검사로 먼저 잡았다.
        delete m.summonedTurn;
        m.canAttack = !m.blockedBy;
        m.ephemeralUntil = turn;   // endTurn이 이 표시를 보고 쓸어 간다
      }
      audio.playSummon();
      addBattleLog(comboLog('yellow', `⏳ [${escapeHtml(who(theme, helpers))} 찰나 전개]`,
        `${fresh.map(m => `[${escapeHtml(m.name)}]`).join(' ')} 즉시 공격 가능 — `
        + `대신 이번 턴이 끝나면 사라집니다.`));
      return { name: `${theme.name} 찰나 전개`, triggered: true };
    }
  },

  // ── 🃏 비용 축 — 덱에서 마나 없이 시전 (DECISIONS #161) ────────
  //
  // 유저 요청: *"덱에서 바로 시전 — 손을 거치지 않는다."*
  //
  // 이 게임의 카드는 **손에서, 마나를 치르고** 낸다. 이 축은 둘을 동시에 비튼다 —
  // 손패 상한과 마나 곡선이 함께 뜻을 잃는다. 그래서 플레이가 달라진다:
  // 손패를 모을 이유가 줄고, 덱 맨 위가 무엇인지가 중요해진다.
  //
  // 🔗 `stackDeck`(맨 위를 고른다)과 이으면 **고른 카드를 공짜로 낸다** — 이 저장소에서
  //    가장 강한 조합이다. 그래서 tier 4이고, `stackDeck`은 한 턴을 기다려야 한다.
  // ⚠️ 대가는 **모른다는 것**이다. 무엇이 나올지 모르고, 낼 수 없는 것(꽉 찬 전장의 소환수)이
  //    나오면 그냥 불발한다. 덱을 갈아 쓰는 것도 대가다 — `deckLow`가 다가온다.
  // 🚧 재귀 가드는 **헬퍼 쪽**에 있다(`castFromDeck`). 시전된 카드가 또 자기 연계를
  //    터뜨리므로, 그게 다시 `deckCast`면 덱이 통째로 나간다.
  // ── 🧬 변태 축 (DECISIONS #176) ────────────────────────────────
  //
  // 유저 요청: *"변신이라던가 진화 같은 효과도 있으면 좋겠네, 그런 키워드를 가지고 있는 카드군도"*
  //
  // 33개 액션 중 **전장의 몸을 다른 카드로 바꿔치는** 것이 없었다.
  //   · `fusion`은 둘을 **합쳐** 스탯을 더한다 (새 카드가 나오지 않는다)
  //   · `deckCast`는 대가 없이 **공짜 시전**한다 (전장을 쓰지 않는다)
  //   · `recycle`은 필드 → 덱으로 **방향이 반대**다
  // 진화는 **전장 한 기를 내주고 덱의 상위 카드를 세우는** 자원 전환이다 (규칙 218 확인 완료).
  evolve: {
    label: '진화', tier: 4,
    hint: '변태: 내 카드군 소환수 하나를 덱의 **더 비싼 같은 카드군 소환수**로 그 자리에서 바꾼다',
    run({ theme, game, helpers }) {
      const { addBattleLog, audio, evolve } = helpers;
      if (typeof evolve !== 'function') return null;   // 엔진이 안 주면 조용히 불발
      // 🧬 **가장 싼 것**부터 오른다 — 진화의 자연스러운 뜻이고, 큰 몸을 굴려 덱을 비우지 않는다
      const mine = (game.playerMinions || [])
        .filter(m => m && m.currentHp > 0 && m.cardType !== 'structure' && belongsToTheme(m, theme))
        .sort((a, b) => (a.cost || 0) - (b.cost || 0));
      for (const base of mine) {
        // 🧬 진화 로그·효과음·등장 효과는 엔진의 `evolveMinion`이 한 곳에서 한다 (DECISIONS #254).
        const r = evolve(base, { source: `⚜️ [${escapeHtml(who(theme, helpers))} 진화]` });
        if (!r) continue;   // 그 몸의 진화형이 덱에 없으면 다음 후보로
        return { name: `${theme.name} 진화`, triggered: true };
      }
      return null;   // 덱에 진화형이 하나도 없으면 불발 (덱을 그렇게 짜야 값을 한다)
    }
  },

  // 🐑 변신 — 진화의 **반대 방향**이다. 상대의 몸을 약하게 바꾼다.
  //    ⚠️ 치우지 않는다 — 전장이 안 열리므로 `destroy`·`sacrificeStrike`와 겹치지 않는다.
  transform: {
    label: '변신', tier: 4,
    hint: '변태: 상대의 **가장 센 소환수**를 약한 몸으로 바꾼다 (치우지 않아 자리는 남는다)',
    run({ theme, game, helpers }) {
      const { addBattleLog, audio, transformFoe } = helpers;
      if (typeof transformFoe !== 'function') return null;
      const foes = (game.bossMinions || [])
        .filter(m => m && m.currentHp > 0 && m.cardType !== 'structure')
        .sort((a, b) => (b.attack || 0) - (a.attack || 0));
      if (foes.length === 0) return null;
      const r = transformFoe(foes[0]);
      if (!r) return null;
      audio.playMagic();
      addBattleLog(comboLog('lime', `🐑 [${escapeHtml(who(theme, helpers))} 변신]`,
        `${escapeHtml(foeLabel(helpers))} [${escapeHtml(r.from.name)}]이(가) <b>[${escapeHtml(r.to.name)}]</b>(으)로 변했습니다 — 자리는 그대로 남습니다.`));
      return { name: `${theme.name} 변신`, triggered: true };
    }
  },

  deckCast: {
    label: '덱 시전', tier: 4,
    hint: '비용: 덱 맨 위 카드를 **마나 없이** 즉시 시전한다 (손을 거치지 않는다)',
    run({ theme, helpers }) {
      const { addBattleLog, audio, castFromDeck } = helpers;
      if (typeof castFromDeck !== 'function') return null;   // 엔진이 안 주면 조용히 불발
      const played = castFromDeck();
      if (!played) return null;
      audio.playMagic();
      addBattleLog(comboLog('purple', `🃏 [${escapeHtml(who(theme, helpers))} 덱 시전]`,
        `덱 맨 위 <b>[${escapeHtml(played.name)}]</b>(${played.cost || 0}마나)을(를) `
        + `마나 없이 시전했습니다.`));
      return { name: `${theme.name} 덱 시전`, triggered: true };
    }
  }
};

/**
 * 상태이상 하나를 건다. `inflict`와 (유산인) `freeze`가 공유한다.
 *
 * 어디에 걸리는가(본체 / 최전방 / 숙주 가능한 뒤쪽)는 **엔진 관문**이 정한다 —
 * 여기서 다시 판단하면 규칙이 두 벌이 된다 (규칙 120).
 */
/**
 * 💫 상태이상 **묶음**을 건다 — 부여와 방출이 같은 규칙을 쓴다 (DECISIONS #258).
 * 턴·세기는 `statusPackage(개수)` 한 곳에서 나온다. 하나라도 걸렸으면 그 결과를 돌려준다.
 */
function inflictPackage(ctx, 목록) {
  const 쓸것 = (목록 || []).filter(t => STATUS_EFFECTS[t]);
  if (쓸것.length === 0) return null;
  const { turns, valueMult } = statusPackage(쓸것.length);
  let 결과 = null;
  for (const type of 쓸것) {
    const 기본 = STATUS_EFFECTS[type].defaultValue || 0;
    // 세기를 안 깎는 경우(1~2종)는 값을 넘기지 않는다 — 넘기면 표의 기본값과 갈라질 여지가 생긴다
    const value = valueMult < 1 && 기본 > 0 ? Math.max(1, Math.round(기본 * valueMult)) : undefined;
    const r = inflictStatus(ctx, type, turns, value);
    if (r) 결과 = r;
  }
  return 결과;
}

function inflictStatus({ theme, card, game, helpers }, type, turns = COMBO_STATUS_TURNS, value = undefined) {
  const { addBattleLog, audio, setFoeStatus, setSelfStatus } = helpers;
  const spec = STATUS_EFFECTS[type];
  if (!spec) return null;

  // 🧬 거는 쪽 자격은 **그 사이클의 래퍼**가 정한다 (DECISIONS #142).
  //    감염(기생)은 몸을 보지 않고, 번식(임신)은 남성체·양성체만 건다.
  //    ⚠️ 연계는 카드가 아니라 카드군이 거는 것이라 **효과 보유 조건은 빼고** 몸 조건만 본다.
  //    조용히 불발하면 "연계가 고장났다"로 보이므로 이유를 남긴다.
  if (isCycleStatus(type) && !statusGoesToSelf(type) && !gateFor(type).canSeed(card)) {
    addBattleLog(`<div class="p-1 rounded-lg bg-slate-900/80 border border-slate-700 text-[10.5px] text-slate-400 my-0.5">` +
      `${spec.icon} [${escapeHtml(who(theme, helpers))}] ${escapeHtml(spec.name)}은(는) 이 몸으로는 걸 수 없습니다 — 불발.</div>`);
    return null;
  }

  const toSelf = statusGoesToSelf(type);
  const applied = toSelf
    ? setSelfStatus(type, turns, value)
    : setFoeStatus(type, turns, value);
  if (!applied) return null;

  audio.playMagic();
  // 🎯 **어디에 걸렸는지는 결과로 읽는다** (DECISIONS #253).
  //    어디에 걸지는 여전히 관문이 정한다(규칙 173) — 연계는 **판단하지 않고 확인만** 한다.
  //    `applyStatus`는 대상의 **살아 있는 기록**(`statuses[type]`)을 돌려주므로, 그 기록을 가진
  //    소환수가 있으면 거기, 없으면 본체다.
  //    🐛 예전엔 "`{보스 이름}` 쪽에 취약 2턴"이라 찍었다. 관문이 실제로는 [적A]에 걸고 그 줄을
  //       **먼저** 찍었는데, 마지막 줄이 보스 이름을 말해서 유저는 보스에 걸렸다고 읽었다
  //       (유저 신고: *"색채 쪽 여전히 보스 쪽에 카드군 취약이 걸리는 것 같은데?"*).
  //       적 소환수 칸에는 상태이상 표시도 없어서 적A에 걸린 것이 화면 어디에도 안 보였다.
  const 판 = ((toSelf ? game && game.playerMinions : game && game.bossMinions) || []);
  const 숙주 = 판.find(m => m && m.statuses && m.statuses[type] === applied);
  const 대상 = 숙주
    ? `[${escapeHtml(숙주.name)}]에게`
    : `${toSelf ? '아군' : escapeHtml(foeLabel(helpers))} 본체에`;
  addBattleLog(comboLog(toSelf ? 'emerald' : 'blue', `${spec.icon} [${escapeHtml(who(theme, helpers))} ${escapeHtml(spec.name)}]`,
    `${대상} ${escapeHtml(spec.name)} ${turns}턴${value !== undefined ? ` (세기 ${applied.value})` : ''}.`));   // 깎인 세기는 실제 기록값으로 (규칙 30)
  return { name: `${theme.name} ${spec.name}`, triggered: true };
}

// ============================================================
// 🏅 연계 액션 등급 — 좋은 액션이 한쪽에 몰리지 않게
// ------------------------------------------------------------
// 액션마다 강함이 다르다. 등급을 매겨두면
//   1) LLM이 카드군을 만들 때 강한 액션만 고르는 걸 막을 수 있고
//   2) 위력 기본치를 등급에 맞춰 자동 조정할 수 있다
//
// tier  : 1(기본) ~ 4(최상). 높을수록 강한 연계.
// base  : 위력 기본치. scale()이 이 값을 받아 증가방식을 적용한다.
// ============================================================
export const COMBO_TIERS = {
  1: { label: '기본', desc: '언제 써도 무난한 연계', powerMult: 1.0 },
  2: { label: '준수', desc: '조건이 맞으면 강한 연계', powerMult: 0.85 },
  3: { label: '강력', desc: '판을 뒤집는 연계', powerMult: 0.7 },
  4: { label: '최상', desc: '게임을 끝내는 연계', powerMult: 0.55 }
};

/** 액션 등급이 높을수록 기본 위력을 낮춰 균형을 맞춘다 */
export function tierAdjustedBase(action, base) {
  const spec = ARCHETYPE_COMBO_ACTIONS[action];
  const tier = COMBO_TIERS[spec && spec.tier] || COMBO_TIERS[1];
  return Math.max(1, Math.round(base * tier.powerMult));
}

/** 등급별 액션 목록 (프롬프트 생성용) */
export function actionsByTier() {
  const grouped = { 1: [], 2: [], 3: [], 4: [] };
  for (const [key, spec] of Object.entries(ARCHETYPE_COMBO_ACTIONS)) {
    grouped[spec.tier || 1].push(`${key}(${spec.label})`);
  }
  return grouped;
}

// ============================================================
// 🧾 프롬프트에 실을 액션 안내 — **이 표에서 파생**한다
// ------------------------------------------------------------
// 🐛 예전엔 card-forge.js와 card-pack.js가 목록을 **손으로 베껴** 들고 있었고,
//    card-pack.js 한 파일 안에서도 두 목록이 서로 달랐다 (한쪽 8개, 다른 쪽 14개).
//    그래서 새 액션을 만들어도 LLM은 그것이 있는 줄 몰랐다 — 규칙 26·92와 같은 사정이다.
// ============================================================

/** JSON 스키마에 넣을 enum 문자열 ("search|chainDamage|…") */
export function comboActionEnum() {
  return Object.keys(ARCHETYPE_COMBO_ACTIONS).join('|');
}

/** 등급 안내 + 새 축 힌트. 프롬프트에 그대로 끼운다. */
export function comboActionGuide() {
  const grouped = actionsByTier();
  const lines = [];
  for (const t of [1, 2, 3, 4]) {
    if (!grouped[t].length) continue;
    lines.push(`  [${t}등급 ${COMBO_TIERS[t].label}] ${grouped[t].join(' · ')}`);
  }
  const hinted = Object.entries(ARCHETYPE_COMBO_ACTIONS).filter(([, s]) => s.hint);
  if (hinted.length) {
    lines.push('  🆕 아래 액션은 다른 것에 없는 **축**을 연다. 카드군 컨셉이 맞으면 적극적으로 쓰라:');
    for (const [key, spec] of hinted) lines.push(`     - ${key}: ${spec.hint}`);
  }
  lines.push('  💡 3~4등급만 고르지 말 것. 카드군 대부분은 1~2등급이어야 게임이 굴러간다.');
  lines.push('  💡 archetype*로 시작하는 액션은 **같은 카드군에만** 적용되는 특수 연계다.');
  lines.push('     카드군 정체성을 살리고 싶으면 이쪽을 쓰라.');
  return lines.join('\n');
}

/**
 * 🎭 **연계를 여러 개 고를 때**의 안내문 (DECISIONS #241).
 *
 * ⚠️ 예시는 **표에서 만든다** — 손으로 적으면 액션 이름이 바뀔 때 갈라진다(규칙 168·199).
 * ⚠️ "둘을 고르면 더 세다"로 읽히면 안 된다. 조건이 맞는 것이 전부 터지므로 위력은
 *    자동으로 깎인다(`comboCountMult`) — 이득은 **세기가 아니라 리듬**이다.
 * ⚠️ 규칙 169: 새 연계는 값이 아니라 **축**을 더한다. 피해 둘을 고르는 것은 그냥 큰 값이다.
 */
export function multiComboGuide() {
  const 짝 = [];
  // 서로를 살리는 짝을 표에서 찾아 보인다 — 충전 경제가 그 원형이다 (#154)
  if (ARCHETYPE_COMBO_ACTIONS.stockpile && ARCHETYPE_COMBO_ACTIONS.discharge) {
    짝.push(`  · "stockpile"(쌓기) + "discharge"(터뜨리기)`
      + ` — 쌓는 쪽은 "always", 터뜨리는 쪽은 "charged"로 두면 ${CHARGED_THRESHOLD}턴마다 한 번 크게 터진다.`);
  }
  if (ARCHETYPE_COMBO_ACTIONS.inflict && ARCHETYPE_COMBO_ACTIONS.spread) {
    짝.push('  · "inflict"(하나 걸기) + "spread"(퍼뜨리기) — 걸고 나서 판 전체로 번진다.');
  }
  if (ARCHETYPE_COMBO_ACTIONS.inflict && ARCHETYPE_COMBO_ACTIONS.harvest) {
    짝.push('  · "inflict"(걸기) + "harvest"(거두기) — 걸어 둔 것을 값으로 바꾼다.');
  }
  return [
    '🎭 MULTIPLE COMBOS (선택 — 두 연계가 **서로를 살릴 때만**):',
    '카드군은 연계를 최대 2~3개 가질 수 있고, **조건이 맞는 것이 전부** 터진다.',
    '- 쓰려면 "themeCombos"에 [{action, trigger, scaling}, ...] 로 적는다. 안 쓰면 비워 둘 것.',
    '- ⚖️ 여러 개를 골라도 **더 세지지 않는다** — 개수만큼 각각의 위력이 깎인다.',
    '  얻는 것은 세기가 아니라 **리듬**이다(쌓다가 터진다 / 걸고 나서 번진다).',
    '- ❌ 피해 두 개처럼 **같은 축을 두 번** 고르지 마라. 그건 새 축이 아니라 그냥 큰 값이다.',
    // 💫 연계별 상태이상 (DECISIONS #258) — 방출에 얹는 길을 모델도 알아야 쓴다(규칙 324)
    ...(ARCHETYPE_COMBO_ACTIONS.discharge ? [
      '- 💫 "discharge"(방출)에는 "statuses": [...]를 얹을 수 있다 — 컨셉이 "터지면서 태운다"처럼 상태이상을',
      '  함께 말할 때만. 얹을수록 **방출 피해가 줄고** 상태이상 하나하나도 약해진다(많이 = 세다가 아니다).'
    ] : []),
    ...(짝.length ? ['- ✅ 서로를 살리는 짝의 보기:', ...짝] : []),
    '- 💡 하나로 충분하면 하나가 낫다. 억지로 둘을 만들면 카드군이 산만해진다.'
  ].join('\n');
}

// 별칭/구버전 액션명을 정규 액션명으로. 알 수 없으면 null.
export function normalizeComboAction(action) {
  if (!action) return null;
  if (ARCHETYPE_COMBO_ACTIONS[action]) return action;
  const aliased = COMBO_ACTION_ALIASES[action];
  return (aliased && ARCHETYPE_COMBO_ACTIONS[aliased]) ? aliased : null;
}

// 설명문에서 콤보 액션 추론 (LLM이 comboAction을 안 줬을 때의 폴백)
const ACTION_KEYWORD_HINTS = [
  ['search', ['서치', 'search', '찾아']],
  ['manaCharge', ['마나', '충전', '공명']],
  ['specialSummon', ['소환', '정령', '토큰']],
  ['freeze', ['동결', '결빙', '기절']],
  ['doubleCast', ['더블', '2연속', '과충전']],
  ['shieldHeal', ['방어막', '결계', '실드', '치유']],
  ['draw', ['드로우', 'draw']]
];

export function inferComboActionFromText(text = '') {
  const desc = String(text || '').toLowerCase();
  for (const [action, hints] of ACTION_KEYWORD_HINTS) {
    if (hints.some(h => desc.includes(h))) return action;
  }
  return 'chainDamage';
}

/**
 * 실제 콤보 실행.
 *
 * 진영은 인자가 아니라 **게임 뷰**가 정한다. 플레이어 카드는 state를, 상대 카드는
 * 진영을 뒤집은 거울 뷰를 받고, 헬퍼도 그 진영 기준으로 만든 것을 받는다
 * (battle-engine의 viewFor / helpersFor). 그래서 구현은 한 벌이다.
 *
 * 🐛 예전엔 `side` 인자로 두 벌 중 하나를 골랐고, 보스 구현은 raw state를 읽었다.
 *    두 벌은 서로 달라졌고 발동조건은 한동안 플레이어만 검사했다 (DECISIONS #94).
 *
 * 카드군마다 "언제 터지는가(trigger)"와 "얼마나 세지는가(scaling)"가 다르다.
 * 조건이 안 맞으면 발동하지 않는다 — 이게 덱 빌딩의 재미를 만든다.
 */
export function runArchetypeCombo(theme, card, game, helpers) {
  // 🎭 카드군은 연계를 **여럿** 가질 수 있다 (DECISIONS #240). 읽기는 `readThemeCombos` 한 곳이다
  //    (규칙 206 — `theme.comboAction`을 직접 읽으면 첫째만 본다).
  const combos = readThemeCombos(theme).filter(c => {
    const a = normalizeComboAction(c.action);
    return a && typeof (ARCHETYPE_COMBO_ACTIONS[a] || {}).run === 'function';
  });
  if (combos.length === 0) return null;

  // 같은 카드군 아군 수 (트리거·스케일링 양쪽이 쓴다). "내 전장"은 뷰의 playerMinions다.
  const field = game.playerMinions || [];
  const allies = field.filter(m => m !== card && (m.instanceId || m.id) !== (card.instanceId || card.id) && belongsToTheme(m, theme)).length;
  const ctx = { theme, card, game, helpers, allies };
  // ⚖️ 조건이 맞는 것이 **전부** 터지므로 각각의 위력을 깎는다 — 안 깎으면 많이 단 쪽이 그냥 세다
  const 배수 = comboCountMult(combos.length);

  const 결과 = [];
  const 대기 = [];
  for (const c of combos) {
    const action = normalizeComboAction(c.action);
    // 🔁 발동 조건은 **연계마다 따로**다 (유저 결정: "조건이 맞는 것만").
    //    양 진영에 똑같이 적용된다 — 같은 코드, 뒤집힌 뷰.
    const trig = checkTrigger({ ...theme, comboTrigger: c.trigger }, ctx);
    if (!trig.passed) { 대기.push(trig.spec.label); continue; }
    try {
      const out = ARCHETYPE_COMBO_ACTIONS[action].run({
        ...ctx,
        combo: c,   // 💫 연계마다 따로 드는 상태이상(`statuses`)을 액션이 읽는다 (DECISIONS #258)
        scale: (base) => Math.max(1, Math.round(
          applyScaling({ ...theme, comboScaling: c.scaling },
            scopeAdjustedBase(theme, tierAdjustedBase(action, base)), ctx) * 배수))
      });
      if (!out) continue;
      결과.push(out);
      // 🔁 무엇이 터졌는지 기억한다 — `echo`가 되풀이할 대상이다 (DECISIONS #155).
      //    ⚠️ `echo` 자신은 기록하지 않는다: 남기면 "반향의 반향"이 되어 되풀이가 영원히 돈다.
      //    ⚠️ 불발(null)도 기록하지 않는다 — 터지지 않은 것을 되풀이할 수는 없다.
      if (action !== 'echo' && helpers && helpers.recall) helpers.recall.set(theme.id, action);
    } catch (e) {
      console.warn(`[Archetype Combo] '${action}' 실행 중 오류:`, e);
    }
  }

  // 하나도 못 터졌고 **조건 때문**이면 왜 대기인지 말한다 (조용한 불발은 고장으로 보인다)
  if (결과.length === 0) {
    if (대기.length > 0) {
      helpers.addBattleLog(
        `<div class="p-1 rounded-lg bg-slate-900/80 border border-slate-700 text-[10.5px] text-slate-400 my-0.5">` +
        `⚜️ [${escapeHtml(who(theme, helpers))}] 연계 대기 — 조건: ${대기.join(' / ')}</div>`
      );
    }
    return null;
  }
  // 여럿이 터졌어도 **하나의 결과**로 돌려준다 — 호출부는 "터졌는가"만 본다
  return 결과.length === 1 ? 결과[0]
    : { name: 결과.map(r => r.name).join(' + '), triggered: true, parts: 결과.length };
}

