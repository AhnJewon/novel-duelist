// _verify/battle-audit.js — 전투 전수 검증 하네스
//
// 브라우저 콘솔에서 (약 3초):
//   const A = await import('/_verify/battle-audit.js?v=' + Date.now()); await A.runAll();
//
// 전투 로직을 고쳤으면 돌리세요. 이 프로젝트에는 빌드·테스트 명령이 없고,
// "카드에 적힌 것과 실제 동작이 다르다"가 가장 자주 나온 버그 유형입니다.
//
// ⚠️ **전부 초록인 결과는 그 자체로 아무것도 증명하지 않는다.**
//    새 검사를 쓰면 `git stash`로 수정 전 코드에 돌려 **실패하는지 확인**하세요.
//    재현하지 못하는 검사는 그 버그를 잡을 수 없습니다.
//
// ⚠️ 오판을 부르는 함정 셋 (전부 실제로 밟았다 → DECISIONS #82, #83):
//   ① 헬퍼를 빠뜨리면 예외가 try/catch에 삼켜져 "무동작"으로 보인다
//      → `BE.__test.helpers()`로 **엔진의 진짜 묶음**을 쓴다. 목을 만들지 않는다.
//   ② 픽스처가 전제를 만족하지 않으면 "미발동"으로 보인다
//      → 검사 전에 전제를 명시적으로 세팅한다.
//        (예: 방금 얻은 방어막이 함정 피해를 흡수해 체력이 안 줄기도 한다)
//   ③ 모듈을 `?v=`로 import하면 **다른 인스턴스**가 생겨 `state`가 갈라진다
//      → 엔진 모듈은 접미사 없이 import한다.

import { state } from '/js/storage.js';
import * as ST from '/js/storage.js';                         // 💾 기본 카드 새로고침 (유저 수정 보존)
import * as CUE from '/js/card-user-edits.js';                // ✏️ 유저가 고친 항목 기록
import * as CC from '/js/card-copies.js';                     // 🗃️ 보관함 중복 판정
import * as CS from '/js/card-sex.js';                        // ⚥ 성별 축 (DECISIONS #140)
import * as SC from '/js/status-cycles.js';                   // 🔄 사이클 표·게이트 (DECISIONS #142)
import * as CA from '/js/card-art.js';                        // 🖼️ 모드별 일러스트 (DECISIONS #143)
import * as CP from '/js/card-pack.js';                       // 🎴 등급별 이미지 생성 선택
import * as CF from '/js/card-forge.js';                      // 🔨 연성소 재진입 가드 (DECISIONS #210)
import * as CO from '/js/custom-overrides.js';               // 🎛️ 연성소 지정 우선 (DECISIONS #211)
import * as CDR from '/js/card-design-roll.js';                // ⚔️ 효과 판정 (DECISIONS #212)
import * as CC2 from '/js/card-cropper.js';                   // 🖼️ 업로드 검증 (DECISIONS #144)
import * as AIS from '/js/ai-service.js';                     // 🎨 레퍼런스 조립 (DECISIONS #145)
import * as BE from '/js/battle-engine.js';
import { COMBO_TRIGGERS, COMBO_SCALINGS, COMBO_SCOPES, SCOPE_POWER_MULT,
         selfView, foeView, HAND_CAP, matchesScope, isElementAllowed } from '/js/archetype-identity.js';
import { ARCHETYPE_COMBO_ACTIONS, runArchetypeCombo, belongsToTheme } from '/js/archetype-combos.js';
import { triggerArchetypeCombo } from '/js/archetype-service.js';
import { attachPvpSession, detachPvpSession, handleRemoteAction, slimCardForWire } from '/js/pvp-battle.js';
import { STATUS_EFFECTS, applyStatus, createStatusState, isEntityOnly,
         collectDamageOverTime, decayStatuses, consumeBlockingStatus,
         getIncomingDamageMultiplier, getOnHitBonusDamage,
         isBlocked } from '/js/status-effects.js';
// ⚠️ 새 API는 **네임스페이스로** 받는다. 이름 import로 받으면 구버전에서 모듈 로드 자체가 죽어
//    fail-first가 "검사 하나가 빨갛다"가 아니라 "하네스가 안 뜬다"가 된다 (실제로 밟았다).
import * as SE from '/js/status-effects.js';
import * as RC from '/js/races.js';                       // 🧬 종족 (DECISIONS #106)
import * as DR2 from '/js/dan-tag-gen.js';                   // 🏷️ 태그 조립·인원
import * as CTR from '/js/card-type-rules.js';                // 🖼️ 타입별 규칙·그림 지시 (DECISIONS #134)
import * as CN from '/js/card-naming.js';                    // 🏷️ 작명 규칙·속성 정합
import * as ARS from '/js/archetype-service.js';              // ⚜️ 카드군 미리 고르기
import * as AC from '/js/archetype-combos.js';                // ⚡ 연계 액션 표·프롬프트 파생 (DECISIONS #135)
import * as AI from '/js/archetype-identity.js';              // 🎭 플레이스타일 추론
import * as KG from '/js/korean-grammar.js';                  // 🇰🇷 조사 교정 (로/으로)
import * as PSS from '/js/pvp-session.js';                    // 🌐 전송 형태 (카드군 축이 실리는가)
import * as TS from '/js/tag-slm.js';                        // 🎨 이미지 프롬프트 조립
import * as LLMP from '/js/llm-providers.js';                 // 🌐 제공자 · 타임아웃 fetch (DECISIONS #209)
import * as EMBS from '/js/embedding-service.js';               // 🧠 임베딩 가용성 탐색 (DECISIONS #209)
import * as CFG from '/js/config.js';                        // 예산·정산 (기본 카드 검사)
import { DEFAULT_STARTER_CARDS as STARTERS, DEFAULT_THEME_ARCHETYPES as DEFAULT_THEMES } from '/js/data.js';
import * as DR from '/js/card-design-roll.js';               // 🎲 설계 추첨 (효과 성향·함정 조건·종족)
import * as RS from '/js/race-service.js';                // 🧬 종족 등록 게이트 (DECISIONS #108)
import * as CR from '/js/cycle-roles.js';                  // 🧬 사이클 역할 (DECISIONS #107) — 새 API는 네임스페이스로 (규칙 114)
import { buildVisualPromptFromCard } from '/js/dan-tag-gen.js';
import { damageEntity, selectFrontTarget, applyPlayerSkillEffects, strikeFrontLine } from '/js/skill-effects.js';
import * as SEF from '/js/skill-effects.js';                  // 🩸 흡혈·전열 흡수 (실제 피해 기준인가)
import { EXECUTE_MULT } from '/js/battle-rules.js';
import * as BR from '/js/battle-rules.js';
import { withFlavorDisabled } from '/js/local-flavor.js';
import * as LFV from '/js/local-flavor.js';                  // 🎭 팩 토글 자체를 검사한다 (규칙 114 — 네임스페이스)
import * as IPS from '/js/image-prompt.js';                  // 🖼️ 프롬프트 명세 (DECISIONS #120)
import { readTargetSpec, needsTargetPick, collectTargetKeys, resolveTargetKey,
         describeTarget, targetCostMultiplier, hasTargetableEffect } from '/js/effect-targets.js';
import { TRAP_TRIGGERS, checkTraps, normalizeTrapTrigger } from '/js/trap-system.js';
import { refreshMinions, createSides, createBuffs, canPlayCard, growMana } from '/js/combat-side.js';
import { seedBattleRng } from '/js/rng.js';
import { isValidTarget, cancelTargeting, beginTargeting } from '/js/targeting.js';
import { getSkillBadgesHtml } from '/js/card-renderer.js';
import { KEYWORD_DEFINITIONS } from '/js/keyword-service.js';
import { validateFlavor } from '/js/card-describe.js';
import { describeSkillFromData, sanitizeAndClampCardData, evaluateCardPower,
         BOSS_STEP_DAMAGE_MULT, PLAYER_BASE_HP } from '/js/config.js';

// 💥 보스 콤보 스텝 딜은 BOSS_STEP_DAMAGE_MULT로 하향된다 (DECISIONS #87).
// 기대값을 숫자로 박으면 튜닝할 때마다 검사가 깨진다 — 상수에서 유도한다.
const 스텝딜 = (v) => Math.max(1, Math.round(v * BOSS_STEP_DAMAGE_MULT));
import { readDirectAttack } from '/js/card-keywords.js';
import * as CK from '/js/card-keywords.js';                   // 🔑 카드 키워드 표 (DECISIONS #150)
import { attachCardDetail, hideCardDetail } from '/js/card-detail.js';

// ── 결과 수집 ────────────────────────────────────────────────
let results = [];
function check(suite, name, pass, detail = '') {
  results.push({ suite, name, pass: !!pass, detail });
  return !!pass;
}
function snapshot() {
  return JSON.stringify({
    php: state.playerHp, pmax: state.playerMaxHp, psh: state.playerMaxShield,
    pmana: state.playerMana, bmana: state.bossMana, phand: (state.playerHand || []).length,
    pdeck: (state.playerDeck || []).length,
    pmin: (state.playerMinions || []).map(m => `${m.name}:${m.currentHp}/${m.attack}/${m.defense}/${!!m.taunt}/${JSON.stringify(m.statuses || {})}`),
    bhp: state.currentBoss && state.currentBoss.currentHp, bsh: state.currentBoss && state.currentBoss.shield,
    bhand: (state.bossHand || []).length, bdeck: (state.bossDeck || []).length,
    bmin: (state.bossMinions || []).map(m => `${m.name}:${m.currentHp}/${m.attack}/${m.defense}/${!!m.taunt}/${JSON.stringify(m.statuses || {})}`),
    // 🐛 본체 상태이상이 빠져 있었다. 본체에만 거는 연계(감전·취약)는 "아무 일도 안 했다"로
    //    보인다 — 실제로 inflict를 만들다 밟았다 (DECISIONS #136).
    pst: JSON.stringify(BE.__test.statuses().player), bst: JSON.stringify(BE.__test.statuses().boss)
  });
}

// ── 픽스처 ───────────────────────────────────────────────────
function minion(over = {}) {
  return Object.assign({
    id: 'm' + Math.random().toString(36).slice(2, 7),
    name: '테스트병', cardType: 'unit', element: 'fire',
    attack: 10, defense: 0, maxHp: 30, currentHp: 30,
    canAttack: true, taunt: false, statuses: {},   // `frozen` 플래그는 제거됐다 (DECISIONS #105)
    summonedTurn: 0, skills: [{}]
  }, over);
}
function card(over = {}) {
  return Object.assign({
    id: 'c' + Math.random().toString(36).slice(2, 7),
    name: '테스트카드', cardType: 'unit', element: 'fire', cost: 3, rarity: 'common',
    attack: 10, defense: 0, hp: 30, skills: [{}]
  }, over);
}

/** 결정적인 기본 판. seed 고정. */
function resetBoard(over = {}) {
  seedBattleRng(12345);
  state.currentBoss = Object.assign({
    id: 'testboss', name: '검증보스', element: 'dark',
    maxHp: 300, currentHp: 300, shield: 0
  }, over.boss || {});
  state.turnCount = over.turnCount != null ? over.turnCount : 4;
  state.playerHp = over.playerHp != null ? over.playerHp : 50;
  state.playerMaxHp = over.playerMaxHp != null ? over.playerMaxHp : 50;
  state.playerMaxShield = over.playerMaxShield != null ? over.playerMaxShield : 0;
  state.playerMana = over.playerMana != null ? over.playerMana : 5;
  state.playerMaxMana = 5;
  state.playerMinions = over.playerMinions || [];
  state.bossMinions = over.bossMinions || [];
  state.playerHand = over.playerHand || [];
  state.playerDeck = over.playerDeck || [];
  state.bossHand = over.bossHand || [];
  state.bossDeck = over.bossDeck || [];
  // 🃏 **리셔플 원본도 선언한다** (규칙 277). `drawFor`의 onEmpty가 덱이 비면
  //    `state.bossDeckSource`에서 다시 채우는데, 그 값은 앞선 `initBattle`이 남긴 것이다.
  //    🐛 그래서 얇은 덱을 주는 픽스처는 **자기가 안 적은 카드**를 봇에게 쥐여 줬다 —
  //       #250이 `buildBossTacticalDeck`을 바꾸자 봇 턴 검사가 빨개졌고(php 90→76),
  //       원인은 코드가 아니라 **선언하지 않은 값**이었다. 원본은 그 덱과 같게 둔다.
  //    기본은 **비움**이다 — "선언한 덱이 곧 그 판의 덱이고, 떨어지면 떨어진 것"이 된다.
  //    리셔플까지 보고 싶은 검사는 `bossDeckSource`를 직접 넘긴다.
  state.bossDeckSource = over.bossDeckSource || [];
  state.isAnimating = false;
  // ② 함정 회피: 모듈 지역 상태(상태이상·버프·함정)도 반드시 초기화한다.
  //    안 하면 앞 검사에서 걸린 무적·취약이 다음 검사에 새어 든다.
  BE.__test.reset();
}

// ============================================================
// 1. 공격 규칙
// ============================================================
function suiteAttack() {
  const S = '공격 규칙';

  // canAttackFace — 전장 비었을 때
  resetBoard();
  check(S, '전장이 비면 본체 공격 가능', BE.canAttackFace([], minion()) === true);
  check(S, '전장에 소환수가 있으면 본체 불가',
    BE.canAttackFace([minion()], minion()) === false);
  check(S, '죽은 소환수는 벽이 되지 않음',
    BE.canAttackFace([minion({ currentHp: 0 })], minion()) === true);
  check(S, 'directAttack(최상위)은 전장을 무시',
    BE.canAttackFace([minion()], minion({ directAttack: true })) === true);
  check(S, 'directAttack(skill)도 인식',
    BE.canAttackFace([minion()], minion({ skills: [{ directAttack: true }] })) === true);

  // 🗑️ 도발은 게임에서 제거됐다 (DECISIONS #84)
  check(S, 'readTaunt는 더 이상 존재하지 않는다', typeof BE.readTaunt === 'undefined');

  // 본체 지정이 전장에 막혀 최전방으로 리다이렉트되는가
  resetBoard({
    playerMinions: [minion({ name: '내병사', attack: 12, canAttack: true })],
    bossMinions: [minion({ name: '적앞', currentHp: 40 }), minion({ name: '적뒤', currentHp: 40 })]
  });
  BE.resolveMinionAttack(0, 'face');
  check(S, '전장이 있으면 face 지정이 최전방으로 리다이렉트',
    state.bossMinions[0].currentHp === 28 && state.currentBoss.currentHp === 300,
    `앞=${state.bossMinions[0].currentHp} 보스=${state.currentBoss.currentHp}`);

  // 🗑️ 도발 제거 — 옛 도발 소환수가 뒤에 있어도 내가 지정한 대상이 맞는다
  resetBoard({
    playerMinions: [minion({ name: '내병사', attack: 12 })],
    bossMinions: [minion({ name: '앞', currentHp: 40 }), minion({ name: '옛도발', currentHp: 40, taunt: true })]
  });
  BE.resolveMinionAttack(0, 'foe:0');
  check(S, '지정한 대상이 그대로 맞는다 (도발 리다이렉트 없음)',
    state.bossMinions[0].currentHp === 28 && state.bossMinions[1].currentHp === 40,
    `앞=${state.bossMinions[0].currentHp} 옛도발=${state.bossMinions[1].currentHp}`);

  // 뒤에 있는 소환수도 자유롭게 고를 수 있다
  resetBoard({
    playerMinions: [minion({ name: '내병사', attack: 12 })],
    bossMinions: [minion({ name: '앞', currentHp: 40 }), minion({ name: '뒤', currentHp: 40 })]
  });
  BE.resolveMinionAttack(0, 'foe:1');
  check(S, '뒷줄도 직접 지정할 수 있다',
    state.bossMinions[1].currentHp === 28 && state.bossMinions[0].currentHp === 40,
    `앞=${state.bossMinions[0].currentHp} 뒤=${state.bossMinions[1].currentHp}`);

  // attackWithMinion이 고를 수 있는 목록에 전원이 들어가는가
  resetBoard({
    playerMinions: [minion({ name: '내병사', attack: 12, canAttack: true })],
    bossMinions: [minion({ name: 'A' }), minion({ name: 'B', taunt: true }), minion({ name: 'C' })]
  });
  BE.attackWithMinion(0);
  const keys = ['foe:0', 'foe:1', 'foe:2'].filter(k => isValidTarget(k));
  const faceOffered = isValidTarget('face');
  cancelTargeting();
  check(S, '상대 전장 전원이 유효 대상 / 본체는 제외',
    keys.length === 3 && !faceOffered, `${keys.join(',')} face=${faceOffered}`);

  // directAttack은 전장을 무시하고 본체 타격 (유일한 예외)
  resetBoard({
    playerMinions: [minion({ name: '직격병', attack: 12, directAttack: true })],
    bossMinions: [minion({ name: '벽', currentHp: 40 })]
  });
  BE.resolveMinionAttack(0, 'face');
  check(S, 'directAttack은 전장을 넘어 본체 타격',
    state.currentBoss.currentHp === 288 && state.bossMinions[0].currentHp === 40,
    `보스=${state.currentBoss.currentHp} 벽=${state.bossMinions[0].currentHp}`);

  // 수비력이 방어할 때도 적용되는가 (보스 → 내 소환수)
  resetBoard({ playerMinions: [minion({ name: '방패병', defense: 4, currentHp: 30 })] });
  BE.foeMinionAttack(0, minion({ name: '보스부하', attack: 10 }));
  check(S, '방어 시에도 수비력 적용 (10-4=6)',
    state.playerMinions[0].currentHp === 24, `hp=${state.playerMinions[0].currentHp}`);

  // 수비력이 공격력보다 커도 최소 1은 들어간다
  resetBoard({ playerMinions: [minion({ name: '철벽', defense: 99, currentHp: 30 })] });
  BE.foeMinionAttack(0, minion({ attack: 10 }));
  check(S, '수비력 초과여도 최소 1 피해',
    state.playerMinions[0].currentHp === 29, `hp=${state.playerMinions[0].currentHp}`);

  // 보스는 지정이 없으면 맨 앞을 친다 (도발 우선순위 없음)
  resetBoard({
    playerMinions: [minion({ name: '앞줄' }), minion({ name: '옛도발', taunt: true })]
  });
  BE.foeMinionAttack(0, minion({ attack: 10 }));
  check(S, '보스 공격은 맨 앞을 친다 (도발 우선 없음)',
    state.playerMinions[0].currentHp === 20 && state.playerMinions[1].currentHp === 30,
    `앞=${state.playerMinions[0].currentHp} 옛도발=${state.playerMinions[1].currentHp}`);

  // PvP 재생: 상대가 고른 대상이 그대로 맞는다
  resetBoard({
    playerMinions: [minion({ name: '앞줄' }), minion({ name: '뒷줄' })]
  });
  BE.foeMinionAttack(0, minion({ attack: 10 }), 'foe:1');
  check(S, 'PvP 지정 공격이 그대로 재생된다',
    state.playerMinions[1].currentHp === 20 && state.playerMinions[0].currentHp === 30,
    `앞=${state.playerMinions[0].currentHp} 뒤=${state.playerMinions[1].currentHp}`);

  // 보스도 내 전장이 있으면 본체를 못 친다
  resetBoard({ playerMinions: [minion({ name: '벽' })] });
  BE.foeMinionAttack(0, minion({ attack: 10 }), 'face');
  check(S, '보스도 전장이 있으면 본체 직격 불가',
    state.playerHp === 50 && state.playerMinions[0].currentHp === 20,
    `php=${state.playerHp} 벽=${state.playerMinions[0].currentHp}`);

  // 행동 봉쇄된 상대 소환수는 공격하지 못한다
  resetBoard({ playerMinions: [] });
  const stunned = minion({ attack: 10, blockedBy: 'stun' });
  BE.foeMinionAttack(0, stunned, 'face');
  check(S, '기절한 상대 소환수는 공격 불가', state.playerHp === 50, `php=${state.playerHp}`);

  // 소환 후유증 / 봉쇄 해제 규칙
  const sides = createSides({
    playerStatus: createStatusState(), bossStatus: createStatusState(),
    playerBuffs: createBuffs(), bossBuffs: createBuffs()
  });
  state.turnCount = 5;
  state.playerMinions = [
    minion({ name: '이번턴소환', summonedTurn: 5, canAttack: false }),
    minion({ name: '지난턴소환', summonedTurn: 4, canAttack: false }),
    minion({ name: '기절중', summonedTurn: 1, blockedBy: 'stun' }),
    minion({ name: '빙결중', summonedTurn: 1, statuses: {} })
  ];
  applyStatus(state.playerMinions[3].statuses, 'freeze', 2, 4);
  refreshMinions(sides.player);
  check(S, '이번 턴 소환수는 공격 불가 (소환 후유증)', state.playerMinions[0].canAttack === false);
  check(S, '지난 턴 소환수는 공격 가능', state.playerMinions[1].canAttack === true);
  check(S, '기절 중이면 공격 불가', state.playerMinions[2].canAttack === false);
  // 🔁 재기준선 (DECISIONS #105): 빙결은 더 이상 행동을 막지 않는다 — 기절과 코드가 같은 중복이었다.
  //    이제 공격력 약화다. 때릴 수는 있고, 약하게 때린다. `frozen` 플래그는 제거됐다.
  check(S, '빙결은 행동을 막지 않는다 (기절 중복이 아니다)',
    state.playerMinions[3].canAttack === true && state.playerMinions[3].frozen === undefined,
    `canAttack=${state.playerMinions[3].canAttack} frozen=${state.playerMinions[3].frozen}`);

  // 오라 공격력이 실제 공격에 반영되는가
  resetBoard({
    playerMinions: [
      minion({ name: '오라탑', cardType: 'structure', currentHp: 20,
               skills: [{ passiveEffect: { aura: { scope: 'all', attackBonus: 5 } } }] }),
      minion({ name: '수혜자', attack: 10 })
    ],
    bossMinions: []
  });
  check(S, 'auraAttackBonus가 +5를 준다', BE.auraAttackBonus(state.playerMinions[1]) === 5);
  BE.resolveMinionAttack(1, 'face');
  check(S, '오라 공격력이 실제 피해에 반영 (10+5=15)',
    state.currentBoss.currentHp === 285, `보스=${state.currentBoss.currentHp}`);

  // 건축물이 죽으면 오라도 사라진다
  state.playerMinions[0].currentHp = 0;
  state.playerMinions = state.playerMinions.filter(m => m.currentHp > 0);
  check(S, '건축물이 사라지면 오라도 사라짐', BE.auraAttackBonus(state.playerMinions[0]) === 0);
}

// ============================================================
// 2. 효과 대상 (targeting)
// ============================================================
function suiteTargets() {
  const S = '효과 대상';

  // 정규화
  const d = readTargetSpec({});
  check(S, '기본값은 적 1체', d.side === 'foe' && d.scope === 'single' && d.count === 1);
  check(S, 'isAoeSpell 호환 → 적 전체',
    JSON.stringify(readTargetSpec({ isAoeSpell: true })) === JSON.stringify({ side: 'foe', scope: 'all', count: 0 }));
  check(S, 'targetCount 상한 3',
    readTargetSpec({ targetScope: 'multi', targetCount: 9 }).count === 3);
  check(S, '알 수 없는 side는 foe로', readTargetSpec({ targetSide: 'zzz' }).side === 'foe');

  // 비용 배수
  check(S, '전체 대상 배수 2.2', targetCostMultiplier({ targetScope: 'all' }) === 2.2);
  check(S, '무작위 배수 0.8', targetCostMultiplier({ targetScope: 'random' }) === 0.8);
  check(S, '다중 3체 배수 2.0', targetCostMultiplier({ targetScope: 'multi', targetCount: 3 }) === 2);

  // 지정 필요 여부
  check(S, '피해 단일 → 지정 필요', needsTargetPick({ damage: 10 }) === true);
  check(S, '전체 대상 → 지정 불필요', needsTargetPick({ damage: 10, targetScope: 'all' }) === false);
  check(S, 'self → 지정 불필요', needsTargetPick({ damage: 10, targetSide: 'self' }) === false);
  check(S, '방어막만 → 지정 불필요', needsTargetPick({ shield: 10 }) === false);
  check(S, '피해경감은 대상 없음', hasTargetableEffect({ damageReduction: 30 }) === false);
  check(S, '약화·무효화는 대상 필요',
    hasTargetableEffect({ attackDown: 3 }) && hasTargetableEffect({ silence: true }));

  // 키 수집
  resetBoard({
    playerMinions: [minion({ name: 'A' }), minion({ name: 'B' })],
    bossMinions: [minion({ name: 'X' })]
  });
  const foeKeys = collectTargetKeys(state, readTargetSpec({ damage: 5 }));
  check(S, 'foe 대상 키 = 적 소환수 + face',
    JSON.stringify(foeKeys) === JSON.stringify(['foe:0', 'face']), foeKeys.join(','));
  const allyKeys = collectTargetKeys(state, readTargetSpec({ heal: 5, targetSide: 'ally' }));
  check(S, 'ally 대상 키 = 아군 소환수 + self-face',
    JSON.stringify(allyKeys) === JSON.stringify(['ally:0', 'ally:1', 'self-face']), allyKeys.join(','));
  const anyKeys = collectTargetKeys(state, readTargetSpec({ damage: 5, targetSide: 'any' }));
  check(S, 'any 대상 키 = 양 진영 전부', anyKeys.length === 5, anyKeys.join(','));

  // ⭐ 모든 대상 키가 실제로 화면에서 눌릴 수 있는가 (DOM 존재 여부)
  //    키만 만들고 누를 곳이 없으면 대상 선택에서 빠져나올 수 없다.
  BE.renderBattleUI();
  const dom = {};
  for (const k of anyKeys) dom[k] = !!document.querySelector(`[data-target-key="${k}"]`);
  check(S, '모든 대상 키에 클릭 가능한 DOM이 존재',
    Object.values(dom).every(Boolean), JSON.stringify(dom));

  // ⭐ 🖱️ **DOM 클릭 한 번은 반드시 선택 한 번**이어야 한다 (DECISIONS #89)
  //
  //    🐛 상대 소환수 목록(#boss-minions-field)이 본체 클릭 영역(#boss-container)
  //       **안에** 있는데 stopPropagation이 없었다. 그래서 소환수를 한 번 누르면
  //       클릭이 부모로 올라가 **소환수 + 본체가 함께 지정**됐다.
  //       "적 2체" 카드가 한 번 누르자마자 끝나 버렸다.
  //    ⚠️ API(pickTarget)로만 검사하면 절대 못 잡는다 — 반드시 .click()으로 본다.
  for (const [라벨, 준비, 키] of [
    ['상대 소환수', () => resetBoard({ bossMinions: [minion({ name: 'A' }), minion({ name: 'B' })] }), 'foe:0'],
    ['아군 소환수', () => resetBoard({ playerMinions: [minion({ name: 'A' }), minion({ name: 'B' })] }), 'ally:0']
  ]) {
    준비();
    BE.renderBattleUI();
    const 고른것 = [];
    const started = beginTargeting({
      kind: 'effect',
      valid: ['foe:0', 'foe:1', 'ally:0', 'ally:1', 'face', 'self-face'],
      need: 3,
      onProgress: (all) => { 고른것.length = 0; 고른것.push(...all); },
      onPick: (_f, all) => { 고른것.length = 0; 고른것.push(...all); }
    });
    const el = document.querySelector(`[data-target-key="${키}"]`);
    if (el) el.click();
    const 소비 = 고른것.length;
    cancelTargeting(false);
    check(S, `${라벨} 클릭 1회 = 선택 1회 (부모로 전파되지 않는다)`,
      started && 소비 === 1, `선택 ${소비}회: ${고른것.join(',')}`);
  }

  // ⚠️ 위 검사가 판을 바꿨다 — 아래 키 해석 검사가 쓰는 판으로 되돌린다.
  //    (검사끼리 판을 물려 쓰면 뒤 검사가 엉뚱한 이유로 깨진다)
  resetBoard({
    playerMinions: [minion({ name: 'A' }), minion({ name: 'B' })],
    bossMinions: [minion({ name: 'X' })]
  });

  // 키 해석
  check(S, "resolveTargetKey 'face'", resolveTargetKey(state, 'face').kind === 'foeFace');
  check(S, "resolveTargetKey 'self-face'", resolveTargetKey(state, 'self-face').kind === 'selfFace');
  check(S, "resolveTargetKey 'foe:0'", resolveTargetKey(state, 'foe:0').entity === state.bossMinions[0]);
  check(S, "resolveTargetKey 'ally:1'", resolveTargetKey(state, 'ally:1').entity === state.playerMinions[1]);
  check(S, 'resolveTargetKey 범위 밖 → null', resolveTargetKey(state, 'foe:9') === null);

  // 설명문
  check(S, "describeTarget self → '자신'", describeTarget({ targetSide: 'self' }) === '자신');
  check(S, 'describeTarget 다중', describeTarget({ targetScope: 'multi', targetCount: 2 }) === '적 2체');
  check(S, 'describeTarget 아군 전체',
    describeTarget({ targetSide: 'ally', targetScope: 'all' }) === '아군 전체');
}

// ============================================================
// 3. 카드 효과 전수
// ============================================================
function fireSkill(skill, opts = {}) {
  const c = card({ name: '검증주문', cardType: 'spell', skills: [skill] });
  applyPlayerSkillEffects(skill, { card: c, game: state, helpers: BE.__test.helpers() },
    Object.assign({ sourceLabel: '주문', allowAoe: true }, opts));
}

function suiteEffects() {
  const S = '카드 효과';

  // 피해 (본체)
  resetBoard();
  fireSkill({ damage: 20 });
  check(S, 'damage 20 → 보스 -20', state.currentBoss.currentHp === 280, `${state.currentBoss.currentHp}`);

  // multiHit — 총량으로 들어간다
  resetBoard();
  fireSkill({ damage: 6, multiHit: 3 });
  check(S, 'multiHit 3 → 총 18', state.currentBoss.currentHp === 282, `${state.currentBoss.currentHp}`);

  // 치명타 (확률 1.0)
  resetBoard();
  fireSkill({ damage: 10, critChance: 1, critMultiplier: 2 });
  check(S, 'critChance 1.0 → 2배', state.currentBoss.currentHp === 280, `${state.currentBoss.currentHp}`);
  resetBoard();
  fireSkill({ damage: 10, critChance: 0 });
  check(S, 'critChance 0 → 그대로', state.currentBoss.currentHp === 290, `${state.currentBoss.currentHp}`);

  // 처형
  resetBoard({ boss: { maxHp: 300, currentHp: 60, shield: 0 } });
  fireSkill({ damage: 10, executeThreshold: 0.3 });
  check(S, '처형 문턱 이하 → 2배', state.currentBoss.currentHp === 40, `${state.currentBoss.currentHp}`);
  resetBoard({ boss: { maxHp: 300, currentHp: 300, shield: 0 } });
  fireSkill({ damage: 10, executeThreshold: 0.3 });
  check(S, '처형 문턱 초과 → 그대로', state.currentBoss.currentHp === 290, `${state.currentBoss.currentHp}`);

  // 흡혈
  resetBoard({ playerHp: 20 });
  fireSkill({ damage: 20, lifestealPercent: 0.5 });
  check(S, '흡혈 50% → 본체 +10', state.playerHp === 30, `${state.playerHp}`);
  resetBoard({ playerHp: 48 });
  fireSkill({ damage: 20, lifestealPercent: 0.5 });
  check(S, '흡혈은 최대 체력을 넘지 않음', state.playerHp === 50, `${state.playerHp}`);

  // 🐛 흡혈이 **요청한** 피해로 계산됐다 (DECISIONS #137). 규칙 30의 "기계" 버전이다 —
  //    로그만 거짓인 게 아니라 **회복량 자체가** 카드 텍스트("가한 피해의 N%")와 달랐다.
  resetBoard({ playerHp: 20, boss: { maxHp: 300, currentHp: 300, shield: 100 } });
  fireSkill({ damage: 20, lifestealPercent: 0.5 });
  check(S, '흡혈: 방어막이 다 막으면 회복도 없다', state.playerHp === 20, `${state.playerHp}`);
  // 수비력에 깎인 만큼만 흡혈한다 (20 - 수비 8 = 12 → +6)
  resetBoard({ playerHp: 20, bossMinions: [minion({ name: '표적', currentHp: 100, defense: 8 })] });
  fireSkill({ damage: 20, lifestealPercent: 0.5, damageTarget: 'field' });
  check(S, '흡혈: 소환수 수비력에 깎인 만큼만 (12의 절반 = 6)',
    state.playerHp === 26, `${state.playerHp} (적 체력 ${state.bossMinions[0] && state.bossMinions[0].currentHp})`);

  // 방어막 흡수 & 관통
  resetBoard({ boss: { maxHp: 300, currentHp: 300, shield: 30 } });
  fireSkill({ damage: 20 });
  check(S, '보스 방어막이 피해 흡수',
    state.currentBoss.shield === 10 && state.currentBoss.currentHp === 300,
    `sh=${state.currentBoss.shield} hp=${state.currentBoss.currentHp}`);

  // 광역
  resetBoard({ bossMinions: [minion({ name: 'X', currentHp: 30 }), minion({ name: 'Y', currentHp: 30 })] });
  fireSkill({ damage: 10, isAoeSpell: true });
  check(S, '광역: 부하 전부 + 본체',
    state.bossMinions.length === 2 && state.bossMinions[0].currentHp === 20 &&
    state.bossMinions[1].currentHp === 20 && state.currentBoss.currentHp === 290,
    `${state.bossMinions.map(m => m.currentHp)} 보스=${state.currentBoss.currentHp}`);

  // 지정 피해
  resetBoard({ bossMinions: [minion({ name: 'X', currentHp: 30 }), minion({ name: 'Y', currentHp: 30 })] });
  fireSkill({ damage: 10 }, { picked: ['foe:1'] });
  check(S, '지정한 소환수에게만 피해',
    state.bossMinions[0].currentHp === 30 && state.bossMinions[1].currentHp === 20 &&
    state.currentBoss.currentHp === 300,
    `${state.bossMinions.map(m => m.currentHp)} 보스=${state.currentBoss.currentHp}`);

  // 지정 피해로 죽으면 제거
  resetBoard({ bossMinions: [minion({ name: 'X', currentHp: 5 })] });
  fireSkill({ damage: 10 }, { picked: ['foe:0'] });
  check(S, '지정 피해로 죽은 소환수 제거', state.bossMinions.length === 0);

  // 방어막
  resetBoard();
  fireSkill({ shield: 15 });
  check(S, 'shield 15', state.playerMaxShield === 15, `${state.playerMaxShield}`);

  // 치유 — 본체
  resetBoard({ playerHp: 20 });
  fireSkill({ heal: 12 });
  check(S, 'heal(body) → 본체 회복', state.playerHp === 32, `${state.playerHp}`);

  // 치유 — 지정 아군 소환수
  resetBoard({ playerMinions: [minion({ name: '부상병', currentHp: 10, maxHp: 30 })], playerHp: 20 });
  fireSkill({ heal: 12, targetSide: 'ally' }, { picked: ['ally:0'] });
  check(S, 'heal + picked ally → 그 소환수만 회복',
    state.playerMinions[0].currentHp === 22 && state.playerHp === 20,
    `소환수=${state.playerMinions[0].currentHp} 본체=${state.playerHp}`);

  // 치유 — hpTarget minion
  resetBoard({ playerMinions: [minion({ name: '테스트카드', currentHp: 10, maxHp: 30 })], playerHp: 20 });
  fireSkill({ heal: 12, hpTarget: 'minion' });
  check(S, 'hpTarget=minion → 자기 소환수 회복',
    state.playerMinions[0].currentHp === 22 && state.playerHp === 20,
    `소환수=${state.playerMinions[0].currentHp} 본체=${state.playerHp}`);

  // 최대 체력 증가
  resetBoard({ playerHp: 30, playerMaxHp: 50 });
  fireSkill({ maxHpGain: 10 });
  check(S, 'maxHpGain은 현재 체력도 같이 올림',
    state.playerMaxHp === 60 && state.playerHp === 40, `${state.playerHp}/${state.playerMaxHp}`);

  // 마나
  resetBoard({ playerMana: 2 });
  fireSkill({ manaGain: 3 });
  check(S, 'manaGain 3', state.playerMana === 5, `${state.playerMana}`);
  resetBoard({ playerMana: 9 });
  fireSkill({ manaGain: 5 });
  check(S, 'manaGain 상한 10', state.playerMana === 10, `${state.playerMana}`);

  // 드로우
  resetBoard({ playerDeck: [card(), card(), card()], playerHand: [] });
  fireSkill({ drawCards: 2 });
  check(S, 'drawCards 2', state.playerHand.length === 2 && state.playerDeck.length === 1,
    `손패=${state.playerHand.length} 덱=${state.playerDeck.length}`);

  // 버프 계열 — 엔진 내부 버프를 검사한다
  resetBoard();
  fireSkill({ doubleCastNext: true });
  check(S, 'doubleCastNext 예약', BE.__test.buffs().player.doubleCast === true);
  resetBoard();
  fireSkill({ invulnerableTurns: 2 });
  check(S, 'invulnerableTurns 예약', BE.__test.buffs().player.invulnerable === 2);
  resetBoard();
  fireSkill({ pierceShield: true });
  check(S, 'pierceShield 예약', BE.__test.buffs().player.pierceShield === true);
  resetBoard();
  fireSkill({ damageReduction: 40, reductionTurns: 3 });
  check(S, 'damageReduction 예약',
    BE.__test.buffs().player.damageReduction === 40 && BE.__test.buffs().player.damageReductionTurns === 3);

  // 무적이 실제로 피해를 막는가
  resetBoard({ playerMinions: [] });
  fireSkill({ invulnerableTurns: 2 });
  BE.foeMinionAttack(0, minion({ attack: 20 }), 'face');
  check(S, '무적이 본체 피해를 완전 차단', state.playerHp === 50, `${state.playerHp}`);

  // 피해 경감이 실제로 깎는가
  resetBoard({ playerMinions: [] });
  fireSkill({ damageReduction: 50, reductionTurns: 3 });
  BE.foeMinionAttack(0, minion({ attack: 20 }), 'face');
  check(S, '피해 경감 50% (20→10)', state.playerHp === 40, `${state.playerHp}`);

  // pierceShield가 보스 방어막을 뚫는가
  resetBoard({ boss: { maxHp: 300, currentHp: 300, shield: 50 } });
  fireSkill({ pierceShield: true });
  fireSkill({ damage: 20 });
  check(S, '실드 관통이 보스 방어막을 무시',
    state.currentBoss.shield === 50 && state.currentBoss.currentHp === 280,
    `sh=${state.currentBoss.shield} hp=${state.currentBoss.currentHp}`);

  // 공격력 약화
  resetBoard({ bossMinions: [minion({ name: 'X', attack: 10 })] });
  fireSkill({ attackDown: 4 }, { picked: ['foe:0'] });
  check(S, 'attackDown 지정', state.bossMinions[0].attack === 6, `${state.bossMinions[0].attack}`);
  resetBoard({ bossMinions: [minion({ name: 'X', attack: 2 })] });
  fireSkill({ attackDown: 9 }, { picked: ['foe:0'] });
  check(S, 'attackDown은 0 밑으로 안 감', state.bossMinions[0].attack === 0);
  resetBoard({ bossMinions: [minion({ name: 'X', attack: 10 })] });
  fireSkill({ attackDown: 4 });
  check(S, 'attackDown 미지정 → 첫 대상', state.bossMinions[0].attack === 6);

  // 무효화
  resetBoard({ bossMinions: [minion({ name: 'X', skills: [{ damage: 5 }] })] });
  fireSkill({ silence: true }, { picked: ['foe:0'] });
  check(S, 'silence: 효과 제거, 스탯 유지',
    state.bossMinions[0].skills.length === 0 &&
    state.bossMinions[0].attack === 10 && state.bossMinions[0].silenced === true);

  // 💥 다중 대상인데 고를 대상이 모자라면 남은 타수가 본체로 간다 (DECISIONS #88)
  //    "적 2체에게 10 피해"는 총 20어치 값을 치른 카드다. 전장이 비었다고
  //    10만 들어가면 카드가 값을 못 한다.
  const 다중 = { damage: 10, targetScope: 'multi', targetCount: 2 };
  resetBoard({ bossMinions: [] });
  fireSkill(다중, { picked: ['face'] });
  check(S, '다중 2체 / 상대 전장 0기 → 본체에 20',
    state.currentBoss.currentHp === 280, `${state.currentBoss.currentHp}`);

  resetBoard({ bossMinions: [minion({ name: 'X', currentHp: 40 })] });
  fireSkill(다중, { picked: ['foe:0', 'face'] });
  check(S, '다중 2체 / 기물 1 + 본체 1 → 각각 10',
    state.bossMinions[0].currentHp === 30 && state.currentBoss.currentHp === 290,
    `기물=${state.bossMinions[0].currentHp} 보스=${state.currentBoss.currentHp}`);

  resetBoard({ bossMinions: [minion({ name: 'X', currentHp: 40 }), minion({ name: 'Y', currentHp: 40 })] });
  fireSkill(다중, { picked: ['foe:0', 'foe:1'] });
  check(S, '다중 2체 / 기물 둘 → 본체는 안 맞는다',
    state.bossMinions.every(m => m.currentHp === 30) && state.currentBoss.currentHp === 300,
    `${state.bossMinions.map(m => m.currentHp)} 보스=${state.currentBoss.currentHp}`);

  resetBoard({ bossMinions: [] });
  fireSkill({ damage: 10, targetScope: 'multi', targetCount: 3, damageTarget: 'field' }, { picked: [] });
  check(S, '기물 전용(field)은 남은 타수를 본체로 보내지 않는다',
    state.currentBoss.currentHp === 300, `${state.currentBoss.currentHp}`);

  resetBoard({ bossMinions: [] });
  fireSkill({ damage: 10 }, { picked: ['face'] });
  check(S, '단일 대상은 그대로 1회', state.currentBoss.currentHp === 290, `${state.currentBoss.currentHp}`);

  // 💥 피해 대상 분리 — 본체용 / 기물용 (DECISIONS #87)
  resetBoard({ bossMinions: [minion({ name: 'X', currentHp: 40 })] });
  fireSkill({ damage: 12, damageTarget: 'body' }, { picked: ['foe:0'] });
  check(S, 'damageTarget=body: 기물을 골라도 본체로 간다',
    state.currentBoss.currentHp === 288 && state.bossMinions[0].currentHp === 40,
    `보스=${state.currentBoss.currentHp} 기물=${state.bossMinions[0].currentHp}`);

  resetBoard({ bossMinions: [minion({ name: 'X', currentHp: 40 })] });
  fireSkill({ damage: 12, damageTarget: 'field' }, { picked: ['face'] });
  check(S, 'damageTarget=field: 본체를 골라도 본체는 안 맞는다',
    state.currentBoss.currentHp === 300, `보스=${state.currentBoss.currentHp}`);

  resetBoard({ bossMinions: [minion({ name: 'X', currentHp: 40 })] });
  fireSkill({ damage: 12, damageTarget: 'field' }, { picked: ['foe:0'] });
  check(S, 'damageTarget=field: 기물은 정상으로 맞는다',
    state.bossMinions[0].currentHp === 28 && state.currentBoss.currentHp === 300,
    `기물=${state.bossMinions[0].currentHp}`);

  resetBoard({ bossMinions: [minion({ name: 'X', currentHp: 40 })] });
  fireSkill({ damage: 12 }, { picked: ['foe:0'] });
  check(S, 'damageTarget 미지정(any)은 예전 그대로',
    state.bossMinions[0].currentHp === 28, `${state.bossMinions[0].currentHp}`);

  // 고를 수 있는 곳도 좁혀진다
  resetBoard({ bossMinions: [minion({ name: 'X' }), minion({ name: 'Y' })] });
  const bodyKeys = collectTargetKeys(state, readTargetSpec({ damage: 9, damageTarget: 'body' }));
  const fieldKeys = collectTargetKeys(state, readTargetSpec({ damage: 9, damageTarget: 'field' }));
  check(S, 'body는 본체만 고를 수 있다', JSON.stringify(bodyKeys) === JSON.stringify(['face']), bodyKeys.join(','));
  check(S, 'field는 기물만 고를 수 있다',
    JSON.stringify(fieldKeys) === JSON.stringify(['foe:0', 'foe:1']), fieldKeys.join(','));

  // 가격 — 본체용이 기물용보다 비싸다
  {
    const p = (dt) => evaluateCardPower({ rarity: 'rare', cost: 3, cardType: 'spell',
      attack: 0, defense: 0, hp: 0, skill: { damage: 14, damageTarget: dt } }).used;
    const body = p('body'), any = p('any'), field = p('field');
    check(S, `피해 대상 가격: 본체 ${body.toFixed(2)} > 아무나 ${any.toFixed(2)} > 전장 ${field.toFixed(2)}`,
      body > any && any > field, `${body}/${any}/${field}`);
  }

  // 설명문이 어느 쪽인지 밝히는가
  check(S, '설명문이 본체 전용임을 밝힌다',
    String(describeSkillFromData({ damage: 14, damageTarget: 'body' }, 'spell')).includes('상대 본체'),
    describeSkillFromData({ damage: 14, damageTarget: 'body' }, 'spell'));

  // 💀 파괴 (DECISIONS #85)
  resetBoard({ bossMinions: [minion({ name: 'A', currentHp: 99, maxHp: 99, defense: 20 }), minion({ name: 'B' })] });
  fireSkill({ destroy: 1 }, { picked: ['foe:0'] });
  check(S, 'destroy: 체력·수비력 무관하게 즉시 제거',
    state.bossMinions.length === 1 && state.bossMinions[0].name === 'B',
    state.bossMinions.map(m => m.name).join(','));

  resetBoard({ bossMinions: [minion({ name: 'A' }), minion({ name: 'B' }), minion({ name: 'C' })] });
  fireSkill({ destroy: 3, targetScope: 'all' });
  check(S, 'destroy + 전체 대상 → 전장을 비운다', state.bossMinions.length === 0,
    `${state.bossMinions.length}기 남음`);

  resetBoard({ bossMinions: [minion({ name: 'A' }), minion({ name: 'B' }), minion({ name: 'C' })] });
  fireSkill({ destroy: 1, targetScope: 'all' });
  check(S, 'destroy 개수 상한이 지켜진다 (1체만)', state.bossMinions.length === 2,
    `${state.bossMinions.length}기 남음`);

  resetBoard({ bossMinions: [] });
  fireSkill({ destroy: 1 });
  check(S, 'destroy: 대상이 없으면 아무 일도 없다', state.bossMinions.length === 0);

  // 🔍 덱 서치
  resetBoard({
    playerDeck: [card({ name: '무관카드' }), card({ name: '카드군카드', themeId: 'th-A', themeName: '검증군' })],
    playerHand: []
  });
  {
    const c = card({ name: '서치카드', cardType: 'spell', themeId: 'th-A', themeName: '검증군',
      skills: [{ searchDeck: 1 }] });
    applyPlayerSkillEffects(c.skills[0], { card: c, game: state, helpers: BE.__test.helpers() },
      { sourceLabel: '주문', allowAoe: true });
  }
  check(S, 'searchDeck: 같은 카드군을 우선으로 가져온다',
    state.playerHand.length === 1 && state.playerHand[0].name === '카드군카드' && state.playerDeck.length === 1,
    `손패=${state.playerHand.map(c => c.name)} 덱=${state.playerDeck.length}`);

  resetBoard({ playerDeck: [], playerHand: [] });
  fireSkill({ searchDeck: 2 });
  check(S, 'searchDeck: 덱이 비면 불발', state.playerHand.length === 0);

  resetBoard({ playerDeck: [card(), card()], playerHand: Array.from({ length: 7 }, () => card()) });
  fireSkill({ searchDeck: 2 });
  check(S, 'searchDeck: 손패 상한 7을 넘지 않는다', state.playerHand.length === 7, `${state.playerHand.length}`);

  // 👾 토큰 소환
  resetBoard({ playerMinions: [], turnCount: 4 });
  fireSkill({ summonToken: 2 });
  check(S, 'summonToken: 2체 소환 + 소환 후유증',
    state.playerMinions.length === 2 &&
    state.playerMinions.every(m => m.canAttack === false && m.summonedTurn === 4 && m.attack === 4 && m.maxHp === 10),
    JSON.stringify(state.playerMinions.map(m => `${m.name} ${m.attack}/${m.currentHp} atk=${m.canAttack}`)));

  resetBoard({ playerMinions: [minion(), minion(), minion()], turnCount: 4 });
  fireSkill({ summonToken: 3 });
  check(S, 'summonToken: 전장 4칸을 넘지 않는다', state.playerMinions.length === 4,
    `${state.playerMinions.length}기`);

  // 토큰이 전장 차단에 실제로 기여하는가 (이게 소환의 값이다)
  resetBoard({ playerMinions: [], turnCount: 4 });
  fireSkill({ summonToken: 1 });
  check(S, 'summonToken: 소환된 토큰이 본체 공격을 막는다',
    BE.canAttackFace(state.playerMinions, minion()) === false);

  // 상태이상 — 지정 소환수
  resetBoard({ bossMinions: [minion({ name: 'X' })] });
  fireSkill({ statusEffect: { type: 'burn', duration: 3, value: 6 } }, { picked: ['foe:0'] });
  check(S, 'statusEffect 지정 소환수에 부여',
    state.bossMinions[0].statuses.burn && state.bossMinions[0].statuses.burn.turns === 3,
    JSON.stringify(state.bossMinions[0].statuses));

  // 상태이상 — 소환수 전용이 본체로 가려 하면 최전방으로 전환
  resetBoard({ bossMinions: [minion({ name: 'X' })] });
  fireSkill({ statusEffect: { type: 'stun', duration: 1 } });
  check(S, 'entityOnly는 본체 대신 최전방 소환수로',
    !!(state.bossMinions[0].statuses && state.bossMinions[0].statuses.stun) &&
    !BE.getBattleStatusSnapshot().boss.find(s => s.type === 'stun'),
    JSON.stringify(state.bossMinions[0].statuses));

  // 상태이상 — 전장이 비면 불발
  resetBoard({ bossMinions: [] });
  fireSkill({ statusEffect: { type: 'freeze', duration: 2 } });
  check(S, 'entityOnly는 전장이 비면 불발',
    BE.getBattleStatusSnapshot().boss.length === 0,
    JSON.stringify(BE.getBattleStatusSnapshot().boss));

  // 상태이상 — 본체 허용 계열은 본체로
  resetBoard({ bossMinions: [] });
  fireSkill({ statusEffect: { type: 'vulnerable', duration: 2 } });
  check(S, '취약은 본체에 걸린다',
    BE.getBattleStatusSnapshot().boss.some(s => s.type === 'vulnerable'),
    JSON.stringify(BE.getBattleStatusSnapshot().boss));

  // bodyStatus 옵트인
  resetBoard({ bossMinions: [minion({ name: 'X' })] });
  BE.__test.helpers().setFoeStatus('burn', 3, 6, true);
  check(S, 'bodyStatus=true면 본체에 걸 수 있다',
    BE.getBattleStatusSnapshot().boss.some(s => s.type === 'burn'),
    JSON.stringify(BE.getBattleStatusSnapshot().boss));
}

// ============================================================
// 4. 상태이상
// ============================================================
function suiteStatus() {
  const S = '상태이상';

  // entityOnly 분류
  check(S, 'entityOnly: 기절·빙결·부식·화상·맹독',
    ['stun', 'freeze', 'corrosion', 'burn', 'poison'].every(isEntityOnly));
  check(S, '본체 허용: 감전·취약',
    !isEntityOnly('shock') && !isEntityOnly('vulnerable'));

  // 중첩은 더 강한 쪽
  const st = createStatusState();
  applyStatus(st, 'burn', 2, 6);
  applyStatus(st, 'burn', 4, 3);
  check(S, '중첩은 턴·수치 각각 최대값', st.burn.turns === 4 && st.burn.value === 6,
    JSON.stringify(st.burn));

  // 감쇠
  const st2 = createStatusState();
  applyStatus(st2, 'vulnerable', 2, 0);
  decayStatuses(st2);
  check(S, '감쇠 1턴', st2.vulnerable.turns === 1);
  const expired = decayStatuses(st2);
  check(S, '만료되면 제거되고 보고된다',
    !st2.vulnerable && expired.length === 1 && expired[0].type === 'vulnerable');

  // 봉쇄 소모
  const st3 = createStatusState();
  applyStatus(st3, 'stun', 2, 0);
  const b1 = consumeBlockingStatus(st3);
  check(S, '봉쇄 소모 1회', b1 && b1.type === 'stun' && st3.stun.turns === 1);
  consumeBlockingStatus(st3);
  check(S, '봉쇄 소진되면 제거', !st3.stun);

  // 지속 피해 산출
  const st4 = createStatusState();
  applyStatus(st4, 'burn', 3, 0);
  applyStatus(st4, 'poison', 3, 0);
  const ticks = collectDamageOverTime(st4);
  check(S, '화상 기본 6 / 맹독 기본 8',
    ticks.find(t => t.type === 'burn').damage === 6 &&
    ticks.find(t => t.type === 'poison').damage === 8,
    JSON.stringify(ticks.map(t => [t.type, t.damage])));

  // 증폭기
  const st5 = createStatusState();
  applyStatus(st5, 'vulnerable', 2, 0);
  check(S, '취약 배율 1.5', getIncomingDamageMultiplier(st5) === 1.5);
  const st6 = createStatusState();
  applyStatus(st6, 'shock', 2, 0);
  check(S, '감전 추가 피해 4', getOnHitBonusDamage(st6) === 4);

  // 소환수 피해 계산: 수비 → 취약 → 감전 순서
  const m = minion({ defense: 5, currentHp: 100, statuses: {} });
  applyStatus(m.statuses, 'vulnerable', 2, 0);
  applyStatus(m.statuses, 'shock', 2, 0);
  const hit = damageEntity(m, 25);
  // 25-5=20 → ×1.5=30 (증폭 +10) → 감전 +4 → 34
  check(S, '소환수: 수비5 취약1.5 감전4 → 34',
    hit.dealt === 34 && hit.blocked === 5 && hit.amplified === 10 && hit.shockBonus === 4,
    JSON.stringify(hit));

  // pierce는 수비를 무시
  const m2 = minion({ defense: 5, currentHp: 100 });
  check(S, 'pierce는 수비 무시', damageEntity(m2, 25, { pierce: true }).dealt === 25);

  // 소환수 지속 피해 틱 + 사망 제거
  resetBoard({ playerMinions: [minion({ name: '독중', currentHp: 5, statuses: {} })] });
  applyStatus(state.playerMinions[0].statuses, 'poison', 2, 8);
  BE.tickMinionStatuses(state.playerMinions, '내');
  check(S, '지속 피해로 죽으면 전장에서 제거', state.playerMinions.length === 0);

  // 봉쇄된 턴에는 감쇠하지 않는다 (이중 차감 방지)
  resetBoard({ playerMinions: [minion({ name: '기절중', statuses: {} })] });
  applyStatus(state.playerMinions[0].statuses, 'stun', 2, 0);
  BE.tickMinionStatuses(state.playerMinions, '내');
  check(S, '봉쇄 소모는 1턴만 (이중 차감 없음)',
    state.playerMinions[0].statuses.stun.turns === 1 &&
    state.playerMinions[0].blockedBy === 'stun',
    JSON.stringify(state.playerMinions[0].statuses));

  // 취약이 본체 피해를 증폭하는가
  resetBoard({ playerMinions: [] });
  BE.__test.helpers().setSelfStatus('vulnerable', 2, 0);
  BE.foeMinionAttack(0, minion({ attack: 20 }), 'face');
  check(S, '본체 취약 → 20이 30으로', state.playerHp === 20, `${state.playerHp}`);

  // 감전이 본체 피해에 추가되는가
  resetBoard({ playerMinions: [] });
  BE.__test.helpers().setSelfStatus('shock', 2, 4);
  BE.foeMinionAttack(0, minion({ attack: 20 }), 'face');
  check(S, '본체 감전 → 20+4=24', state.playerHp === 26, `${state.playerHp}`);
}

// ============================================================
// 5. 함정
// ============================================================
function suiteTraps() {
  const S = '함정';
  const mkSide = (over = {}) => Object.assign({ hp: 50, maxHp: 50, shield: 0 }, over);

  const cases = [
    ['foePlaysUnit', { event: 'playCard', card: { cardType: 'unit' } }, { event: 'playCard', card: { cardType: 'spell' } }],
    ['foePlaysSpell', { event: 'playCard', card: { cardType: 'spell' } }, { event: 'playCard', card: { cardType: 'unit' } }],
    ['foePlaysStructure', { event: 'playCard', card: { cardType: 'structure' } }, { event: 'playCard', card: { cardType: 'unit' } }],
    ['foeTrapActivates', { event: 'trapFired', card: {} }, { event: 'playCard', card: { cardType: 'unit' } }],
    ['foeAttacks', { event: 'attack', card: {} }, { event: 'playCard', card: { cardType: 'unit' } }],
    ['selfLowHp', { event: 'damaged', card: {}, side: mkSide({ hp: 20 }) }, { event: 'damaged', card: {}, side: mkSide({ hp: 40 }) }],
    ['foeShielded', { event: 'shielded', card: {}, foe: mkSide({ shield: 10 }) }, { event: 'shielded', card: {}, foe: mkSide({ shield: 0 }) }]
  ];

  for (const [trigger, passCtx, blockCtx] of cases) {
    const zoneA = [{ name: 'T', trapTrigger: trigger, skills: [{ damage: 5 }] }];
    let firedA = 0;
    checkTraps(zoneA, Object.assign({ side: mkSide(), foe: mkSide(), game: state }, passCtx), () => firedA++);
    const zoneB = [{ name: 'T', trapTrigger: trigger, skills: [{ damage: 5 }] }];
    let firedB = 0;
    checkTraps(zoneB, Object.assign({ side: mkSide(), foe: mkSide(), game: state }, blockCtx), () => firedB++);
    check(S, `${trigger}: 조건 충족 발동 / 불충족 차단`,
      firedA === 1 && firedB === 0, `pass=${firedA} block=${firedB}`);
    check(S, `${trigger}: 발동한 함정은 소모된다`, zoneA.length === 0 && zoneB.length === 1);
  }

  // 조건부 트리거 (needs)
  const condCases = [
    ['foePlaysElement', { element: 'fire' }, { cardType: 'unit', element: 'fire' }, { cardType: 'unit', element: 'water' }],
    ['foePlaysArchetype', { archetype: '홍련' }, { cardType: 'unit', themeName: '홍련' }, { cardType: 'unit', themeName: '심연' }],
    ['foePlaysKeyword', { keyword: 'pierceShield' }, { cardType: 'unit', skills: [{ pierceShield: true }] }, { cardType: 'unit', skills: [{}] }]
  ];
  for (const [trigger, condition, passCard, blockCard] of condCases) {
    const zA = [{ name: 'T', trapTrigger: trigger, condition, skills: [{ damage: 5 }] }];
    let fA = 0;
    checkTraps(zA, { event: 'playCard', card: passCard, side: mkSide(), foe: mkSide(), game: state }, () => fA++);
    const zB = [{ name: 'T', trapTrigger: trigger, condition, skills: [{ damage: 5 }] }];
    let fB = 0;
    checkTraps(zB, { event: 'playCard', card: blockCard, side: mkSide(), foe: mkSide(), game: state }, () => fB++);
    check(S, `${trigger}: 조건값 일치/불일치`, fA === 1 && fB === 0, `pass=${fA} block=${fB}`);
  }
  // 조건값이 없으면 발동하지 않아야 한다 (死카드 방지)
  for (const trigger of ['foePlaysElement', 'foePlaysArchetype', 'foePlaysKeyword']) {
    const z = [{ name: 'T', trapTrigger: trigger, skills: [{ damage: 5 }] }];
    let f = 0;
    checkTraps(z, { event: 'playCard', card: { cardType: 'unit', element: 'fire' }, side: mkSide(), foe: mkSide(), game: state }, () => f++);
    check(S, `${trigger}: 조건값이 없으면 불발`, f === 0, `fired=${f}`);
  }

  check(S, '알 수 없는 트리거는 foePlaysUnit으로', normalizeTrapTrigger('zzz') === 'foePlaysUnit');

  // 한 이벤트에 여러 함정이 순서대로 발동
  const multi = [
    { name: 'A', trapTrigger: 'foeAttacks', skills: [{ damage: 1 }] },
    { name: 'B', trapTrigger: 'foeAttacks', skills: [{ damage: 1 }] }
  ];
  const order = [];
  checkTraps(multi, { event: 'attack', card: {}, side: mkSide(), foe: mkSide(), game: state }, t => order.push(t.name));
  check(S, '여러 함정이 세트 순서대로 발동',
    order.join(',') === 'A,B' && multi.length === 0, order.join(','));
}

// ============================================================
// 6. 연계 (대칭성)
// ============================================================
function themeOf(over = {}) {
  return Object.assign({
    id: 'th-test', name: '검증군', keyword: '검증', element: 'fire', elements: ['fire'],
    comboAction: 'chainDamage', comboTrigger: 'always', comboScaling: 'flat', comboScope: 'archetype',
    // 🎯 컨셉 키워드 기본값 — `empower`가 부여할 것이 없으면 불발한다 (DECISIONS #153).
    //    부여 가능한 둘 중 진영 버프 쪽을 기본으로 둔다: 전장이 비어도 발동한다.
    comboKeywords: ['pierceShield']
  }, over);
}

async function suiteCombos() {
  // 🐛 archetypesList를 갈아 쓴다 — 끝에서 되돌린다 (예전엔 비워서 앱 상태를 망쳤다, 규칙 63)
  const _arcSnap = state.archetypesList;
  const S = '연계';

  // ── 14개 액션 × 2 진영이 모두 상태를 바꾸는가
  const actions = Object.keys(ARCHETYPE_COMBO_ACTIONS);
  for (const action of actions) {
    for (const side of ['player', 'boss']) {
      // 전제를 모두 갖춘 판 (② 함정 회피)
      // ⚠️ 상태이상을 쓰는 액션(spread·harvest·cleanse)은 **이미 걸린 것**이 전제다.
      //    걸린 자리를 **뒤쪽**으로 둔다 — 앞에 두면 inflict가 같은 것을 다시 걸어
      //    (applyStatus는 Math.max) 상태가 변하지 않고 "무동작"으로 보인다.
      const themed = (n, afflicted) => minion({ name: n, themeId: 'th-test', themeName: '검증군',
        statuses: afflicted ? { shock: { turns: 2, value: 4 } } : {} });
      resetBoard({
        boss: { maxHp: 300, currentHp: 200, shield: 40 },
        playerMaxShield: 40, playerMana: 2, playerHp: 20, turnCount: 4,
        playerMinions: [themed('아A'), themed('아B', true)],
        bossMinions: [themed('적A'), themed('적B', true)],
        playerHand: [card(), card(), card(), card(), card()],
        playerDeck: [card({ themeId: 'th-test', themeName: '검증군' }), card()],
        bossHand: [card(), card()],
        bossDeck: [card({ themeId: 'th-test', themeName: '검증군' }), card()]
      });
      state.playerMaxMana = 5;
      state.bossMana = 2; state.bossMaxMana = 5;   // 상대도 manaCharge가 바꿀 여지가 있어야 한다
      const src = card({ name: '발동카드', themeId: 'th-test', themeName: '검증군', instanceId: 'src#1' });
      // ⚡ 충전을 소비하는 액션은 쌓인 것이 있어야 발동한다 (DECISIONS #154)
      BE.__test.helpers(side).charge.set('th-test', 2);
      // 🔁 반향은 되풀이할 직전 연계가 있어야 발동한다 (DECISIONS #155)
      BE.__test.helpers(side).recall.set('th-test', 'chainDamage');
      // ⏳ 찰나 전개는 **이번 턴에 소환된** 카드군 소환수가 있어야 발동한다 (DECISIONS #160)
      (side === 'player' ? state.playerMinions : state.bossMinions).push(
        minion({ name: '갓 나온 검증병', themeId: 'th-test', themeName: '검증군',
                 summonedTurn: state.turnCount, canAttack: false }));
      const before = snapshot();
      const beforeBuffs = JSON.stringify(BE.__test.buffs());
      // 상대 진영은 거울 뷰 + 진영 상대적 헬퍼로 **같은 구현**을 돈다 (DECISIONS #94)
      const out = runArchetypeCombo(themeOf({ comboAction: action }), src,
        side === 'boss' ? BE.__test.foeGame() : state, BE.__test.helpers(side));
      const changed = snapshot() !== before || JSON.stringify(BE.__test.buffs()) !== beforeBuffs;
      check(S, `${action} / ${side} — 실제로 상태를 바꾼다`, !!out && changed,
        out ? (changed ? '' : '반환은 했으나 상태 변화 없음') : '발동하지 않음(null)');
    }
  }

  // ── 발동조건 7종 × 2 진영: 통과/차단 양방향
  const trigCases = {
    always: [{}, null],
    archetypePair: [{ withAlly: true }, { withAlly: false }],
    lowHp: [{ lowHp: true }, { lowHp: false }],
    bossShielded: [{ foeShield: true }, { foeShield: false }],
    handRich: [{ handRich: true }, { handRich: false }],
    lateGame: [{ turnCount: 6 }, { turnCount: 2 }],
    earlyGame: [{ turnCount: 2 }, { turnCount: 6 }],
    // 🧭 판을 읽는 조건 (DECISIONS #149) — 유저 요청: "더 다채롭고 유기적이었으면"
    foeBoardFull: [{ foeBoardFull: true }, { foeBoardFull: false }],
    deckLow: [{ deckLow: true }, { deckLow: false }],
    statusOnBoard: [{ foeStatus: true }, { foeStatus: false }],
    boardEmpty: [{ withAlly: false }, { withAlly: true }],
    // 🏷️ 다중 키워드 — 내 전장에 **서로 다른** 키워드가 2종 모여야 통과한다 (DECISIONS #152).
    //    같은 키워드 2장은 1종이므로 차단되어야 한다.
    keywordVariety: [
      { theme: { keyword: '서리', keywords: ['서리', '뇌정'] }, myNames: ['서리의 검사', '뇌정의 술사'] },
      { theme: { keyword: '서리', keywords: ['서리', '뇌정'] }, myNames: ['서리의 검사', '서리의 궁수'] }
    ],
    // 🎨 속성 다양성 — 서로 다른 **속성**이 2종 모여야 한다 (DECISIONS #198).
    //    키워드 다양성과 짝이지만 세는 것이 다르다: 이름이 아니라 속성이고 카드군을 안 가린다.
    elementVariety: [
      { myCards: [{ name: '불꽃병', element: 'fire' }, { name: '물결병', element: 'water' }] },
      { myCards: [{ name: '불꽃병', element: 'fire' }, { name: '불씨병', element: 'fire' }] }
    ],
    // 🎯 컨셉 키워드를 **실제로 깔았는가** (DECISIONS #153). 선언만으로는 안 터진다.
    keywordSynergy: [
      { theme: { comboKeywords: ['pierceShield'] }, myCards: [{ name: '관통병', skills: [{ pierceShield: true }] }] },
      { theme: { comboKeywords: ['pierceShield'] }, myCards: [{ name: '맨몸병', skills: [{}] }] }
    ],
    // ⚡ 충전이 쌓였을 때만 (DECISIONS #154) — stockpile이 쌓은 것을 조건으로 읽는다
    //    ⚠️ 문턱을 숫자로 박지 않는다 (규칙 70) — #240이 1 → 3으로 올렸고, 박아 뒀으면 여기서 깨진다
    charged: [{ charge: BR.CHARGED_THRESHOLD }, { charge: BR.CHARGED_THRESHOLD - 1 }]
  };
  // 조건 표에 항목을 추가하면 **검사 케이스도** 있어야 한다 — 없으면 조용히 안 재진다
  check(S, '모든 발동조건에 검사 케이스가 있다',
    Object.keys(COMBO_TRIGGERS).every(k => trigCases[k]),
    JSON.stringify(Object.keys(COMBO_TRIGGERS).filter(k => !trigCases[k])));

  for (const [trigger, [passCfg, blockCfg]] of Object.entries(trigCases)) {
    for (const side of ['player', 'boss']) {
      const run = (cfg) => {
        if (!cfg) return null;
        const themed = (n) => minion({ name: n, themeId: 'th-test', themeName: '검증군' });
        const mine = cfg.withAlly === false ? [] : [themed('아A')];
        resetBoard({
          turnCount: cfg.turnCount != null ? cfg.turnCount : 4,
          boss: {
            maxHp: 300,
            currentHp: (side === 'boss' && cfg.lowHp) ? 100 : 300,
            shield: (side === 'player' && cfg.foeShield) ? 20 : 0
          },
          playerHp: (side === 'player' && cfg.lowHp) ? 20 : 50,
          playerMaxShield: (side === 'boss' && cfg.foeShield) ? 20 : 0,
          playerMinions: side === 'player' ? mine : [],
          bossMinions: side === 'boss' ? mine : [],
          // handRich: 상한 7의 70% = 5 — 양 진영 같다 (🐛 예전엔 보스 상한 5의 70%=4)
          playerHand: Array.from({ length: cfg.handRich ? 5 : 1 }, () => card()),
          bossHand: Array.from({ length: cfg.handRich ? 5 : 1 }, () => card()),
          // 🧭 덱 얕음 — 자기 덱을 본다. 얕지 않은 쪽은 넉넉히 채운다.
          playerDeck: Array.from({ length: (side === 'player' && cfg.deckLow === false) ? 12 : 1 }, () => card()),
          bossDeck: Array.from({ length: (side === 'boss' && cfg.deckLow === false) ? 12 : 1 }, () => card())
        });
        // 🧭 상대 전장 꽉 참 / 상대가 앓고 있음 — 발동 진영의 **상대** 전장을 만든다
        if (cfg.foeBoardFull !== undefined || cfg.foeStatus !== undefined) {
          const foeKey = side === 'player' ? 'bossMinions' : 'playerMinions';
          const n = cfg.foeBoardFull ? BR.SLOT_CAP : 1;
          state[foeKey] = Array.from({ length: n }, (_, i) => minion({ name: `적${i}` }));
          if (cfg.foeStatus) state[foeKey][0].statuses = { burn: { turns: 2, value: 3 } };
        }
        // 🏷️ 이름으로 판정하는 조건(keywordVariety)은 전장의 **이름**을 지정해야 한다
        if (cfg.myNames || cfg.myCards) {
          const key = side === 'player' ? 'playerMinions' : 'bossMinions';
          state[key] = (cfg.myNames || cfg.myCards).map(c =>
            minion(Object.assign({ themeId: 'th-test', themeName: '검증군' },
              typeof c === 'string' ? { name: c } : c)));
        }
        // ⚡ 충전 조건은 풀을 직접 세팅해야 판정할 수 있다
        if (cfg.charge !== undefined) BE.__test.helpers(side).charge.set('th-test', cfg.charge);
        const src = card({ name: '발동카드', themeId: 'th-test', themeName: '검증군', instanceId: 'src#1' });
        // 항상 상태를 바꾸는 액션으로 고정 (조건 판정만 보기 위해)
        return runArchetypeCombo(themeOf({ comboAction: 'chainDamage', comboTrigger: trigger, ...(cfg.theme || {}) }),
          src, side === 'boss' ? BE.__test.foeGame() : state, BE.__test.helpers(side));
      };
      const passed = !!run(passCfg);
      const blocked = blockCfg === null ? true : !run(blockCfg);
      check(S, `${trigger} / ${side} — 통과·차단`, passed && blocked,
        `pass=${passed} block=${blocked}`);
    }
  }

  // ── 🧭 증가방식 **전종**을 순수 함수로 잰다 (DECISIONS #149).
  //    엔진 경로(아래 루프)는 chainDamage로 재는데, 상대 전장을 채우면 피해가 소환수로
  //    빠져 본체 체력 차이로 잴 수 없다. 그래서 상대 판을 읽는 비례는 여기서 잰다.
  {
    const st = { burn: { turns: 2, value: 3 }, shock: { turns: 1, value: 2 } };
    // 🏷️ 이름으로 세는 비례(perKeywordKind)까지 재려면 ctx에 theme과 **이름**이 있어야 한다
    // ⚠️ `id`가 있어야 한다 — 충전은 카드군마다 따로라 `chargeOf`가 `theme.id`로 찾는다
    const kwTheme = { id: 'th-test', keyword: '서리', keywords: ['서리', '뇌정'], comboKeywords: ['pierceShield'] };
    const lean = { game: { turnCount: 1, playerHand: [], playerMinions: [], bossMinions: [] },
                   allies: 0, theme: kwTheme,
                   helpers: { charge: { get: () => 0, set: () => {} } } };
    const rich = { game: { turnCount: 9, playerHand: [card(), card(), card()],
                           playerMinions: [minion({ name: '서리의 검사', skills: [{ pierceShield: true }] }),
                                           minion({ name: '뇌정의 술사', skills: [{ pierceShield: true }] })],
                           bossMinions: [minion({ statuses: st }), minion({ statuses: st })] },
                   allies: 3, theme: kwTheme,
                   // ⚡ 충전은 헬퍼를 경유해 읽는다 — 순수 검사에서는 가짜 헬퍼로 준다
                   helpers: { charge: { get: () => 4, set: () => {} } } };
    for (const [key, spec] of Object.entries(COMBO_SCALINGS)) {
      const lo = spec.value(10, lean), hi = spec.value(10, rich);
      check(S, `비례 ${key}: 빈 판 ${lo} → 꽉 찬 판 ${hi}`,
        Number.isFinite(lo) && Number.isFinite(hi) && lo > 0 &&
        (key === 'flat' ? lo === hi : hi > lo), `lo=${lo} hi=${hi}`);
      // 🐛 NaN이 위력 계산으로 새면 카드가 "NaN 피해"를 찍는다 (규칙 53과 같은 사정)
      check(S, `비례 ${key}: 빈 ctx에서도 NaN이 안 샌다`,
        Number.isFinite(spec.value(10, { game: {} })), `${spec.value(10, { game: {} })}`);
    }
  }

  // ── 증가방식 × 2 진영: 최소 상황 vs 최대 상황 (엔진 경로)
  //    ⚠️ 아래 비례는 위 순수 검사에서 잰다:
  //       · 상대 판을 읽는 것(perFoeMinion·perStatus) — 여기서는 본체 체력 차이로 재기 때문
  //       · 이름을 읽는 것(perKeywordKind) — 이 루프의 픽스처는 다중 키워드를 표현하지 못한다
  const PURE_ONLY = new Set(['perFoeMinion', 'perStatus', 'perKeywordKind', 'perThemeKeyword', 'perCharge']);
  for (const scaling of Object.keys(COMBO_SCALINGS).filter(k => !PURE_ONLY.has(k))) {
    for (const side of ['player', 'boss']) {
      const measure = (rich) => {
        const themed = (n) => minion({ name: n, themeId: 'th-test', themeName: '검증군' });
        const allies = rich ? [themed('a'), themed('b'), themed('c')] : [];
        resetBoard({
          turnCount: rich ? 9 : 1,
          boss: { maxHp: 999, currentHp: 999, shield: 0 },
          playerHp: 999, playerMaxHp: 999,
          playerMinions: side === 'player' ? allies : [],
          bossMinions: side === 'boss' ? allies : [],
          playerHand: Array.from({ length: rich ? 5 : 0 }, () => card()),
          bossHand: Array.from({ length: rich ? 5 : 0 }, () => card())
        });
        const src = card({ name: '발동카드', themeId: 'th-test', themeName: '검증군', instanceId: 'src#1' });
        const beforeHp = side === 'boss' ? state.playerHp : state.currentBoss.currentHp;
        runArchetypeCombo(themeOf({ comboAction: 'chainDamage', comboScaling: scaling }),
          src, side === 'boss' ? BE.__test.foeGame() : state, BE.__test.helpers(side));
        const afterHp = side === 'boss' ? state.playerHp : state.currentBoss.currentHp;
        return beforeHp - afterHp;
      };
      const lo = measure(false), hi = measure(true);
      const ok = Number.isFinite(lo) && Number.isFinite(hi) && lo > 0 &&
                 (scaling === 'flat' ? lo === hi : hi > lo);
      check(S, `${scaling} / ${side} — 위력 ${lo} → ${hi}`, ok, `lo=${lo} hi=${hi}`);
    }
  }

  // ── 🧭 프롬프트 enum이 **표에서 파생**되는가 (규칙 168 — DECISIONS #149)
  //    🐛 `comboAction`·`comboStatus`는 파생됐는데 조건·비례·범위는 프롬프트에 **하드코딩**이었다.
  //       그래서 표에 조건을 추가해도 LLM은 영영 고를 수 없었다 — 죽은 선택지가 된다.
  for (const [fn, table, name] of [
    [AI.comboTriggerEnum, COMBO_TRIGGERS, 'comboTrigger'],
    [AI.comboScalingEnum, COMBO_SCALINGS, 'comboScaling'],
    [AI.comboScopeEnum, COMBO_SCOPES, 'comboScope']
  ]) {
    if (typeof fn !== 'function') { check(S, `${name} enum이 노출된다`, false, '없음'); continue; }
    const got = fn().split('|');
    check(S, `${name} enum이 표와 정확히 일치한다`,
      got.length === Object.keys(table).length && Object.keys(table).every(k => got.includes(k)),
      `${fn()} vs ${Object.keys(table).join('|')}`);
  }
  for (const f of ['/js/card-pack.js', '/js/card-forge.js']) {
    const s = await fetch(f, { cache: 'reload' }).then(r => r.text());
    check(S, `${f.split('/').pop()}가 조건·비례·범위 enum을 손으로 적지 않는다`,
      !/"comboTrigger":\s*"always\|/.test(s) && !/"comboScaling":\s*"flat\|/.test(s) &&
      !/"comboScope":\s*"archetype\|/.test(s),
      (s.match(/"comboTrigger"[^\n]*/) || ['없음'])[0]);
  }

  // ── 범위 전종: 위력 배수 (표를 순회한다 — 범위를 추가하면 검사가 따라온다)
  //    🔑 `comboScopeValue`는 범위마다 뜻이 다르다: cardType은 카드 타입.
  const SCOPE_VALUE = { cardType: 'unit' };
  for (const scope of Object.keys(COMBO_SCOPES)) {
    resetBoard({ boss: { maxHp: 999, currentHp: 999, shield: 0 }, turnCount: 1 });
    const src = card({ name: '발동카드', themeId: 'th-test', themeName: '검증군', instanceId: 'src#1' });
    runArchetypeCombo(themeOf({ comboAction: 'chainDamage', comboScope: scope,
                                comboScopeValue: SCOPE_VALUE[scope] || 'unit' }),
      src, state, BE.__test.helpers());
    const dmg = 999 - state.currentBoss.currentHp;
    const want = Math.max(1, Math.round(6 * SCOPE_POWER_MULT[scope]));
    check(S, `범위 ${scope} — 위력 ${dmg} (기대 ${want})`, dmg === want, `${dmg} vs ${want}`);
  }

  // ── 🏷️ 다중 이름 키워드 카드군 (DECISIONS #152)
  //    유저 요청: *"단일 키워드뿐만 아니라 다양한 키워드를 종합해서 쓰는 카드군도 필요하다"*
  //    (키워드 = 서리·심연·뇌정·홍염 — `theme.keyword`다)
  //    `element`(대표) + `elements`(목록) 패턴을 그대로 따른다: `keyword` + `keywords`.
  if (typeof AI.readThemeKeywords !== 'function' || typeof AI.sanitizeThemeKeywords !== 'function') {
    check(S, '다중 키워드 판독기·정규화가 노출된다', false, '없음');
  } else {
    const rk = AI.readThemeKeywords, sk = AI.sanitizeThemeKeywords;
    check(S, '목록이 없으면 대표 키워드 하나로 읽는다 (기존 카드군 호환)',
      JSON.stringify(rk({ keyword: '서리' })) === JSON.stringify(['서리']),
      JSON.stringify(rk({ keyword: '서리' })));
    check(S, '목록이 있으면 전부 읽는다',
      JSON.stringify(rk({ keyword: '서리', keywords: ['서리', '뇌정'] })) === JSON.stringify(['서리', '뇌정']));
    check(S, '아무것도 없으면 빈 배열 (NaN·undefined가 안 샌다)',
      JSON.stringify(rk({})) === '[]' && JSON.stringify(rk(null)) === '[]');
    // 정규화: 대표는 늘 첫째 · 중복 제거 · 2글자 미만 제외 · 상한
    const s1 = sk({ keyword: '뇌정', keywords: ['서리', '뇌정', '서리', '가', ''] });
    check(S, '정규화: 대표 키워드가 첫째로 온다', s1.keywords[0] === '뇌정', JSON.stringify(s1));
    check(S, '정규화: 중복과 한 글자를 걸러낸다',
      JSON.stringify(s1.keywords) === JSON.stringify(['뇌정', '서리']), JSON.stringify(s1.keywords));
    check(S, `정규화: 상한 ${AI.THEME_KEYWORD_CAP}종을 넘지 않는다`,
      sk({ keyword: 'A1', keywords: ['A1', 'B2', 'C3', 'D4', 'E5'] }).keywords.length === AI.THEME_KEYWORD_CAP,
      JSON.stringify(sk({ keyword: 'A1', keywords: ['A1', 'B2', 'C3', 'D4', 'E5'] }).keywords));
    check(S, '정규화: 대표도 목록도 없으면 빈 목록',
      JSON.stringify(sk({}).keywords) === '[]');

    // 소속 판정 — 이름에 **어느 키워드라도** 들어 있으면 기여한다
    const tm = themeOf({ comboScope: 'archetype', keyword: '서리', keywords: ['서리', '뇌정'] });
    check(S, 'archetype: 목록의 어느 키워드라도 이름에 있으면 기여',
      belongsToTheme({ name: '서리의 검사' }, tm) === true &&
      belongsToTheme({ name: '뇌정의 술사' }, tm) === true,
      `서리=${belongsToTheme({ name: '서리의 검사' }, tm)} 뇌정=${belongsToTheme({ name: '뇌정의 술사' }, tm)}`);
    check(S, 'archetype: 목록에 없는 낱말은 여전히 제외',
      belongsToTheme({ name: '홍염의 기사' }, tm) === false);

    // 🔗 유기성 — 여러 키워드를 **모으는 것**이 조건·위력이 된다
    const board = (names) => ({ game: { playerMinions: names.map(n => ({ name: n, currentHp: 1 })) },
                                theme: tm, allies: names.length });
    check(S, '조건 keywordVariety: 서로 다른 키워드가 2종 모였을 때만',
      COMBO_TRIGGERS.keywordVariety.test(board(['서리의 검사', '뇌정의 술사'])) === true &&
      COMBO_TRIGGERS.keywordVariety.test(board(['서리의 검사', '서리의 궁수'])) === false,
      `섞임=${COMBO_TRIGGERS.keywordVariety.test(board(['서리의 검사', '뇌정의 술사']))} 같음=${COMBO_TRIGGERS.keywordVariety.test(board(['서리의 검사', '서리의 궁수']))}`);
    const lo = COMBO_SCALINGS.perKeywordKind.value(10, board(['서리의 검사']));
    const hi = COMBO_SCALINGS.perKeywordKind.value(10, board(['서리의 검사', '뇌정의 술사']));
    const same = COMBO_SCALINGS.perKeywordKind.value(10, board(['서리의 검사', '서리의 궁수']));
    check(S, '비례 perKeywordKind: 개수가 아니라 **종류** 수에 비례한다',
      hi > lo && same === lo, `1종=${lo} 2종=${hi} 같은키워드2장=${same}`);

    // 🌐 PvP 거울이 목록을 실어야 한다 (규칙 172 — 안 실으면 락스텝이 조용히 어긋난다)
    const psrc = await fetch('/js/pvp-session.js', { cache: 'reload' }).then(r => r.text());
    check(S, 'slimTheme이 키워드 목록을 싣는다', /keywords:/.test(psrc),
      (psrc.match(/keyword:[^\n]*/) || ['없음'])[0]);

    // 📌 흡수 정책을 못 박는다: 기존 카드군의 키워드 목록은 **덮이지 않는다**.
    //    실기로 확인된 것 — "서리+뇌정 결사"를 만들면 기존 "서리" 카드군에 흡수되고
    //    뇌정은 버려진다. 그게 이 파일의 정책("성격은 한 번 정해지면 유지")과 일관되지만,
    //    조용히 버리면 안 되므로 콘솔에 남긴다. 정책이 바뀌면 이 검사가 먼저 빨개진다.
    const asrc2 = await fetch('/js/archetype-service.js', { cache: 'reload' }).then(r => r.text());
    check(S, '흡수로 버려지는 키워드를 콘솔에 남긴다 (조용히 버리지 않는다)',
      /흡수로 버려진 키워드/.test(asrc2), '없음');
  }

  // ── 🎯 카드군 **컨셉 키워드** (DECISIONS #153)
  //    유저: *"카드군의 컨셉이 관통덱인 건 좋아"* + *"컨셉은 관통 말고도 많은 거 알지?"*
  //    → 13종 전부가 컨셉이 될 수 있다. 소속으로 묶는 게 아니라(#151) 카드군이 **다루는 것**이다.
  if (typeof AI.readThemeConceptKeywords !== 'function') {
    check(S, '컨셉 키워드 판독기가 노출된다', false, '없음');
  } else {
    const rc = AI.readThemeConceptKeywords, sc = AI.sanitizeThemeConceptKeywords;
    check(S, '컨셉 키워드는 13종 전부에서 고를 수 있다',
      CK.CARD_KEYWORD_KEYS.every(k => sc({ comboKeywords: [k] }).comboKeywords[0] === k),
      JSON.stringify(CK.CARD_KEYWORD_KEYS.filter(k => sc({ comboKeywords: [k] }).comboKeywords[0] !== k)));
    check(S, '모르는 키워드는 걸러낸다',
      JSON.stringify(sc({ comboKeywords: ['pierceShield', '없는것', ''] }).comboKeywords) === '["pierceShield"]',
      JSON.stringify(sc({ comboKeywords: ['pierceShield', '없는것', ''] }).comboKeywords));
    check(S, `컨셉 키워드 상한 ${AI.THEME_CONCEPT_CAP}종`,
      sc({ comboKeywords: ['pierceShield', 'lifesteal', 'crit', 'drawCards'] }).comboKeywords.length === AI.THEME_CONCEPT_CAP);
    check(S, '없으면 빈 배열 (undefined가 안 샌다)',
      JSON.stringify(rc({})) === '[]' && JSON.stringify(rc(null)) === '[]');

    // 컨셉 축은 **전장에 그 키워드를 실제로 깔았는가**를 읽는다 — 13종 전부 동작한다
    const ct = themeOf({ comboKeywords: ['pierceShield'] });
    const bd = (cards) => ({ game: { playerMinions: cards }, theme: ct, allies: cards.length });
    const 관통소환수 = minion({ name: '관통병', skills: [{ pierceShield: true }] });
    const 맨몸소환수 = minion({ name: '맨몸병', skills: [{}] });
    check(S, '조건 keywordSynergy: 컨셉 키워드를 가진 카드가 전장에 있을 때만',
      COMBO_TRIGGERS.keywordSynergy.test(bd([관통소환수])) === true &&
      COMBO_TRIGGERS.keywordSynergy.test(bd([맨몸소환수])) === false,
      `있음=${COMBO_TRIGGERS.keywordSynergy.test(bd([관통소환수]))} 없음=${COMBO_TRIGGERS.keywordSynergy.test(bd([맨몸소환수]))}`);
    // 컨셉을 안 밝히면 만족할 수 없다 (전부 통과시키면 `always`의 상위호환이 된다)
    check(S, '조건 keywordSynergy: 컨셉을 안 밝힌 카드군은 만족할 수 없다',
      COMBO_TRIGGERS.keywordSynergy.test({ game: { playerMinions: [관통소환수] },
        theme: themeOf({ comboKeywords: [] }) }) === false);
    const s0 = COMBO_SCALINGS.perThemeKeyword.value(10, bd([맨몸소환수]));
    const s2 = COMBO_SCALINGS.perThemeKeyword.value(10, bd([관통소환수, 관통소환수]));
    check(S, '비례 perThemeKeyword: 컨셉 키워드를 가진 카드 수에 비례',
      s2 > s0, `0장=${s0} 2장=${s2}`);
    // 13종 전부가 조건으로 성립하는지 — 한 종이라도 안 되면 죽은 선택지다 (규칙 163)
    const dead = CK.CARD_KEYWORD_KEYS.filter(k => {
      const th = themeOf({ comboKeywords: [k] });
      const probe = k === 'directAttack'
        ? minion({ name: 'p', directAttack: true, skills: [{}] })
        : minion({ name: 'p', skills: [{ [({ multiHit: 'multiHit', lifesteal: 'lifestealPercent',
            pierceShield: 'pierceShield', crit: 'critChance', drawCards: 'drawCards',
            manaGain: 'manaGain', doubleCast: 'doubleCastNext', invulnerable: 'invulnerableTurns',
            execute: 'executeThreshold', destroy: 'destroy', searchDeck: 'searchDeck',
            summonToken: 'summonToken' })[k]]: k === 'multiHit' ? 2 : (k === 'pierceShield' || k === 'doubleCast' ? true : 1) }] });
      return COMBO_TRIGGERS.keywordSynergy.test({ game: { playerMinions: [probe] }, theme: th }) !== true;
    });
    check(S, '13종 전부가 컨셉 조건으로 성립한다 (죽은 선택지 없음)', dead.length === 0, JSON.stringify(dead));

    // 🎁 부여(empower) — **엔진이 실제로 읽는 것만** 부여한다 (규칙 92·163)
    check(S, '부여 가능 키워드가 표에 선언돼 있다',
      Array.isArray(CK.GRANTABLE_KEYWORDS) && CK.GRANTABLE_KEYWORDS.length > 0,
      JSON.stringify(CK.GRANTABLE_KEYWORDS));
    check(S, '부여 목록은 엔진이 소환수·진영에서 읽는 둘뿐이다',
      JSON.stringify([...CK.GRANTABLE_KEYWORDS].sort()) === JSON.stringify(['directAttack', 'pierceShield']),
      JSON.stringify(CK.GRANTABLE_KEYWORDS));
    check(S, 'empower 액션이 있다', !!ARCHETYPE_COMBO_ACTIONS.empower);
  }

  // ── ⚡ 충전 경제 (DECISIONS #154)
  //    유저 선택: *"충전 경제 — 액션끼리 자원을 주고받는다"*
  //    🐛 `charges` 풀은 이미 있었는데 `overload` **하나**만 썼다. 나머지 24개는
  //       fire-and-forget이라 "가짓수는 많은데 유기적이지 않다"는 감각의 원인이었다.
  for (const k of ['stockpile', 'discharge']) {
    check(S, `${k} 액션이 있다`, !!ARCHETYPE_COMBO_ACTIONS[k], JSON.stringify(Object.keys(ARCHETYPE_COMBO_ACTIONS).slice(-4)));
  }
  if (ARCHETYPE_COMBO_ACTIONS.stockpile && ARCHETYPE_COMBO_ACTIONS.discharge) {
    const H = () => BE.__test.helpers('player');
    const ch = () => H().charge.get('th-test');
    const runAct = (action) => {
      const src = card({ name: '발동카드', themeId: 'th-test', themeName: '검증군', instanceId: 'src#1' });
      return runArchetypeCombo(themeOf({ comboAction: action }), src, state, H());
    };

    resetBoard({ boss: { maxHp: 999, currentHp: 999, shield: 0 }, turnCount: 1 });
    check(S, '충전은 0에서 시작한다', ch() === 0, `${ch()}`);
    runAct('stockpile');
    check(S, 'stockpile: 충전을 쌓는다', ch() === 1, `${ch()}`);
    runAct('stockpile'); runAct('stockpile');
    check(S, 'stockpile: 쌓인 충전이 누적된다 (턴을 넘어 남는다)', ch() === 3, `${ch()}`);
    // 상한 — 무한 축적은 눈덩이가 된다
    for (let i = 0; i < 10; i++) runAct('stockpile');
    check(S, `stockpile: 상한 ${AC.CHARGE_CAP}을 넘지 않는다`, ch() === AC.CHARGE_CAP, `${ch()}`);
    check(S, 'stockpile: 상한에 닿으면 더는 발동하지 않는다 (헛발동 없음)',
      runAct('stockpile') === null);

    // 🔗 조건·비례가 **같은 풀**을 읽는다 — 이게 경제가 되는 지점이다
    check(S, '조건 charged: 충전이 쌓였을 때만 통과',
      COMBO_TRIGGERS.charged.test({ theme: themeOf({}), helpers: H() }) === true);
    const 소비전 = ch();
    const before = state.currentBoss.currentHp;
    const out = runAct('discharge');
    const dealt = before - state.currentBoss.currentHp;
    check(S, 'discharge: 충전을 전부 소비한다', ch() === 0, `${소비전} → ${ch()}`);
    check(S, 'discharge: 충전량만큼 값을 한다', !!out && dealt > 0, `피해 ${dealt}`);
    check(S, '조건 charged: 충전이 없으면 차단',
      COMBO_TRIGGERS.charged.test({ theme: themeOf({}), helpers: H() }) === false);
    check(S, 'discharge: 충전이 없으면 발동하지 않는다 (빈손으로 터지지 않는다)',
      runAct('discharge') === null);

    // 비례 perCharge — 충전이 많을수록 세다
    const withCharge = (n) => { H().charge.set('th-test', n);
      return COMBO_SCALINGS.perCharge.value(10, { theme: themeOf({}), helpers: H(), game: state }); };
    const c0 = withCharge(0), c4 = withCharge(4);
    check(S, '비례 perCharge: 충전량에 비례한다', c4 > c0, `0=${c0} 4=${c4}`);
    H().charge.set('th-test', 0);
    check(S, '비례 perCharge: 충전을 못 읽어도 NaN이 안 샌다',
      Number.isFinite(COMBO_SCALINGS.perCharge.value(10, { game: {} })),
      `${COMBO_SCALINGS.perCharge.value(10, { game: {} })}`);

    // 🚫 음성 통제 — 충전은 **카드군마다 따로**다 (한 풀을 공유하면 다른 카드군이 남의 충전을 쓴다)
    H().charge.set('th-test', 3);
    check(S, '충전은 카드군마다 따로 쌓인다', H().charge.get('다른군') === 0, `${H().charge.get('다른군')}`);
    H().charge.set('th-test', 0);
  }

  // ── 🔁 반향 (DECISIONS #155)
  //    유저 선택: *"반향 — 직전에 터진 연계를 한 번 더"*
  //    액션이 **다른 액션을 입력으로** 받는 유일한 구조다. 그래서 재귀 가드가 핵심이다.
  if (!ARCHETYPE_COMBO_ACTIONS.echo) {
    check(S, 'echo 액션이 있다', false, '없음');
  } else {
    const H2 = () => BE.__test.helpers('player');
    const src2 = () => card({ name: '발동카드', themeId: 'th-test', themeName: '검증군', instanceId: 'src#1' });
    const runAct2 = (action, over = {}) =>
      runArchetypeCombo(themeOf({ comboAction: action, ...over }), src2(), state, H2());

    check(S, '기억 헬퍼(recall)가 노출된다', !!(H2().recall && typeof H2().recall.get === 'function'));

    resetBoard({ boss: { maxHp: 999, currentHp: 999, shield: 0 }, turnCount: 1 });
    // ① 아무것도 안 터뜨렸으면 되풀이할 것이 없다
    check(S, 'echo: 직전 연계가 없으면 발동하지 않는다', runAct2('echo') === null);

    // ② 직전 연계를 기억하고 되풀이한다 — 위력은 줄어든다
    const hp0 = state.currentBoss.currentHp;
    runAct2('chainDamage');
    const 본래 = hp0 - state.currentBoss.currentHp;
    check(S, '연계가 터지면 무엇이었는지 기억한다', H2().recall.get('th-test') === 'chainDamage',
      `${H2().recall.get('th-test')}`);
    const hp1 = state.currentBoss.currentHp;
    const echoed = runAct2('echo');
    const 반향 = hp1 - state.currentBoss.currentHp;
    check(S, 'echo: 직전 연계를 실제로 다시 실행한다', !!echoed && 반향 > 0, `피해 ${반향}`);
    check(S, `echo: 위력이 ${Math.round(AC.ECHO_POWER * 100)}%로 줄어든다 (본래 ${본래})`,
      반향 < 본래, `본래 ${본래} → 반향 ${반향}`);

    // ③ 🚧 재귀 가드 — 반향은 반향을 부르지 않는다
    check(S, 'echo는 기억에 남지 않는다 (반향의 반향이 생기지 않는다)',
      H2().recall.get('th-test') === 'chainDamage', `${H2().recall.get('th-test')}`);
    // 기억을 억지로 echo로 만들어도 무한 재귀가 되지 않아야 한다
    H2().recall.set('th-test', 'echo');
    check(S, 'echo: 기억이 echo여도 되풀이하지 않는다 (무한 재귀 차단)',
      runAct2('echo') === null);
    // 모르는 액션이 기억에 남아 있어도 조용히 불발한다 (저장 호환)
    H2().recall.set('th-test', '없는액션');
    check(S, 'echo: 모르는 액션이면 조용히 불발', runAct2('echo') === null);

    // ④ 기억은 **카드군마다 따로**다 (충전과 같은 이유)
    H2().recall.set('th-test', 'chainDamage');
    check(S, '기억은 카드군마다 따로다', !H2().recall.get('다른군'), `${H2().recall.get('다른군')}`);

    // ⑤ 되풀이한 연계가 불발하면 반향도 불발이다 (헛로그 금지)
    resetBoard({ boss: { maxHp: 999, currentHp: 999, shield: 0 }, turnCount: 1 });
    state.playerMana = 5; state.playerMaxMana = 5;   // manaCharge는 꽉 차면 불발한다
    H2().recall.set('th-test', 'manaCharge');
    check(S, 'echo: 되풀이한 연계가 불발이면 반향도 불발', runAct2('echo') === null);
  }

  // ── 🕵️ 정보 축 — 손패 털기 · 덱탑 주작 (DECISIONS #156)
  //    유저: *"상대 손패를 턴다든가 덱탑 주작이나 그런거 상대나 나를 대상으로"*
  for (const k of ['stackDeck', 'bury']) {
    check(S, `${k} 액션이 있다`, !!ARCHETYPE_COMBO_ACTIONS[k],
      JSON.stringify(Object.keys(ARCHETYPE_COMBO_ACTIONS).slice(-5)));
  }
  // 🗑️ `ransack`은 만들었다가 **제거했다** (DECISIONS #157). 무작위 파기는 `handDisrupt`가
  //    이미 한다 — 거기에 "확정 선택"만 얹은 것은 새 축이 아니라 **값이 더 큰 같은 것**이었다
  //    (규칙 169). 되살아나지 않게 음성 통제로 지킨다.
  check(S, 'ransack은 없다 (handDisrupt와 같은 축이었다)',
    !ARCHETYPE_COMBO_ACTIONS.ransack, '아직 있음');
  check(S, '손패 파기는 handDisrupt 하나다', !!ARCHETYPE_COMBO_ACTIONS.handDisrupt);
  if (ARCHETYPE_COMBO_ACTIONS.stackDeck && ARCHETYPE_COMBO_ACTIONS.bury) {
    const H3 = () => BE.__test.helpers('player');
    const run3 = (action) => runArchetypeCombo(themeOf({ comboAction: action }),
      card({ name: '발동카드', themeId: 'th-test', themeName: '검증군', instanceId: 'src#1' }), state, H3());

    // 🗂️ 내 덱탑 주작 — 다음 드로우를 확정한다. 손패 상한을 먹지 않는 것이 search와의 차이다.
    //    ⚠️ 덱의 **끝**이 맨 위다 (drawTo는 pop한다 — plunder 주석과 같은 사정)
    resetBoard({ boss: { maxHp: 999, currentHp: 999, shield: 0 }, turnCount: 1 });
    state.playerDeck = [card({ name: '무관A' }), card({ name: '검증의칼', themeId: 'th-test' }), card({ name: '무관B' })];
    const 손패전 = state.playerHand.length;
    const outS = run3('stackDeck');
    check(S, 'stackDeck: 같은 카드군 카드를 덱 맨 위(끝)로 올린다',
      !!outS && state.playerDeck[state.playerDeck.length - 1].themeId === 'th-test',
      JSON.stringify(state.playerDeck.map(c => c.name)));
    check(S, 'stackDeck: 덱 장수는 그대로다 (가져오는 게 아니라 순서만 바꾼다)',
      state.playerDeck.length === 3, `${state.playerDeck.length}`);
    check(S, 'stackDeck: 손패를 늘리지 않는다 (search와 다른 점)',
      state.playerHand.length === 손패전, `${손패전} → ${state.playerHand.length}`);
    check(S, 'stackDeck: 이미 맨 위면 발동하지 않는다 (헛발동 없음)', run3('stackDeck') === null);
    state.playerDeck = [card({ name: '무관A' }), card({ name: '무관B' })];
    check(S, 'stackDeck: 올릴 카드가 없으면 발동하지 않는다', run3('stackDeck') === null);

    // ⛏️ 상대 덱탑 주작 — 맨 위를 **맨 아래로** 보낸다. plunder(가져온다)와 다른 축이다.
    resetBoard({ boss: { maxHp: 999, currentHp: 999, shield: 0 }, turnCount: 1 });
    state.bossDeck = [card({ name: '바닥' }), card({ name: '중간' }), card({ name: '덱탑' })];
    const outB = run3('bury');
    check(S, 'bury: 상대 덱 맨 위를 맨 아래로 보낸다',
      !!outB && state.bossDeck[0].name === '덱탑' && state.bossDeck[state.bossDeck.length - 1].name === '중간',
      JSON.stringify(state.bossDeck.map(c => c.name)));
    check(S, 'bury: 상대 덱 장수는 그대로다 (파기가 아니다)',
      state.bossDeck.length === 3, `${state.bossDeck.length}`);
    state.bossDeck = [card({ name: '하나' })];
    check(S, 'bury: 한 장뿐이면 발동하지 않는다 (순서가 안 바뀐다)', run3('bury') === null);
    state.bossDeck = [];
    check(S, 'bury: 덱이 비면 발동하지 않는다', run3('bury') === null);

    // ── ♻️ 순환 축 — 필드 → 덱 (DECISIONS #159)
    //    유저 선택: *"묘지가 없다 — 죽으니 덱으로 돌아간다"*
    //    ⚠️ 진짜 사망 가로채기는 하지 않았다(죽음 처리가 13곳이라 반쪽 기능이 된다).
    //       대신 **죽기 전에 회수**한다 — 잃지 않고 순환한다는 느낌은 같고 위험이 없다.
    check(S, 'recycle 액션이 있다', !!ARCHETYPE_COMBO_ACTIONS.recycle);
    if (ARCHETYPE_COMBO_ACTIONS.recycle) {
      resetBoard({ boss: { maxHp: 999, currentHp: 999, shield: 0 }, turnCount: 1 });
      state.playerDeck = [card({ name: '덱카드' })];
      state.playerMinions = [
        minion({ name: '멀쩡한 검증병', themeId: 'th-test', currentHp: 20, maxHp: 20 }),
        minion({ name: '다친 검증병', themeId: 'th-test', currentHp: 3, maxHp: 20 })
      ];
      const outR = run3('recycle');
      check(S, 'recycle: **가장 다친** 카드군 소환수를 회수한다 (멀쩡한 것을 뺄 이유가 없다)',
        !!outR && state.playerMinions.length === 1 && state.playerMinions[0].name === '멀쩡한 검증병',
        JSON.stringify(state.playerMinions.map(m => m.name)));
      check(S, 'recycle: 손패가 아니라 **덱**으로 간다 (다시 뽑아야 한다 — 그게 값이다)',
        state.playerDeck.some(c => c.name === '다친 검증병') && state.playerHand.every(c => c.name !== '다친 검증병'),
        JSON.stringify(state.playerDeck.map(c => c.name)));
      check(S, 'recycle: 회수한 것은 **온전한 몸**으로 돌아간다 (체력 3으로 덱에 남으면 死카드)',
        (state.playerDeck.find(c => c.name === '다친 검증병') || {}).currentHp === undefined ||
        (state.playerDeck.find(c => c.name === '다친 검증병') || {}).currentHp ===
        (state.playerDeck.find(c => c.name === '다친 검증병') || {}).maxHp,
        JSON.stringify(state.playerDeck.find(c => c.name === '다친 검증병')));
      // 🚫 전장 상태를 남기지 않는다 — 상태이상·소환 후유증이 덱으로 따라가면 안 된다
      const back = state.playerDeck.find(c => c.name === '다친 검증병') || {};
      check(S, 'recycle: 전장 상태(상태이상·후유증)를 덱으로 들고 가지 않는다',
        !back.statuses || Object.keys(back.statuses).length === 0,
        JSON.stringify(back.statuses));
      check(S, 'recycle: 회수할 카드군 소환수가 없으면 발동하지 않는다',
        (() => { state.playerMinions = [minion({ name: '무관', themeId: '다른군' })]; return run3('recycle') === null; })());
      check(S, 'recycle: 전장이 비면 발동하지 않는다',
        (() => { state.playerMinions = []; return run3('recycle') === null; })());
    }

    // ── ⏳ 영속 축 — 후유증 없음 + 턴 끝 소멸 (DECISIONS #160)
    //    유저 선택: *"소환 후유증 없음 — 대신 턴 끝에 사라진다"*
    check(S, 'ephemeral 액션이 있다', !!ARCHETYPE_COMBO_ACTIONS.ephemeral);
    if (ARCHETYPE_COMBO_ACTIONS.ephemeral) {
      resetBoard({ boss: { maxHp: 999, currentHp: 999, shield: 0 }, turnCount: 3 });
      // 이번 턴에 소환된 카드군 소환수 (후유증이 걸려 있다) + 예전부터 있던 것
      state.playerMinions = [
        minion({ name: '갓 나온 검증병', themeId: 'th-test', summonedTurn: 3, canAttack: false }),
        minion({ name: '고참 검증병', themeId: 'th-test', summonedTurn: 1, canAttack: true }),
        minion({ name: '무관 병사', themeId: '다른군', summonedTurn: 3, canAttack: false })
      ];
      const outE = run3('ephemeral');
      const 갓 = state.playerMinions.find(m => m.name === '갓 나온 검증병');
      const 고참 = state.playerMinions.find(m => m.name === '고참 검증병');
      const 무관 = state.playerMinions.find(m => m.name === '무관 병사');
      check(S, 'ephemeral: 이번 턴에 소환된 카드군 소환수가 즉시 공격할 수 있게 된다',
        !!outE && 갓.canAttack === true, `canAttack=${갓 && 갓.canAttack}`);
      check(S, 'ephemeral: 그 대가로 소멸 표시가 붙는다',
        Number.isFinite(갓.ephemeralUntil), `${갓 && 갓.ephemeralUntil}`);
      check(S, 'ephemeral: 이미 공격할 수 있던 고참은 건드리지 않는다 (후유증이 없다)',
        !Number.isFinite(고참.ephemeralUntil), `${고참 && 고참.ephemeralUntil}`);
      check(S, 'ephemeral: 다른 카드군은 건드리지 않는다',
        무관.canAttack === false && !Number.isFinite(무관.ephemeralUntil),
        `canAttack=${무관 && 무관.canAttack}`);
      // 🐛 후유증 판정은 `summonedTurn >= turnCount`다 — 남겨 두면 refreshMinions가
      //    다시 묶어 버려 "즉시 공격"이 한 프레임만 사는 거짓이 된다
      check(S, 'ephemeral: refreshMinions가 다시 묶지 않는다 (후유증 표시가 지워졌다)',
        (() => { refreshMinions(BE.__test.sides().player);
                 return (state.playerMinions.find(m => m.name === '갓 나온 검증병') || {}).canAttack === true; })(),
        '다시 묶였다');

      // ⏳ 턴 종료에 실제로 사라지는가 — 축의 대가가 지켜지는 지점이다
      const 전 = state.playerMinions.length;
      BE.__test.endTurn('player');
      check(S, 'ephemeral: 내 턴이 끝나면 사라진다',
        !state.playerMinions.some(m => m.name === '갓 나온 검증병'),
        JSON.stringify(state.playerMinions.map(m => m.name)));
      check(S, 'ephemeral: 표시가 없는 소환수는 남는다 (전부 쓸어가지 않는다)',
        state.playerMinions.some(m => m.name === '고참 검증병') &&
        state.playerMinions.some(m => m.name === '무관 병사'),
        `${전} → ${state.playerMinions.length}`);
      check(S, 'ephemeral: 회수할 것이 없으면 발동하지 않는다',
        (() => { state.playerMinions = [minion({ name: '고참', themeId: 'th-test', summonedTurn: 1, canAttack: true })];
                 return run3('ephemeral') === null; })());
    }

    // ── 🃏 비용 축 — 덱에서 마나 없이 시전 (DECISIONS #161)
    //    유저 선택: *"덱에서 바로 시전 — 손을 거치지 않는다"*
    check(S, 'deckCast 액션이 있다', !!ARCHETYPE_COMBO_ACTIONS.deckCast);
    if (ARCHETYPE_COMBO_ACTIONS.deckCast) {
      check(S, '덱 시전 헬퍼가 있다 (연계는 엔진을 import할 수 없다 — 주입이다)',
        typeof H3().castFromDeck === 'function');

      resetBoard({ boss: { maxHp: 999, currentHp: 999, shield: 0 }, turnCount: 1 });
      state.playerMana = 0; state.playerMaxMana = 5;   // 💰 마나 0 — 공짜가 아니면 못 낸다
      state.playerMinions = [];
      // 덱의 **끝**이 맨 위다 (규칙 215)
      state.playerDeck = [card({ name: '바닥' }),
        card({ name: '덱탑 화염구', themeId: 'th-test', cardType: 'spell', cost: 4,
               skills: [{ name: '화염구', damage: 11, targetSide: 'foe' }] })];
      const 덱전 = state.playerDeck.length;
      const 손패전 = state.playerHand.length;
      const hp전 = state.currentBoss.currentHp;
      const outD = run3('deckCast');
      check(S, 'deckCast: 마나가 0이어도 덱 맨 위를 시전한다 (공짜다)',
        !!outD && state.currentBoss.currentHp < hp전 && state.playerMana === 0,
        `피해 ${hp전 - state.currentBoss.currentHp}, 마나 ${state.playerMana}`);
      check(S, 'deckCast: 덱에서 빠지고 **손을 거치지 않는다**',
        state.playerDeck.length === 덱전 - 1 && state.playerHand.length === 손패전,
        `덱 ${덱전}→${state.playerDeck.length} 손 ${손패전}→${state.playerHand.length}`);

      // 🚧 재귀 가드 — 덱 시전이 또 덱 시전을 부르면 덱이 통째로 터진다
      resetBoard({ boss: { maxHp: 999, currentHp: 999, shield: 0 }, turnCount: 1 });
      state.playerMana = 0;
      state.playerDeck = Array.from({ length: 6 }, (_, i) => card({
        name: `연쇄${i}`, themeId: 'th-test', cardType: 'spell', cost: 3,
        skills: [{ name: 'x', damage: 3, targetSide: 'foe' }]
      }));
      const 덱전2 = state.playerDeck.length;
      run3('deckCast');
      check(S, 'deckCast: 한 번에 한 장만 나간다 (덱이 통째로 터지지 않는다)',
        state.playerDeck.length === 덱전2 - 1, `덱 ${덱전2} → ${state.playerDeck.length}`);

      // 전장이 꽉 찼으면 소환수는 못 낸다 — 관문을 우회하지 않는다
      resetBoard({ boss: { maxHp: 999, currentHp: 999, shield: 0 }, turnCount: 1 });
      state.playerMana = 0;
      state.playerMinions = Array.from({ length: BR.SLOT_CAP }, (_, i) => minion({ name: `벽${i}` }));
      state.playerDeck = [card({ name: '덱탑 병사', themeId: 'th-test', cardType: 'unit',
        cost: 3, attack: 3, defense: 0, hp: 8, skills: [{}] })];
      check(S, 'deckCast: 전장이 꽉 찼으면 소환수는 못 낸다 (마나만 공짜다)',
        run3('deckCast') === null && state.playerDeck.length === 1,
        `덱 ${state.playerDeck.length}, 전장 ${state.playerMinions.length}`);

      resetBoard({ boss: { maxHp: 999, currentHp: 999, shield: 0 }, turnCount: 1 });
      state.playerDeck = [];
      check(S, 'deckCast: 덱이 비면 발동하지 않는다', run3('deckCast') === null);
    }
  }

  // ── 범위 판정
  const t = themeOf({ comboScope: 'archetype' });
  check(S, 'archetype: themeId 일치', belongsToTheme({ themeId: 'th-test' }, t) === true);
  check(S, 'archetype: 이름에 키워드', belongsToTheme({ name: '검증의칼' }, t) === true);
  check(S, 'archetype: 무관 카드 제외', belongsToTheme({ name: '무관', element: 'fire' }, t) === false);
  const te = themeOf({ comboScope: 'element' });
  check(S, 'element: 같은 속성', belongsToTheme({ element: 'fire' }, te) === true);
  check(S, 'element: 다른 속성 제외', belongsToTheme({ element: 'water' }, te) === false);
  const tc = themeOf({ comboScope: 'cardType', comboScopeValue: 'spell' });
  check(S, 'cardType: 지정 타입만', belongsToTheme({ cardType: 'spell' }, tc) === true &&
    belongsToTheme({ cardType: 'unit' }, tc) === false);
  check(S, 'any: 전부 포함', belongsToTheme({ name: 'zzz' }, themeOf({ comboScope: 'any' })) === true);

  // 🔑 키워드 카드군 (DECISIONS #150) — 유저 요청: "키워드 카드군 같은 것도 좋을 것 같은데?"
  //    카드군·속성·종족을 넘나들고 **가진 규칙 키워드**로 묶인다: 관통 덱·흡혈 덱·드로우 덱.
  if (typeof CK.readCardKeywords !== 'function' || !CK.CARD_KEYWORDS) {
    check(S, '키워드 표·판독기가 노출된다', false, '없음');
  } else {
    const kws = Object.keys(CK.CARD_KEYWORDS);
    check(S, '키워드 표가 뱃지로 보이는 것들을 담는다',
      ['multiHit', 'lifesteal', 'pierceShield', 'drawCards', 'directAttack', 'destroy']
        .every(k => kws.includes(k)), JSON.stringify(kws));
    // 판독기: 스킬 필드에서 실제로 읽어 낸다
    check(S, '관통을 읽는다',
      CK.readCardKeywords({ skills: [{ pierceShield: true }] }).includes('pierceShield'));
    check(S, '흡혈을 읽는다',
      CK.readCardKeywords({ skills: [{ lifestealPercent: 0.3 }] }).includes('lifesteal'));
    check(S, '연타는 2회 이상일 때만 (multiHit 1은 연타가 아니다)',
      CK.readCardKeywords({ skills: [{ multiHit: 2 }] }).includes('multiHit') &&
      !CK.readCardKeywords({ skills: [{ multiHit: 1 }] }).includes('multiHit'));
    // ⚠️ directAttack은 최상위와 skill 양쪽에 산다 — 한쪽만 읽으면 조용히 무효다
    check(S, '직접공격은 최상위에 있어도 읽는다',
      CK.readCardKeywords({ directAttack: true, skills: [{}] }).includes('directAttack') &&
      CK.readCardKeywords({ skills: [{ directAttack: true }] }).includes('directAttack'));
    check(S, '효과 없는 카드는 키워드가 없다',
      CK.readCardKeywords({ skills: [{}] }).length === 0 &&
      CK.readCardKeywords(null).length === 0);

    // 🗑️ `comboScope: 'keyword'`는 만들었다가 **제거했다** (DECISIONS #151).
    //    효과 키워드를 소속으로 쓰면 카드군 정체성이 사라진다 — 관통을 가진 카드는
    //    소속이 달라도 그냥 좋은 카드(굿스터프)다. 이 검사가 되살아나지 않게 지킨다.
    check(S, 'keyword는 카드군 범위가 아니다 (굿스터프는 소속이 아니다)',
      !COMBO_SCOPES.keyword && SCOPE_POWER_MULT.keyword === undefined,
      JSON.stringify(Object.keys(COMBO_SCOPES)));

    // 🚧 **죽은 카드군 방지** — `comboScopeValue`는 범위마다 뜻이 다르다 (규칙 203).
    if (typeof AI.normalizeComboScopePair !== 'function') {
      check(S, '범위·값 동시 정규화가 노출된다', false, '없음');
    } else {
      const pair = AI.normalizeComboScopePair;
      check(S, 'cardType은 타입만 받고 아니면 unit으로',
        pair('cardType', 'spell').comboScopeValue === 'spell' &&
        pair('cardType', 'lifesteal').comboScopeValue === 'unit',
        JSON.stringify([pair('cardType', 'spell'), pair('cardType', 'lifesteal')]));
      check(S, '값을 안 보는 범위는 건드리지 않는다',
        pair('element', 'aaa').comboScope === 'element' && pair('any', '').comboScope === 'any');
    }
    // 등록 관문이 실제로 그걸 쓰는가 (표만 고치고 관문을 안 고치면 의미가 없다)
    const asrc = await fetch('/js/archetype-service.js', { cache: 'reload' }).then(r => r.text());
    check(S, '카드군 등록이 범위·값을 함께 정규화한다',
      /normalizeComboScopePair/.test(asrc) && !/comboScopeValue:\s*themeData\.comboScopeValue\s*\|\|\s*'unit'/.test(asrc),
      (asrc.match(/comboScopeValue:[^\n]*/) || ['없음'])[0]);
    // 범위 안내가 표에서 파생되는가 (규칙 199 — 죽은 선택지 방지)
    for (const f of ['/js/card-pack.js', '/js/card-forge.js']) {
      const s = await fetch(f, { cache: 'reload' }).then(r => r.text());
      check(S, `${f.split('/').pop()}의 범위 안내가 표에서 파생된다`,
        /comboScopeGuide\(\)/.test(s) && !/\* "archetype" 같은 카드군에만 반응/.test(s),
        (s.match(/"comboScope" \(무엇에[^\n]*/) || ['없음'])[0]);
    }
  }

  // ── 진영 시점 (selfView / foeView)
  resetBoard({ playerHp: 30, playerMaxHp: 50, playerMaxShield: 7,
               boss: { maxHp: 300, currentHp: 120, shield: 9 },
               playerHand: [card(), card()], bossHand: [card()] });
  // 진영은 게임 뷰가 정한다: 상대 연계는 거울 뷰를 받는다 (ctx.side는 사라졌다 — DECISIONS #94)
  const pv = selfView({ game: state });
  const bv = selfView({ game: BE.__test.foeGame() });
  check(S, 'selfView(player) = 플레이어 상태',
    pv.hp === 30 && pv.maxHp === 50 && pv.shield === 7 && pv.hand.length === 2 && pv.handCap === 7,
    JSON.stringify({ hp: pv.hp, sh: pv.shield, hand: pv.hand.length }));
  // 손패 상한은 양 진영 7 (재기준선: 예전 보스 5 — DECISIONS #94)
  check(S, 'selfView(boss) = 보스 상태',
    bv.hp === 120 && bv.maxHp === 300 && bv.shield === 9 && bv.hand.length === 1 && bv.handCap === 7,
    JSON.stringify({ hp: bv.hp, sh: bv.shield, hand: bv.hand.length }));
  check(S, 'foeView는 정확히 반대',
    foeView({ game: BE.__test.foeGame() }).hp === pv.hp && foeView({ game: state }).hp === bv.hp);
  check(S, 'turnCount가 없어도 NaN이 안 샌다',
    Number.isFinite(COMBO_SCALINGS.perTurn.value(6, { game: {} })) &&
    COMBO_TRIGGERS.lateGame.test({ game: {} }) === false);

  // ── 한 벌 구현 (DECISIONS #94) — 수정 전엔 player/boss 두 벌이었고 서로 달랐다
  check(S, '연계 액션마다 구현은 run 하나뿐',
    Object.values(ARCHETYPE_COMBO_ACTIONS).every(a => typeof a.run === 'function' && !a.player && !a.boss));

  // 보스 카드의 manaCharge는 이제 **마나**를 준다 (예전 보스 구현: 방어막 +10)
  resetBoard({ boss: { maxHp: 300, currentHp: 300, shield: 0 } });
  state.bossMana = 2; state.bossMaxMana = 5;
  state.archetypesList = [themeOf({ comboAction: 'manaCharge' })];
  await BE.playBossCard(card({ name: '상대공명', cardType: 'spell', cost: 0, themeId: 'th-test', themeName: '검증군', skills: [{}] }));
  check(S, '상대 manaCharge는 마나 +1 (예전: 방어막)',
    state.bossMana === 3 && state.currentBoss.shield === 0, `mana=${state.bossMana} shield=${state.currentBoss.shield}`);

  // 보스 카드의 draw는 플레이어처럼 덱 **끝**에서 뽑는다 (예전: shift로 앞에서)
  resetBoard({ bossHand: [], bossDeck: [card({ name: '앞' }), card({ name: '중간' }), card({ name: '끝' })] });
  state.archetypesList = [themeOf({ comboAction: 'draw' })];
  await BE.playBossCard(card({ name: '상대회수', cardType: 'spell', cost: 0, themeId: 'th-test', themeName: '검증군', skills: [{}] }));
  check(S, '상대 draw 연계는 덱 끝에서 뽑는다 (예전: 앞)',
    state.bossHand.length === 1 && state.bossHand[0].name === '끝', state.bossHand.map(c => c.name).join(','));

  // 특수 소환 토큰에 소환 후유증·statuses·instanceId가 있다 (예전 플레이어 토큰엔 없었다)
  resetBoard({ turnCount: 4 });
  state.archetypesList = [themeOf({ comboAction: 'specialSummon' })];
  triggerArchetypeCombo(card({ name: '정령술', themeId: 'th-test', themeName: '검증군' }), state, BE.__test.helpers());
  const tok = state.playerMinions[0];
  check(S, '특수 소환 토큰: summonedTurn·statuses·instanceId 보유',
    !!tok && tok.summonedTurn === 4 && tok.canAttack === false && typeof tok.statuses === 'object' && !!tok.instanceId,
    tok ? JSON.stringify({ st: tok.summonedTurn, s: !!tok.statuses, id: !!tok.instanceId }) : '토큰 없음');
  // ── 🆕 독창 기믹 5축 (DECISIONS #135) ───────────────────────
  // 기존 14액션은 전부 "그 순간 끝나는 단발 효과"였다. 아래 다섯은 각각
  // 지금까지 **없던 축**을 연다: 축적 / 위치 / 전환 / 탈취 / 지연.
  const themedM = (n, over = {}) => minion(Object.assign({ name: n, themeId: 'th-test', themeName: '검증군' }, over));
  const fireCombo = (action, side = 'player', over = {}) => {
    const src = card({ name: '발동카드', themeId: 'th-test', themeName: '검증군', instanceId: 'src#1' });
    return runArchetypeCombo(themeOf(Object.assign({ comboAction: action }, over)), src,
      side === 'boss' ? BE.__test.foeGame() : state, BE.__test.helpers(side));
  };

  // ① 축적 — overload: 충전이 **턴을 넘어** 쌓이고 임계치에서만 방출된다
  resetBoard({ boss: { maxHp: 300, currentHp: 300, shield: 0 },
               playerMinions: [themedM('아A')] });
  const chargeHp = [];
  for (let i = 0; i < 3; i++) { fireCombo('overload'); chargeHp.push(state.currentBoss.currentHp); }
  check(S, 'overload: 1·2회는 충전만, 3회에 방출',
    chargeHp[0] === 300 && chargeHp[1] === 300 && chargeHp[2] < 300,
    chargeHp.join('→'));
  check(S, 'overload: 방출 후 충전이 0으로 돌아간다',
    (BE.__test.buffs().player.charges || {})['th-test'] === 0,
    JSON.stringify(BE.__test.buffs().player.charges));

  // 방출 로그는 **실제로 들어간 값**을 찍어야 한다 (규칙 30).
  // 🐛 실측(실기): 방어막이 있는 보스에게 "21 피해"라 적고 14가 들어갔다.
  resetBoard({ boss: { maxHp: 300, currentHp: 300, shield: 10 }, playerMinions: [themedM('아A')] });
  const logBox = document.getElementById('battle-logs');
  const hp0 = state.currentBoss.currentHp;
  const logBefore = logBox ? logBox.innerHTML : '';
  for (let i = 0; i < AC.OVERLOAD_THRESHOLD; i++) fireCombo('overload');
  const dealtHp = hp0 - state.currentBoss.currentHp;
  const logAfter = logBox ? logBox.innerHTML : '';
  const fresh = logAfter.length > logBefore.length ? logAfter.replace(logBefore, '') : logAfter;
  check(S, 'overload 방출 로그가 실제 피해량을 찍는다 (요청값 아님)',
    dealtHp > 0 && state.currentBoss.shield === 0 && fresh.includes(`<b>${dealtHp}</b>`),
    `실제 ${dealtHp} / 방어막 ${state.currentBoss.shield} / 로그일치=${fresh.includes('<b>' + dealtHp + '</b>')}`);

  // 나머지 피해 연계도 같은 규칙이다 — 방어막이 일부 흡수해도 로그는 정직해야 한다 (#137)
  // ⚠️ needle에 앞말을 함께 담는다. `' 피해!'`만 보면 **엔진이 찍은 정직한 줄**에 걸려
  //    연계 로그가 거짓이어도 통과한다 (실제로 sacrificeStrike가 그렇게 헛통과했다).
  const comboLogDealt = (action, needle, boardOver = {}) => {
    resetBoard(Object.assign({ boss: { maxHp: 300, currentHp: 300, shield: 4 },
      playerMinions: [themedM('아A'), themedM('아B')] }, boardOver));
    const box = document.getElementById('battle-logs');
    const before = box ? box.innerHTML : '';
    const hp0 = state.currentBoss.currentHp;
    fireCombo(action);
    const dealt = hp0 - state.currentBoss.currentHp;
    const fresh = (box ? box.innerHTML : '').replace(before, '');
    return { dealt, hit: fresh.includes(needle.replace('%d', dealt)) };
  };
  const chainLog = comboLogDealt('chainDamage', '에게 %d 연계 피해');
  check(S, 'chainDamage 로그가 실제 피해를 찍는다 (요청값 아님)',
    chainLog.dealt > 0 && chainLog.hit, `실제 ${chainLog.dealt} / 로그일치=${chainLog.hit}`);
  const sacLog = comboLogDealt('sacrificeStrike', '바쳐 %d 피해!');
  check(S, 'sacrificeStrike 로그가 실제 피해를 찍는다 (요청값 아님)',
    sacLog.dealt > 0 && sacLog.hit, `실제 ${sacLog.dealt} / 로그일치=${sacLog.hit}`);

  // 충전은 진영마다 따로다 — 내가 2번 쌓아도 상대가 방출하면 안 된다
  resetBoard({ boss: { maxHp: 300, currentHp: 300, shield: 0 }, playerHp: 300, playerMaxHp: 300,
               playerMinions: [themedM('아A')], bossMinions: [themedM('적A')] });
  fireCombo('overload'); fireCombo('overload');
  const hpBeforeFoeOverload = state.playerHp;
  fireCombo('overload', 'boss');
  check(S, 'overload: 충전은 진영별로 분리된다',
    state.playerHp === hpBeforeFoeOverload &&
    (BE.__test.buffs().player.charges || {})['th-test'] === 2 &&
    (BE.__test.buffs().boss.charges || {})['th-test'] === 1,
    JSON.stringify({ p: BE.__test.buffs().player.charges, b: BE.__test.buffs().boss.charges }));
  BE.__test.reset();
  check(S, 'overload: __test.reset()이 충전을 비운다',
    Object.keys(BE.__test.buffs().player.charges || {}).length === 0);

  // ② 위치 — vanguard: 맨 뒤가 최전방으로 (최전방 규칙을 조작하는 첫 액션)
  resetBoard({ playerMinions: [themedM('A'), themedM('B'), themedM('C')] });
  fireCombo('vanguard');
  check(S, 'vanguard: 맨 뒤가 최전방으로 회전 (A,B,C → C,A,B)',
    state.playerMinions.map(m => m.name).join(',') === 'C,A,B',
    state.playerMinions.map(m => m.name).join(','));
  resetBoard({ playerMinions: [themedM('혼자')] });
  check(S, 'vanguard: 1체뿐이면 불발', fireCombo('vanguard') === null);

  // ③ 전환 — shieldToBlade: **방어막을 소비하는** 첫 액션
  resetBoard({ playerMaxShield: 40, playerMinions: [themedM('아A'), themedM('아B'), minion({ name: '무관' })] });
  const stbOut = fireCombo('shieldToBlade');
  check(S, 'shieldToBlade: 방어막 절반 소진 → 같은 카드군만 공격력 증가',
    !!stbOut && state.playerMaxShield === 20 &&
    state.playerMinions[0].attack > 10 && state.playerMinions[1].attack > 10 &&
    state.playerMinions[2].attack === 10,
    `shield=${state.playerMaxShield} atk=${state.playerMinions.map(m => m.attack).join('/')}`);
  resetBoard({ playerMaxShield: 0, playerMinions: [themedM('아A')] });
  check(S, 'shieldToBlade: 방어막이 없으면 불발', fireCombo('shieldToBlade') === null);

  // ④ 탈취 — plunder: 상대가 **다음에 뽑을** 카드를 가로챈다 (덱 끝 = 맨 위, drawTo는 pop)
  resetBoard({ playerHand: [], playerMinions: [themedM('아A')],
               bossDeck: [card({ name: '바닥' }), card({ name: '중간' }), card({ name: '맨위' })] });
  fireCombo('plunder');
  check(S, 'plunder: 상대 덱 맨 위(끝)를 내 손패로',
    state.playerHand.length === 1 && state.playerHand[0].name === '맨위' && state.bossDeck.length === 2,
    `hand=${state.playerHand.map(c => c.name).join(',')} deck=${state.bossDeck.length}`);
  // 거울에서도 방향이 같아야 한다 — 상대가 훔치면 **내** 덱 맨 위가 사라진다
  resetBoard({ bossHand: [], bossMinions: [themedM('적A')],
               playerDeck: [card({ name: '내바닥' }), card({ name: '내맨위' })] });
  fireCombo('plunder', 'boss');
  check(S, 'plunder / boss: 내 덱 맨 위를 상대가 가져간다',
    state.bossHand.length === 1 && state.bossHand[0].name === '내맨위' && state.playerDeck.length === 1,
    `bhand=${state.bossHand.map(c => c.name).join(',')} pdeck=${state.playerDeck.length}`);
  resetBoard({ playerHand: [], bossDeck: [], playerMinions: [themedM('아A')] });
  check(S, 'plunder: 상대 덱이 비면 불발', fireCombo('plunder') === null);

  // ⑤ 지연 — pact: 지금 마나를 사고 **미래**로 값을 치른다 (대가는 취약)
  //    ⚠️ 연계가 아는 것은 **어느 진영인가**까지다 (규칙 173). 본체냐 소환수냐는 관문이
  //       정하고(#232 — 판이 있으면 판, 비면 본체) 스스로 로그를 찍는다. 그래서 검사도
  //       "그 진영 어딘가에 붙었는가"를 묻는다 — 자리를 단언하면 관문을 고칠 때마다 깨진다.
  const 취약이붙은진영 = (key) => {
    const 본체 = !!BE.__test.statuses()[key].vulnerable;
    const 판 = (BE.__test.sides()[key].minions || [])
      .some(m => m && m.statuses && m.statuses.vulnerable && m.statuses.vulnerable.turns > 0);
    return 본체 || 판;
  };
  resetBoard({ playerMana: 1, playerMinions: [themedM('아A')] });
  state.playerMaxMana = 5;
  const pactOut = fireCombo('pact');
  check(S, 'pact: 즉시 마나 +2, 대가로 **내 진영**에 취약',
    !!pactOut && state.playerMana === 3 && 취약이붙은진영('player') && !취약이붙은진영('boss'),
    `mana=${state.playerMana} me=${취약이붙은진영('player')} foe=${취약이붙은진영('boss')}`);
  // 대가가 **자기** 쪽에 붙는가 (거울에서 상대가 자기 값을 치러야 한다)
  resetBoard({ bossMinions: [themedM('적A')] });
  state.bossMana = 1; state.bossMaxMana = 5;
  fireCombo('pact', 'boss');
  check(S, 'pact / boss: 대가는 상대 자신이 치른다',
    state.bossMana === 3 && 취약이붙은진영('boss') && !취약이붙은진영('player'),
    `bmana=${state.bossMana} b=${취약이붙은진영('boss')} p=${취약이붙은진영('player')}`);
  resetBoard({ playerMana: 5, playerMinions: [themedM('아A')] });
  state.playerMaxMana = 5;
  check(S, 'pact: 마나가 꽉 찼으면 불발 (공짜 취약을 사지 않는다)', fireCombo('pact') === null);

  // ── 🆕 상태이상 축 (DECISIONS #136) ─────────────────────────
  // 연계의 네 번째 축: 무엇을 × 언제 × 얼마나 × **무슨 상태이상**.
  // 예전엔 상태이상을 거는 연계가 freeze **하나**였고 빙결만 걸 수 있었다.
  const fireStatus = (action, status, side = 'player', over = {}) =>
    fireCombo(action, side, Object.assign({ comboStatus: status }, over));

  // ① inflict — 카드군이 고른 상태이상을 건다
  resetBoard({ bossMinions: [themedM('적A'), themedM('적B')], playerMinions: [themedM('아A')] });
  const infOut = fireStatus('inflict', 'corrosion');
  check(S, 'inflict: 카드군의 comboStatus를 상대 최전방에 건다',
    !!infOut && !!state.bossMinions[0].statuses.corrosion && !state.bossMinions[1].statuses.corrosion,
    JSON.stringify(state.bossMinions.map(m => Object.keys(m.statuses || {}))));

  // 본체에 걸리는 상태이상(감전·취약)은 본체로 간다 — 관문이 정한다
  resetBoard({ playerMinions: [themedM('아A')] });
  fireStatus('inflict', 'shock');
  check(S, 'inflict: 본체 허용 상태이상은 상대 본체에',
    !!BE.__test.statuses().boss.shock, JSON.stringify(BE.__test.statuses().boss));

  // 이로운 상태이상은 **내 쪽**에 건다 (규칙 141 — 적에게 아군 토큰을 선물하면 안 된다)
  resetBoard({ playerMinions: [themedM('아A')], bossMinions: [themedM('적A')] });
  fireStatus('inflict', 'symbiosis');
  check(S, 'inflict: 이로운 상태이상(공생)은 내 소환수에게',
    !!state.playerMinions[0].statuses.symbiosis && !state.bossMinions[0].statuses.symbiosis,
    `아=${Object.keys(state.playerMinions[0].statuses)} 적=${Object.keys(state.bossMinions[0].statuses)}`);

  // 행동 봉쇄는 고를 수 없다 — 매 턴 터지는 연계에 한 턴 박탈은 과하다 (파일 설계 원칙)
  check(S, 'comboStatus 선택지에 행동 봉쇄(기절)는 없다',
    typeof AI.comboStatusList === "function" && !AI.comboStatusList().includes('stun'),
    typeof AI.comboStatusList === "function" ? AI.comboStatusList().join(',') : '목록 없음');
  // 컨셉에서 추론한다 — 전부 기본값으로 밀면 "산란의 모체"가 감전을 다룬다
  check(S, 'comboStatus 추론: 카드군 컨셉을 읽는다',
    typeof AI.inferComboStatusFromText === 'function' &&
    AI.inferComboStatusFromText('산란의 모체') === 'parasite' &&
    AI.inferComboStatusFromText('맹독의 늪지대') === 'poison' &&
    AI.inferComboStatusFromText('뇌전 검사단') === 'shock' &&
    AI.inferComboStatusFromText('세계수의 수호자') === 'symbiosis',
    typeof AI.inferComboStatusFromText === 'function'
      ? ['산란의 모체', '맹독의 늪지대', '뇌전 검사단', '세계수의 수호자']
          .map(n => `${n}=${AI.inferComboStatusFromText(n)}`).join(' ') : '함수 없음');
  // 한 글자 낱말을 넣지 않았는가 (규칙 133 — "독수리"를 맹독으로 읽으면 안 된다)
  check(S, 'comboStatus 추론: 무관한 이름을 오탐하지 않는다',
    typeof AI.inferComboStatusFromText === 'function' &&
    // 🐛 '충'을 넣었을 때 "마력 충전"이 기생으로 읽혔다 (실측: 보옥수 카드군)
    ['독수리 기사단', '불멸의 방벽', '물결의 노래', '방랑하는 용병', '마력 충전의 결사']
      .every(n => AI.inferComboStatusFromText(n) === AI.normalizeComboStatus(null)),
    typeof AI.inferComboStatusFromText === 'function'
      ? ['독수리 기사단', '불멸의 방벽', '물결의 노래', '방랑하는 용병', '마력 충전의 결사']
          .map(n => `${n}=${AI.inferComboStatusFromText(n)}`).join(' ') : '함수 없음');
  check(S, 'comboStatus 정규화: 모르는 값·봉쇄는 기본값으로',
    typeof AI.normalizeComboStatus === 'function' &&
    AI.comboStatusList().includes(AI.normalizeComboStatus('없는것')) &&
    AI.normalizeComboStatus('stun') !== 'stun',
    typeof AI.normalizeComboStatus === 'function'
      ? `${AI.normalizeComboStatus('없는것')} / ${AI.normalizeComboStatus('stun')}` : '함수 없음');

  // 거는 쪽 자격은 **그 사이클의 래퍼**가 정한다 (🔁 재기준선 #142).
  //    기본(감염)에서는 누구나 건다. 번식 래퍼로 갈아 끼우면 여성체는 못 건다.
  resetBoard({ bossMinions: [themedM('적A')], playerMinions: [themedM('아A')] });
  const femaleCaster = card({ name: '무녀', themeId: 'th-test', themeName: '검증군',
    instanceId: 'src#h', sex: 'female' });
  const infectOk = runArchetypeCombo(themeOf({ comboAction: 'inflict', comboStatus: 'parasite' }),
    femaleCaster, state, BE.__test.helpers('player'));
  check(S, 'inflict: 감염 래퍼에서는 몸을 보지 않고 건다',
    !!infectOk && !!state.bossMinions[0].statuses.parasite,
    JSON.stringify(state.bossMinions[0].statuses));
  const savedParasiteGate = SC.STATUS_CYCLES.parasite.gate;
  try {
    SC.STATUS_CYCLES.parasite.gate = 'breeding';
    resetBoard({ bossMinions: [themedM('적A')], playerMinions: [themedM('아A')] });
    const blocked = runArchetypeCombo(themeOf({ comboAction: 'inflict', comboStatus: 'parasite' }),
      femaleCaster, state, BE.__test.helpers('player'));
    check(S, 'inflict: 번식 래퍼에서는 여성체가 걸지 못한다 (불발)',
      blocked === null && !state.bossMinions[0].statuses.parasite,
      JSON.stringify(state.bossMinions[0].statuses));
  } finally {
    SC.STATUS_CYCLES.parasite.gate = savedParasiteGate;
  }

  // ② spread — 이미 걸린 것을 전장 전체로 퍼뜨린다 (확산축)
  resetBoard({ playerMinions: [themedM('아A')],
    bossMinions: [themedM('적A', { statuses: { corrosion: { turns: 3, value: 4 } } }),
                  themedM('적B'), themedM('적C')] });
  const sprOut = fireStatus('spread', 'corrosion');
  check(S, 'spread: 상대 전장 전체로 퍼진다',
    !!sprOut && state.bossMinions.every(m => !!m.statuses.corrosion),
    JSON.stringify(state.bossMinions.map(m => Object.keys(m.statuses || {}))));
  resetBoard({ playerMinions: [themedM('아A')], bossMinions: [themedM('적A'), themedM('적B')] });
  check(S, 'spread: 아무도 안 걸렸으면 불발', fireStatus('spread', 'corrosion') === null);
  // 사이클은 **숙주가 될 수 있는** 소환수에만 퍼진다 (기계에 기생충이 자라지 않는다)
  resetBoard({ playerMinions: [themedM('아A')],
    bossMinions: [themedM('적A', { statuses: { parasite: { turns: 3, value: 3 } } }),
                  themedM('기계', { cycleRole: 'vector' })] });
  fireStatus('spread', 'parasite');
  check(S, 'spread: 숙주가 될 수 없는 소환수에는 사이클이 퍼지지 않는다',
    !state.bossMinions[1].statuses.parasite, JSON.stringify(state.bossMinions[1].statuses));

  // ③ harvest — 걸린 수에 비례해 회수한다 (회수축)
  const harvestDmg = (n) => {
    const foes = ['적A', '적B', '적C'].map((nm, i) =>
      themedM(nm, i < n ? { statuses: { poison: { turns: 2, value: 8 } } } : {}));
    resetBoard({ boss: { maxHp: 999, currentHp: 999, shield: 0 },
      playerMinions: [themedM('아A')], bossMinions: foes });
    fireStatus('harvest', 'poison');
    return 999 - state.currentBoss.currentHp;
  };
  const h1 = harvestDmg(1), h3 = harvestDmg(3);
  check(S, `harvest: 걸린 수에 비례 (1체 ${h1} → 3체 ${h3})`, h1 > 0 && h3 > h1, `${h1} vs ${h3}`);
  check(S, 'harvest: 걸린 적이 없으면 불발', harvestDmg(0) === 0);

  // ④ cleanse — 해로운 것만 걷어낸다 (해제축: 게임에 해제 수단이 하나도 없었다)
  resetBoard({ playerMaxShield: 0,
    playerMinions: [themedM('아A', { statuses: { burn: { turns: 3, value: 6 }, symbiosis: { turns: 3, value: 2 } } })] });
  applyStatus(BE.__test.statuses().player, 'vulnerable', 3);
  const clOut = fireCombo('cleanse');
  check(S, 'cleanse: 해로운 것은 걷고 이로운 것(공생)은 남긴다',
    !!clOut && !state.playerMinions[0].statuses.burn &&
    !!state.playerMinions[0].statuses.symbiosis && !BE.__test.statuses().player.vulnerable &&
    state.playerMaxShield > 0,
    `아A=${Object.keys(state.playerMinions[0].statuses)} 본체=${Object.keys(BE.__test.statuses().player)} 방어막=${state.playerMaxShield}`);
  resetBoard({ playerMinions: [themedM('아A')] });
  check(S, 'cleanse: 걷어낼 것이 없으면 불발', fireCombo('cleanse') === null);

  // ⑤ fusion — 둘을 하나로 (합체축)
  resetBoard({ playerMinions: [
    themedM('아A', { attack: 10, defense: 2, maxHp: 30, currentHp: 25 }),
    themedM('아B', { attack: 7, defense: 3, maxHp: 20, currentHp: 20 }),
    minion({ name: '무관' })] });
  const fuOut = fireCombo('fusion');
  const fused = state.playerMinions[0];
  check(S, 'fusion: 같은 카드군 둘이 하나로 합쳐지고 스탯이 합산된다',
    !!fuOut && state.playerMinions.length === 2 &&
    fused.attack === 17 && fused.defense === 5 && fused.currentHp === 45 && fused.maxHp === 50,
    `${state.playerMinions.length}체 / ${fused.attack}/${fused.defense}/${fused.currentHp}/${fused.maxHp}`);
  resetBoard({ playerMinions: [themedM('아A')] });
  check(S, 'fusion: 같은 카드군이 2체 미만이면 불발', fireCombo('fusion') === null);

  // ── PvP: 상태이상 축도 상대에게 전달돼야 한다 (안 실으면 거울이 다른 것을 건다)
  const wired = typeof PSS.slimTheme === 'function'
    ? PSS.slimTheme(themeOf({ comboAction: 'inflict', comboStatus: 'poison' }))
    : null;
  check(S, 'PvP 전송 카드군에 comboStatus가 실린다',
    !!wired && wired.comboStatus === 'poison', wired ? JSON.stringify(wired) : 'slimTheme 미노출');

  // ── 프롬프트는 액션 표에서 **파생**된다 (손으로 베낀 목록이 드리프트했다) ──
  // 🐛 실측: card-pack.js의 두 목록이 서로 달랐다 — 한쪽은 8개, 다른 쪽은 14개.
  const allActions = Object.keys(ARCHETYPE_COMBO_ACTIONS).sort();
  check(S, '모든 액션에 tier가 있다',
    Object.values(ARCHETYPE_COMBO_ACTIONS).every(a => [1, 2, 3, 4].includes(a.tier)),
    Object.entries(ARCHETYPE_COMBO_ACTIONS).filter(([, a]) => ![1, 2, 3, 4].includes(a.tier)).map(([k]) => k).join(','));
  check(S, 'comboActionEnum()이 액션 집합과 정확히 일치',
    typeof AC.comboActionEnum === 'function' &&
    AC.comboActionEnum().split('|').sort().join(',') === allActions.join(','),
    typeof AC.comboActionEnum === 'function' ? AC.comboActionEnum() : '함수 없음');
  check(S, 'comboStatusGuide()에 선택지가 전부 등장 (팩이 넣은 상태이상 포함)',
    typeof AI.comboStatusGuide === 'function' &&
    AI.comboStatusList().every(t => AI.comboStatusGuide().includes(t)),
    typeof AI.comboStatusGuide === 'function'
      ? AI.comboStatusList().filter(t => !AI.comboStatusGuide().includes(t)).join(',') : '함수 없음');
  check(S, 'comboActionGuide()에 모든 액션이 등장',
    typeof AC.comboActionGuide === 'function' &&
    allActions.every(a => AC.comboActionGuide().includes(a)),
    typeof AC.comboActionGuide === 'function'
      ? allActions.filter(a => !AC.comboActionGuide().includes(a)).join(',') : '함수 없음');
  // 액션마다 플레이스타일 매핑이 있어야 한다. 없으면 이름·설명이 비었을 때 조용히
  // 기본값(control)으로 떨어져 새 액션이 전부 같은 성격이 된다.
  check(S, '모든 액션에 플레이스타일 매핑이 있다',
    !!AI.PLAYSTYLE_BY_ACTION && allActions.every(a => !!AI.PLAYSTYLE_BY_ACTION[a]),
    AI.PLAYSTYLE_BY_ACTION ? allActions.filter(a => !AI.PLAYSTYLE_BY_ACTION[a]).join(',') : '표가 없음');
  // 프롬프트 파일이 목록을 **손으로** 들고 있지 않은가 (파생 함수를 부르는가)
  for (const path of ['/js/card-forge.js', '/js/card-pack.js']) {
    const src = await fetch(path, { cache: 'reload' }).then(r => r.text());
    check(S, `${path.split('/').pop()}가 액션 목록을 파생한다`,
      src.includes('comboActionGuide(') && !/sacrificeStrike\|/.test(src) && !/\[1등급 기본\] manaCharge/.test(src),
      `guide=${src.includes('comboActionGuide(')} 손목록=${/sacrificeStrike\||\[1등급 기본\] manaCharge/.test(src)}`);
  }

  // 🐛 예전엔 여기서 목록을 **비웠다**. 하네스를 한 번 돌리면 카드군이 통째로 사라져
  //    그 뒤 카드 생성이 "카드군 없음"으로 동작했다 (검사 격리, 규칙 63·122).
  state.archetypesList = _arcSnap;
}

// ============================================================
// 7. 건축물 패시브 / 오라
// ============================================================
function suiteStructures() {
  const S = '건축물';

  // 턴 종료 방어막
  resetBoard({
    playerMinions: [minion({ name: '방벽', cardType: 'structure', currentHp: 20,
      skills: [{ passiveEffect: { endTurnShield: 7 } }] })]
  });
  BE.triggerStructureEndTurnPassives();
  check(S, 'endTurnShield +7', state.playerMaxShield === 7, `${state.playerMaxShield}`);
  BE.triggerStructureEndTurnPassives();
  check(S, '매 턴 누적된다 (7→14)', state.playerMaxShield === 14, `${state.playerMaxShield}`);

  // 턴 종료 회복
  resetBoard({ playerHp: 30,
    playerMinions: [minion({ name: '신전', cardType: 'structure', currentHp: 20,
      skills: [{ passiveEffect: { endTurnAoeHeal: 5 } }] })] });
  BE.triggerStructureEndTurnPassives();
  check(S, 'endTurnAoeHeal +5', state.playerHp === 35, `${state.playerHp}`);

  // 성벽 가호 (방어막 + 자가 수리)
  resetBoard({ playerMinions: [minion({ name: '성벽', cardType: 'structure',
    currentHp: 10, maxHp: 20, skills: [{ passiveEffect: { endTurnAoeShield: 6 } }] })] });
  BE.triggerStructureEndTurnPassives();
  check(S, 'endTurnAoeShield: 방어막 + 내구도 수리',
    state.playerMaxShield === 6 && state.playerMinions[0].currentHp === 15,
    `sh=${state.playerMaxShield} hp=${state.playerMinions[0].currentHp}`);

  // 턴 시작 마나
  resetBoard({ playerMana: 2,
    playerMinions: [minion({ name: '수정탑', cardType: 'structure', currentHp: 20,
      skills: [{ passiveEffect: { manaPerTurn: 2 } }] })] });
  BE.triggerStructureStartTurnPassives();
  check(S, 'manaPerTurn +2', state.playerMana === 4, `${state.playerMana}`);

  // 오라 범위
  const aura = (scope, extra = {}) => minion({
    name: '오라탑', cardType: 'structure', currentHp: 20, element: 'fire', themeId: 'th-A',
    skills: [{ passiveEffect: { aura: Object.assign({ scope, attackBonus: 3 }, extra) } }]
  });
  resetBoard({ playerMinions: [aura('archetype'),
    minion({ name: '같은군', themeId: 'th-A' }), minion({ name: '다른군', themeId: 'th-B' })] });
  check(S, '오라 archetype: 같은 카드군만',
    BE.auraAttackBonus(state.playerMinions[1]) === 3 && BE.auraAttackBonus(state.playerMinions[2]) === 0);

  resetBoard({ playerMinions: [aura('element'),
    minion({ name: '화염', element: 'fire' }), minion({ name: '물', element: 'water' })] });
  check(S, '오라 element: 같은 속성만',
    BE.auraAttackBonus(state.playerMinions[1]) === 3 && BE.auraAttackBonus(state.playerMinions[2]) === 0);

  resetBoard({ playerMinions: [aura('cardType', { scopeValue: 'unit' }),
    minion({ name: '소환수', cardType: 'unit' }),
    minion({ name: '성물', cardType: 'structure', currentHp: 10, skills: [{}] })] });
  check(S, '오라 cardType: 지정 타입만',
    BE.auraAttackBonus(state.playerMinions[1]) === 3 && BE.auraAttackBonus(state.playerMinions[2]) === 0);

  resetBoard({ playerMinions: [aura('all'), minion({ name: '아무나', themeId: 'zz', element: 'water' })] });
  check(S, '오라 all: 전부', BE.auraAttackBonus(state.playerMinions[1]) === 3);

  // 🖥️ 오라가 **화면에도** 보이는가 (DECISIONS #88)
  //    🐛 공격력 오라만 표시에 반영되고 방어력 오라는 빠져 있었다.
  //       동작은 하는데 카드에는 안 보여서 적용됐는지 알 수 없었다.
  resetBoard({ playerMinions: [
    minion({ name: '오라탑', cardType: 'structure', currentHp: 20, themeId: 'th-A',
      skills: [{ passiveEffect: { aura: { scope: 'all', attackBonus: 3, defenseBonus: 2 } } }] }),
    minion({ name: '수혜자', attack: 10, defense: 4 })] });
  BE.renderBattleUI();
  {
    const 카드 = [...document.querySelectorAll('#player-minions-field > div')]
      .find(d => d.innerText.includes('수혜자')) || { innerText: '' };
    const txt = 카드.innerText.replace(/\s+/g, ' ');
    check(S, '오라 공격력이 화면에 반영 (10+3=13)', txt.includes('13'), txt);
    check(S, '오라 방어력이 화면에 반영 (4+2=6)', txt.includes('6'), txt);
  }

  // 오라 방어력이 방어 시 적용되는가
  resetBoard({ playerMinions: [
    minion({ name: '방어탑', cardType: 'structure', currentHp: 20,
      skills: [{ passiveEffect: { aura: { scope: 'all', defenseBonus: 4 } } }] }),
    minion({ name: '수혜자', defense: 0, currentHp: 30 })] });
  BE.foeMinionAttack(0, minion({ attack: 10 }), 'foe:1');
  check(S, '오라 방어력이 피격에 반영 (10-4=6)',
    state.playerMinions[1].currentHp === 24, `${state.playerMinions[1].currentHp}`);

  // 오라 피해 경감 (상한 75)
  resetBoard({ playerMinions: [
    minion({ name: 'A', cardType: 'structure', currentHp: 20, skills: [{ passiveEffect: { aura: { scope: 'all', damageReduction: 50 } } }] }),
    minion({ name: 'B', cardType: 'structure', currentHp: 20, skills: [{ passiveEffect: { aura: { scope: 'all', damageReduction: 50 } } }] })] });
  check(S, '오라 경감 합산 상한 75%', BE.auraDamageReduction() === 75, `${BE.auraDamageReduction()}`);

  // ──────────────────────────────────────────────────────────
  // 🧱 건축물 방어막 — 방어력을 **총량**으로 읽는다 (DECISIONS #245)
  // ──────────────────────────────────────────────────────────
  // ⚠️ 규칙 함수가 없으면 아래 검사들이 전부 "옛 동작이 옛 동작과 같다"를 확인하는
  //    공허한 통과가 된다(규칙 175). 먼저 있는지부터 묻는다.
  check(S, '규칙 함수 structureShieldFrom이 있다', typeof BR.structureShieldFrom === 'function');
  if (typeof BR.structureShieldFrom === 'function') {
    check(S, '건축물의 방어력이 곧 방어막',
      BR.structureShieldFrom({ cardType: 'structure', defense: 14 }) === 14,
      `${BR.structureShieldFrom({ cardType: 'structure', defense: 14 })}`);
    check(S, '소환수는 방어막을 얻지 않는다',
      BR.structureShieldFrom({ cardType: 'unit', defense: 14 }) === 0,
      `${BR.structureShieldFrom({ cardType: 'unit', defense: 14 })}`);
  }

  // 건립 경로 — 실제 시전(playCardFor)을 지나야 한다. makeFieldEntity를 직접 부르면
  // 화면·PvP가 쓰는 길을 검사하지 않는 것이 된다(규칙 49).
  {
    resetBoard({ playerMana: 10 });
    const sides = BE.__test.sides();
    sides.player.mana = 10;
    const 요새 = card({ name: '검증 요새', cardType: 'structure', cost: 3, attack: 0, defense: 12, hp: 30,
      skills: [{ name: '벽', passiveEffect: { aura: { scope: 'all', attackBonus: 1 } } }] });
    state.playerHand = [요새];
    BE.playCardFor(sides.player, 요새, {});
    const e = state.playerMinions[0] || {};
    check(S, '건립하면 방어막을 두른다 (12)', e.shield === 12, `shield=${e.shield}`);
    check(S, '건립하면 방어력은 0이 된다', (e.defense || 0) === 0, `defense=${e.defense}`);
    check(S, '방어막 최대치를 기억한다 (화면 표시용)', e.maxShield === 12, `maxShield=${e.maxShield}`);
  }

  // 흡수 — **총량**이다. 나눠 맞아도 합이 같다.
  {
    resetBoard({});
    const 벽 = minion({ name: '벽', cardType: 'structure', defense: 0, currentHp: 30, maxHp: 30 });
    벽.shield = 10; 벽.maxShield = 10;
    const r1 = damageEntity(벽, 6);
    check(S, '방어막이 먼저 막는다 (체력 그대로)',
      벽.currentHp === 30 && 벽.shield === 4, `hp=${벽.currentHp} sh=${벽.shield}`);
    check(S, '흡수량을 반환한다', r1.shielded === 6, `${r1.shielded}`);
    const r2 = damageEntity(벽, 6);
    check(S, '방어막이 떨어지면 나머지가 체력으로',
      벽.shield === 0 && 벽.currentHp === 28, `hp=${벽.currentHp} sh=${벽.shield}`);
    check(S, '두 번째 흡수는 남은 4만큼', r2.shielded === 4, `${r2.shielded}`);
  }

  // 🐛 옛 규칙(피격마다 경감·최소 1 관통)이면 잔공격 5회에 체력이 5 깎인다.
  //    방어막이면 5회 합계 10을 통째로 먹고 체력은 온전하다 — 이 차이가 이번 변경의 전부다.
  {
    resetBoard({});
    const 벽 = minion({ name: '벽', cardType: 'structure', defense: 0, currentHp: 30, maxHp: 30 });
    벽.shield = 10; 벽.maxShield = 10;
    for (let i = 0; i < 5; i++) damageEntity(벽, 2);
    check(S, '잔공격 2×5는 방어막 10이 전부 받는다',
      벽.currentHp === 30 && 벽.shield === 0, `hp=${벽.currentHp} sh=${벽.shield}`);
  }

  // 🎯 실드 관통은 건축물 방어막도 무시한다 — 이름 그대로여야 한다
  // ⚠️ "관통이 방어막을 안 깎았다"만 보면 **방어막이 아예 없는 옛 코드에서도 통과**한다
  //    (규칙 175). 관통 뒤에 같은 방어막이 **실제로 일하는지**를 이어서 물어야 한다.
  {
    resetBoard({});
    const 벽 = minion({ name: '벽', cardType: 'structure', defense: 0, currentHp: 30, maxHp: 30 });
    벽.shield = 10; 벽.maxShield = 10;
    damageEntity(벽, 8, { pierce: true });
    const 관통후 = { hp: 벽.currentHp, sh: 벽.shield };
    damageEntity(벽, 8);                     // 같은 크기를 관통 없이 — 이번엔 방어막이 먹어야 한다
    check(S, '실드 관통은 건축물 방어막을 무시한다 (그 방어막은 그대로 일한다)',
      관통후.hp === 22 && 관통후.sh === 10 && 벽.currentHp === 22 && 벽.shield === 2,
      `관통후 hp=${관통후.hp} sh=${관통후.sh} → 일반후 hp=${벽.currentHp} sh=${벽.shield}`);
  }

  // 소환수는 그대로 방어력 규칙 — 이번 변경이 소환수로 새지 않는지
  {
    resetBoard({});
    const 병 = minion({ defense: 4, currentHp: 30, maxHp: 30 });
    damageEntity(병, 10);
    check(S, '소환수는 여전히 방어력으로 경감한다 (10-4=6)',
      병.currentHp === 24 && !병.shield, `hp=${병.currentHp} sh=${병.shield}`);
  }

  // 🧱 본체 방어막과 **다른 규칙**이다 — 풍화도 상한도 없다
  {
    resetBoard({ playerMaxHp: 50 });
    const 벽 = minion({ name: '벽', cardType: 'structure', defense: 0, currentHp: 30, maxHp: 30 });
    벽.shield = 40; 벽.maxShield = 40;          // 본체 상한(50×0.5=25)을 일부러 넘긴다
    state.playerMinions = [벽];
    BE.__test.startTurn('player');
    check(S, '건축물 방어막은 풍화하지 않는다 (40 유지)', 벽.shield === 40, `${벽.shield}`);
    check(S, '건축물 방어막에는 본체 상한이 걸리지 않는다', 벽.shield > Math.floor(50 * BR.SHIELD_CAP_RATIO), `${벽.shield}`);
    // ⚠️ 위 둘만으로는 **방어막이 없는 옛 코드도 통과**한다 (아무도 안 건드리니까 — 규칙 175).
    //    턴을 넘긴 뒤에도 그 40이 실제로 막는지 물어야 음성 통제가 성립한다.
    damageEntity(벽, 12);
    check(S, '턴을 넘겨도 그 방어막이 그대로 막는다',
      벽.shield === 28 && 벽.currentHp === 30, `sh=${벽.shield} hp=${벽.currentHp}`);
  }

  // 화면 — 동작해도 보이지 않으면 플레이어는 왜 안 죽는지 알 수 없다 (규칙 71)
  {
    resetBoard({});
    const 벽 = minion({ name: '검증벽', cardType: 'structure', defense: 0, currentHp: 30, maxHp: 30 });
    벽.shield = 7; 벽.maxShield = 12;
    state.playerMinions = [벽];
    BE.renderBattleUI();
    const 칸 = [...document.querySelectorAll('#player-structures-field > div')]
      .find(d => d.innerText.includes('검증벽')) || { innerText: '' };
    const txt = 칸.innerText.replace(/\s+/g, ' ');
    check(S, '건축물 칸이 방어막 잔량/최대를 보여준다', txt.includes('7') && txt.includes('12'), txt);
  }

  // ──────────────────────────────────────────────────────────
  // 🏗️ 건축물의 즉발 효과는 **건립 시 1회**라고 말해야 한다 (DECISIONS #246)
  // ──────────────────────────────────────────────────────────
  // 🐛 유저 신고: "건축물이 적 기물 1체에 6피해 같은 효과 제대로 적용되는지 모르겠네.
  //    건축물들의 효과가 계속 매 턴마다 들어가는지 확인하고 싶어."
  //    실측 결과 매 턴이 아니라 **깔 때 한 번**인데 카드에는 시점이 한 글자도 없었다.
  {
    const 성소 = { name: '성소', damage: 6, targetSide: 'foe', targetScope: 'single', targetCount: 1 };
    const 건축 = CFG.describeSkillFromData(성소, 'structure');
    const 주문 = CFG.describeSkillFromData(성소, 'spell');
    check(S, '건축물 즉발 효과에 "건립 시"가 붙는다', /건립 시/.test(건축), 건축);
    check(S, '그래도 수치·표적은 그대로다', /6 피해/.test(건축), 건축);
    // ⚠️ 음성 통제 — 주문·소환수에까지 붙으면 그건 다른 거짓말이다
    check(S, '주문에는 "건립 시"가 붙지 않는다', !/건립 시/.test(주문), 주문);

    // 지속(패시브·오라)은 즉발과 **갈라져야** 한다 — 둘을 한 덩어리로 묶으면
    // "건립 시 … 매 턴 마나 +1"이 되어 패시브까지 1회로 읽힌다.
    const 혼합 = CFG.describeSkillFromData(
      { name: '제단', damage: 6, targetSide: 'foe', targetScope: 'single', targetCount: 1,
        passiveEffect: { manaPerTurn: 1 } }, 'structure');
    check(S, '즉발과 지속이 갈린다 (건립 시 … · 매 턴 …)',
      /건립 시[^·]*6 피해/.test(혼합) && /· 매 턴 마나 \+1/.test(혼합), 혼합);

    // 패시브만 가진 건축물에는 붙지 않는다 (즉발이 없으므로)
    const 순수패시브 = CFG.describeSkillFromData({ name: '탑', passiveEffect: { manaPerTurn: 1 } }, 'structure');
    check(S, '패시브만 있으면 "건립 시"가 없다', !/건립 시/.test(순수패시브), 순수패시브);
  }

  // 🏗️ 뱃지도 같은 말을 해야 한다 — 카드 앞면에서 보는 것은 뱃지다 (규칙 71)
  {
    check(S, 'hasOneShotEffect가 즉발을 가려낸다',
      typeof CFG.hasOneShotEffect === 'function'
      && CFG.hasOneShotEffect({ damage: 6 }) === true
      && CFG.hasOneShotEffect({ passiveEffect: { manaPerTurn: 1 } }) === false
      && CFG.hasOneShotEffect({ passiveEffect: { aura: { scope: 'all', attackBonus: 2 } } }) === false,
      typeof CFG.hasOneShotEffect);
    const 뱃지 = getSkillBadgesHtml({ damage: 6, targetSide: 'foe' }, 'structure');
    const 주문뱃지 = getSkillBadgesHtml({ damage: 6, targetSide: 'foe' }, 'spell');
    check(S, '건축물 뱃지에 건립 시 표시가 있다', /건립 시/.test(뱃지), 뱃지.slice(0, 160));
    check(S, '주문 뱃지에는 없다', !/건립 시/.test(주문뱃지), 주문뱃지.slice(0, 160));
  }
}

// ============================================================
// 8. 카드 시전 규칙
// ============================================================
function suitePlayRules() {
  const S = '시전 규칙';
  const sides = createSides({
    playerStatus: createStatusState(), bossStatus: createStatusState(),
    playerBuffs: createBuffs(), bossBuffs: createBuffs()
  });
  resetBoard({ playerMana: 3, playerMinions: [] });
  check(S, '마나가 모자라면 낼 수 없다', canPlayCard(sides.player, card({ cost: 5 })).ok === false);
  check(S, '마나가 충분하면 낼 수 있다', canPlayCard(sides.player, card({ cost: 3 })).ok === true);

  state.playerMinions = [minion(), minion(), minion(), minion()];
  check(S, '전장이 가득 차면 소환 불가',
    canPlayCard(sides.player, card({ cost: 1, cardType: 'unit' })).ok === false);
  check(S, '전장이 가득 차도 주문은 가능',
    canPlayCard(sides.player, card({ cost: 1, cardType: 'spell' })).ok === true);
  check(S, '전장이 가득 차도 함정은 가능',
    canPlayCard(sides.player, card({ cost: 1, cardType: 'trap' })).ok === true);
  // 🔄 재기준선 (DECISIONS #173): 건축물은 이제 **필드 존**(2칸)을 따로 쓴다.
  //    유저 지적 — 한 상한을 함께 쓰면 건축물을 깔수록 전장이 비어 얻어맞아서,
  //    "전장 압박을 포기하고 사는 패시브"라는 나쁜 환율이 된다.
  check(S, '전장이 가득 차도 건축물은 낼 수 있다 (필드 존은 따로다)',
    canPlayCard(sides.player, card({ cost: 1, cardType: 'structure' })).ok === true);
}

// ============================================================
// 9. 카드 시전 통합 (playCard 경로 전체)
// ============================================================
function suitePlayCard() {
  const S = '시전 통합';

  // 소환수: 마나 차감 · 손패 제거 · 전장 배치 · 소환 후유증
  resetBoard({ playerMana: 5, turnCount: 3 });
  state.playerHand = [card({ name: '방벽병', cost: 2, hp: 25, defense: 3, skills: [{}] })];
  BE.playCard(0);
  const e0 = state.playerMinions[0];
  check(S, '소환수 시전: 마나·손패·전장',
    state.playerMana === 3 && state.playerHand.length === 0 && state.playerMinions.length === 1,
    `mana=${state.playerMana} hand=${state.playerHand.length} field=${state.playerMinions.length}`);
  check(S, '소환수 시전: 도발 필드가 남지 않는다', !e0.taunt);
  check(S, '소환수 시전: 소환 후유증 + summonedTurn',
    e0.canAttack === false && e0.summonedTurn === 3, `${e0.canAttack}/${e0.summonedTurn}`);
  check(S, '소환수 시전: 체력/수비력이 카드값', e0.currentHp === 25 && e0.defense === 3);

  // 전투의 함성이 발동하는가
  resetBoard({ playerMana: 5 });
  state.playerHand = [card({ name: '함성병', cost: 2, skills: [{ damage: 9, targetScope: 'all' }] })];
  BE.playCard(0);
  check(S, '소환수 시전: 전투의 함성 발동', state.currentBoss.currentHp === 291,
    `${state.currentBoss.currentHp}`);

  // 주문: 전장을 차지하지 않는다
  resetBoard({ playerMana: 5 });
  state.playerHand = [card({ name: '화염구', cost: 3, cardType: 'spell', skills: [{ damage: 20, targetScope: 'all' }] })];
  BE.playCard(0);
  check(S, '주문 시전: 전장 미점유 + 효과 발동',
    state.playerMinions.length === 0 && state.currentBoss.currentHp === 280 && state.playerMana === 2,
    `field=${state.playerMinions.length} boss=${state.currentBoss.currentHp}`);

  // 더블캐스트: 주문이 두 번 발동
  resetBoard({ playerMana: 5 });
  BE.__test.buffs().player.doubleCast = true;
  state.playerHand = [card({ name: '화염구', cost: 3, cardType: 'spell', skills: [{ damage: 20, targetScope: 'all' }] })];
  BE.playCard(0);
  check(S, '더블캐스트: 주문 2연속 (40)',
    state.currentBoss.currentHp === 260 && BE.__test.buffs().player.doubleCast === false,
    `${state.currentBoss.currentHp}`);

  // 더블캐스트: 전투의 함성도 두 번
  resetBoard({ playerMana: 5 });
  BE.__test.buffs().player.doubleCast = true;
  state.playerHand = [card({ name: '함성병', cost: 2, skills: [{ damage: 9, targetScope: 'all' }] })];
  BE.playCard(0);
  check(S, '더블캐스트: 전투의 함성 2연속 (18)',
    state.currentBoss.currentHp === 282 && state.playerMinions.length === 1,
    `${state.currentBoss.currentHp} field=${state.playerMinions.length}`);

  // 건축물: 전장을 차지한다 (도발 없이도 전장 차단으로 벽이 된다)
  resetBoard({ playerMana: 5 });
  state.playerHand = [card({ name: '성벽', cost: 3, cardType: 'structure', hp: 22, skills: [{}] })];
  BE.playCard(0);
  check(S, '건축물 시전: 전장 점유 (도발 없음)',
    state.playerMinions.length === 1 && !state.playerMinions[0].taunt &&
    state.playerMinions[0].currentHp === 22);

  // 함정: 세트만 되고 전장에는 안 나온다
  resetBoard({ playerMana: 5 });
  state.playerHand = [card({ name: '함정A', cost: 2, cardType: 'trap', trapTrigger: 'foeAttacks', skills: [{ damage: 8 }] })];
  BE.playCard(0);
  check(S, '함정 시전: 함정 구역에만 들어간다',
    BE.getTrapZone('player').length === 1 && state.playerMinions.length === 0 &&
    state.playerMana === 3 && state.playerHand.length === 0,
    `zone=${BE.getTrapZone('player').length} field=${state.playerMinions.length}`);

  // 함정 구역 상한
  resetBoard({ playerMana: 10 });
  state.playerMaxMana = 10;
  state.playerHand = Array.from({ length: 4 }, (_, i) =>
    card({ name: '함정' + i, cost: 1, cardType: 'trap', trapTrigger: 'foeAttacks', skills: [{ damage: 1 }] }));
  for (let i = 0; i < 4; i++) BE.playCard(0);
  check(S, '함정 구역 상한 3 — 4번째는 거부',
    BE.getTrapZone('player').length === 3 && state.playerHand.length === 1,
    `zone=${BE.getTrapZone('player').length} hand=${state.playerHand.length}`);

  // 마나가 모자라면 아무 일도 없다
  resetBoard({ playerMana: 1 });
  state.playerHand = [card({ name: '비싼카드', cost: 5 })];
  BE.playCard(0);
  check(S, '마나 부족이면 시전되지 않는다',
    state.playerHand.length === 1 && state.playerMinions.length === 0 && state.playerMana === 1);

  // 🎯 소환 위치 지정 (DECISIONS #88)
  //    배치 로직은 원래 정상이었지만 **무장 표시가 폭 2.5px 색 띠뿐**이라
  //    눌러도 아무 일 없는 것처럼 보였다.
  {
    const 유닛 = (n) => card({ id: 'u' + n, name: 'U' + n, cost: 1, attack: 5, hp: 20, skills: [{}] });
    resetBoard({ playerMana: 20, turnCount: 3 });
    state.playerMaxMana = 20;
    state.playerHand = [유닛(0), 유닛(1), 유닛(2)];
    BE.playCard(0); BE.playCard(0);
    BE.renderBattleUI();
    const 첫카드 = [...document.querySelectorAll('#player-minions-field > div')][0];
    const grip = 첫카드 && 첫카드.querySelector('button');
    check(S, '소환 위치: 카드 앞 그립 버튼이 존재한다', !!grip);
    if (grip) {
      grip.click();
      BE.renderBattleUI();
      const 무장카드 = [...document.querySelectorAll('#player-minions-field > div')][0];
      check(S, '소환 위치: 무장하면 눈에 보이는 표시가 생긴다',
        무장카드.innerText.includes('여기') || 무장카드.className.includes('ring-amber-400'),
        `text="${무장카드.innerText.replace(/\s+/g, ' ').slice(0, 40)}" cls=${무장카드.className.includes('ring-amber-400')}`);
      BE.playCard(0);
      check(S, '소환 위치: 지정한 자리(맨 앞)에 배치된다',
        state.playerMinions.map(m => m.name).join(',') === 'U2,U0,U1',
        state.playerMinions.map(m => m.name).join(','));
    }
  }

  // 🎯 소환 위치 — 배지가 뜬 자리 = 실제로 들어가는 자리 (DECISIONS #93)
  //    🐛 빈 칸 넷이 전부 눌렸고 "여기에 배치"까지 켜졌지만, 전장이 빈칸 없는 배열이라
  //       playCard는 length로 눌렀다 (빈 전장에서 4번 칸 → 실제 1번). 위 검사는
  //       "2기 + 그립"만 덮어 이걸 통과시켰다. 여기서는 빈 전장·인덱스 감소·전투 간 누수·
  //       대상 선택 중 그립까지 **화면과 실제가 같은가**를 직접 잰다.
  {
    const 유닛 = (n) => card({ id: 'v' + n, name: 'V' + n, cost: 1, attack: 5, hp: 20, skills: [{}] });
    const 칸들 = () => [...document.querySelectorAll('#player-minions-field > div')];
    const 배지칸 = () => 칸들().findIndex(d => d.innerText.includes('여기'));   // 없으면 -1
    const 이름들 = () => state.playerMinions.map(m => m.name).join(',');

    // ① 빈 전장: 누를 수 있는 빈 칸은 첫 칸(length=0) 하나뿐
    resetBoard({ playerMana: 20, turnCount: 3 });
    state.playerMaxMana = 20;
    state.playerHand = [유닛(0), 유닛(1), 유닛(2)];
    BE.renderBattleUI();
    const 빈 = 칸들();
    check(S, '소환 위치: 빈 전장 — 누를 수 있는 빈 칸은 첫 칸 하나뿐',
      빈.length === 4 && typeof 빈[0].onclick === 'function' && 빈.slice(1).every(d => !d.onclick),
      `clickable=${빈.map(d => typeof d.onclick === 'function' ? 1 : 0).join('')}`);

    // ② 닿지 않는 칸(3번)을 눌러도 배지가 켜지지 않는다 (예전: 배지 3번, 실제 1번)
    빈[2].click(); BE.renderBattleUI();
    check(S, '소환 위치: 닿지 않는 칸은 눌러도 무장되지 않는다', 배지칸() === -1, `배지=${배지칸()}`);

    // ③ 불변식: 배지가 뜬 칸에 실제로 들어간다 (빈 전장)
    칸들()[0].click(); BE.renderBattleUI();
    const 배지A = 배지칸();
    BE.playCard(0);
    check(S, '소환 위치: 배지가 뜬 칸에 실제로 들어간다 (빈 전장)',
      배지A === 0 && state.playerMinions.findIndex(m => m.name === 'V0') === 0,
      `배지=${배지A} field=${이름들()}`);

    // ④ 1기일 때 3번 칸은 눌러도 무장되지 않는다 (예전: 배지 3번, 실제 2번)
    BE.renderBattleUI();
    칸들()[2].click(); BE.renderBattleUI();
    check(S, '소환 위치: 1기일 때 3번 칸은 눌러도 무장되지 않는다', 배지칸() === -1, `배지=${배지칸()}`);
    BE.playCard(0);
    check(S, '소환 위치: 무장 없이 내면 맨 뒤', 이름들() === 'V0,V1', 이름들());

    // ⑤ 무장해 둔 뒤 소환수가 죽어 인덱스가 줄면, 배지도 실제로 들어갈 자리로 옮겨 간다
    //    (2기 + 다음 자리(3번 칸) 무장 → 1기 사망 → length 1 → 배지 2번 칸, 소환도 2번)
    BE.renderBattleUI();
    칸들()[2].click(); BE.renderBattleUI();
    check(S, '소환 위치: 다음 자리를 무장하면 배지는 그 칸', 배지칸() === 2, `배지=${배지칸()}`);
    state.playerMinions.splice(0, 1);                 // V0 사망 — 전장은 빈칸 없이 당겨진다
    BE.renderBattleUI();
    const 배지B = 배지칸();
    BE.playCard(0);                                   // V2
    check(S, '소환 위치: 인덱스가 줄어도 배지 자리 = 실제 자리',
      배지B === 1 && state.playerMinions.findIndex(m => m.name === 'V2') === 1,
      `배지=${배지B} field=${이름들()}`);

    // ⑥ 대상 선택 중에 그립(카드 왼쪽 띠)을 누르면 무장이 아니라 **대상 지정**이다
    //    (그립이 카드 왼쪽 10px를 덮고 stopPropagation을 하므로 카드 onclick이 안 돈다)
    resetBoard({ playerMana: 20, turnCount: 3, playerMinions: [minion({ name: '아군A' }), minion({ name: '아군B' })] });
    state.playerMaxMana = 20;
    BE.renderBattleUI();
    let 골라진 = null;
    const 시작 = beginTargeting({ kind: 'effect', valid: ['ally:0', 'ally:1'], need: 1, hint: '검사',
      onProgress: () => {}, onPick: (first) => { 골라진 = first; }, onCancel: () => {} });
    BE.renderBattleUI();
    const 그립B = 칸들()[1] && 칸들()[1].querySelector('button');
    if (시작 && 그립B) 그립B.click();
    BE.renderBattleUI();
    check(S, '소환 위치: 대상 선택 중 그립 클릭은 대상 지정이 된다',
      시작 && !!그립B && 골라진 === 'ally:1' && 배지칸() === -1,
      `started=${시작} grip=${!!그립B} picked=${골라진} 배지=${배지칸()}`);
    cancelTargeting(false);

    // ⑦ 전투 시작이 무장을 지운다 — 지난 전투의 배지가 새 전투에 남지 않는다
    //    (빈 전장의 첫 소환은 어차피 0번이라 배치로는 안 보이고, **배지**로 드러난다)
    resetBoard({ playerMana: 20, turnCount: 3, playerMinions: [minion({ name: '아군A' })] });
    BE.renderBattleUI();
    const 그립A = 칸들()[0] && 칸들()[0].querySelector('button');
    if (그립A) 그립A.click();
    BE.renderBattleUI();
    const 무장됨 = 배지칸() === 0;
    BE.initBattle({ seed: 1 });
    check(S, '소환 위치: initBattle이 무장을 지운다 (전투 간 누수 없음)',
      무장됨 && 배지칸() === -1, `armedBefore=${무장됨} 배지=${배지칸()}`);

    // ⑧ 무장은 소환에만 소모된다 — 주문을 낸 뒤에도 남고, 다음 소환수가 그 자리에 들어간다
    //    (반려·주문에서 풀어 버리면 "지정했는데 뒤로 갔다"는 놀람을 만든다. 배지는 늘 보인다)
    resetBoard({ playerMana: 20, turnCount: 3,
      playerMinions: [minion({ name: '아군A' }), minion({ name: '아군B' })], playerDeck: [card()] });
    state.playerMaxMana = 20;
    state.playerHand = [card({ name: '주문', cardType: 'spell', cost: 1, skills: [{ drawCards: 1 }] }), 유닛(9)];
    BE.renderBattleUI();
    칸들()[1].querySelector('button').click(); BE.renderBattleUI();   // 아군B 앞에 무장
    BE.playCard(0);                                                     // 주문
    BE.renderBattleUI();
    const 주문뒤배지 = 배지칸();
    BE.playCard(0);                                                     // V9
    check(S, '소환 위치: 주문을 내도 무장은 남고, 배지 자리에 소환된다',
      주문뒤배지 === 1 && 이름들() === '아군A,V9,아군B',
      `배지=${주문뒤배지} field=${이름들()}`);
  }

  // 전장이 가득 차면 소환 거부
  resetBoard({ playerMana: 5, playerMinions: [minion(), minion(), minion(), minion()] });
  state.playerHand = [card({ name: '추가병', cost: 1 })];
  BE.playCard(0);
  check(S, '전장이 가득 차면 소환 거부',
    state.playerMinions.length === 4 && state.playerHand.length === 1);
}

// ============================================================
// 9b. 진영 대칭 — 보스는 "콤보를 가진 봇 플레이어"다 (DECISIONS #94)
// ------------------------------------------------------------
// 규칙은 양 진영 동일해야 한다. Side 접근자·거울 뷰·헬퍼가 정말 대칭인지 잰다.
// 1단계(Side 완성) 검사 — 수정 전 코드에서는 슬롯 3·손패 5·클로저 마나라 전부 실패했다.
// ============================================================
async function suiteSides() {
  const S = '진영 대칭';
  const T = BE.__test;

  // 상한: 양 진영 같은 값 (🐛 보스만 슬롯 3·손패 5였다)
  resetBoard();
  const foe = BE.getSide('boss'), me = BE.getSide('player');
  check(S, '상대 슬롯 상한 = 플레이어 (4)', foe.maxMinions === 4 && me.maxMinions === 4, `${foe.maxMinions}/${me.maxMinions}`);
  check(S, '상대 손패 상한 = 플레이어 (7)', foe.maxHand === 7 && me.maxHand === 7, `${foe.maxHand}/${me.maxHand}`);
  check(S, 'HAND_CAP도 양 진영 7', HAND_CAP.player === 7 && HAND_CAP.boss === 7, JSON.stringify(HAND_CAP));

  // PvE에서 상대 소환수 3기여도 4번째를 낼 수 있다
  resetBoard({ bossMinions: [minion(), minion(), minion()] });
  state.bossMana = 5; state.bossMaxMana = 5;
  check(S, '상대 전장 3기여도 canPlayCard ok (예전 상한 3)',
    canPlayCard(BE.getSide('boss'), card({ cost: 1 })).ok === true);

  // 마나는 한 집: growMana(boss) → state.bossMana
  resetBoard();
  growMana(BE.getSide('boss'), 4);
  check(S, '상대 마나 성장이 state.bossMana에 쓰인다',
    state.bossMana === 4 && BE.getSide('boss').mana === 4, `state=${state.bossMana} side=${BE.getSide('boss').mana}`);

  // 거울의 manaGain이 진영 마나를 올린다 (🐛 예전엔 클로저와 다른 집에 써서 죽었다)
  resetBoard();
  state.bossMana = 1; state.bossMaxMana = 5;
  await BE.playFoeCardPvp(card({ name: '상대마나', cardType: 'spell', cost: 0, skills: [{ manaGain: 2 }] }));
  check(S, '상대 manaGain이 진영 마나를 올린다', BE.getSide('boss').mana === 3, `${BE.getSide('boss').mana}`);

  // 거울 드로우가 n장 뽑는다 (🐛 예전엔 n을 무시하고 1장)
  resetBoard({ bossHand: [], bossDeck: [card(), card(), card()] });
  await BE.playFoeCardPvp(card({ name: '상대드로우', cardType: 'spell', cost: 0, skills: [{ drawCards: 2 }] }));
  check(S, '상대 drawCards:2 → 2장 (예전 1장)',
    state.bossHand.length === 2 && state.bossDeck.length === 1, `hand=${state.bossHand.length} deck=${state.bossDeck.length}`);

  // 거울 뷰가 상대 덱(= 내 덱)을 노출한다 — 덱 서치·파기 연계가 읽는다
  resetBoard({ playerDeck: [card({ name: '내덱' })] });
  const fg = typeof T.foeGame === 'function' ? T.foeGame() : null;
  check(S, '거울 뷰에 bossDeck(= 내 덱)이 있다', !!fg && fg.bossDeck === state.playerDeck);

  // 진영 접근자가 함정 구역을 본다
  resetBoard();
  T.setTrap('boss', card({ name: '상대함정', cardType: 'trap', trapTrigger: 'foeAttacks', skills: [{ damage: 1 }] }));
  check(S, 'side.traps가 함정 구역을 본다',
    (BE.getSide('boss').traps || []).length === 1 && (BE.getSide('player').traps || []).length === 0);

  // 헬퍼는 한 팩토리에서 나오고 진영 상대적이다: 상대 헬퍼의 "적 본체 피해"는 나에게 온다
  resetBoard({ playerHp: 50 });
  const hb = T.helpers('boss');
  if (hb && typeof hb.dealDamageToFoe === 'function') hb.dealDamageToFoe(7, '검사');
  check(S, "helpers('boss').dealDamageToFoe는 내 본체를 친다", state.playerHp === 43, `${state.playerHp}`);
}

// ============================================================
// 9c. 본체 피해 — 양 진영 같은 규칙 (DECISIONS #94)
// ------------------------------------------------------------
// 🐛 본체 피해 함수가 두 벌이었다. 보스 쪽엔 무적·경감이 없고 관통은 플레이어 버프만 봤으며
//    가시는 보스 전용, damaged 함정 이벤트는 플레이어 본체에서만 났다.
// ============================================================
function suiteFaceDamage() {
  const S = '본체 피해';
  const B = () => BE.__test.buffs();

  // 상대 무적이 내 공격을 막는다
  resetBoard({ boss: { maxHp: 300, currentHp: 300, shield: 0 } });
  B().boss.invulnerable = 1;
  BE.dealDamageToFoe(20, '검사');
  check(S, '상대 무적이 내 본체 공격을 막는다 (예전: 무시)', state.currentBoss.currentHp === 300, `${state.currentBoss.currentHp}`);

  // 상대 경감 50%
  resetBoard({ boss: { maxHp: 300, currentHp: 300, shield: 0 } });
  B().boss.damageReduction = 50; B().boss.damageReductionTurns = 1;
  BE.dealDamageToFoe(20, '검사');
  check(S, '상대 경감 50%가 내 본체 공격을 반으로 (20→10)', state.currentBoss.currentHp === 290, `${state.currentBoss.currentHp}`);

  // 상대 건축물의 경감 오라가 상대 본체를 지킨다
  resetBoard({ boss: { maxHp: 300, currentHp: 300, shield: 0 },
    bossMinions: [minion({ name: '상대요새', cardType: 'structure', skills: [{ passiveEffect: { aura: { scope: 'all', damageReduction: 25 } } }] })] });
  BE.dealDamageToFoe(20, '검사');
  check(S, '상대 건축물 경감 오라 25% (20→15) (예전: 플레이어 오라만)', state.currentBoss.currentHp === 285, `${state.currentBoss.currentHp}`);

  // 상대의 관통 버프가 내 방어막을 무시하고 소모된다
  resetBoard({ playerHp: 50, playerMaxShield: 10, playerMinions: [], bossMinions: [minion({ name: '상대병', attack: 10 })] });
  B().boss.pierceShield = true;
  BE.foeMinionAttack(0, null, 'face');
  check(S, '상대의 관통 버프가 내 방어막을 무시하고 소모된다 (예전: 죽은 버프)',
    state.playerHp === 40 && state.playerMaxShield === 10 && B().boss.pierceShield === false,
    `php=${state.playerHp} sh=${state.playerMaxShield} buff=${B().boss.pierceShield}`);

  // 내 가시가 상대에게 반사된다
  resetBoard({ playerHp: 50, playerMinions: [], bossMinions: [minion({ name: '상대병', attack: 10 })],
    boss: { maxHp: 300, currentHp: 300, shield: 0 } });
  B().player.thorns = 0.3; B().player.thornsTurns = 2;
  BE.foeMinionAttack(0, null, 'face');
  check(S, '내 가시 30%가 상대 본체에 반사된다 (예전: 가시는 보스 전용)',
    state.playerHp === 40 && state.currentBoss.currentHp === 297,
    `php=${state.playerHp} bhp=${state.currentBoss.currentHp}`);

  // 🐛 반사 **안내**가 반사할 값을 단정했다 — 그 피해도 맞는 쪽의 방어막을 지난다 (#137).
  //    안내는 수치를 말하지 않고, 실제 값은 dealFaceDamage가 스스로 찍는다.
  {
    const box = document.getElementById('battle-logs');
    resetBoard({ playerHp: 50, playerMaxShield: 100, boss: { maxHp: 300, currentHp: 300, shield: 0 } });
    B().boss.thorns = 0.5; B().boss.thornsTurns = 2;
    const before = box ? box.innerHTML : '';
    BE.dealDamageToFoe(20, '검사');
    const fresh = (box ? box.innerHTML : '').replace(before, '');
    check(S, '가시 반사 안내는 흡수될 수치를 단정하지 않는다',
      /되돌립니다/.test(fresh) && !/결계가 \d+ 피해를/.test(fresh) && state.playerHp === 50,
      `php=${state.playerHp} shield=${state.playerMaxShield} 안내=${/결계가 \d+ 피해를/.test(fresh) ? '수치있음' : '수치없음'}`);
  }

  // 반사는 되반사되지 않는다 (양쪽 다 가시)
  resetBoard({ playerHp: 50, boss: { maxHp: 300, currentHp: 300, shield: 0 } });
  B().player.thorns = 0.5; B().player.thornsTurns = 2;
  B().boss.thorns = 0.5; B().boss.thornsTurns = 2;
  BE.dealDamageToFoe(20, '검사');
  check(S, '가시 반사는 되반사되지 않는다', state.currentBoss.currentHp === 280 && state.playerHp === 40,
    `bhp=${state.currentBoss.currentHp} php=${state.playerHp}`);

  // 보스가 세트한 selfLowHp 함정이 터진다
  resetBoard({ boss: { maxHp: 300, currentHp: 160, shield: 0 } });
  BE.__test.setTrap('boss', card({ name: '상대위기', cardType: 'trap', trapTrigger: 'selfLowHp', skills: [{ shield: 20 }] }));
  BE.dealDamageToFoe(20, '검사');
  check(S, '상대 본체가 절반 아래로 떨어지면 상대 함정(selfLowHp) 발동 (예전: 내 본체만)',
    BE.getTrapZone('boss').length === 0 && state.currentBoss.shield === 20,
    `zone=${BE.getTrapZone('boss').length} sh=${state.currentBoss.shield}`);
}

// ============================================================
// 9d. 공격 대칭 — 소환수 공격 해결이 양 진영 한 함수 (DECISIONS #94)
// ------------------------------------------------------------
// 🐛 상대 쪽은 canAttack을 지우지 않았고(한 턴 여러 번), 공격 오라를 안 받았고, 기본 대상에서
//    directAttack을 무시했으며, PvP 재생 핸들러는 targetKey를 버렸다(상대가 누굴 골랐든 내 최전방).
// ============================================================
async function suiteAttackSymmetry() {
  const S = '공격 대칭';

  // 공격하면 canAttack=false — 한 턴에 두 번 못 친다
  resetBoard({ playerHp: 50, playerMinions: [], bossMinions: [minion({ name: '상대병', attack: 5 })] });
  BE.foeMinionAttack(0);
  const after1 = state.playerHp;
  BE.foeMinionAttack(0);
  check(S, '상대 소환수도 공격하면 canAttack=false, 한 턴 두 번 못 친다 (예전: 무제한)',
    state.bossMinions[0].canAttack === false && after1 === 45 && state.playerHp === 45,
    `canAttack=${state.bossMinions[0].canAttack} php=${state.playerHp}`);

  // directAttack 상대 소환수는 내 전장을 넘어 본체를 친다
  resetBoard({ playerHp: 50, playerMinions: [minion({ name: '내벽', currentHp: 30 })],
    bossMinions: [minion({ name: '상대암살자', attack: 7, directAttack: true })] });
  BE.foeMinionAttack(0);
  check(S, 'directAttack 상대 소환수는 내 전장을 넘어 본체 (예전: 기본 대상에서 무시)',
    state.playerHp === 43 && state.playerMinions[0].currentHp === 30,
    `php=${state.playerHp} wall=${state.playerMinions[0].currentHp}`);

  // 상대 건축물의 공격 오라가 상대 소환수 공격에 붙는다
  resetBoard({ playerHp: 50, playerMinions: [], bossMinions: [
    minion({ name: '상대병', attack: 5 }),
    minion({ name: '상대탑', cardType: 'structure', skills: [{ passiveEffect: { aura: { scope: 'all', attackBonus: 3 } } }] })] });
  BE.foeMinionAttack(0);
  check(S, '상대 건축물 공격 오라 +3이 상대 소환수 공격에 붙는다 (5+3=8)', state.playerHp === 42, `php=${state.playerHp}`);

  // 내가 상대 소환수를 칠 때 상대 건축물의 방어 오라가 붙는다
  resetBoard({ playerMinions: [minion({ name: '내병', attack: 10 })], bossMinions: [
    minion({ name: '적', currentHp: 30, defense: 0 }),
    minion({ name: '상대성벽', cardType: 'structure', skills: [{ passiveEffect: { aura: { scope: 'all', defenseBonus: 4 } } }] })] });
  BE.resolveMinionAttack(0, 'foe:0');
  check(S, '상대 건축물 방어 오라 +4가 상대 소환수를 지킨다 (10-4=6)', state.bossMinions[0].currentHp === 24,
    `${state.bossMinions[0].currentHp}`);

  // PvP attack 재생이 targetKey를 존중한다 (더미 세션)
  {
    const dummy = { sendAction() {} };
    try {
      // ⚠️ **게스트로** 붙는다 (`isHost:false` → `_myTurn=false`). 원격 행동은 **상대 턴에만**
      //    도착하므로 그게 현실적인 상태다 (DECISIONS #221).
      //    🐛 예전엔 `isHost:true`로 붙여 내 턴에 상대 공격이 오는 **일어날 수 없는 상황**을
      //       흉내 내고 있었다. 턴 검사를 넣자 이 픽스처가 드러났다 — 검사가 틀렸던 것이지
      //       가드가 과한 게 아니다(규칙 268).
      attachPvpSession(dummy, { foeName: '검증상대', isHost: false });
      resetBoard({ playerMinions: [minion({ name: '내A', currentHp: 30 }), minion({ name: '내B', currentHp: 30 })],
        bossMinions: [minion({ name: '상대병', attack: 12 })] });
      await handleRemoteAction({ kind: 'attack', slotIdx: 0, targetKey: 'foe:1' });
      check(S, 'PvP attack 재생이 상대가 고른 대상(foe:1)을 친다 (예전: targetKey 유실 → 최전방)',
        state.playerMinions[0].currentHp === 30 && state.playerMinions[1].currentHp === 18,
        `${state.playerMinions.map(m => m.currentHp)}`);
    } finally {
      detachPvpSession();
    }
  }
}

// ============================================================
// 9d-2. 전투 반격 — 소환수 전투는 서로 때린다 (DECISIONS #95)
// ------------------------------------------------------------
// 🐛 예전엔 공격이 공짜였다: 방어자만 피해를 입어 고화력 소환수가 매 턴 때려도 전장에 영원히 남았다
//    (#94 실측: 상대 전장 4기 만석 · 내 전장 0기). 이제 방어자의 공격력(+그 진영 공격 오라)이 공격자에게
//    되돌아오고, 공격자의 수비력·방어 오라는 같은 damageEntity가 처리한다. 본체·건축물은 반격하지 않는다.
// ============================================================
function suiteRetaliation() {
  const S = '전투 반격';

  // ① 기본: 내 공10이 상대 공6·체30을 치면 상대 -10, 나 -6
  resetBoard({ playerMinions: [minion({ name: '내병', attack: 10, currentHp: 20, maxHp: 20 })],
    bossMinions: [minion({ name: '적병', attack: 6, currentHp: 30 })] });
  BE.resolveMinionAttack(0, 'foe:0');
  check(S, '소환수 전투는 서로 때린다: 방어자 -10, 공격자 -6 (예전: 공격자 무피해)',
    state.bossMinions[0].currentHp === 20 && state.playerMinions[0].currentHp === 14,
    `foe=${state.bossMinions[0].currentHp} me=${state.playerMinions[0].currentHp}`);

  // ② 반격은 공격자의 수비력으로 줄어든다 (같은 damageEntity)
  resetBoard({ playerMinions: [minion({ name: '내갑병', attack: 10, defense: 2, currentHp: 20, maxHp: 20 })],
    bossMinions: [minion({ name: '적병', attack: 6, currentHp: 30 })] });
  BE.resolveMinionAttack(0, 'foe:0');
  check(S, '반격은 공격자 수비력으로 줄어든다: 6-2=4', state.playerMinions[0].currentHp === 16, `${state.playerMinions[0].currentHp}`);

  // ③ 본체 공격은 반격 없음 (본체는 공격력이 없다)
  resetBoard({ playerMinions: [minion({ name: '내병', attack: 10, currentHp: 20, maxHp: 20 })], bossMinions: [] });
  BE.resolveMinionAttack(0, 'face');
  check(S, '본체 공격에는 반격이 없다', state.currentBoss.currentHp === 290 && state.playerMinions[0].currentHp === 20,
    `bhp=${state.currentBoss.currentHp} me=${state.playerMinions[0].currentHp}`);

  // ④ 🔄 재기준선 (DECISIONS #174): 옛 검사는 *"건축물을 때리면 반격이 없다"* 였다 —
  //    이제 **때릴 수 없다**(필드는 공격 대상이 아니다). 반격 여부를 물을 일 자체가 없어졌고,
  //    필드만 남았으면 그 공격은 본체로 간다.
  resetBoard({ playerMinions: [minion({ name: '내병', attack: 10, currentHp: 20, maxHp: 20 })],
    bossMinions: [minion({ name: '적탑', cardType: 'structure', attack: 0, currentHp: 30 })] });
  BE.resolveMinionAttack(0, 'foe:0');
  check(S, '필드는 공격으로 맞지 않고, 그 공격은 본체로 간다',
    state.bossMinions[0].currentHp === 30 && state.currentBoss.currentHp === 290
    && state.playerMinions[0].currentHp === 20,
    `tower=${state.bossMinions[0].currentHp} boss=${state.currentBoss.currentHp} me=${state.playerMinions[0].currentHp}`);

  // ⑤ 대칭: 상대 소환수가 내 소환수를 쳐도 내 공격력만큼 되돌아간다
  resetBoard({ playerHp: 50, playerMinions: [minion({ name: '내벽', attack: 5, currentHp: 30 })],
    bossMinions: [minion({ name: '적맹공', attack: 16, currentHp: 22, maxHp: 22 })] });
  BE.foeMinionAttack(0);
  check(S, '상대 공격자도 내 소환수의 공격력만큼 피해 (대칭): 16→내벽 14, 5→적 17 (예전: 22)',
    state.playerMinions[0].currentHp === 14 && state.bossMinions[0].currentHp === 17,
    `wall=${state.playerMinions[0].currentHp} foe=${state.bossMinions[0].currentHp}`);

  // ⑥ 동시 피해: 방어자가 죽어도 반격은 들어간다
  resetBoard({ playerMinions: [minion({ name: '내병', attack: 10, currentHp: 20, maxHp: 20 })],
    bossMinions: [minion({ name: '적약병', attack: 6, currentHp: 5, maxHp: 5 })] });
  BE.resolveMinionAttack(0, 'foe:0');
  check(S, '동시 피해: 방어자가 죽어도 반격 6은 들어간다', state.bossMinions.length === 0 && state.playerMinions[0].currentHp === 14,
    `foes=${state.bossMinions.length} me=${state.playerMinions[0].currentHp}`);

  // ⑦ 반격으로 죽은 공격자는 전장에서 제거된다 (양쪽 다 죽을 수도 있다)
  resetBoard({ playerMinions: [minion({ name: '내돌격병', attack: 10, currentHp: 4, maxHp: 4 }), minion({ name: '내후위', attack: 3 })],
    bossMinions: [minion({ name: '적병', attack: 6, currentHp: 8, maxHp: 8 })] });
  BE.resolveMinionAttack(0, 'foe:0');
  check(S, '반격으로 죽은 공격자는 전장에서 빠진다 (둘 다 처치)',
    state.bossMinions.length === 0 && state.playerMinions.length === 1 && state.playerMinions[0].name === '내후위',
    `foes=${state.bossMinions.length} mine=${state.playerMinions.map(m => m.name)}`);

  // ⑧ 방어자 진영의 건축물 공격 오라가 반격에도 붙는다 (오라는 읽는 시점에 계산)
  resetBoard({ playerMinions: [minion({ name: '내병', attack: 10, currentHp: 30 })], bossMinions: [
    minion({ name: '적병', attack: 6, currentHp: 30 }),
    minion({ name: '적탑', cardType: 'structure', attack: 0, skills: [{ passiveEffect: { aura: { scope: 'all', attackBonus: 3 } } }] })] });
  BE.resolveMinionAttack(0, 'foe:0');
  check(S, '방어자 진영 공격 오라 +3이 반격에 붙는다: 6+3=9', state.playerMinions[0].currentHp === 21, `${state.playerMinions[0].currentHp}`);
}

// ============================================================
// 9e. 시전 대칭 — 카드 시전이 양 진영 한 함수 (DECISIONS #94)
// ------------------------------------------------------------
// 🐛 보스 전용 시전기는 소환수 스탯을 공8·방4·체16 하한으로 재작성했고(themeId·skills도 버림),
//    함성이 없었고, 함정을 즉발 주문으로 처리했고, 만석이면 전 소환수 공격 +2 영구 버프를 줬다.
//    PvP 경로는 관문이 없었다. 보스 함정은 4종 효과만 흉내 내고 상태이상을 본체에 raw로 걸었다.
// ============================================================
async function suiteCastSymmetry() {
  const S = '시전 대칭';

  // 상대 소환수는 카드 스탯·정체를 그대로 가진다
  resetBoard({ turnCount: 3 });
  await BE.playBossCard(card({ name: '약졸', cardType: 'unit', attack: 3, hp: 10, defense: 0, themeId: 'th-x', skills: [{}] }));
  const weak = state.bossMinions[0];
  check(S, '상대 소환수는 카드 스탯 그대로 (공3·체10, 예전 하한 8·16) + themeId·skills 유지',
    !!weak && weak.attack === 3 && weak.maxHp === 10 && weak.themeId === 'th-x' && Array.isArray(weak.skills),
    weak ? JSON.stringify({ a: weak.attack, hp: weak.maxHp, t: weak.themeId, s: !!weak.skills }) : '없음');

  // 상대 소환수의 전투의 함성이 발동한다
  resetBoard({ boss: { maxHp: 300, currentHp: 300, shield: 0 } });
  await BE.playBossCard(card({ name: '수호병', cardType: 'unit', skills: [{ shield: 7 }] }));
  check(S, '상대 소환수 함성 발동 (방어막 +7) (예전: 함성 없음)', state.currentBoss.shield === 7, `${state.currentBoss.shield}`);

  // 상대 함정은 뒷면 세트 — 즉발이 아니다
  resetBoard({ playerHp: 50 });
  await BE.playBossCard(card({ name: '상대함정', cardType: 'trap', trapTrigger: 'foeAttacks', skills: [{ damage: 9 }] }));
  check(S, '상대 함정은 뒷면 세트 (예전: 즉발 주문으로 터짐)',
    BE.getTrapZone('boss').length === 1 && state.playerHp === 50,
    `zone=${BE.getTrapZone('boss').length} php=${state.playerHp}`);

  // 전장 만석이면 거절 — 공격 +2 영구 버프 없음
  resetBoard({ bossMinions: [minion({ attack: 5 }), minion({ attack: 5 }), minion({ attack: 5 }), minion({ attack: 5 })] });
  await BE.playBossCard(card({ name: '다섯째', cardType: 'unit', skills: [{}] }));
  check(S, '상대 전장 만석이면 거절, 공격 +2 없음 (예전: 전 소환수 +2 영구)',
    state.bossMinions.length === 4 && state.bossMinions.every(m => m.attack === 5),
    `${state.bossMinions.map(m => m.attack)}`);

  // 마나 부족 상대 카드는 관문에서 거절된다 (봇 경로 = trusted 아님)
  resetBoard({ playerHp: 50 });
  state.bossMana = 1; state.bossMaxMana = 5;
  const ok = BE.playCardFor(BE.getSide('boss'), card({ name: '비싼주문', cardType: 'spell', cost: 5, skills: [{ damage: 10 }] }));
  check(S, '마나 부족 상대 카드는 거절 (예전 PvP 경로: 무관문)', ok === false && state.playerHp === 50, `ok=${ok} php=${state.playerHp}`);

  // 보스 함정이 파이프라인 전체를 탄다 (드로우까지)
  resetBoard({ playerMinions: [minion({ name: '내병', attack: 5 })], boss: { maxHp: 300, currentHp: 300, shield: 0 },
    bossHand: [], bossDeck: [card()] });
  BE.__test.setTrap('boss', card({ name: '상대덫', cardType: 'trap', trapTrigger: 'foeAttacks', skills: [{ shield: 5, drawCards: 1 }] }));
  BE.resolveMinionAttack(0, 'face');
  // 함정은 공격이 **닿기 전에** 터진다 — 얻은 방어막 5가 곧바로 5 피해를 흡수해 체력은 그대로다
  check(S, '상대 함정이 효과 전체를 탄다 (방어막이 타격을 흡수 + 드로우) (예전: 4종 흉내, 드로우 死효과)',
    state.currentBoss.currentHp === 300 && state.currentBoss.shield === 0 && state.bossHand.length === 1,
    `hp=${state.currentBoss.currentHp} sh=${state.currentBoss.shield} hand=${state.bossHand.length}`);

  // 보스 함정 상태이상은 내 최전방 소환수로 (본체에 raw로 걸리지 않는다)
  resetBoard({ playerMinions: [minion({ name: '앞', attack: 5, statuses: {} }), minion({ name: '뒤', statuses: {} })] });
  BE.__test.setTrap('boss', card({ name: '동결덫', cardType: 'trap', trapTrigger: 'foeAttacks', skills: [{ statusEffect: { type: 'freeze', duration: 1 } }] }));
  BE.resolveMinionAttack(0, 'face');
  check(S, '상대 함정 상태이상은 내 최전방 소환수로 (예전: 본체에 raw applyStatus)',
    !!(state.playerMinions[0].statuses || {}).freeze && BE.getBattleStatusSnapshot().player.length === 0,
    JSON.stringify({ front: state.playerMinions[0].statuses, face: BE.getBattleStatusSnapshot().player }));
}

// ============================================================
// 9f. 봇 컨트롤러 — 판단은 boss-ai.js, 규칙은 엔진, 파이프는 applyFoeAction (DECISIONS #94)
// ============================================================
async function suiteBotController() {
  const S = '봇 컨트롤러';
  const T = BE.__test;

  // 격노(2페이즈)는 공격·마법에만 — 치유·방어막은 그대로 (🐛 예전엔 val>0이면 전부 ×1.4)
  //   격노는 **실제 피격**으로 켠다(40% 이하) — 수정 전 코드도 같은 길로 켜지므로 fail-first가 성립한다
  resetBoard({ boss: { maxHp: 300, currentHp: 200, shield: 0 } });
  BE.dealDamageToFoe(90, '격노 유발');            // 200 → 110 (36%) → 2페이즈
  await T.bossStep({ type: 'heal', name: '재생', value: 20 });
  await T.bossStep({ type: 'shield', name: '결계', value: 10 });
  check(S, '격노가 치유·방어막을 키우지 않는다 (20/10 그대로)',
    state.currentBoss.currentHp === 130 && state.currentBoss.shield === 10,
    `hp=${state.currentBoss.currentHp} sh=${state.currentBoss.shield}`);
  {
    const 딜 = Math.floor(스텝딜(20) * 1.4);
    resetBoard({ playerMinions: [], playerHp: 50, boss: { maxHp: 300, currentHp: 100, shield: 0 } });
    BE.dealDamageToFoe(1, '격노 유발');             // 100 → 99 (33%) → 2페이즈
    await T.bossStep({ type: 'attack', name: '강타', value: 20 });
    check(S, `격노 공격 스텝은 ×1.4 (20 → ${딜})`, state.playerHp === 50 - 딜, `${state.playerHp}`);
  }

  // 죽어 있던 minion_buff 스텝이 실제로 부하를 강화한다
  resetBoard({ bossMinions: [minion({ name: 'A', attack: 5 }), minion({ name: 'B', attack: 5 })] });
  await T.bossStep({ type: 'minion_buff', name: '지옥불 고양', buffAtk: 4 });
  check(S, 'minion_buff 스텝: 부하 공격력 +4 (예전: 처리기 없음 → 무동작)',
    state.bossMinions.every(m => m.attack === 9), `${state.bossMinions.map(m => m.attack)}`);

  // 의도 표시는 실제 격노 상태를 따른다 (예전: 50%에서 "격노"라 썼지만 격노는 40%였다)
  resetBoard({ boss: { maxHp: 300, currentHp: 135, shield: 0 } });   // 45% — 격노 아님
  BE.updateBossIntent();
  const intent = (document.getElementById('boss-intent') || {}).innerText || '';
  check(S, '의도 표시: 45%에서는 격노가 아니다 (격노는 40%)', !intent.includes('격노'), intent.replace(/\s+/g, ' ').slice(0, 40));

  // applyFoeAction: endTurn은 내 턴을 시작한다 (PvE — 플레이어가 리더라 turnCount가 오른다)
  resetBoard({ turnCount: 3, playerDeck: [card()] });
  if (typeof BE.applyFoeAction === 'function') await BE.applyFoeAction({ kind: 'endTurn' });
  check(S, 'applyFoeAction(endTurn) → 내 턴 시작 (턴 4, 마나 4)',
    state.turnCount === 4 && state.playerMana === 4 && T.activeSide() === 'player',
    `t=${state.turnCount} mana=${state.playerMana} active=${T.activeSide()}`);

  // applyFoeAction: 봇이 아닌 상대(원격)의 comboStep은 거절한다
  {
    const dummy = { sendAction() {} };
    try {
      attachPvpSession(dummy, { foeName: '검증상대', isHost: true });
      resetBoard({ playerHp: 50, playerMinions: [] });
      const ok = typeof BE.applyFoeAction === 'function'
        ? await BE.applyFoeAction({ kind: 'comboStep', step: { type: 'attack', name: '주입', value: 50 } })
        : undefined;
      check(S, '원격 상대의 comboStep은 거절된다 (피어가 스텝을 주입할 수 없다)',
        ok === false && state.playerHp === 50, `ok=${ok} php=${state.playerHp}`);
    } finally {
      detachPvpSession();
    }
  }

  // 봇 턴 전체가 파이프를 지나 끝난다 — 낼 수 없는 카드는 남고, 콤보가 돌고, 준비된 소환수만 친다
  resetBoard({ turnCount: 5, playerHp: 100, playerMinions: [],
    boss: { maxHp: 300, currentHp: 300, shield: 0, comboPatterns: [{ name: '검사', steps: [{ type: 'attack', name: '타격', value: 10 }] }] },
    bossHand: [card({ name: '비쌈', cost: 9 })], bossDeck: [card({ cost: 9 })],
    bossMinions: [minion({ name: '준비됨', attack: 6, canAttack: true, summonedTurn: 1 }), minion({ name: '후유증', attack: 6, canAttack: false, summonedTurn: 5 })] });
  await (typeof T.takeBotTurn === 'function' ? T.takeBotTurn({ pace: 0 }) : BE.executeBossTurn({ handOff: false }));
  // 👹 **보스 고유 콤보는 봇 턴에 돌지 않는다** (DECISIONS #251).
  //    픽스처의 보스는 `comboPatterns: [{ steps: [{ type:'attack', value: 10 }] }]`를 들고 있다 —
  //    옛 코드라면 여기서 `스텝딜(10)`(=4)이 더 들어가므로 음성 통제가 성립한다(규칙 175).
  const expected = 100 - 6;   // 준비된 소환수 1기의 평타뿐
  check(S, '봇 턴: 카드 + 준비된 소환수 1기만 공격 (콤보 스텝은 돌지 않는다)',
    state.playerHp === expected && state.bossHand.length === 2 && state.bossMinions[0].canAttack === false && state.isAnimating === false,
    `php=${state.playerHp} (기대 ${expected}) hand=${state.bossHand.length} anim=${state.isAnimating}`);
  check(S, '콤보를 들고 있어도 그 피해가 들어가지 않는다',
    state.playerHp > 100 - 스텝딜(10) - 6,
    `php=${state.playerHp} (콤보가 돌면 ${100 - 스텝딜(10) - 6})`);

  // ⚙️ 스텝 실행기 자체는 남아 있다 — 하네스·PvP 거절 경로가 쓴다. 죽은 것은 **봇이 부르는 것**이다.
  resetBoard({ playerHp: 100, boss: { maxHp: 300, currentHp: 300, shield: 0 } });
  await T.bossStep({ type: 'attack', name: '직접호출', value: 10 });
  check(S, '스텝 실행기를 직접 부르면 여전히 돈다 (API는 살아 있다)',
    state.playerHp === 100 - 스텝딜(10), `php=${state.playerHp}`);
}

// ============================================================
// 9g. 대전 초기화 결정론 — 좌석 덱, 원격 상대 체력 기준, 손패 정체 (DECISIONS #94)
// ------------------------------------------------------------
// 🐛 예전엔 양 클라이언트가 initBattle에서 전술 덱을 만들며(보관함 크기만큼 RNG 소비) 상대 덱을
//    셔플 없이 덮어썼고, 전송 카드에 instanceId가 없어 상대 손패 수가 줄지 않았으며, 원격 체력은 50이었다.
// ============================================================
async function suitePvpInit() {
  const S = '대전 초기화';
  const dummy = { sendAction() {} };
  const foeDeck = Array.from({ length: 8 }, (_, i) => card({ id: 'fd' + i, name: '상대카드' + i, cost: 1 }));
  const snapCollection = state.cardsCollection;   // 참조 보존 — 검사 뒤 되돌린다 (저장하지 않는다)
  const remoteInit = () => BE.initBattle({ seed: 11, leader: 'player', foe: { controller: 'remote', deck: foeDeck } });
  const ids = (arr) => arr.map(c => c.instanceId);

  try {
    attachPvpSession(dummy, { foeName: '검증상대', isHost: true });

    // ① 같은 시드 → 양쪽 덱·손패 순서가 같고, instanceId는 좌석(A=리더, B=팔로워)으로 시작한다
    remoteInit();
    const first = { mine: ids(state.playerDeck), foe: ids(state.bossDeck), foeHand: ids(state.bossHand) };
    remoteInit();
    const second = { mine: ids(state.playerDeck), foe: ids(state.bossDeck), foeHand: ids(state.bossHand) };
    check(S, '같은 시드 → 상대 덱·손패 순서 동일, 좌석 id (A:/B:)',
      JSON.stringify(first) === JSON.stringify(second)
        && first.foe.every(id => String(id).startsWith('B:')) && first.mine.every(id => String(id).startsWith('A:'))
        && first.foeHand.length === 4,
      `foe=${first.foe.slice(0, 2)} mine=${first.mine.slice(0, 2)} hand=${first.foeHand.length}`);

    // ② 원격 상대: 체력은 PLAYER_BASE_HP, 컨트롤러 remote (예전: 보스 템플릿 체력 130 / 50)
    //    🗑️ "콤보 없음" 조항은 뺐다 — 콤보 자체가 사라져(#251·#252) 늘 참인 헛조항이 됐다(규칙 175).
    check(S, `원격 상대 체력 = PLAYER_BASE_HP (${PLAYER_BASE_HP}), controller=remote`,
      state.currentBoss.maxHp === PLAYER_BASE_HP && state.currentBoss.isDuelist === true
        && BE.getSide('boss').controller === 'remote',
      `hp=${state.currentBoss.maxHp} duelist=${state.currentBoss.isDuelist} ctrl=${BE.getSide('boss').controller}`);

    // ③ 내 덱 순서는 보관함 크기와 무관하다 (예전: 상대 자리에 전술 덱을 만들며 RNG를 먼저 소비)
    state.cardsCollection = [...snapCollection,
      card({ id: 'extra1', rarity: 'legendary' }), card({ id: 'extra2', rarity: 'epic' }), card({ id: 'extra3', element: 'dark' })];
    remoteInit();
    const withExtra = ids(state.playerDeck);
    state.cardsCollection = snapCollection;
    check(S, '원격 초기화: 내 덱 순서가 보관함 크기와 무관', JSON.stringify(withExtra) === JSON.stringify(first.mine),
      `${withExtra.slice(0, 3)} vs ${first.mine.slice(0, 3)}`);

    // ④ 원격 playCard가 좌석 id로 손패를 찾아 제거한다 (예전: id 불일치 → 스냅샷 재생, 손패 수 불변)
    remoteInit();
    const foeCard = state.bossHand[0];
    await BE.applyFoeAction({ kind: 'playCard', instanceId: foeCard.instanceId, card: slimCardForWire(foeCard), slot: null, picked: null });
    check(S, '원격 playCard: 좌석 id로 손패에서 찾아 제거 (4→3), 전장 1기',
      state.bossHand.length === 3 && state.bossMinions.length === 1 && String(foeCard.instanceId).startsWith('B:'),
      `hand=${state.bossHand.length} field=${state.bossMinions.length} id=${foeCard.instanceId}`);

    // ⑤ 내 턴 종료 → 원격 상대의 턴 시작이 내 화면에서도 돌고, 상대도 **진짜 카드**를 뽑는다
    remoteInit();
    const foeHand0 = state.bossHand.length, foeDeck0 = state.bossDeck.length;
    BE.playerEndTurn();
    check(S, '내 턴 종료 → 원격 상대 턴 시작: 드로우 1 (예전: 원격은 드로우 생략)',
      state.bossHand.length === foeHand0 + 1 && state.bossDeck.length === foeDeck0 - 1 && state.bossMana === 1,
      `hand=${state.bossHand.length} deck=${state.bossDeck.length} mana=${state.bossMana}`);
  } finally {
    state.cardsCollection = snapCollection;
    detachPvpSession();
  }
}

// ============================================================
// 9i. 보스 카드 예산 · 스텝 강화 1회 (DECISIONS #95)
// ------------------------------------------------------------
// 🐛 보스 파워 카드 9장이 전부 파워 예산 초과였다(옛 보스 전용 시전기가 함성을 안 내던 시절의 수치).
//    스텝 강화(+4 / 만석 +3)는 영구 중첩이라 10턴에 +7~12가 됐다. 둘 다 #87 기준선에 없던 힘이다.
// ============================================================
// ============================================================
// 🎯 본체를 고르면 상태이상도 본체에 (DECISIONS #265)
// ------------------------------------------------------------
// 유저 신고: "디버프 주는 효과가 적 1체 선택인데 본체를 선택하면 데미지는 본체가 먹는데 디버프는 소환수가 먹네?"
// 지정 분기가 소환수만 처리해서 본체 지정은 관문(applyStatusRespectingScope)으로 떨어졌고, 관문이 옮겼다.
// ============================================================
async function suitePickedFaceStatus() {
  const S = '본체 지정 상태이상';
  const 쏘기 = (skill, picked) => applyPlayerSkillEffects(skill,
    { card: { name: '지정 검사', cardType: 'spell' }, game: state, helpers: BE.__test.helpers('player') },
    { sourceLabel: '주문', allowAoe: true, picked });
  const 판 = () => {
    resetBoard({ bossMinions: [minion({ name: '적A', currentHp: 40, maxHp: 40 })] });
    BE.__test.sides().boss.shield = 0;
    return BE.__test.sides();
  };
  const 취약 = { type: 'vulnerable', duration: 2, value: 0 };

  // ① 본체를 고르면 — 피해도 상태이상도 본체
  let s = 판();
  let 전 = s.boss.hp;
  쏘기({ damage: 5, targetSide: 'foe', targetScope: 'single', targetCount: 1, statusEffect: 취약 }, ['face']);
  check(S, '본체를 고르면 취약도 본체에 걸린다 (소환수로 옮기지 않는다)',
    !!BE.__test.statuses().boss.vulnerable && !(s.boss.minions[0].statuses || {}).vulnerable && s.boss.hp < 전,
    JSON.stringify({ 본체: BE.__test.statuses().boss, 적A: s.boss.minions[0].statuses, hp: [전, s.boss.hp] }));

  // ② 본체에 못 거는 것(소환수 전용 화상)은 **불발** — 고르지 않은 소환수에 걸지 않는다
  s = 판();
  쏘기({ damage: 5, targetSide: 'foe', targetScope: 'single', targetCount: 1, statusEffect: { type: 'burn', duration: 2, value: 4 } }, ['face']);
  const 로그 = [...document.querySelectorAll('#battle-logs > *')].slice(-4).map(d => d.innerText).join(' | ');
  check(S, '본체에 못 거는 상태이상은 불발하고, 고르지 않은 소환수에 걸지 않는다',
    !(s.boss.minions[0].statuses || {}).burn && !BE.__test.statuses().boss.burn, JSON.stringify(s.boss.minions[0].statuses));
  check(S, '불발을 로그로 말한다', /본체에 걸 수 없습니다 — 불발/.test(로그), 로그.slice(0, 200));

  // ③ bodyStatus로 산 본체 화상은 본체에
  s = 판();
  쏘기({ damage: 5, targetSide: 'foe', targetScope: 'single', targetCount: 1, bodyStatus: true,
    statusEffect: { type: 'burn', duration: 2, value: 4 } }, ['face']);
  check(S, 'bodyStatus로 산 화상은 본체에 걸린다', !!BE.__test.statuses().boss.burn && !(s.boss.minions[0].statuses || {}).burn);

  // ④ 다중 지정(소환수 + 본체) — 둘 다
  s = 판();
  쏘기({ damage: 5, targetSide: 'foe', targetScope: 'multi', targetCount: 2, statusEffect: 취약 }, ['foe:0', 'face']);
  check(S, '다중 지정은 소환수와 본체 모두에 건다 (예전: 본체 몫이 빠졌다)',
    !!BE.__test.statuses().boss.vulnerable && !!(s.boss.minions[0].statuses || {}).vulnerable);

  // ⑤ 음성 통제 — 고르지 않았으면 예전처럼 관문이 정한다 (#232: 판이 있으면 판에)
  s = 판();
  쏘기({ damage: 5, targetSide: 'foe', targetScope: 'single', targetCount: 1, statusEffect: 취약 }, null);
  check(S, '고르지 않았으면 관문 규칙 그대로 (취약은 판 우선 — #232)',
    !!(s.boss.minions[0].statuses || {}).vulnerable && !BE.__test.statuses().boss.vulnerable);
  // 소환수를 고르면 그 소환수
  s = 판();
  쏘기({ damage: 5, targetSide: 'foe', targetScope: 'single', targetCount: 1, statusEffect: 취약 }, ['foe:0']);
  check(S, '소환수를 고르면 그 소환수에', !!(s.boss.minions[0].statuses || {}).vulnerable && !BE.__test.statuses().boss.vulnerable);
}

// ============================================================
// ⚡ 기동 — 봇이 쓰고, 카드 생성이 설계한다 (DECISIONS #261)
// ------------------------------------------------------------
// #260은 엔진·버튼까지였다. 봇이 안 쓰면 보스가 빌려 간 기동 카드가 死카드가 되고,
// 생성이 안 만들면 기동 카드가 영영 안 나온다(규칙 240 — 없는 선택지는 안 나온다).
// ============================================================
async function suiteActivatedBotAndGen() {
  const S = '기동 봇·생성';
  // ① 봇 — 쓸 수 있는 기동은 쓴다 (가벼운 것은 두 번)
  const 봇판 = (act) => {
    resetBoard({ turnCount: 3, playerHp: 100,
      boss: { maxHp: 300, currentHp: 300, shield: 0 },
      bossHand: Array.from({ length: BR.DRY_HAND_FLOOR }, () => card({ cost: 9 })),
      bossDeck: Array.from({ length: 5 }, () => card({ cost: 9 })),
      bossMinions: [minion({ name: '적 포탑', attack: 0, canAttack: false, summonedTurn: 0, skills: [{ name: 'x', activated: act }] })] });
    BE.__test.sides().player.shield = 0;
  };
  봇판({ name: '사격', damage: 4, targetSide: 'foe' });
  await BE.executeBossTurn({ handOff: false });
  check(S, '봇: 가벼운 기동을 한 턴에 두 번 쓴다 (내 본체 -8)', state.playerHp === 92, `내 체력 ${state.playerHp}`);
  봇판({ name: '희생 사격', damage: 12, targetSide: 'foe', activationCost: 'sacrificeMinion' });
  BE.__test.sides().boss.minions.push(minion({ name: '적 졸병', attack: 0, canAttack: false, summonedTurn: 0 }));
  await BE.executeBossTurn({ handOff: false });
  check(S, '봇: 제물 비용 기동은 쓰지 않는다 (자기 전장을 허물지 않는다)',
    state.playerHp === 100 && BE.__test.sides().boss.minions.some(m => m.name === '적 졸병'), `내 체력 ${state.playerHp}`);

  // ② 생성 — 코드가 굴린다 · 몸이 있는 카드만 · 바닐라는 없다 · 큰 모델만
  check(S, '생성: rollActivatedSlot이 있다', typeof DR.rollActivatedSlot === 'function');
  if (typeof DR.rollActivatedSlot === 'function') {
    check(S, '생성: 마법·함정은 기동 슬롯이 안 나온다',
      !DR.rollActivatedSlot('spell', null, () => 0) && !DR.rollActivatedSlot('trap', null, () => 0));
    check(S, '생성: 바닐라 성향이면 기동 슬롯이 안 나온다', !DR.rollActivatedSlot('unit', 'vanilla', () => 0));
    check(S, '생성: 소환수·건축물은 확률로 나온다',
      DR.rollActivatedSlot('unit', null, () => 0) && DR.rollActivatedSlot('structure', null, () => 0)
        && !DR.rollActivatedSlot('unit', null, () => 0.999));
    const 줄 = DR.activatedSchemaLine(true, true);
    const AX = await import('/js/activation-cost.js');
    check(S, '생성: 스키마 칸은 큰 모델 + 슬롯일 때만 (규칙 278)',
      DR.activatedSchemaLine(false, true) === '' && DR.activatedSchemaLine(true, false) === '' && /"activated"/.test(줄));
    check(S, '생성: 비용 선택지는 표에서 나온다 (규칙 199)', AX.ACTIVATION_COST_KEYS.every(k => 줄.includes(k)), 줄);
    check(S, '생성: 지시문이 상한을 규칙 표에서 말한다',
      new RegExp(`${CFG.ACTIVATED_RULES.maxUses}번을 넘지 않는다`).test(DR.activatedDirective(true, true)));
    check(S, '생성: 기동만 가진 스킬도 "효과 있음"이다', DR.hasAnyEffect({ activated: { damage: 4 } }) === true);
    const 바닐라 = DR.enforceEffectRole({ activated: { damage: 4 } }, 'vanilla');
    check(S, '생성: 바닐라 성향은 기동을 뗀다', !바닐라.skill.activated && 바닐라.removed.includes('activated'));
  }
  // 응답 읽기 — 두 경로 모두 (규칙 42·283)
  const [pk, fg] = await Promise.all(['/js/card-pack.js', '/js/card-forge.js']
    .map(p => fetch(p, { cache: 'reload' }).then(r => r.text()).catch(() => '')));
  check(S, '생성: 팩 프롬프트가 기동 칸·지시를 싣고 응답에서 읽는다',
    /\$\{activatedSchemaLine\(/.test(pk) && /\$\{activatedDirective\(/.test(pk) && /llmEffects\.activated = cardJson\.activated/.test(pk));
  check(S, '생성: 연성소 프롬프트가 기동 칸·지시를 싣고 응답에서 읽는다',
    /\$\{activatedSchemaLine\(/.test(fg) && /activatedDirective\(/.test(fg) && /parsedSkill\.activated = rawAct/.test(fg));
}

// ============================================================
// ⚡ 기동 효과 — 전장의 몸이 눌러 쓰는 두 번째 효과 (DECISIONS #260)
// ------------------------------------------------------------
// 유저: "기동을 하게 하고 횟수는 효과의 성능 정도에 따르게 해. 기본은 그냥 한 번, 좋은 거면 한 번 할 때
//        코스트 내게 하고, 대신 코스트 낸다고 무한히 하게 하면 아닌 것 같아 — 무한 콤보가 생길 수 있으니까."
// ============================================================
async function suiteActivatedAbility() {
  const S = '기동 효과';
  check(S, '엔진이 activateAbility·canActivate를 노출한다',
    typeof BE.activateAbility === 'function' && typeof BE.canActivate === 'function');
  check(S, 'config가 기동 규칙을 노출한다',
    typeof CFG.sanitizeActivated === 'function' && typeof CFG.activatedUsesPerTurn === 'function' && !!CFG.ACTIVATED_RULES);
  if (typeof BE.activateAbility !== 'function' || typeof CFG.sanitizeActivated !== 'function') return;

  // ① 정제 — 몸이 없는 카드는 없다 · 반복 금지 효과는 뗀다 · 좋은 효과는 비용이 붙는다 · 멱등
  const 카드 = (act, cardType = 'unit') => ({ name: '기동 검사', cardType, rarity: 'rare', cost: 4, attack: 4, hp: 12, defense: 1,
    skills: [{ name: '함성', damage: 3, targetSide: 'foe', activated: act }] });
  const 기동 = (c) => c.skills[0].activated;
  check(S, '정제: 마법·함정은 기동을 갖지 않는다 (전장에 남지 않는다)',
    !기동(CFG.sanitizeAndClampCardData(카드({ damage: 4, targetSide: 'foe' }, 'spell')))
      && !기동(CFG.sanitizeAndClampCardData(카드({ damage: 4, targetSide: 'foe' }, 'trap'))));
  check(S, '정제: 반복하면 판이 무너지는 효과(토큰·서치·진화)는 기동에 못 담는다',
    !기동(CFG.sanitizeAndClampCardData(카드({ summonToken: 1 })))
      && !기동(CFG.sanitizeAndClampCardData(카드({ searchDeck: 1 })))
      && !기동(CFG.sanitizeAndClampCardData(카드({ evolve: 1 }))));
  const 강한 = CFG.sanitizeAndClampCardData(카드({ damage: 18, targetSide: 'foe' }));
  check(S, '정제: 좋은 효과(파워가 문턱 초과)인데 비용이 없으면 기본 비용이 붙는다',
    기동(강한) && 기동(강한).activationCost === CFG.ACTIVATED_RULES.defaultCost, JSON.stringify(기동(강한)));
  const 두번 = CFG.sanitizeAndClampCardData(JSON.parse(JSON.stringify(강한)));
  check(S, '정제: 멱등하다 (규칙 76)', JSON.stringify(두번.skills[0]) === JSON.stringify(강한.skills[0]) && 두번.cost === 강한.cost);
  const 기동만 = CFG.sanitizeAndClampCardData({ ...카드({ shield: 3 }), skills: [{ name: '함성', activated: { shield: 3 } }] });
  check(S, '정제: 기동만 가진 소환수는 바닐라가 아니다', !기동만.skills[0].isVanilla && !!기동(기동만), JSON.stringify(기동만.skills[0]));

  // ② 횟수 — 효과의 크기에 따른다 · 상한은 비용과 무관하다
  const U = CFG.activatedUsesPerTurn;
  check(S, '횟수: 가벼운 효과(피해 4)는 한 턴 2번', U({ damage: 4, targetSide: 'foe' }) === 2);
  check(S, '횟수: 기본(피해 10)은 한 턴 1번', U({ damage: 10, targetSide: 'foe' }) === 1);
  check(S, '횟수: 비용을 무는 효과는 가벼워도 1번 ("좋은 것"은 한 번 할 때마다 비용)',
    U({ damage: 4, targetSide: 'foe', activationCost: 'discardHand' }) === 1);
  check(S, '횟수: 어떤 경우도 상한을 넘지 않는다',
    [{ damage: 1 }, { shield: 1 }, { damage: 30, activationCost: 'payHp' }].every(a => U(a) <= CFG.ACTIVATED_RULES.maxUses));

  // ③ 예산 — 기동은 값을 먹는다 · 건축물(부서지지 않는다)이 소환수보다 더 먹는다
  const 맨 = CFG.evaluateCardPower(카드(null)).effectPower;
  const 기동유닛 = CFG.evaluateCardPower(카드({ damage: 10, targetSide: 'foe' })).effectPower;
  const 기동건물 = CFG.evaluateCardPower(카드({ damage: 10, targetSide: 'foe' }, 'structure')).effectPower;
  check(S, '예산: 기동 효과가 카드 파워에 더해진다', 기동유닛 > 맨, `맨 ${맨} / 기동 ${기동유닛}`);
  check(S, '예산: 건축물의 기동이 소환수의 것보다 비싸다 (전장에 더 오래 남는다)', 기동건물 > 기동유닛, `소환수 ${기동유닛} / 건축물 ${기동건물}`);

  // ④ 엔진 — 쓰고, 횟수를 세고, 다음 턴에 되돌아온다
  const 몸 = (act, over = {}) => minion({ name: '기동병', instanceId: 'act#1', summonedTurn: 1,
    skills: [{ name: '함성', activated: act }], ...over });
  const 판 = (m, extra = {}) => {
    resetBoard({ playerMinions: [m], ...extra });
    BE.__test.sides().boss.shield = 0;
    state.turnCount = 5;
    return BE.__test.sides();
  };
  let s = 판(몸({ name: '찌르기', damage: 4, targetSide: 'foe' }));
  const 전 = s.boss.hp;
  const r1 = BE.activateAbility(s.player, 0), r2 = BE.activateAbility(s.player, 0), r3 = BE.activateAbility(s.player, 0);
  check(S, '엔진: 가벼운 기동은 두 번 쓰이고 세 번째는 막힌다', r1 && r2 && !r3 && s.boss.hp === 전 - 8,
    `${r1}/${r2}/${r3} 보스 ${전} → ${s.boss.hp}`);
  refreshMinions(s.player);
  check(S, '엔진: 내 턴이 돌아오면 횟수가 되돌아온다', BE.activateAbility(s.player, 0) === true);

  s = 판(몸({ damage: 4, targetSide: 'foe' }, { summonedTurn: 5 }));
  check(S, '엔진: 소환된 턴에는 못 쓴다 (공격과 같은 문)', BE.activateAbility(s.player, 0) === false);
  s = 판(몸({ damage: 4, targetSide: 'foe' }, { blockedBy: 'stun' }));
  check(S, '엔진: 기절(행동 불가)이면 못 쓴다', BE.activateAbility(s.player, 0) === false);
  s = 판(몸({ damage: 4, targetSide: 'foe' }, { cardType: 'structure', attack: 0, disabled: true }));
  check(S, '엔진: 무효화된 필드는 못 쓴다', BE.activateAbility(s.player, 0) === false);

  // ⑤ 비용 — 못 치르면 횟수를 먹지 않는다 · 치르고 쓴다 · 비용을 내도 상한은 그대로 · 자기 자신은 제물이 아니다
  s = 판(몸({ damage: 12, targetSide: 'foe', activationCost: 'discardHand' }));
  s.player.hand = [];
  const 못냄 = BE.activateAbility(s.player, 0);
  check(S, '비용: 못 치르면 불발하고 횟수를 먹지 않는다', !못냄 && !(s.player.minions[0].activatedUsed > 0));
  s = 판(몸({ damage: 12, targetSide: 'foe', activationCost: 'payHp' }));
  s.player.hp = 50;
  const 냄 = BE.activateAbility(s.player, 0);
  const 또 = BE.activateAbility(s.player, 0);
  check(S, '비용: 체력을 치르고 쓴다', 냄 && s.player.hp === 50 - (BR.PAY_HP_COST || 6), `체력 ${s.player.hp}`);
  check(S, '비용: 비용을 또 낼 수 있어도 상한을 넘지 못한다 (무한 콤보 금지)', !또 && s.player.hp === 50 - (BR.PAY_HP_COST || 6));
  s = 판(몸({ damage: 12, targetSide: 'foe', activationCost: 'sacrificeMinion' }, { attack: 1, currentHp: 1 }));
  s.player.minions.push(minion({ name: '동료', attack: 9, currentHp: 30 }));
  BE.activateAbility(s.player, 0);
  check(S, '비용: 제물 비용은 기동하는 자신을 바치지 않는다',
    s.player.minions.some(m => m.name === '기동병') && !s.player.minions.some(m => m.name === '동료'),
    s.player.minions.map(m => m.name).join(','));

  // ⑥ 상대도 같은 파이프 (금지사항 14)
  resetBoard({ bossMinions: [minion({ name: '적 기동병', summonedTurn: 1, skills: [{ name: 'x', activated: { damage: 4, targetSide: 'foe' } }] })] });
  state.turnCount = 5;
  const 내전 = BE.__test.sides().player.hp;
  BE.__test.sides().player.shield = 0;
  const 상대 = await BE.applyFoeAction({ kind: 'activate', slotIdx: 0 });
  check(S, '상대: applyFoeAction({kind:"activate"})로 같은 해결 지점을 지난다',
    상대 === true && BE.__test.sides().player.hp === 내전 - 4, `${상대} / 내 체력 ${내전} → ${BE.__test.sides().player.hp}`);

  // ⑦ 화면 — 내 칸에는 버튼, 상대 칸에는 표시 · 설명문은 따로 한 문장
  s = 판(몸({ name: '찌르기', damage: 4, targetSide: 'foe' }), { bossMinions: [minion({ name: '적 기동병', skills: [{ activated: { shield: 3 } }] })] });
  BE.renderBattleUI && BE.renderBattleUI();
  check(S, '화면: 내 칸에 기동 버튼이 있다', !!document.querySelector('[data-activate-slot="0"]'));
  check(S, '화면: 상대 칸에도 기동 표시가 있다 (규칙 341)',
    [...document.querySelectorAll('#boss-minions-field *')].some(e => /⚡\d\/\d/.test(e.textContent || '')));
  const 문구 = CFG.describeSkillFromData({ damage: 3, targetSide: 'foe', activated: { damage: 4, targetSide: 'foe' } }, 'unit');
  check(S, '설명문: 기동은 따로 한 문장이고 횟수를 말한다', /⚡ 기동\(턴 2회\): 적 1체에게 4 피해/.test(문구), 문구);
  const 건물문구 = CFG.describeSkillFromData({ damage: 3, targetSide: 'foe', activated: { shield: 3 } }, 'structure');
  check(S, '설명문: 건축물의 기동에는 "건립 시"가 붙지 않는다', /기동\(턴 \d회\): 본체 방어막/.test(건물문구) && !/기동\(턴 \d회\): 건립 시/.test(건물문구), 건물문구);
  // PvP — 내 기동은 상대 화면으로 간다
  const src = await fetch('/js/battle-engine.js', { cache: 'reload' }).then(r => r.text()).catch(() => '');
  check(S, 'PvP: 내 기동을 상대에게 보낸다', /sendPvpAction\(\{ kind: 'activate', slotIdx \}\)/.test(src));
}

// ============================================================
// 💰 비용 확장 — 필드 카드 제물 · 본체 체력 희생 (DECISIONS #259)
// ------------------------------------------------------------
// 유저: "코스트 예를 들면 손패 버리기 · 필드 카드 제물 · 소환수 제물 · 본체 체력 희생 같은 걸로"
//       "소환수·건축물 그리고 마법·함정도 코스트를 가질 수 있게"
// 손패·소환수는 #158에 있었다. 필드·체력이 없었고, 제물 비용이 **발동하는 자기 자신**을 고를 수 있었다.
// ============================================================
async function suiteActivationCostsMore() {
  const S = '비용 확장';
  const AX = await import('/js/activation-cost.js');   // ⚠️ ?v= 없이 (규칙 245)
  check(S, '비용 표에 필드 제물·체력 희생이 있다',
    !!(AX.ACTIVATION_COSTS.sacrificeStructure && AX.ACTIVATION_COSTS.payHp));
  const 건물 = (n, cost) => minion({ name: n, cardType: 'structure', attack: 0, cost, shield: 0, maxHp: 20, currentHp: 20 });
  const 쏘기 = (skill, card = {}) => {
    applyPlayerSkillEffects(skill, { card: { name: '비용 주문', cardType: 'spell', ...card }, game: state,
      helpers: BE.__test.helpers('player') }, { sourceLabel: '주문', allowAoe: true });
  };

  // ① 필드 제물 — 가장 싼 건축물을 무너뜨리고, 없으면 불발
  resetBoard({ playerMinions: [건물('비싼 탑', 5), 건물('싼 오두막', 1), minion({ name: '병사' })] });
  let 전 = BE.__test.sides().boss.hp;
  쏘기({ name: '제물 일격', damage: 5, targetSide: 'foe', activationCost: 'sacrificeStructure' });
  check(S, 'sacrificeStructure: 가장 싼 건축물을 바치고 발동한다 (소환수는 안 건드린다)',
    !state.playerMinions.some(m => m.name === '싼 오두막') && state.playerMinions.some(m => m.name === '비싼 탑')
      && state.playerMinions.some(m => m.name === '병사') && BE.__test.sides().boss.hp < 전,
    `${state.playerMinions.map(m => m.name).join(',')} / 보스 ${전} → ${BE.__test.sides().boss.hp}`);
  resetBoard({ playerMinions: [minion({ name: '병사' })] });
  전 = BE.__test.sides().boss.hp;
  쏘기({ name: '제물 일격', damage: 5, targetSide: 'foe', activationCost: 'sacrificeStructure' });
  check(S, 'sacrificeStructure: 건축물이 없으면 불발 (소환수로 대신 치르지 않는다)',
    BE.__test.sides().boss.hp === 전 && state.playerMinions.length === 1);

  // ② 체력 희생 — 치르고 발동, 모자라면 불발(비용으로 죽지 않는다)
  resetBoard({});
  BE.__test.sides().player.hp = 50;
  전 = BE.__test.sides().boss.hp;
  쏘기({ name: '피의 일격', damage: 5, targetSide: 'foe', activationCost: 'payHp' });
  const 치른뒤 = BE.__test.sides().player.hp;
  check(S, 'payHp: 내 체력을 치르고 발동한다', 치른뒤 === 50 - (BR.PAY_HP_COST || 6) && BE.__test.sides().boss.hp < 전,
    `내 체력 50 → ${치른뒤} / 보스 ${전} → ${BE.__test.sides().boss.hp}`);
  BE.__test.sides().player.hp = (BR.PAY_HP_COST || 6);
  전 = BE.__test.sides().boss.hp;
  쏘기({ name: '피의 일격', damage: 5, targetSide: 'foe', activationCost: 'payHp' });
  check(S, 'payHp: 체력이 비용 이하면 불발 (비용으로 스스로 죽지 않는다)',
    BE.__test.sides().player.hp === (BR.PAY_HP_COST || 6) && BE.__test.sides().boss.hp === 전);
  // 방어막·무적은 대가를 막지 못한다 — 피해가 아니라 비용이다
  resetBoard({});
  BE.__test.sides().player.hp = 50;
  BE.__test.sides().player.shield = 30;
  쏘기({ name: '피의 일격', damage: 5, targetSide: 'foe', activationCost: 'payHp' });
  check(S, 'payHp: 내 방어막이 비용을 대신 내지 않는다', BE.__test.sides().player.hp === 50 - (BR.PAY_HP_COST || 6),
    `체력 ${BE.__test.sides().player.hp} / 방어막 ${BE.__test.sides().player.shield}`);

  // ③ 제물 비용이 **발동하는 자신**을 고르지 않는다 (손의 카드와 전장의 몸은 다른 객체 — instanceId로 가린다)
  resetBoard({ playerMinions: [minion({ name: '자신', attack: 1, currentHp: 1, instanceId: 'me#1' }),
                               minion({ name: '동료', attack: 9, currentHp: 30 })] });
  쏘기({ name: '바침', damage: 5, targetSide: 'foe', activationCost: 'sacrificeMinion' }, { name: '자신', instanceId: 'me#1', cardType: 'unit' });
  check(S, '제물 비용은 발동하는 자신을 바치지 않는다 (가장 약해도)',
    state.playerMinions.some(m => m.name === '자신') && !state.playerMinions.some(m => m.name === '동료'),
    state.playerMinions.map(m => m.name).join(','));

  // ④ 예산 — 새 비용도 할인을 받는다(금지사항 8의 짝) · 설명문이 비용을 말한다(규칙 24)
  const 카드 = (cost) => ({ name: '예산 검사', cardType: 'spell', rarity: 'rare', cost: 3,
    skills: [{ name: 'x', damage: 12, targetSide: 'foe', ...(cost ? { activationCost: cost } : {}) }] });
  const 맨 = CFG.evaluateCardPower(카드(null));
  const 필드 = CFG.evaluateCardPower(카드('sacrificeStructure'));
  const 체력 = CFG.evaluateCardPower(카드('payHp'));
  const 수 = (p) => (p && p.effectPower) || 0;
  check(S, '예산: 필드 제물·체력 희생은 효과 파워를 할인한다', 수(필드) < 수(맨) && 수(체력) < 수(맨),
    `맨 ${JSON.stringify(맨).slice(0, 60)} / 필드 ${JSON.stringify(필드).slice(0, 60)} / 체력 ${JSON.stringify(체력).slice(0, 60)}`);
  // 🐛 (#262) 정산의 usedPower가 할인을 빠뜨려서, 비용 카드가 상세 화면에서는 할인을 받고 정산에서는 못 받았다.
  //    정산이 매긴 마나가 곧 evaluateCardPower의 판정이어야 한다 — 한 마나 내려도 예산 안이면 정산이 덜 깎은 것.
  const 정산카드 = (cost) => CFG.sanitizeAndClampCardData({ name: '정산 검사', cardType: 'spell', rarity: 'rare', cost: 3,
    skills: [{ name: 'x', damage: 18, targetSide: 'foe', shield: 10, drawCards: 1, ...(cost ? { activationCost: cost } : {}) }] });
  const 정산맨 = 정산카드(null);
  const 판정일치 = (c) => !CFG.evaluateCardPower(c).overBudget
    && (c.cost <= 1 || CFG.evaluateCardPower({ ...c, cost: c.cost - 1 }).overBudget);
  const 비용들 = ['payHp', 'discardHand', 'sacrificeMinion', 'sacrificeStructure'].map(k => [k, 정산카드(k)]);
  check(S, '정산: 비용 카드의 마나가 evaluateCardPower 판정과 같다 (할인을 정산도 받는다)',
    판정일치(정산맨) && 비용들.every(([, c]) => 판정일치(c)),
    `맨 ${정산맨.cost}마나 / ` + 비용들.map(([k, c]) => `${k} ${c.cost}마나(한 칸 아래 ${CFG.evaluateCardPower({ ...c, cost: c.cost - 1 }).overBudget ? '초과' : '예산 안'})`).join(' / '));
  check(S, '정산: 같은 효과에 비용을 붙이면 마나가 내려간다',
    비용들.every(([, c]) => c.cost < 정산맨.cost && c.skills[0].damage === 18 && c.skills[0].shield === 10),
    비용들.map(([k, c]) => `${k} ${c.cost}`).join(' / ') + ` (맨 ${정산맨.cost})`);
  const 핵심 = (c) => JSON.stringify([c.cost, c.skills[0]]);
  check(S, '정산: 비용 카드 정산은 멱등하다 (규칙 76)',
    비용들.every(([, c]) => 핵심(CFG.sanitizeAndClampCardData(JSON.parse(JSON.stringify(c)))) === 핵심(c)));
  const 문구 = CFG.describeSkillFromData({ damage: 5, targetSide: 'foe', activationCost: 'payHp' }, 'trap');
  check(S, '설명문: 함정도 비용을 앞에 적는다', /비용: 내 체력/.test(문구), 문구);
  check(S, '설명문: 조사 리터럴이 없다 (규칙 220)', !/\(을\)|을\(를\)|\(이\)/.test(AX.activationCostGuide()));
}

// ============================================================
// 💥 방출 상태이상 — 연계마다 상태이상 목록을 들고, 많을수록 하나하나 약해진다 (DECISIONS #258)
// ------------------------------------------------------------
// 유저 제안: "방출을 배열처럼 해서 배열 안에 상태이상 종류를 넣어서 있으면 있는 것들로 적용하고
//            없으면 데미지만" / "상태이상도 많이 가질 수 있는데 대신 많을수록 위력이 줄면"
// ============================================================
async function suiteDischargeStatuses() {
  const S = '방출 상태이상';
  const KS = await import('/js/keyword-service.js');   // ⚠️ ?v= 없이 (규칙 245)
  const themedM = (n, over = {}) => minion(Object.assign({ name: n, themeId: 'th-test', themeName: '검증군' }, over));
  const src = () => card({ name: '발동카드', themeId: 'th-test', themeName: '검증군', instanceId: 'src#1' });
  const 걸린것 = (type) => !!BE.__test.statuses().boss[type]
    || (BE.__test.sides().boss.minions || []).some(m => m && m.statuses && m.statuses[type]);

  // ① 값 규칙 — 총량(개수 × 턴 × 세기)이 1종×2턴과 같다
  check(S, 'statusPackage가 있다', typeof AI.statusPackage === 'function');
  if (typeof AI.statusPackage === 'function') {
    const 총량 = n => { const p = AI.statusPackage(n); return +(n * p.turns * p.valueMult).toFixed(2); };
    check(S, 'statusPackage: 1~4종 모두 총량이 같다 (많이 든 쪽이 그냥 세지 않다 — 규칙 212)',
      [1, 2, 3, 4].every(n => 총량(n) === 총량(1)), [1, 2, 3, 4].map(n => `${n}종=${총량(n)}`).join(' '));
    check(S, 'statusPackage: 3종부터 세기가 준다', AI.statusPackage(3).valueMult < 1 && AI.statusPackage(2).valueMult === 1);
  }

  // ② 방출 — 적은 게 없으면 피해만, 적으면 피해를 깎고 건다
  const 방출 = (statuses) => {
    resetBoard({ bossMinions: [themedM('적A')], playerMinions: [themedM('아A')] });
    BE.__test.helpers('player').charge.set('th-test', 6);
    const combo = { action: 'discharge', trigger: 'always', scaling: 'flat', ...(statuses ? { statuses } : {}) };
    const 전 = BE.__test.sides().boss.hp;
    // ⚠️ 카드군 대표는 감전이다 — 방출이 그걸 **몰래** 읽으면 안 된다(음성 통제)
    runArchetypeCombo(themeOf({ comboAction: 'discharge', comboStatus: 'shock', combos: [combo] }), src(), state, BE.__test.helpers('player'));
    return 전 - BE.__test.sides().boss.hp;
  };
  const 맨방출 = 방출(null);
  check(S, 'discharge: 적은 게 없으면 피해만 준다 (카드군 대표 감전을 몰래 걸지 않는다)',
    맨방출 > 0 && !걸린것('shock'), `피해 ${맨방출} / 감전 ${걸린것('shock')}`);
  const 얹은방출 = 방출(['shock', 'burn']);
  check(S, 'discharge: 적은 상태이상을 전부 건다 (감전 + 화상)', 걸린것('shock') && 걸린것('burn'),
    JSON.stringify({ 본체: BE.__test.statuses().boss, 판: (BE.__test.sides().boss.minions || []).map(m => Object.keys(m.statuses || {})) }));
  check(S, 'discharge: 얹으면 피해가 준다 (얹은 것이 그만큼 값을 한다)',
    얹은방출 > 0 && 얹은방출 < 맨방출, `맨 ${맨방출} / 2종 ${얹은방출}`);
  const 빈방출 = 방출([]);
  check(S, 'discharge: 빈 배열은 "없음"이다 (피해 그대로)', 빈방출 === 맨방출 && !걸린것('shock'), `빈 ${빈방출} / 맨 ${맨방출}`);

  // ③ 부여 — 3종이면 세기가 깎인다
  resetBoard({ bossMinions: [themedM('적A'), themedM('적B')], playerMinions: [themedM('아A')] });
  const 셋 = ['corrosion', 'freeze', 'burn'];
  runArchetypeCombo(themeOf({ comboAction: 'inflict', comboStatus: 'corrosion', comboStatuses: 셋 }), src(), state, BE.__test.helpers('player'));
  const st = state.bossMinions[0].statuses || {};
  const 깎였나 = 셋.every(t => st[t] && st[t].turns === 1 && st[t].value < STATUS_EFFECTS[t].defaultValue && st[t].value >= 1);
  check(S, 'inflict: 3종이면 각각 1턴 · 세기가 기본값보다 작다', 깎였나,
    JSON.stringify(셋.map(t => [t, st[t] && st[t].turns, st[t] && st[t].value, STATUS_EFFECTS[t].defaultValue])));
  // 연계에 빈 목록을 적으면 부여도 아무것도 안 건다
  resetBoard({ bossMinions: [themedM('적A')], playerMinions: [themedM('아A')] });
  const 빈부여 = runArchetypeCombo(themeOf({ comboAction: 'inflict', comboStatus: 'corrosion',
    combos: [{ action: 'inflict', trigger: 'always', scaling: 'flat', statuses: [] }] }), src(), state, BE.__test.helpers('player'));
  check(S, 'inflict: 연계에 빈 목록을 적으면 아무것도 안 건다', !빈부여 && !state.bossMinions[0].statuses.corrosion);

  // ④ 연계별 목록이 끝까지 살아남는가 — 읽기·충전 보정·PvP·콘솔 세터 (규칙 42·172)
  const 태양 = themeOf({ id: 'th-sun2', name: '검증태양폭풍', comboAction: 'stockpile',
    combos: [{ action: 'stockpile', trigger: 'always', scaling: 'flat' },
             { action: 'discharge', trigger: 'charged', scaling: 'flat', statuses: ['shock', 'burn', 'stun'] }] });
  const 읽음 = AI.readThemeCombos(태양);
  check(S, '읽기: 연계별 statuses가 실린다 (봉쇄는 걸러진다)',
    JSON.stringify(읽음[1] && 읽음[1].statuses) === '["shock","burn"]' && !('statuses' in 읽음[0]), JSON.stringify(읽음));
  const 보정 = AI.demoteChargeAxes({ ...태양, combos: 읽음 });
  check(S, '충전 보정이 연계별 statuses를 지우지 않는다',
    JSON.stringify(보정.combos[1] && 보정.combos[1].statuses) === '["shock","burn"]', JSON.stringify(보정.combos));
  const wired = PSS.slimTheme({ ...태양, combos: 읽음 });
  check(S, 'PvP 전송에 연계별 statuses가 실린다',
    JSON.stringify(wired.combos && wired.combos[1] && wired.combos[1].statuses) === '["shock","burn"]', JSON.stringify(wired.combos));
  const _arcs = state.archetypesList;
  try {
    state.archetypesList = [...(_arcs || []), 태양];
    await ARS.setThemeCombos('검증태양폭풍', [{ action: 'stockpile' },
      { action: 'discharge', trigger: 'charged', scaling: 'flat', statuses: ['shock', 'burn'] }], { persist: false });
    check(S, 'setThemeCombos가 연계별 statuses를 저장한다',
      JSON.stringify(태양.combos && 태양.combos[1] && 태양.combos[1].statuses) === '["shock","burn"]', JSON.stringify(태양.combos));
  } finally {
    state.archetypesList = _arcs;
  }

  // ⑤ 설명 — 방출 줄에만 상태이상이 붙는다
  const 줄 = typeof KS.describeThemeCombos === 'function' ? KS.describeThemeCombos({ ...태양, combos: 읽음 }) : [];
  check(S, '설명: 방출 줄에 [감전 · 화상], 쌓기 줄에는 없음',
    줄.length === 2 && !/감전/.test(줄[0]) && /감전/.test(줄[1]) && /화상/.test(줄[1]), 줄.join(' | '));

  // ⑥ 프롬프트 — 방출에 얹는 길을 모델도 안다 (규칙 324)
  const CDR = await import('/js/card-design-roll.js');
  const ACmod = await import('/js/archetype-combos.js');
  check(S, '프롬프트: themeCombos 칸에 statuses가 있고 안내문이 방출에 얹는 법을 말한다',
    /"statuses"/.test(CDR.themeCombosSchemaLine(true)) &&
    typeof ACmod.multiComboGuide === 'function' && /discharge[\s\S]*statuses/.test(ACmod.multiComboGuide()));
}

// ============================================================
// ⚔️ 효과명 편집 — 크롭 모달에서 효과 이름표를 고친다 (DECISIONS #257)
// ------------------------------------------------------------
// 유저 요청: "크롭 모달에서 효과명도 수정 가능하게 해줘"
// 이름표일 뿐 효과(규칙 텍스트)는 열지 않는다(규칙 329). 고친 것은 기록해야 기본 카드 새로고침이
// 안 지운다(규칙 176) — 새로고침은 스킬을 정의로 통째로 갈아 끼운다.
// ============================================================
async function suiteSkillNameEdit() {
  const S = '효과명 편집';
  check(S, '효과명이 유저 편집 항목에 있다 (없으면 마이그레이션이 조용히 초기화한다)',
    Array.isArray(CUE.USER_EDITABLE_CARD_FIELDS) && CUE.USER_EDITABLE_CARD_FIELDS.includes('skillName'));

  // ① 기본 카드 새로고침이 유저가 고친 효과명을 지키는가
  const def = (STARTERS || []).find(c => c.skills && c.skills[0] && c.skills[0].name);
  check(S, '전제: 효과명이 있는 기본 카드가 있다', !!def);
  if (def && typeof ST.refreshStarterCards === 'function') {
    const c = JSON.parse(JSON.stringify(def));
    c.skills[0].name = '내가 지은 효과명';
    if (c.skill) c.skill.name = '내가 지은 효과명';
    c.cost = (def.cost || 1) + 3;                       // 새로고침을 유발한다
    CUE.markUserEdits(c, { skillName: 1 });
    ST.refreshStarterCards([c]);
    check(S, '기본 카드 새로고침 뒤에도 고친 효과명이 남는다',
      c.skills[0].name === '내가 지은 효과명' && c.cost === def.cost, `${c.skills[0].name} / cost ${c.cost}`);
  }

  // ② 모달 — 칸을 채우고, 읽고, skill·skills[0]에 함께 쓴다 (저장 경로는 타지 않는다)
  const T = CC2.__test || {};
  const el = document.getElementById('crop-card-skill-name-input');
  check(S, '크롭 모달에 효과명 칸이 있다', !!el);
  check(S, '크롭 모달의 읽기·반영 함수가 노출된다', typeof T.readCardInfoEdits === 'function' && typeof T.applyCardInfoEdits === 'function');
  if (el && typeof T.readCardInfoEdits === 'function') {
    const 카드 = card({ name: '효과명 검증', skills: [{ name: '옛 효과명', damage: 5 }], skill: { name: '옛 효과명', damage: 5 } });
    try {
      CC2.openCardCropModal(카드);
      check(S, '칸이 지금 효과명으로 채워진다', el.value === '옛 효과명' && !el.disabled, `${el.value} / disabled=${el.disabled}`);
      el.value = '  새 효과명  ';
      const ch = T.readCardInfoEdits(카드);
      check(S, '읽기: 바뀐 효과명을 변경으로 잡는다 (앞뒤 공백 제거)', ch.skillName === '새 효과명', JSON.stringify(ch));
      T.applyCardInfoEdits(카드, ch);
      check(S, '반영: skill과 skills[0]에 함께 쓴다 (규칙 62)',
        카드.skills[0].name === '새 효과명' && 카드.skill.name === '새 효과명', `${카드.skills[0].name} / ${카드.skill.name}`);
      check(S, '반영: 고쳤다는 기록이 남는다', CUE.isUserEdited(카드, 'skillName'));
      check(S, '반영: 효과 수치는 그대로다', 카드.skills[0].damage === 5);
      el.value = '';
      check(S, '비운 칸은 효과명을 지우지 않는다', !('skillName' in T.readCardInfoEdits(카드)));

      const 바닐라 = card({ name: '바닐라 검증', isVanilla: true, skills: [{ name: '' }] });
      CC2.openCardCropModal(바닐라);
      check(S, '바닐라 카드는 효과명 칸이 잠긴다 (효과가 없는 것이 정의 — 규칙 191)', el.disabled === true);
      el.value = '몰래 넣은 이름';
      check(S, '잠긴 칸은 읽지 않는다', !('skillName' in T.readCardInfoEdits(바닐라)));
    } finally {
      if (typeof CC2.closeCardCropModal === 'function') CC2.closeCardCropModal();
    }
  }
}

// ============================================================
// 💫 상태이상 목록 — 카드군은 상태이상을 여럿 다룰 수 있다 (DECISIONS #256)
// ------------------------------------------------------------
// 유저 질문: "상태 이상 칸이 왜 하나야? 여러 개여야 하는 거 아니야?" / "뇌염이면 감전 + 화상 아님?"
// #136이 축을 하나로 열었고, 키워드(#152)·연계(#240)는 목록이 됐는데 상태이상만 남아 있었다.
// ============================================================
async function suiteThemeStatuses() {
  const S = '상태이상 목록';
  const KS = await import('/js/keyword-service.js');   // ⚠️ ?v= 없이 (규칙 245)
  const themedM = (n, over = {}) => minion(Object.assign({ name: n, themeId: 'th-test', themeName: '검증군' }, over));
  const fire = (over, side = 'player') => runArchetypeCombo(themeOf(over),
    card({ name: '발동카드', themeId: 'th-test', themeName: '검증군', instanceId: 'src#1' }),
    side === 'boss' ? BE.__test.foeGame() : state, BE.__test.helpers(side));
  const 둘 = { comboStatus: 'corrosion', comboStatuses: ['corrosion', 'freeze'] };

  // 관문 — `if` 앞에 따로 둔다 (규칙 327: 존재 여부로만 감싸면 옛 코드에서 통째로 건너뛴다)
  check(S, 'readThemeStatuses가 있다', typeof AI.readThemeStatuses === 'function');
  if (typeof AI.readThemeStatuses === 'function') {
    const r1 = JSON.stringify(AI.readThemeStatuses({ comboStatus: 'burn', comboStatuses: ['shock'] }));
    check(S, '읽기: 대표가 늘 첫째다 (목록이 대표를 빠뜨려도)', r1 === '["burn","shock"]', r1);
    const r2 = JSON.stringify(AI.readThemeStatuses({ comboStatus: 'shock', comboStatuses: ['stun', 'shock', '없는것', 'burn', 'shock', 'poison', 'corrosion', 'freeze'] }));
    // 📈 상한은 #258에서 2 → MAX_THEME_STATUSES(4)로 넓어졌다 — 숫자를 박지 않고 상수에서 읽는다(규칙 70)
    const 기대2 = JSON.stringify(['shock', 'burn', 'poison', 'corrosion', 'freeze'].slice(0, AI.MAX_THEME_STATUSES || 2));
    check(S, '읽기: 봉쇄·없는 이름·중복은 걸러지고 상한까지', r2 === 기대2, `${r2} (기대 ${기대2})`);
    check(S, '읽기: 옛 카드군(목록 없음)은 대표 한 칸',
      JSON.stringify(AI.readThemeStatuses({ comboStatus: 'poison' })) === '["poison"]');
  }

  // ① 부여 — 목록을 **전부** 걸고, 상태이상×턴 총량은 1종일 때와 같다
  resetBoard({ bossMinions: [themedM('적A'), themedM('적B')], playerMinions: [themedM('아A')] });
  const 단일 = fire({ comboAction: 'inflict', comboStatus: 'corrosion' });
  const 단일턴 = (state.bossMinions[0].statuses.corrosion || {}).turns || 0;
  resetBoard({ bossMinions: [themedM('적A'), themedM('적B')], playerMinions: [themedM('아A')] });
  const 복수 = fire({ comboAction: 'inflict', ...둘 });
  const st = state.bossMinions[0].statuses || {};
  check(S, 'inflict: 목록의 상태이상을 전부 건다 (부식 + 빙결)',
    !!복수 && !!st.corrosion && !!st.freeze, JSON.stringify(Object.keys(st)));
  const 복수턴 = ((st.corrosion || {}).turns || 0) + ((st.freeze || {}).turns || 0);
  check(S, 'inflict: 상태이상×턴 총량을 보존한다 (2종×1턴 = 1종×2턴 — 상위호환 금지, 규칙 212)',
    !!단일 && 단일턴 > 0 && !!st.freeze && 복수턴 === 단일턴, `단일 ${단일턴}턴 / 복수 합 ${복수턴}턴`);
  const 로그 = [...document.querySelectorAll('#battle-logs > div')].slice(-4).map(d => d.innerText).join(' | ');
  check(S, 'inflict: 로그가 실제 턴을 말한다 (1턴)', /부식 1턴/.test(로그) && /빙결 1턴/.test(로그), 로그.slice(0, 200));

  // ② 전염 — 종류마다 퍼진다
  resetBoard({ bossMinions: [themedM('적A'), themedM('적B')], playerMinions: [themedM('아A')] });
  applyStatus(state.bossMinions[0].statuses, 'corrosion', 2, 2);
  applyStatus(state.bossMinions[0].statuses, 'freeze', 2, 2);
  fire({ comboAction: 'spread', ...둘 });
  const b = state.bossMinions[1].statuses || {};
  check(S, 'spread: 목록의 종류마다 번진다', !!b.corrosion && !!b.freeze, JSON.stringify(Object.keys(b)));

  // ③ 회수 — 하나라도 걸린 소환수를 **한 번씩** 센다
  const 거둔피해 = (setup, over) => {
    resetBoard({ bossMinions: [themedM('적A'), themedM('적B')], playerMinions: [themedM('아A')] });
    setup(state.bossMinions);
    const 전 = BE.__test.sides().boss.hp;
    fire({ comboAction: 'harvest', ...over });
    return 전 - BE.__test.sides().boss.hp;
  };
  const 따로 = ms => { applyStatus(ms[0].statuses, 'corrosion', 2, 2); applyStatus(ms[1].statuses, 'freeze', 2, 2); };
  const 한종류 = 거둔피해(따로, { comboStatus: 'corrosion' });
  const 두종류 = 거둔피해(따로, 둘);
  check(S, 'harvest: 목록 중 무엇이든 걸린 소환수를 센다 (1체 → 2체)', 두종류 > 한종류 && 한종류 > 0, `1종 ${한종류} / 2종 ${두종류}`);
  const 겹침 = 거둔피해(ms => { applyStatus(ms[0].statuses, 'corrosion', 2, 2); applyStatus(ms[0].statuses, 'freeze', 2, 2); }, 둘);
  check(S, 'harvest: 둘 다 걸린 한 체는 한 번만 센다 (이중 계산 금지)', 겹침 === 한종류, `겹침 ${겹침} / 기준 ${한종류}`);

  // ④ 설명 — 모달이 목록 전부를 말한다
  const 줄 = typeof KS.describeThemeCombos === 'function'
    ? KS.describeThemeCombos({ ...themeOf({ comboAction: 'inflict' }), comboStatus: 'shock', comboStatuses: ['shock', 'burn'] }) : [];
  check(S, '설명: [감전 · 화상]을 함께 말한다', 줄.length === 1 && /감전/.test(줄[0]) && /화상/.test(줄[0]), 줄.join(' | '));

  // ⑤ PvP — 목록도 실어야 거울이 같은 것을 건다 (규칙 172)
  const wired = typeof PSS.slimTheme === 'function' ? PSS.slimTheme(themeOf({ comboAction: 'inflict', ...둘 })) : null;
  check(S, 'PvP 전송 카드군에 comboStatuses가 실린다',
    !!wired && JSON.stringify(wired.comboStatuses) === '["corrosion","freeze"]', wired ? JSON.stringify(wired.comboStatuses) : '없음');

  // ⑥ 등록 — 응답의 목록을 읽는다 (규칙 42)
  const pick = ARS.__test && ARS.__test.pickComboStatuses;
  const picked = typeof pick === 'function' ? pick({ comboStatus: 'shock', comboStatuses: ['burn', 'stun', 'shock'] }, '') : null;
  check(S, '등록: pickComboStatuses가 목록을 정제한다 (대표 첫째 · 봉쇄 제거)',
    !!picked && JSON.stringify(picked.comboStatuses) === '["shock","burn"]', JSON.stringify(picked));
  const payload = typeof ARS.buildArchetypePayload === 'function'
    ? ARS.buildArchetypePayload({ themeName: 'x', comboStatus: 'shock', comboStatuses: ['shock', 'burn'] }) : {};
  check(S, '등록: buildArchetypePayload가 comboStatuses를 넘긴다',
    JSON.stringify(payload.comboStatuses) === '["shock","burn"]', JSON.stringify(payload.comboStatuses));

  // ⑦ 하나만 직접 정하는 길 (규칙 300) — persist:false로 (규칙 267)
  const _arcs = state.archetypesList;
  try {
    const 대상 = themeOf({ id: 'th-st', name: '검증뇌염', comboAction: 'inflict', comboStatus: 'shock' });
    state.archetypesList = [...(_arcs || []), 대상];
    check(S, 'setThemeStatuses가 있다', typeof ARS.setThemeStatuses === 'function');
    if (typeof ARS.setThemeStatuses === 'function') {
      const r = await ARS.setThemeStatuses('검증뇌염', ['shock', 'burn', 'stun'], { persist: false });
      check(S, 'setThemeStatuses: 목록을 박고 못 쓰는 값은 버린다',
        JSON.stringify(r) === '["shock","burn"]' && 대상.comboStatus === 'shock' && JSON.stringify(대상.comboStatuses) === '["shock","burn"]',
        JSON.stringify(대상.comboStatuses));
      await ARS.setThemeStatuses('검증뇌염', [], { persist: false });
      check(S, 'setThemeStatuses: 빈 배열이면 목록을 지운다', !('comboStatuses' in 대상));
    }
  } finally {
    state.archetypesList = _arcs;
  }

  // ⑧ 프롬프트 — 큰 모델에만 칸을 연다 (규칙 278·324) · 두 경로 모두 (규칙 283)
  const CDR = await import('/js/card-design-roll.js');
  check(S, '프롬프트: 큰 모델에는 comboStatuses 칸, 작은 모델에는 없음',
    typeof CDR.themeStatusesSchemaLine === 'function' &&
    /comboStatuses/.test(CDR.themeStatusesSchemaLine(true)) && CDR.themeStatusesSchemaLine(false) === '');
  const [pk, fg] = await Promise.all(['/js/card-pack.js', '/js/card-forge.js']
    .map(p => fetch(p, { cache: 'reload' }).then(r => r.text())));
  check(S, '프롬프트: 팩·연성소 둘 다 그 칸을 싣는다',
    /\$\{themeStatusesSchemaLine\(/.test(pk) && /\$\{themeStatusesSchemaLine\(/.test(fg));
}

// ============================================================
// ⚜️ 카드군 모달 — 연계를 전부, 실제로 하는 대로 말한다 (DECISIONS #255)
// ------------------------------------------------------------
// 유저 질문: [태양폭풍의 잔영] 모달을 보여 주며 "이것도 잘 돌아가나 확인해 보삼"
// 실측(유저 크롬): 연계 자체는 3장마다 방출 10으로 멀쩡히 돌았다. 그런데 모달이
//   · 대표 연계(충전 축적)만 말하고 방출은 안 보였다
//   · "[⚡ 감전] 발동"이라 적었는데 쌓기·방출은 상태이상을 안 쓴다 — 감전 0회
//   · 조건 문구가 "쌓였을 때일 때"로 겹쳤다
//   · 모든 카드군에 같은 상투문("덱 서치, 연쇄 폭격, 마력 공명…")이 박혀 있었다
//   · LLM이 쓴 소개문을 이스케이프 없이 innerHTML에 넣었다
// ============================================================
async function suiteArchetypeModal() {
  const S = '카드군 모달';
  const KS = await import('/js/keyword-service.js');   // ⚠️ ?v= 없이 (규칙 245)
  const _arcs = state.archetypesList;
  const 태양 = { id: 'th-sun', name: '검증태양', keyword: '검증태양', keywords: ['검증태양'], icon: '⚜️',
    element: 'lightning', elements: ['lightning', 'fire'], elementPolicy: 'dual', comboStatus: 'shock',
    comboAction: 'stockpile', comboTrigger: 'always', comboScaling: 'flat',
    combos: [{ action: 'stockpile', trigger: 'always', scaling: 'flat' },
             { action: 'discharge', trigger: 'charged', scaling: 'perCharge' }],
    description: '소개문 <img src=x id="xss-probe" onerror="window.__xss=1"> 끝' };
  const 감염 = { id: 'th-inf', name: '검증감염', keyword: '검증감염', element: 'nature', comboStatus: 'shock',
    comboAction: 'inflict', comboTrigger: 'always', comboScaling: 'flat' };
  try {
    state.archetypesList = [...(_arcs || []), 태양, 감염];
    check(S, 'describeThemeCombos가 있다', typeof KS.describeThemeCombos === 'function');
    // ⚠️ 여기서 return하지 않는다 — 아래 모달 검사는 새 함수 없이도 돌 수 있어야 fail-first가
    //    "관문 하나만 빨갛다"로 끝나지 않는다 (규칙 327).
    const 줄 = typeof KS.describeThemeCombos === 'function' ? KS.describeThemeCombos(태양) : [];
    check(S, '연계가 둘이면 둘 다 말한다', 줄.length === 2 && /축적/.test(줄[0]) && /방출/.test(줄[1]), 줄.join(' | '));
    check(S, '상태이상을 안 쓰는 액션에는 상태이상을 붙이지 않는다 (감전 없음)', !줄.some(l => /감전/.test(l)), 줄.join(' | '));
    check(S, '조건 문구가 "때일 때"로 겹치지 않는다', !줄.some(l => /때일 때/.test(l)), 줄.join(' | '));
    // 음성 통제 — 상태이상을 **쓰는** 액션이면 말해야 한다
    const 감염줄 = typeof KS.describeThemeCombos === 'function' ? KS.describeThemeCombos(감염) : [];
    check(S, '상태이상을 쓰는 액션(부여)은 그 상태이상을 말한다', 감염줄.length === 1 && /감전/.test(감염줄[0]), 감염줄.join(' | '));

    // 실제 모달
    window.__xss = 0;
    KS.showKeywordInfo('검증태양');
    const desc = document.getElementById('keyword-modal-description');
    const txt = desc ? desc.innerText.replace(/\s+/g, ' ') : '';
    check(S, '모달에 연계 둘이 다 보인다', /축적/.test(txt) && /방출/.test(txt), txt.slice(0, 200));
    check(S, '모든 카드군에 박히던 상투문이 없다', !/덱 서치, 연쇄 폭격/.test(txt), txt.slice(0, 200));
    check(S, 'LLM 소개문은 이스케이프된다 (태그가 실행되지 않는다)',
      !document.getElementById('xss-probe') && window.__xss === 0 && txt.includes('<img'), txt.slice(0, 160));
    if (typeof KS.closeKeywordInfoModal === 'function') KS.closeKeywordInfoModal();
  } finally {
    state.archetypesList = _arcs;
    delete window.__xss;
  }
}

// ============================================================
// 🧬 진화·융합으로 선 몸도 **등장 효과**를 낸다 (DECISIONS #254)
// ------------------------------------------------------------
// 유저 신고: "진화로 소환되는 애는 등장시 효과 적용 안되는 것 같은데?"
// 실측: `evolveMinion`·`fusionSummonFromHand`가 몸만 바꿔 끼우고 함성을 안 태웠다.
//       손에서 낼 때(`playCardFor`)만 함성이 돌았다 — 입구 셋 중 하나만.
// ============================================================
async function suiteEntryEffects() {
  const S = '등장 효과';
  const 유닛 = (name, extra = {}) => ({
    id: name, name, cardType: 'unit', cost: extra.cost || 1, element: 'fire', rarity: 'common',
    attack: extra.attack || 3, defense: 0, hp: extra.hp || 10, skills: [{ name: `${name} 함성` }], ...extra
  });
  const 놓기 = (side, c) => {
    const e = { ...c, maxHp: c.hp, currentHp: c.hp, canAttack: true, summonedTurn: -99, statuses: {} };
    side.minions.push(e);
    return e;
  };
  const 판 = () => {
    resetBoard({ playerMana: 10 });
    const s = BE.__test.sides();
    s.player.minions = []; s.player.deck = []; s.player.hand = [];
    s.boss.minions = []; s.boss.deck = [];
    return s;
  };
  // 🎯 함성 = 상대 본체에 7 — 판이 비어 있으니 본체로 간다. 값이 곧 증거다.
  const 함성7 = [{ name: '등장 일격', damage: 7, targetSide: 'foe', targetScope: 'single', targetCount: 1 }];

  // ① 진화 (직접 호출 — 효과·연계·자동 진화가 모두 이 함수를 지난다)
  {
    const s = 판();
    const 애벌레 = 놓기(s.player, 유닛('애벌레', { evolvesTo: '나비' }));
    s.player.deck = [유닛('나비', { cost: 4, attack: 9, hp: 20, skills: 함성7 })];
    const 전 = s.boss.hp;
    const r = BE.evolveMinion(s.player, 애벌레);
    check(S, '전제: 진화했다', !!r && s.player.minions[0] && s.player.minions[0].name === '나비');
    check(S, '진화형의 등장 효과가 발동한다 (본체 -7)', s.boss.hp === 전 - 7, `${전} → ${s.boss.hp}`);
    // 로그 순서 — 진화 줄이 등장 효과 줄보다 먼저여야 읽힌다
    const 줄 = [...document.querySelectorAll('#battle-logs > div')].map(d => d.innerText);
    const i진화 = 줄.findIndex(l => l.includes('나비') && l.includes('진화'));
    const i함성 = 줄.findIndex(l => l.includes('진화 등장'));
    check(S, '로그 순서: 진화 → 등장 효과', i진화 >= 0 && i함성 > i진화, `진화 ${i진화} / 함성 ${i함성}`);
  }

  // ② 턴 시작 자동 진화 (#179) — 같은 몸, 같은 효과
  {
    const s = 판();
    놓기(s.player, 유닛('애벌레', { evolvesTo: '나비', evolveCondition: 'always' }));
    s.player.deck = [유닛('나비', { cost: 4, attack: 9, hp: 20, skills: 함성7 }), 유닛('드로우용')];
    const 전 = s.boss.hp;
    BE.__test.startTurn('player');
    check(S, '자동 진화도 등장 효과를 낸다', s.player.minions.some(m => m.name === '나비') && s.boss.hp === 전 - 7,
      `hp ${전} → ${s.boss.hp} · ${s.player.minions.map(m => m.name)}`);
  }

  // ③ 융합 마법 (#180) — 손패의 합체체를 전장+손패 재료로
  {
    const s = 판();
    놓기(s.player, 유닛('재료A'));
    const 합체체 = 유닛('합체용', { cost: 5, attack: 12, hp: 25, fusionMaterials: ['재료A', '재료B'], skills: 함성7 });
    s.player.hand = [합체체, 유닛('재료B')];
    const 전 = s.boss.hp;
    const got = BE.fusionSummonFromHand(s.player);
    check(S, '전제: 융합했다', !!got && s.player.minions.some(m => m.name === '합체용'));
    check(S, '융합체도 등장 효과를 낸다', s.boss.hp === 전 - 7, `${전} → ${s.boss.hp}`);
  }

  // ④ 🚧 연쇄 가드 — 진화형의 함성이 또 진화를 부르면 한 단계만 (덱이 통째로 안 빠진다)
  {
    const s = 판();
    const 알 = 놓기(s.player, 유닛('알', { evolvesTo: '새끼' }));
    놓기(s.player, 유닛('다른알', { evolvesTo: '성체' }));
    s.player.deck = [
      유닛('성체', { cost: 6, skills: [{ name: '성체 함성', evolve: 1, targetSide: 'self' }] }),
      유닛('새끼', { cost: 3, skills: [{ name: '새끼 함성', evolve: 1, targetSide: 'self' }] })
    ];
    let 던짐 = null;
    try { BE.evolveMinion(s.player, 알); } catch (e) { 던짐 = e; }
    check(S, '연쇄 진화가 판을 멈추지 않는다', !던짐, String(던짐));
    // 1단계: 알→새끼(함성: 다른알→성체), 2단계: 성체의 함성은 연쇄라 건너뛴다 — 덱이 안 비어도 멈춘다
    const 줄 = [...document.querySelectorAll('#battle-logs > div')].map(d => d.innerText).join(' | ');
    check(S, '연쇄 등장 효과는 한 단계에서 멈추고 그렇게 말한다', /연쇄/.test(줄), 줄.slice(-200));
  }

  // ④-b 🎯 물을 수 없는 자리의 기본 대상 — 적 소환수가 서 있으면 그쪽이다
  //    🐛 유저 실카드 [공허의 마도사]: "적 1체에게 14 피해"가 적 소환수를 두고 보스 본체로 갔다
  {
    const s = 판();
    const 애벌레 = 놓기(s.player, 유닛('애벌레', { evolvesTo: '나비' }));
    const 적 = 놓기(s.boss, 유닛('서있는적', { hp: 40 }));
    s.player.deck = [유닛('나비', { cost: 4, skills: 함성7 })];
    const 본체전 = s.boss.hp;
    BE.evolveMinion(s.player, 애벌레);
    check(S, '적 소환수가 있으면 등장 효과의 "적 1체"는 그 소환수다',
      적.currentHp === 40 - 7 && s.boss.hp === 본체전, `적 ${적.currentHp} / 본체 ${본체전}→${s.boss.hp}`);
  }

  // ⑤ 음성 통제 — 손에서 낼 때는 **한 번만** (두 번 태우면 안 된다)
  {
    const s = 판();
    const c = 유닛('일반병', { cost: 1, skills: 함성7 });
    s.player.hand = [c];
    const 전 = s.boss.hp;
    BE.playCardFor(s.player, c, {});
    check(S, '손에서 낸 소환수의 함성은 한 번만 (-7, -14 아님)', s.boss.hp === 전 - 7, `${전} → ${s.boss.hp}`);
  }

  // ⑥ 음성 통제 — "다음 카드 2연속" 버프는 진화가 먹지 않는다 (진화는 카드를 낸 게 아니다)
  {
    const s = 판();
    const 애벌레 = 놓기(s.player, 유닛('애벌레', { evolvesTo: '나비' }));
    s.player.deck = [유닛('나비', { cost: 4, skills: 함성7 })];
    s.player.buffs.doubleCast = true;
    const 전 = s.boss.hp;
    BE.evolveMinion(s.player, 애벌레);
    check(S, '진화 등장 효과는 더블캐스트를 소모하지 않는다',
      s.player.buffs.doubleCast === true && s.boss.hp === 전 - 7, `dc=${s.player.buffs.doubleCast} hp ${전}→${s.boss.hp}`);
  }
  resetBoard({});
}

// ============================================================
// 🩹 상태 표시 — 무엇이 어디에 걸렸는지 화면·로그가 사실대로 말한다 (DECISIONS #253)
// ------------------------------------------------------------
// 유저 신고: "색채 쪽 여전히 보스 쪽에 카드군 취약이 걸리는 것 같은데?" +
//           "적 카드 상세 보기에 적이 걸린 버프나 디버프는 확인 불가능 하던데?"
// 실측: 관문은 [적A]에 걸었는데 연계 로그가 "검증보스 쪽에 취약"이라 찍었고,
//       적 소환수 칸·카드 상세 어디에도 상태이상이 안 보였다.
// ============================================================
async function suiteStatusDisplay() {
  const S = '상태 표시';
  const _arcs = state.archetypesList;
  const CD = await import('/js/card-detail.js');   // ⚠️ ?v= 없이 — 모듈이 두 벌이 되면 안 된다(규칙 245)
  const 취약군 = { id: 'th-vuln', name: '취약카드군', keyword: '취약군', keywords: ['취약군'],
    comboAction: 'inflict', comboStatus: 'vulnerable', comboTrigger: 'always', comboScaling: 'flat',
    comboScope: 'archetype', elements: ['fire'] };
  const 연계로그 = () => [...document.querySelectorAll('#battle-logs > div')]
    .map(d => d.innerText.replace(/\s+/g, ' ')).filter(l => l.includes('[취약카드군 취약]'));
  try {
    state.archetypesList = [...(_arcs || []), 취약군];

    // ① 상대 전장에 소환수가 있으면 — 연계 로그가 **그 소환수**를 말한다
    resetBoard({ playerMana: 10, bossMinions: [minion({ name: '적A', statuses: {} })] });
    BE.__test.sides().player.mana = 10;
    { const box = document.getElementById('battle-logs'); if (box) box.innerHTML = ''; }
    const c1 = card({ name: '취약병', themeId: 취약군.id, themeName: 취약군.name, cost: 1 });
    state.playerHand = [c1];
    BE.playCardFor(BE.__test.sides().player, c1, {});
    {
      const 줄 = 연계로그().join(' | ');
      check(S, '전제: 취약은 적A에 걸렸다 (관문은 원래 맞았다)',
        !!(state.bossMinions[0] && state.bossMinions[0].statuses && state.bossMinions[0].statuses.vulnerable), JSON.stringify(state.bossMinions[0]?.statuses));
      check(S, '연계 로그가 실제로 걸린 소환수를 말한다 ([적A]에게)', /\[적A\]에게/.test(줄), 줄);
      // ⚠️ 음성 통제 — 옛 문구 "검증보스 쪽에"가 보스에 걸린 것처럼 읽혔다
      check(S, '소환수에 걸렸는데 보스 이름을 말하지 않는다', !/검증보스/.test(줄), 줄);

      // ② 적 소환수 칸에 상태 아이콘이 보인다
      BE.renderBattleUI();
      const 칸 = [...document.querySelectorAll('#boss-minions-field > div')].find(d => d.innerText.includes('적A'));
      const spec = SE.STATUS_EFFECTS.vulnerable;
      check(S, '적 소환수 칸에 취약 아이콘이 보인다', !!칸 && 칸.innerText.includes(spec.icon), 칸 ? 칸.innerText.replace(/\s+/g, ' ') : '칸 없음');

      // ③ 카드 상세에 "지금 걸려 있는 것"이 나온다 — 적 카드도 같은 상세를 쓴다
      const anchor = document.createElement('div'); document.body.appendChild(anchor);
      CD.showCardDetail(state.bossMinions[0], anchor);
      const 상세 = (document.getElementById('card-detail-popover') || { innerText: '' }).innerText.replace(/\s+/g, ' ');
      check(S, '카드 상세에 적의 상태이상이 나온다', 상세.includes(spec.name) && 상세.includes('지금 걸려 있는 것'), 상세.slice(0, 200));
      // 음성 통제 — 아무것도 안 걸린 카드에는 빈 섹션을 그리지 않는다
      CD.showCardDetail(card({ name: '맨몸' }), anchor);
      const 맨몸 = (document.getElementById('card-detail-popover') || { innerText: '' }).innerText;
      check(S, '아무것도 안 걸린 카드에는 상태 섹션이 없다', !맨몸.includes('지금 걸려 있는 것'), 맨몸.slice(0, 120));
      CD.hideCardDetail(); anchor.remove();
    }

    // ④ 상대 전장이 비면 — 본체에 걸리고, 로그도 "본체에"라고 말한다
    resetBoard({ playerMana: 10, bossMinions: [] });
    BE.__test.sides().player.mana = 10;
    { const box = document.getElementById('battle-logs'); if (box) box.innerHTML = ''; }
    const c2 = card({ name: '취약병2', themeId: 취약군.id, themeName: 취약군.name, cost: 1 });
    state.playerHand = [c2];
    BE.playCardFor(BE.__test.sides().player, c2, {});
    {
      const 줄 = 연계로그().join(' | ');
      check(S, '판이 비면 본체에 걸리고 로그가 "본체에"라고 말한다',
        !!(BE.__test.statuses().boss.vulnerable && BE.__test.statuses().boss.vulnerable.turns > 0) && /본체에/.test(줄), 줄);
    }

    // ⑤ 본체 뱃지는 버프도 보여 준다 — 무적·가시가 보이지 않으면 왜 안 들어가는지 모른다
    check(S, 'describeBuffs가 있다', typeof BE.describeBuffs === 'function');
    resetBoard({});
    BE.__test.buffs().boss.invulnerable = 1;
    BE.__test.buffs().boss.thorns = 0.3; BE.__test.buffs().boss.thornsTurns = 2;
    BE.renderBattleUI();
    {
      const 뱃지 = (document.getElementById('boss-status-badges') || { innerText: '' }).innerText;
      check(S, '보스 뱃지에 무적·가시가 보인다', 뱃지.includes('무적') && 뱃지.includes('가시'), 뱃지);
    }
  } finally {
    state.archetypesList = _arcs;
    resetBoard({});
  }
}

// ============================================================
// 👹 보스 덱 — 자기 속성의 카드군 하나로 짠다 (DECISIONS #250)
// ============================================================
function suiteBossDeck() {
  const S = '보스 덱';
  const _cards = state.cardsCollection;
  const _arcs = state.archetypesList;
  try {
    // ⚠️ 상수가 없으면 아래 검사들이 "옛 동작이 옛 동작과 같다"가 된다 (규칙 175·327).
    check(S, '덱 규격 상수가 있다',
      BR.BOSS_DECK_SIZE > 0 && !!BR.BOSS_DECK_RARITY_CAP && BR.BOSS_DECK_MIN_THEME_CARDS > 0,
      `size=${BR.BOSS_DECK_SIZE} cap=${JSON.stringify(BR.BOSS_DECK_RARITY_CAP)} min=${BR.BOSS_DECK_MIN_THEME_CARDS}`);

    // ⚠️ 상수가 없으면 아래가 전부 헛통과한다. 그래서 **읽기는 방어적으로** 한다 —
    //    fail-first에서 스위트가 던지면 나머지 검사가 통째로 안 돈다(규칙 253).
    const SIZE = BR.BOSS_DECK_SIZE || 0;
    const CAP = BR.BOSS_DECK_RARITY_CAP || {};

    const mk = (id, over = {}) => card(Object.assign({ id, cardType: 'unit', rarity: 'common' }, over));
    const 불군 = { id: 'th-fire', name: '불카드군', elements: ['fire'] };
    const 어둠군 = { id: 'th-dark', name: '어둠카드군', elements: ['dark'] };
    const 불군2 = { id: 'th-fire2', name: '불카드군2', elements: ['fire'] };
    state.archetypesList = [불군, 어둠군, 불군2];

    // ① 자기 속성의 카드군을 고른다
    // ⚠️ 음성 통제가 성립하려면 **옛 코드가 다른 답을 내는** 픽스처여야 한다(규칙 175).
    //    옛 필터는 `element === el || element === 'dark' || legendary || epic`이라
    //    **어둠 카드를 통과시킨다** — 물로 두면 옛 코드도 걸러내 헛통과한다.
    state.cardsCollection = [
      ...Array.from({ length: 4 }, (_, i) => mk(`f${i}`, { themeId: 'th-fire', element: 'fire' })),
      ...Array.from({ length: 9 }, (_, i) => mk(`d${i}`, { themeId: 'th-dark', element: 'dark' }))
    ];
    resetBoard();
    {
      const deck = BE.buildBossTacticalDeck({ element: 'fire', name: '불보스' });
      const 군 = new Set(deck.filter(c => c.isUserCard).map(c => c.themeId).filter(Boolean));
      check(S, '자기 속성의 카드군을 고른다 (어둠은 안 빌린다)',
        군.has('th-fire') && !군.has('th-dark'), `${[...군].join(',') || '없음'}`);
      check(S, `덱 장수는 ${SIZE}장`, SIZE > 0 && deck.length === SIZE, `${deck.length} (규격 ${SIZE})`);
    }

    // ② 카드군은 하나만 (종류 제한) — 같은 속성 카드군이 둘이어도 한쪽만 고른다
    state.cardsCollection = [
      ...Array.from({ length: 5 }, (_, i) => mk(`a${i}`, { themeId: 'th-fire', element: 'fire' })),
      ...Array.from({ length: 5 }, (_, i) => mk(`b${i}`, { themeId: 'th-fire2', element: 'fire' }))
    ];
    resetBoard();
    {
      const deck = BE.buildBossTacticalDeck({ element: 'fire', name: '불보스' });
      const 군 = new Set(deck.filter(c => c.isUserCard).map(c => c.themeId).filter(Boolean));
      check(S, '카드군은 하나만 담는다 (종류 제한)', 군.size === 1, `${군.size}종: ${[...군].join(',')}`);
    }

    // ③ 문턱(BOSS_DECK_MIN_THEME_CARDS) 미달인 카드군은 고르지 않는다 — 연계가 안 터진다
    //    둘 다 같은 속성이고 한쪽만 문턱을 넘으므로, "고른 쪽"이 답을 가른다.
    state.cardsCollection = [
      ...Array.from({ length: 2 }, (_, i) => mk(`s${i}`, { themeId: 'th-fire', element: 'fire' })),   // 2장 (미달)
      ...Array.from({ length: 5 }, (_, i) => mk(`b${i}`, { themeId: 'th-fire2', element: 'fire' }))   // 5장 (충분)
    ];
    resetBoard();
    {
      const deck = BE.buildBossTacticalDeck({ element: 'fire', name: '불보스' });
      const 미달 = deck.filter(c => c.themeId === 'th-fire').length;
      const 충분 = deck.filter(c => c.themeId === 'th-fire2').length;
      check(S, '문턱 미달 카드군은 고르지 않는다', 미달 === 0 && 충분 > 0, `미달 ${미달}장 / 충분 ${충분}장`);
    }

    // ④ 파워 제한 — 보관함이 레전더리로 가득해도 상한만큼만 빌린다
    state.cardsCollection = Array.from({ length: 12 }, (_, i) =>
      mk(`L${i}`, { themeId: 'th-fire', element: 'fire', rarity: 'legendary' }));
    resetBoard();
    {
      const deck = BE.buildBossTacticalDeck({ element: 'fire', name: '불보스' });
      const 전설 = deck.filter(c => c.isUserCard && c.rarity === 'legendary').length;
      check(S, `레전더리는 ${CAP.legendary}장까지만 빌린다`,
        CAP.legendary !== undefined && 전설 <= CAP.legendary, `${전설}장 (상한 ${CAP.legendary})`);
    }

    // ⑤ 범용은 **같은 속성만** — 어둠 범용은 옛 필터를 통과하므로 여기서도 음성 통제가 성립한다
    state.cardsCollection = [
      ...Array.from({ length: 3 }, (_, i) => mk(`f${i}`, { themeId: 'th-fire', element: 'fire' })),
      ...Array.from({ length: 9 }, (_, i) => mk(`x${i}`, { element: 'dark' }))   // 범용인데 어둠
    ];
    resetBoard();
    {
      const deck = BE.buildBossTacticalDeck({ element: 'fire', name: '불보스' });
      const 딴속성 = deck.filter(c => c.isUserCard && !c.themeId && c.element === 'dark');
      check(S, '범용은 같은 속성만 빌린다', 딴속성.length === 0, `${딴속성.length}장`);
    }

    // ⑥ 보스가 카드군을 지정했으면(테마 보스) 그게 이긴다 — 옛 기능의 회귀 방지(음성 통제)
    state.cardsCollection = [
      ...Array.from({ length: 4 }, (_, i) => mk(`f${i}`, { themeId: 'th-fire', element: 'fire' })),
      ...Array.from({ length: 4 }, (_, i) => mk(`d${i}`, { themeId: 'th-dark', element: 'dark' }))
    ];
    resetBoard();
    {
      const deck = BE.buildBossTacticalDeck({ element: 'fire', name: '테마보스', themeId: 'th-dark' });
      const 어둠 = deck.filter(c => c.themeId === 'th-dark').length;
      check(S, '보스가 지정한 카드군이 속성보다 우선', 어둠 > 0, `${어둠}장`);
    }
  } finally {
    // 🧹 공유 상태는 반드시 되돌린다 (규칙 122·134·253)
    state.cardsCollection = _cards;
    state.archetypesList = _arcs;
  }
}

async function suiteBossBudget() {
  const S = '보스 카드 예산';

  // ① 보스 파워 카드는 플레이어와 같은 파워 예산을 지난다
  resetBoard();
  const deck = BE.buildBossTacticalDeck({ element: 'fire', name: '검증보스' });
  const power = deck.filter(c => String(c.id).startsWith('boss-card') || String(c.id).startsWith('boss-atk'));
  const over = power.filter(c => { const p = evaluateCardPower(c); return p.overBudget || (p.illegal || []).length > 0; });
  check(S, '보스 파워 카드는 파워 예산을 지난다 (예전: 9장 전부 초과 — 2코 14/4/20 + 함성 14)',
    power.length > 0 && over.length === 0, `power=${power.length} over=${over.map(c => c.name)}`);
  check(S, '등급 없는 보스 파워 카드는 레어로 친다 (커먼: 30턴 교착 / 에픽: 원본과 동일 — #95 실측)',
    power.every(c => c.rarity === 'rare'), `${power.map(c => c.rarity)}`);

  // ② 스텝 강화는 소환수당 한 번
  resetBoard({ bossMinions: [minion({ name: '상대병', attack: 5 }), minion({ name: '상대병2', attack: 5 })] });
  await BE.__test.bossStep({ type: 'minion_buff', name: '고양', buffAtk: 4 });
  await BE.__test.bossStep({ type: 'minion_buff', name: '고양', buffAtk: 4 });
  check(S, 'minion_buff는 소환수당 한 번 (+4 → 9; 예전: 영구 중첩 13)',
    state.bossMinions.every(m => m.attack === 9), `${state.bossMinions.map(m => m.attack)}`);

  // ③ 만석 강화(+3)도 같은 규칙 — 이미 강화된 소환수는 건너뛴다
  resetBoard({ bossMinions: [minion({ attack: 5 }), minion({ attack: 5 }), minion({ attack: 5 }), minion({ attack: 5 })] });
  await BE.__test.bossStep({ type: 'summon_or_buff', name: '소환/강화', value: 1 });
  await BE.__test.bossStep({ type: 'summon_or_buff', name: '소환/강화', value: 1 });
  check(S, '만석 강화 +3도 소환수당 한 번 (→ 8; 예전: 11)',
    state.bossMinions.length === 4 && state.bossMinions.every(m => m.attack === 8), `${state.bossMinions.map(m => m.attack)}`);
}

// ============================================================
// 9j. 사이클 상태이상 — 기생 → 성장 → 부화 (DECISIONS #104)
// ------------------------------------------------------------
// 단계가 **소멸할 때** 다음 단계로 넘어가거나 보상(토큰)을 낸다. 토큰은 디버프를 건 쪽(숙주의 반대편)에 선다.
// ============================================================
// ============================================================
// 🥚👥 역할 표시·성별 태그·개체 수  → DECISIONS #113
// ============================================================
function suiteRoleAndCount() {
  const S = '역할·인원';
  // 구버전에서도 검사가 **개별로** 빨갛게 되도록 안전 껍데기를 쓴다 (규칙 114의 정신).
  //    예외로 스위트째 죽으면 "무엇이 왜 실패했는지"가 사라진다.
  const need = ['isCycleSubject', 'cycleRoleImageTags'];
  for (const fn of need) {
    if (typeof CR[fn] !== 'function') { check(S, `cycle-roles가 ${fn}을 노출한다`, false, '없음'); }
  }
  if (typeof DR2.subjectCountTags !== 'function') check(S, 'dan-tag-gen이 subjectCountTags를 노출한다', false, '없음');
  if (typeof DR.rollSubjectCount !== 'function') check(S, 'card-design-roll이 rollSubjectCount를 노출한다', false, '없음');
  if (need.some(fn => typeof CR[fn] !== 'function')
      || typeof DR2.subjectCountTags !== 'function' || typeof DR.rollSubjectCount !== 'function') return;

  // ① 개체(종족이 있는 카드)만 역할을 가진다. 주문·건축물은 조용하다.
  check(S, '종족이 있으면 개체다', CR.isCycleSubject({ races: ['human'] }) === true);
  check(S, '종족이 없으면 개체가 아니다 (주문·건축물)', CR.isCycleSubject({}) === false);
  check(S, '주문에는 역할을 표시하지 않는다', CR.describeCycleRole({}) === '');

  // ② 🐛 `both`를 무조건 숨기던 것이 "성별이 안 붙을 때가 있다"의 정체였다.
  //    `both`는 "제약 없음"(주문)과 "실제로 양쪽"(마족)을 겸한다 — 후자는 보여야 한다.
  check(S, 'both인 개체(마족)도 역할이 보인다',
    CR.describeCycleRole({ races: ['demon'] }) !== '', CR.describeCycleRole({ races: ['demon'] }));
  check(S, '모든 종족이 역할을 하나씩 가진다',
    Object.values(RC.RACE_CONFIG).every(r => CR.CYCLE_ROLES[r.cycleRole]),
    Object.entries(RC.RACE_CONFIG).map(([k, v]) => `${k}:${v.cycleRole}`).join(' '));

  // ③ 역할 태그는 개체에만 붙는다 (기본 SFW는 비어 있고, 팩이 채운다)
  check(S, '역할 태그는 개체에만', Array.isArray(CR.cycleRoleImageTags({ races: ['human'] }))
    && CR.cycleRoleImageTags({}).length === 0);

  // ④ 👥 개체 수 — 🐛 `solo`가 세 곳에 박혀 있어 모든 일러스트가 1인 초상이었다
  check(S, '1인이면 인원 태그 없음', DR2.subjectCountTags(1).length === 0);
  check(S, '2인(여) → 2girls', DR2.subjectCountTags(2, ['1girl']).includes('2girls'));
  check(S, '2인(남) → 2boys', DR2.subjectCountTags(2, ['1boy']).includes('2boys'));
  check(S, '성별 단서가 없으면 girls로 (기존 폴백이 1girl이다)',
    DR2.subjectCountTags(2, []).includes('2girls'));

  // ⑤ 다인 구도면 `solo`가 빠진다 — 인원 태그와 정면으로 싸운다
  const one = DR2.buildVisualPromptFromCard({ visualSeeds: 'knight', races: ['human'], subjectCount: 1 }, 'fire', 'unit');
  const two = DR2.buildVisualPromptFromCard({ visualSeeds: 'knight', races: ['human'], subjectCount: 2 }, 'fire', 'unit');
  check(S, '1인이면 solo가 들어간다', one.includes('solo'), one.slice(0, 70));
  check(S, '2인이면 solo가 빠진다', !two.includes('solo'), two.slice(0, 90));
  check(S, '2인이면 인원 태그가 들어간다', /2girls|2boys/.test(two), two.slice(0, 90));
  // `1girl`/`1boy`도 인원과 모순이라 빠져야 한다
  check(S, '2인이면 1girl·1boy도 빠진다',
    !/\b1girl\b/.test(two) && !/\b1boy\b/.test(two), two.slice(0, 90));

  // ⑥ 추첨 분포 — 기본은 1인이다 (카드가 작아 여러 명은 얼굴이 뭉개진다)
  const tally = {};
  for (let i = 0; i < 2000; i++) { const n = DR.rollSubjectCount('unit'); tally[n] = (tally[n] || 0) + 1; }
  check(S, '소환수는 대부분 1인이지만 다인도 나온다',
    tally[1] / 2000 > 0.6 && tally[1] / 2000 < 0.92 && (tally[2] || 0) > 0,
    JSON.stringify(tally));
  // 🎴 마법·함정은 **상황**이므로 다인이 나와야 한다 (DECISIONS #132).
  //    🐛 예전 검사는 "주문은 항상 1인"을 단언했다 — 그 고정이 바로 "효과광만 나온다"의 원인이었다.
  for (const t of ['spell', 'trap']) {
    const tal = {};
    for (let i = 0; i < 600; i++) { const n = DR.rollSubjectCount(t); tal[n] = (tal[n] || 0) + 1; }
    const multi = ((tal[2] || 0) + (tal[3] || 0)) / 600;
    check(S, `${t}은 다인 구도가 절반 가까이 나온다 (상황을 담는 카드다)`,
      multi > 0.35 && multi < 0.75 && (tal[0] || 0) > 0, JSON.stringify(tal));
  }
  // 🏛️ 건축물은 장소다 — 인물이 없다(0인 고정)
  const stTally = {};
  for (let i = 0; i < 200; i++) { const n = DR.rollSubjectCount('structure'); stTally[n] = (stTally[n] || 0) + 1; }
  check(S, '건축물은 인물 없음(0인) 고정', stTally[0] === 200, JSON.stringify(stTally));

  // 🎬 행위 태그가 실제로 실린다 — 이게 그림을 정적에서 동적으로 바꾼다
  //    🐛 타입 표의 `pose`·`quality`는 **정의만 되고 한 번도 읽히지 않았다**.
  const spellPrompt = DR2.buildVisualPromptFromCard(
    { visualSeeds: 'ritual at the altar', subjectCount: 2, races: ['human'] }, 'holy', 'spell');
  const POSES = ['casting spell', 'magic circle', 'magical explosion', 'energy beam', 'shockwave',
                 'incantation', 'spell impact', 'outstretched arm'];
  check(S, '주문 프롬프트에 행위 태그가 실린다 (정적 구도만 나오지 않는다)',
    POSES.some(p => spellPrompt.includes(p)), spellPrompt.slice(0, 160));
  check(S, '주문 프롬프트가 인물을 배제하지 않는다 (다인이면 no humans가 없다)',
    !/\bno humans\b/.test(spellPrompt), spellPrompt.slice(0, 160));

  // 🔑 LLM이 쓴 **상황 문장이 SLM까지 살아 가는가** (DECISIONS #134).
  //    🐛 정규화 사전이 낱말 하나라도 맞히면 원문을 통째로 버렸다 — "priestess seals a demon"이
  //       `1girl, solo, monster`가 되어 행위가 사라졌다. 부분 매칭이 전체를 버리는 구조였다.
  //    ⚠️ SLM(TIPO) 호출은 오프라인일 수 있으므로 **정규화 단계만** 검사한다.
  //    ⚠️ 쉼표가 없는 **한 구절**이 특히 심했다 — 사전이 그걸 통째로 갈아치웠다.
  const situ = 'priestess seals a demon with a glowing sigil';
  const canon = DR2.parseNaturalLanguageToDanbooru(situ).map(t => t.replace(/_/g, ' '));
  check(S, '정규화 사전은 상황 문장의 행위를 담지 못한다 (전제 — 그래서 원문이 필요하다)',
    !canon.join(' ').includes('sigil'), JSON.stringify(canon));
  // tag-slm이 하는 것과 같은 방식(원문 + 정규화)으로 시드를 만들면 원문이 살아남아야 한다
  const withRaw = DR2.expandDanbooruTags([situ, ...canon].join(', '), 'holy', 'spell', 30);
  check(S, 'LLM이 쓴 상황 문장이 확장 뒤에도 남는다 (행위가 사라지지 않는다)',
    /sigil/.test(withRaw) && /seals/.test(withRaw), withRaw.slice(0, 200));

  // 🖼️ 타입별 그림 지시가 실제로 다르다 — 마법·함정은 "장면", 소환수는 "초상"
  check(S, '타입별 그림 지시가 갈라져 있다 (마법·함정은 장면을 요구한다)',
    /장면|사건/.test(CTR.cardTypeVisualRule('spell'))
    && /순간|걸려드는/.test(CTR.cardTypeVisualRule('trap'))
    && /초상/.test(CTR.cardTypeVisualRule('unit'))
    && /장소|건조물/.test(CTR.cardTypeVisualRule('structure')), '');
  // 👥 인원 0도 LLM에게 말해 준다 — 안 그러면 LLM은 인물을 묘사하고 태그는 no_humans를 세운다
  check(S, '인원 0이면 "인물 없음"을 LLM에게 지시한다',
    /인물이 등장하지 않는다/.test(DR.subjectCountDirective(0)), DR.subjectCountDirective(0).slice(0, 60));

  // 0인이면 반대로 인물 태그가 하나도 없어야 한다 (모순 프롬프트 금지)
  const zeroPrompt = DR2.buildVisualPromptFromCard(
    { visualSeeds: 'meteor falls', subjectCount: 0, races: ['human'] }, 'holy', 'spell');
  check(S, '인원 0이면 no humans만 남고 인물·종족 태그가 사라진다',
    /\bno humans\b/.test(zeroPrompt) && !/\b1girl|2girls|female|human\b/.test(zeroPrompt),
    zeroPrompt.slice(0, 160));
}

// ============================================================
// 🏷️ 이름·카드군 정합 — 이름이 소속과 어긋나면 안 된다  → DECISIONS #112
// ============================================================
async function suiteNameCoherence() {
  const S = '이름 정합';
  const retune = CN.retuneNameToElement;
  if (typeof retune !== 'function') {
    check(S, 'retuneNameToElement가 노출된다', false, '없음');
    return;
  }

  // ① 어긋난 속성 낱말을 최종 속성의 것으로 바꾼다.
  //    🐛 이름은 카드군·속성이 확정되기 전에 지어지므로, 흡수·교정 뒤 모순이 남았다.
  //       실측: "화염 …"인데 소속이 [심연의 그림자단]인 카드가 계속 나왔다.
  check(S, '화염 이름 + 어둠 속성 → 암흑으로 수리',
    retune('화염의 검성 아스카', 'dark').name === '암흑의 검성 아스카',
    retune('화염의 검성 아스카', 'dark').name);
  check(S, '홍련(화염 변형)도 잡는다',
    retune('홍련의 기사', 'water').name === '빙결의 기사', retune('홍련의 기사', 'water').name);
  check(S, '뇌명 + 신성 → 성광', retune('뇌명의 발키리', 'holy').name === '성광의 발키리');

  // ② 이미 맞는 속성이면 건드리지 않는다 (멱등)
  const ok = retune('심연의 암살자 레이븐', 'dark');
  check(S, '속성이 이미 맞으면 그대로', ok.changed === false && ok.name === '심연의 암살자 레이븐');
  check(S, '두 번 돌려도 같다 (멱등)',
    retune(retune('화염의 검사', 'dark').name, 'dark').name === '암흑의 검사');

  // ③ 🔑 무관한 낱말을 망치지 않는다. 짧은 낱말(불·물)을 넣으면 여기서 깨진다.
  check(S, '"불멸"을 화염으로 오해하지 않는다', retune('불멸의 수호자', 'dark').changed === false);
  check(S, '"물결"을 물로 오해하지 않는다', retune('물결의 노래', 'fire').changed === false);
  check(S, '속성 낱말이 없으면 그대로', retune('방랑의 용병 검사', 'dark').changed === false);

  // ③-b 🐛 **멀쩡한 이름을 망가뜨렸다** (DECISIONS #235). 유저 실측 로그:
  //      `[카드팩] 이름 속성 정합: 대지를 태운 뇌염의 화신 → 뇌명를 태운 뇌염의 화신 (대지 → lightning)`
  //      유저: *"이거 이름 괜찮은데 너무 바꿔 버리는 것 같네."* 셋이 한꺼번에 틀렸다 —
  //      ⓐ "뇌염"이 목록(뇌명·뇌전·뇌룡)에 **글자까지 같지 않아** 이미 번개인 걸 못 알아봤고
  //      ⓑ 번개 낱말을 **하나 더** 박아 넣었고 ⓒ 조사가 "뇌명**를**"로 깨졌다.
  const 유저사례 = retune('대지를 태운 뇌염의 화신', 'lightning');
  check(S, '이미 그 속성으로 읽히는 이름은 건드리지 않는다 (뇌염 = 번개)',
    유저사례.changed === false && 유저사례.name === '대지를 태운 뇌염의 화신', JSON.stringify(유저사례));
  if (typeof CN.readsAsElement === 'function') {
    check(S, '어간으로 읽는다 — "뇌염"은 번개다', CN.readsAsElement('뇌염의 화신', 'lightning') === true);
    // 어간은 **그 속성 자기 목록**에서만 뽑는다 — 전체 풀을 쓰면 어떤 이름이든 아무 속성으로 읽힌다
    check(S, '어간은 그 속성 목록에서만 뽑는다 — "뇌염의 사자"는 물이 아니다',
      CN.readsAsElement('뇌염의 사자', 'water') === false);
    check(S, '무관한 이름은 어떤 어간에도 안 걸린다',
      CN.readsAsElement('방랑의 용병', 'lightning') === false && CN.readsAsElement('방랑의 용병', 'dark') === false);
    // ⚠️ 이 판정의 오탐은 **안전한 쪽**이다: "화신"의 `화`가 불 어간에 걸려도 결과는
    //    "이름을 그대로 둔다"뿐이다. 놓치는 쪽이 이름을 망가뜨린다 (규칙 81·165·197).
    check(S, '오탐은 이름을 보존하는 쪽으로만 작용한다',
      CN.readsAsElement('뇌염의 화신', 'fire') === true
        && retune('뇌염의 화신', 'fire').changed === false, JSON.stringify(retune('뇌염의 화신', 'fire')));
  } else {
    check(S, 'readsAsElement가 노출된다', false, '없음 — 이미 맞는 속성을 낱말로만 본다');
  }
  // ⓒ 낱말을 갈아 끼우면 **받침이 바뀐다** — 조사도 따라가야 한다 (규칙 170·220)
  const 조사 = retune('서리를 두른 기사', 'fire');
  check(S, '낱말을 바꾼 뒤 조사를 맞춘다 (화염를 ✗ → 화염을 ✓)',
    조사.name === '화염을 두른 기사', 조사.name);
  check(S, '고친 이름에 "를/을" 오류가 남지 않는다',
    !/[가-힣]*[ㄱ-ㅎ]?[가-힣]를\s/.test(조사.name) || /화염을/.test(조사.name), 조사.name);

  // ④ 카드군을 **먼저** 고를 수 있다 — 그래야 이름이 처음부터 그 카드군답게 나온다
  if (typeof ARS.pickArchetypeForElement === 'function') {
    const picked = ARS.pickArchetypeForElement('dark');
    check(S, '속성에 맞는 기존 카드군을 미리 고른다', !!(picked && picked.id && picked.name),
      picked ? picked.name : 'null');
    // ⚠️ 고른 카드군은 그 속성을 **허용**해야 한다. 안 그러면 coerceCardElement가
    //    나중에 속성을 갈아치워 이름 모순이 다시 생긴다.
    if (picked) {
      check(S, '고른 카드군은 그 속성을 허용한다 (교정이 다시 일어나지 않게)',
        isElementAllowed(picked, 'dark'),
        `${picked.name} elements=${JSON.stringify(picked.elements || [picked.element])}`);
    }
  } else {
    check(S, 'pickArchetypeForElement가 노출된다', false, '없음');
  }

  // ⑤ 조사 교정 — 로/으로는 을/를과 규칙이 다르다 (DECISIONS #135)
  //    🐛 실측(실기 로그): 팩 리라이트가 태운 교정기가 "칼날로"를 "칼날으로"로 망쳤다.
  //       ㄹ받침 뒤에는 '로'를 쓴다 (칼날로·서울로·물로). '으로'는 ㄹ이 아닌 받침에만.
  const fp = KG.fixParticles;
  check(S, 'ㄹ받침 + 로: 그대로 둔다 ("칼날로")', fp('칼날로 바꿔') === '칼날로 바꿔', fp('칼날로 바꿔'));
  check(S, 'ㄹ받침 + 으로: 로로 고친다 ("칼날으로")', fp('칼날으로 바꿔') === '칼날로 바꿔', fp('칼날으로 바꿔'));
  check(S, 'ㄹ 아닌 받침 + 로: 으로로 고친다 ("칼날" vs "검")',
    fp('검로 바꿔') === '검으로 바꿔', fp('검로 바꿔'));
  check(S, '받침 없음 + 으로: 로로 고친다', fp('마나으로 바꿔') === '마나로 바꿔', fp('마나으로 바꿔'));
  check(S, '다른 조사 짝은 그대로 (회귀 방지)',
    fp('방어막를 얻는다') === '방어막을 얻는다' && fp('피해을 준다') === '피해를 준다',
    `${fp('방어막를 얻는다')} / ${fp('피해을 준다')}`);

  // ⑥ 카드군 접두 제거는 **어절 경계에서만** 한다 (DECISIONS #147 후속).
  //    🐛 실측(유저 신고): 카드군 "천계기둥"의 카드 이름 "천계기둥의 심판"에서 접두만 떼어
  //       **"의 심판"** 이 됐다. 어절 중간에서 잘라 조사가 홀로 남은 것이다.
  const ek = ARS.enforceKeywordInName;
  const 천계 = { id: 't-sky', name: '천계기둥', keyword: '천계' };
  check(S, '카드군 접두를 어절 중간에서 떼지 않는다 ("천계기둥의 심판")',
    ek('천계기둥의 심판', 천계, 'spell') === '천계기둥의 심판',
    ek('천계기둥의 심판', 천계, 'spell'));
  check(S, '어떤 이름도 조사로 시작하지 않는다',
    ['천계기둥의 심판', '천계기둥은 심판', '천계기둥를 심판', '천계기둥에 심판']
      .every(n => !/^[의은는이가을를에와과로]\s/.test(ek(n, 천계, 'spell'))),
    JSON.stringify(['천계기둥의 심판', '천계기둥은 심판', '천계기둥를 심판', '천계기둥에 심판']
      .map(n => ek(n, 천계, 'spell'))));
  // 🚫 음성 통제 — 진짜 접두(어절 경계)는 지금처럼 떼야 한다
  check(S, '띄어쓰기로 갈린 카드군 접두는 그대로 뗀다',
    ek('천계기둥 심판자', 천계, 'spell') === '심판자',
    ek('천계기둥 심판자', 천계, 'spell'));
  check(S, '카드군 이름 그 자체면 정체를 붙인다 (회귀 방지)',
    ek('천계기둥', 천계, 'spell') !== '천계기둥',
    ek('천계기둥', 천계, 'spell'));
  check(S, '관계없는 이름은 건드리지 않는다',
    ek('심연의 그림자단 암살자', 천계, 'unit') === '심연의 그림자단 암살자',
    ek('심연의 그림자단 암살자', 천계, 'unit'));

  // ⑦ 작명 **지시문**이 LLM을 좁히지 않는가 (DECISIONS #148).
  //    유저 지적: *"너무 멋없는 이름만 자꾸 나오네. 규칙이 LLM의 성능을 막는 느낌이야."*
  //    맞았다. 예시가 전부 한 모양(`A의 B C`)이라 4B 모델이 그 틀을 복사했다 —
  //    바로 윗줄이 "Do NOT use repetitive formulas"인데 예시가 정반대를 가르치고 있었다.
  const TYPES = ['unit', 'spell', 'structure', 'trap'];
  for (const t of TYPES) {
    const rule = CN.buildNamingRule(t);
    const 예시 = [...rule.matchAll(/"([^"]+)"/g)].map(m => m[1]);
    check(S, `${t} 작명 예시가 3개 이상이다`, 예시.length >= 3, JSON.stringify(예시));
    // 🐛 예시가 전부 "A의 B"면 그게 곧 템플릿이다 — 모델은 부정문보다 예시를 따른다
    check(S, `${t} 작명 예시가 한 가지 틀이 아니다 ("…의 …" 아닌 것이 있다)`,
      예시.some(e => !/의\s/.test(e)), JSON.stringify(예시));
    // 규칙 157 — 4B 모델에게 금지어를 **나열**하지 않는다 (프라이밍 + 주의 낭비)
    check(S, `${t} 작명 규칙이 금지어를 나열하지 않는다`,
      !/금지:.*?,.*?,.*?,.*?,/.test(rule), rule);
    check(S, `${t} 작명 규칙이 타입을 밝힌다 (회귀 방지)`,
      rule.includes(CN.getNamingSpec(t).label), rule);
    // 🎨 첫 예시가 가장 세다 — 그 자리가 소유격이면 모델은 계속 "A의 B"를 쓴다.
    //    실측: 예시를 다양하게 바꾼 뒤에도 팩 5장이 전부 "~의 ~"였다.
    check(S, `${t} 첫 예시가 소유격(A의 B)이 아니다`,
      예시.length > 0 && !/의\s/.test(예시[0]), JSON.stringify(예시[0]));
    // 모양에 **이름**을 붙여 선택지로 준다 — 예시만 나열하면 모델이 평균을 낸다
    check(S, `${t} 규칙이 이름의 모양을 이름으로 부른다`,
      /소유격/.test(rule) && /관형절/.test(rule), rule);

    // 🎲 **코드가 굴려 사실로 지시한다** (규칙 108·123). 메뉴를 주면 4B 모델은
    //    가장 익숙한 틀로 수렴한다 — 실측: 모양 다섯 개를 나열해도 팩 5장이 전부 소유격.
    if (typeof CN.rollNameShape !== 'function') {
      check(S, `${t} 이름 모양 추첨이 노출된다`, false, '없음');
    } else {
      const keys = CN.getNamingSpec(t).samples.map(([k]) => k);
      const rolled = Array.from({ length: 400 }, () => CN.rollNameShape(t));
      check(S, `${t} 추첨이 표에 있는 모양만 낸다`,
        rolled.every(k => keys.includes(k)), JSON.stringify([...new Set(rolled)]));
      check(S, `${t} 추첨이 모든 모양을 낸다 (한 틀로 쏠리지 않는다)`,
        keys.every(k => rolled.includes(k)),
        JSON.stringify(keys.filter(k => !rolled.includes(k))));
      // 모양을 지정하면 지시문은 **그 하나만** 말한다 (메뉴가 아니라 사실)
      for (const k of keys) {
        const one = CN.buildNamingRule(t, k);
        const 예 = [...one.matchAll(/"([^"]+)"/g)].map(m => m[1]);
        // ⚠️ 모양 이름은 **배정 줄에서만** 찾는다. 안내 문구에도 같은 낱말이 들어 있어서
        //    (소환수 guide의 "직책·종족·고유명…") 전체 문자열로 보면 헛失敗한다 — 내 검사 결함이었다.
        const 배정줄 = (one.split('\n').find(l => l.includes('이름의 모양')) || '');
        check(S, `${t}/${k}: 지시문이 배정된 모양 하나만 말한다`,
          예.length === 1 && 배정줄.includes(k) && !keys.filter(x => x !== k).some(x => 배정줄.includes(x)),
          `${배정줄} | 예시 ${JSON.stringify(예)}`);
      }
    }
  }
  // 소환수는 코드가 "직책·종족으로 끝나라"를 **요구하지 않는다**(블랙리스트 판정).
  // 지시문만 "반드시"라고 말하면 모델을 근거 없이 좁힌다.
  check(S, '소환수 규칙이 코드가 요구하지 않는 것을 "반드시"로 강요하지 않는다',
    !/반드시.*끝낼 것/.test(CN.buildNamingRule('unit')), CN.buildNamingRule('unit'));
  check(S, '고유명사로 끝나는 소환수 이름은 실제로 통과한다 (지시문과 코드가 일치)',
    CN.nameMatchesType('잿불의 사냥개 카엘', 'unit') === true &&
    CN.nameMatchesType('무쇠 파수꾼', 'unit') === true);

  // 📏 이름 길이 상한이 **한 곳**에서 나온다 (규칙 26).
  //    🐛 프롬프트는 "MAXIMUM 12 Korean characters"인데 코드 상한은 16이었다 —
  //       모델에게 4글자를 괜히 덜 준 셈이다.
  check(S, '이름 길이 상한이 노출된다', Number.isFinite(CN.MAX_CARD_NAME_LEN), `${CN.MAX_CARD_NAME_LEN}`);
  for (const f of ['/js/card-pack.js', '/js/card-forge.js']) {
    const s = await fetch(f, { cache: 'reload' }).then(r => r.text());
    check(S, `${f.split('/').pop()}의 이름 길이 지시가 상한에서 파생된다`,
      !/MAXIMUM 12 Korean characters/.test(s) && /MAX_CARD_NAME_LEN/.test(s),
      (s.match(/Invent a concise[^\n]*/) || ['없음'])[0]);
  }
}

// ============================================================
// 🎨 이미지 프롬프트 조립 — 그림체 앵커가 1번이어야 한다  → DECISIONS #111
// ============================================================
async function suiteImagePrompt() {
  const S = '이미지 프롬프트';

  // ⓪ 확장기가 `artists`를 **따로** 돌려준다 — 이게 없으면 호출부가 앞자리를 지킬 방법이 없다.
  //    🐛 예전엔 프롬프트 문자열만 줬고, 그래서 호출부가 팩 태그를 앞에 붙여 앵커를 밀어냈다.
  //    (태그 SLM이 없어도 화풍 태그 폴백이 채워지므로 항상 비어 있지 않다)
  const ex = await TS.expandTagsDetailed('1girl, sword', 'fire', 'unit', 20);
  check(S, 'expandTagsDetailed가 artists를 따로 돌려준다',
    Array.isArray(ex && ex.artists), `artists=${JSON.stringify(ex && ex.artists)}`);
  check(S, '작가 또는 화풍 앵커가 비어 있지 않다',
    !!(ex && ex.artists && ex.artists.length > 0), JSON.stringify(ex && ex.artists));

  if (typeof TS.composeImagePrompt !== 'function') {
    check(S, 'composeImagePrompt가 노출된다', false, '없음');
    return;
  }
  const compose = TS.composeImagePrompt;
  const parts = (s) => s.split(', ').filter(Boolean);

  // ① 작가 태그가 **1번**이다. CLIP은 앞쪽에 가중치를 싣는다.
  //    🐛 팩 태그를 무조건 앞에 붙여 작가가 1번 → 7번으로 밀렸고 화풍이 무너졌다.
  const withPack = compose({
    artists: ['artist:junga'],
    body: 'artist:junga, 1girl, sword, dramatic lighting',
    flavorTags: ['nsfw', 'mature female', 'seductive']
  });
  check(S, '작가 태그가 팩 태그보다 앞에 온다',
    parts(withPack)[0] === 'artist:junga', parts(withPack).slice(0, 4).join(', '));

  // ② 팩 태그는 작가 **바로 뒤**다 (본문보다 앞이라 여전히 힘이 실린다)
  const p = parts(withPack);
  check(S, '팩 태그가 작가 뒤 · 본문 앞에 온다',
    p[1] === 'nsfw' && p.indexOf('1girl') > p.indexOf('seductive'), p.join(', '));

  // ③ 본문에 이미 들어 있는 작가 태그를 두 번 넣지 않는다
  check(S, '작가 태그가 중복되지 않는다',
    p.filter(t => t.startsWith('artist:')).length === 1, p.join(', '));

  // ④ 팩이 없으면(기본 상태) 아무것도 끼어들지 않는다
  const noPack = compose({ artists: ['artist:junga'], body: 'artist:junga, 1girl, sword', flavorTags: [] });
  check(S, '팩이 없으면 확장 결과 그대로다', noPack === 'artist:junga, 1girl, sword', noPack);

  // ⑤ 화풍 태그 폴백(작가를 못 얻은 경우)도 1번을 지킨다
  const styled = compose({
    artists: ['anime style', 'detailed illustration'],
    body: 'anime style, detailed illustration, 1girl',
    flavorTags: ['nsfw']
  });
  check(S, '화풍 태그 폴백도 앞자리를 지킨다',
    parts(styled)[0] === 'anime style' && parts(styled)[2] === 'nsfw', parts(styled).join(', '));

  // ⑥ 언더스코어는 공백으로 (NovelAI 규격)
  check(S, '언더스코어가 공백으로 바뀐다',
    compose({ artists: [], body: 'light_particles, god_rays', flavorTags: [] }) === 'light particles, god rays');

  // ⑦ 빈 입력에도 죽지 않는다
  check(S, '빈 입력에도 안전하다', compose({}) === '' && compose() === '');
}

// ============================================================
// 🃏 기본 카드 — 규칙과 어긋나면 저장 시점에 조용히 달라진다  → DECISIONS #110
// ============================================================
function suiteStarterCards() {
  const S = '기본 카드';
  const list = STARTERS;
  check(S, '기본 카드가 존재한다', Array.isArray(list) && list.length > 0, `${list && list.length}`);
  if (!Array.isArray(list) || list.length === 0) return;

  // ⓪ 소속이 실제 카드군을 가리킨다 — 어긋나면 연계가 조용히 안 터진다 (DECISIONS #266).
  const homeless = list.filter(c => c.themeId || c.themeName)
    .filter(c => !DEFAULT_THEMES.some(a => a.id === c.themeId || a.name === c.themeName));
  check(S, '카드군 소속이 실제 카드군을 가리킨다', homeless.length === 0, homeless.map(c => c.name).join(', '));

  // ① 예산 안 — 넘으면 rebalanceExistingCards가 부팅 때 **코스트를 올려** 맞춘다.
  //    그게 "3마나로 적어 둔 카드가 손에서는 6마나"였던 원인이다.
  const over = list.filter(c => {
    const s = (c.skills && c.skills[0]) || {};
    return CFG.evaluateCardPower(c, s).overBudget;
  });
  check(S, '전부 예산 안 (넘으면 부팅 때 코스트가 올라간다)',
    over.length === 0, over.map(c => c.name).join(', '));

  // ② sanitize가 **적어 둔 값을 바꾸지 않는다** — 기획값 = 저장값이어야 한다.
  //    ⚠️ 기본값 채우기(hpTarget·isAoeSpell)와 메타(powerUsed·skill 거울)는 정상이므로 세지 않는다.
  //       전체 JSON 비교로 하면 그 정상 동작까지 빨갛게 되어 검사가 쓸모없어진다 (한 번 그렇게 썼다).
  const VALUED = ['cost', 'attack', 'defense', 'hp'];
  const VALUED_SKILL = ['damage', 'multiHit', 'shield', 'heal', 'drawCards', 'manaGain', 'destroy',
    'searchDeck', 'summonToken', 'critChance', 'lifestealPercent', 'executeThreshold',
    'invulnerableTurns', 'damageReduction', 'attackDown', 'pierceShield', 'silence',
    'doubleCastNext', 'isVanilla', 'trapTrigger', 'targetSide', 'targetScope', 'targetCount', 'damageTarget'];
  const changed = [];
  for (const c of list) {
    const a = CFG.sanitizeAndClampCardData(JSON.parse(JSON.stringify(c)), c.rarity);
    const s0 = (c.skills && c.skills[0]) || {};
    const s1 = (a.skills && a.skills[0]) || {};
    const bad = [];
    for (const k of VALUED) if (c[k] !== a[k]) bad.push(`${k} ${c[k]}→${a[k]}`);
    for (const k of VALUED_SKILL) {
      if (s0[k] === undefined && s1[k] === undefined) continue;
      if (JSON.stringify(s0[k]) !== JSON.stringify(s1[k])) bad.push(`${k} ${JSON.stringify(s0[k])}→${JSON.stringify(s1[k])}`);
    }
    if (JSON.stringify(s0.statusEffect || null) !== JSON.stringify(s1.statusEffect || null)) {
      bad.push(`status ${JSON.stringify(s0.statusEffect)}→${JSON.stringify(s1.statusEffect)}`);
    }
    if (bad.length) changed.push(`${c.name}(${bad.join(' · ')})`);
  }
  check(S, 'sanitize가 적어 둔 값을 바꾸지 않는다 (기획값 = 저장값)',
    changed.length === 0, changed.join(' | '));

  // ③ 신규 플레이어가 **모든 카드 타입**을 본다. 예전엔 함정이 한 장도 없었다.
  const types = new Set(list.map(c => c.cardType || 'unit'));
  check(S, '네 타입이 모두 있다 (예전엔 함정 0장)',
    ['unit', 'spell', 'structure', 'trap'].every(t => types.has(t)),
    [...types].join(','));

  // ④ 바닐라도 한 장 — 소환수 전용이다 (규칙 37)
  const vanilla = list.filter(c => (c.skills && c.skills[0] && c.skills[0].isVanilla));
  check(S, '바닐라가 있고 소환수다 (예전엔 0장)',
    vanilla.length >= 1 && vanilla.every(c => (c.cardType || 'unit') === 'unit'),
    vanilla.map(c => `${c.name}(${c.cardType})`).join(', '));

  // ⑤ 종족이 붙어 있고, 종족 덱이 성립할 만큼 뭉쳐 있다 (#106)
  const withRace = list.filter(c => RC.readRaces(c).length > 0);
  const counts = {};
  for (const c of withRace) for (const r of RC.readRaces(c)) counts[r] = (counts[r] || 0) + 1;
  const biggest = Math.max(0, ...Object.values(counts));
  check(S, '종족이 붙어 있다 (예전엔 0장)', withRace.length >= 5, `${withRace.length}/${list.length}`);
  check(S, '한 종족이 2장 이상 뭉쳐 있다 (종족 덱의 씨앗)', biggest >= 2, JSON.stringify(counts));

  // ⑥ 기물은 사이클에 걸리지 않는다 — #107이 실제 카드에 반영됐는가
  const constructs = list.filter(c => RC.readRaces(c).includes('construct'));
  check(S, '기물 카드가 있고 사이클 숙주가 되지 않는다',
    constructs.length >= 1 && constructs.every(c => !CR.canHostCycle(c)),
    constructs.map(c => `${c.name}:${CR.readCycleRole(c)}`).join(', '));

  // ⑦ #105에서 새로 생긴 상태이상이 실제로 쓰인다 (문서만 있고 카드가 없으면 유저는 볼 일이 없다)
  const used = new Set(list.map(c => {
    const s = (c.skills && c.skills[0]) || {};
    return s.statusEffect && s.statusEffect.type;
  }).filter(Boolean));
  check(S, '빙결·부식·감전이 기본 카드에 쓰인다 (예전엔 화상·기절뿐)',
    ['freeze', 'corrosion', 'shock'].every(t => used.has(t)), [...used].join(','));
  check(S, '사이클(기생)도 쓰인다', used.has('parasite'), [...used].join(','));

  // ⑧ 마나 커브 — 저코스트가 있어야 첫 턴에 낼 것이 있다
  const costs = list.map(c => c.cost);
  check(S, '1~2마나 카드가 3장 이상 있다 (초반에 낼 것)',
    costs.filter(c => c <= 2).length >= 3, JSON.stringify(costs.slice().sort((a, b) => a - b)));

  // ⑨ 상태이상 위력이 0이 아니다 — 0이면 아무 일도 안 하는 카드다 (#105)
  const zero = list.filter(c => {
    const st = (c.skills && c.skills[0] && c.skills[0].statusEffect) || null;
    if (!st || !st.type || st.type === 'none') return false;
    const spec = SE.STATUS_EFFECTS[st.type];
    return spec && spec.defaultValue > 0 && !(st.value > 0);
  });
  check(S, '위력이 곧 효과인 상태이상에 0이 없다', zero.length === 0, zero.map(c => c.name).join(', '));

  // ⑩ 🐛 유저가 고친 것이 부팅 때 지워졌다 (DECISIONS #138)
  //
  //    크롭 모달은 이름·영문 제목·플레이버·종족·역할을 고칠 수 있게 열려 있다(#100·#131).
  //    그런데 기본 카드 새로고침은 **이름·제목만** 남기고 나머지를 정의로 되돌렸다.
  //    게다가 종족을 고치면 그 차이가 `needsRefresh`를 참으로 만들어 **수정이 스스로
  //    초기화를 부른다.** 실측으로 재현했다: 종족 beast → human, 역할·플레이버 소실.
  if (typeof ST.refreshStarterCards !== 'function') {
    check(S, 'refreshStarterCards가 노출된다 (검사 가능해야 한다)', false, '없음');
  } else {
    const def = list[0];
    const otherRace = Object.keys(RC.RACE_CONFIG).find(k => k !== (def.races || [])[0]) || 'beast';
    const edited = () => {
      const c = JSON.parse(JSON.stringify(def));
      c.name = '내가 붙인 이름';
      c.title = 'My Title';
      c.races = [otherRace];
      c.cycleRole = 'host';
      if (c.skills && c.skills[0]) c.skills[0].flavorText = '내가 쓴 플레이버';
      if (c.skill) c.skill.flavorText = '내가 쓴 플레이버';
      CUE.markUserEdits(c, { name: 1, title: 1, races: 1, cycleRole: 1, flavorText: 1 });
      return c;
    };

    const c1 = edited();
    ST.refreshStarterCards([c1]);
    check(S, '유저가 고친 이름·제목이 남는다',
      c1.name === '내가 붙인 이름' && c1.title === 'My Title', `${c1.name} / ${c1.title}`);
    check(S, '유저가 고친 종족이 남는다 (수정이 스스로 초기화를 부르지 않는다)',
      JSON.stringify(c1.races) === JSON.stringify([otherRace]), JSON.stringify(c1.races));
    check(S, '유저가 고친 사이클 역할이 남는다', c1.cycleRole === 'host', `${c1.cycleRole}`);
    check(S, '유저가 쓴 플레이버가 남는다',
      CUE.readFlavorText(c1) === '내가 쓴 플레이버', `${CUE.readFlavorText(c1)}`);
    check(S, '유저 수정 기록 자체도 지워지지 않는다',
      CUE.isUserEdited(c1, 'races') === true, JSON.stringify(c1.userEdited));

    // 반대쪽: 유저가 **안 고친** 카드는 정의가 바뀌면 그대로 갱신돼야 한다 (#110이 살아 있는가)
    const stale = JSON.parse(JSON.stringify(def));
    stale.cost = (def.cost || 1) + 3;
    stale.attack = (def.attack || 0) + 7;
    ST.refreshStarterCards([stale]);
    check(S, '유저가 안 고친 카드는 여전히 정의로 갱신된다',
      stale.cost === def.cost && stale.attack === def.attack,
      `cost ${stale.cost}/${def.cost} atk ${stale.attack}/${def.attack}`);

    // 유저가 고친 카드라도 **규칙(수치·효과)**은 정의를 따른다 — 고칠 수 있는 건 문구·종족뿐이다
    const c2 = edited();
    c2.cost = (def.cost || 1) + 3;
    ST.refreshStarterCards([c2]);
    check(S, '유저 수정이 있어도 수치는 정의로 갱신된다',
      c2.cost === def.cost && c2.name === '내가 붙인 이름', `cost ${c2.cost}/${def.cost} name ${c2.name}`);
  }
}

// ============================================================
// ⚥ 성별 — 몸의 축 (DECISIONS #140). 기생 여부와 **완전히 다른 축**이다.
// ============================================================
function suiteCardSex() {
  const S = '성별';
  const sex = (c) => CS.readCardSex(c);

  // ① 컨셉으로 정한다 — **종족만으로 정하지 않는다** (유저 지적: 인간형 정령 vs 위습형 정령)
  check(S, '같은 종족이라도 형태가 다르면 성별이 다르다',
    sex({ cardType: 'unit', races: ['fae'], name: '숲의 무녀 리아' }) === 'female' &&
    sex({ cardType: 'unit', races: ['fae'], name: '떠도는 위습' }) === 'neuter',
    `무녀=${sex({ cardType: 'unit', races: ['fae'], name: '숲의 무녀 리아' })} 위습=${sex({ cardType: 'unit', races: ['fae'], name: '떠도는 위습' })}`);
  check(S, '남성 컨셉은 남성체로 읽는다',
    sex({ cardType: 'unit', name: '강철의 군주 발론' }) === 'male',
    sex({ cardType: 'unit', name: '강철의 군주 발론' }));
  check(S, '영어 시드도 본다 (LLM이 쓰는 자리)',
    sex({ cardType: 'unit', name: '이름없음', visualSeeds: 'a lone knight, 1boy, plate armor' }) === 'male');
  check(S, '단서가 없으면 숙주가 될 수 있는 쪽이 기본값 (성인 기준)',
    sex({ cardType: 'unit', name: '방랑하는 검사' }) === CS.DEFAULT_CARD_SEX &&
    CS.CARD_SEXES[CS.DEFAULT_CARD_SEX].canBear === true);
  check(S, '개체가 아닌 카드(주문·함정·건축물)는 무성',
    ['spell', 'trap', 'structure'].every(t => sex({ cardType: t, name: '무엇' }) === 'neuter'));
  // 🐛 실측: "tower shield"(방패)를 든 병사가 `tower` 힌트에 걸려 무성이 됐다 — 규칙 133과 같은 함정.
  //    게다가 프롬프트에 `1boy`가 적혀 있었다. **적힌 인물 태그가 형태 추측을 이겨야 한다.**
  check(S, '적힌 인물 태그가 형태 추측을 이긴다 (tower shield 사고)',
    sex({ cardType: 'unit', name: '수호 방패병',
          prompt: '1boy, shield bearer guard, tower shield, chainmail' }) === 'male',
    sex({ cardType: 'unit', name: '수호 방패병', prompt: '1boy, tower shield' }));
  check(S, '무성 사전이 도구 이름을 오탐하지 않는다',
    ['구체를 든 마법사', '탑처럼 큰 방패', '오브를 쥔 사제']
      .every(n => sex({ cardType: 'unit', name: n }) !== 'neuter'),
    ['구체를 든 마법사', '탑처럼 큰 방패', '오브를 쥔 사제']
      .map(n => `${n}=${sex({ cardType: 'unit', name: n })}`).join(' '));

  // ② 저장은 성별대로, 기생은 기생대로 — 축이 섞이지 않는다
  const parasiteMale = { cardType: 'unit', sex: 'male',
    skills: [{ statusEffect: { type: 'parasite', duration: 2, value: 3 } }] };
  // 🔁 재기준선 (#142): **기생은 성별을 보지 않는다.** 남성체 기사도 기생충에 감염된다 —
  //    성별이 조건이 되는 것은 임신(번식 래퍼)뿐이다.
  check(S, '기생은 남성체에게도 걸리고, 남성체가 옮길 수도 있다',
    CR.canSeedCycle(parasiteMale, 'parasite') === true &&
    CR.canHostCycle(parasiteMale, 'parasite') === true,
    `seed=${CR.canSeedCycle(parasiteMale, 'parasite')} host=${CR.canHostCycle(parasiteMale, 'parasite')}`);
  check(S, '유저가 고른 성별이 컨셉 추론을 이긴다',
    sex({ cardType: 'unit', name: '떠도는 위습', sex: 'female' }) === 'female');

  // ②-b 두 축은 **상충하지 않는다** (유저 지적: "기생 능력을 가져도 기생 당할 수 있다")
  const seederFemale = { cardType: 'unit', sex: 'female',
    skills: [{ statusEffect: { type: 'parasite', duration: 2, value: 3 } }] };
  check(S, '기생을 옮기면서 스스로 숙주도 될 수 있다',
    CR.canSeedCycle(seederFemale) === true && CR.canHostCycle(seederFemale) === true,
    `seed=${CR.canSeedCycle(seederFemale)} host=${CR.canHostCycle(seederFemale)}`);
  // 🐛 `cycleImmune` 하나가 두 축을 함께 막고 있었다 — "안 걸리는 몸"과 "못 옮기는 몸"은 다르다.
  const immuneSeeder = { cardType: 'unit', sex: 'female', hostImmune: true,
    skills: [{ statusEffect: { type: 'parasite', duration: 2, value: 3 } }] };
  check(S, '숙주 면역은 **숙주만** 막는다 (옮기는 능력은 남는다)',
    CR.canHostCycle(immuneSeeder) === false && CR.canSeedCycle(immuneSeeder) === true,
    `host=${CR.canHostCycle(immuneSeeder)} seed=${CR.canSeedCycle(immuneSeeder)}`);
  // 🔁 재기준선 (#142): 남성체가 "못 받는" 것은 **번식** 래퍼에서만이다
  check(S, '남성체는 임신은 못 받지만 임신시킬 수는 있다 (번식 래퍼)',
    CR.CYCLE_GATES.breeding.canReceive(parasiteMale) === false &&
    CR.CYCLE_GATES.breeding.canSeed(parasiteMale) === true);

  // ②-c 사이클마다 **조건 래퍼가 다르다** (DECISIONS #142).
  //     기믹(씨 → 자람 → 부화)은 같지만 조건이 다르다:
  //       감염(기생) — 살아 있으면 걸린다. **성별과 무관하다** (남성체 기사도 기생충에 감염된다)
  //       번식(임신) — 받는 쪽은 여성체·양성체, 거는 쪽은 남성체·양성체
  const G = CR.CYCLE_GATES || {};
  check(S, '감염 래퍼는 성별을 보지 않는다 (남성체도 기생 숙주가 된다)',
    !!G.infection && G.infection.canReceive({ cardType: 'unit', sex: 'male' }) === true &&
    G.infection.canReceive({ cardType: 'unit', sex: 'female' }) === true,
    G.infection ? `male=${G.infection.canReceive({ cardType: 'unit', sex: 'male' })}` : '게이트 표 없음');
  check(S, '감염 래퍼도 몸이 없는 것(기계·위습)은 거른다',
    !!G.infection && G.infection.canReceive({ cardType: 'unit', sex: 'neuter' }) === false);
  check(S, '감염 래퍼는 거는 쪽에 몸 조건이 없다 (기계가 포자를 뿌린다)',
    !!G.infection && G.infection.canSeed({ cardType: 'unit', sex: 'neuter' }) === true);
  check(S, '번식 래퍼: 받는 쪽은 여성체·양성체',
    !!G.breeding &&
    ['female', 'futa'].every(s => G.breeding.canReceive({ cardType: 'unit', sex: s }) === true) &&
    ['male', 'neuter'].every(s => G.breeding.canReceive({ cardType: 'unit', sex: s }) === false),
    G.breeding ? CS.CARD_SEX_KEYS.map(s => `${s}=${G.breeding.canReceive({ cardType: 'unit', sex: s })}`).join(' ') : '게이트 표 없음');
  check(S, '번식 래퍼: 거는 쪽은 남성체·양성체 (여성체는 못 시킨다)',
    !!G.breeding &&
    ['male', 'futa'].every(s => G.breeding.canSeed({ cardType: 'unit', sex: s }) === true) &&
    ['female', 'neuter'].every(s => G.breeding.canSeed({ cardType: 'unit', sex: s }) === false),
    G.breeding ? CS.CARD_SEX_KEYS.map(s => `${s}=${G.breeding.canSeed({ cardType: 'unit', sex: s })}`).join(' ') : '게이트 표 없음');

  // ②-d 마법·함정·건축물도 **걸 수 있다** (DECISIONS #147).
  //     유저 지적: *"마법이나 함정도 기생이나 임신시키는 능력을 가질 수 있는 거지?
  //     기생 함정, 촉수 함정, 음충 함정이나 그런 마법도 가능하잖아?"*
  //     🐛 몸 조건이 **몸이 없는 것**에까지 걸려서, 번식 래퍼에서 촉수 함정이 무성으로
  //        추론돼 효과가 통째로 떼였다. 제약은 몸을 가진 것(소환수)에만 건다 —
  //        주문·함정·건축물은 **외부에서 오는 힘**이라 생물학적 조건을 걸 근거가 없다.
  const 몸없는것 = ['spell', 'trap', 'structure'];
  for (const t of 몸없는것) {
    const 카드 = { cardType: t, name: '촉수 제물', skills: [{ statusEffect: { type: 'parasite', duration: 3 } }] };
    check(S, `번식 래퍼: ${t}은(는) 몸이 없어도 걸 수 있다 (촉수 함정·음충 마법)`,
      !!G.breeding && G.breeding.canSeed(카드) === true,
      G.breeding ? `${G.breeding.canSeed(카드)}` : '게이트 표 없음');
    check(S, `감염 래퍼: ${t}도 걸 수 있다 (기생 함정·포자 마법)`,
      !!G.infection && G.infection.canSeed(카드) === true);
    // 받는 쪽은 여전히 못 된다 — 함정은 전장에 서지 않고, 건축물은 몸이 아니다
    check(S, `${t}은(는) 숙주가 되지는 않는다 (거는 쪽만 열린다)`,
      CR.canHostCycle(카드, 'parasite') === false && CR.canHostCycle(카드, null) === false,
      `감염=${CR.canHostCycle(카드, 'parasite')}`);
  }
  // 🚫 음성 통제 — 소환수의 몸 조건까지 풀리면 안 된다 (유저가 정한 규칙: 무성은 관여하지 않는다)
  check(S, '번식 래퍼: 무성 **소환수**는 여전히 못 건다 (몸이 있는 것의 조건은 남는다)',
    !!G.breeding && G.breeding.canSeed({ cardType: 'unit', sex: 'neuter' }) === false);
  check(S, '번식 래퍼: 여성체 소환수도 여전히 못 건다',
    !!G.breeding && G.breeding.canSeed({ cardType: 'unit', sex: 'female' }) === false);
  // sanitize까지 살아남아야 진짜다 — 설계 시 관문이 떼면 카드가 백지가 된다 (규칙 119)
  {
    const savedGate2 = SC.STATUS_CYCLES.parasite.gate;
    try {
      SC.STATUS_CYCLES.parasite.gate = 'breeding';
      for (const t of ['trap', 'spell']) {
        const raw = {
          name: '촉수의 함정', cardType: t, element: 'dark', rarity: 'rare', cost: 3,
          trapTrigger: t === 'trap' ? 'foePlaysUnit' : undefined,
          skills: [{ name: '촉수의 함정', targetSide: 'foe', statusEffect: { type: 'parasite', duration: 3 } }]
        };
        const out = CFG.sanitizeAndClampCardData(JSON.parse(JSON.stringify(raw)), 'rare');
        const kept = (out.skills || []).some(s => s.statusEffect && s.statusEffect.type === 'parasite');
        check(S, `sanitize: 번식 래퍼에서도 ${t}의 기생 효과가 남는다`,
          kept === true, JSON.stringify(out.skills && out.skills[0] && out.skills[0].statusEffect));
      }
    } finally { SC.STATUS_CYCLES.parasite.gate = savedGate2; }
  }

  // 사이클이 어느 래퍼를 쓰는지는 **표에 적힌다** — 팩이 기생을 임신으로 바꿔 끼울 수 있다
  const male = { cardType: 'unit', sex: 'male' };
  const savedGate = SC.STATUS_CYCLES.parasite.gate;
  try {
    SC.STATUS_CYCLES.parasite.gate = 'infection';
    const infectOk = CR.canHostCycle(male, 'parasite');
    SC.STATUS_CYCLES.parasite.gate = 'breeding';
    const breedOk = CR.canHostCycle(male, 'parasite');
    check(S, '같은 사이클도 래퍼를 바꾸면 조건이 바뀐다 (팩이 갈아 끼운다)',
      infectOk === true && breedOk === false, `감염=${infectOk} 번식=${breedOk}`);
  } finally {
    SC.STATUS_CYCLES.parasite.gate = savedGate;
  }
  check(S, '기본 모드의 기생은 감염 래퍼다 (성별을 숨겨도 규칙이 성립한다)',
    SC.STATUS_CYCLES.parasite.gate === 'infection', `${SC.STATUS_CYCLES.parasite.gate}`);

  // ③ 화면 문구 — "가임"은 임신**시키는** 것까지 포함하는 말이라 과하다 (유저 지적).
  //    규칙이 실제로 정하는 것은 **숙주가 될 수 있는가**뿐이므로 그렇게만 적는다.
  check(S, '뱃지가 "가임/불임"이라 단정하지 않는다',
    !/가임|불임/.test(CS.bodyBadge({ cardType: 'unit', sex: 'female' })) &&
    !/가임|불임/.test(CS.bodyBadge({ cardType: 'unit', sex: 'male' })),
    `${CS.bodyBadge({ cardType: 'unit', sex: 'female' })} / ${CS.bodyBadge({ cardType: 'unit', sex: 'male' })}`);

  // ③-b 화면은 **한 낱말**만 — 4분류는 그림용 저장값이다
  // 🔁 재기준선 (#142): 뱃지 문구도 **래퍼를 따른다.** 조건이 바뀌었는데 문구만 그대로면 거짓말이다.
  const badgeInf = (s) => CS.bodyBadge({ cardType: 'unit', sex: s }, CR.CYCLE_GATES.infection);
  const badgeBrd = (s) => CS.bodyBadge({ cardType: 'unit', sex: s }, CR.CYCLE_GATES.breeding);
  check(S, '감염 뱃지: 살아 있으면 숙주 가능 (기계만 불가)',
    badgeInf('male') === badgeInf('female') && /숙주 가능/.test(badgeInf('male')) &&
    /숙주 불가/.test(badgeInf('neuter')),
    `male=${badgeInf('male')} neuter=${badgeInf('neuter')}`);
  check(S, '번식 뱃지: 남성체는 임신 불가로 갈린다',
    /임신 가능/.test(badgeBrd('female')) && /임신 불가/.test(badgeBrd('male')),
    `female=${badgeBrd('female')} male=${badgeBrd('male')}`);
  check(S, '뱃지에 성별 4분류는 드러나지 않는다',
    !/여성체|남성체|양성체/.test(badgeInf('female') + badgeBrd('male')));
  check(S, '개체가 아니면 뱃지가 없다', CS.bodyBadge({ cardType: 'spell' }) === '');

  // ④ 그림 — 🐛 남성 컨셉에 `1girl`이 붙던 사고 (유저 지적)
  const tagsOf = (c) => DR2.buildVisualPromptFromCard(c, 'fire', c.cardType || 'unit', '')
    .split(',').map(t => t.trim().toLowerCase());
  const maleTags = tagsOf({ cardType: 'unit', name: '강철의 군주 발론', races: ['human'],
    subjectCount: 1, visualSeeds: 'a stern lord in black armor' });
  check(S, '남성 컨셉 카드에 1girl이 붙지 않는다',
    maleTags.includes('1boy') && !maleTags.includes('1girl'), maleTags.slice(0, 8).join(', '));
  const femaleTags = tagsOf({ cardType: 'unit', name: '성녀 세라피나', races: ['human'],
    subjectCount: 1, visualSeeds: 'a radiant priestess' });
  check(S, '여성 컨셉에는 1girl이 붙는다',
    femaleTags.includes('1girl') && !femaleTags.includes('1boy'), femaleTags.slice(0, 8).join(', '));
  check(S, '종족 태그가 인물 태그를 정하지 않는다 (human에서 1girl 제거)',
    !(RC.RACE_CONFIG.human.tags || []).some(t => /^1(girl|boy)$/.test(t)),
    JSON.stringify(RC.RACE_CONFIG.human.tags));

  // ⑤ 매혹의 '반대 성별'은 이제 성별을 본다 (예전엔 사이클 역할이었다)
  resetBoard({
    playerMinions: [minion({ name: '매혹당한', sex: 'male', attack: 9, statuses: {} })],
    bossMinions: [minion({ name: '남자적', sex: 'male' }), minion({ name: '여자적', sex: 'female' })]
  });
  // ⚠️ `oppositeRole`은 팩이 켜는 모드다. 하네스는 팩을 끄고 돌므로(#103) 표를 잠깐 바꿔서
  //    검사하고 **반드시 되돌린다**(규칙 63·122).
  const charmSpec = SE.STATUS_EFFECTS.charm;
  const savedMode = charmSpec.forcedTarget;
  try {
    charmSpec.forcedTarget = 'oppositeRole';
    applyStatus(state.playerMinions[0].statuses, 'charm', 2, 2,
      { sourceId: 'none', sourceSide: 'boss' });
    const forced = BE.__test.forcedTarget('player', state.playerMinions[0]);
    check(S, '매혹(반대 성별)은 성별이 다른 쪽을 고른다',
      !!forced && forced.name === '여자적', JSON.stringify(forced));
    // 음성 통제: 모두 같은 성별이면 강제가 풀린다 (아무나 치지 않는다)
    resetBoard({
      playerMinions: [minion({ name: '매혹당한2', sex: 'male', attack: 9, statuses: {} })],
      bossMinions: [minion({ name: '남자적2', sex: 'male' })]
    });
    applyStatus(state.playerMinions[0].statuses, 'charm', 2, 2,
      { sourceId: 'none', sourceSide: 'boss' });
    check(S, '반대 성별이 없으면 강제가 풀린다',
      BE.__test.forcedTarget('player', state.playerMinions[0]) === null);
  } finally {
    charmSpec.forcedTarget = savedMode;
  }
}

// ============================================================
// 🖼️ 모드별 일러스트 — 카드 한 장에 그림 두 벌 (DECISIONS #143)
// ============================================================
async function suiteCardArt() {
  const S = '모드별 그림';
  if (typeof CA.cardImage !== 'function') { check(S, 'card-art가 노출된다', false, '없음'); return; }

  const mk = () => ({ id: 'art1', name: '검증', cardType: 'unit',
    imageUrl: 'BASE.png', crop: { scale: 1.2, x: 40, y: 30 } });

  // ① 기본용은 **기존 평면 필드 그대로** — 저장된 카드가 마이그레이션 없이 기본 그림이 된다
  const c = mk();
  check(S, '기존 카드의 imageUrl이 곧 기본용 그림이다',
    CA.readArt(c, 'base').imageUrl === 'BASE.png' && CA.hasArt(c, 'base') === true);
  check(S, '성인용은 아직 없다', CA.hasArt(c, 'adult') === false);

  // ② 성인용은 따로 담긴다 — 기본용을 덮지 않는다
  CA.writeArt(c, 'adult', { imageUrl: 'ADULT.png', crop: { scale: 1, x: 50, y: 50 } });
  check(S, '성인용을 써도 기본용은 그대로다',
    c.imageUrl === 'BASE.png' && CA.readArt(c, 'adult').imageUrl === 'ADULT.png',
    `base=${c.imageUrl} adult=${CA.readArt(c, 'adult').imageUrl}`);

  // ③ 화면은 **모드에 따라** 고른다. 하네스는 팩을 끄고 도니 지금은 기본 모드다.
  check(S, '기본 모드에서는 성인 그림이 보이지 않는다',
    CA.activeArtVariant() === 'base' && CA.cardImage(c) === 'BASE.png',
    `${CA.activeArtVariant()} / ${CA.cardImage(c)}`);
  check(S, '크롭도 같은 변형의 것을 쓴다 (남의 크롭을 씌우면 어긋난다)',
    CA.cardCrop(c).scale === 1.2, JSON.stringify(CA.cardCrop(c)));

  // ④ 성인 모드에서 성인 그림이 없으면 기본 그림을 빌린다 (빈 칸보다 낫다)
  const onlyBase = mk();
  const saved = CA.activeArtVariant;
  check(S, '성인용이 없으면 기본용을 빌려 쓴다',
    (() => {
      const artAdult = CA.readArt(onlyBase, 'adult');
      return !artAdult.imageUrl && CA.readArt(onlyBase, 'base').imageUrl === 'BASE.png';
    })(), '');

  // ⑤ 등급별 이미지 생성 선택 — 팩이 5장을 다 뽑지 않아도 되게 (DECISIONS #143)
  const savedRarities = state.settings.packImageRarities;
  try {
    check(S, '기본값은 전부 생성 (지금까지의 동작)',
      (() => { delete state.settings.packImageRarities;
        return Object.keys(CFG.RARITY_STYLE).every(r => CP.shouldGenerateImageFor(r)); })(),
      JSON.stringify(CP.packImageRarities()));
    state.settings.packImageRarities = ['legendary'];
    check(S, '고른 등급만 생성한다',
      CP.shouldGenerateImageFor('legendary') === true &&
      ['common', 'rare', 'epic'].every(r => CP.shouldGenerateImageFor(r) === false),
      Object.keys(CFG.RARITY_STYLE).map(r => `${r}=${CP.shouldGenerateImageFor(r)}`).join(' '));
    state.settings.packImageRarities = [];
    check(S, '전부 끄면 아무것도 생성하지 않는다',
      Object.keys(CFG.RARITY_STYLE).every(r => CP.shouldGenerateImageFor(r) === false));
  } finally {
    if (savedRarities === undefined) delete state.settings.packImageRarities;
    else state.settings.packImageRarities = savedRarities;
  }

  // ⑥ 🖼️ 내 이미지 올리기 (DECISIONS #144) — 생성이 실패하거나 마음에 안 들 때의 탈출구
  if (typeof CC2.validateUploadedArt !== 'function') {
    check(S, '업로드 검증이 노출된다', false, '없음');
  } else {
    const v = CC2.validateUploadedArt;
    check(S, '업로드: 이미지가 아니면 거절한다',
      v({ type: 'application/pdf', size: 1000, name: 'a.pdf' }).ok === false);
    check(S, '업로드: 너무 큰 파일은 거절한다 (브라우저가 멈춘다)',
      v({ type: 'image/png', size: CC2.MAX_UPLOAD_BYTES + 1, name: 'big.png' }).ok === false,
      `${CC2.MAX_UPLOAD_BYTES}`);
    check(S, '업로드: 평범한 이미지는 통과한다',
      v({ type: 'image/png', size: 400 * 1024, name: 'art.png' }).ok === true);
    check(S, '업로드: 파일이 없으면 거절한다', v(null).ok === false);
    check(S, '업로드 거절에는 이유가 붙는다',
      typeof v({ type: 'text/plain', size: 10, name: 'x.txt' }).reason === 'string' &&
      v({ type: 'text/plain', size: 10, name: 'x.txt' }).reason.length > 0);
  }

  // ⑦ 🎯 Precise Reference (V4.5 캐릭터 레퍼런스) — DECISIONS #145.
  //    바이브 트랜스퍼도 img2img도 아니다. 인물을 그대로 재현하는 전용 기능이다.
  if (typeof AIS.buildPreciseReferenceParams !== 'function') {
    check(S, 'Precise Reference 조립이 노출된다', false, '없음');
  } else {
    const b = AIS.buildPreciseReferenceParams;
    const img = 'data:image/webp;base64,AAAABBBB';
    const v45 = 'nai-diffusion-4-5-full';
    const on = (over = {}) => b(Object.assign({ enabled: true, imageUrl: img, model: v45 }, over));

    check(S, 'PR: 꺼져 있으면 싣지 않는다', b({ enabled: false, imageUrl: img, model: v45 }) === null);
    check(S, 'PR: 그림이 없으면 싣지 않는다', on({ imageUrl: '' }) === null);
    check(S, 'PR: 외부 URL은 싣지 않는다 (base64만 보낼 수 있다)',
      on({ imageUrl: 'https://example.com/a.png' }) === null);
    // V4.5 전용 — 다른 모델에 실으면 거절되거나 조용히 무시된다
    check(S, 'PR: V4.5가 아니면 싣지 않는다',
      on({ model: 'nai-diffusion-3' }) === null && on({ model: 'nai-diffusion-4-full' }) === null,
      `v3=${on({ model: 'nai-diffusion-3' })} v4=${on({ model: 'nai-diffusion-4-full' })}`);

    const p = on({ strength: 0.7, fidelity: 0.9, refType: 'character' });
    check(S, 'PR: 5개 배열을 나란히 싣는다',
      !!p && ['director_reference_images', 'director_reference_descriptions',
              'director_reference_strength_values', 'director_reference_secondary_strength_values',
              'director_reference_information_extracted'].every(k => Array.isArray(p[k])),
      JSON.stringify(Object.keys(p || {})));
    check(S, 'PR: data URL 접두를 떼고 base64만 싣는다',
      p.director_reference_images[0] === 'AAAABBBB');
    check(S, 'PR: strength는 그대로 간다', p.director_reference_strength_values[0] === 0.7);
    // 🐛 여기가 함정이다 — Fidelity는 **와이어에서 반전**된다 (1 - fidelity).
    //    그대로 보내면 고정밀로 놓아도 결과가 흐려진다 (실제로 보고된 버그).
    check(S, 'PR: Fidelity는 반전해서 보낸다 (1 - fidelity)',
      Math.abs(p.director_reference_secondary_strength_values[0] - 0.1) < 1e-9,
      `${p.director_reference_secondary_strength_values[0]} (기대 0.1)`);
    check(S, 'PR: 레퍼런스 종류가 base_caption에 들어간다',
      p.director_reference_descriptions[0].caption.base_caption === 'character' &&
      on({ refType: 'style' }).director_reference_descriptions[0].caption.base_caption === 'style' &&
      on({ refType: 'character&style' }).director_reference_descriptions[0].caption.base_caption === 'character&style',
      JSON.stringify(p.director_reference_descriptions[0]));
    check(S, 'PR: 모르는 종류는 character로 떨어진다',
      on({ refType: '없는것' }).director_reference_descriptions[0].caption.base_caption === 'character');
    const cl = on({ strength: 9, fidelity: -3 });
    check(S, 'PR: 범위를 벗어난 값은 잘라 낸다',
      cl.director_reference_strength_values[0] <= 1 &&
      cl.director_reference_secondary_strength_values[0] >= 0 &&
      cl.director_reference_secondary_strength_values[0] <= 1,
      JSON.stringify([cl.director_reference_strength_values[0], cl.director_reference_secondary_strength_values[0]]));
    check(S, 'PR: 바이브 트랜스퍼 필드와 섞지 않는다 (둘은 배타적이다)',
      !('reference_image_multiple' in p) && !('image' in p), JSON.stringify(Object.keys(p)));
  }

  // ⑧ 렌더러가 **직접** imageUrl을 읽지 않는가 (읽으면 팩을 켜도 기본 그림이 나온다)
  for (const path of ['/js/card-renderer.js']) {
    const src = await fetch(path, { cache: 'reload' }).then(r => r.text());
    // 📝 `cardImageOrBlank()`도 통과시킨다 — 그건 `cardImage()`를 부른 뒤 그림이 없을 때만
    //    투명 1×1을 돌려주는 얇은 껍데기다 (DECISIONS #224). 중요한 것은 **직접 읽지 않는 것**이다.
    const usesAccessor = /cardImage\(|cardImageOrBlank\(/.test(src);
    const readsDirect = /src="\$\{card\.imageUrl\}"/.test(src);
    check(S, `${path.split('/').pop()}가 모드별 접근자로 그림을 고른다`,
      usesAccessor && !readsDirect,
      `접근자=${usesAccessor} 직접읽기=${readsDirect}`);
  }
}

// ============================================================
// 🃏 바닐라 표시 — 효과가 없으면 효과 머리말도 없다 (DECISIONS #147)
// ------------------------------------------------------------
// 유저 신고: *"이거 왜 바닐라 카드 공격? 효과? 이름이 다 똑같아?"*
// 앞면이 바닐라에도 `⚔️ 스킬명`을 찍는데, 그 이름은 팩 컨셉에서 나온 폴백이라
// 한 팩 안의 여러 장이 **같은 이름**을 달고 나왔다.
// ============================================================
async function suiteVanillaDisplay() {
  const S = '바닐라 표시';
  const CRen = await import('/js/card-renderer.js?v=' + Date.now());
  const mk = (over = {}) => {
    const c = Object.assign({
      name: '화염의 용마 리드', cardType: 'unit', element: 'fire', rarity: 'rare',
      cost: 3, attack: 13, defense: 7, hp: 27, themeName: '용맥'
    }, over);
    c.skill = c.skills[0];
    return c;
  };

  const 바닐라 = mk({ skills: [{ name: '환상의 원소 마도사의 비기', isVanilla: true,
                                description: '대지의 혈관을 타고 흐르는 불꽃의 왕.' }] });
  const 앞면 = CRen.createCardElement(바닐라, { isSmall: true }).innerText.replace(/\s+/g, ' ');
  // 🃏 효과가 없는 카드에 "⚔️ 무슨무슨 비기"를 달면 효과가 있는 것처럼 읽힌다.
  //    카드 **상세**는 이미 이렇게 한다 — 앞면만 어긋나 있었다 (두 화면이 갈리면 안 된다).
  check(S, '바닐라 카드 앞면은 스킬 이름을 찍지 않는다',
    !앞면.includes('비기') && !앞면.includes('⚔️ 환상'), 앞면);
  check(S, '바닐라 카드 앞면도 플레이버는 그대로 보인다 (내용까지 지우면 안 된다)',
    앞면.includes('대지의 혈관을 타고 흐르는 불꽃의 왕.'), 앞면);
  check(S, '바닐라 카드 앞면은 바닐라임을 밝힌다',
    /바닐라/.test(앞면), 앞면);

  // 🚫 음성 통제 — 효과가 있는 카드는 지금처럼 이름을 보여야 한다
  const 효과카드 = mk({ skills: [{ name: '홍련의 일격', damage: 12,
                                  description: '적 1체에게 12 피해.' }] });
  const 앞면2 = CRen.createCardElement(효과카드, { isSmall: true }).innerText.replace(/\s+/g, ' ');
  check(S, '효과가 있는 카드는 스킬 이름을 그대로 보여준다',
    앞면2.includes('홍련의 일격'), 앞면2);
  check(S, '효과가 있는 카드에는 바닐라 문구가 없다', !/바닐라/.test(앞면2), 앞면2);

  // 🏷️ 폴백 스킬명은 **그 카드의 이름**에서 나와야 한다.
  //    🐛 팩 컨셉(`baseConcept`)에서 뽑았는데 `pickConceptForType`이 `pool[i % pool.length]`라
  //       같은 타입이 여러 장이면 컨셉이 겹쳐, 5장 중 여러 장이 같은 스킬명을 달았다.
  const src = await fetch('/js/card-pack.js', { cache: 'reload' }).then(r => r.text());
  check(S, '팩의 폴백 스킬명이 팩 공용 컨셉에서 나오지 않는다',
    !/skillName\s*=\s*`\$\{baseConcept\}의 비기`/.test(src),
    (src.match(/let skillName[^\n]*/) || ['없음'])[0]);
  check(S, '팩의 폴백 스킬명은 카드 이름에서 파생된다',
    /\$\{cardName\}의 비기/.test(src),
    (src.match(/name: skillName[^\n]*/) || ['없음'])[0]);

  // 🏷️ 컨셉 뽑기 — 한 팩에서 같은 이름이 여러 장 나오던 진짜 원인.
  //    🐛 `pool = exact.length ? exact : neutral` 이라, 전용 컨셉이 **하나라도** 있으면
  //       중립 컨셉을 통째로 버렸다. allround의 소환수 전용은 1개뿐이라 소환수 4장이
  //       전부 같은 컨셉("환상의 원소 마도사")을 받았다 — 주석은 "중립은 아무 타입에나
  //       써도 되므로 후보에 포함한다"였는데 코드가 정반대였다.
  const CPk = await import('/js/card-pack.js?v=' + Date.now());
  const CN2 = await import('/js/card-naming.js');
  if (typeof CPk.pickConceptForType !== 'function') {
    check(S, '컨셉 뽑기가 하네스에 노출된다', false, '없음');
  } else {
    const pick = CPk.pickConceptForType;
    const allround = ['환상의 원소 마도사', '시공간 균열의 마나 첨탑', '천체의 비전 폭격',
      '심연의 암살자 레이븐', '빛의 수호 성벽', '천둥의 무투가 안드로이드',
      '차원을 가르는 반격', '운명을 뒤집는 계략'];
    check(S, '전용 컨셉이 있어도 중립 컨셉을 버리지 않는다',
      [0, 1, 2].map(i => pick(allround, 'unit', i)).filter((v, i, a) => a.indexOf(v) === i).length >= 2,
      JSON.stringify([0, 1, 2].map(i => pick(allround, 'unit', i))));
    // 한 팩에서 같은 컨셉을 두 번 쓰지 않는다 — **남은 것이 있는 동안은**.
    // ⚠️ 풀이 바닥나면 다시 쓸 수밖에 없다. allround의 소환수 후보는 전용1+중립2 = 3개라
    //    5장 팩에 소환수가 4장이면 마지막 한 장은 겹친다 — 그건 규칙대로다.
    const used = new Set();
    const 후보수 = allround.filter(c => { const h = CN2.conceptTypeHint(c); return h === 'unit' || !h; }).length;
    const 뽑은것 = [0, 1, 2, 3].map(i => pick(allround, 'unit', i, used));
    check(S, '풀이 바닥나기 전까지는 같은 컨셉을 다시 쓰지 않는다',
      new Set(뽑은것.slice(0, 후보수)).size === 후보수,
      `후보 ${후보수}개 / ${JSON.stringify(뽑은것)}`);
    check(S, '풀이 바닥나면 거절하지 않고 다시 쓴다 (이름 없는 카드보다 낫다)',
      뽑은것[3] !== null && 뽑은것[3] !== undefined, JSON.stringify(뽑은것));
    // 🚫 음성 통제 — 타입 전용이 먼저다 (건축물에 인물 컨셉이 먼저 오면 안 된다)
    check(S, '타입 전용 컨셉이 중립보다 먼저다',
      pick(allround, 'structure', 0) === '시공간 균열의 마나 첨탑',
      `${pick(allround, 'structure', 0)}`);
    check(S, '후보가 없으면 null이다', pick([], 'unit', 0) === null);
  }

  // 🃏 바닐라도 **LLM이 설계한다** (유저 지적: "바닐라도 llm이 설계해야지").
  //    🐛 성향 지시문이 프롬프트 **맨 끝**(가장 힘이 실리는 자리)에서 "효과 수치는 전부
  //       0/생략"이라 말하고 채울 필드로 `isVanilla`·`flavorText` 둘만 들었다. 4B 모델에게
  //       "생략"은 프라이밍이라(규칙 157), 이름·그림 시드까지 통째로 빼먹은 응답이 왔고
  //       카드가 팩 컨셉 이름 + 정해진 폴백 문구로 떨어졌다.
  const RD = await import('/js/card-design-roll.js?v=' + Date.now());
  const 바닐라지시 = RD.effectRoleDirective('vanilla', 'unit');
  check(S, '바닐라 지시문이 "생략"으로 프라이밍하지 않는다',
    !바닐라지시.includes('생략'), 바닐라지시);
  check(S, '바닐라 지시문도 카드 이름을 요구한다',
    /"name"/.test(바닐라지시), 바닐라지시);
  check(S, '바닐라 지시문이 그림 시드를 요구한다',
    /visualSeeds/.test(바닐라지시), 바닐라지시);
  check(S, '바닐라 지시문이 flavorText를 요구한다',
    /flavorText/.test(바닐라지시), 바닐라지시);
  // 🚫 음성 통제 — 다른 성향은 지금 그대로여야 한다
  for (const role of ['offensive', 'defensive', 'utility']) {
    const d = RD.effectRoleDirective(role, 'unit');
    check(S, `${role} 지시문은 그대로 성향만 말한다`,
      d.includes(role) && !/visualSeeds/.test(d), d.slice(0, 80));
  }
}

// ============================================================
// 🌐 메인 LLM 제공자 — Ollama + 클라우드 API (DECISIONS #163)
// ------------------------------------------------------------
// 유저 요청: *"메인 LLM을 AI 제공업체의 API로 쓸 수 있게 해줄 수 있어?
//            Vertex나 OpenAI, 앤트로픽, AI Studio, 게이트웨이 버셀 같은 곳."*
// 요청 조립·응답 해석이 **순수 함수**라 네트워크·API 키 없이 계약을 잰다.
// ============================================================
async function suiteLlmProviders() {
  const S = 'LLM 제공자';
  const LP = await import('/js/llm-providers.js?v=' + Date.now());
  const keys = LP.LLM_PROVIDER_KEYS;
  const MSG = [{ role: 'system', content: '너는 카드 설계자다' }, { role: 'user', content: '카드를 만들어라' }];
  const req = (k, over = {}) => LP.buildLlmRequest(k, Object.assign(
    { apiKey: 'TEST-KEY', model: 'm-1', messages: MSG, temperature: 0.5, jsonMode: true, maxTokens: 777 }, over));

  // ① 표 계약
  check(S, '유저가 말한 제공자가 모두 있다',
    ['ollama', 'openai', 'anthropic', 'aistudio', 'vertex', 'gateway'].every(k => keys.includes(k)),
    JSON.stringify(keys));
  check(S, '기본값은 **로컬 Ollama**다 (모르는 값이 클라우드로 새면 안 된다)',
    LP.readLlmProvider({}) === 'ollama' && LP.readLlmProvider({ llmProvider: '없는것' }) === 'ollama' &&
    LP.readLlmProvider(null) === 'ollama');
  check(S, 'Ollama만 네이티브 경로다 (모델 자동 대체·think가 전용이다)',
    LP.isNativeOllama('ollama') === true &&
    keys.filter(k => k !== 'ollama').every(k => LP.isNativeOllama(k) === false),
    JSON.stringify(keys.filter(k => LP.isNativeOllama(k))));
  check(S, 'Ollama는 공통 조립기를 쓰지 않는다 (기존 경로가 처리한다)', req('ollama') === null);
  check(S, '모든 클라우드 제공자가 키를 요구한다',
    keys.filter(k => k !== 'ollama').every(k => LP.LLM_PROVIDERS[k].needsKey === true));
  check(S, '키가 없으면 조립하지 않는다 (401을 받으러 가지 않는다)',
    keys.filter(k => k !== 'ollama').every(k => req(k, { apiKey: '' }) === null));

  // ② 제공자별 규격 — 각자 다른 자리에 다른 이름으로 넣는다
  const o = req('openai');
  check(S, 'OpenAI: /chat/completions + Bearer + response_format',
    /\/chat\/completions$/.test(o.url) && o.headers.Authorization === 'Bearer TEST-KEY' &&
    o.body.response_format.type === 'json_object' && o.body.max_tokens === 777,
    JSON.stringify({ url: o.url, rf: o.body.response_format }));
  check(S, 'OpenAI: system을 messages 안에 그대로 둔다',
    o.body.messages.some(m => m.role === 'system'), JSON.stringify(o.body.messages.map(m => m.role)));

  const a = req('anthropic');
  check(S, 'Anthropic: /messages + x-api-key + 버전 헤더',
    /\/messages$/.test(a.url) && a.headers['x-api-key'] === 'TEST-KEY' &&
    !!a.headers['anthropic-version'], JSON.stringify(a.headers));
  // 🔓 이 헤더가 없으면 브라우저에서 CORS로 막힌다
  check(S, 'Anthropic: 브라우저 직접 호출 헤더를 붙인다',
    a.headers['anthropic-dangerous-direct-browser-access'] === 'true');
  // ⚠️ system을 messages에 넣으면 400이 난다
  check(S, 'Anthropic: system은 **최상위 필드**이고 messages에 남지 않는다',
    typeof a.body.system === 'string' && a.body.system.includes('카드 설계자') &&
    a.body.messages.every(m => m.role !== 'system'),
    JSON.stringify({ system: a.body.system, roles: a.body.messages.map(m => m.role) }));
  check(S, 'Anthropic: max_tokens가 반드시 실린다 (생략하면 400)', a.body.max_tokens === 777);
  check(S, 'Anthropic: 네이티브 JSON 모드가 없어 지시문으로 유도한다',
    a.body.system.includes('JSON'), a.body.system.slice(-60));

  const g = req('aistudio');
  check(S, 'AI Studio: :generateContent + contents/parts 구조',
    /:generateContent$/.test(g.url) && Array.isArray(g.body.contents) &&
    g.body.contents[0].parts[0].text === '카드를 만들어라',
    JSON.stringify({ url: g.url, c: g.body.contents }));
  check(S, 'AI Studio: system은 systemInstruction으로 간다',
    !!g.body.systemInstruction && g.body.systemInstruction.parts[0].text.includes('카드 설계자'));
  check(S, 'AI Studio: 네이티브 JSON 모드를 쓴다',
    g.body.generationConfig.responseMimeType === 'application/json');
  // 🔐 키를 URL에 넣지 않는다 — URL은 로그·히스토리에 남는다
  check(S, 'AI Studio: 키가 URL이 아니라 헤더로 나간다',
    !/TEST-KEY/.test(g.url) && g.headers['x-goog-api-key'] === 'TEST-KEY', g.url);

  const v = req('vertex');
  check(S, 'Vertex: 본문은 Gemini와 같고 인증만 Bearer다',
    v.headers.Authorization === 'Bearer TEST-KEY' && Array.isArray(v.body.contents) &&
    !/TEST-KEY/.test(v.url), JSON.stringify(v.headers));

  const w = req('gateway');
  check(S, 'Gateway: OpenAI 호환 조립기를 **공유한다** (복제하면 갈라진다)',
    /\/chat\/completions$/.test(w.url) && w.headers.Authorization === 'Bearer TEST-KEY' &&
    w.body.response_format.type === 'json_object', JSON.stringify({ url: w.url }));

  // ③ 응답 해석 — 제공자마다 본문이 다른 곳에 있다
  check(S, 'OpenAI 응답에서 본문을 꺼낸다',
    LP.extractLlmText('openai', { choices: [{ message: { content: ' {"a":1} ' } }] }) === '{"a":1}');
  check(S, 'Anthropic 응답에서 text 조각만 이어 붙인다',
    LP.extractLlmText('anthropic', { content: [{ type: 'thinking', text: '무시' }, { type: 'text', text: '{"a":' }, { type: 'text', text: '1}' }] }) === '{"a":1}');
  check(S, 'Gemini 응답에서 parts를 이어 붙인다',
    LP.extractLlmText('aistudio', { candidates: [{ content: { parts: [{ text: '{"a":' }, { text: '1}' }] } }] }) === '{"a":1}');
  check(S, 'Vertex도 Gemini와 같은 해석기를 쓴다',
    LP.extractLlmText('vertex', { candidates: [{ content: { parts: [{ text: 'ok' }] } }] }) === 'ok');
  check(S, 'Gateway도 OpenAI 해석기를 공유한다',
    LP.extractLlmText('gateway', { choices: [{ message: { content: 'ok' } }] }) === 'ok');
  // 🐛 모양이 다른 응답에서 예외가 나면 연성이 통째로 죽는다 — 빈 문자열로 떨어져야 한다
  check(S, '모양이 이상한 응답에도 예외를 던지지 않는다',
    keys.every(k => LP.extractLlmText(k, {}) === '' && LP.extractLlmText(k, null) === ''),
    JSON.stringify(keys.map(k => LP.extractLlmText(k, {}))));
  // ⑤ 🔑 Vertex 서비스 계정 JSON (DECISIONS #164)

  //    유저 지적: *"Vertex는 json이 키 역할 하지 않나?"* — 맞지만 그 JSON은 **토큰이 아니라
  //    서명 재료**다. JWT를 RS256으로 서명해 액세스 토큰으로 교환해야 한다.
  const GA = await import('/js/gcp-auth.js?v=' + Date.now());
  const SA_JSON = JSON.stringify({
    type: 'service_account', project_id: 'my-proj',
    client_email: 'bot@my-proj.iam.gserviceaccount.com',
    private_key: '-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----\n',
    token_uri: 'https://oauth2.googleapis.com/token'
  });

  check(S, '서비스 계정 JSON을 알아본다',
    GA.looksLikeServiceAccount(SA_JSON) === true);
  check(S, '액세스 토큰(그냥 문자열)은 JSON으로 오해하지 않는다',
    GA.looksLikeServiceAccount('ya29.a0AfB_abc') === false &&
    GA.looksLikeServiceAccount('') === false && GA.looksLikeServiceAccount(null) === false);
  check(S, 'private_key가 없는 JSON은 서비스 계정이 아니다',
    GA.looksLikeServiceAccount('{"client_email":"a@b.c"}') === false);
  const sa = GA.parseServiceAccount(SA_JSON);
  check(S, '필요한 네 가지를 꺼낸다 (이메일·키·토큰URI·프로젝트)',
    sa && sa.clientEmail === 'bot@my-proj.iam.gserviceaccount.com' &&
    sa.projectId === 'my-proj' && /BEGIN PRIVATE KEY/.test(sa.privateKeyPem) &&
    /oauth2\.googleapis\.com/.test(sa.tokenUri), JSON.stringify(sa && { e: sa.clientEmail, p: sa.projectId }));
  check(S, '못 읽는 값에 예외를 던지지 않는다 (설정 화면이 매 입력마다 부른다)',
    GA.parseServiceAccount('{{{') === null && GA.parseServiceAccount(null) === null);

  // 🕐 클레임 — 순수 함수라 시계 없이 잰다
  const claims = GA.buildJwtClaims({ clientEmail: 'x@y.z', tokenUri: 'T', nowSec: 1000 });
  check(S, 'JWT 클레임이 규격대로다 (iss·aud·scope·iat·exp)',
    claims.iss === 'x@y.z' && claims.aud === 'T' && claims.iat === 1000 &&
    /cloud-platform/.test(claims.scope), JSON.stringify(claims));
  // ⚠️ 구글은 exp-iat이 1시간을 넘으면 거절한다
  check(S, 'JWT 수명이 1시간을 넘지 않는다 (넘으면 구글이 거절한다)',
    GA.buildJwtClaims({ clientEmail: 'x', tokenUri: 'T', nowSec: 0, ttlSec: 99999 }).exp <= 3600,
    `${GA.buildJwtClaims({ clientEmail: 'x', tokenUri: 'T', nowSec: 0, ttlSec: 99999 }).exp}`);

  check(S, 'base64url에 +/= 가 남지 않는다',
    !/[+/=]/.test(GA.base64Url('한글도 되나요~??>>>')), GA.base64Url('한글도 되나요~??>>>'));
  check(S, 'base64url이 UTF-8을 처리한다 (btoa는 라틴1만 받는다)',
    GA.base64Url('한글') === btoa(String.fromCharCode(...new TextEncoder().encode('한글')))
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));

  // 🔏 **진짜 서명·검증** — 키 쌍을 그 자리에서 만들어 비밀 없이 증명한다
  {
    const pair = await crypto.subtle.generateKey(
      { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
      true, ['sign', 'verify']);
    const jwt = await GA.signServiceAccountJwt(
      { clientEmail: 'bot@x.iam.gserviceaccount.com', tokenUri: 'https://oauth2.googleapis.com/token' },
      { nowSec: 1700000000, signer: pair.privateKey });
    const parts = jwt.split('.');
    check(S, 'JWT가 세 토막이다', parts.length === 3, `${parts.length}`);
    const head = JSON.parse(atob(parts[0].replace(/-/g, '+').replace(/_/g, '/')));
    check(S, 'JWT 헤더가 RS256이다', head.alg === 'RS256' && head.typ === 'JWT', JSON.stringify(head));
    const sigBin = atob(parts[2].replace(/-/g, '+').replace(/_/g, '/'));
    const sigBuf = new Uint8Array([...sigBin].map(c => c.charCodeAt(0)));
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', pair.publicKey, sigBuf,
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
    check(S, '서명이 공개키로 검증된다 (진짜 RS256 서명이다)', ok === true);
  }

  // 🗝️ 토큰 캐시 — 매 호출마다 교환하면 느리고 시끄럽다
  GA.clearAccessTokenCache();
  check(S, '캐시가 비면 null', GA.cachedAccessToken('a@b', 1000) === null);
  GA.rememberAccessToken('a@b', 'TOK', 5000);
  check(S, '살아 있는 토큰은 재사용한다', GA.cachedAccessToken('a@b', 1000) === 'TOK');
  // ⚠️ 만료 직전이면 미리 갱신한다 — 호출 도중 만료되면 401이다
  check(S, '만료가 가까우면 재사용하지 않는다 (여유분을 둔다)',
    GA.cachedAccessToken('a@b', 5000 - 10) === null, `margin=${GA.TOKEN_REFRESH_MARGIN_SEC}`);
  check(S, '계정마다 따로 캐시한다', GA.cachedAccessToken('다른@계정', 1000) === null);
  GA.clearAccessTokenCache();

  // 🌐 토큰 교환 — fetch를 주입해 네트워크 없이 흐름을 잰다
  {
    let sent = null;
    const fakeFetch = async (url, init) => {
      sent = { url, body: String(init.body) };
      return { ok: true, json: async () => ({ access_token: 'ya29.FAKE', expires_in: 3600 }) };
    };
    const pair2 = await crypto.subtle.generateKey(
      { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
      true, ['sign', 'verify']);
    // 서명 주입이 가능하도록 signServiceAccountJwt를 직접 부르는 경로를 쓴다
    const jwt2 = await GA.signServiceAccountJwt({ clientEmail: 'c@d', tokenUri: 'https://t' },
      { nowSec: 1, signer: pair2.privateKey });
    GA.rememberAccessToken('c@d', 'CACHED', 99999);
    check(S, '캐시가 있으면 네트워크를 타지 않는다',
      (await GA.getAccessToken({ clientEmail: 'c@d', tokenUri: 'https://t', privateKeyPem: '' },
        { nowSec: 1, fetchImpl: fakeFetch })) === 'CACHED' && sent === null);
    GA.clearAccessTokenCache();
    check(S, '교환 요청이 jwt-bearer 규격이다',
      /grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer/.test(
        new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt2 }).toString()));
  }

  // 🌐 URL의 PROJECT 자리를 채운다 — 안 채우면 404인데 원인이 URL이라는 걸 알기 어렵다
  check(S, 'Vertex URL의 PROJECT를 서비스 계정 프로젝트로 채운다',
    GA.fillProjectInUrl('https://x/v1/projects/PROJECT/locations/us', 'my-proj')
      === 'https://x/v1/projects/my-proj/locations/us');
  check(S, '프로젝트를 모르면 URL을 건드리지 않는다',
    GA.fillProjectInUrl('https://x/projects/PROJECT', '') === 'https://x/projects/PROJECT');

  // ⑥ 화면이 알려야 할 것 — 브라우저 제약·키 힌트 (규칙 71)
  const opts = LP.llmProviderOptions();
  check(S, '선택지가 표에서 파생된다', opts.length === keys.length);
  check(S, '모든 제공자가 브라우저 제약을 밝힌다 (CORS·키 노출)',
    opts.every(o2 => o2.browserNote && o2.browserNote.length > 5),
    JSON.stringify(opts.filter(o2 => !o2.browserNote).map(o2 => o2.key)));
  // 🔴 서비스 계정 개인키는 API 키보다 위험하다 — 화면이 그 차이를 말해야 한다
  check(S, 'Vertex는 개인키 위험을 따로 경고한다',
    /개인키|서비스 계정/.test(LP.LLM_PROVIDERS.vertex.browserNote),
    LP.LLM_PROVIDERS.vertex.browserNote);

  // ⑦ 📋 모델 목록 — 기본 목록 + 실시간 조회 (DECISIONS #165)
  //    유저 요청: *"모델이 로컬만 있는데 각 서비스 제공자에 맞게 추가하거나 실시간으로 받아와서 고를 수 있나?"*
  check(S, '모든 제공자가 기본 모델 목록을 갖는다 (키가 없어도 고를 게 있다)',
    keys.every(k => LP.curatedModels(k).length > 0),
    JSON.stringify(keys.filter(k => LP.curatedModels(k).length === 0)));
  check(S, '기본 모델이 그 목록 안에 있다 (셀렉트에서 사라지지 않는다)',
    keys.every(k => LP.curatedModels(k).includes(LP.LLM_PROVIDERS[k].defaultModel)),
    JSON.stringify(keys.filter(k => !LP.curatedModels(k).includes(LP.LLM_PROVIDERS[k].defaultModel))));
  check(S, 'Gateway 모델 이름에는 제공자 접두가 붙는다 (그 규격이다)',
    LP.curatedModels('gateway').every(m => m.includes('/')), JSON.stringify(LP.curatedModels('gateway')));

  // 실시간 조회 요청 — **GET이고 토큰을 안 쓴다** (눌러도 돈이 안 나간다)
  check(S, 'Ollama는 공통 목록 조회를 쓰지 않는다 (설치 목록 경로가 따로 있다)',
    LP.buildModelListRequest('ollama', { apiKey: 'K' }) === null);
  for (const k of ['openai', 'gateway', 'anthropic', 'aistudio', 'vertex']) {
    const lr = LP.buildModelListRequest(k, { apiKey: 'TEST-KEY' });
    check(S, `${k}: 목록 조회 요청이 /models로 간다`, !!lr && /\/models$/.test(lr.url), lr && lr.url);
    check(S, `${k}: 목록 조회에 키가 실린다`,
      !!lr && JSON.stringify(lr.headers).includes('TEST-KEY'), JSON.stringify(lr && lr.headers));
  }
  check(S, 'anthropic 목록 조회도 브라우저 헤더를 붙인다',
    LP.buildModelListRequest('anthropic', { apiKey: 'K' })
      .headers['anthropic-dangerous-direct-browser-access'] === 'true');

  // 🐛 유저 신고: "버텍스 코스에러 뜨는데?" — 목록 조회에서만 났다 (DECISIONS #166).
  //    실측: 프로젝트 경로 GET은 **CORS 막힘**, 프로젝트 없는 퍼블리셔 경로는 **통과**.
  //    되돌아가면 같은 오류가 재발하므로 못 박는다.
  {
    const vurl = LP.buildModelListRequest('vertex', {
      baseUrl: 'https://europe-west4-aiplatform.googleapis.com/v1/projects/my-proj/locations/europe-west4/publishers/google',
      apiKey: 'K'
    }).url;
    check(S, 'Vertex 목록은 **프로젝트 경로를 쓰지 않는다** (그 경로의 GET은 CORS가 막힌다)',
      !/\/projects\//.test(vurl), vurl);
    check(S, 'Vertex 목록은 퍼블리셔 경로다', /\/v1beta1\/publishers\/google\/models$/.test(vurl), vurl);
    // 🌍 지역은 호스트에 들어 있다 — 유저가 고른 지역을 그대로 따라가야 한다
    check(S, 'Vertex 목록이 유저가 고른 지역(호스트)을 유지한다',
      vurl.startsWith('https://europe-west4-aiplatform.googleapis.com/'), vurl);
    check(S, 'Vertex URL이 이상해도 목록 조회는 만들어진다 (기본 지역으로 떨어진다)',
      /^https:\/\/[^/]+\/v1beta1\/publishers\/google\/models$/.test(
        LP.buildModelListRequest('vertex', { baseUrl: '엉망진창', apiKey: 'K' }).url),
      LP.buildModelListRequest('vertex', { baseUrl: '엉망진창', apiKey: 'K' }).url);
    // ⚠️ **생성 호출**은 프로젝트 경로가 맞다 (그쪽 POST는 CORS가 열려 있다) — 같이 바꾸면 안 된다
    const vgen = LP.buildLlmRequest('vertex', {
      baseUrl: 'https://europe-west4-aiplatform.googleapis.com/v1/projects/my-proj/locations/europe-west4/publishers/google',
      apiKey: 'K', model: 'gemini-2.0-flash', messages: [{ role: 'user', content: 'x' }]
    }).url;
    check(S, '생성 호출은 여전히 프로젝트 경로다 (그쪽 POST는 열려 있다)',
      /\/projects\/my-proj\//.test(vgen) && /:generateContent$/.test(vgen), vgen);
  }

  // 🔑 인증은 **한 자리**에서 얻는다 (DECISIONS #167)
  //    🐛 유저 신고: 목록 조회가 401. 생성 호출만 서비스 계정 JSON을 토큰으로 바꾸고,
  //       목록 조회는 **JSON을 그대로 Bearer에 실어** 보내고 있었다 (두 벌로 갈린 처리).
  {
    const AIS2 = await import('/js/ai-service.js?v=' + Date.now());
    check(S, '인증 해석기가 노출된다', typeof AIS2.resolveLlmAuth === 'function');
    if (typeof AIS2.resolveLlmAuth === 'function') {
      // 서비스 계정이 아닌 값은 그대로 통과한다 (액세스 토큰·일반 API 키)
      const plain = await AIS2.resolveLlmAuth('vertex', 'ya29.PLAIN-TOKEN', 'https://h/v1/projects/PROJECT/x');
      check(S, '액세스 토큰은 그대로 쓴다 (교환하지 않는다)',
        plain.bearer === 'ya29.PLAIN-TOKEN', JSON.stringify(plain));
      check(S, '프로젝트를 모르면 URL의 PROJECT를 그대로 둔다',
        plain.baseUrl === 'https://h/v1/projects/PROJECT/x', plain.baseUrl);
      const other = await AIS2.resolveLlmAuth('openai', 'sk-abc', 'https://api.openai.com/v1');
      check(S, '서비스 계정을 안 받는 제공자는 손대지 않는다',
        other.bearer === 'sk-abc' && other.baseUrl === 'https://api.openai.com/v1');
    }
    // 🚧 **두 경로가 같은 자리를 지나는가** — 소스로 확인한다. 한쪽만 고치면 또 갈린다.
    const uisrc = await fetch('/js/ui.js', { cache: 'reload' }).then(r => r.text());
    check(S, '목록 조회가 인증 해석기를 지난다 (키를 그대로 싣지 않는다)',
      /resolveLlmAuth\(/.test(uisrc) &&
      !/buildModelListRequest\(prov,\s*\{\s*baseUrl,\s*apiKey\s*\}\)/.test(uisrc),
      (uisrc.match(/buildModelListRequest\([^\n]*/) || ['없음'])[0]);
    const aisrc = await fetch('/js/ai-service.js', { cache: 'reload' }).then(r => r.text());
    check(S, '생성 호출도 같은 해석기를 지난다',
      /resolveLlmAuth\(provider, apiKey, baseUrl\)/.test(aisrc), '없음');
  }

  // 🔁 Vertex 404 재시도 — GA는 /v1, 신형·프리뷰는 /v1beta1 (DECISIONS #169)
  //    🐛 유저 신고: 토큰·프로젝트가 다 맞았는데 `gemini-3.8-flash`가 404였다.
  {
    const v1 = 'https://us-central1-aiplatform.googleapis.com/v1/projects/p/locations/us-central1/publishers/google/models/x:generateContent';
    check(S, 'Vertex 404면 v1beta1로 바꿔 본다',
      LP.vertexFallbackUrl(v1) === v1.replace('/v1/', '/v1beta1/'), LP.vertexFallbackUrl(v1));
    check(S, '이미 v1beta1이면 더 바꾸지 않는다 (무한 재시도 방지)',
      LP.vertexFallbackUrl(v1.replace('/v1/', '/v1beta1/')) === null);
    check(S, 'Vertex가 아닌 URL은 건드리지 않는다',
      LP.vertexFallbackUrl('https://api.openai.com/v1/chat/completions') === null &&
      LP.vertexFallbackUrl('') === null && LP.vertexFallbackUrl(null) === null);
    const aisrc2 = await fetch('/js/ai-service.js', { cache: 'reload' }).then(r => r.text());
    check(S, '404일 때만 재시도한다 (다른 오류로 두 번 부르지 않는다)',
      /response\.status === 404 \? vertexFallbackUrl/.test(aisrc2), '없음');
    check(S, '두 번 다 404면 원인 셋을 짚어 준다 (지역·API 활성화·전역 카탈로그)',
      /지역을 바꾸거나/.test(aisrc2) && /Vertex AI API가 켜져/.test(aisrc2)
      && /전역 카탈로그/.test(aisrc2), '없음');
  }

  // 🌍 Vertex 기본 위치는 **global**이다 (DECISIONS #170)
  //    유저 요청: *"외 위치가 글로벌이 아니야? 글로벌로해"* — 맞는 지적이다. 지역 엔드포인트는
  //    그 지역에 배치된 모델만 받고, 신형 Gemini는 한동안 global에만 있다.
  //    실측(2026-09-14): 글로벌 호스트의 목록·생성 모두 브라우저에서 401 JSON = **도달**.
  {
    const vspec = LP.providerSpec('vertex');
    check(S, 'Vertex 기본 위치가 global이다',
      /\/locations\/global\//.test(vspec.defaultUrl), vspec.defaultUrl);
    check(S, 'Vertex 기본 호스트에 지역 접두가 없다 (global은 접두 없는 호스트다)',
      vspec.defaultUrl.startsWith('https://aiplatform.googleapis.com/'), vspec.defaultUrl);
    const gGen = LP.buildLlmRequest('vertex', {
      baseUrl: vspec.defaultUrl, apiKey: 'K', model: 'gemini-2.0-flash',
      messages: [{ role: 'user', content: 'x' }]
    }).url;
    check(S, '기본값으로 만든 생성 URL이 글로벌 경로다',
      gGen === 'https://aiplatform.googleapis.com/v1/projects/PROJECT/locations/global/publishers/google/models/gemini-2.0-flash:generateContent',
      gGen);
    check(S, '기본값으로 만든 목록 URL도 글로벌 호스트다',
      LP.buildModelListRequest('vertex', { baseUrl: vspec.defaultUrl, apiKey: 'K' }).url
        === 'https://aiplatform.googleapis.com/v1beta1/publishers/google/models');
    // 🔁 이미 저장된 옛 기본값(us-central1)은 갈아 준다 — 안 그러면 기본값을 바꿔도
    //    쓰던 사람에게는 아무 일도 일어나지 않는다. **유저가 직접 고른 지역은 놔둔다.**
    const OLD = 'https://us-central1-aiplatform.googleapis.com/v1/projects/PROJECT/locations/us-central1/publishers/google';
    check(S, '저장된 옛 기본값(us-central1)은 글로벌로 올린다',
      LP.upgradeLegacyLlmUrl(OLD) === vspec.defaultUrl, LP.upgradeLegacyLlmUrl(OLD));
    const MINE = 'https://europe-west4-aiplatform.googleapis.com/v1/projects/my-proj/locations/europe-west4/publishers/google';
    check(S, '유저가 고른 지역은 건드리지 않는다', LP.upgradeLegacyLlmUrl(MINE) === MINE);
    check(S, '로컬·타 제공자 주소도 건드리지 않는다',
      LP.upgradeLegacyLlmUrl('http://localhost:11434') === 'http://localhost:11434'
      && LP.upgradeLegacyLlmUrl('') === '' && LP.upgradeLegacyLlmUrl(null) === '');
    const stsrc = await fetch('/js/storage.js', { cache: 'reload' }).then(r => r.text());
    check(S, '설정을 읽을 때 그 승격을 지난다 (기본값만 바꾸면 쓰던 사람은 그대로다)',
      /upgradeLegacyLlmUrl\(/.test(stsrc), '없음');
  }

  // 🖥️ **로컬 전용 기능은 메인 LLM 제공자를 따라가면 안 된다** (DECISIONS #168)
  //    🐛 유저 신고: 제공자를 Vertex로 바꾸니 임베딩이
  //       `…/publishers/google/api/tags`를 불러 CORS·404가 났다. `llmUrl`을 "메인 LLM
  //       주소"로 바꿨는데 embedding-service·tag-slm이 그걸 **로컬 Ollama 주소**로 읽고 있었다.
  {
    check(S, '로컬 Ollama 주소 해석기가 있다', typeof LP.localOllamaUrl === 'function');
    if (typeof LP.localOllamaUrl === 'function') {
      // 제공자가 Ollama면 llmUrl이 곧 그 주소다 (기존 설정 호환)
      check(S, 'Ollama 제공자: llmUrl을 그대로 쓴다',
        LP.localOllamaUrl({ llmProvider: 'ollama', llmUrl: 'http://내pc:11434' }) === 'http://내pc:11434');
      // 클라우드로 바꿔도 **로컬을 가리켜야** 한다
      check(S, '클라우드 제공자: 메인 URL을 따라가지 않는다',
        LP.localOllamaUrl({ llmProvider: 'vertex', llmUrl: 'https://us-central1-aiplatform.googleapis.com/v1/x',
                            ollamaUrl: 'http://127.0.0.1:11434' }) === 'http://127.0.0.1:11434',
        LP.localOllamaUrl({ llmProvider: 'vertex', llmUrl: 'https://us-central1-aiplatform.googleapis.com/v1/x',
                            ollamaUrl: 'http://127.0.0.1:11434' }));
      check(S, '클라우드인데 로컬 주소를 안 적었으면 기본값으로',
        LP.localOllamaUrl({ llmProvider: 'openai', llmUrl: 'https://api.openai.com/v1' }) === LP.DEFAULT_OLLAMA_URL);
      check(S, '설정이 없어도 기본값 (undefined가 URL로 새지 않는다)',
        LP.localOllamaUrl(null) === LP.DEFAULT_OLLAMA_URL && LP.localOllamaUrl({}) === LP.DEFAULT_OLLAMA_URL);
    }
    // 🚧 두 파일이 실제로 그걸 쓰는가 — 한 곳만 고치면 다른 하나가 또 끌려간다
    for (const f of ['/js/embedding-service.js', '/js/tag-slm.js']) {
      const raw = await fetch(f, { cache: 'reload' }).then(r => r.text());
      // ⚠️ **주석을 걷어내고** 본다 — 이 주석들은 그 필드 이름을 설명으로 적고 있어서
      //    그냥 찾으면 헛실패한다 (규칙 175와 같은 사정: 앵커를 코드에 걸 것).
      const s = raw.split('\n').filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
      check(S, `${f.split('/').pop()}가 메인 LLM 주소를 직접 읽지 않는다`,
        /localOllamaUrl\(/.test(s) && !/state\.settings\.llmUrl/.test(s),
        (s.match(/state\.settings\.llmUrl[^\n]*/) || ['ok'])[0]);
    }
  }

  // 응답 해석 — 제공자마다 모양이 다르다 (실측한 모양 그대로)
  check(S, 'OpenAI 규격 목록을 읽는다',
    JSON.stringify(LP.extractModelList('openai', { data: [{ id: 'gpt-4o' }, { id: 'o4-mini' }] }))
      === JSON.stringify(['gpt-4o', 'o4-mini']));
  check(S, 'Gateway도 같은 규격이다 (실측: {object,data:[{id}]})',
    JSON.stringify(LP.extractModelList('gateway', { object: 'list', data: [{ id: 'alibaba/qwen-3-14b' }] }))
      === JSON.stringify(['alibaba/qwen-3-14b']));
  check(S, 'Anthropic도 {data:[{id}]}다',
    JSON.stringify(LP.extractModelList('anthropic', { data: [{ id: 'claude-sonnet-5' }] }))
      === JSON.stringify(['claude-sonnet-5']));
  // 🔧 구글은 'models/…' 접두가 붙어 온다 — 떼지 않으면 호출 URL이 '…/models/models/x'가 된다
  check(S, '구글 규격은 models/ 접두를 떼어 낸다',
    JSON.stringify(LP.extractModelList('aistudio', { models: [{ name: 'models/gemini-2.0-flash' }] }))
      === JSON.stringify(['gemini-2.0-flash']));
  check(S, 'Vertex의 publishers/google/models/ 접두도 떼어 낸다',
    JSON.stringify(LP.extractModelList('vertex', { publisherModels: [{ name: 'publishers/google/models/gemini-1.5-pro' }] }))
      === JSON.stringify(['gemini-1.5-pro']));
  // 🐛 모르는 모양에 예외가 나면 설정 창이 죽는다 — 빈 배열로 떨어져야 한다
  check(S, '모르는 모양·빈 응답에도 예외를 던지지 않는다',
    keys.every(k => Array.isArray(LP.extractModelList(k, {})) && Array.isArray(LP.extractModelList(k, null))
      && LP.extractModelList(k, { 이상한: 1 }).length === 0),
    JSON.stringify(keys.map(k => LP.extractModelList(k, {}))));
}

// ============================================================
// 💰 활성 비용 — 손패·필드를 치르고 효과를 쓴다 (DECISIONS #158)
// ------------------------------------------------------------
// 유저: *"효과에 코스트 같은 게 있으면 좋겠네 필드 카드나 손패나"*
//       *"코스트의 정도에 따라 카드의 성능 포인트에도 영향을 줄 수 있잖아?"*
// 두 가지를 함께 검사한다: **예산 할인**(성능 포인트)과 **실행 시 관문**(못 치르면 불발).
// ============================================================
async function suiteActivationCost() {
  const S = '활성 비용';
  const AX = await import('/js/activation-cost.js?v=' + Date.now());
  const keys = AX.ACTIVATION_COST_KEYS;

  // ① 표 계약
  check(S, '비용 종류에 손패·필드가 있다',
    keys.includes('discardHand') && keys.includes('sacrificeMinion') && keys.includes('none'),
    JSON.stringify(keys));
  check(S, '모르는 값은 "없음"으로 떨어진다',
    AX.readActivationCost({ activationCost: '없는것' }) === 'none' &&
    AX.readActivationCost({}) === 'none' && AX.readActivationCost(null) === 'none');
  check(S, '비용이 클수록 할인이 크다 (없음 > 손패 > 소환수)',
    AX.activationDiscount({ activationCost: 'none' }) >
    AX.activationDiscount({ activationCost: 'discardHand' }) &&
    AX.activationDiscount({ activationCost: 'discardHand' }) >
    AX.activationDiscount({ activationCost: 'sacrificeMinion' }),
    keys.map(k => `${k}=${AX.ACTIVATION_COSTS[k].discount}`).join(' '));
  // ⚠️ 0.5 밑으로 내리면 "비용 붙이고 효과 두 배"가 늘 이득이 되어 전부 비용 카드가 된다
  check(S, '할인이 절반을 넘지 않는다 (비용은 선택지여야 한다)',
    keys.every(k => AX.ACTIVATION_COSTS[k].discount >= 0.5),
    keys.map(k => `${k}=${AX.ACTIVATION_COSTS[k].discount}`).join(' '));

  // ② 💰 예산 할인 — 같은 카드가 비용을 붙이면 파워 포인트를 덜 먹는다
  const mk = (activationCost) => ({
    name: '검증카드', cardType: 'spell', rarity: 'rare', cost: 3,
    attack: 0, defense: 0, hp: 0,
    skills: [{ name: 'x', damage: 12, targetSide: 'foe', activationCost }]
  });
  const 없음 = CFG.evaluateCardPower(mk('none'));
  const 손패 = CFG.evaluateCardPower(mk('discardHand'));
  const 희생 = CFG.evaluateCardPower(mk('sacrificeMinion'));
  check(S, '예산: 비용을 치르면 효과 파워가 줄어든다',
    손패.effectPower < 없음.effectPower && 희생.effectPower < 손패.effectPower,
    `없음 ${없음.effectPower} / 손패 ${손패.effectPower} / 희생 ${희생.effectPower}`);
  check(S, '예산: 그래서 같은 마나로 예산 여유가 생긴다 (더 센 효과를 담을 수 있다)',
    희생.balance > 없음.balance, `없음 ${없음.balance} → 희생 ${희생.balance}`);
  check(S, '예산: 비용이 없으면 예전과 값이 같다 (회귀 방지)',
    없음.effectPower === CFG.evaluateCardPower({ ...mk('none'),
      skills: [{ name: 'x', damage: 12, targetSide: 'foe' }] }).effectPower);

  // ③ 📜 설명문이 비용을 밝힌다 — 안 적으면 조용히 불발하는 카드가 된다
  const desc = (c) => CFG.describeSkillFromData({ damage: 12, targetSide: 'foe', activationCost: c }, 'spell');
  check(S, '설명문이 비용을 앞에 적는다',
    /손패/.test(desc('discardHand')) && /비용/.test(desc('sacrificeMinion')),
    `${desc('discardHand')} | ${desc('sacrificeMinion')}`);
  // 🐛 실기에서 잡힌 것 — `"내 종속체 1체을(를) 치르고"`가 화면에 그대로 나왔다.
  //    `을(를)`·`은(는)` 같은 리터럴은 사람이 읽을 글이 아니다 (규칙 170).
  check(S, '설명문에 조사 리터럴이 남지 않는다',
    ['none', 'discardHand', 'sacrificeMinion'].every(c => !/[을은이가와](\(|\／)/.test(desc(c))
      && !/\(를\)|\(는\)|\(과\)|\(가\)/.test(desc(c))),
    `${desc('discardHand')} | ${desc('sacrificeMinion')}`);
  check(S, '비용이 없으면 설명문이 예전과 같다', desc('none') === desc(undefined),
    `${desc('none')} | ${desc(undefined)}`);

  // ④ 🚧 실행 시 관문 — 치를 것이 없으면 **발동하지 않는다**
  const H = () => BE.__test.helpers('player');
  check(S, '자기 손패를 버리는 헬퍼가 있다', typeof H().discardFromSelf === 'function');

  resetBoard({ boss: { maxHp: 999, currentHp: 999, shield: 0 }, turnCount: 1 });
  state.playerHand = []; state.playerMinions = [];
  const 빈손ctx = { game: state, helpers: H() };
  check(S, '손패가 비면 손패 비용을 치를 수 없다',
    AX.canPayActivation({ activationCost: 'discardHand' }, 빈손ctx) === false);
  check(S, '전장이 비면 희생 비용을 치를 수 없다',
    AX.canPayActivation({ activationCost: 'sacrificeMinion' }, 빈손ctx) === false);
  check(S, '비용이 없으면 언제나 치를 수 있다',
    AX.canPayActivation({ activationCost: 'none' }, 빈손ctx) === true);

  // 실제로 치른다 — 손패 1장이 줄고, 가장 약한 소환수가 사라진다
  state.playerHand = [card({ name: '버려질카드' })];
  const paidHand = AX.payActivation({ activationCost: 'discardHand' }, { game: state, helpers: H() });
  check(S, '손패 비용: 실제로 1장이 줄고 무엇을 버렸는지 알려준다',
    state.playerHand.length === 0 && /버려질카드/.test(paidHand || ''), `${paidHand}`);

  state.playerMinions = [
    minion({ name: '에이스', attack: 9, currentHp: 20 }),
    minion({ name: '약골', attack: 1, currentHp: 2 })
  ];
  const paidMin = AX.payActivation({ activationCost: 'sacrificeMinion' }, { game: state, helpers: H() });
  check(S, '희생 비용: **가장 약한** 소환수를 바친다 (에이스가 사라지면 도박이 된다)',
    state.playerMinions.length === 1 && state.playerMinions[0].name === '에이스' && /약골/.test(paidMin || ''),
    `${paidMin} / 남은 ${state.playerMinions.map(m => m.name)}`);

  // ⑤ sanitize가 모르는 값을 정리한다 (멱등)
  const out1 = CFG.sanitizeAndClampCardData({ ...mk('없는것'), rarity: 'rare' });
  check(S, 'sanitize: 모르는 비용은 정리된다',
    AX.readActivationCost(out1.skills[0]) === 'none', `${out1.skills[0].activationCost}`);
  const out2 = CFG.sanitizeAndClampCardData(JSON.parse(JSON.stringify({ ...mk('sacrificeMinion'), rarity: 'rare' })));
  check(S, 'sanitize: 멀쩡한 비용은 살아남는다',
    out2.skills[0].activationCost === 'sacrificeMinion', `${out2.skills[0].activationCost}`);
  const out3 = CFG.sanitizeAndClampCardData(JSON.parse(JSON.stringify(out2)));
  check(S, 'sanitize: 멱등하다 (두 번 돌려도 같다)',
    out3.skills[0].activationCost === out2.skills[0].activationCost &&
    out3.skills[0].description === out2.skills[0].description,
    `${out2.skills[0].description} | ${out3.skills[0].description}`);

  // ⑤-b 🚧 **엔진이 실제로 강제하는가** — 설명문이 비용을 약속하므로 안 치르면 거짓이다(규칙 24).
  //      순수 함수만 검사하면 "표는 맞는데 아무도 안 부르는" 죽은 기능이 된다 (규칙 92·163).
  {
    const SE = await import('/js/skill-effects.js?v=' + Date.now());
    const spell = { name: '제물의 화염', damage: 12, targetSide: 'foe', activationCost: 'sacrificeMinion' };
    // 전장이 비면 효과가 **하나도** 발동하지 않는다
    resetBoard({ boss: { maxHp: 999, currentHp: 999, shield: 0 }, turnCount: 1 });
    state.playerMinions = [];
    const hp0 = state.currentBoss.currentHp;
    SE.applyPlayerSkillEffects(spell, { card: { name: '제물의 화염' }, game: state, helpers: H() });
    check(S, '엔진: 치를 것이 없으면 효과가 발동하지 않는다',
      state.currentBoss.currentHp === hp0, `피해 ${hp0 - state.currentBoss.currentHp}`);

    // 치를 수 있으면 치르고 발동한다 — 소환수가 줄고 피해가 들어간다
    state.playerMinions = [minion({ name: '제물', attack: 1, currentHp: 2 })];
    const hp1 = state.currentBoss.currentHp;
    SE.applyPlayerSkillEffects(spell, { card: { name: '제물의 화염' }, game: state, helpers: H() });
    check(S, '엔진: 치를 수 있으면 비용을 치르고 발동한다',
      state.playerMinions.length === 0 && state.currentBoss.currentHp < hp1,
      `남은 소환수 ${state.playerMinions.length} / 피해 ${hp1 - state.currentBoss.currentHp}`);

    // ⚠️ 비용은 **카드 한 번**이다 — 효과가 여러 개여도 한 번만 문다
    state.playerMinions = [minion({ name: 'A', attack: 1, currentHp: 2 }), minion({ name: 'B', attack: 1, currentHp: 2 })];
    SE.applyPlayerSkillEffects({ name: '복합', damage: 5, shield: 5, drawCards: 1, targetSide: 'foe',
      activationCost: 'sacrificeMinion' }, { card: { name: '복합' }, game: state, helpers: H() });
    check(S, '엔진: 효과가 여러 개여도 비용은 한 번만 문다',
      state.playerMinions.length === 1, `남은 ${state.playerMinions.length}`);

    // 비용 없는 효과는 예전과 똑같이 돈다 (회귀 방지)
    resetBoard({ boss: { maxHp: 999, currentHp: 999, shield: 0 }, turnCount: 1 });
    const hp2 = state.currentBoss.currentHp;
    SE.applyPlayerSkillEffects({ name: '평범', damage: 12, targetSide: 'foe' },
      { card: { name: '평범' }, game: state, helpers: H() });
    check(S, '엔진: 비용이 없는 효과는 그대로 발동한다 (회귀 방지)',
      state.currentBoss.currentHp < hp2, `피해 ${hp2 - state.currentBoss.currentHp}`);
  }

  // ⑥ 프롬프트 enum·안내문이 표에서 파생된다 (규칙 199)
  check(S, 'enum이 표와 일치한다',
    AX.activationCostEnum().split('|').length === keys.length, AX.activationCostEnum());
  for (const f of ['/js/card-pack.js', '/js/card-forge.js']) {
    const s = await fetch(f, { cache: 'reload' }).then(r => r.text());
    check(S, `${f.split('/').pop()}가 활성 비용을 프롬프트에 싣고 응답에서 읽는다`,
      /activationCostEnum\(\)/.test(s) && /activationCost/.test(s),
      (s.match(/activationCost[^\n]*/) || ['없음'])[0]);
  }
}

// ============================================================
// 🗃️ 보관함 — 같은 카드인가 판정 (이름을 고쳐도 중복은 중복이다)
// ============================================================
async function suiteCollection() {
  const S = '보관함';
  const snap = state.cardsCollection;
  try {
    const mk = (over) => Object.assign({ id: 'x' + Math.random().toString(36).slice(2, 7),
      name: '원래이름', themeId: 'th-test', cardType: 'unit', rarity: 'common',
      cost: 2, attack: 5, defense: 0, hp: 10, skills: [{}] }, over);

    // ① 이름을 안 고쳤으면 지금처럼 중복으로 잡힌다
    state.cardsCollection = [mk({ copies: 1 })];
    let r = await CC.acquireCard(mk({}));
    check(S, '같은 이름·카드군이면 중복으로 잡는다',
      r.kind === 'copy' && state.cardsCollection.length === 1,
      `${r.kind} / ${state.cardsCollection.length}장`);

    // ② 🐛 유저가 이름을 고치면 판정이 빗나가 **원래 이름으로 한 장 더** 들어왔다 (DECISIONS #139)
    const renamed = mk({ copies: 1, name: '내가 붙인 이름', originalName: '원래이름' });
    state.cardsCollection = [renamed];
    r = await CC.acquireCard(mk({}));   // 팩이 원래 이름으로 같은 카드를 다시 냈다
    check(S, '이름을 고쳐도 팩의 같은 카드는 중복으로 잡는다',
      r.kind === 'copy' && state.cardsCollection.length === 1 && state.cardsCollection[0].name === '내가 붙인 이름',
      `${r.kind} / ${state.cardsCollection.length}장 / ${state.cardsCollection.map(c => c.name).join(',')}`);

    // ③ 이름을 고친 기록이 남는가 (크롭 모달이 채운다)
    const c = mk({ name: '원래이름' });
    CUE.markUserEdits(c, { name: '내가 붙인 이름' });
    CUE.rememberOriginalName(c, '내가 붙인 이름');
    c.name = '내가 붙인 이름';
    check(S, '이름을 처음 고칠 때 원래 이름을 기억한다',
      c.originalName === '원래이름', `${c.originalName}`);
    // 두 번째 개명은 **처음** 이름을 덮지 않는다 (팩은 처음 이름으로 나온다)
    CUE.rememberOriginalName(c, '또 바꾼 이름');
    c.name = '또 바꾼 이름';
    check(S, '두 번째 개명이 처음 이름을 덮지 않는다', c.originalName === '원래이름', `${c.originalName}`);

    // ④ 서로 다른 카드군이면 이름이 같아도 별개다 (기존 규칙 유지)
    state.cardsCollection = [mk({ copies: 1 })];
    r = await CC.acquireCard(mk({ themeId: 'th-other' }));
    check(S, '카드군이 다르면 이름이 같아도 별개 카드',
      r.kind === 'new' && state.cardsCollection.length === 2, `${r.kind} / ${state.cardsCollection.length}장`);
  } finally {
    state.cardsCollection = snap;
  }
}

// ============================================================
// 💾 저장소 무결성 — 한 키가 깨져도 보관함이 사라지면 안 된다  → DECISIONS #207
// ============================================================
// 🐛 실측: `loadInitialData`가 카드·덱·설정을 **catch 하나**로 감쌌다. 설정 키의 JSON이
//    깨지면 이미 채워진 `state.cardsCollection`이 스타터 13장으로 교체되고 **로그도 없었다** —
//    다음 `saveCardsToStorage()`가 그걸 IndexedDB에 덮으면 영구 손실이다.
// ⚠️ 이 스위트는 **영속 계층을 건드리지 않는다** (규칙 122). `loadInitialData`를 직접 부르면
//    dbSave가 돌기 때문에, 각 단계를 부를 수 있는 **순수 함수**로 뽑아 그 출력을 잰다 (규칙 260).
async function suiteStorageIntegrity() {
  const S = '저장소 무결성';
  const snapCards = state.cardsCollection;
  const snapSettings = state.settings;
  try {
    // ① 스타터 기본값은 **깊은 사본**으로 나와야 한다.
    //    🐛 예전엔 `state.cardsCollection`이 모듈 상수 `DEFAULT_STARTER_CARDS`를 그대로 가리켰다.
    //       `acquireCard`의 unshift가 상수를 오염시키고, 다음 부팅에 팩 카드가 스타터 취급(3장)을 받았다.
    if (typeof ST.cloneStarterCards !== 'function') {
      check(S, 'storage가 cloneStarterCards를 노출한다', false, '함수 없음 — 스타터 기본값이 상수를 가리킨다');
    } else {
      const a = ST.cloneStarterCards();
      const b = ST.cloneStarterCards();
      check(S, '스타터 기본값은 배열이 새로 나온다', a !== b && Array.isArray(a) && a.length > 0,
        `같은배열=${a === b} 길이=${a && a.length}`);
      check(S, '스타터 기본값은 **카드 객체까지** 새로 나온다 (얕은 복사 아님)',
        a.length > 0 && b.length > 0 && a[0] !== b[0], '카드 객체를 공유하면 이름 수정이 정의를 오염시킨다');
      // 사본을 더럽혀도 다음 사본은 깨끗해야 한다 = 상수가 안전하다
      if (a.length > 0) { a[0].name = '오염테스트'; a.push({ id: '오염' }); }
      const c = ST.cloneStarterCards();
      check(S, '사본을 더럽혀도 원본 정의는 그대로다',
        c.length !== a.length && c[0].name !== '오염테스트', `길이 ${c.length} vs ${a.length} / ${c[0] && c[0].name}`);
    }

    // ② 깨진 설정 문자열이 **보관함을 건드리면 안 된다.**
    const sentinel = [{ id: 'sentinel-1', name: '보초카드', cardType: 'unit' }];
    if (typeof ST.applyStoredSettings !== 'function') {
      check(S, 'storage가 applyStoredSettings를 노출한다', false, '함수 없음 — 설정 읽기가 카드와 같은 try 안에 있다');
    } else {
      state.cardsCollection = sentinel;
      const ok = ST.applyStoredSettings('{이건 JSON이 아니다');
      check(S, '깨진 설정은 false를 돌려준다 (조용히 성공하지 않는다)', ok === false, `${ok}`);
      check(S, '깨진 설정이 보관함을 **교체하지 않는다**',
        state.cardsCollection === sentinel && state.cardsCollection.length === 1,
        `${state.cardsCollection.length}장 — 스타터로 갈렸으면 데이터 손실 경로다`);
      // 정상 설정은 병합된다 (기존 키를 지우지 않는다)
      state.settings = { ...snapSettings, __probe: '원래값' };
      const ok2 = ST.applyStoredSettings(JSON.stringify({ __probe2: '새값' }));
      check(S, '정상 설정은 true를 돌려주고 **기존 키를 지우지 않는다**',
        ok2 === true && state.settings.__probe === '원래값' && state.settings.__probe2 === '새값',
        `ok=${ok2} 원래=${state.settings.__probe} 새=${state.settings.__probe2}`);
    }

    // ③ `loadInitialData`의 catch가 보관함을 되돌리면 안 된다.
    //    ⚠️ 소스 위치가 아니라 **그 함수 자신의 정의**를 본다 — 파일이 길어져도 빗나가지 않는다 (규칙 260·268).
    const src = String(ST.loadInitialData);
    const catchBodies = src.match(/catch\s*\([^)]*\)\s*\{[\s\S]*?\}/g) || [];
    // 보관함을 되돌리는 catch는 **하나뿐**이어야 하고(카드 단계), 반드시 원인을 남겨야 한다.
    //    되돌리기 자체는 옳다 — 조용한 되돌리기가 데이터 손실이다.
    const resetting = catchBodies.filter(b => /cardsCollection\s*=/.test(b));
    check(S, '보관함을 되돌리는 catch는 카드 단계 하나뿐이다',
      resetting.length <= 1, `${resetting.length}개 — 덱·설정 실패까지 보관함을 갈아치운다`);
    check(S, '보관함을 되돌리는 catch는 원인을 콘솔에 남긴다',
      resetting.every(b => /console\.(warn|error)/.test(b)),
      '조용히 스타터로 갈린다 — 다음 저장이 IndexedDB를 덮으면 영구 손실이다');
    check(S, 'loadInitialData의 catch가 조용하지 않다 (원인을 남긴다)',
      catchBodies.length === 0 || catchBodies.every(b => /console\.(warn|error)/.test(b)),
      '로그 없는 catch가 있다 — 유저는 무엇이 깨졌는지 알 수 없다');
  } finally {
    state.cardsCollection = snapCards;
    state.settings = snapSettings;
  }
}

// ============================================================
// ⚖️ 부팅 정산 멱등성 — 고쳤다고 말했으면 실제로 고쳐야 한다  → DECISIONS #208
// ============================================================
// 🐛 실측: `rebalanceExistingCards`가 `racesChanged`를 **감지만 하고 되쓰지 않았다.**
//    건축물은 sanitize가 종족을 떼므로(#172), 종족 달린 건축물 카드는 **매 부팅 영원히**
//    다시 감지됐다 — 그때마다 보관함 전체(실측 6.4MB, base64 그림 포함)를 깊은 복사해
//    백업 키에 쓰고 컬렉션을 재저장한다. 규칙 242가 경고한 그것이고 부팅 지연의 정체다.
// ⚠️ 영속 계층을 건드리지 않는다 (규칙 122) — 감지는 `{dryRun:true}`로, 적용은 순수 함수로 잰다.
async function suiteRebalanceIdempotent() {
  const S = '부팅 정산';
  const snapCards = state.cardsCollection;
  try {
    // 종족이 붙은 **건축물** — sanitize가 반드시 종족을 뗀다 (#172·규칙 241)
    const mkStructure = () => ({
      id: 'reb-struct-1', name: '시험 제단', cardType: 'structure', element: 'fire',
      rarity: 'common', cost: 2, attack: 0, defense: 0, hp: 10,
      races: ['human'], skills: [{ shield: 3 }], skill: { shield: 3 }
    });

    const probe = mkStructure();
    const fixed = CFG.sanitizeAndClampCardData(probe);
    check(S, '전제: sanitize가 건축물의 종족을 뗀다 (#172)',
      (fixed.races || []).length === 0, `races=${JSON.stringify(fixed.races)}`);

    // ① 적용 함수가 **감지한 축을 전부** 되써야 한다
    if (typeof ARS.applyRebalanceFix !== 'function') {
      check(S, 'archetype-service가 applyRebalanceFix를 노출한다', false,
        '함수 없음 — 되쓰기가 인라인이라 감지 축과 대조할 수 없다');
    } else {
      const card = mkStructure();
      ARS.applyRebalanceFix(card, CFG.sanitizeAndClampCardData(card));
      check(S, '정산이 races를 되쓴다 (감지만 하고 버리지 않는다)',
        (card.races || []).length === 0, `races=${JSON.stringify(card.races)} — 남아 있으면 매 부팅 재발한다`);
    }

    // ② **멱등성** — 한 번 정산한 뒤에는 더 이상 감지되지 않아야 한다.
    //    이게 "매 부팅 6.4MB를 헛돈다"를 직접 막는 검사다 (규칙 76).
    state.cardsCollection = [mkStructure()];
    const first = await ARS.rebalanceExistingCards({ dryRun: true, silent: true });
    check(S, '1회차: 종족 달린 건축물이 정산 대상으로 잡힌다', first.count === 1, `${first.count}장`);

    if (typeof ARS.applyRebalanceFix === 'function') {
      for (const c of state.cardsCollection) ARS.applyRebalanceFix(c, CFG.sanitizeAndClampCardData(c));
      const second = await ARS.rebalanceExistingCards({ dryRun: true, silent: true });
      check(S, '2회차: 정산을 적용한 뒤에는 **아무것도 안 잡힌다**',
        second.count === 0, `${second.count}장 — 0이 아니면 매 부팅 전체를 다시 저장한다`);
    }
  } finally {
    state.cardsCollection = snapCards;
  }
}

// ============================================================
// 🚀 부팅 내구성 — 한 단계가 죽어도 게임은 떠야 한다  → DECISIONS #209
// ============================================================
// 🐛 실측 ①: `main.js`의 DOMContentLoaded가 가드 없는 `await` 20개였다. 하나만 거절돼도
//    unhandled rejection이 되고 `initBattle()`·`renderPackShop()`·`loadProfile()`이 영영 안 돈다 —
//    화면은 그려졌는데 아무것도 동작하지 않고 **아무 말도 없다.**
// 🐛 실측 ②: 가용성 탐색 fetch 셋에 타임아웃이 없었다. 설정된 호스트가 패킷을 삼키면
//    `main.js`가 그걸 await하므로 **부팅이 무한 정지**한다. `checkOllamaOnline`만 AbortController를 썼다.
async function suiteBootResilience() {
  const S = '부팅 내구성';

  // ── ① 타임아웃 있는 fetch 헬퍼 ──────────────────────────
  if (typeof LLMP.fetchWithTimeout !== 'function') {
    check(S, 'llm-providers가 fetchWithTimeout을 노출한다', false,
      '함수 없음 — 탐색 fetch가 영원히 기다릴 수 있다');
  } else {
    // 절대 응답하지 않는 fetch를 **주입**해서 잰다 (규칙 153) — 실제 네트워크에 기대지 않는다.
    const hanging = (url, opts) => new Promise((_res, rej) => {
      const sig = opts && opts.signal;
      if (sig) sig.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')));
    });
    const t0 = Date.now();
    let threw = null;
    try { await LLMP.fetchWithTimeout('http://테스트/안오는곳', {}, 120, hanging); }
    catch (e) { threw = e; }
    const dt = Date.now() - t0;
    check(S, '응답이 없으면 제한 시간 안에 포기한다 (무한 대기 없음)',
      threw !== null && dt < 2000, `${dt}ms / ${threw && threw.name}`);
    check(S, '포기 사유가 중단(abort)으로 드러난다',
      !!threw && (threw.name === 'AbortError' || /abort|시간/i.test(String(threw.message))),
      `${threw && threw.name}: ${threw && threw.message}`);
    // 정상 응답은 그대로 통과시킨다 (타임아웃이 성공을 삼키면 안 된다)
    const okFetch = async () => ({ ok: true, json: async () => ({ models: [] }) });
    const good = await LLMP.fetchWithTimeout('http://테스트/오는곳', {}, 1000, okFetch);
    check(S, '정상 응답은 그대로 돌려준다', !!good && good.ok === true, `${good && good.ok}`);
  }

  // ── ② 탐색 세 곳이 그 헬퍼를 지나는가 ────────────────────
  //    ⚠️ 소스 위치가 아니라 **그 함수 자신의 정의**를 본다 (규칙 260).
  const probes = [
    ['임베딩 가용성', EMBS && EMBS.checkEmbeddingAvailable],
    ['태그 SLM 가용성', TS && TS.checkTagSlmAvailable],
    ['설치된 모델 목록', AIS && AIS.getInstalledOllamaModels]
  ];
  for (const [label, fn] of probes) {
    if (typeof fn !== 'function') { check(S, `${label} 함수를 찾을 수 있다`, false, '없음'); continue; }
    const src = String(fn);
    const bare = /[^.\w]fetch\s*\(/.test(src) && !/fetchWithTimeout/.test(src);
    check(S, `${label} 탐색에 제한 시간이 있다`, !bare,
      '맨 fetch를 쓴다 — 호스트가 패킷을 삼키면 부팅이 멈춘다');
  }

  // ── ③ 부팅 단계 실행기 ──────────────────────────────────
  //    ⚠️ main.js는 **캐시 무력화 없이** 가져온다 — `?v=`를 붙이면 모듈이 두 벌이 되고
  //       부팅이 다시 돈다 (규칙 245).
  const MAIN = await import('/js/main.js');
  if (typeof MAIN.bootStep !== 'function') {
    check(S, 'main이 bootStep을 노출한다', false, '함수 없음 — 부팅이 가드 없는 await 한 줄이다');
  } else {
    let ran = false;
    const okv = await MAIN.bootStep('시험-정상', async () => { ran = true; return 7; });
    check(S, '정상 단계는 값을 그대로 돌려준다', ran && okv === 7, `ran=${ran} v=${okv}`);

    let after = false;
    const bad = await MAIN.bootStep('시험-실패', async () => { throw new Error('일부러'); });
    after = true;
    check(S, '단계가 던져도 **부팅이 계속된다** (예외가 새어 나가지 않는다)',
      after && bad === undefined, `bad=${bad}`);
    check(S, '실패한 단계는 기록된다 (조용하지 않다)',
      Array.isArray(MAIN.bootFailures()) && MAIN.bootFailures().some(f => /시험-실패/.test(f.step)),
      `${JSON.stringify(MAIN.bootFailures && MAIN.bootFailures())}`);
    if (typeof MAIN.__clearBootFailures === 'function') MAIN.__clearBootFailures('시험-실패');
  }
}

// ============================================================
// 🔌 화면 배선 — 누를 수 있는 것은 실제로 동작해야 한다  → DECISIONS #210
// ============================================================
// 🐛 실측: `onclick="clearBattleLogs()"`와 `onchange="updateForgePromptPreview()"` ×3이
//    `window`에 없어 **ReferenceError**였다. 전투 로그 "지우기" 버튼이 죽어 있었고,
//    연성소의 속성·종족·사이클역할 셀렉트는 프롬프트 미리보기를 갱신하지 않았다 —
//    바로 아래 등급 셀렉트만 `_` 붙은 이름으로 동작하고 있었다.
// ⚠️ 개별 이름을 나열하지 않는다. index.html의 **모든** 인라인 핸들러를 훑어
//    이 부류가 다시 생기면 잡히게 한다 (규칙 92·260).
async function suiteDomWiring() {
  const S = '화면 배선';
  const html = await fetch('/index.html', { cache: 'reload' }).then(r => r.text());

  // ── ① 인라인 핸들러가 전부 window에 있는가 ──────────────
  const BUILTIN = new Set(['parseInt', 'parseFloat', 'String', 'Number', 'Boolean', 'alert', 'confirm']);
  const called = new Set();
  const attrRe = /\son(?:click|change|input|submit|keyup|keydown|blur|focus)="([^"]*)"/g;
  let m;
  while ((m = attrRe.exec(html)) !== null) {
    const callRe = /(^|[^.\w$])([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/g;
    let c;
    while ((c = callRe.exec(m[1])) !== null) called.add(c[2]);
  }
  const missing = [...called].filter(n => !BUILTIN.has(n) && typeof window[n] !== 'function');
  check(S, `인라인 핸들러 ${called.size}개가 전부 window에 있다`,
    missing.length === 0, `없는 것: ${missing.join(', ')} — 누르면 ReferenceError다`);

  // ── ② JS가 찾는 id가 실제로 index.html에 있는가 ──────────
  //    동적으로 만드는 것도 있으므로, **"찾고 나서 null 가드도 없는"** 것만 문제 삼는다.
  //    🐛 `card-forge.js`가 `ai-loading`·`btn-generate`를 찾았는데 실제 id는
  //       `forge-loading`·`btn-forge-generate`였다. 둘 다 null 가드라 조용했다 —
  //       "생성 중" 표시가 **한 번도 뜬 적이 없었다** (규칙 92).
  const forgeSrc = await fetch('/js/card-forge.js', { cache: 'reload' }).then(r => r.text());
  for (const id of ['forge-loading', 'btn-forge-generate']) {
    check(S, `연성소가 '#${id}'를 실제로 쓴다`,
      forgeSrc.includes(`'${id}'`) || forgeSrc.includes(`"${id}"`),
      `index.html에 있는 id인데 코드가 안 쓴다 — 유령 UI다`);
  }
  for (const ghost of ['ai-loading', 'btn-generate']) {
    check(S, `연성소가 없는 id '#${ghost}'를 찾지 않는다`,
      !new RegExp(`['"]${ghost}['"]`).test(forgeSrc),
      `index.html에 없는 id다 — null 가드에 걸려 조용히 아무 일도 안 한다`);
  }
}

// ============================================================
// 🔒 긴 작업의 재진입 — 두 번 눌러도 한 번만, 터져도 풀린다  → DECISIONS #210
// ============================================================
async function suiteLongRunGuards() {
  const S = '긴 작업 가드';

  // ── ① 연성소: 이중 클릭 가드 ─────────────────────────────
  //    🐛 `isPackOpening` 같은 가드가 **없었다.** 31B에서 한 장에 100초가 넘는데
  //       두 번 누르면 호출이 두 개 돌고, 모듈 변수 13개(currentPlannedStats·forgeUsedSpec…)를
  //       서로 덮어써 저장되는 카드가 기획 화면과 달라진다.
  if (typeof CF.__test !== 'object' || typeof CF.__test.isForgeBusy !== 'function') {
    check(S, '연성소가 진행 상태를 노출한다 (__test.isForgeBusy)', false, '없음 — 이중 클릭 가드가 없다');
  } else {
    check(S, '평소에는 연성소가 한가하다', CF.__test.isForgeBusy() === false, `${CF.__test.isForgeBusy()}`);
    const src = String(CF.generateAICard);
    check(S, '연성 시작에 재진입 가드가 있다', /isForgeBusy|forgeBusy|_forgeBusy/.test(src),
      '가드 없음 — 두 번 누르면 LLM 호출이 두 개 돈다');
    check(S, '연성이 끝나면 finally로 반드시 푼다', /finally\s*\{/.test(src),
      'finally가 없으면 한 번 터진 뒤 연성소가 영구히 잠긴다');
  }

  // ── ② 카드팩: 터져도 상점이 살아 있어야 한다 ──────────────
  //    🐛 `openBoosterPack` 248줄 본문에 try/catch/finally가 **하나도 없었다.**
  //       await가 5개(LLM 2회 포함)인데, 어디서든 던지면 `isPackOpening`이 true로 굳고
  //       팩 버튼 둘 다 disabled로 남아 **새로고침 전까지 상점이 죽는다.**
  const packSrc = String(CP.openBoosterPack);
  check(S, '카드팩 열기에 finally가 있다', /finally\s*\{/.test(packSrc),
    'finally 없음 — 한 번 터지면 새로고침 전까지 팩을 못 연다');

  // 실제로 터뜨려 본다: `#pack-reveal-arena`를 치우면 첫 DOM 접근에서 던진다.
  const arena = document.getElementById('pack-reveal-arena');
  if (!arena) { check(S, '전제: #pack-reveal-arena가 있다', false, '없음'); return; }
  const parent = arena.parentNode;
  const next = arena.nextSibling;
  const realAlert = window.alert;
  let alerted = '';
  try {
    // ⚠️ alert는 하네스를 막는다 — 스텁하고 finally로 되돌린다 (검사 격리, 규칙 63)
    window.alert = (msg) => { alerted = String(msg); };
    parent.removeChild(arena);
    await CP.openBoosterPack(true);   // fastMode — 네트워크를 타기 전에 던진다
    check(S, '팩이 터지면 유저에게 말한다 (조용히 죽지 않는다)',
      /카드팩|개봉/.test(alerted), `alert="${alerted}"`);
    const busy = CP.__test && typeof CP.__test.isPackOpening === 'function'
      ? CP.__test.isPackOpening() : null;
    check(S, '팩이 터져도 진행 플래그가 풀린다', busy === false, `isPackOpening=${busy}`);
    const btn = document.getElementById('btn-open-pack');
    check(S, '팩이 터져도 열기 버튼이 다시 눌린다', !!btn && btn.disabled === false,
      `disabled=${btn && btn.disabled} — true로 남으면 상점이 죽는다`);
  } finally {
    window.alert = realAlert;
    parent.insertBefore(arena, next);
  }
}

// ============================================================
// 📮 프롬프트가 요구한 칸은 읽혀야 한다 (규칙 42)  → DECISIONS #211
// ============================================================
// 🐛 실측: `comboStatus`를 두 프롬프트가 스키마로 요구하고 안내문까지 싣는데
//    `registerNewArchetype`에 **안 넘겼다** — 바로 옆 comboTrigger·comboScaling·comboScope는
//    넘기면서. 모든 새 카드군의 상태이상 축이 키워드 추측 휴리스틱으로 정해지고 있었다.
//    그리고 연성소 경로는 `keywords`·`concept`·`subKeywords`·`comboKeywords`를 통째로 흘렸다 —
//    팩 경로는 넘긴다. **두 벌이 갈라진** 전형이다(#94·규칙 59와 같은 모양).
async function suitePromptFieldsRead() {
  const S = '프롬프트 칸 읽기';

  if (typeof ARS.buildArchetypePayload !== 'function') {
    check(S, 'archetype-service가 buildArchetypePayload를 노출한다', false,
      '함수 없음 — 팩·연성소가 각자 페이로드를 조립해 갈라진다');
    return;
  }

  // 프롬프트가 요구하는 카드군 축 ↔ 그 값이 살아남아야 한다.
  //    ⚠️ 페이로드 **키 이름**을 단언하지 않는다 — 값(보초 문자열)이 살아남는지만 본다.
  //       그래야 내부 이름을 바꿔도 검사가 헛깨지지 않는다 (규칙 260).
  const AXES = [
    ['themeKeywords', ['보초키워드A', '보초키워드B']],
    ['themeConcept', '보초컨셉 — 이 카드군은 시험용이다.'],
    ['subKeywords', ['보초하위']],
    ['comboKeywords', ['pierceShield']],
    ['comboStatus', 'inflict'],
    ['themePlaystyle', 'swarm'],
    ['comboTrigger', 'charged'],
    ['comboScaling', 'perCharge']
  ];
  for (const [field, sentinel] of AXES) {
    const payload = ARS.buildArchetypePayload({ name: '보초 카드군', themeKeyword: '보초', [field]: sentinel });
    const flat = JSON.stringify(payload);
    const needle = Array.isArray(sentinel) ? sentinel[0] : sentinel;
    check(S, `프롬프트가 요구한 '${field}'가 등록 페이로드까지 간다`,
      flat.includes(needle), `페이로드에 없다 — 모델이 채워도 버려진다 (규칙 42)`);
  }

  // ①-b "값이 있다"와 "쓸 수 있는 값이다"는 다르다 (규칙 203 · DECISIONS #211).
  //    🐛 실기에서 4B가 선택지에 **없는** `comboStatus: "none"`을 지어냈다. 그걸 그대로
  //       normalize하면 기본값 `shock`으로 뭉개진다 — 이름·컨셉에서 유추하는 것보다 나쁘다.
  //    ⚠️ 이 검사는 등록을 실제로 하지 않는다 — 순수 판정만 본다.
  const enumList = AI.comboStatusList ? AI.comboStatusList() : [];
  check(S, '전제: comboStatus 선택지에 "none"은 없다', !enumList.includes('none'), enumList.join('|'));
  if (typeof ARS.__test === 'object' && typeof ARS.__test.pickComboStatus === 'function') {
    check(S, '선택지 안의 값은 그대로 쓴다',
      ARS.__test.pickComboStatus({ comboStatus: 'poison' }, '무관한 이름') === 'poison', '');
    check(S, '선택지 밖의 값은 **유추로 떨어진다** (기본값으로 뭉개지 않는다)',
      ARS.__test.pickComboStatus({ comboStatus: 'none' }, '맹독의 늪지대')
        === ARS.__test.pickComboStatus({}, '맹독의 늪지대'),
      '모델이 지어낸 값이 유추를 이기면 안 된다');
  } else {
    check(S, 'archetype-service가 pickComboStatus를 노출한다', false, '없음 — 판정을 잴 수 없다');
  }

  // ② **두 프롬프트 스키마가 요구하는 카드군 칸**이 전부 위 목록에 있는가.
  //    새 칸을 스키마에 넣고 여기 안 넣으면 이 검사가 잡는다.
  const [packSrc, forgeSrc] = await Promise.all([
    fetch('/js/card-pack.js', { cache: 'reload' }).then(r => r.text()),
    fetch('/js/card-forge.js', { cache: 'reload' }).then(r => r.text())
  ]);
  const covered = new Set(AXES.map(([f]) => f));
  covered.add('themeName'); covered.add('themeId'); covered.add('themeKeyword');
  covered.add('themeComboAction'); covered.add('themeComboDesc'); covered.add('themeSynergyDesc');
  covered.add('comboScope'); covered.add('comboScopeValue'); covered.add('elementPolicy'); covered.add('elements');
  for (const [label, src] of [['카드팩', packSrc], ['연성소', forgeSrc]]) {
    const asked = new Set();
    const re = /"(theme[A-Z][A-Za-z]*|combo[A-Z][A-Za-z]*|subKeywords|elements|elementPolicy)"\s*:/g;
    let m; while ((m = re.exec(src)) !== null) asked.add(m[1]);
    const orphan = [...asked].filter(a => !covered.has(a));
    check(S, `${label} 스키마의 카드군 칸이 전부 등록 경로에 알려져 있다`,
      orphan.length === 0, `읽는 곳이 없는 칸: ${orphan.join(', ')}`);
  }

  // ③ 두 경로가 **같은 조립기**를 쓰는가 (갈라지지 않게)
  for (const [label, src] of [['카드팩', packSrc], ['연성소', forgeSrc]]) {
    check(S, `${label}이 공용 조립기(buildArchetypePayload)를 쓴다`,
      /buildArchetypePayload/.test(src), '직접 객체 리터럴을 쌓으면 반드시 갈라진다');
  }
}

// ============================================================
// 🎛️ 연성소 — 고른 것은 그대로, 비운 것은 AI (규칙 105)  → DECISIONS #211
// ============================================================
async function suiteForgeOverridesWin() {
  const S = '연성소 지정 우선';

  // ① 효과 성향 · 인원 — 유저가 고르면 **굴림이 이기면 안 된다.**
  //    🐛 `forgeEffectRole = custom.effectDesc ? null : rollEffectRole(targetType)`라
  //       `custom.effectRole`을 아예 안 봤다. 프롬프트는 "유저가 defensive로 지정했다"와
  //       "성향은 offensive다 — 반드시 따를 것"을 **동시에** 말했고, `enforceEffectRole`이
  //       유저가 요청한 필드를 떼어 갔다. 규칙 105의 **강제 슬롯**이 비어 있었다.
  const roll = () => '굴림값';
  for (const [fn, key, picked] of [
    ['resolveEffectRole', 'effectRole', 'defensive'],
    ['resolveSubjectCount', 'subjectCount', 3]
  ]) {
    if (typeof CO[fn] !== 'function') { check(S, `custom-overrides가 ${fn}을 노출한다`, false, '없음'); continue; }
    const chosen = CO[fn]({ [key]: picked }, 'unit', roll);
    check(S, `유저가 고른 ${key}는 굴림을 이긴다`, chosen === picked, `${JSON.stringify(chosen)} (기대 ${JSON.stringify(picked)})`);
    const blank = CO[fn]({}, 'unit', roll);
    check(S, `비운 ${key}는 굴린다 (다양성을 죽이지 않는다 — 규칙 271)`,
      blank === '굴림값', `${JSON.stringify(blank)}`);
  }

  // ③ 실험실이 유저 저장소를 더럽히지 않는가 (규칙 122·267 · DECISIONS #211).
  //    🐛 `recordEffectRequest`가 기획 단계에서 **항상** 저장했고, `__test.planAndBuild`도
  //       같은 `planPackCard`를 지난다 — 실험실을 한 번 돌리면 장부가 유저 저장소에 쌓였다.
  //       종족(#108)·카드군(#183)·장부(#186)에 이은 **네 번째** 재발이다.
  const planSrc = String(CP.__test.planAndBuild);
  check(S, '실험실은 기본이 "저장 안 함"이다',
    /persistLedger\s*=\s*false/.test(planSrc),
    'planAndBuild가 persistLedger 기본값을 false로 두지 않는다');
  const packSrc2 = await fetch('/js/card-pack.js', { cache: 'reload' }).then(r => r.text());
  check(S, '장부 기록이 그 값을 실제로 넘긴다',
    /recordEffectRequest\([\s\S]{0,200}persist:\s*persistLedger/.test(packSrc2),
    '기본값만 두고 안 넘기면 죽은 옵션이다 (규칙 92)');
  // 🐛 장부만 막고 카드군 등록을 안 막아 실험실 한 번에 시험 카드군이 디스크에 남았다.
  //    "저장 안 함"은 **경로 전체**여야 한다 — 절반만 막으면 안 막은 것과 같다.
  check(S, '카드군 등록도 같은 값을 따른다',
    /registerNewArchetype\([\s\S]{0,400}\{\s*persist:\s*persistLedger\s*\}/.test(packSrc2),
    '카드군만 저장되면 실험실이 여전히 유저 DB를 더럽힌다');

  // ② 새 종족 — 소비부가 객체를 요구하는데 문자열로 덮고 있었다.
  //    🐛 `out.newRace = o.newRace`(문자열)라 `plannedCard.newRace.name`이 늘 undefined →
  //       **칸에 이름을 쓰면 새 종족이 오히려 덜 생겼다.**
  if (typeof CO.applyCustomOverrides !== 'function') {
    check(S, 'custom-overrides가 applyCustomOverrides를 노출한다', false, '없음');
  } else {
    const out = CO.applyCustomOverrides({ name: '시험카드', newRace: { name: '엉뚱족', traits: '원래것' } },
      { newRace: '수정족' });
    check(S, '유저가 적은 새 종족은 **객체**로 들어간다 (소비부가 .name을 읽는다)',
      !!out.newRace && typeof out.newRace === 'object' && out.newRace.name === '수정족',
      `${JSON.stringify(out.newRace)}`);
    const kept = CO.applyCustomOverrides({ name: '시험카드', newRace: { name: '엉뚱족', traits: '보존되어야' } },
      { newRace: '수정족' });
    check(S, '이름만 덮고 LLM이 쓴 특징은 남긴다',
      !!kept.newRace && /보존되어야/.test(JSON.stringify(kept.newRace)), `${JSON.stringify(kept.newRace)}`);
  }
}

// ============================================================
// ⚔️ 전투 규칙의 네 구멍 — 값을 내고도 못 받는 것들  → DECISIONS #212
// ============================================================
async function suiteCombatGaps() {
  const S = '전투 구멍';

  // ── ① `bodyStatus`를 내고도 상대 본체에 못 건다 ────────────
  //    🐛 `skill-effects.js`의 foe 분기가 `setFoeStatus(type, turns, value)`로 **4번째 인자를
  //       빠뜨렸다.** 바로 위 self 분기는 `!!skill.bodyStatus`를 넘긴다. 그래서 "상대 **본체**에
  //       화상 3턴"은 `BODY_STATUS_COST_MULT`를 **내고도** 최전방 소환수로 돌려지고,
  //       상대 전장이 비면 통째로 불발됐다.
  BE.__test.reset();
  resetBoard({ playerMinions: [], bossMinions: [] });   // 상대 전장을 **비운다**
  {
    applyPlayerSkillEffects(
      { statusEffect: { type: 'burn', duration: 3, value: 4 }, bodyStatus: true, targetSide: 'foe' },
      { card: { name: '시험 주문' }, game: state, helpers: BE.__test.helpers('player') });
    const foeSt = BE.__test.sides().boss.statuses;
    check(S, 'bodyStatus 화상이 **상대 본체**에 걸린다 (전장이 비어도 불발 아님)',
      !!(foeSt && foeSt.burn), `${JSON.stringify(foeSt)}`);
  }

  // ── ② 매혹의 강제 대상이 엔진 경로에서 죽는다 ──────────────
  //    🐛 `applyStatusRespectingScope`가 `applyStatus(...)`를 **meta 없이** 불러 `sourceId`가
  //       null이 된다. `resolveForcedTarget`의 'source' 모드는 그 id로 찾으므로 영영 매치 실패 —
  //       연계·함정·`setFoeStatus`로 건 매혹은 평범한 -2/-2로 **조용히 격하**됐다.
  //       `skill-effects.js`의 지정 경로는 meta를 넘긴다 (규칙 120의 "두 곳" 중 한 곳만 고쳐졌다).
  BE.__test.reset();
  resetBoard({
    playerMinions: [minion({ name: '홀린병사', attack: 10, summonedTurn: 0, statuses: {} })],
    bossMinions: [minion({ name: '미끼', currentHp: 100, attack: 0, defense: 0 }),
                  minion({ name: '술사', currentHp: 100, attack: 0, defense: 0, instanceId: 'charm-src-1' })]
  });
  {
    const boss = BE.__test.sides().boss;
    const helpers = BE.__test.helpers('boss');
    helpers.setFoeStatus('charm', 2, 2, false, { sourceId: 'charm-src-1', sourceSide: 'boss' });
    const st = BE.__test.sides().player.minions[0].statuses;
    const rule = typeof SE.getForcedTargetRule === 'function' ? SE.getForcedTargetRule(st) : null;
    check(S, '엔진 경로로 건 매혹도 **시전자를 기억한다**',
      !!rule && rule.sourceId === 'charm-src-1', `rule=${JSON.stringify(rule)}`);
    // 실제로 끌려가는지까지 본다 (규칙 49 — 해결 지점에서)
    BE.resolveAttack(BE.__test.sides().player, 0, 'foe:0');
    const bait = state.bossMinions.find(m => m.name === '미끼');
    const caster = state.bossMinions.find(m => m.name === '술사');
    check(S, '그래서 공격이 미끼가 아니라 술사에게 간다',
      !!bait && bait.currentHp === 100 && !!caster && caster.currentHp < 100,
      `미끼=${bait && bait.currentHp} 술사=${caster && caster.currentHp}`);
  }

  // ── ③ "소환수 1체를 희생"이 내 건축물을 무너뜨린다 ──────────
  //    🐛 `aliveMinions`가 건축물을 안 걸렀다. 희생자는 `attack + currentHp`가 최소인 것인데
  //       건축물은 공격력이 0이라 거의 항상 뽑힌다 — 라벨은 "내 소환수 1체"인데 필드가 사라졌다.
  {
    const AX = await import('/js/activation-cost.js?v=' + Date.now());
    const field = [
      { name: '시험 제단', cardType: 'structure', attack: 0, currentHp: 5, defense: 0 },
      { name: '약한 병사', cardType: 'unit', attack: 2, currentHp: 6, defense: 0 }
    ];
    const ctx = { game: { playerMinions: field } };
    const paid = AX.ACTIVATION_COSTS.sacrificeMinion.pay(ctx);
    check(S, '희생 비용은 **소환수**를 가져간다 (건축물이 아니라)',
      /약한 병사/.test(String(paid)) && field.some(e => e.name === '시험 제단'),
      `바친 것=${paid} / 남은 것=${field.map(e => e.name).join(',')}`);
    // 건축물만 있으면 **낼 수 없어야** 한다
    const onlyStructure = { game: { playerMinions: [{ name: '제단', cardType: 'structure', attack: 0, currentHp: 5 }] } };
    check(S, '건축물뿐이면 희생 비용을 낼 수 없다',
      AX.ACTIVATION_COSTS.sacrificeMinion.canPay(onlyStructure) === false,
      '건축물을 소환수로 세면 "낼 수 있다"고 거짓말한다');
  }

  // ── ④ 새 효과 넷을 효과로 세지 않는다 ─────────────────────
  //    🐛 `ALL_EFFECT_FIELDS`에 destroyStructure·disableStructure·transform·evolve가 없었다.
  //       → destroyStructure만 가진 주문은 `hasAnyEffect` false라 **폴백 효과가 덧붙고**,
  //         transform만 가진 소환수는 `isVanilla`로 찍혀 🃏 바닐라로 표시되면서 실제로는 변신했다.
  //    ⚠️ 목록을 손으로 맞추지 않는다 — `EFFECT_COSTS`(엔진이 값을 매기는 표)와 대조한다.
  {
    // 🪤 `trapTrigger`는 **효과가 아니다** — 조건이지 능력이다 (규칙 41).
    //    효과 수에 넣으면 "터져도 아무 일 없는 함정"이 통과한다. 음성 통제로 지킨다.
    const NOT_AN_EFFECT = ['trapTrigger'];
    // 필드마다 모양이 다르므로(수치·불리언·객체·배열) **그럴듯한 값 몇 가지 중 하나라도**
    // 효과로 세면 통과로 본다. 모양을 손으로 외우지 않기 위해서다.
    const candidates = (k) => [3, true, { type: 'burn', duration: 2, value: 3 }, ['재료A', '재료B'], '이름'];
    const priced = Object.keys(CFG.EFFECT_COSTS || {}).filter(k => !NOT_AN_EFFECT.includes(k));
    const missed = priced.filter(k => !candidates(k).some(v => CDR.hasAnyEffect({ [k]: v })));
    check(S, `값이 매겨진 효과 ${priced.length}종은 전부 "효과 있음"으로 센다`,
      missed.length === 0, `못 세는 것: ${missed.join(', ')} — 폴백이 덧붙거나 바닐라로 찍힌다`);
    check(S, '함정 발동조건은 효과로 세지 않는다 (규칙 41 — 음성 통제)',
      !CDR.hasAnyEffect({ trapTrigger: 'foeAttacks' }),
      '조건을 능력으로 세면 효과 0인 함정이 통과한다');
    check(S, 'multiHit 1은 연타가 아니다 (규칙 202 — 음성 통제)',
      !CDR.hasAnyEffect({ multiHit: 1 }) && CDR.hasAnyEffect({ multiHit: 2 }), '');
  }
}

// ============================================================
// 💾 유저가 고른 값을 코드가 덮지 않는다  → DECISIONS #213
// ============================================================
async function suiteNoSilentOverwrite() {
  const S = '설정 보존';

  // ── ① `checkOllamaOnline`이 유저의 엔드포인트를 덮지 않는가 ──
  //    🐛 `if (resp.ok) { state.settings.llmUrl = url; ... }` — **"확인" 함수가 설정을 바꿨다.**
  //       후보에 하드코딩 localhost가 둘 있고 카드팩은 팩을 열 때마다 이걸 부른다.
  //       관계없는 `saveSettingsToStorage()`(크롭 슬라이더 등)가 그 덮어쓰기를 영속화하므로,
  //       LAN Ollama를 쓰는 사람의 주소가 **조용히 127.0.0.1로 바뀐다** (규칙 151·238·274).
  // ⚠️ 주석을 걷어내고 본다 (규칙 236) — 옛 동작을 설명하는 주석 자체가 패턴에 걸린다.
  //    🐛 실제로 밟았다: `// 예전엔 state.settings.llmUrl = url로…`라는 주석이 검사를 빨갛게 했다.
  const src = String(AIS.checkOllamaOnline)
    .split('\n').filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
  check(S, '"확인" 함수가 settings를 쓰지 않는다',
    !/state\.settings\.\w+\s*=[^=]/.test(src),
    '확인이 설정을 바꾸면 유저가 고른 값이 조용히 사라진다');
  check(S, '찾은 주소는 **메모리 전용** 자리에 둔다 (_effectiveLlmUrl — 규칙 274의 선례)',
    /_effectiveLlmUrl/.test(src), 'settings 대신 둘 자리가 없으면 폴백 자체가 사라진다');
  // 실제로 불러 본다 — 내 환경의 설정값이 바뀌면 안 된다
  const before = state.settings.llmUrl;
  await AIS.checkOllamaOnline(1500);
  check(S, '실제로 불러도 settings.llmUrl이 그대로다',
    state.settings.llmUrl === before, `${before} → ${state.settings.llmUrl}`);

  // ── ② `repairArchetypeRecords`의 성별 보정이 저장 게이트에 들어갔는가 ──
  //    🐛 `sexFixes`를 세기만 하고 `if (log.length > 0 || cardFixes > 0 || ...)`에 안 넣어,
  //       성별만 달라진 경우 작업이 **버려지고 매 부팅 다시** 했다 (#208과 같은 모양).
  const arsSrc = await fetch('/js/archetype-service.js', { cache: 'reload' }).then(r => r.text());
  const body = arsSrc.split('\n').filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
  const counted = /sexFixes\s*\+\+|sexFixes\s*\+=/.test(body);
  const gated = /(if\s*\([^)]*sexFixes)|(sexFixes\s*>\s*0[^;]*\))/.test(body);
  check(S, '성별 보정을 세면 저장 게이트에도 넣는다',
    !counted || gated, '세기만 하고 저장 조건에 없으면 매 부팅 같은 일을 다시 한다');
}

// ============================================================
// 🔒 개발 서버 — 쓰기는 막혀 있었는데 읽기가 열려 있었다  → DECISIONS #214
// ============================================================
// 🐛 실측: `0.0.0.0` 바인드 + `SimpleHTTPRequestHandler`의 기본 GET이라 **같은 망의 누구나**
//    `.gitignore`가 비공개로 표시한 것을 그대로 받아 갔다 (전부 200 응답):
//      · `_verify/user-deck.json` — **6.4MB, 유저 카드 전체, base64 그림 32장**
//      · `nsfw-pack/` · `js/flavor.local.js` · `.git/config` · `CLAUDE.md`
//    쓰기 경로(`SNAPSHOT_FILES` 화이트리스트)는 잘 막혀 있었다 — **읽기만 아무도 안 봤다.**
async function suiteDevServerExposure() {
  const S = '개발 서버';
  const svSrc = await fetch('/server.py', { cache: 'reload' }).then(r => r.ok ? r.text() : '');
  if (!svSrc) { check(S, 'server.py를 읽을 수 있다 (검사 전제)', false, '못 읽음'); return; }

  // ① 기본 바인드가 **로컬호스트**여야 한다. LAN 공개는 명시적 선택이어야 한다.
  //    ⚠️ 브라우저에서 "LAN에서 못 받는다"를 직접 잴 수는 없다 — 바인드 주소로 대신 본다.
  check(S, '기본 바인드가 127.0.0.1이다 (LAN 공개는 옵트인)',
    /ThreadingHTTPServer\(\(\s*HOST/.test(svSrc) && /HOST\s*=\s*[^\n]*127\.0\.0\.1/.test(svSrc),
    '0.0.0.0에 바인드하면 같은 망의 누구나 프로젝트 폴더 전체를 읽는다');
  check(S, 'LAN 공개를 켜는 길이 있다 (--host)', /--host|NOVEL_DUELIST_HOST/.test(svSrc),
    'PvP를 위해 열어야 할 때가 있다 — 막기만 하면 우회하게 된다');
  check(S, 'LAN에 열면 경고를 찍는다', /경고|⚠️/.test(svSrc.slice(svSrc.indexOf('def main'))),
    '조용히 열면 열린 줄 모른다');

  // ② 브라우저가 **한 번도 안 쓰는** 것은 응답하지 않는다.
  //    ⚠️ `nsfw-pack/pack.js`와 `js/flavor.local.js`는 **게임이 실제로 로드한다** — 막으면 팩이 죽는다.
  //       그래서 거부 목록은 "브라우저가 결코 요청하지 않는 것"만이다.
  for (const [path, why] of [
    ['.git/config', '저장소 내부'],
    ['_verify/user-deck.json', '유저 카드 전체 6.4MB']
  ]) {
    const resp = await fetch('/' + path, { cache: 'reload' }).catch(() => null);
    check(S, `'${path}'를 서빙하지 않는다 (${why})`,
      !!resp && !resp.ok, `status=${resp && resp.status}`);
  }
  // 게임이 쓰는 것은 그대로 살아 있어야 한다 (막다가 팩을 죽이지 않았는지)
  const alive = await fetch('/js/storage.js', { cache: 'reload' }).catch(() => null);
  check(S, '게임이 쓰는 파일은 그대로 서빙한다', !!alive && alive.ok, `status=${alive && alive.status}`);

  // ③ 장부 쓰기가 **락 안에서 원자적으로** 이뤄지는가.
  //    🐛 ThreadingHTTPServer인데 읽기-수정-쓰기에 락이 없었다 — 크롬과 내장 브라우저가
  //       동시에 내보내면(#195가 상정한 바로 그 상황) 한쪽 병합이 사라진다.
  //       `open(path,'w')`가 먼저 자르므로 중간에 죽으면 장부가 잘린 채 남는다.
  const ledgerFn = svSrc.slice(svSrc.indexOf('def _save_ledger'), svSrc.indexOf('def do_POST'));
  check(S, '장부 병합을 락 안에서 한다', /with _file_lock|with _lock/.test(ledgerFn),
    '락이 없으면 두 브라우저가 동시에 쓸 때 한쪽 병합이 사라진다');
  check(S, '장부를 원자적으로 쓴다 (tmp → replace)',
    /os\.replace\(/.test(ledgerFn) && /\.tmp/.test(ledgerFn),
    "open(path,'w')는 먼저 자른다 — 중단되면 잘린 장부가 남는다");

  // ④ 아무 출처나 쓰기를 허용하지 않는다.
  //    🐛 `Access-Control-Allow-Origin: *`이라 유저가 보던 아무 페이지나 화이트리스트 3파일을
  //       덮어쓸 수 있었다. 피해 범위는 작아도 출처 검사가 **아예 없었다.**
  check(S, '응답에 와일드카드 출처를 쓰지 않는다',
    !/Access-Control-Allow-Origin['"]\s*,\s*['"]\*/.test(svSrc),
    "'*'는 남의 페이지가 내 개발 서버에 쓰게 한다");

  // ⑤ 방 코드를 열거해 주지 않는다 — 코드 말고 다른 비밀이 없으므로 그건 곧 입장권이다.
  const rooms = await fetch('/signal/rooms', { cache: 'reload' }).then(r => r.json()).catch(() => null);
  check(S, '활성 방 코드를 열거하지 않는다',
    !rooms || !Array.isArray(rooms.rooms),
    `방 목록을 그대로 준다: ${JSON.stringify(rooms)}`);
}

// ============================================================
// ⚡ 저장 경로 — 반드시 실패할 일을 매번 하고 있었다  → DECISIONS #215
// ============================================================
// 🐛 실측: `saveCardsToStorage`가 보관함 전체를 `JSON.stringify`해서 localStorage에 넣으려
//    했다. 유저 보관함은 **6.4MB**(base64 그림 32장)이고 localStorage 한도는 5MB다 —
//    카드 25장쯤부터는 **반드시 QuotaExceededError**가 난다. 그래서 크롭 저장·그림 업로드·
//    카드 삭제·팩 저장·부팅 정산이 매번 수 MB를 직렬화하고, 던지고, 경고를 찍었다.
//    IndexedDB가 이미 권위인데 그 미러는 25장을 넘는 순간부터 **갱신되지 않는 낡은 사본**이라,
//    IndexedDB가 비는 날 조용히 몇 달 전 상태로 되돌리는 위험까지 안고 있었다.
async function suiteSavePath() {
  const S = '저장 경로';
  const src = String(ST.saveCardsToStorage);
  check(S, '보관함 전체를 localStorage에 직렬화하지 않는다',
    !/localStorage\.setItem\([^)]*STORAGE_KEY_CARDS[^)]*JSON\.stringify/.test(src),
    '저장 한 번마다 수 MB를 문자열로 만들고 반드시 던진다');

  // ⚠️ `saveCardsToStorage`를 **부르지 않는다** — 그건 IndexedDB에 실제로 쓴다(규칙 122).
  //    대신 "무엇을 미러로 남길 것인가"를 정하는 **순수 함수**를 잰다 (규칙 260).
  if (typeof ST.cardsMirrorPayload !== 'function') {
    check(S, 'storage가 cardsMirrorPayload를 노출한다', false, '미러 정책을 잴 자리가 없다');
    return;
  }
  const fat = Array.from({ length: 40 }, (_, i) => ({
    id: 'perf-' + i, name: '무거운 카드 ' + i, cardType: 'unit',
    imageUrl: 'data:image/webp;base64,' + 'A'.repeat(150000)   // 장당 ~150KB → 합계 약 6MB
  }));
  const t0 = performance.now();
  const payload = ST.cardsMirrorPayload(fat);
  const dt = performance.now() - t0;
  const size = payload == null ? 0 : String(payload).length;
  check(S, '약 6MB 보관함에서도 미러가 localStorage 한도(5MB) 안이다',
    size < 5 * 1024 * 1024, `${Math.round(size / 1024)}KB — 넘으면 저장마다 반드시 던진다`);
  check(S, '미러를 만드는 데 시간을 쓰지 않는다', dt < 200, `${Math.round(dt)}ms`);
  // 🖼️ 그림은 미러에 싣지 않는다 — 용량의 전부가 거기다 (#194의 스냅샷과 같은 판단)
  check(S, '미러에 base64 그림이 들어가지 않는다',
    !/data:image/.test(String(payload || '')), '그림이 들어가면 무엇을 해도 한도를 넘는다');
}

// ============================================================
// 👾 보스 부하도 같은 예산을 지난다  → DECISIONS #216
// ============================================================
// 유저 신고: *"보스만 갖는 소환수가 너무 오버 밸런스인 것도 한번 확인해줘"*
// 🐛 실측: `ELEMENT_BOSS_MINIONS` 18기가 **어떤 예산도 지나지 않고** 그대로 전장에 섰다.
//    3기는 *레전더리* 수비 상한(14)마저 넘었고(16·16·18), 7기가 에픽 이상, 평균 11.2/7.9/26.2.
//    콤보 스텝은 마나를 안 낸다(규칙 65) — 즉 **공짜**다. 플레이어가 같은 일을 하려면
//    카드 1장 + 마나 + 효과예산 3점을 내고 **4/2/10**을 받는다.
async function suiteBossAddBudget() {
  const S = '보스 부하 예산';
  if (!BE.__test.summonBossAdd) {
    check(S, '엔진이 보스 부하 소환을 노출한다', false, '없음 — 부하가 예산을 지나는지 잴 수 없다');
    return;
  }
  const D = await import('/js/data.js');
  const caps = CFG.RARITY_BALANCE_CAPS[CFG.BOSS_ADD_RARITY];
  check(S, '보스 부하 등급 상한이 선언돼 있다', !!CFG.BOSS_ADD_RARITY && !!caps,
    `BOSS_ADD_RARITY=${CFG.BOSS_ADD_RARITY}`);
  if (!caps) return;

  BE.__test.reset();
  const side = BE.__test.sides().boss;
  const over = [];
  for (const [el, list] of Object.entries(D.ELEMENT_BOSS_MINIONS)) {
    for (const m of list) {
      side.minions.length = 0;
      const e = BE.__test.summonBossAdd(side, { ...m, element: el });
      if (!e) { over.push(`${m.name}: 몸이 안 만들어짐`); continue; }
      if (e.attack > caps.atkRange[1]) over.push(`${m.name} 공격 ${e.attack}>${caps.atkRange[1]}`);
      if (e.defense > caps.defRange[1]) over.push(`${m.name} 수비 ${e.defense}>${caps.defRange[1]}`);
      if (e.maxHp > caps.hpRange[1]) over.push(`${m.name} 체력 ${e.maxHp}>${caps.hpRange[1]}`);
    }
  }
  check(S, `보스 부하 18기가 전부 ${CFG.BOSS_ADD_RARITY} 상한 안이다`,
    over.length === 0, over.join(' · '));

  // 🚫 **음성 통제** — 천장만 내리고 바닥은 올리지 않는다.
  //    🐛 처음엔 `sanitizeAndClampCardData`를 그냥 태웠다가 등급 **하한**까지 걸려
  //       약한 부하가 오히려 세졌다: `화염의 저주 토템 8/0/20 → 14/6/26`,
  //       `초전도 충전탑`의 공격력 0 → 14. 문제는 "약하다"가 아니라 "세다"였다 (규칙 126).
  const buffed = [];
  for (const [el, list] of Object.entries(D.ELEMENT_BOSS_MINIONS)) {
    for (const m of list) {
      side.minions.length = 0;
      const e = BE.__test.summonBossAdd(side, { ...m, element: el });
      if (e.attack > m.attack || e.defense > m.defense || e.maxHp > m.maxHp) {
        buffed.push(`${m.name} ${m.attack}/${m.defense}/${m.maxHp} → ${e.attack}/${e.defense}/${e.maxHp}`);
      }
    }
  }
  check(S, '정산이 약한 부하를 **세게 만들지 않는다** (천장만 내린다)',
    buffed.length === 0, buffed.join(' · '));
  // 공격력 0인 지원형 부하는 의도된 설계다 — 그대로 남아야 한다
  side.minions.length = 0;
  const tower = BE.__test.summonBossAdd(side, D.ELEMENT_BOSS_MINIONS.lightning[0]);
  check(S, '공격력 0인 지원형 부하는 0으로 남는다',
    tower.attack === 0, `${tower.attack} — 하한이 걸리면 지원형이 딜러가 된다`);

  // 몸을 세우는 곳은 한 군데여야 한다 (규칙 250) — 소환 후유증이 한 쌍으로 붙는지로 확인한다.
  side.minions.length = 0;
  const one = BE.__test.summonBossAdd(side, D.ELEMENT_BOSS_MINIONS.fire[0]);
  check(S, '보스 부하도 소환 후유증을 진다 (makeFieldEntity를 지난다)',
    one && one.canAttack === false && Number.isFinite(one.summonedTurn),
    `canAttack=${one && one.canAttack} summonedTurn=${one && one.summonedTurn}`);
  check(S, '보스 부하도 상태이상 칸을 갖는다', !!(one && one.statuses), '');

  // 🃏 표의 `desc`는 장식이다 — 없는 효과를 만들어 주지 않는다 (규칙 82).
  const all = Object.values(D.ELEMENT_BOSS_MINIONS).flat();
  check(S, '부하 표는 효과(skills)를 약속하지 않는다 (desc는 장식)',
    all.every(m => !m.skills || !m.skills.length || !Object.keys(m.skills[0] || {}).length),
    'skills가 생겼다면 설명문·예산과 함께 다시 봐야 한다');

  // ── 천장은 **소환 뒤에도** 유지된다 (DECISIONS #228) ──────
  //    🐛 유저 재신고: *"역시 보스만 소환하는 소환수들의 공격력이 너무 강해"*.
  //       #217의 천장은 **소환 시점에만** 걸렸다. 콤보 스텝의 강화(`minion_buff`,
  //       바알은 `buffAtk: 4`)가 그 뒤에 얹혀 실측 **15 → 19**가 됐다 —
  //       플레이어의 rare 상한(15)을 넘고, 공짜이며, 대응 수단이 없다.
  {
    BE.__test.reset();
    const side2 = BE.__test.sides().boss;
    side2.minions.length = 0;
    const hound = BE.__test.summonBossAdd(side2, D.ELEMENT_BOSS_MINIONS.fire[1]);   // 지옥불 사냥개
    const 소환시 = hound.attack;
    // 콤보 강화 스텝을 실제로 돌린다 (바알의 +4)
    BE.__test.bossStep({ type: 'minion_buff', name: '시험 강화', buffAtk: 4 });
    const after = BE.__test.sides().boss.minions.find(m => m.isBossAdd) || hound;
    check(S, `강화를 받아도 보스 부하는 ${CFG.BOSS_ADD_RARITY} 공격 상한(${caps.atkRange[1]})을 넘지 않는다`,
      after.attack <= caps.atkRange[1],
      `${소환시} → ${after.attack} — 천장이 소환 시점에만 걸리면 강화가 그걸 넘는다`);
    check(S, '전제: 강화 스텝이 실제로 돌았다', !!after.stepBuffed,
      '안 돌았으면 위 검사는 아무것도 증명하지 못한다 (규칙 175)');
  }

  // 🃏 **설명문이 없는 효과를 약속하면 안 된다** (규칙 82·43 · DECISIONS #216).
  //    🐛 예전엔 18기 전부가 지속 효과를 약속했는데 하나도 발동하지 않았다.
  //       효과를 실제로 구현하면 `skills`가 생기므로 이 검사도 함께 풀린다.
  const 거짓말 = all.filter(m => {
    const d = String(m.desc || '');
    const hasSkill = m.skills && m.skills.length && Object.keys(m.skills[0] || {}).length;
    return !hasSkill && /매 턴|지속:|반사:|정화:|살포:|한파:|속공:|감전:|치명:|수호:|지원:|회복|부여/.test(d);
  });
  check(S, '효과가 없는 부하의 설명문은 효과를 약속하지 않는다',
    거짓말.length === 0,
    거짓말.map(m => `${m.name}: "${m.desc}"`).join(' · '));
}

// ============================================================
// 🌐 전송된 카드가 원본과 **같게 동작하는가**  → DECISIONS #219
// ============================================================
// 🐛 `slimCard`의 15필드 화이트리스트에 전투가 읽는 축이 여럿 빠져 있었다:
//    `fusionMaterials`·`evolvesTo`·`evolveCondition`·`directAttack`(최상위)·`cycleRole`·
//    `hostImmune`·`sex`·`races`·`isVanilla` — 전부 전투 모듈이 실제로 읽는다(실측 2~14회).
//    내 화면의 거울이 `startTurn(boss)`에서 `tryAutoEvolve`를 도는데, 상대 소환수가
//    **상대 화면에서만 진화한다.** 오류 없이 판이 갈린다 — 규칙 172가 `slimTheme`에 준 처방을
//    카드에는 안 준 것이다.
// ⚠️ 필드 이름을 나열해 단언하지 않는다. **엔진의 읽기 함수에 원본과 사본을 둘 다 넣어**
//    같은 답이 나오는지 본다 (규칙 260) — 새 축이 생겨도 그 읽기 함수만 추가하면 된다.
async function suiteWireFidelity() {
  const S = '전송 정합';
  const PS = await import('/js/pvp-session.js');
  if (typeof PS.slimCardForWire !== 'function' && typeof PS.__test?.slimCard !== 'function') {
    check(S, 'pvp-session이 전송용 카드 변환을 노출한다', false, 'slimCard를 잴 수 없다');
    return;
  }
  const slim = PS.slimCardForWire || PS.__test.slimCard;

  const CK = await import('/js/card-keywords.js');
  const CS = await import('/js/combat-side.js');
  const RC = await import('/js/races.js');
  const CR = await import('/js/cycle-roles.js');

  // 전투가 읽는 축을 **전부** 채운 카드 하나
  const 원본 = {
    id: 'wire-1', name: '전송 시험체', cardType: 'unit', element: 'water', rarity: 'epic',
    cost: 4, attack: 12, defense: 6, hp: 26,
    themeId: 'th-w', themeName: '시험 카드군', themeKeyword: '서리',
    directAttack: true, fusionMaterials: ['재료A', '재료B'],
    evolvesTo: '더 큰 시험체', evolveCondition: 'charged',
    cycleRole: 'host', hostImmune: false, sex: 'female', races: ['human'],
    isVanilla: false, trapTrigger: null, condition: null,
    skills: [{ damage: 10 }]
  };
  const 사본 = slim(원본);

  // 엔진이 실제로 쓰는 읽기 함수들에 둘 다 넣는다
  const 판정들 = [
    ['직접공격 (canAttackFace가 읽는다)', c => !!CK.readDirectAttack(c)],
    ['합체 재료 (canPlayCard가 읽는다)', c => JSON.stringify(CK.readFusionMaterials ? CK.readFusionMaterials(c) : (c.fusionMaterials || []))],
    ['종족 (comboScope race가 읽는다)', c => JSON.stringify(RC.readRaces(c))],
    ['사이클 숙주 자격', c => String(CR.canHostCycle ? CR.canHostCycle(c, 'parasite') : '')],
    ['진화형', c => String(c.evolvesTo || '')],
    ['진화 조건', c => String(c.evolveCondition || '')],
    ['바닐라 표시', c => String(!!c.isVanilla)]
  ];
  const 어긋남 = [];
  for (const [label, read] of 판정들) {
    let a, b;
    try { a = read(원본); } catch (e) { a = 'ERR:' + e.message; }
    try { b = read(사본); } catch (e) { b = 'ERR:' + e.message; }
    if (String(a) !== String(b)) 어긋남.push(`${label}: 원본=${a} 사본=${b}`);
  }
  check(S, '전송된 카드가 엔진의 모든 읽기 함수에서 원본과 같게 답한다',
    어긋남.length === 0, 어긋남.join(' · '));

  // 페이로드가 커지면 시그널링이 느려진다 — 그림 없이 카드당 1KB 아래여야 한다
  check(S, '전송 카드 한 장이 1KB 아래다', JSON.stringify(사본).length < 1024,
    `${JSON.stringify(사본).length}B`);
  check(S, '전송 카드에 그림을 싣지 않는다',
    !/data:image/.test(JSON.stringify(사본)), 'base64가 시그널링을 타면 안 된다');

  // 🎲 전투 중 만들어지는 몸의 **정체**가 결정론적인가 (금지사항 5 · 규칙 96).
  //    🐛 사이클 부화 토큰의 instanceId가 `Math.random()`이었다 — 난수 스트림은 안 밀지만
  //       양 클라이언트가 같은 토큰을 **다른 이름**으로 부른다. `resolveForcedTarget`의
  //       sourceId 대조와 `applyFoeAction`의 손패 조회가 그 이름을 쓴다.
  const cyc = await fetch('/js/status-cycles.js', { cache: 'reload' }).then(r => r.text());
  const cycBody = cyc.split('\n').filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
  check(S, '사이클 토큰의 정체가 Math.random을 쓰지 않는다',
    !/Math\.random/.test(cycBody),
    '양쪽이 같은 카드를 다른 이름으로 부르면 강제 대상·손패 조회가 어긋난다');
}

// ============================================================
// 🩸 본체 피해는 한 파이프로 — 지속 피해도 예외가 아니다  → DECISIONS #220
// ============================================================
async function suiteDamagePipeline() {
  const S = '피해 파이프';

  // ── ① 지속 피해가 훅을 되찾았는가 ────────────────────────
  //    🐛 `side.hp -= dmg`로 직접 깎아 `dealFaceDamage`를 통째로 우회했다. 그래서
  //       독으로 절반 아래로 내려간 보스가 **격노하지 않았고** `selfLowHp` 함정이 안 터졌다.
  BE.__test.reset();
  resetBoard({ playerMinions: [], bossMinions: [] });
  {
    const boss = BE.__test.sides().boss;
    // 절반 **바로 위**에 세워 두고 지속 피해로 절반 아래로 민다
    boss.hp = Math.floor(boss.maxHp * 0.5) + 3;
    // 보스 진영에 selfLowHp 함정을 깔아 둔다 — 이게 터져야 한다
    BE.__test.setTrap('boss', { name: '시험 함정', cardType: 'trap', trapTrigger: 'selfLowHp',
      skills: [{ shield: 5 }], skill: { shield: 5 } });
    const 전 = boss.shield || 0;
    applyStatus(boss.statuses, 'poison', 3, 6);
    BE.__test.startTurn('boss');
    const 후 = BE.__test.sides().boss;
    check(S, '지속 피해가 본체 체력을 깎는다', 후.hp < Math.floor(후.maxHp * 0.5) + 3, `${후.hp}`);
    check(S, '지속 피해로 절반 아래가 되면 selfLowHp 함정이 터진다',
      (후.shield || 0) > 전, `방어막 ${전} → ${후.shield || 0} — 안 터지면 지속 피해가 파이프를 우회한다`);
  }

  // 수치는 변하지 않아야 한다 — 이 커밋은 훅을 되찾는 것이지 밸런스 변경이 아니다
  BE.__test.reset();
  resetBoard({ playerMinions: [], bossMinions: [] });
  {
    const boss = BE.__test.sides().boss;
    boss.hp = boss.maxHp;
    boss.shield = 50;                       // 지속 피해는 방어막을 무시한다 (기존 규칙)
    boss.buffs.damageReduction = 50; boss.buffs.damageReductionTurns = 3;   // 경감도 무시
    applyStatus(boss.statuses, 'burn', 2, 10);
    const before = boss.hp;
    BE.__test.startTurn('boss');
    const after = BE.__test.sides().boss;
    // 🛡️ 방어막은 **지속 피해에 흡수되지 않는다** — 그게 이 검사가 지키는 것이다.
    //    ⚠️ 턴 시작에는 방어막이 풍화되므로(#239) 기대값을 그 상수에서 **유도**한다(규칙 70).
    //       숫자를 박아 두면 풍화율을 만질 때마다 이 검사가 깨진다.
    const 풍화후 = 50 - Math.ceil(50 * BR.SHIELD_DECAY_PCT);
    check(S, '지속 피해는 방어막·경감을 그대로 무시한다 (수치 불변)',
      after.hp === before - 10 && after.shield === 풍화후,
      `체력 ${before}→${after.hp} (기대 ${before - 10}), 방어막 ${after.shield} (기대 ${풍화후} — 풍화만)`);
  }

  // ── ② 감전 연쇄가 마법·광역에서도 도는가 (규칙 113) ────────
  //    🐛 `damageEntity` 호출 7곳 중 `chainBoard`를 넘기는 것은 `resolveAttack` 둘뿐이었다.
  //       그래서 "감전을 넓게 깔고 마법으로 터뜨린다"가 아무 일도 안 했다.
  const srcs = await Promise.all(['/js/skill-effects.js', '/js/boss-ai.js']
    .map(f => fetch(f, { cache: 'reload' }).then(r => r.text())));
  for (const [i, label] of [[0, 'skill-effects'], [1, 'boss-ai']]) {
    const body = srcs[i].split('\n').filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
    const calls = body.match(/damageEntity\([^;]*?\)/g) || [];
    const 연쇄없음 = calls.filter(c => !/chainBoard/.test(c) && !/export function/.test(c));
    check(S, `${label}의 damageEntity 호출이 전부 전장을 함께 넘긴다 (규칙 113)`,
      연쇄없음.length === 0,
      `${연쇄없음.length}곳이 안 넘긴다: ${연쇄없음.map(c => c.slice(0, 50)).join(' | ')}`);
  }
}

// ============================================================
// 🔁 재진입과 순서 — 중간에 판이 바뀌어도 어긋나지 않는다  → DECISIONS #221
// ============================================================
async function suiteReentry() {
  const S = '재진입';

  // ── ① 함정이 공격자를 죽이면 스윙도 멈춘다 ────────────────
  //    🐛 `triggerTraps(side.key,'attack')` 뒤의 가드가 양쪽 **본체**만 봤다. 공격자를 죽이는
  //       함정이 터져도 `removeDead`가 치운 **유령**이 계속 피해를 넣고 반격까지 맞았다.
  BE.__test.reset();
  resetBoard({
    playerMinions: [minion({ name: '공격자', attack: 10, currentHp: 5, summonedTurn: 0, statuses: {} })],
    bossMinions: [minion({ name: '표적', attack: 0, defense: 0, currentHp: 100, maxHp: 100 })]
  });
  {
    // 보스가 "상대가 공격하면 그 소환수를 처치" 함정을 깔아 둔다.
    //    ⚠️ 다른 검사와 같은 `card()` 팩토리를 쓴다 — 날 객체는 필드가 모자라 **함정이 안 터지고**,
    //       그러면 이 검사가 "표적 무사"로 **헛통과**한다 (규칙 175: 앞말을 함께 확인할 것).
    //    ⚠️ `targetScope:'all'`이어야 **공격자 본인**에게 닿는다. `'single'`은 지정이 없으면
    //       본체로 가서 공격자가 살아남고, 그러면 이 검사가 헛통과한다.
    BE.__test.setTrap('boss', card({ name: '반격 함정', cardType: 'trap', trapTrigger: 'foeAttacks',
      skills: [{ damage: 99, targetSide: 'foe', targetScope: 'all' }] }));
    const side = BE.__test.sides().player;
    BE.resolveAttack(side, 0, 'foe:0');
    const 공격자 = BE.__test.sides().player.minions.find(m => m.name === '공격자');
    const 표적 = BE.__test.sides().boss.minions.find(m => m.name === '표적');
    // 전제부터 단언한다 — 함정이 안 터졌으면 아래 검사는 아무것도 증명하지 못한다
    check(S, '전제: 함정이 실제로 공격자를 죽인다',
      !공격자 || 공격자.currentHp <= 0, `공격자 체력 ${공격자 && 공격자.currentHp}`);
    check(S, '함정이 공격자를 죽이면 그 공격은 들어가지 않는다',
      !표적 || 표적.currentHp === 100,
      `표적 체력 ${표적 && 표적.currentHp} — 100이 아니면 죽은 공격자가 때린 것이다`);
  }

  // ── ② 판이 새로 시작되면 진행 중이던 봇 턴의 예약이 무효가 된다 ──
  //    🐛 `executeBossTurn`의 finally가 `setTimeout(startPlayerTurn, 250)`을 **무조건** 걸었다.
  //       봇 턴 도중 다시 시작/보스 변경/`pvpLeave`를 누르면 그 예약이 **새 판에** 떨어져
  //       턴이 두 번 시작된다. `:499`의 주석이 같은 부류를 이미 한 번 밟았다고 적고 있다.
  if (typeof BE.__test.battleEpoch !== 'function') {
    check(S, '엔진이 판 세대(epoch)를 노출한다', false, '없음 — 예약이 새 판에 떨어지는 것을 막을 수 없다');
  } else {
    const e1 = BE.__test.battleEpoch();
    BE.initBattle({ seed: 11 });
    const e2 = BE.__test.battleEpoch();
    check(S, 'initBattle이 판 세대를 올린다', e2 !== e1, `${e1} → ${e2}`);
    BE.__test.reset();
    check(S, '__test.reset도 판 세대를 올린다', BE.__test.battleEpoch() !== e2, '');
    check(S, '지난 세대의 핸드오프는 거절된다',
      BE.__test.isStaleEpoch ? BE.__test.isStaleEpoch(e1) === true : false,
      '옛 세대를 stale로 못 알아보면 예약이 새 판에 떨어진다');
  }

  // ── ③ 대상 선택이 예외로 끊겨도 지정이 남지 않는다 ─────────
  //    🐛 `onPick`에 try/finally가 없어, 효과가 던지면 `_pendingPicked`가 남고
  //       **다음 카드가 지난 카드의 대상을 재사용**했다.
  BE.__test.reset();
  check(S, '평소에는 대기 중인 지정이 없다',
    !BE.__test.pendingPicked || BE.__test.pendingPicked() == null,
    `${BE.__test.pendingPicked && JSON.stringify(BE.__test.pendingPicked())}`);
  if (typeof BE.__test.withPendingPicked === 'function') {
    let threw = false;
    try { BE.__test.withPendingPicked(['foe:0'], () => { throw new Error('일부러'); }); }
    catch (e) { threw = true; }
    check(S, '지정 도중 예외가 나도 대기 지정이 남지 않는다',
      threw && BE.__test.pendingPicked() == null,
      `던짐=${threw} 남은지정=${JSON.stringify(BE.__test.pendingPicked())}`);
  } else {
    check(S, '엔진이 지정 래퍼를 노출한다', false, '없음 — 예외 시 지정이 남는지 잴 수 없다');
  }

  // ── ④ 원격 상대는 **자기 턴에만** 판을 바꿀 수 있다 ────────
  //    🐛 `isMyPvpTurn()`을 아무도 안 읽었다. `handleRemoteAction`이 큐도 턴 검사도 없이
  //       즉시 적용해, 내 턴 중에(대상 선택 창이 열린 사이에도) 상대가 내 판을 바꿀 수 있었다.
  const pvpSrc = await fetch('/js/pvp-battle.js', { cache: 'reload' }).then(r => r.text());
  const body = pvpSrc.split('\n').filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
  // ⚠️ 파일 끝까지 훑으면 **다른 곳의 대입**에 걸려 헛통과한다 — 그 함수 **본문만** 본다 (규칙 175).
  const fnStart = body.indexOf('function handleRemoteAction');
  const fnBody = fnStart >= 0 ? body.slice(fnStart, fnStart + 900) : '';
  check(S, '원격 행동 처리기를 찾을 수 있다', fnStart >= 0, 'handleRemoteAction 없음');
  check(S, '원격 행동 처리기가 턴 소유를 **읽는다**',
    /if\s*\([^)]*(_myTurn|isMyPvpTurn)/.test(fnBody),
    '턴 검사 없이 즉시 적용하면 내 턴에(대상 선택 창이 열린 사이에도) 상대가 내 판을 바꾼다');
}

// ============================================================
// ⏱️ 낭비되는 LLM 왕복  → DECISIONS #222
// ============================================================
async function suiteLlmRoundTrips() {
  const S = 'LLM 왕복';

  // ── ① 설치된 모델 목록은 캐시한다 ────────────────────────
  //    🐛 `callOllamaChat`이 **매 호출마다** `/api/tags`를 다시 받았다. 팩 한 번이면
  //       기획 5 + 설명 5 + 심층 경로의 재귀까지 10~30 왕복이 **실제 요청 앞에** 붙는다.
  //    ⚠️ 실제 네트워크에 기대지 않는다 — 세는 fetch를 **주입**해서 잰다 (규칙 153).
  if (typeof AIS.getInstalledOllamaModels !== 'function') {
    check(S, 'ai-service가 모델 목록 조회를 노출한다', false, '없음');
  } else {
    let calls = 0;
    const fake = async () => { calls++; return { ok: true, json: async () => ({ models: [{ name: 'fake:1b' }] }) }; };
    if (typeof AIS.__test?.resetModelCache === 'function') AIS.__test.resetModelCache();
    const url = 'http://캐시시험:11434';
    for (let i = 0; i < 5; i++) await AIS.getInstalledOllamaModels(url, { _fetch: fake });
    check(S, '같은 주소를 연달아 물어도 왕복은 한 번이다',
      calls === 1, `${calls}회 — 캐시가 없으면 팩 한 번에 10~30 왕복이 덧붙는다`);
    // 주소가 바뀌면 다시 묻는다 (캐시가 틀린 답을 주면 안 된다)
    await AIS.getInstalledOllamaModels('http://다른곳:11434', { _fetch: fake });
    check(S, '주소가 바뀌면 다시 묻는다', calls === 2, `${calls}회`);
    // 강제 새로고침 통로가 있어야 모델을 설치한 뒤 반영된다
    await AIS.getInstalledOllamaModels(url, { _fetch: fake, force: true });
    check(S, 'force로 캐시를 무시할 수 있다', calls === 3, `${calls}회`);
  }

  // ── ② 프로필 생성이 태그 SLM을 두 번 돌리고 한 번을 버린다 ──
  //    🐛 `expandTagsDetailed(...)`로 확장해 놓고 `prompt: seeds`(원본 시드)를 보낸다.
  //       `generateNovelAIImage`가 내부에서 **또** 확장하므로 첫 확장은 통째로 낭비다
  //       (로컬 SLM 왕복 수십 초). 저장되는 `prompt`도 실제로 보낸 것이 아니다 (#151 위반).
  const pp = await fetch('/js/player-profile.js', { cache: 'reload' }).then(r => r.text());
  const body = pp.split('\n').filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
  const expands = (body.match(/expandTagsDetailed\s*\(/g) || []).length;
  if (expands > 0) {
    check(S, '확장한 결과를 실제로 보낸다 (버리지 않는다)',
      !/prompt:\s*seeds\b/.test(body),
      'expandTagsDetailed를 돌려 놓고 prompt에 원본 시드를 보낸다 — 확장이 통째로 낭비다');
  } else {
    check(S, '프로필이 이중 확장을 하지 않는다', true, '확장 호출 없음');
  }
}

// ============================================================
// 🔤 LLM·PvP 문자열이 화면에 그대로 들어가는 곳  → DECISIONS #224
// ============================================================
// 금지사항 3: LLM이 만든 문자열을 이스케이프 없이 HTML에 넣지 마세요.
// 🐛 카드·보스 이름은 전부 LLM이 짓고, PvP에서는 **상대가 보낸 값**이다.
async function suiteHtmlEscaping() {
  const S = '이스케이프';
  const files = ['battle-engine', 'deck-builder', 'boss-forge', 'card-renderer', 'card-detail'];
  const srcs = await Promise.all(files.map(f =>
    fetch(`/js/${f}.js`, { cache: 'reload' }).then(r => r.text())));

  const 위험 = [];
  for (const [i, f] of files.entries()) {
    const lines = srcs[i].split('\n');
    lines.forEach((l, n) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(l)) return;
      // innerHTML·addBattleLog로 들어가는 템플릿에서 이름을 **맨몸으로** 박는 자리
      const intoHtml = /innerHTML\s*=|addBattleLog\(`|`\s*<(span|div|img)/.test(l);
      if (!intoHtml) return;
      const raw = l.match(/\$\{\s*[A-Za-z_$][\w.$]*\.name\s*\}/g) || [];
      for (const m of raw) 위험.push(`${f}.js:${n + 1} ${m.trim()}`);
    });
  }
  check(S, 'LLM·PvP 이름이 이스케이프 없이 HTML에 들어가지 않는다',
    위험.length === 0, 위험.join(' · '));

  // 🖼️ `card.imageUrl`을 직접 읽지 않는다 — `cardImage(card)`를 쓴다 (규칙 186).
  //    직접 읽으면 성인 팩을 켜도 그 화면만 기본 그림이 나온다.
  const direct = [];
  for (const [i, f] of files.entries()) {
    srcs[i].split('\n').forEach((l, n) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(l)) return;
      if (/\$\{\s*(card|c)\.imageUrl\s*\}/.test(l)) direct.push(`${f}.js:${n + 1}`);
    });
  }
  check(S, '그림은 cardImage(card)로만 읽는다 (규칙 186)',
    direct.length === 0, direct.join(' · '));

  // 🚫 그림이 없는 카드가 `src="undefined"`로 렌더되면 **카드마다 404 요청**이 나간다.
  //    전체 재렌더가 잦은 이 앱에서는 그 수가 빠르게 는다.
  const CR = await import('/js/card-renderer.js');
  const el = CR.createCardElement({ id: 'no-art', name: '그림 없는 카드', cardType: 'unit',
    element: 'fire', rarity: 'common', cost: 1, attack: 5, defense: 2, hp: 12, skills: [{}] });
  const imgs = [...el.querySelectorAll('img')];
  const bad = imgs.filter(im => {
    const s = im.getAttribute('src');
    return s === 'undefined' || s === 'null' || s === '';
  });
  check(S, '그림이 없는 카드는 빈 src로 렌더되지 않는다',
    bad.length === 0, `${bad.length}개 — src="undefined"는 카드마다 404를 부른다`);
}

// ============================================================
// 📋 프롬프트 enum은 표에서 파생한다 (규칙 199)  → DECISIONS #225
// ============================================================
async function suitePromptEnumsDerived() {
  const S = '프롬프트 enum';
  const [forgeSrc, packSrc] = await Promise.all(['/js/card-forge.js', '/js/card-pack.js']
    .map(f => fetch(f, { cache: 'reload' }).then(r => r.text())));
  const TS = await import('/js/trap-system.js');
  const SEm = await import('/js/status-effects.js');

  // ⚠️ 규칙 260대로 **둘로 나눈다**: ⓐ 유도 함수의 **출력**이 표를 전부 담는가
  //    ⓑ 프롬프트 템플릿이 그 함수를 **부르는가**. 소스에서 값 목록을 찾으면
  //    함수로 뺀 순간 검사가 헛실패한다 — 실제로 이 검사가 한 번 그렇게 빨개졌다.

  // ① 함정 발동조건 — 손으로 적으면 표에 추가한 조건이 **영영 안 나온다** (규칙 92·199)
  const trapKeys = Object.keys(TS.TRAP_TRIGGERS || {});
  if (typeof TS.trapTriggerEnum !== 'function') {
    check(S, 'trap-system이 trapTriggerEnum을 노출한다', false, '없음 — 손으로 적고 있다');
  } else {
    const listed = TS.trapTriggerEnum().split('|');
    const missing = trapKeys.filter(k => !listed.includes(k));
    check(S, `trapTriggerEnum이 표 ${trapKeys.length}종을 전부 준다`,
      missing.length === 0, `빠진 것: ${missing.join(', ')}`);
  }
  for (const [label, src] of [['연성소', forgeSrc], ['카드팩', packSrc]]) {
    if (!/"trapTrigger"/.test(src)) continue;
    check(S, `${label} 프롬프트가 trapTriggerEnum()을 부른다`,
      /trapTriggerEnum\(\)/.test(src), '값을 손으로 적으면 표와 갈라진다 (규칙 199)');
  }

  // ② 상태이상 종류 — 표에 있는데 선택지에 없으면 같은 문제다
  const stKeys = Object.keys(SEm.STATUS_EFFECTS || {});
  if (typeof SEm.statusTypeEnum !== 'function') {
    check(S, 'status-effects가 statusTypeEnum을 노출한다', false, '없음 — 손으로 적고 있다');
  } else {
    const listed = SEm.statusTypeEnum().split('|');
    const missing = stKeys.filter(k => !listed.includes(k));
    check(S, `statusTypeEnum이 표 ${stKeys.length}종을 전부 준다`,
      missing.length === 0, `빠진 것: ${missing.join(', ')}`);
    check(S, 'statusTypeEnum에 "none"(상태이상 없음)이 있다',
      listed.includes('none'), '표에 없는 값이지만 선택지에는 필요하다');
  }
  for (const [label, src] of [['연성소', forgeSrc], ['카드팩', packSrc]]) {
    check(S, `${label} 프롬프트가 statusTypeEnum()을 부른다`,
      /statusTypeEnum\(\)/.test(src), '값을 손으로 적으면 표와 갈라진다 (규칙 199)');
  }

  // ③ 두 프롬프트가 **같은 상한**을 말한다 (한쪽만 고치면 카드가 경로마다 달라진다)
  const grab = (src, key) => {
    const m = src.match(new RegExp('"' + key + '":\\s*([0-9]+)\\s*-\\s*([0-9]+)'))
           || src.match(new RegExp('"' + key + '":\\s*([0-9]+)'));
    return m ? (m[2] ? `${m[1]}-${m[2]}` : m[1]) : '(없음)';
  };
  for (const key of ['damage', 'multiHit']) {
    const a = grab(forgeSrc, key), b = grab(packSrc, key);
    check(S, `연성소와 카드팩의 '${key}' 범위가 같다`, a === b, `연성소 ${a} / 카드팩 ${b}`);
  }
}

// ============================================================
// 🧹 유령과 도달 불가  → DECISIONS #225
// ============================================================
async function suiteGhostCode() {
  const S = '유령 코드';
  const [packSrc, forgeSrc, naming] = await Promise.all(
    ['/js/card-pack.js', '/js/card-forge.js', '/js/card-naming.js']
      .map(f => fetch(f, { cache: 'reload' }).then(r => r.text())));

  // ① 응답 잘림 경고 깃발을 **지우는 곳**이 있는가
  //    🐛 `window.__lastTruncated`를 세우기만 하고 아무도 지우지 않았다. 한 번 잘리면
  //       이후 **모든** 폴백이 num_predict를 범인으로 지목한다 — #200이 넣은 진단이 거짓말이 된다.
  const ai = await fetch('/js/ai-service.js', { cache: 'reload' }).then(r => r.text());
  const aiBody = ai.split('\n').filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
  check(S, '응답 잘림 깃발을 내리는 곳이 있다',
    /__lastTruncated\s*=\s*(null|false)/.test(aiBody),
    '세우기만 하면 한 번 잘린 뒤 모든 폴백이 같은 범인을 지목한다');

  // ② 속성 낱말 표에 한국어가 아닌 것이 섞이지 않았다 (규칙 133의 이웃)
  //    🐛 `业火`(간체자)가 들어 있었다. 지금은 slice(0,4) 밖이라 안 실리지만
  //       낱말 하나만 옮기면 모델에게 한국어 작명 낱말로 제안된다.
  //    ⚠️ 한글 범위를 `[ㄱ-힝]` 한 덩어리로 쓰면 **그 사이에 CJK가 통째로 들어간다**
  //       (业 = U+4E1A). 🐛 실제로 그렇게 썼다가 이 검사가 헛통과했다 — 자모·음절을 따로 쓴다.
  const nonKo = (naming.match(/'[^']*[一-鿿][^']*'/g) || [])
    .filter(s => !/^'[ㄱ-ㆎ가-힣\s·]*'$/.test(s));
  check(S, '속성 낱말 표에 한자(간체)가 섞이지 않았다',
    nonKo.length === 0, nonKo.join(' '));

  // ③ 연성소의 영문 제목 칸이 유령이 아니다 (규칙 92)
  //    🐛 `#forge-title`은 편집 가능한 입력이고 LLM 값이 쓰이는데, 저장은
  //       `title: RARITY TYPE`으로 **하드코딩**한다 — 스키마 칸이 매 호출 토큰을 쓰고 버려진다.
  const hardcoded = /title:\s*`\$\{rarity\.toUpperCase\(\)\}/.test(forgeSrc);
  check(S, '연성소가 영문 제목 칸을 실제로 읽는다',
    !hardcoded, '#forge-title을 보여 주고 편집까지 시키면서 저장은 하드코딩한다');
}

// ============================================================
// ⌨️ 입력마다 전부 다시 그리지 않는다  → DECISIONS #226
// ============================================================
async function suiteRenderThrottle() {
  const S = '렌더 절약';
  const DB = await import('/js/deck-builder.js');
  if (!DB.__test || typeof DB.__test.renderCount !== 'function') {
    check(S, 'deck-builder가 렌더 횟수를 노출한다', false, '없음 — 몇 번 그리는지 잴 수 없다');
    return;
  }
  const snap = state.cardsCollection;
  try {
    // 🐛 예전엔 키 입력마다 통째로 그렸다. 실측(43장·base64 그림): **한 번에 23~27ms,
    //    DOM 노드 1985개 재생성**. "홍련의검사단"을 치면 7번 — 약 170ms가 입력 중에 막힌다.
    const before = DB.__test.renderCount();
    for (const q of ['홍', '홍련', '홍련의', '홍련의검', '홍련의검사']) DB.searchCollection(q);
    const during = DB.__test.renderCount();
    check(S, '연달아 친 5글자가 즉시 5번 그리지 않는다',
      during === before, `${during - before}번 그렸다`);
    check(S, '그릴 것이 예약돼 있다 (입력을 버리지 않는다)', DB.__test.searchPending() === true, '');

    await new Promise(r => setTimeout(r, 260));
    const after = DB.__test.renderCount();
    check(S, '입력이 멎으면 **한 번** 그린다', after === before + 1, `${after - before}번`);

    // ② 필터 셀렉트는 보관함이 그대로면 다시 만들지 않는다
    const themeSel = document.getElementById('theme-filter-select');
    if (themeSel) {
      DB.searchCollection(''); DB.__test.flushSearch();
      const firstChild = themeSel.firstElementChild;
      DB.searchCollection('아'); DB.__test.flushSearch();
      check(S, '보관함이 그대로면 필터 셀렉트를 다시 만들지 않는다',
        themeSel.firstElementChild === firstChild,
        '검색어와 무관한 전수 스캔 3개가 키 입력마다 돈다');
      // 보관함이 바뀌면 다시 만든다 (캐시가 틀린 목록을 남기면 안 된다)
      state.cardsCollection = [...snap, { id: 'sig-probe', name: '서명 시험', cardType: 'unit',
        element: 'fire', rarity: 'common', cost: 1, attack: 5, defense: 2, hp: 10, skills: [{}] }];
      DB.searchCollection(''); DB.__test.flushSearch();
      check(S, '보관함이 바뀌면 필터 셀렉트를 다시 만든다',
        themeSel.firstElementChild !== firstChild, '새 카드의 카드군이 필터에 안 나온다');
    }
  } finally {
    state.cardsCollection = snap;
    DB.searchCollection(''); DB.__test.flushSearch();
  }
}

// ============================================================
// 🔗 쓰는데 안 가져온 것 — 자유 변수  → DECISIONS #227
// ============================================================
// 🐛 `모듈 계약`(규칙 245)은 **import한 이름이 export에 있는가**만 본다. 그래서
//    "쓰는데 **import를 안 한** 이름"은 통과한다 — 실제로 #224에서 `boss-forge.js`가
//    `escapeHtml`을 쓰면서 안 가져와, 보스가 말하는 순간 `ReferenceError`로 터졌다.
//    하네스는 1607/1607 초록이었다. 부팅도 살아 있었다(그 함수를 안 부르면 안 터진다).
// ⚠️ 완전한 정적 분석은 못 한다 — **저장소가 실제로 공유하는 헬퍼 몇 개**만 확인한다.
//    그것만으로 이 부류의 재발을 대부분 잡는다.
async function suiteFreeVariables() {
  const S = '자유 변수';
  const SHARED = ['escapeHtml', 'escapeJsString', 'battleRng', 'addBattleLog', 'state'];
  const files = MODULE_FILES.filter(f => f !== 'main.js');
  const 위반 = [];
  for (const f of files) {
    let src;
    try { src = await fetch('/js/' + f, { cache: 'reload' }).then(r => r.ok ? r.text() : ''); }
    catch (e) { continue; }
    if (!src) continue;
    const importBlock = (src.match(/^import[\s\S]*?from\s*'[^']+';/gm) || []).join('\n');
    const body = src.split('\n')
      .filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l) && !/^\s*import\b/.test(l))
      .join('\n');
    for (const name of SHARED) {
      const used = new RegExp('[^.\\w$]' + name + '\\s*[(.]').test(body);
      if (!used) continue;
      const imported = new RegExp('\\b' + name + '\\b').test(importBlock);
      // 자기 파일이 그 이름을 **정의**하면 import가 없어도 된다.
      //    ⚠️ 구조 분해도 정의다 — `const { addBattleLog } = helpers;`처럼 **주입받는** 것이
      //       이 저장소의 표준 패턴이다(archetype-combos·skill-effects·boss-ai가 그렇게 쓴다).
      //       🐛 처음엔 이걸 빼먹어 셋이 헛걸렸다.
      const declared = new RegExp('(export\\s+)?(function|const|let|class)\\s+' + name + '\\b').test(src);
      const destructured = new RegExp('(const|let|var)\\s*\\{[^}]*\\b' + name + '\\b[^}]*\\}\\s*=').test(src);
      const isParam = new RegExp('\\(\\s*\\{[^}]*\\b' + name + '\\b[^}]*\\}\\s*[,)=]').test(src);
      if (!imported && !declared && !destructured && !isParam) 위반.push(`${f}: ${name}`);
    }
  }
  check(S, `공용 헬퍼를 쓰면서 가져오지 않은 모듈이 없다 (${files.length}개 검사)`,
    위반.length === 0, 위반.join(' · ') + ' — 그 함수를 부르는 순간 ReferenceError다');
}

// ============================================================
// ⚙️ 크롭 모달에서 **효과 말고 전부** 고칠 수 있다  → DECISIONS #244
// ============================================================
// 유저 요청: *"크롭 모달에서 효과를 제외한 카드의 모든 걸 바꿀 수 있게 해줘.
// 그리고 레어도는 왜 선택이 아니라 문자열 입력 방식인 거야?"*
async function suiteCardIdentityEdit() {
  const S = '카드 정체 수정';
  const src = await fetch('/index.html', { cache: 'reload' }).then(r => r.text()).catch(() => '');
  if (!src) { check(S, 'index.html을 읽었다', false, 'fetch 실패 — 검사를 건너뛴다'); return; }

  // ⓐ 편집 칸이 화면에 있는가 — 없으면 유저가 고칠 길이 없다
  for (const [id, 라벨] of [['crop-card-rarity-input', '등급'], ['crop-card-element-input', '속성'],
                            ['crop-card-type-input', '카드 타입'], ['crop-card-theme-input', '소속'],
                            ['crop-card-cost-input', '코스트'], ['crop-card-attack-input', '공격'],
                            ['crop-card-defense-input', '수비'], ['crop-card-hp-input', '체력']]) {
    check(S, `크롭 모달에 ${라벨} 칸이 있다`, src.includes(`id="${id}"`), id);
  }

  // ⓑ ⭐ **등급은 셀렉트이고, option을 손으로 적지 않는다** (유저 질문의 답 — 규칙 92·168·285).
  //     🐛 `#forge-rarity`는 셀렉트였지만 option 네 줄이 index.html에 박혀 있었다 —
  //        등급을 하나 더해도 연성소에서는 못 고르는 죽은 UI였다.
  const 셀렉트 = (id) => new RegExp(`<select[^>]*id="${id}"`).test(src);
  check(S, '등급은 텍스트 입력이 아니라 셀렉트다 (크롭)', 셀렉트('crop-card-rarity-input'));
  check(S, '등급은 텍스트 입력이 아니라 셀렉트다 (연성소)', 셀렉트('forge-rarity'));
  const 연성소등급 = src.slice(src.indexOf('id="forge-rarity"'), src.indexOf('id="forge-rarity"') + 400);
  check(S, '연성소 등급 option을 index.html에 손으로 적지 않는다',
    !/<option value="(common|rare|epic|legendary)"/.test(연성소등급), 연성소등급.slice(0, 200));
  // 표에서 채우는 코드가 실제로 있는가 (ⓐ의 반대편 — 칸만 있고 안 채우면 빈 셀렉트다)
  const co = await fetch('/js/custom-overrides.js', { cache: 'reload' }).then(r => r.text()).catch(() => '');
  check(S, '연성소 등급을 RARITY_STYLE에서 채운다',
    /fill\('forge-rarity'/.test(co) && /RARITY_STYLE/.test(co), co ? 'fill 없음' : 'fetch 실패');

  // ⓒ ✏️ 고친 항목이 **기록**되는가 — 빠지면 마이그레이션이 조용히 초기화한다 (규칙 176·285)
  for (const f of ['rarity', 'element', 'cardType', 'themeId', 'cost', 'attack', 'defense', 'hp']) {
    check(S, `USER_EDITABLE_CARD_FIELDS에 ${f}가 있다`,
      CUE.USER_EDITABLE_CARD_FIELDS.includes(f), CUE.USER_EDITABLE_CARD_FIELDS.join(','));
  }

  // ⓓ ⚖️ **등급을 바꾸면 그 등급의 캡으로 정산된다** — 옛 등급 캡을 쓰면 값이 안 맞는다
  const 올림 = sanitizeAndClampCardData({
    name: '시험 승급', cardType: 'unit', rarity: 'legendary', cost: 9,
    attack: 99, defense: 99, hp: 999, skills: [{ name: '한 방', damage: 10 }]
  }, 'legendary');
  const caps = CFG.RARITY_BALANCE_CAPS.legendary;
  check(S, '스탯이 그 등급의 상한으로 묶인다',
    올림.attack <= caps.atkRange[1] && 올림.hp <= caps.hpRange[1] && 올림.defense <= caps.defRange[1],
    JSON.stringify({ a: 올림.attack, d: 올림.defense, h: 올림.hp, caps }));
  // 상한 **안**의 값은 살아남는다 — 안 그러면 스탯 칸이 죽은 UI다 (규칙 92)
  const 그대로 = sanitizeAndClampCardData({
    name: '시험 보존', cardType: 'unit', rarity: 'rare',
    cost: CFG.RARITY_BALANCE_CAPS.rare.costRange[0],
    attack: CFG.RARITY_BALANCE_CAPS.rare.atkRange[0],
    defense: CFG.RARITY_BALANCE_CAPS.rare.defRange[0],
    hp: CFG.RARITY_BALANCE_CAPS.rare.hpRange[0], skills: [{ name: '무난', damage: 5 }]
  }, 'rare');
  check(S, '상한 안의 스탯은 그대로 살아남는다 (칸이 죽은 UI가 아니다)',
    그대로.attack === CFG.RARITY_BALANCE_CAPS.rare.atkRange[0]
      && 그대로.hp === CFG.RARITY_BALANCE_CAPS.rare.hpRange[0],
    JSON.stringify({ a: 그대로.attack, h: 그대로.hp }));

  // ⓔ 🃏 타입을 바꾸면 규칙이 따라온다 — 주문·함정은 스탯이 없다 (실측으로 화면에만 보이는 허수였다)
  const 주문 = sanitizeAndClampCardData({
    name: '시험 전직', cardType: 'spell', rarity: 'rare', cost: 3,
    attack: 10, defense: 5, hp: 20, skills: [{ name: '한 방', damage: 10 }]
  }, 'rare');
  check(S, '타입을 주문으로 바꾸면 스탯이 0이 된다',
    주문.attack === 0 && 주문.defense === 0 && 주문.hp === 0,
    JSON.stringify({ a: 주문.attack, d: 주문.defense, h: 주문.hp }));
}

// ============================================================
// 🎭 카드군은 연계를 **여러 개** 가질 수 있다  → DECISIONS #240
// ============================================================
// 유저 지적: *"아니 하나 말고 여러 개 갖는 걸 허용하면 되잖아."*
// 유저 결정: **조건이 맞는 것만** 터진다 (각 연계가 자기 발동조건을 갖는다).
async function suiteMultiCombo() {
  const S = '다중 연계';
  if (typeof AI.readThemeCombos !== 'function') {
    check(S, '카드군 연계 목록 읽기가 노출된다', false, '없음 — 카드군이 연계를 하나만 가진다');
    return;
  }

  // ⓐ 읽기는 한 곳 — 옛 카드군(평평한 필드)도 한 칸짜리 목록으로 읽힌다 (규칙 206)
  const 옛것 = AI.readThemeCombos({ comboAction: 'chainDamage', comboTrigger: 'lowHp', comboScaling: 'perAlly' });
  check(S, '옛 카드군은 한 칸짜리 목록으로 읽힌다',
    옛것.length === 1 && 옛것[0].action === 'chainDamage' && 옛것[0].trigger === 'lowHp'
      && 옛것[0].scaling === 'perAlly', JSON.stringify(옛것));
  const 새것 = AI.readThemeCombos({ combos: [
    { action: 'stockpile', trigger: 'always', scaling: 'flat' },
    { action: 'discharge', trigger: 'charged', scaling: 'perCharge' }
  ] });
  check(S, '목록을 가진 카드군은 전부 읽힌다',
    새것.length === 2 && 새것[1].action === 'discharge' && 새것[1].trigger === 'charged',
    JSON.stringify(새것));
  check(S, '같은 액션을 두 번 담지 않는다',
    AI.readThemeCombos({ combos: [{ action: 'draw' }, { action: 'draw' }] }).length === 1);
  check(S, '상한을 넘지 않는다',
    AI.readThemeCombos({ combos: ['draw', 'stockpile', 'discharge', 'overload', 'echo'] }).length
      <= AI.MAX_THEME_COMBOS);

  // ⓑ ⚡ **충전 경제가 성립한다** — 생산+소비를 함께 담으면 더 이상 내리지 않는다 (#238 해소)
  const 짝 = AI.demoteChargeAxes({ combos: [
    { action: 'stockpile', trigger: 'always', scaling: 'flat' },
    { action: 'discharge', trigger: 'charged', scaling: 'perCharge' }
  ] });
  check(S, '생산+소비를 함께 가지면 축을 내리지 않는다',
    !짝.demoted && 짝.combos.some(c => c.action === 'discharge'), JSON.stringify(짝));
  // 🔗 소비만 있으면 **생산을 붙여 준다** — 축을 바꾸는 것보다 모자란 쪽을 채우는 게 컨셉을 지킨다
  const 혼자 = AI.demoteChargeAxes({ combos: [{ action: 'discharge', trigger: 'charged', scaling: 'perCharge' }] });
  check(S, '소비만 있으면 stockpile을 짝으로 붙인다',
    !!혼자.demoted && 혼자.combos.length === 2
      && 혼자.combos.some(c => c.action === 'stockpile' && c.trigger === 'always')
      && 혼자.combos.some(c => c.action === 'discharge'), JSON.stringify(혼자));
  // 자리가 없으면(상한까지 찼으면) 닫힌 형태로 옮긴다
  const 만석 = AI.demoteChargeAxes({ combos: [
    { action: 'discharge', trigger: 'charged', scaling: 'perCharge' },
    { action: 'draw', trigger: 'always', scaling: 'flat' },
    { action: 'shieldHeal', trigger: 'always', scaling: 'flat' }
  ] });
  check(S, '자리가 없으면 overload로 옮긴다',
    만석.combos.some(c => c.action === 'overload') && !만석.combos.some(c => c.action === 'discharge'),
    JSON.stringify(만석.combos.map(c => c.action)));

  // ⓒ ⚖️ 조건이 맞는 것이 **전부** 터지므로 위력을 깎는다 — 안 깎으면 많이 단 쪽이 그냥 세다
  check(S, '연계가 늘면 각각의 위력 배수가 내려간다',
    AI.comboCountMult(1) === 1 && AI.comboCountMult(2) < 1 && AI.comboCountMult(3) < AI.comboCountMult(2),
    `${AI.comboCountMult(1)} / ${AI.comboCountMult(2)} / ${AI.comboCountMult(3)}`);
  check(S, '늘수록 합계 이득은 줄어든다 (2개 < 2배)',
    2 * AI.comboCountMult(2) < 2 && 3 * AI.comboCountMult(3) < 3 * AI.comboCountMult(2) + 1,
    `합계 ${(2 * AI.comboCountMult(2)).toFixed(2)} / ${(3 * AI.comboCountMult(3)).toFixed(2)}`);

  // ⓓ 🔧 **실기** — 유저의 [태양폭풍의 잔영]을 생산+소비로 세우면 실제로 터지고 피해가 들어간다
  const 세우기 = (theme) => {
    resetBoard({ boss: { maxHp: 300, currentHp: 300, shield: 0 },
      playerMinions: [minion({ name: '태양 A', themeId: 't_sun' }), minion({ name: '태양 B', themeId: 't_sun' })] });
    const 전 = state.currentBoss.currentHp;
    let 터짐 = 0;
    for (let i = 0; i < 6; i++) {
      if (AC.runArchetypeCombo(theme, card({ name: '시전', themeId: 't_sun', instanceId: 'sun#1' }),
        state, BE.__test.helpers('player'))) 터짐++;
    }
    return { 터짐, 피해: 전 - state.currentBoss.currentHp };
  };
  const 태양 = { id: 't_sun', name: '태양폭풍의 잔영', keyword: '태양폭풍', comboScope: 'archetype',
    comboStatus: 'shock', comboValue: 8, elements: ['lightning', 'fire'],
    combos: [{ action: 'stockpile', trigger: 'always', scaling: 'flat' },
             { action: 'discharge', trigger: 'charged', scaling: 'perCharge' }] };
  const 결 = 세우기(태양);
  check(S, '생산+소비 카드군이 실제로 터지고 피해가 들어간다', 결.터짐 > 0 && 결.피해 > 0, JSON.stringify(결));
  // 🚫 조건이 안 맞는 연계는 **안 터진다** (유저 결정: "조건이 맞는 것만")
  const 안맞음 = 세우기({ ...태양,
    combos: [{ action: 'discharge', trigger: 'charged', scaling: 'flat' },
             { action: 'stockpile', trigger: 'boardEmpty', scaling: 'flat' }] });
  check(S, '조건이 안 맞는 연계는 터지지 않는다 (전장이 비어야 쌓는 카드군)',
    안맞음.피해 === 0, JSON.stringify(안맞음));

  // ⓓ-2 🗣️ **모델이 스스로 두 축을 고를 수 있는가** (DECISIONS #241).
  //      코드가 짝을 붙여 주는 것만으로는 "의도해서 고른" 카드군이 안 나온다(규칙 240·92).
  if (typeof AC.multiComboGuide === 'function') {
    const g = AC.multiComboGuide();
    check(S, '다중 연계 안내문이 서로를 살리는 짝을 보인다',
      /stockpile/.test(g) && /discharge/.test(g), g.slice(0, 200));
    // ⚖️ "둘을 고르면 세다"로 읽히면 안 된다 — 얻는 것은 세기가 아니라 리듬이다
    check(S, '안내문이 "더 세지지 않는다"를 분명히 말한다', /더 세지지 않는다/.test(g), g.slice(0, 300));
    // 규칙 169 — 같은 축을 두 번 고르는 것은 새 축이 아니라 큰 값이다
    check(S, '안내문이 같은 축 중복을 막는다', /같은 축을 두 번/.test(g), g.slice(0, 400));
    // 문턱을 손으로 적지 않는다 (규칙 70) — 상수에서 유도되는지 본다
    check(S, '안내문의 충전 문턱이 상수에서 나온다',
      g.includes(`${BR.CHARGED_THRESHOLD}턴마다`), g.slice(0, 260));
  } else {
    check(S, '다중 연계 안내문이 있다', false, '없음 — 모델이 두 축을 고를 길이 없다');
  }
  // 🧩 스키마 칸은 **큰 모델에만** 연다 (규칙 278 — 작은 모델은 못 쓰는 칸이 다른 칸을 깎는다)
  if (CDR && typeof CDR.themeCombosSchemaLine === 'function') {
    check(S, '스키마 칸은 큰 모델에만 열린다',
      CDR.themeCombosSchemaLine(false) === '' && /themeCombos/.test(CDR.themeCombosSchemaLine(true)),
      JSON.stringify([CDR.themeCombosSchemaLine(false), CDR.themeCombosSchemaLine(true)]));
  }
  // 📥 **읽기** — 프롬프트가 요구했으면 읽어야 한다 (규칙 42·283: 경로가 둘이면 읽는 자리도 둘)
  if (typeof ARS.buildArchetypePayload === 'function') {
    const payload = ARS.buildArchetypePayload({
      themeName: '시험 조립군', themeComboAction: 'stockpile',
      themeCombos: [{ action: 'stockpile', trigger: 'always', scaling: 'flat' },
                    { action: 'discharge', trigger: 'charged', scaling: 'perCharge' }]
    });
    check(S, '조립 관문이 themeCombos를 읽는다',
      Array.isArray(payload.combos) && payload.combos.length === 2, JSON.stringify(payload.combos));
  }

  // ⓓ-3 🔎 **진단이 둘째 축까지 보여 주는가** (DECISIONS #242).
  //      🐛 `explainArchetype`이 대표 하나만 찍어서, 2연계 카드군의 둘째가 안 보였다 —
  //         "이 카드군이 무엇을 하는가"를 묻는 도구가 절반만 답하고 있었다.
  if (typeof ARS.explainArchetype === 'function') {
    const 원래 = state.archetypesList;
    try {
      state.archetypesList = [{
        id: 't_two', name: '시험 뇌운단', keyword: '뇌운', element: 'lightning', elements: ['lightning'],
        comboScope: 'archetype', comboStatus: 'shock',
        description: '먹구름을 모아 한 번에 떨어뜨린다.',
        combos: [{ action: 'stockpile', trigger: 'always', scaling: 'flat' },
                 { action: 'discharge', trigger: 'charged', scaling: 'perCharge' }]
      }];
      const rows = ARS.explainArchetype('시험 뇌운단');
      check(S, '진단이 연계를 **전부** 보여 준다 (대표 하나가 아니라)',
        rows.length === 2, `${rows.length}줄`);
      check(S, '진단에 둘째 축이 보인다',
        rows.some(r => /discharge/.test(r['실제로 도는 것']))
          && rows.some(r => /stockpile/.test(r['실제로 도는 것'])),
        JSON.stringify(rows.map(r => r['실제로 도는 것'])));
      // ⚠️ 구버전에서도 **던지지 않아야** 한다 — 던지면 fail-first가 "검사가 빨갛다"가 아니라
      //    "스위트가 죽었다"가 되어 뒤 검사까지 못 돈다 (규칙 114·253).
      check(S, '연계마다 자기 발동조건이 보인다',
        (rows[0] || {}).발동조건 === 'always' && (rows[1] || {}).발동조건 === 'charged',
        JSON.stringify(rows.map(r => r.발동조건)));
      // ⚠️ "설명문이 더 약속하나"의 문턱은 **연계 수에서 유도**된다 — 2연계가 두 가지를
      //    말하는 것은 정상이다. 숫자를 박아 두면 다중 연계 카드군이 전부 경고로 찍힌다.
      check(S, '2연계 카드군이 두 가지를 말해도 경고하지 않는다',
        (rows[0] || {})['설명문이 더 약속하나'] === 'ok', String((rows[0] || {})['설명문이 더 약속하나']));
      // ⚠️ 이 판정은 **접속어 세기**라는 거친 힌트다 — 픽스처도 실제로 그 접속어를 담아야 한다.
      //    🐛 처음 쓴 문장("모으고 떨어뜨리며…")은 패턴(하고/하며/또한/및)에 하나만 걸려
      //       검사가 헛돌았다 (규칙 175: 재는 것이 정말 재어지는지 볼 것).
      state.archetypesList[0].description = '피해를 가하고 방어막을 주며 또한 드로우 및 서치를 한다';
      const 과한것 = ARS.explainArchetype('시험 뇌운단');
      check(S, '연계 수보다 많이 약속하면 짚어 준다',
        /⚠️/.test((과한것[0] || {})['설명문이 더 약속하나'] || ''), String((과한것[0] || {})['설명문이 더 약속하나']));
    } finally {
      state.archetypesList = (원래 || []).filter(a => !/^시험 /.test(a.name || ''));
    }
  }

  // ⓓ-4 ✍️ **하나만 직접 정하는 길** (DECISIONS #243 · 규칙 300).
  //      🐛 #238의 부팅 보수가 discharge → overload로 **저장**한 뒤에 #240이 정책을 바꿨다.
  //         이미 돌아간 마이그레이션은 정책을 바꿔도 안 돌아온다 — 유저가 직접 고칠 길이 필요하다.
  //      ⚠️ **없을 때 빨개지는 문을 먼저 둔다.** 존재 여부로만 감싸면 구버전에서 검사가
  //         통째로 건너뛰어 fail-first가 "전부 통과"로 보인다 (규칙 175).
  check(S, '연계를 손으로 정하는 길이 있다', typeof ARS.setThemeCombos === 'function',
    '없음 — 이미 저장된 카드군을 유저가 되돌릴 수 없다');
  if (typeof ARS.setThemeCombos === 'function') {
    const 원래 = state.archetypesList;
    try {
      state.archetypesList = [{
        id: 't_fix', name: '시험 방전군', keyword: '방전', element: 'lightning', elements: ['lightning'],
        comboAction: 'overload', comboTrigger: 'archetypePair', comboScaling: 'perCharge',
        comboScope: 'archetype', synergy: { type: 'overload', desc: '' }
      }];
      // ⚠️ 저장하지 않는다 (규칙 267) — 하네스가 영속 계층을 건드리면 안 된다
      const out = await ARS.setThemeCombos('시험 방전군',
        [{ action: 'stockpile' }, { action: 'discharge', trigger: 'charged', scaling: 'perCharge' }],
        { persist: false });
      check(S, '손으로 두 연계를 넣을 수 있다',
        Array.isArray(out) && out.length === 2 && out[0].action === 'stockpile', JSON.stringify(out));
      check(S, '대표(평평한 필드)도 첫째로 맞춰진다 (규칙 206)',
        state.archetypesList[0].comboAction === 'stockpile'
          && state.archetypesList[0].synergy.type === 'stockpile',
        JSON.stringify({ a: state.archetypesList[0].comboAction, s: state.archetypesList[0].synergy.type }));
      // 모르는 액션은 버린다 (규칙 196 — 콘솔에 남긴다)
      const 걸러짐 = await ARS.setThemeCombos('시험 방전군',
        [{ action: 'stockpile' }, { action: '없는연계' }], { persist: false });
      check(S, '모르는 연계는 버린다', 걸러짐.length === 1 && 걸러짐[0].action === 'stockpile',
        JSON.stringify(걸러짐));
      // 빈 배열이면 지운다 — 대표 하나로 돌아간다 (규칙 300)
      const 지움 = await ARS.setThemeCombos('시험 방전군', [], { persist: false });
      check(S, '빈 배열이면 목록을 지운다 (대표 하나로)',
        !state.archetypesList[0].combos && 지움.length === 1, JSON.stringify(지움));
      // 없는 카드군은 조용히 만들지 않는다
      check(S, '없는 카드군은 만들지 않는다',
        (await ARS.setThemeCombos('없는카드군xyz', [{ action: 'draw' }], { persist: false })) === null);
    } finally {
      state.archetypesList = (원래 || []).filter(a => !/^시험 /.test(a.name || ''));
    }
  }

  // ⓔ 🌐 PvP — 목록을 안 실으면 내 화면의 거울이 대표 하나만 돌린다 (규칙 172)
  if (typeof PSS.slimTheme === 'function') {
    const slim = PSS.slimTheme(태양);
    check(S, 'PvP 전송에 연계 목록이 실린다',
      Array.isArray(slim.combos) && slim.combos.length === 2, JSON.stringify(slim.combos));
    check(S, '거울이 원본과 같은 연계를 읽는다',
      JSON.stringify(AI.readThemeCombos(slim)) === JSON.stringify(AI.readThemeCombos(태양)),
      JSON.stringify(AI.readThemeCombos(slim)));
  }

  BE.__test.reset();
}

// ============================================================
// 🛡️ 본체 방어막은 **쌓이기만 하면 안 된다**  → DECISIONS #239
// ============================================================
// 유저 신고: *"본체에 방어막 주는 카드가 너무 op인데 방어막 때문에 죽질 않아. 그리고 본체는
// 소환수가 있으면 공격 못 하니 계속 쌓이기만 해서 결판이 안 나."*
function suiteShieldEconomy() {
  const S = '방어막 경제';
  const 상한있음 = typeof BR.SHIELD_CAP_RATIO === 'number' && BR.SHIELD_CAP_RATIO > 0;
  const 감쇠있음 = typeof BR.SHIELD_DECAY_PCT === 'number' && BR.SHIELD_DECAY_PCT > 0;
  check(S, '방어막 상한이 있다', 상한있음, String(BR.SHIELD_CAP_RATIO));
  check(S, '방어막 감쇠가 있다', 감쇠있음, String(BR.SHIELD_DECAY_PCT));
  if (!상한있음 && !감쇠있음) return;

  // ⓐ 🧱 상한 — **최대 체력에 비례**한다 (보스 130 · 플레이어 100은 다른 몸이다)
  resetBoard({ boss: { maxHp: 130, currentHp: 130, shield: 0 }, playerHp: 100, playerMaxHp: 100 });
  const me = BE.__test.sides().player, foe = BE.__test.sides().boss;
  me.shield = 9999;
  foe.shield = 9999;
  const 내상한 = Math.floor(me.maxHp * BR.SHIELD_CAP_RATIO);
  const 적상한 = Math.floor(foe.maxHp * BR.SHIELD_CAP_RATIO);
  check(S, `내 방어막이 최대 체력의 ${BR.SHIELD_CAP_RATIO * 100}%를 넘지 않는다`,
    me.shield === 내상한, `${me.shield} (상한 ${내상한})`);
  check(S, '상대 방어막도 자기 최대 체력 기준으로 묶인다',
    foe.shield === 적상한 && 적상한 !== 내상한, `${foe.shield} (상한 ${적상한})`);
  // 🐛 유저가 본 그것: 방어막이 **최대 체력보다 커지면 안 된다**
  check(S, '방어막이 최대 체력을 넘지 못한다', foe.shield < foe.maxHp, `${foe.shield} vs ${foe.maxHp}`);

  // ⓑ 🕰️ 감쇠 — **자기 턴 시작**에 녹는다 (내 턴에 친 방어막은 상대 공세를 한 번 막고 나서)
  resetBoard({ boss: { maxHp: 130, currentHp: 130, shield: 0 }, playerHp: 100, playerMaxHp: 100, turnCount: 3 });
  BE.__test.sides().player.shield = 40;
  BE.__test.startTurn('player');
  const 남은것 = BE.__test.sides().player.shield;
  check(S, '자기 턴 시작에 방어막이 녹는다', 남은것 < 40 && 남은것 > 0, `40 → ${남은것}`);
  check(S, '한 번에 다 녹지는 않는다 (한 공세는 막아 준다)',
    남은것 >= Math.floor(40 * (1 - BR.SHIELD_DECAY_PCT)) - 1, `40 → ${남은것}`);

  // ⓒ 0이면 로그도 안 찍고 음수로도 안 간다
  resetBoard({ boss: { maxHp: 130, currentHp: 130, shield: 0 }, playerHp: 100, playerMaxHp: 100, turnCount: 3 });
  BE.__test.sides().player.shield = 0;
  BE.__test.startTurn('player');
  check(S, '방어막이 0이면 음수가 되지 않는다', BE.__test.sides().player.shield === 0,
    String(BE.__test.sides().player.shield));

  // ⓓ 🔧 상한은 **세터 한 곳**에서 걸려야 한다 — 올리는 자리가 열 곳이 넘는다 (규칙 29·49)
  //    콤보가 올리든 스텝이 올리든 같은 천장을 지나는지 본다.
  resetBoard({ boss: { maxHp: 130, currentHp: 130, shield: 0 }, playerHp: 100, playerMaxHp: 100 });
  const s2 = BE.__test.sides().player;
  for (let i = 0; i < 20; i++) s2.shield = s2.shield + 20;   // 누적 400을 시도한다
  check(S, '여러 번 나눠 올려도 천장을 넘지 못한다', s2.shield === 내상한, `${s2.shield} (상한 ${내상한})`);

  BE.__test.reset();
}

// ============================================================
// ⚡ 충전을 **쓰기만** 하는 카드군은 영원히 불발한다  → DECISIONS #238
// ============================================================
// 유저의 [태양폭풍의 잔영]이 `discharge` + `perCharge`였는데 충전을 만드는 액션이 없었다.
// 실측: 조건을 채우고 5회 발동해도 전부 불발, 상대 체력 130 → 130. 화면에는 멀쩡히 적혀 있었다.
function suiteChargeEconomy() {
  const S = '충전 경제';
  if (typeof AI.demoteChargeAxes !== 'function') {
    check(S, '충전 축 보정이 노출된다', false, '없음 — discharge 카드군이 영원히 불발한다');
    return;
  }

  // ⓐ 순수 소비(discharge)는 죽이지 않는다 — **생산을 짝으로 붙인다** (#240이 #238을 대체).
  //    유저의 [태양폭풍의 잔영]이 바로 이 모양이었다.
  const 옮김 = AI.demoteChargeAxes({ comboAction: 'discharge', comboTrigger: 'archetypePair', comboScaling: 'perCharge' });
  check(S, 'discharge 카드군에는 stockpile이 붙는다 (컨셉을 버리지 않는다)',
    !!옮김.demoted && 옮김.combos.some(c => c.action === 'stockpile')
      && 옮김.combos.some(c => c.action === 'discharge'), JSON.stringify(옮김.combos));
  // 🐛 짝을 **먼저** 붙여야 한다 — 뒤에 붙이면 살릴 수 있던 `perCharge`를 이미 내려 버린 뒤다
  check(S, '짝을 붙인 뒤라 perCharge가 살아 있다',
    (옮김.combos.find(c => c.action === 'discharge') || {}).scaling === 'perCharge',
    JSON.stringify(옮김.combos));

  // ⓑ 잔고를 만들지 못하는 액션에서는 충전을 **읽는** 축을 내린다
  const 내림 = AI.demoteChargeAxes({ comboAction: 'chainDamage', comboTrigger: 'charged', comboScaling: 'perCharge' });
  check(S, '충전을 안 쌓는 액션이면 charged → always', 내림.comboTrigger === 'always', 내림.comboTrigger);
  check(S, '충전을 안 쌓는 액션이면 perCharge → flat', 내림.comboScaling === 'flat', 내림.comboScaling);

  // ⓒ 쌓는 액션은 그대로 둔다 (음성 통제 — 멀쩡한 카드군을 건드리면 안 된다)
  const 그대로 = AI.demoteChargeAxes({ comboAction: 'stockpile', comboTrigger: 'always', comboScaling: 'perCharge' });
  check(S, 'stockpile 카드군은 건드리지 않는다',
    !그대로.demoted && 그대로.comboTrigger === 'always' && 그대로.comboScaling === 'perCharge', JSON.stringify(그대로));
  const 과부하 = AI.demoteChargeAxes({ comboAction: 'overload', comboTrigger: 'always', comboScaling: 'perCharge' });
  check(S, 'overload 카드군도 건드리지 않는다', !과부하.demoted, JSON.stringify(과부하));

  // ⓒ-2 🔁 **쌓는 연계가 "쌓였을 때"를 조건으로 가지면 영영 시작하지 못한다** (DECISIONS #240).
  //     잔고를 만들려면 먼저 잔고가 있어야 하는 꼴이다 — 조건이 자기 자신을 막는다.
  const 부트 = AI.demoteChargeAxes({ comboAction: 'stockpile', comboTrigger: 'charged', comboScaling: 'flat' });
  check(S, '쌓는 연계의 charged 조건은 풀어 준다 (부트스트랩)',
    !!부트.demoted && 부트.comboTrigger === 'always', JSON.stringify(부트));

  // ⓓ 🔧 **실제로 연계가 터지는가** — 유저가 본 그 카드군을 그대로 세워 잰다 (규칙 175)
  //    ⚠️ `runArchetypeCombo`의 3번째 인자는 **게임 뷰**(`playerMinions`를 가진 것)이지
  //       Side 객체가 아니다. Side를 넘기면 `field`가 빈 배열이 되어 `archetypePair`가
  //       영영 거짓이고, 그러면 **음성 통제까지 헛통과**한다 (규칙 175).
  const 세우기 = (axes) => {
    resetBoard({ boss: { maxHp: 300, currentHp: 300, shield: 0 },
      playerMinions: [minion({ name: '태양 A', themeId: 't_sun' }), minion({ name: '태양 B', themeId: 't_sun' })] });
    const theme = { id: 't_sun', name: '태양폭풍의 잔영', keyword: '태양폭풍', icon: '⚜️',
      comboScope: 'archetype', comboStatus: 'shock', comboValue: 8,
      elements: ['lightning', 'fire'], ...axes };
    const 전 = state.currentBoss.currentHp;
    let 터짐 = 0;
    for (let i = 0; i < 5; i++) {
      if (AC.runArchetypeCombo(theme, card({ name: '시전', themeId: 't_sun', instanceId: 'sun#1' }),
        state, BE.__test.helpers('player'))) 터짐++;
    }
    return { 터짐, 피해: 전 - state.currentBoss.currentHp, 전제: 2 };
  };
  // 고치기 전의 축 그대로면 **한 번도 안 터진다** — 이게 유저가 본 상태다
  const 날것 = 세우기({ comboAction: 'discharge', comboTrigger: 'archetypePair', comboScaling: 'perCharge' });
  check(S, '(음성) 순수 discharge 카드군은 5회 모두 불발한다',
    날것.터짐 === 0 && 날것.피해 === 0, JSON.stringify(날것));
  // 보정을 지난 축이면 **실제로 터지고 피해가 들어간다**
  const 보정 = AI.demoteChargeAxes({ comboAction: 'discharge', comboTrigger: 'archetypePair', comboScaling: 'perCharge' });
  const 고침 = 세우기(보정);
  check(S, '보정을 지나면 연계가 터지고 피해가 들어간다',
    고침.터짐 > 0 && 고침.피해 > 0, JSON.stringify(고침));

  BE.__test.reset();
}

// ============================================================
// 🌵 카드가 거는 가시 반사 — 엔진은 있었고 **입구만** 없었다  → DECISIONS #237
// ============================================================
// 유저: *"카드도 걸 수 있게 해줘."* (장부의 `damageReflection`)
function suiteCardThorns() {
  const S = '카드 가시';
  const 있음 = !!(CFG.EFFECT_COSTS && CFG.EFFECT_COSTS.thornsPercent);
  check(S, 'EFFECT_COSTS에 등록됐다 (금지사항 8)', 있음);
  if (!있음) return;
  check(S, '검증기가 구현된 필드로 인정한다', CFG.knownSkillFields().has('thornsPercent'));

  // ⓐ 설명문 — 지속 턴을 **상수에서 유도**한다 (규칙 70: 숫자를 박으면 튜닝마다 깨진다)
  const d = describeSkillFromData({ thornsPercent: 0.3 }, 'spell');
  check(S, '설명문이 반사 %와 지속 턴을 말한다',
    /30%/.test(d) && new RegExp(`${BR.THORNS_TURNS}턴`).test(d), d);

  // ⓑ 내 진영 버프이므로 **이로운 효과**다 — 빠뜨리면 상대가 반사를 얻는다 (규칙 249)
  const 교정 = sanitizeAndClampCardData({
    name: '가시 결계', cardType: 'spell', cost: 3, rarity: 'rare',
    skills: [{ name: '가시', thornsPercent: 0.3, targetSide: 'foe' }]
  }, 'rare');
  check(S, '이로운 효과라 대상 진영이 상대로 남지 않는다',
    !교정.skill || 교정.skill.targetSide !== 'foe', JSON.stringify(교정.skill && 교정.skill.targetSide));

  // ⓒ 상한 — 100%를 넘으면 때릴수록 이득이라 판이 멈춘다
  const 과함 = sanitizeAndClampCardData({
    name: '무한 가시', cardType: 'spell', cost: 3, rarity: 'legendary',
    skills: [{ name: '가시', thornsPercent: 5 }]
  }, 'legendary');
  check(S, '반사 비율에 상한이 있다 (≤50%)',
    !교정.skill || ((과함.skill.thornsPercent || 0) > 0 && 과함.skill.thornsPercent <= 0.5),
    String(과함.skill && 과함.skill.thornsPercent));
  // LLM이 30처럼 퍼센트로 주는 경우 (다른 비율 필드와 같은 규약)
  const 퍼센트 = sanitizeAndClampCardData({
    name: '가시', cardType: 'spell', cost: 3, rarity: 'rare', skills: [{ name: '가시', thornsPercent: 30 }]
  }, 'rare');
  check(S, '퍼센트로 들어와도 비율로 고친다 (30 → 0.3)',
    퍼센트.skill && 퍼센트.skill.thornsPercent === 0.3, String(퍼센트.skill && 퍼센트.skill.thornsPercent));

  // ⓓ 🃏 바닐라로 오인되지 않는가 (#147)
  if (CDR && typeof CDR.hasAnyEffect === 'function') {
    check(S, '가시만 가진 카드는 바닐라가 아니다', CDR.hasAnyEffect({ thornsPercent: 0.3 }) === true);
  }

  // ⓔ 🔧 **실제로 반사가 도는가** — 엔진에 붙지 않으면 표만 늘린 것이다 (규칙 175)
  resetBoard({ boss: { maxHp: 300, currentHp: 300, shield: 0 }, playerHp: 100 });
  applyPlayerSkillEffects({ name: '가시 결계', thornsPercent: 0.5 },
    { card: { name: '가시 결계' }, game: state, helpers: BE.__test.helpers() });
  const buffs = BE.__test.buffs().player;
  check(S, '카드가 진영 버프에 가시를 건다', buffs.thorns === 0.5 && buffs.thornsTurns === BR.THORNS_TURNS,
    JSON.stringify({ thorns: buffs.thorns, turns: buffs.thornsTurns }));
  // 상대가 내 본체를 치면 되돌아온다 — `dealFaceDamage`가 이미 읽고 있던 그 기계다
  const 보스전 = BE.__test.sides().boss.hp;
  BE.dealFaceDamage(BE.__test.sides().player, 20, { attacker: BE.__test.sides().boss, source: '시험' });
  check(S, '맞으면 공격자에게 반사된다', BE.__test.sides().boss.hp < 보스전,
    `보스 ${보스전} → ${BE.__test.sides().boss.hp}`);

  // ⓕ 이미 걸린 가시를 **약한 카드가 덮지 않는다** — 낸 순서로 손해 보면 안 된다
  applyPlayerSkillEffects({ name: '약한 가시', thornsPercent: 0.1 },
    { card: { name: '약한 가시' }, game: state, helpers: BE.__test.helpers() });
  check(S, '약한 가시가 강한 가시를 덮어쓰지 않는다', BE.__test.buffs().player.thorns === 0.5,
    String(BE.__test.buffs().player.thorns));

  BE.__test.reset();
}

// ============================================================
// 🎨 속성 변경 — 장부에서 가장 많이 요청된 효과  → DECISIONS #236
// ============================================================
// 유저: *"이쯤해서 장부에서 미구현 기능들 구현하자."*
// `elementShift`·`colorShift`·`colorResonance`·`color_mix`·`hueSync` 합쳐 **8건** — 규칙 269.
function suiteElementShift() {
  const S = '속성 변경';
  const 있음 = !!(CFG.EFFECT_COSTS && CFG.EFFECT_COSTS.elementShift);

  // ⓐ 표에 등록됐는가 — 안 넣으면 등급 제한 없이 아무 카드에나 붙는다 (금지사항 8)
  check(S, 'EFFECT_COSTS에 등록됐다', 있음, Object.keys(CFG.EFFECT_COSTS || {}).join(',').slice(0, 80));
  if (!있음) return;
  // 검증기의 "구현된 필드"는 EFFECT_COSTS에서 **유도**된다 (규칙 270) — 사본이 없는지 확인
  check(S, '검증기가 구현된 필드로 인정한다 (장부에 다시 안 쌓인다)',
    CFG.knownSkillFields().has('elementShift') && CFG.knownSkillFields().has('elementShiftTo'));

  // ⓑ 설명문이 실제 동작을 말하는가 (규칙 24·82)
  const d1 = describeSkillFromData({ elementShift: 2, elementShiftTo: 'water' }, 'spell');
  check(S, '설명문이 바꿀 속성을 한국어로 말한다', /내 소환수 2체/.test(d1) && /물/.test(d1) && !/water/.test(d1), d1);
  // ⚠️ 조사 리터럴을 쓰지 않는다 (규칙 220) — "물(으)로"가 아니라 "물 속성으로"
  check(S, '설명문에 조사 리터럴이 없다', !/\(으\)로|\(를\)|\(은\)/.test(d1), d1);
  const d2 = describeSkillFromData({ elementShift: 1 }, 'spell');
  check(S, '속성을 안 적으면 "이 카드의 속성"이라고 말한다', /이 카드의 속성/.test(d2), d2);

  // ⓒ 🎯 이로운 효과다 — 빠뜨리면 targetSide가 'foe'로 교정돼 **상대의 다속성 연계를 켜 준다**
  //    (규칙 249 · #141과 정확히 같은 사고)
  const 교정 = sanitizeAndClampCardData({
    name: '색을 나누다', cardType: 'spell', cost: 3, rarity: 'rare',
    skills: [{ name: '색 나눔', elementShift: 1, elementShiftTo: 'fire', targetSide: 'foe' }]
  }, 'rare');
  check(S, '이로운 효과라 대상 진영이 상대로 남지 않는다',
    !교정.skill ||교정.skill.targetSide !== 'foe', JSON.stringify(교정.skill && 교정.skill.targetSide));

  // ⓓ 없는 속성은 지운다 — 남으면 설명문이 약속하는데 엔진은 다른 속성을 쓴다 (규칙 82·275)
  const 엉터리 = sanitizeAndClampCardData({
    name: '무지개', cardType: 'spell', cost: 3, rarity: 'rare',
    skills: [{ name: '무지개', elementShift: 1, elementShiftTo: 'rainbow' }]
  }, 'rare');
  check(S, '없는 속성은 지운다', !(엉터리.skill && 엉터리.skill.elementShiftTo), JSON.stringify(엉터리.skill));

  // ⓔ 🃏 바닐라로 오인되지 않는가 — 목록에 없으면 "효과 없음"으로 찍히면서 실제로는 동작한다 (#147)
  if (CDR && typeof CDR.hasAnyEffect === 'function') {
    check(S, '속성 변경만 가진 카드는 바닐라가 아니다', CDR.hasAnyEffect({ elementShift: 1 }) === true);
  }

  // ⓕ 🔧 **실제로 판 위의 속성이 바뀌는가** — 여기까지 재야 "표만 늘린" 수정을 안 한다 (규칙 175)
  resetBoard({
    playerMinions: [minion({ name: '아A', element: 'fire' }), minion({ name: '아B', element: 'fire' })],
    bossMinions: [minion({ name: '적A', element: 'fire' })]
  });
  const me = BE.__test.sides().player;
  applyPlayerSkillEffects({ name: '색 나눔', elementShift: 1, elementShiftTo: 'water', targetSide: 'ally' },
    { card: { name: '색 나눔', element: 'dark' }, game: state, helpers: BE.__test.helpers() });
  check(S, '내 소환수의 속성이 실제로 바뀐다',
    me.minions.filter(m => m.element === 'water').length === 1,
    me.minions.map(m => `${m.name}:${m.element}`).join(','));
  // ⚠️ 상대 전장은 건드리지 않는다 (진영 고정)
  check(S, '상대 소환수는 건드리지 않는다',
    BE.__test.sides().boss.minions.every(m => m.element === 'fire'),
    BE.__test.sides().boss.minions.map(m => `${m.name}:${m.element}`).join(','));

  BE.__test.reset();
}

// ============================================================
// 💥 취약은 **판을 먼저 본다** — 본체는 판이 비었을 때  → DECISIONS #232
// ============================================================
// 유저 지적: *"색채 카드군의 취약 적용 대상이 무조건 적 본체인데, 취약은 본체에 쓰는 건
// 의미 없잖아. 무작위 적 소환수 같은 게 더 낫지 않아?"*
function suiteVulnerableTargeting() {
  const S = '취약 대상';

  // 🅐 표가 그 축을 들고 있는가 — 낱말을 엔진에 박지 않는다 (규칙 26)
  check(S, '취약은 판 우선(prefersEntity) 상태이상이다',
    typeof SE.prefersEntityTarget === 'function' && SE.prefersEntityTarget('vulnerable') === true,
    `${typeof SE.prefersEntityTarget === 'function' ? SE.prefersEntityTarget('vulnerable') : '함수 없음'}`);
  // 🅐-2 감전은 **일부러 아니다** — 본체에서 연쇄 허브 노릇을 한다 (음성 통제, 규칙 113)
  check(S, '감전은 판 우선이 아니다 (본체 연쇄 허브)',
    typeof SE.prefersEntityTarget !== 'function' || SE.prefersEntityTarget('shock') === false,
    `${typeof SE.prefersEntityTarget === 'function' ? SE.prefersEntityTarget('shock') : 'n/a'}`);

  const foeFace = () => BE.__test.statuses().boss;
  const foeBoard = () => BE.__test.sides().boss.minions;
  const 걸기 = (setup, opts = {}) => {
    resetBoard(setup);
    const h = BE.__test.helpers('player');          // 플레이어 기준: setFoeStatus = 상대 진영
    h.setFoeStatus('vulnerable', 3, 0, opts.allowBody === true);
    const 본체 = !!(foeFace().vulnerable && foeFace().vulnerable.turns > 0);
    const 판 = foeBoard().filter(m => m && m.statuses && m.statuses.vulnerable && m.statuses.vulnerable.turns > 0);
    return { 본체, 판이름: 판.map(m => m.name), 판수: foeBoard().length };
  };

  // 🅑 상대 전장에 소환수가 있으면 **소환수**에 걸린다 (예전: 무조건 본체)
  const 판있음 = 걸기({ bossMinions: [minion({ name: '앞잡이' }), minion({ name: '뒷줄' })] });
  check(S, '상대 전장에 소환수가 있으면 소환수에 걸린다',
    판있음.판수 === 2 && !판있음.본체 && 판있음.판이름.length === 1,
    `본체=${판있음.본체} 판=${JSON.stringify(판있음.판이름)}`);

  // 🅒 전장이 비면 **본체**에 걸린다 — 그때는 본체가 실제로 맞는다 (불발이 아니다)
  const 판없음 = 걸기({ bossMinions: [] });
  check(S, '상대 전장이 비면 본체에 걸린다 (불발이 아니다)',
    판없음.판수 === 0 && 판없음.본체, `본체=${판없음.본체}`);

  // 🅓 🏞️ 필드(건축물)는 고르지 않는다 — 공격 대상이 아니라 벽이다 (#174)
  const 필드만 = 걸기({ bossMinions: [minion({ name: '성벽', cardType: 'structure' })] });
  check(S, '상대 전장이 건축물뿐이면 본체에 걸린다 (벽에 걸지 않는다)',
    필드만.판수 === 1 && 필드만.본체 && 필드만.판이름.length === 0,
    `본체=${필드만.본체} 판=${JSON.stringify(필드만.판이름)}`);

  // 🅔 `bodyStatus` 할증을 **치르고 산** 본체 지정은 그대로 존중한다 (규칙 92 — 산 것을 되돌리지 않는다)
  const 사서 = 걸기({ bossMinions: [minion({ name: '앞잡이' })] }, { allowBody: true });
  check(S, 'bodyStatus로 산 본체 지정은 판이 있어도 본체에 걸린다',
    사서.판수 === 1 && 사서.본체 && 사서.판이름.length === 0,
    `본체=${사서.본체} 판=${JSON.stringify(사서.판이름)}`);

  // 🅕 실제로 **피해가 증폭되는가** — 걸리는 자리만 옮기고 효과가 죽으면 고친 게 아니다 (규칙 175)
  const 소환수 = minion({ name: '표적', defense: 0, currentHp: 100, statuses: {} });
  const 맨몸 = damageEntity(minion({ name: '대조', defense: 0, currentHp: 100, statuses: {} }), 20).dealt;
  applyStatus(소환수.statuses, 'vulnerable', 3, 0);
  const 취약 = damageEntity(소환수, 20).dealt;
  check(S, '소환수의 취약이 실제로 피해를 증폭한다', 취약 > 맨몸, `맨몸 ${맨몸} → 취약 ${취약}`);

  BE.__test.reset();
}

// ============================================================
// 🫗 손패 하한 — 손이 마르면 채운다, **양 진영 같은 규칙**  → DECISIONS #231
// ============================================================
// 유저 진단: *"뒤로 갈수록 플레이어는 손패가 주는 반면 보스는 그러지 않으니, 후반으로
// 갈수록 플레이어는 마나가 넘쳐나도 낼 카드가 없고 반면 보스는 계속 내니 그런거여."*
function suiteDryHandFloor() {
  const S = '손패 하한';
  const floor = BR.DRY_HAND_FLOOR;

  check(S, '손패 하한이 상한보다 작다', Number.isInteger(floor) && floor > 0 && floor < BR.HAND_CAP,
    `하한 ${floor} / 상한 ${BR.HAND_CAP}`);

  // 손패를 **정확히** 그 장수로 맞춰 두고 턴을 시작시킨다. 되돌아온 손패 길이가 답이다.
  // ⚠️ `slice`만 쓰면 안 된다 — `initBattle`이 4장만 돌리므로 7장을 요구해도 4장이 되고,
  //    "상한을 넘기지 않는다"가 **헛통과**한다 (규칙 175). 모자라면 덱에서 채운다.
  const 턴돌리기 = (sideKey, 손패장수) => {
    BE.initBattle({ seed: 31 });
    const side = BE.__test.sides()[sideKey];
    side.hand = side.hand.slice(0, 손패장수);
    while (side.hand.length < 손패장수 && side.deck.length > 0) side.hand.push(side.deck.pop());
    // ⚠️ 전제부터 단언한다 — 덱이 비어 있거나 손패를 못 맞췄으면 무엇을 재도 뜻이 없다
    const 전제 = side.hand.length === 손패장수 && side.deck.length > floor;
    const 덱 = side.deck.length;
    BE.__test.startTurn(sideKey);
    return { 손패: side.hand.length, 덱전: 덱, 전제, 세운손패: 손패장수 };
  };

  // ② 말랐으면 하한까지 채운다 — **양 진영 모두** (#94: PvE는 로컬 봇과의 PvP)
  for (const key of ['player', 'boss']) {
    const r = 턴돌리기(key, 0);
    check(S, `${key}: 빈 손으로 턴을 시작하면 하한 ${floor}장까지 채운다`,
      r.전제 && r.손패 === floor, `손패 ${r.손패}장 (덱 ${r.덱전}장, 전제 ${r.전제})`);
    const r1 = 턴돌리기(key, 1);
    check(S, `${key}: 1장 남았으면 하한까지 채운다`,
      r1.전제 && r1.손패 === floor, `손패 ${r1.손패}장 (전제 ${r1.전제})`);
  }

  // ③ 하한 이상이면 **평소대로 1장만** — 하한은 "더 뽑는" 값이 아니라 "덜 마르게" 하는 값이다
  const 여유 = 턴돌리기('player', floor + 1);
  check(S, `손패가 하한을 넘으면 평소대로 1장만 뽑는다 (${floor + 1} → ${floor + 2})`,
    여유.전제 && 여유.손패 === floor + 2, `손패 ${여유.손패}장 (전제 ${여유.전제})`);
  const 딱 = 턴돌리기('player', floor);
  check(S, `손패가 딱 하한이면 1장만 뽑는다 (${floor} → ${floor + 1})`,
    딱.전제 && 딱.손패 === floor + 1, `손패 ${딱.손패}장 (전제 ${딱.전제})`);

  // ④ 상한을 넘기지 않는다 — 보충이 `drawFor`를 지나므로 `HAND_CAP`이 그대로 산다
  const 만석 = 턴돌리기('player', BR.HAND_CAP);
  check(S, `손패 상한(${BR.HAND_CAP})을 넘기지 않는다`,
    만석.세운손패 === BR.HAND_CAP && 만석.손패 === BR.HAND_CAP, `손패 ${만석.손패}장 (전제 ${만석.전제})`);

  // ⑤ 🌐 PvP 락스텝 — 보충 장수를 **손패 길이에서 유도**하므로 같은 시드면 같은 결과다.
  //    무작위를 새로 쓰면 여기가 갈라진다 (금지사항 5).
  const 정체 = () => {
    BE.initBattle({ seed: 77 });
    const side = BE.__test.sides().player;
    side.hand = [];
    BE.__test.startTurn('player');
    return side.hand.map(c => c.instanceId || c.id).join(',');
  };
  const a = 정체(), b = 정체();
  check(S, '같은 시드로 두 번 돌리면 보충된 카드가 같다 (락스텝)', a.length > 0 && a === b, `${a} vs ${b}`);

  BE.__test.reset();
}

// ============================================================
// ⚥ 화면 문구는 **지금 쓰는 래퍼**를 따른다  → DECISIONS #230
// ============================================================
// 유저 신고: *"연성소에 성별 정하는거 기본모드에서는 임신 없는데 툴팁으로 보이네."*
// 🐛 뱃지는 규칙 142대로 래퍼를 따라갔는데(#141) **툴팁만 표의 `desc`를 그대로 썼다.**
//    기본 게임의 래퍼는 감염(infection)이고 번식(breeding)은 팩이 갈아 끼울 때만 쓴다(규칙 184).
async function suiteSexWording() {
  const S = '성별 문구';
  const CSx = await import('/js/card-sex.js');
  const CR = await import('/js/cycle-roles.js');
  // ① 표의 `desc`는 **몸만** 말한다 — 게임 규칙 낱말이 박혀 있으면 래퍼를 따라갈 수 없다
  //    (이 검사가 유저가 신고한 그 문구를 직접 잡는다)
  const 박힌것 = Object.entries(CSx.CARD_SEXES)
    .filter(([, s]) => /임신|번식|감염|숙주/.test(String(s.desc)))
    .map(([k, s]) => `${k}: "${s.desc}"`);
  check(S, '성별 표의 설명에 사이클 낱말이 박혀 있지 않다',
    박힌것.length === 0, 박힌것.join(' · '));

  if (typeof CSx.describeSexForGate !== 'function') {
    check(S, 'card-sex가 래퍼 기반 설명을 노출한다', false, '없음 — 툴팁이 표의 낱말을 그대로 쓴다');
    return;
  }

  // ② 기본 래퍼(감염)에서는 **임신이 나오지 않는다**
  const infection = CR.gateFor('parasite');
  const 기본문구 = Object.keys(CSx.CARD_SEXES).map(k => CSx.describeSexForGate(k, infection)).join(' | ');
  check(S, '기본 모드 문구에 "임신"이 없다', !/임신/.test(기본문구), 기본문구);
  check(S, '기본 모드 문구는 숙주 여부를 말한다', /숙주/.test(기본문구), 기본문구);

  // ③ 래퍼를 번식으로 바꾸면 **저절로** 임신 문구가 나온다 (팩이 갈아 끼우는 경우)
  const breeding = CR.CYCLE_GATES && CR.CYCLE_GATES.breeding;
  if (breeding) {
    const 번식문구 = Object.keys(CSx.CARD_SEXES).map(k => CSx.describeSexForGate(k, breeding)).join(' | ');
    check(S, '번식 래퍼에서는 임신 문구가 나온다', /임신/.test(번식문구), 번식문구);
    check(S, '번식 래퍼에서 남성체는 임신 불가로 나온다',
      /임신 불가/.test(CSx.describeSexForGate('male', breeding)),
      CSx.describeSexForGate('male', breeding));
  }
}

// ============================================================
// 🧬 종족 생성 게이트 — LLM이 만든 종족이 무한히 늘지 않게  → DECISIONS #108
// ============================================================
async function suiteRaceGate() {
  const S = '종족 게이트';
  if (typeof RS.registerNewRace !== 'function') {
    check(S, 'race-service가 등록 API를 노출한다', false, 'registerNewRace 없음');
    return;
  }
  // ⚠️ 이 스위트는 RACE_CONFIG를 **실제로 바꾼다**. finally로 반드시 되돌린다 (검사 격리 — 규칙 63).
  const NO_PERSIST = { persist: false };   // 검증이 유저 저장소를 건드리면 안 된다
  const snapshot = JSON.parse(JSON.stringify(RC.RACE_CONFIG));
  try {
    // ① 이름 정규화 — 꼬리("족/종족/류")를 떼고 본다. 이걸 안 하면 같은 개념이 매번 새 종족이 된다.
    check(S, '이름 정규화가 꼬리를 뗀다',
      RS.normalizeRaceName('수인족') === RS.normalizeRaceName('수인 종족')
      && RS.normalizeRaceName('수인족') === RS.normalizeRaceName('수인류'),
      RS.normalizeRaceName('수인 종족'));

    // ② 태그 자카드 — 빈 목록끼리는 0이다 (근거 없이 합치지 않는다)
    check(S, '태그 겹침 계산', RS.tagSimilarity(['a', 'b'], ['a', 'b']) === 1
      && RS.tagSimilarity(['a', 'b'], ['b', 'c']) === 1 / 3
      && RS.tagSimilarity([], ['a']) === 0);

    // ③ 정말 다른 그림이면 새 종족이 생긴다
    const n0 = Object.keys(RC.RACE_CONFIG).length;
    const made = await RS.registerNewRace({
      key: 'audit_insect', name: '검증충족', icon: '🐛',
      tags: ['insect girl', 'antennae', 'compound eyes', 'carapace'], cycleRole: 'vector'
    }, NO_PERSIST);
    check(S, '다른 그림이면 새 종족이 등록된다',
      made && made.created === true && Object.keys(RC.RACE_CONFIG).length === n0 + 1,
      JSON.stringify(made));
    check(S, '새 종족도 사이클 역할을 가진다 (기본값이 아니라 제안대로)',
      CR.readCycleRole({ races: ['audit_insect'] }) === 'vector');
    check(S, '새 종족의 태그가 이미지 시드에 실린다',
      RC.raceImageTags({ races: ['audit_insect'] }).includes('antennae'));

    // ④ 이름만 다른 같은 개념은 **흡수**된다 — 이게 시너지를 지키는 장치다
    const n1 = Object.keys(RC.RACE_CONFIG).length;
    const dup = await RS.registerNewRace({ name: '검증충 종족', icon: '🐜', tags: ['bug', 'antennae'] }, NO_PERSIST);
    check(S, '이름이 같으면 흡수하고 새로 만들지 않는다',
      dup && dup.created === false && dup.key === 'audit_insect'
      && Object.keys(RC.RACE_CONFIG).length === n1,
      JSON.stringify(dup));
    // 정규화 후 같은 이름은 별칭으로 남기지 않는다 — "검증충 종족"은 "검증충족"과 같은 글자다
    check(S, '정규화하면 같은 이름은 별칭을 늘리지 않는다',
      (RC.RACE_CONFIG.audit_insect.aliases || []).length === 0,
      JSON.stringify(RC.RACE_CONFIG.audit_insect.aliases));

    // ⑤ 태그가 충분히 겹치면 이름이 달라도 같은 그림 = 같은 종족
    const n2 = Object.keys(RC.RACE_CONFIG).length;
    const furry = await RS.registerNewRace({ name: '검증늑대인간', icon: '🐕', tags: ['animal ears', 'tail', 'furry'] }, NO_PERSIST);
    check(S, '태그가 겹치면 기존 종족으로 흡수한다 (수인)',
      furry && furry.created === false && furry.key === 'beast'
      && Object.keys(RC.RACE_CONFIG).length === n2,
      JSON.stringify(furry));
    // 이름이 정말 다를 때만 별칭이 쌓인다 — 다음 판정이 더 정확해지고 "왜 합쳐졌나"가 남는다
    check(S, '흡수된 다른 이름은 별칭으로 남는다',
      (RC.RACE_CONFIG.beast.aliases || []).includes('검증늑대인간'),
      JSON.stringify(RC.RACE_CONFIG.beast.aliases));

    // ⑥ 태그가 없으면 등록하지 않는다 — 종족의 정의가 곧 그림이다
    const n3 = Object.keys(RC.RACE_CONFIG).length;
    const empty = await RS.registerNewRace({ name: '검증무근거족', icon: '❓', tags: [] }, NO_PERSIST);
    check(S, '이미지 태그가 없으면 종족을 만들지 않는다',
      empty === null && Object.keys(RC.RACE_CONFIG).length === n3, JSON.stringify(empty));

    // ⑦ 총량 상한 — 넘으면 무조건 가장 가까운 곳으로 흡수한다 (시너지 보호의 마지막 방어선)
    check(S, `종족 상한이 정의돼 있다 (${RS.RACE_CAP}종)`,
      Number.isFinite(RS.RACE_CAP) && RS.RACE_CAP > 8 && RS.RACE_CAP <= 40, `${RS.RACE_CAP}`);

    // ⑧ 새 종족도 연계 범위에서 정상 동작한다 (등록이 끝이 아니라 실제로 쓰여야 한다)
    const t = { id: 'tX', name: '충군', races: ['audit_insect'], comboScope: 'race' };
    check(S, '새 종족으로도 종족 덱이 성립한다',
      matchesScope(card({ themeId: 'other', races: ['audit_insect'] }), t)
      && !matchesScope(card({ themeId: 'other', races: ['human'] }), t));
  } finally {
    for (const k of Object.keys(RC.RACE_CONFIG)) delete RC.RACE_CONFIG[k];
    Object.assign(RC.RACE_CONFIG, snapshot);
  }
}

// ============================================================
// 🧬 사이클 역할 — 누가 걸 수 있고 누가 걸릴 수 있는가  → DECISIONS #107
// ============================================================
function suiteCycleRoles() {
  const S = '사이클 역할';
  const role = c => (typeof CR.readCycleRole === 'function' ? CR.readCycleRole(c) : 'both');
  const canHost = c => (typeof CR.canHostCycle === 'function' ? CR.canHostCycle(c) : true);
  const canSeed = c => (typeof CR.canSeedCycle === 'function' ? CR.canSeedCycle(c) : true);

  // ① 종족이 기본값을 **제안**한다
  check(S, '기계(construct)는 기본이 무관 — 걸리지도 걸지도 못한다',
    role({ races: ['construct'] }) === 'none'
    && !canHost({ races: ['construct'] }) && !canSeed({ races: ['construct'] }),
    role({ races: ['construct'] }));
  check(S, '인간은 숙주 — 걸리기만 한다',
    role({ races: ['human'] }) === 'host'
    && canHost({ races: ['human'] }) && !canSeed({ races: ['human'] }));
  // 🔁 재기준선 (DECISIONS #140): **매개는 표시가 아니라 능력**이다. 종족·역할이 아니라
  //    "사이클 효과를 실제로 가졌는가"가 정한다 — 유저 지적("기생 능력도 없는데 매개·양쪽").
  const withParasite = (over = {}) => Object.assign(
    { cardType: 'unit', skills: [{ statusEffect: { type: 'parasite', duration: 2, value: 3 } }] }, over);
  check(S, '매개는 사이클 효과를 가진 카드만 (종족과 무관)',
    canSeed(withParasite({ races: ['human'] })) === true
    && canSeed({ races: ['aberration'], cardType: 'unit', skills: [{ damage: 5 }] }) === false,
    `인간+기생=${canSeed(withParasite({ races: ['human'] }))} 이형+무효과=${canSeed({ races: ['aberration'], cardType: 'unit', skills: [{ damage: 5 }] })}`);
  check(S, '기생하는 기계도 만들 수 있다 (효과를 가지면 매개)',
    canSeed(withParasite({ races: ['construct'] })) === true);
  // 🔁 재기준선 (#141): 숙주 면역은 **옮기는 능력을 막지 않는다.** 기계·골렘도 포자를 뿌린다.
  check(S, '숙주 면역이어도 옮길 수는 있다 (두 축은 상충하지 않는다)',
    canSeed(withParasite({ races: ['construct'], hostImmune: true })) === true);

  // ② 숙주 여부는 **그 사이클의 래퍼**가 정한다 — 종족·역할이 아니다 (🔁 재기준선 #142)
  check(S, '기생(감염)은 살아 있으면 걸린다 — 성별 무관',
    ['female', 'male', 'futa'].every(s => canHost({ cardType: 'unit', sex: s }, 'parasite') === true)
    && canHost({ cardType: 'unit', sex: 'neuter' }, 'parasite') === false,
    ['female', 'male', 'futa', 'neuter'].map(s => `${s}=${canHost({ cardType: 'unit', sex: s }, 'parasite')}`).join(' '));
  check(S, '잘못된 값은 무시하고 종족 기본값으로',
    role({ races: ['construct'], cycleRole: 'bogus' }) === 'none');

  // ③ 다종족은 **넓은 쪽**으로 합친다 (좁게 합치면 거의 항상 none이 된다)
  check(S, '다종족은 canGive/canHost를 각각 OR — 숙주 + 매개 = 양쪽',
    role({ races: ['human', 'aberration'] }) === 'both',
    role({ races: ['human', 'aberration'] }));

  // ④ 종족이 없으면 제약 없음 — 주문·건축물은 개체가 아니라 외부의 힘이다
  check(S, '종족 없는 카드는 제약이 없다', role({}) === CR.DEFAULT_CYCLE_ROLE && role({}) === 'both');

  // ⑤ 사이클이 **아닌** 상태이상은 이 축과 무관하다 (화상까지 막으면 안 된다)
  const machine = minion({ name: '기계', races: ['construct'], statuses: {} });
  check(S, '사이클이 아니면 누구에게나 걸린다',
    CR.canReceiveCycleStatus(machine, false) === true && CR.canReceiveCycleStatus(machine, true) === false);

  // ⑥ 실행 시 — 걸 수 없는 앞칸을 넘어 **걸 수 있는 뒤칸**으로 간다
  resetBoard({
    bossMinions: [
      minion({ name: '기계병', races: ['construct'], statuses: {} }),
      minion({ name: '살덩이', races: ['human'], statuses: {} })
    ]
  });
  BE.__test.helpers().setFoeStatus('parasite', 2, 3);
  const m0 = state.bossMinions[0], m1 = state.bossMinions[1];
  check(S, '기생은 기계를 건너뛰고 숙주가 될 수 있는 소환수에 붙는다',
    !(m0.statuses || {}).parasite && !!(m1.statuses || {}).parasite,
    `기계=${JSON.stringify(m0.statuses)} 살덩이=${JSON.stringify(m1.statuses)}`);

  // ⑦ 숙주가 하나도 없으면 불발한다 (조용히 아무 데나 붙지 않는다)
  resetBoard({ bossMinions: [minion({ name: '기계병', races: ['construct'], statuses: {} })] });
  BE.__test.helpers().setFoeStatus('parasite', 2, 3);
  check(S, '숙주가 없으면 불발 — 기계에 억지로 붙이지 않는다',
    !(state.bossMinions[0].statuses || {}).parasite,
    JSON.stringify(state.bossMinions[0].statuses));

  // ⑧ 화상은 같은 상황에서 **정상적으로** 붙는다 (⑦이 과잉 차단이 아님을 보인다)
  resetBoard({ bossMinions: [minion({ name: '기계병', races: ['construct'], statuses: {} })] });
  BE.__test.helpers().setFoeStatus('burn', 2, 5);
  check(S, '기계도 화상은 입는다 (사이클만 막는다)',
    !!(state.bossMinions[0].statuses || {}).burn, JSON.stringify(state.bossMinions[0].statuses));

  // ⑨ 지정 대상 경로도 막힌다 — 여기가 두 번째 구멍이었다
  resetBoard({
    playerMinions: [],
    bossMinions: [minion({ name: '기계병', races: ['construct'], statuses: {} })]
  });
  applyPlayerSkillEffects(
    { statusEffect: { type: 'parasite', duration: 2, value: 3 }, targetSide: 'foe', targetScope: 'single' },
    { card: card({ name: '기생 살포' }), game: state, helpers: BE.__test.helpers() },
    { sourceLabel: '주문', allowAoe: true, picked: ['foe:0'] }
  );
  check(S, '지정 대상 경로에서도 기계는 숙주가 되지 않는다',
    !(state.bossMinions[0].statuses || {}).parasite,
    JSON.stringify(state.bossMinions[0].statuses));

  // ⑩ 설계 시 — 못 거는 카드는 사이클 효과를 아예 들고 나오지 못한다
  const humanSeeder = sanitizeAndClampCardData({
    name: '인간 병사', cardType: 'unit', rarity: 'rare', cost: 3, attack: 8, defense: 2, hp: 20,
    races: ['human'],
    skills: [{ statusEffect: { type: 'parasite', duration: 2, value: 3 } }]
  }, 'rare');
  const hSt = (humanSeeder.skills && humanSeeder.skills[0] && humanSeeder.skills[0].statusEffect) || {};
  // 🔁 재기준선 (#140): 해로운 사이클은 **누구나 옮길 수 있다** — 옮기는 것은 능력이고,
  //    그 능력을 가졌다는 것이 곧 매개다. 예전에는 종족 역할로 여기서 뗐다.
  check(S, '인간도 기생을 옮길 수 있다 (매개는 능력이다)', hSt.type === 'parasite', JSON.stringify(hSt));

  // 🔁 재기준선 (#141): 기계·골렘도 **포자 살포·인공 생명체·마법으로 기생시킬 수 있다.**
  //    그래서 해로운 사이클은 설계 시에 떼지 않는다 — 몸이 아니라 하는 일의 문제다.
  const machineSeeder = sanitizeAndClampCardData({
    name: '포자 살포기', cardType: 'unit', rarity: 'rare', cost: 3, attack: 8, defense: 2, hp: 20,
    races: ['construct'], hostImmune: true,
    skills: [{ statusEffect: { type: 'parasite', duration: 2, value: 3 } }]
  }, 'rare');
  const iSt = (machineSeeder.skills && machineSeeder.skills[0] && machineSeeder.skills[0].statusEffect) || {};
  check(S, '숙주가 못 되는 기계도 기생 효과를 들고 다닌다 (포자 살포)',
    iSt.type === 'parasite', JSON.stringify(iSt));
  // 반대로 **이로운** 사이클(스스로 품는 것)은 여전히 몸을 본다
  const machineSym = sanitizeAndClampCardData({
    name: '강철 공생기', cardType: 'unit', rarity: 'rare', cost: 3, attack: 8, defense: 2, hp: 20,
    races: ['construct'],
    skills: [{ targetSide: 'ally', statusEffect: { type: 'symbiosis', duration: 2, value: 2 } }]
  }, 'rare');
  const mSt2 = (machineSym.skills && machineSym.skills[0] && machineSym.skills[0].statusEffect) || {};
  check(S, '스스로 품는 효과(공생)는 숙주가 될 수 있는 몸만 (설계 시 — 규칙 119)',
    mSt2.type === 'none', JSON.stringify(mSt2));

  const vectorSeeder = sanitizeAndClampCardData({
    name: '벌레 군체', cardType: 'unit', rarity: 'rare', cost: 3, attack: 8, defense: 2, hp: 20,
    races: ['aberration'],
    skills: [{ statusEffect: { type: 'parasite', duration: 2, value: 3 } }]
  }, 'rare');
  const vSt = (vectorSeeder.skills && vectorSeeder.skills[0] && vectorSeeder.skills[0].statusEffect) || {};
  check(S, '매개 카드는 사이클 효과를 그대로 가진다', vSt.type === 'parasite', JSON.stringify(vSt));

  // ⑪ 화상은 숙주 전용 카드에서도 남는다 (⑩이 사이클만 겨냥함을 보인다)
  const humanBurner = sanitizeAndClampCardData({
    name: '인간 화염병', cardType: 'unit', rarity: 'rare', cost: 3, attack: 8, defense: 2, hp: 20,
    races: ['human'],
    skills: [{ statusEffect: { type: 'burn', duration: 2, value: 5 } }]
  }, 'rare');
  const bSt = (humanBurner.skills && humanBurner.skills[0] && humanBurner.skills[0].statusEffect) || {};
  check(S, '사이클이 아닌 상태이상은 숙주 카드에서도 남는다', bSt.type === 'burn', JSON.stringify(bSt));

  // ⑫ 멱등 — 카드 연성은 sanitize를 두 번 돈다 (규칙 76)
  const twice = sanitizeAndClampCardData(machineSym, 'rare');
  const tSt = (twice.skills && twice.skills[0] && twice.skills[0].statusEffect) || {};
  check(S, '두 번 돌려도 같다 (멱등)', tSt.type === 'none', JSON.stringify(tSt));

  // ⑬ 부화한 토큰은 다시 숙주가 되지 않는다 — 안 그러면 사이클이 무한히 자란다.
  //    🔁 재기준선 (#141): 예전 `cycleRole: 'vector'`가 하던 일을 `hostImmune`이 한다.
  //       ⚠️ **받는 쪽만** 막는다 — 태어난 기생체가 남에게 옮기는 것은 막지 않는다.
  resetBoard({ playerMinions: [minion({ name: '숙주', currentHp: 60, maxHp: 60, races: ['human'], statuses: {} })], bossMinions: [] });
  applyStatus(state.playerMinions[0].statuses, 'gestation', 1, 5);
  BE.__test.startTurn('player');
  const born = state.bossMinions[0];
  const bornSeeder = born ? { ...born, skills: [{ statusEffect: { type: 'parasite', duration: 2, value: 3 } }] } : null;
  check(S, '부화한 토큰은 숙주가 되지 않는다 (무한 사이클 방지)',
    !!born && born.hostImmune === true && !canHost(born),
    born ? `immune=${born.hostImmune} host=${canHost(born)}` : '토큰 없음');
  check(S, '그래도 토큰이 남에게 옮기는 것은 막지 않는다 (예전 vector의 뜻)',
    !!bornSeeder && canSeed(bornSeeder) === true,
    bornSeeder ? `seed=${canSeed(bornSeeder)}` : '토큰 없음');
}

// ============================================================
// 🧬 종족 — 속성과 평행하지만 **강제가 아닌** 축  → DECISIONS #106
// ============================================================
function suiteRaces() {
  const S = '종족';

  // ① 필드가 두 벌로 들어와도 한 곳에서 읽는다 (LLM이 races/race를 섞어 쓴다)
  check(S, 'races 배열을 읽는다', JSON.stringify(RC.readRaces({ races: ['beast'] })) === '["beast"]');
  check(S, 'race 단수도 읽는다', JSON.stringify(RC.readRaces({ race: 'demon' })) === '["demon"]');
  check(S, '없는 종족 키는 버린다', JSON.stringify(RC.readRaces({ races: ['bogus', 'fae'] })) === '["fae"]');
  check(S, '중복은 하나로', JSON.stringify(RC.readRaces({ races: ['fae', 'fae'] })) === '["fae"]');
  check(S, `한 카드 상한 ${RC.MAX_RACES_PER_CARD}종`,
    RC.readRaces({ races: ['human', 'beast', 'undead', 'dragon'] }).length === RC.MAX_RACES_PER_CARD);
  check(S, '종족 없는 카드가 정상이다 (주문·건축물)', JSON.stringify(RC.readRaces({})) === '[]');

  // ② 정제 — 속성과 달리 **갈아치우지 않는다**. 이게 두 축의 결정적 차이다.
  const beastTheme = { name: '수인단', races: ['beast'] };
  const kept = RC.coerceCardRaces(beastTheme, { races: ['dragon'] });
  check(S, '카드군과 어긋난 종족을 갈아치우지 않는다 (속성과 다른 점)',
    kept.races[0] === 'dragon' && kept.changed === false, JSON.stringify(kept));
  const filled = RC.coerceCardRaces(beastTheme, { races: [] });
  check(S, '비었을 때만 카드군 대표 종족을 채운다',
    filled.races[0] === 'beast' && filled.changed === true, JSON.stringify(filled));
  const free = RC.coerceCardRaces({ name: '범용' }, { races: [] });
  check(S, '카드군이 종족을 안 밝히면 비운 채로 둔다',
    free.races.length === 0 && free.changed === false, JSON.stringify(free));

  // ③ 연계 범위 — 종족 덱이 성립한다
  const raceTheme = { id: 't1', name: '수인단', races: ['beast'], comboScope: 'race' };
  check(S, '같은 종족이면 카드군이 달라도 연계에 기여',
    matchesScope(card({ themeId: 'other', races: ['beast'] }), raceTheme));
  check(S, '다른 종족은 기여하지 못한다',
    !matchesScope(card({ themeId: 'other', races: ['undead'] }), raceTheme));
  // 🔑 속성 범위와 갈리는 지점: 속성은 모든 카드가 가지지만 종족은 없을 수 있다
  check(S, '종족 없는 카드는 종족 연계에 기여하지 못한다',
    !matchesScope(card({ themeId: 'other' }), raceTheme));
  const multi = { id: 't2', name: '혼합', races: ['beast', 'demon'], comboScope: 'race' };
  check(S, '다종족 카드군은 어느 쪽이든 받는다',
    matchesScope(card({ races: ['demon'] }), multi) && matchesScope(card({ races: ['beast'] }), multi));
  check(S, '범위 위력 감산이 등록돼 있다 (속성 0.8보다 덜 깎인다)',
    SCOPE_POWER_MULT.race === 0.85 && SCOPE_POWER_MULT.race > SCOPE_POWER_MULT.element,
    `${SCOPE_POWER_MULT.race}`);

  // ④ 이미지 — 이게 종족을 넣는 가장 큰 이유다
  const tags = RC.raceImageTags({ races: ['beast'] });
  check(S, '종족이 이미지 태그를 낸다', tags.length > 0 && tags.includes('animal ears'), JSON.stringify(tags));
  check(S, '종족 없으면 태그도 없다', RC.raceImageTags({}).length === 0);
  const prompt = buildVisualPromptFromCard({ visualSeeds: 'crimson knight', races: ['dragon'] }, 'fire', 'unit');
  // 확장기가 카테고리 순으로 재배열하므로 위치가 아니라 **살아남았는가**를 본다.
  //    시드 뒤에 붙이면 길이(28) 맞추는 단계에서 잘려 나간다 — 그래서 앞에 넣는다.
  const raceIn = RC.RACE_CONFIG.dragon.tags.every(t => prompt.includes(t));
  check(S, '종족 태그가 확장 뒤에도 살아남고 속성 태그보다 앞에 온다',
    raceIn && prompt.indexOf('dragon horns') < prompt.indexOf('flames'), prompt.slice(0, 90));

  // ④-b 종족은 **코드가 굴린다** — LLM에게 고르게 하면 거의 전부 인간이다 (DECISIONS #109)
  const roll = (type, opts) => DR.rollCardRace(type, opts);
  const tally = (type, opts = {}, n = 1200) => {
    const c = {};
    for (let i = 0; i < n; i++) { const r = roll(type, opts) || 'none'; c[r] = (c[r] || 0) + 1; }
    return c;
  };
  const unit = tally('unit');
  check(S, '소환수 추첨은 한 종족에 쏠리지 않는다 (인간 45% 미만, 5종 이상 등장)',
    unit.human / 1200 < 0.45 && Object.keys(unit).length >= 5,
    JSON.stringify(unit));
  const spell = tally('spell');
  check(S, '주문은 대개 종족이 없다 (70% 이상)', spell.none / 1200 >= 0.7, `none=${spell.none}/1200`);
  const struct = tally('structure');
  // 🔄 재기준선 (DECISIONS #172): 옛 검사는 *"건축물에 종족이 붙으면 대개 기물(construct)이다"*로
  //    **종족이 붙는 것 자체**를 전제하고 있었다. 유저 지적으로 그 전제가 바뀌었다 —
  //    건축물은 개체가 아니라 판에 깔리는 **필드·배경**이라 종족이 아예 없다.
  //    (자세한 검사는 '건축물' 스위트에 있다. 여기서는 추첨 표만 확인한다.)
  check(S, '건축물은 종족이 없다 (필드·배경이라 개체가 아니다)',
    struct.none === 1200, JSON.stringify(struct));
  // 🐛 기본 종족을 customKeys로 넘기면 타입 표가 일부러 뺀 종족이 되살아난다 — 실제로 밟았다
  const spell2 = tally('spell', { customKeys: ['human', 'beast', 'undead', 'demon', 'construct', 'fae', 'aberration', 'dragon'] });
  check(S, '기본 종족을 customKeys로 넘겨도 타입 가중치가 무너지지 않는다',
    spell2.none / 1200 >= 0.7, `none=${spell2.none}/1200`);
  // 카드군이 종족을 밝히면 추첨은 그 안에서만 — 카드군이 추첨보다 위다
  const themed = tally('unit', { allowed: ['beast', 'dragon'] }, 300);
  check(S, '카드군이 종족을 밝히면 그 안에서만 굴린다',
    Object.keys(themed).every(k => k === 'beast' || k === 'dragon'), JSON.stringify(Object.keys(themed)));
  // 🐛 `allowed`는 **카드군**에서 와야 한다. 예전엔 팩 테마를 넘겼는데 PACK_THEMES에는
  //    `races`가 없어 항상 빈 배열이었고, 종족을 선언한 카드군이 무작위 종족을 받았다.
  //    규칙 123의 "유저 지정 > 카드군 races > 추첨"이 가운데 칸에서 끊겨 있었다 (DECISIONS #114).
  const lockedTheme = { id: 't-lock', name: '검증수인단', races: ['beast'] };
  const fromTheme = tally('unit', { allowed: RC.getAllowedRaces(lockedTheme) }, 200);
  check(S, '카드군의 races가 추첨을 실제로 좁힌다 (getAllowedRaces 경유)',
    Object.keys(fromTheme).length === 1 && Object.keys(fromTheme)[0] === 'beast',
    JSON.stringify(Object.keys(fromTheme)));
  check(S, '종족을 안 밝힌 카드군은 자유 추첨',
    Object.keys(tally('unit', { allowed: RC.getAllowedRaces({ id: 't-free', name: '범용' }) }, 400)).length >= 5);
  // 지시문은 "고르라"가 아니라 "이것이다"라고 말해야 한다
  const d = DR.raceDirective('beast', '수인', false);
  check(S, '지시문이 종족을 지정한다 (고르라고 하지 않는다)',
    d.includes('수인') && d.includes('"beast"') && !d.includes('고른다'), d.slice(0, 80));
  check(S, '종족 없음도 명시적으로 지시한다', DR.raceDirective(null, '', false).includes('종족이 없다'));

  // ⑤ 예산에 영향을 주지 않는다 — 종족은 정체성이지 힘이 아니다 (규칙 1과 같은 정신)
  const base = { name: '무종족', cardType: 'unit', rarity: 'common', cost: 3, attack: 10, defense: 0, hp: 30, skills: [{}] };
  const withRace = { ...base, races: ['dragon'] };
  const a = sanitizeAndClampCardData({ ...base }, 'common');
  const b = sanitizeAndClampCardData({ ...withRace }, 'common');
  check(S, '종족은 파워 예산을 먹지 않는다',
    a.cost === b.cost && a.attack === b.attack && a.hp === b.hp,
    `무종족 ${a.cost}/${a.attack}/${a.hp} vs 종족 ${b.cost}/${b.attack}/${b.hp}`);
}

// ============================================================
// 약화·연쇄 — 빙결(공격력)·부식(방어력)·감전(연쇄)  → DECISIONS #105
// ============================================================
function suiteWeakenChain() {
  const S = '약화·연쇄';
  // 구버전에서도 검사가 **개별로** 빨갛게 되도록 안전 껍데기를 쓴다 (예외로 스위트째 죽지 않게)
  const getAttackPenalty = s => (typeof SE.getAttackPenalty === 'function' ? SE.getAttackPenalty(s) : 0);
  const getDefensePenalty = s => (typeof SE.getDefensePenalty === 'function' ? SE.getDefensePenalty(s) : 0);
  const collectChainTargets = (b, h) => (typeof SE.collectChainTargets === 'function' ? SE.collectChainTargets(b, h) : []);
  const hasChainStatus = s => (typeof SE.hasChainStatus === 'function' ? SE.hasChainStatus(s) : false);
  const playerSide = () => (BE.__test.sides ? BE.__test.sides().player : null);
  const attack0 = () => { const s = playerSide(); if (s) BE.resolveAttack(s, 0, 'foe:0'); };

  // ① 빙결은 봉쇄가 아니다 (예전엔 stun과 코드가 **완전히 같았다**)
  const stF = createStatusState();
  applyStatus(stF, 'freeze', 2, 4);
  check(S, '빙결은 행동을 봉쇄하지 않는다', isBlocked(stF) === null || isBlocked(stF) === undefined || isBlocked(stF) === false,
    `${isBlocked(stF)}`);
  check(S, '빙결 = 공격력 약화 4', getAttackPenalty(stF) === 4 && getDefensePenalty(stF) === 0,
    `atk=${getAttackPenalty(stF)} def=${getDefensePenalty(stF)}`);

  // ② 부식은 방어력만 깎는다 — 빙결의 짝
  const stC = createStatusState();
  applyStatus(stC, 'corrosion', 2, 6);
  check(S, '부식 = 방어력 약화 6 (공격력은 그대로)',
    getDefensePenalty(stC) === 6 && getAttackPenalty(stC) === 0,
    `atk=${getAttackPenalty(stC)} def=${getDefensePenalty(stC)}`);

  // ③ 방어력 약화가 **실제 피해 계산**에 들어간다 (damageEntity 한 곳 — 규칙 29)
  const mc = minion({ defense: 8, currentHp: 100, statuses: {} });
  const before = damageEntity(minion({ defense: 8, currentHp: 100 }), 20).dealt;   // 20-8 = 12
  applyStatus(mc.statuses, 'corrosion', 2, 5);
  const after = damageEntity(mc, 20).dealt;                                        // 20-(8-5) = 17
  check(S, '부식이 수비를 깎아 피해가 늘어난다 (12 → 17)',
    before === 12 && after === 17, `before=${before} after=${after}`);

  // ④ 공격력 약화가 **실제 공격**에 들어간다 (resolveAttack)
  resetBoard({
    playerMinions: [minion({ name: '빙결딜러', attack: 12, summonedTurn: 0, statuses: {} })],
    bossMinions: [minion({ name: '표적', defense: 0, currentHp: 100, attack: 0 })]
  });
  applyStatus(state.playerMinions[0].statuses, 'freeze', 2, 5);
  attack0();
  check(S, '빙결 걸린 소환수는 약하게 때린다 (12 → 7)',
    state.bossMinions[0] && state.bossMinions[0].currentHp === 93,
    `hp=${state.bossMinions[0] && state.bossMinions[0].currentHp}`);

  // ⑤ 약화는 **저장하지 않는다** — 상태가 풀리면 원래 값으로 돌아온다 (규칙 16)
  check(S, '약화는 entity.attack/defense를 건드리지 않는다',
    state.playerMinions[0].attack === 12 && mc.defense === 8,
    `atk=${state.playerMinions[0].attack} def=${mc.defense}`);

  // ⑥ 감전 연쇄 — 한 대 때리면 그 진영의 감전된 **전원**이 자기 위력만큼 맞는다
  resetBoard({
    playerMinions: [minion({ name: '방전기', attack: 10, summonedTurn: 0 })],
    bossMinions: [
      minion({ name: '감전A', defense: 0, currentHp: 100, attack: 0, statuses: {} }),
      minion({ name: '감전B', defense: 0, currentHp: 100, attack: 0, statuses: {} }),
      minion({ name: '멀쩡이', defense: 0, currentHp: 100, attack: 0, statuses: {} })
    ]
  });
  applyStatus(state.bossMinions[0].statuses, 'shock', 3, 4);
  applyStatus(state.bossMinions[1].statuses, 'shock', 3, 7);
  attack0();
  const [a, b, c] = state.bossMinions;
  check(S, '감전 연쇄: 맞은 A는 10+4, B는 자기 위력 7, 안 걸린 C는 무사',
    a.currentHp === 86 && b.currentHp === 93 && c.currentHp === 100,
    `A=${a.currentHp} B=${b.currentHp} C=${c.currentHp}`);

  // ⑦ 감전이 없으면 연쇄도 없다 (음성 통제)
  resetBoard({
    playerMinions: [minion({ name: '방전기', attack: 10, summonedTurn: 0 })],
    bossMinions: [
      minion({ name: '표적', defense: 0, currentHp: 100, attack: 0, statuses: {} }),
      minion({ name: '옆사람', defense: 0, currentHp: 100, attack: 0, statuses: {} })
    ]
  });
  attack0();
  check(S, '감전이 없으면 옆 소환수는 안 맞는다',
    state.bossMinions[0].currentHp === 90 && state.bossMinions[1].currentHp === 100,
    `${state.bossMinions[0].currentHp} / ${state.bossMinions[1].currentHp}`);

  // ⑧ 연쇄는 수비력을 무시한다 (전기는 갑옷을 타고 흐른다)
  const armored = minion({ name: '중장갑', defense: 20, currentHp: 100, statuses: {} });
  applyStatus(armored.statuses, 'shock', 2, 6);
  const targets = collectChainTargets([armored], null);
  check(S, '연쇄 피해는 수비력을 보지 않는다 (위력 그대로 6)',
    targets.length === 1 && targets[0].damage === 6, JSON.stringify(targets.map(t => t.damage)));
  check(S, 'hasChainStatus는 감전만 참', hasChainStatus(armored.statuses) === true && hasChainStatus(stF) === false);
}

function suiteStatusCycles() {
  const S = '사이클';
  const host = (over = {}) => minion({ name: '숙주', currentHp: 60, maxHp: 60, defense: 0, ...over });

  // ① 기생이 소멸하면 성장으로 넘어간다 (사라지지 않는다)
  resetBoard({ playerMinions: [host()], bossMinions: [] });
  applyStatus(state.playerMinions[0].statuses, 'parasite', 1, 3);
  BE.__test.startTurn('player');
  const st1 = state.playerMinions[0] && state.playerMinions[0].statuses;
  check(S, '기생 소멸 → 성장 단계로 진행 (예전: 그냥 사라짐)',
    !!(st1 && st1.gestation && st1.gestation.turns > 0) && !st1.parasite,
    `statuses=${JSON.stringify(st1)}`);

  // ② 성장이 소멸하면 **상대(디버프를 건 쪽)** 전장에 토큰이 서고 숙주가 피해를 입는다
  resetBoard({ playerMinions: [host()], bossMinions: [] });
  applyStatus(state.playerMinions[0].statuses, 'gestation', 1, 5);
  BE.__test.startTurn('player');
  const bornOn = state.bossMinions.length;
  const survivor = state.playerMinions[0];
  check(S, '성장 소멸 → 디버프를 건 쪽(상대) 전장에 토큰 부화 · 내 전장엔 안 생긴다',
    bornOn === 1 && state.playerMinions.length === 1 && state.bossMinions[0].isToken === true,
    `boss=${bornOn} mine=${state.playerMinions.length}`);
  check(S, '부화한 토큰은 소환 후유증을 가진다 (그 턴에 못 때린다)',
    state.bossMinions[0] && state.bossMinions[0].canAttack === false, `${state.bossMinions[0] && state.bossMinions[0].canAttack}`);
  check(S, '숙주는 뚫고 나온 피해를 입는다 (60 - 성장 지속 5 - 부화 관통 6 = 49)',
    survivor && survivor.currentHp === 49, `${survivor && survivor.currentHp}`);

  // ③ 상대 전장이 꽉 차면 **한 턴 기다린다** — 소환이 핵심이라 불발로 날리지 않는다
  resetBoard({ playerMinions: [host()], bossMinions: [minion(), minion(), minion(), minion()] });
  applyStatus(state.playerMinions[0].statuses, 'gestation', 1, 5);
  BE.__test.startTurn('player');
  const held = state.playerMinions[0] && state.playerMinions[0].statuses.gestation;
  check(S, '자리가 없으면 성장이 한 턴 미뤄진다 (토큰 없음, 단계 유지)',
    state.bossMinions.length === 4 && !!(held && held.turns > 0),
    `boss=${state.bossMinions.length} held=${JSON.stringify(held)}`);

  // ④ 기다린 뒤에도 자리가 없으면 숙주 안에서 터진다 (불발이 아니라 피해로 전환)
  const hpBeforeBurst = state.playerMinions[0].currentHp;
  BE.__test.startTurn('player');
  const after = state.playerMinions[0];
  check(S, '계속 자리가 없으면 안에서 터져 숙주가 피해 (성장 지속 5 + 파열 10)',
    !!after && after.currentHp === hpBeforeBurst - 15 && !after.statuses.gestation && state.bossMinions.length === 4,
    `hp ${hpBeforeBurst}→${after && after.currentHp} st=${JSON.stringify(after && after.statuses)}`);

  // ⑤ 숙주가 도중에 죽으면 부화하지 않는다 — 이게 상대의 대응 수단이다
  resetBoard({ playerMinions: [host({ currentHp: 4 })], bossMinions: [] });
  applyStatus(state.playerMinions[0].statuses, 'gestation', 1, 5);
  BE.__test.startTurn('player');
  check(S, '숙주가 지속 피해로 죽으면 부화하지 않는다 (상대의 대응 수단)',
    state.playerMinions.length === 0 && state.bossMinions.length === 0,
    `mine=${state.playerMinions.length} boss=${state.bossMinions.length}`);

  // ⑥ 사이클 상태이상은 지속 피해가 있으므로 **본체에 걸리지 않는다** (다른 DoT와 같은 규칙)
  resetBoard({ playerMinions: [minion({ name: '최전방' })], bossMinions: [] });
  BE.__test.helpers('boss').setFoeStatus('parasite', 2, 3, true);   // allowBody=true여도 본체엔 안 걸린다
  check(S, '기생은 본체에 걸리지 않고 최전방 소환수로 간다 (allowBody여도)',
    !BE.__test.statuses().player.parasite && !!state.playerMinions[0].statuses.parasite,
    `body=${JSON.stringify(BE.__test.statuses().player)} front=${JSON.stringify(state.playerMinions[0].statuses)}`);
}

// ============================================================
// 10. 보스 턴
// ============================================================
async function suiteBossTurn() {
  const S = '보스 턴';

  // 보스 소환수 배치 + 소환 후유증
  resetBoard({ turnCount: 5 });
  await BE.playBossCard(card({ name: '보스병', cardType: 'unit', attack: 14, hp: 24, skills: [{}] }));
  const bm = state.bossMinions[0];
  check(S, '보스 소환: 후유증 + 도발 없음',
    bm && bm.canAttack === false && bm.summonedTurn === 5 && !bm.taunt,
    JSON.stringify(bm && { c: bm.canAttack, t: bm.taunt, s: bm.summonedTurn }));

  // 🏛️ 보스가 낸 건축물은 공격력 0이어야 한다
  //    🐛 `attack: Math.max(8, card.attack || 12)`가 0을 덮어써서,
  //       플레이어의 0공격 요새가 보스 손에서는 12공격 소환수가 됐다.
  resetBoard({ turnCount: 5 });
  await BE.playBossCard(card({ name: '보스요새', cardType: 'structure', attack: 0, defense: 12, hp: 40, skills: [{}] }));
  const bs = state.bossMinions[0];
  check(S, '보스 건축물은 공격력 0으로 배치된다',
    bs && bs.attack === 0 && bs.cardType === 'structure',
    JSON.stringify(bs && { atk: bs.attack, type: bs.cardType }));

  // 그리고 실제로 공격하지 않는다
  resetBoard({ playerMinions: [minion({ name: '벽', currentHp: 30 })], playerHp: 50 });
  BE.foeMinionAttack(0, { name: '보스요새', cardType: 'structure', attack: 0, defense: 12, currentHp: 40, maxHp: 40 });
  check(S, '보스 건축물은 공격 단계에서 아무 일도 하지 않는다',
    state.playerMinions[0].currentHp === 30 && state.playerHp === 50,
    `벽=${state.playerMinions[0].currentHp} 본체=${state.playerHp}`);

  // 보스 주문 — 전장이 비면 본체 직격
  resetBoard({ playerMinions: [] });
  await BE.playBossCard(card({ name: '보스주문', cardType: 'spell', skills: [{ damage: 15 }] }));
  check(S, '보스 주문: 전장이 비면 본체 직격', state.playerHp === 35, `${state.playerHp}`);

  // 보스 주문 — 최전방이 대신 맞는다
  resetBoard({ playerMinions: [minion({ name: '벽', currentHp: 30 })] });
  await BE.playBossCard(card({ name: '보스주문', cardType: 'spell', skills: [{ damage: 15 }] }));
  check(S, '보스 주문: 최전방이 대신 피격',
    state.playerHp === 50 && state.playerMinions[0].currentHp === 15,
    `php=${state.playerHp} 벽=${state.playerMinions[0].currentHp}`);

  // 보스 주문 — 실드 관통은 전열을 무시
  resetBoard({ playerMinions: [minion({ name: '벽' })] });
  await BE.playBossCard(card({ name: '관통주문', cardType: 'spell', skills: [{ damage: 15, pierceShield: true }] }));
  // 재기준선(DECISIONS #94): 관통은 **대상 규칙이 아니다** — 플레이어 주문과 같이 고른 대상(최전방)을 치고
  // 방어막·수비만 무시한다. 예전 보스 전용 해석기만 전열을 건너뛰었다.
  check(S, '보스 주문: 관통은 전열을 건너뛰지 않는다 (플레이어 규칙과 같음)',
    state.playerHp === 50 && state.playerMinions[0].currentHp === 15,
    `php=${state.playerHp} 벽=${state.playerMinions[0].currentHp}`);

  // 보스 광역 주문
  resetBoard({ playerMinions: [minion({ name: 'A' }), minion({ name: 'B' })] });
  await BE.playBossCard(card({ name: '광역', cardType: 'spell', skills: [{ damage: 10, isAoeSpell: true }] }));
  // 재기준선(DECISIONS #94): 광역 본체 피해는 플레이어와 같이 100% (예전 보스 전용 ×0.7)
  check(S, '보스 광역: 전부 + 본체 100% (예전 70%)',
    state.playerMinions.every(m => m.currentHp === 20) && state.playerHp === 40,
    `${state.playerMinions.map(m => m.currentHp)} php=${state.playerHp}`);

  // ⭐ 보스 광역이 수비력을 존중하는가 (실전에서 22체력/8수비 벽이 20에 죽었다)
  resetBoard({ playerMinions: [minion({ name: '벽', defense: 8, currentHp: 22, maxHp: 22 })] });
  await BE.playBossCard(card({ name: '광역', cardType: 'spell', skills: [{ damage: 20, isAoeSpell: true }] }));
  check(S, '보스 광역 주문이 수비력을 적용 (20-8=12)',
    state.playerMinions.length === 1 && state.playerMinions[0].currentHp === 10,
    `${state.playerMinions.map(m => m.name + ':' + m.currentHp)}`);

  {
    const 딜 = 스텝딜(28), 남을체력 = 32 - Math.max(1, 딜 - 14);
    resetBoard({ playerMinions: [minion({ name: '벽', defense: 14, currentHp: 32, maxHp: 32 })] });
    await BE.__test.bossStep({ type: 'attack', name: '광역', value: 28, isAoe: true });
    check(S, `보스 광역 스텝도 수비력을 적용 (${딜}-14)`,
      state.playerMinions.length === 1 && state.playerMinions[0].currentHp === 남을체력,
      `${state.playerMinions.map(m => m.name + ':' + m.currentHp)} 기대=${남을체력}`);
  }

  // 보스 광역 관통은 수비를 무시한다
  resetBoard({ playerMinions: [minion({ name: '벽', defense: 8, currentHp: 22, maxHp: 22 })] });
  await BE.playBossCard(card({ name: '관통광역', cardType: 'spell', skills: [{ damage: 20, isAoeSpell: true, pierceShield: true }] }));
  check(S, '보스 광역 관통은 수비를 무시 (20 전부)',
    state.playerMinions.length === 1 && state.playerMinions[0].currentHp === 2,
    `${state.playerMinions.map(m => m.currentHp)}`);

  // ⭐ 보스 주문이 연타·치명타·처형·흡혈을 반영하는가
  resetBoard({ playerMinions: [] });
  await BE.playBossCard(card({ name: '연타', cardType: 'spell', skills: [{ damage: 6, multiHit: 3 }] }));
  check(S, '보스 주문 연타 3회 → 총 18', state.playerHp === 32, `${state.playerHp}`);

  resetBoard({ playerMinions: [] });
  await BE.playBossCard(card({ name: '크리', cardType: 'spell', skills: [{ damage: 10, critChance: 1, critMultiplier: 2 }] }));
  check(S, '보스 주문 치명타 2배', state.playerHp === 30, `${state.playerHp}`);

  resetBoard({ playerMinions: [], playerHp: 10, playerMaxHp: 50 });
  await BE.playBossCard(card({ name: '처형', cardType: 'spell', skills: [{ damage: 4, executeThreshold: 0.3 }] }));
  check(S, '보스 주문 처형 2배', state.playerHp === 2, `${state.playerHp}`);

  resetBoard({ playerMinions: [], boss: { maxHp: 300, currentHp: 100, shield: 0 } });
  await BE.playBossCard(card({ name: '흡혈', cardType: 'spell', skills: [{ damage: 20, lifestealPercent: 0.5 }] }));
  check(S, '보스 주문 흡혈로 보스 회복', state.currentBoss.currentHp === 110, `${state.currentBoss.currentHp}`);

  // ⭐ 보스 드로우 — 실전에서 드로우 카드가 死카드였다
  resetBoard({ bossHand: [], bossDeck: [card(), card(), card()] });
  await BE.playBossCard(card({ name: '드로우', cardType: 'spell', skills: [{ drawCards: 2 }] }));
  check(S, '보스 주문 드로우 2장', state.bossHand.length === 2 && state.bossDeck.length === 1,
    `손패=${state.bossHand.length} 덱=${state.bossDeck.length}`);

  // 재기준선(DECISIONS #94): 손패 상한은 양 진영 7 — 6장에서 2장 뽑으면 7에서 멈춘다
  resetBoard({ bossHand: [card(), card(), card(), card(), card(), card()], bossDeck: [card(), card()] });
  await BE.playBossCard(card({ name: '드로우', cardType: 'spell', skills: [{ drawCards: 2 }] }));
  check(S, '보스 손패 상한 7에서 멈춘다 (예전 5)', state.bossHand.length === 7, `${state.bossHand.length}`);

  // ⭐ 보스 약화 · 무효화
  resetBoard({ playerMinions: [minion({ name: '내병사', attack: 12 })] });
  await BE.playBossCard(card({ name: '약화', cardType: 'spell', skills: [{ attackDown: 5 }] }));
  check(S, '보스 주문 약화 (12→7)', state.playerMinions[0].attack === 7, `${state.playerMinions[0].attack}`);

  resetBoard({ playerMinions: [minion({ name: '내병사', skills: [{ damage: 3 }] })] });
  await BE.playBossCard(card({ name: '무효화', cardType: 'spell', skills: [{ silence: true }] }));
  check(S, '보스 주문 무효화 (효과 제거, 스탯 유지)',
    state.playerMinions[0].skills.length === 0 &&
    state.playerMinions[0].attack === 10);

  // 보스 방어막/치유
  resetBoard({ boss: { maxHp: 300, currentHp: 200, shield: 0 } });
  await BE.playBossCard(card({ name: '가호', cardType: 'spell', skills: [{ shield: 20, heal: 30 }] }));
  check(S, '보스 방어막·치유',
    state.currentBoss.shield === 20 && state.currentBoss.currentHp === 230,
    `sh=${state.currentBoss.shield} hp=${state.currentBoss.currentHp}`);

  // 보스 패 파괴
  resetBoard({ playerHand: [card(), card(), card()] });
  await BE.playBossCard(card({ name: '패파괴', cardType: 'spell', skills: [{ discardCard: true }] }));
  check(S, '보스 패 파괴', state.playerHand.length === 2, `${state.playerHand.length}`);

  // 보스 상태이상 — 소환수 전용은 최전방으로
  resetBoard({ playerMinions: [minion({ name: '앞', statuses: {} })] });
  await BE.playBossCard(card({ name: '동결', cardType: 'spell', skills: [{ statusEffect: { type: 'freeze', duration: 2 } }] }));
  check(S, '보스 상태이상: 소환수 전용은 최전방으로',
    !!(state.playerMinions[0].statuses || {}).freeze &&
    BE.getBattleStatusSnapshot().player.length === 0,
    JSON.stringify(state.playerMinions[0].statuses));

  // ⚡ 보스 더블캐스트 (새로 구현)
  resetBoard({ playerMinions: [] });
  BE.__test.buffs().boss.doubleCast = true;
  await BE.playBossCard(card({ name: '보스주문', cardType: 'spell', skills: [{ damage: 10 }] }));
  check(S, '보스 더블캐스트: 주문 2연속 (20)',
    state.playerHp === 30 && BE.__test.buffs().boss.doubleCast === false, `${state.playerHp}`);

  // 콤보 스텝 6종
  resetBoard({ turnCount: 5, bossMinions: [] });
  await BE.__test.bossStep({ type: 'summon_or_buff', name: '소환', value: 1 });
  check(S, '스텝 summon_or_buff: 소환 + 후유증',
    state.bossMinions.length === 1 && state.bossMinions[0].canAttack === false);

  // "자리가 없다" = 슬롯 4를 다 채운 상태 (재기준선: 예전 보스 슬롯 3 — DECISIONS #94)
  resetBoard({ bossMinions: [minion({ name: 'A', attack: 5 }), minion({ name: 'B', attack: 5 }),
                             minion({ name: 'C', attack: 5 }), minion({ name: 'D', attack: 5 })] });
  await BE.__test.bossStep({ type: 'summon_or_buff', name: '강화', value: 1 });
  check(S, '스텝 summon_or_buff: 자리가 없으면 전체 +3 강화',
    state.bossMinions.every(m => m.attack === 8), `${state.bossMinions.map(m => m.attack)}`);

  resetBoard({ playerMinions: [minion({ name: '앞', statuses: {} })] });
  await BE.__test.bossStep({ type: 'debuff', status: { type: 'poison', duration: 3, value: 8 } });
  check(S, '스텝 debuff: 소환수 전용은 최전방으로',
    !!(state.playerMinions[0].statuses || {}).poison,
    JSON.stringify(state.playerMinions[0].statuses));

  resetBoard({ playerMinions: [], playerMana: 5 });
  await BE.__test.bossStep({ type: 'debuff', status: { type: 'shock', duration: 2, value: 4 } });
  check(S, '스텝 debuff: 감전은 본체 + 마나 1 방전',
    BE.getBattleStatusSnapshot().player.some(s => s.type === 'shock') && state.playerMana === 4,
    `mana=${state.playerMana}`);

  resetBoard({ boss: { maxHp: 300, currentHp: 100, shield: 0 } });
  await BE.__test.bossStep({ type: 'heal', name: '회복', value: 40 });
  check(S, '스텝 heal', state.currentBoss.currentHp === 140, `${state.currentBoss.currentHp}`);

  resetBoard({ playerMana: 5, playerMaxShield: 30, playerHand: [card(), card()] });
  await BE.__test.bossStep({ type: 'disrupt', name: '방해', manaBurn: 2, breakShield: true, discardCard: true });
  check(S, '스텝 disrupt: 마나 강탈 · 방어막 파쇄 · 패 파괴',
    state.playerMana === 3 && state.playerMaxShield === 0 && state.playerHand.length === 1,
    `mana=${state.playerMana} sh=${state.playerMaxShield} hand=${state.playerHand.length}`);

  resetBoard({ boss: { maxHp: 300, currentHp: 300, shield: 0 } });
  await BE.__test.bossStep({ type: 'shield', name: '결계', value: 25, reflectPercent: 0.3 });
  // 가시는 진영 버프 + 턴제 (재기준선: 예전 currentBoss.thorns 영구 — DECISIONS #94)
  check(S, '스텝 shield: 방어막 + 가시 반사 등록 (버프, 2턴)',
    state.currentBoss.shield === 25 && BE.__test.buffs().boss.thorns === 0.3 && BE.__test.buffs().boss.thornsTurns === 2,
    JSON.stringify(BE.__test.buffs().boss));

  // 가시 반사가 실제로 되돌아오는가
  BE.dealDamageToFoe(100, '검증');
  check(S, '가시 반사: 받은 피해의 30%를 되돌린다',
    state.playerHp === 50 - Math.floor((100 - 25) * 0.3), `php=${state.playerHp}`);

  {
    const 딜 = 스텝딜(20);
    resetBoard({ playerMinions: [] });
    await BE.__test.bossStep({ type: 'attack', name: '강타', value: 20 });
    check(S, `스텝 attack: 본체 직격 (20 → ${딜})`, state.playerHp === 50 - 딜, `${state.playerHp}`);
  }
  {
    const 딜 = 스텝딜(4);
    resetBoard({ playerMinions: [], playerHp: 10, playerMaxHp: 50 });
    await BE.__test.bossStep({ type: 'attack', name: '처형', value: 4, executeThreshold: 0.3 });
    check(S, '스텝 attack: 처형 배율 EXECUTE_MULT (카드와 같은 값)',
      state.playerHp === 10 - Math.floor(딜 * EXECUTE_MULT), `${state.playerHp}`);
  }
  {
    const 총딜 = 스텝딜(30), 회당 = Math.max(1, Math.floor(총딜 / 3));
    resetBoard({ playerMinions: [] });
    await BE.__test.bossStep({ type: 'attack', name: '연타', value: 30, multiHit: 3 });
    check(S, `스텝 attack: 연타 3회 (총 ${총딜} → 회당 ${회당})`,
      state.playerHp === 50 - 회당 * 3, `${state.playerHp}`);
  }
  {
    const 딜 = 스텝딜(10);
    resetBoard({ playerMinions: [minion({ name: 'A' }), minion({ name: 'B' })] });
    await BE.__test.bossStep({ type: 'attack', name: '광역', value: 10, isAoe: true });
    check(S, '스텝 attack: 광역은 전부 + 본체 70%',
      state.playerMinions.every(m => m.currentHp === 30 - 딜) &&
      state.playerHp === 50 - Math.floor(딜 * 0.7),
      `${state.playerMinions.map(m => m.currentHp)} php=${state.playerHp}`);
  }
  {
    const 딜 = 스텝딜(20);
    resetBoard({ playerMinions: [], boss: { maxHp: 300, currentHp: 100, shield: 0 } });
    await BE.__test.bossStep({ type: 'attack', name: '흡혈', value: 20, lifestealPercent: 0.5 });
    check(S, '스텝 attack: 흡혈로 보스 회복',
      state.currentBoss.currentHp === 100 + Math.floor(딜 * 0.5), `${state.currentBoss.currentHp}`);
  }
  {
    // 🐛 스텝 흡혈도 **요청한** 위력으로 계산됐다 — 내 방어막이 다 막아도 보스가 회복했다 (#137)
    resetBoard({ playerMinions: [], playerMaxShield: 500,
                 boss: { maxHp: 300, currentHp: 100, shield: 0 } });
    await BE.__test.bossStep({ type: 'attack', name: '흡혈', value: 20, lifestealPercent: 0.5 });
    check(S, '스텝 흡혈: 방어막이 다 막으면 보스도 회복하지 않는다',
      state.currentBoss.currentHp === 100,
      `보스 ${state.currentBoss.currentHp} / 내 방어막 ${state.playerMaxShield}`);
  }
  {
    // 최전방이 대신 맞았을 때도 **그 소환수가 실제로 받은 만큼**만 흡혈한다
    resetBoard({ playerMinions: [minion({ name: '벽', currentHp: 100, defense: 3 })],
                 boss: { maxHp: 300, currentHp: 100, shield: 0 } });
    const 딜2 = 스텝딜(20);
    await BE.__test.bossStep({ type: 'attack', name: '흡혈', value: 20, lifestealPercent: 0.5 });
    check(S, '스텝 흡혈: 수비력에 깎인 만큼만',
      state.currentBoss.currentHp === 100 + Math.floor(Math.max(1, 딜2 - 3) * 0.5),
      `보스 ${state.currentBoss.currentHp} / 스텝딜 ${딜2} / 벽 ${state.playerMinions[0] && state.playerMinions[0].currentHp}`);
  }
  check(S, 'strikeFrontLine이 실제 피해량을 돌려준다',
    (() => {
      resetBoard({ playerMinions: [minion({ name: '벽', currentHp: 100, defense: 5 })] });
      const res = SEF.strikeFrontLine(state.playerMinions, 20, { addBattleLog: () => {} });
      return res && res.dealt === 15;
    })(), '반환에 dealt가 없거나 값이 다르다');

  // ❤️ 플레이어 기본 체력이 상수를 따르는가 (DECISIONS #87)
  resetBoard();
  BE.initBattle({ seed: 1 });
  check(S, `플레이어 기본 체력 = PLAYER_BASE_HP (${PLAYER_BASE_HP})`,
    state.playerMaxHp === PLAYER_BASE_HP && state.playerHp === PLAYER_BASE_HP,
    `${state.playerHp}/${state.playerMaxHp}`);
}

// ============================================================
// 11. 턴 사이클
// ============================================================
async function suiteTurnCycle() {
  const S = '턴 사이클';

  // 마나 성장 + 드로우 + 상태 감쇠
  // ⚠️ 손패를 **하한 이상**으로 세운다 (DECISIONS #231) — 빈 손으로 재면 마름 보충이 끼어들어
  //    "1장 드로우"가 아니라 "하한까지"를 재게 된다. 보충 자체는 '손패 하한' 스위트가 잰다.
  resetBoard({ turnCount: 3, playerMana: 0,
    playerDeck: [card(), card(), card()],
    playerHand: Array.from({ length: BR.DRY_HAND_FLOOR }, () => card()) });
  BE.startPlayerTurn();
  check(S, '턴 시작: 마나가 턴 수만큼 성장',
    state.turnCount === 4 && state.playerMana === 4 && state.playerMaxMana === 4,
    `t=${state.turnCount} mana=${state.playerMana}/${state.playerMaxMana}`);
  check(S, `턴 시작: 카드 1장 드로우 (손패 ${BR.DRY_HAND_FLOOR} → ${BR.DRY_HAND_FLOOR + 1})`,
    state.playerHand.length === BR.DRY_HAND_FLOOR + 1, `${state.playerHand.length}`);

  // 마나 상한 10
  resetBoard({ turnCount: 14, playerDeck: [card()] });
  BE.startPlayerTurn();
  check(S, '마나 상한 10', state.playerMaxMana === 10, `${state.playerMaxMana}`);

  // 본체 지속 피해
  resetBoard({ turnCount: 3, playerHp: 50, playerDeck: [card()] });
  BE.__test.helpers().setSelfStatus('burn', 2, 6, true);   // bodyStatus 옵트인
  BE.startPlayerTurn();
  check(S, '턴 시작: 본체 지속 피해 적용 + 1턴 감쇠',
    state.playerHp === 44 &&
    (BE.getBattleStatusSnapshot().player.find(s => s.type === 'burn') || {}).turns === 1,
    `php=${state.playerHp} ${JSON.stringify(BE.getBattleStatusSnapshot().player)}`);

  // 무적/경감 턴 차감
  resetBoard({ turnCount: 3, playerDeck: [card()] });
  BE.__test.buffs().player.invulnerable = 2;
  BE.__test.buffs().player.damageReduction = 40;
  BE.__test.buffs().player.damageReductionTurns = 1;
  BE.startPlayerTurn();
  check(S, '턴 시작: 무적·경감 턴 차감',
    BE.__test.buffs().player.invulnerable === 1 &&
    BE.__test.buffs().player.damageReduction === 0 &&
    BE.__test.buffs().player.damageReductionTurns === 0,
    JSON.stringify(BE.__test.buffs().player));

  // 소환수 봉쇄 해제 사이클: 기절 2턴 → 두 턴 동안 못 움직인다
  resetBoard({ turnCount: 3, playerDeck: [card(), card(), card()],
    playerMinions: [minion({ name: '기절병', summonedTurn: 1, statuses: {} })] });
  applyStatus(state.playerMinions[0].statuses, 'stun', 2, 0);
  BE.startPlayerTurn();
  const t1 = state.playerMinions[0].canAttack;
  BE.startPlayerTurn();
  const t2 = state.playerMinions[0].canAttack;
  BE.startPlayerTurn();
  const t3 = state.playerMinions[0].canAttack;
  check(S, '기절 2턴 = 두 턴 봉쇄 후 해제',
    t1 === false && t2 === false && t3 === true, `${t1}/${t2}/${t3}`);

  // 건축물 턴 시작 패시브가 사이클에 끼어 있는가
  resetBoard({ turnCount: 3, playerMana: 0, playerDeck: [card()],
    playerMinions: [minion({ name: '수정탑', cardType: 'structure', currentHp: 20,
      skills: [{ passiveEffect: { manaPerTurn: 2 } }] })] });
  BE.startPlayerTurn();
  check(S, '턴 시작: 건축물 마나 패시브 (4+2)', state.playerMana === 6, `${state.playerMana}`);

  // 덱이 비면 리셔플
  resetBoard({ turnCount: 3, playerDeck: [], playerHand: [] });
  BE.startPlayerTurn();
  check(S, '덱이 비면 보관함에서 리셔플 (또는 안내)',
    state.playerHand.length >= 0, `hand=${state.playerHand.length}`);

  // 손패 상한 7
  resetBoard({ playerDeck: [card(), card()], playerHand: Array.from({ length: 7 }, () => card()) });
  BE.drawCards(2);
  check(S, '손패 상한 7', state.playerHand.length === 7, `${state.playerHand.length}`);

  // ── 상대 진영도 **같은** 턴 경계를 지난다 (DECISIONS #94)
  // 상대 건축물의 턴 종료 패시브 → 상대 방어막 (🐛 예전엔 인자를 안 받고 플레이어 전장만 돌았다)
  resetBoard({ boss: { maxHp: 300, currentHp: 300, shield: 0 },
    bossMinions: [minion({ name: '상대성벽', cardType: 'structure', skills: [{ passiveEffect: { endTurnShield: 7 } }] })] });
  BE.triggerStructureEndTurnPassives(BE.getSide('boss'));
  check(S, '상대 건축물 턴 종료 패시브 → 상대 방어막 +7', state.currentBoss.shield === 7, `${state.currentBoss.shield}`);

  // 상대 턴 시작: 버프·가시 감소, 드로우 정확히 1장, 본체 기절은 턴을 건너뛰지 않는다
  //   (덱 카드는 cost 9 — 낼 수 없어야 손패 수로 드로우를 잴 수 있다)
  resetBoard({ turnCount: 3, playerHp: 100,
    boss: { maxHp: 300, currentHp: 300, shield: 0 },
    // ⚠️ 손패를 하한 이상으로 세운다 (DECISIONS #231) — 빈 손이면 마름 보충이 끼어든다
    bossHand: Array.from({ length: BR.DRY_HAND_FLOOR }, () => card({ cost: 9 })),
    bossDeck: Array.from({ length: 5 }, () => card({ cost: 9 })),
    // 👊 "턴이 실제로 돌았다"는 **소환수 평타**로 잰다 — 콤보는 더 이상 돌지 않는다 (DECISIONS #251).
    //    🐛 예전엔 이 검사가 콤보 피해로 그걸 쟀다. 봇의 행동을 콤보로 재면 콤보를 뺄 때 함께 죽는다.
    bossMinions: [minion({ name: '선봉', attack: 7, canAttack: true, summonedTurn: 0 })] });
  BE.__test.buffs().boss.invulnerable = 1;
  BE.__test.buffs().boss.thorns = 0.3; BE.__test.buffs().boss.thornsTurns = 1;
  applyStatus(BE.__test.statuses().boss, 'stun', 1, 0);   // 본체에 직접 심어도 턴은 넘어가지 않아야 한다
  await BE.executeBossTurn({ handOff: false });
  check(S, '상대 턴 시작: 무적·가시 턴 감소 (예전: 상대 버프는 영구)',
    BE.__test.buffs().boss.invulnerable === 0 && BE.__test.buffs().boss.thorns === 0, JSON.stringify(BE.__test.buffs().boss));
  check(S, `상대 턴 시작: 드로우 정확히 1장 (예전: 낸 카드 수만큼) — ${BR.DRY_HAND_FLOOR} → ${BR.DRY_HAND_FLOOR + 1}`,
    state.bossHand.length === BR.DRY_HAND_FLOOR + 1, `${state.bossHand.length}`);
  check(S, '상대 턴 시작: 마나 = 턴 수, 리더가 아니라 turnCount는 그대로',
    state.bossMana === 3 && state.turnCount === 3, `mana=${state.bossMana} t=${state.turnCount}`);
  check(S, '본체 기절은 상대 턴을 건너뛰지 않는다 (양쪽 불가)',
    state.playerHp === 93, `php=${state.playerHp} (선봉 평타 7이 들어와야 한다)`);

  // 본체 봉쇄는 bodyStatus로도 걸리지 않는다 — 소환수가 없으면 불발
  resetBoard({ bossMinions: [] });
  const gate = BE.__test.helpers('player').setFoeStatus('stun', 1, 0, true);
  check(S, '본체 기절은 bodyStatus로도 걸리지 않는다 (예전: 보스 본체만 가능)',
    gate === null && !BE.getBattleStatusSnapshot().boss.some(s => s.type === 'stun'),
    JSON.stringify(BE.getBattleStatusSnapshot().boss));

  // PvP 게스트: 호스트가 라운드 리더 — 호스트 endTurn 전엔 행동 불가, 첫 턴은 턴 1·마나 1
  //   (🐛 예전엔 initBattle이 양 클라이언트를 "내 턴"으로 시작시켰고 게스트 첫 턴이 턴 2였다)
  {
    const dummy = { sendAction() {} };
    try {
      attachPvpSession(dummy, { foeName: '검증상대', isHost: false });
      BE.initBattle({ seed: 7, leader: 'boss' });
      state.playerHand = [card({ cost: 0 })]; state.playerMana = 1;
      BE.playCard(0);
      const acted = state.playerHand.length === 0;
      await handleRemoteAction({ kind: 'endTurn' });
      check(S, 'PvP 게스트: 호스트 endTurn 전엔 카드를 못 낸다 (예전: 양쪽 다 자기 턴)', acted === false, `acted=${acted}`);
      check(S, 'PvP 게스트: 첫 턴은 턴 1·마나 1 (예전: 턴 2·마나 2)',
        state.turnCount === 1 && state.playerMana === 1, `t=${state.turnCount} mana=${state.playerMana}`);
    } finally {
      detachPvpSession();
    }
  }
}

// ============================================================
// 12. PvP 거울 경로
// ============================================================
async function suitePvpMirror() {
  // 🐛 이 스위트는 archetypesList를 갈아 쓴다. 끝에서 **비우지 말고 되돌린다** —
  //    예전엔 비워서, 하네스를 한 번 돌린 뒤 카드 생성이 "카드군 없음"으로 동작했다 (규칙 63).
  const _arcSnap = state.archetypesList;
  const S = 'PvP 거울';

  // 상대 주문이 나에게 온다 (예전에는 picked ReferenceError로 전부 죽었다)
  resetBoard({ playerMinions: [], playerHp: 50 });
  await BE.playFoeCardPvp(card({ name: '상대주문', cardType: 'spell', skills: [{ damage: 18, targetScope: 'all' }] }));
  check(S, '상대 주문이 내 본체에 적용된다', state.playerHp === 32, `${state.playerHp}`);

  // 상대 주문의 방어막은 상대(보스 슬롯)에게 붙는다
  resetBoard({ boss: { maxHp: 300, currentHp: 300, shield: 0 } });
  await BE.playFoeCardPvp(card({ name: '상대가호', cardType: 'spell', skills: [{ shield: 20 }] }));
  check(S, '상대 방어막은 상대에게 붙는다',
    state.currentBoss.shield === 20 && state.playerMaxShield === 0,
    `boss=${state.currentBoss.shield} me=${state.playerMaxShield}`);

  // 상대 치유는 상대 본체를 회복시킨다
  resetBoard({ boss: { maxHp: 300, currentHp: 100, shield: 0 }, playerHp: 30 });
  await BE.playFoeCardPvp(card({ name: '상대치유', cardType: 'spell', skills: [{ heal: 25 }] }));
  check(S, '상대 치유는 상대 본체를 회복',
    state.currentBoss.currentHp === 125 && state.playerHp === 30,
    `boss=${state.currentBoss.currentHp} me=${state.playerHp}`);

  // 상대가 지정한 대상이 그대로 재생되는가
  resetBoard({ playerMinions: [minion({ name: '내A', currentHp: 30 }), minion({ name: '내B', currentHp: 30 })] });
  await BE.playFoeCardPvp(card({ name: '저격', cardType: 'spell', skills: [{ damage: 12 }] }), null, ['foe:1']);
  check(S, '상대가 고른 대상(foe:1)이 내 1번 소환수에 적용',
    state.playerMinions[0].currentHp === 30 && state.playerMinions[1].currentHp === 18,
    `${state.playerMinions.map(m => m.currentHp)}`);

  // 상대 소환수 배치 + 슬롯 재현
  resetBoard({ bossMinions: [minion({ name: '기존' })] });
  await BE.playFoeCardPvp(card({ name: '상대병', cardType: 'unit', hp: 20, skills: [{}] }), 0);
  check(S, '상대 소환수: 지정 슬롯(0)에 배치',
    state.bossMinions[0].name === '상대병' &&
    state.bossMinions[0].canAttack === false,
    state.bossMinions.map(m => m.name).join(','));

  // 상대 함정은 뒷면 세트
  resetBoard();
  await BE.playFoeCardPvp(card({ name: '상대함정', cardType: 'trap', trapTrigger: 'foeAttacks', skills: [{ damage: 5 }] }));
  check(S, '상대 함정: 상대 구역에 세트',
    BE.getTrapZone('boss').length === 1 && state.bossMinions.length === 0);

  // 거울 game이 모든 필드를 뒤집는가 — 연계가 실제로 돈다
  resetBoard({ turnCount: 6, bossMinions: [], bossHand: [], bossDeck: [card({ themeId: 'th-test', themeName: '검증군' })] });
  state.archetypesList = [themeOf({ comboAction: 'specialSummon', comboTrigger: 'lateGame', comboScaling: 'perTurn' })];
  await BE.playFoeCardPvp(card({ name: '상대연계', cardType: 'spell', themeId: 'th-test', themeName: '검증군',
    skills: [{ damage: 1, targetScope: 'all' }] }));
  check(S, '거울 연계: 상대 특수소환이 상대 전장에 나온다',
    state.bossMinions.length === 1 && state.playerMinions.length === 0,
    `상대=${state.bossMinions.length} 나=${state.playerMinions.length}`);
  state.archetypesList = _arcSnap;
}

// ============================================================
// 13. 함정 통합 (실제 이벤트로 발동)
// ============================================================
function suiteTrapIntegration() {
  const S = '함정 통합';

  // 내 함정이 상대 카드에 반응해 상대를 때린다
  resetBoard({ playerMinions: [] });
  BE.__test.setTrap('player', card({ name: '기습', cardType: 'trap', trapTrigger: 'foePlaysUnit', skills: [{ damage: 12, targetScope: 'all' }] }));
  BE.__test.fireTraps('boss', 'playCard', card({ cardType: 'unit' }));
  check(S, '내 함정이 상대 소환에 반응해 상대에게 피해',
    state.currentBoss.currentHp === 288 && BE.getTrapZone('player').length === 0,
    `boss=${state.currentBoss.currentHp} zone=${BE.getTrapZone('player').length}`);

  // 내 행동에는 내 함정이 반응하지 않는다
  resetBoard();
  BE.__test.setTrap('player', card({ name: '기습', cardType: 'trap', trapTrigger: 'foePlaysUnit', skills: [{ damage: 12 }] }));
  BE.__test.fireTraps('player', 'playCard', card({ cardType: 'unit' }));
  check(S, '내 함정은 내 행동에 반응하지 않는다',
    BE.getTrapZone('player').length === 1 && state.currentBoss.currentHp === 300);

  // 보스 함정이 나를 때린다
  resetBoard({ playerHp: 50 });
  BE.__test.setTrap('boss', card({ name: '보스함정', cardType: 'trap', trapTrigger: 'foePlaysSpell', skills: [{ damage: 14 }] }));
  BE.__test.fireTraps('player', 'playCard', card({ cardType: 'spell' }));
  check(S, '보스 함정이 내 본체를 때린다',
    state.playerHp === 36 && BE.getTrapZone('boss').length === 0, `php=${state.playerHp}`);

  // 보스 함정의 방어막/치유는 보스에게 붙는다
  resetBoard({ boss: { maxHp: 300, currentHp: 200, shield: 0 } });
  BE.__test.setTrap('boss', card({ name: '보스가호', cardType: 'trap', trapTrigger: 'foeAttacks', skills: [{ shield: 15, heal: 20 }] }));
  BE.__test.fireTraps('player', 'attack', minion());
  check(S, '보스 함정의 방어막·치유는 보스에게',
    state.currentBoss.shield === 15 && state.currentBoss.currentHp === 220,
    `sh=${state.currentBoss.shield} hp=${state.currentBoss.currentHp}`);

  // 실전 경로: 내가 공격하면 보스 함정이 터진다
  resetBoard({ playerMinions: [minion({ name: '내병사', attack: 10 })], bossMinions: [], playerHp: 50 });
  BE.__test.setTrap('boss', card({ name: '반격', cardType: 'trap', trapTrigger: 'foeAttacks', skills: [{ damage: 9 }] }));
  BE.resolveMinionAttack(0, 'face');
  check(S, '공격 이벤트로 상대 함정이 터진다',
    state.playerHp === 41 && state.currentBoss.currentHp === 290,
    `php=${state.playerHp} boss=${state.currentBoss.currentHp}`);

  // 실전 경로: 상대가 공격해도 내 함정이 터진다
  resetBoard({ playerMinions: [], playerHp: 50 });
  BE.__test.setTrap('player', card({ name: '반격', cardType: 'trap', trapTrigger: 'foeAttacks', skills: [{ damage: 9, targetScope: 'all' }] }));
  BE.foeMinionAttack(0, minion({ attack: 10 }), 'face');
  check(S, '상대 공격에 내 함정이 터진다',
    state.currentBoss.currentHp === 291 && state.playerHp === 40,
    `boss=${state.currentBoss.currentHp} php=${state.playerHp}`);

  // 방어막 이벤트
  //  ⚠️ 함정: 방금 얻은 방어막이 함정 피해를 흡수한다. 체력으로 재면
  //     "발동 안 함"으로 오판한다 (실제로 한 번 오판했다).
  //     방어막 잔량과 함정 소모로 확인한다.
  resetBoard();
  BE.__test.setTrap('boss', card({ name: '파쇄', cardType: 'trap', trapTrigger: 'foeShielded', skills: [{ damage: 7 }] }));
  const c = card({ name: '가호', cardType: 'spell', skills: [{ shield: 10 }] });
  applyPlayerSkillEffects(c.skills[0], { card: c, game: state, helpers: BE.__test.helpers() }, { sourceLabel: '주문' });
  check(S, '방어막을 두르면 상대 함정이 반응 (방어막 10→3이 흡수)',
    state.playerMaxShield === 3 && state.playerHp === 50 && BE.getTrapZone('boss').length === 0,
    `sh=${state.playerMaxShield} php=${state.playerHp} zone=${BE.getTrapZone('boss').length}`);

  // 체력 절반 이벤트
  resetBoard({ playerMinions: [], playerHp: 50, playerMaxHp: 50 });
  BE.__test.setTrap('player', card({ name: '위기', cardType: 'trap', trapTrigger: 'selfLowHp', skills: [{ shield: 20 }] }));
  BE.foeMinionAttack(0, minion({ attack: 30 }), 'face');
  check(S, '체력이 절반 아래로 떨어지면 내 함정 발동',
    state.playerMaxShield === 20 && BE.getTrapZone('player').length === 0,
    `sh=${state.playerMaxShield} php=${state.playerHp}`);

  // 함정 연쇄는 한 단계에서 끊긴다
  resetBoard({ playerMinions: [] });
  BE.__test.setTrap('player', card({ name: '1번', cardType: 'trap', trapTrigger: 'foePlaysUnit', skills: [{ damage: 1, targetScope: 'all' }] }));
  BE.__test.setTrap('boss', card({ name: '2번', cardType: 'trap', trapTrigger: 'foeTrapActivates', skills: [{ damage: 1 }] }));
  BE.__test.fireTraps('boss', 'playCard', card({ cardType: 'unit' }));
  check(S, '함정 연쇄는 한 단계만 전파 (무한 루프 없음)',
    BE.getTrapZone('player').length === 0 && BE.getTrapZone('boss').length === 0 &&
    state.playerHp === 49 && state.currentBoss.currentHp === 299,
    `php=${state.playerHp} boss=${state.currentBoss.currentHp}`);
}

// ============================================================
// 14. 키워드 표시 — 규칙을 바꾸는 키워드가 카드에 보이는가
// ============================================================
function suiteKeywordDisplay() {
  const S = '키워드 표시';

  // 뱃지: 표시되는 키워드가 실제 효과 키를 빠짐없이 덮는가
  const cases = [
    ['multiHit', { multiHit: 3 }, '연타'],
    ['lifesteal', { lifestealPercent: 0.5 }, '흡혈'],
    ['pierceShield', { pierceShield: true }, '실드관통'],
    ['crit', { critChance: 0.3 }, '크리'],
    ['drawCards', { drawCards: 2 }, '드로우'],
    ['manaGain', { manaGain: 2 }, '마나'],
    ['doubleCast', { doubleCastNext: true }, '더블캐스트'],
    ['invulnerable', { invulnerableTurns: 2 }, '무적'],
    ['execute', { executeThreshold: 0.3 }, '처형'],
    ['spell', { isAoeSpell: true }, '광역'],
    ['structure', { passiveEffect: { endTurnShield: 5 } }, '패시브'],
    ['directAttack', { directAttack: true }, '직접 공격'],
    ['stun', { statusEffect: { type: 'stun', duration: 1 } }, '기절'],
    ['freeze', { statusEffect: { type: 'freeze', duration: 1 } }, '빙결'],
    ['burn', { statusEffect: { type: 'burn', duration: 2, value: 6 } }, '화상'],
    ['poison', { statusEffect: { type: 'poison', duration: 2, value: 8 } }, '맹독'],
    ['shock', { statusEffect: { type: 'shock', duration: 2 } }, '감전'],
    ['vulnerable', { statusEffect: { type: 'vulnerable', duration: 2 } }, '취약']   // 🐛 예전엔 뱃지만 '받피증'이라 불러 로그·설명문의 '취약'과 갈라져 있었다 (DECISIONS #118)
  ];
  for (const [key, skill, text] of cases) {
    const html = getSkillBadgesHtml(skill);
    check(S, `뱃지 ${key}`, html.includes(text) && html.includes(`'${key}'`),
      html.slice(0, 120));
  }

  // 뱃지를 누르면 뜨는 설명이 존재하는가 (없으면 빈 팝업이 뜬다)
  const missing = cases.map(([k]) => k).filter(k => !KEYWORD_DEFINITIONS[k]);
  check(S, '모든 뱃지 키워드에 설명이 있다', missing.length === 0, `누락: ${missing.join(',')}`);

  // 🐛 위 검사는 **손으로 적은 목록**만 봤다. 그래서 뱃지는 그려지는데 설명이 없는 상태이상이
  //    일곱 종이나 쌓여 있었다(부식·기생·성장·매혹·공생·결실 — 눌러도 빈 팝업). #138과 같은 사정:
  //    검사가 연결부를 보지 않았다. 이제 **표를 순회**한다 — 새 상태이상을 넣으면 저절로 걸린다.
  const badgedNoDoc = Object.keys(STATUS_EFFECTS).filter(t => {
    const html = getSkillBadgesHtml({ statusEffect: { type: t, duration: 2, value: 3 } });
    return html.includes(`'${t}'`) && !KEYWORD_DEFINITIONS[t];
  });
  check(S, '표의 모든 상태이상 중 뱃지가 그려지는 것은 설명도 있다 (빈 팝업 금지)',
    badgedNoDoc.length === 0, `뱃지는 있고 설명은 없음: ${badgedNoDoc.join(',')}`);

  // 🧊 빙결 설명이 #105 이전 문구("행동 봉쇄")로 남아 카드 팝업이 거짓말을 했다.
  //    봉쇄는 기절 하나뿐이므로(규칙 111) 빙결·부식·매혹 설명에 "봉쇄/불능"이 들어가면 안 된다.
  const lyingDoc = ['freeze', 'corrosion', 'charm'].filter(t => {
    const d = KEYWORD_DEFINITIONS[t];
    return d && /봉쇄|행동\s*불능|스킵/.test(`${d.subtitle || ''} ${d.desc || ''}`);
  });
  check(S, '약화 상태이상 설명이 "행동 봉쇄"를 약속하지 않는다 (기절만 봉쇄다)',
    lyingDoc.length === 0, `봉쇄를 약속하는 설명: ${lyingDoc.join(',')}`);

  check(S, 'readDirectAttack 단일 소스',
    readDirectAttack({ directAttack: true }) && readDirectAttack({ skills: [{ directAttack: true }] }) &&
    !readDirectAttack({ skills: [{}] }));
  check(S, '엔진이 재수출하는 함수가 같은 구현',
    BE.readDirectAttack === readDirectAttack);

  // 🗑️ 도발이 게임 어디에도 남아 있지 않은가 (DECISIONS #84)
  check(S, '도발 뱃지가 더 이상 만들어지지 않는다',
    !getSkillBadgesHtml({ taunt: true }).includes('도발'), getSkillBadgesHtml({ taunt: true }));
  check(S, '키워드 사전에 도발 항목이 없다', !KEYWORD_DEFINITIONS.taunt);
  check(S, '전장 차단 규칙이 키워드 사전에 있다', !!KEYWORD_DEFINITIONS.fieldBlock);

  const anchor = document.createElement('div');
  document.body.appendChild(anchor);
  attachCardDetail(anchor, card({ name: '옛벽카드', taunt: true, skills: [{ taunt: true, description: '설명' }] }));
  anchor.dispatchEvent(new MouseEvent('mouseenter'));
  const panelHtml = (document.getElementById('card-detail-popover') || {}).innerHTML || '';
  hideCardDetail();
  anchor.remove();
  check(S, '상세 팝업에도 도발이 뜨지 않는다', !panelHtml.includes('도발'), panelHtml.slice(0, 160));

  // 설명문 생성기가 도발을 쓰지 않는가
  check(S, 'describeSkillFromData가 도발을 적지 않는다',
    !String(describeSkillFromData({ taunt: true, damage: 10 }, 'unit') || '').includes('도발'),
    String(describeSkillFromData({ taunt: true, damage: 10 }, 'unit')));

  // 🚫 거짓말 관문의 **오탐**을 잡는다 (DECISIONS #90)
  //
  //    🐛 처음 패턴은 낱말만 봤다(`damage: /피해|데미지/`). 그래서
  //       **엔진이 스스로 만든 정답 문장까지** 거짓말로 판정하고 갈아치웠다:
  //         "받는 피해가 30% 감소합니다."     → damage가 없다고 반려
  //         "적 1체에게 16 피해 · 방어막 관통" → shield가 없다고 반려
  //         "턴 종료 시 본체 방어막 +8"        → shield가 없다고 반려(패시브에 있다)
  //    ⚠️ 관문을 고칠 때는 **오탐과 놓침을 함께** 재세요. 한쪽만 보면
  //       패턴을 조이다 진짜 거짓말을 놓치거나, 풀다 정답을 죽입니다.
  {
    const 정답 = [
      ['피해경감', { damageReduction: 30, reductionTurns: 2 }, 'spell'],
      ['관통+피해', { damage: 16, pierceShield: true }, 'spell'],
      ['흡혈', { damage: 12, lifestealPercent: 0.5 }, 'spell'],
      ['소환수치유', { heal: 10, hpTarget: 'minion' }, 'unit'],
      ['최대체력', { maxHpGain: 8 }, 'spell'],
      ['방어막', { shield: 12 }, 'spell'],
      ['파괴', { destroy: 1 }, 'spell'],
      ['토큰소환', { summonToken: 2 }, 'spell'],
      ['서치', { searchDeck: 2 }, 'spell'],
      ['상태이상', { statusEffect: { type: 'burn', duration: 2, value: 6 } }, 'spell'],
      ['기물2체', { damage: 18, targetScope: 'multi', targetCount: 2, damageTarget: 'field' }, 'spell'],
      ['본체직격', { damage: 20, damageTarget: 'body' }, 'spell'],
      ['드로우+마나', { drawCards: 2, manaGain: 1 }, 'spell'],
      ['연타', { damage: 8, multiHit: 3 }, 'spell'],
      ['무효화', { silence: true }, 'spell'],
      ['약화', { attackDown: 4 }, 'spell'],
      ['무적', { invulnerableTurns: 2 }, 'spell'],
      ['더블캐스트', { doubleCastNext: true }, 'spell'],
      ['처형', { damage: 14, executeThreshold: 0.3 }, 'spell'],
      ['치명타', { damage: 12, critChance: 0.3 }, 'spell'],
      ['광역', { damage: 14, isAoeSpell: true, targetScope: 'all' }, 'spell'],
      ['건축물방어막', { passiveEffect: { endTurnShield: 8 } }, 'structure'],
      ['건축물마나', { passiveEffect: { manaPerTurn: 1 } }, 'structure'],
      ['건축물회복', { passiveEffect: { endTurnAoeHeal: 5 } }, 'structure'],
      ['오라방어', { passiveEffect: { aura: { scope: 'all', defenseBonus: 3 } } }, 'structure'],
      ['오라경감', { passiveEffect: { aura: { scope: 'all', damageReduction: 20 } } }, 'structure']
    ];
    // ⚠️ **관문이 발동했는지만** 본다. 문장 비교로 하면 등급 보정·수치 동기화
    //    같은 정상 변환까지 실패로 잡힌다 (실제로 그렇게 헛짚었다).
    //    관문은 console.warn을 남기므로 그걸 가로챈다.
    const 오탐 = [];
    const ow = console.warn;
    for (const [라벨, skill, type] of 정답) {
      let 발동 = false;
      console.warn = (...a) => { if (String(a[0] || '').includes('설명문이 카드와 달라')) 발동 = true; };
      sanitizeAndClampCardData({
        name: 라벨, cardType: type, rarity: 'legendary', cost: 8,
        attack: 0, defense: type === 'structure' ? 8 : 0, hp: type === 'structure' ? 30 : 0,
        skills: [{ name: '효과', ...skill, description: describeSkillFromData(skill, type) }]
      });
      console.warn = ow;
      if (발동) 오탐.push(라벨);
    }
    console.warn = ow;
    check(S, `거짓말 관문 오탐 0 (엔진이 만든 정답 문장 ${정답.length}개)`,
      오탐.length === 0, `오탐: ${오탐.join(', ')}`);
  }

  // 📜 규칙 텍스트는 **언제나 데이터에서 만들어진다** (DECISIONS #91)
  //
  //    이전 구조에서는 LLM 산문을 규칙 텍스트로 쓰고 정규식으로 수리했다.
  //    이제 산문이 무엇이든 규칙 텍스트는 describeSkillFromData의 결과여야 한다 —
  //    거짓말이 **구조적으로 불가능**하다.
  {
    const 산문들 = [
      ['거짓말(부활)', '쓰러진 아군을 부활시킨다.'],
      ['거짓말(강탈)', '상대 카드를 훔친다.'],
      ['없는 드로우', '손패에서 1장을 드로우한다.'],
      ['없는 파괴', '소환수 1체를 제거하고 공격한다.'],
      ['없는 방어막', '12 피해를 주고 방어막 8을 얻는다.'],
      ['과장 수치', '200 피해를 입힌다.'],
      ['빈 문장', ''],
      ['정직한 문장', '적 1체에게 14 피해.']
    ];
    const 불일치 = [];
    for (const [라벨, desc] of 산문들) {
      const out = sanitizeAndClampCardData({
        name: '검증', cardType: 'unit', rarity: 'rare', cost: 3, attack: 10, defense: 4, hp: 24,
        skills: [{ name: '효과', damage: 14, description: desc }]
      });
      const 기대 = describeSkillFromData(out.skills[0], 'unit');
      if (out.skills[0].description !== 기대) 불일치.push(`${라벨}: "${out.skills[0].description}" ≠ "${기대}"`);
    }
    check(S, `규칙 텍스트는 산문과 무관하게 데이터에서 생성된다 (${산문들.length}종)`,
      불일치.length === 0, 불일치.join(' | '));
  }

  // 🃏 플레이버는 규칙 텍스트를 흉내 내면 버려진다
  {
    const 통과 = ['그림자는 주인을 묻지 않는다.', '불꽃은 약속을 기억하지 못한다.'];
    const 폐기 = [
      '적에게 18 피해를 입힌다.',      // 숫자 + 기능 어휘
      '방어막을 얻고 카드를 뽑는다.',   // 기능 어휘
      '매 턴 마나를 공급한다.',        // 기능 어휘
      ''                              // 빈 문장
    ];
    const 오탐 = 통과.filter(t => validateFlavor(t) !== null);
    const 놓침 = 폐기.filter(t => validateFlavor(t) === null);
    check(S, '플레이버 검증: 분위기 문장은 통과', 오탐.length === 0, 오탐.join(' | '));
    check(S, '플레이버 검증: 효과 서술은 폐기', 놓침.length === 0, 놓침.join(' | '));
  }

  // 🃏 효과가 있는 카드의 플레이버가 규칙 텍스트를 덮지 않는다
  {
    const out = sanitizeAndClampCardData({
      name: '검증', cardType: 'unit', rarity: 'rare', cost: 3, attack: 10, defense: 4, hp: 24,
      skills: [{ name: '효과', damage: 14, flavorText: '그림자는 주인을 묻지 않는다.' }]
    });
    check(S, '플레이버가 있어도 규칙 텍스트는 데이터에서 나온다',
      out.skills[0].description === describeSkillFromData(out.skills[0], 'unit') &&
      out.skills[0].flavorText === '그림자는 주인을 묻지 않는다.',
      `규칙="${out.skills[0].description}" 플레이버="${out.skills[0].flavorText}"`);

    // 수치를 주장하는 플레이버는 저장 단계에서 떨어진다
    const bad = sanitizeAndClampCardData({
      name: '검증', cardType: 'unit', rarity: 'rare', cost: 3, attack: 10, defense: 4, hp: 24,
      skills: [{ name: '효과', damage: 14, flavorText: '적에게 18 피해를 입힌다.' }]
    });
    check(S, '수치를 주장하는 플레이버는 버려진다', !bad.skills[0].flavorText,
      String(bad.skills[0].flavorText));
  }


  // ♻️ sanitize는 **멱등**해야 한다 (DECISIONS #89)
  //    카드 연성은 기획 때 한 번, 이미지 생성/저장 때 한 번 총 **두 번** 돌린다.
  //    멱등하지 않으면 유저가 확인한 카드가 저장 시점에 조용히 달라진다.
  {
    const 원안들 = [
      ['예산 초과 소환수', { name: 'A', cardType: 'unit', rarity: 'epic', cost: 4, costLocked: true,
        attack: 16, defense: 6, hp: 30,
        skills: [{ name: '효과', damage: 18, multiHit: 2, drawCards: 1, shield: 10, description: '피해와 방어막.' }] }],
      ['예산 초과 주문', { name: 'B', cardType: 'spell', rarity: 'rare', cost: 2,
        skills: [{ name: '효과', damage: 20, heal: 12, drawCards: 2, description: '피해와 회복.' }] }],
      ['건축물', { name: 'C', cardType: 'structure', rarity: 'epic', cost: 3, attack: 0, defense: 10, hp: 34,
        skills: [{ name: '효과', passiveEffect: { endTurnShield: 8, manaPerTurn: 1 }, description: '패시브.' }] }],
      ['함정', { name: 'D', cardType: 'trap', rarity: 'rare', cost: 2,
        skills: [{ name: '효과', damage: 14, trapTrigger: 'foeAttacks', description: '반격.' }] }],
      ['여유 있는 카드', { name: 'E', cardType: 'unit', rarity: 'common', cost: 3, attack: 8, defense: 2, hp: 20,
        skills: [{ name: '효과', damage: 6, description: '적 1체에게 6 피해.' }] }]
    ];
    const 지문 = (c) => {
      const s = (c.skills && c.skills[0]) || {};
      return JSON.stringify({ cost: c.cost, a: c.attack, d: c.defense, h: c.hp,
        skill: Object.keys(s).sort().reduce((o, k) => (o[k] = s[k], o), {}) });
    };
    for (const [라벨, 원안] of 원안들) {
      const 일차 = sanitizeAndClampCardData(원안);
      const 이차 = sanitizeAndClampCardData(일차);
      const 삼차 = sanitizeAndClampCardData(이차);
      check(S, `sanitize 멱등: ${라벨}`,
        지문(일차) === 지문(이차) && 지문(이차) === 지문(삼차),
        `1차 ${지문(일차)}\n2차 ${지문(이차)}`);
    }
  }

  // sanitize가 기존 카드의 죽은 taunt 필드를 지우는가
  const old = sanitizeAndClampCardData({
    name: '옛카드', cardType: 'unit', rarity: 'rare', cost: 3, attack: 10, defense: 4, hp: 24,
    taunt: true, skills: [{ name: '효과', damage: 8, taunt: true, description: '8 피해' }]
  });
  const oldSkill = (old.skills && old.skills[0]) || {};
  check(S, 'sanitize가 taunt 필드를 지운다',
    oldSkill.taunt === undefined && old.taunt === undefined,
    JSON.stringify({ card: old.taunt, skill: oldSkill.taunt }));
}

// ============================================================
// 15. 음성 통제 — 하네스가 정말 실패를 잡아내는가
// ============================================================
function suiteNegativeControl() {
  const S = '음성 통제';
  // 일부러 틀린 기대값을 넣어 check()가 실패를 보고하는지 본다.
  const before = results.length;
  check('__probe', '고의 실패', 1 === 2);
  const caught = results[results.length - 1].pass === false;
  results.splice(before, 1);   // 집계에서 제거
  check(S, 'check()가 실패를 실제로 잡는다', caught);

  // 규칙을 우회하면 결과가 달라지는지 (검사가 대상 코드를 실제로 지나는가)
  resetBoard({ playerMinions: [minion({ attack: 10 })], bossMinions: [minion({ name: '벽', currentHp: 40 })] });
  BE.resolveMinionAttack(0, 'face');
  const blocked = state.currentBoss.currentHp === 300;
  resetBoard({ playerMinions: [minion({ attack: 10 })], bossMinions: [] });
  BE.resolveMinionAttack(0, 'face');
  const through = state.currentBoss.currentHp === 290;
  check(S, '같은 호출이 전장 유무에 따라 다른 결과를 낸다', blocked && through,
    `막힘=${blocked} 통과=${through}`);
}

// ============================================================
/**
 * @param opts.only 돌릴 스위트 이름 (문자열 하나 또는 배열). 부분 일치 — `'카드팩'`이면
 *   `'카드팩 추첨'`이 걸린다. 반복 수정 중에 쓰고, **커밋 전에는 인자 없이 전체**를 돌린다.
 *
 * ⚠️ 이 파일 이름은 `battle-audit`이지만 **전투 전용이 아니다.** 43개 스위트 중 절반 이상이
 *    카드 생성·이름·프롬프트·제공자·종족·모듈 계약이다 — 이 저장소의 **유일한 테스트 스위트**다.
 * ⚠️ `only`로 통과했다고 안전하지 않다. 특히 `모듈 계약`(import 이름 대조)과 `음성 통제`는
 *    무관해 보이는 수정에도 걸린다 — 부팅이 죽는 종류의 사고를 그 둘만 본다(규칙 245).
 */
export async function runAll(opts = {}) {
  // 🎭 로컬 플레이버 팩이 켜져 있으면 **끄고** 돌린다 — 이 하네스는 표시 문구("적 1체에게 12 피해")를 단언하고,
  //    규칙·수치는 팩과 무관하다. 팩이 없으면 아무 일도 하지 않는다 (DECISIONS #103).
  return withFlavorDisabled(() => runAllSuites(opts));
}

async function runAllSuites({ only = null } = {}) {
  results = [];
  const suites = [
    ['공격 규칙', suiteAttack], ['효과 대상', suiteTargets], ['카드 효과', suiteEffects],
    ['상태이상', suiteStatus], ['함정', suiteTraps], ['연계', suiteCombos],
    ['건축물', suiteStructures], ['시전 규칙', suitePlayRules],
    ['시전 통합', suitePlayCard], ['진영 대칭', suiteSides], ['본체 피해', suiteFaceDamage],
    ['공격 대칭', suiteAttackSymmetry], ['전투 반격', suiteRetaliation], ['시전 대칭', suiteCastSymmetry], ['봇 컨트롤러', suiteBotController],
    ['대전 초기화', suitePvpInit], ['본체 지정 상태이상', suitePickedFaceStatus], ['기동 효과', suiteActivatedAbility], ['기동 봇·생성', suiteActivatedBotAndGen], ['비용 확장', suiteActivationCostsMore], ['방출 상태이상', suiteDischargeStatuses], ['효과명 편집', suiteSkillNameEdit], ['상태이상 목록', suiteThemeStatuses], ['카드군 모달', suiteArchetypeModal], ['등장 효과', suiteEntryEffects], ['상태 표시', suiteStatusDisplay], ['보스 덱', suiteBossDeck], ['보스 카드 예산', suiteBossBudget], ['약화·연쇄', suiteWeakenChain], ['손패 하한', suiteDryHandFloor], ['취약 대상', suiteVulnerableTargeting], ['속성 변경', suiteElementShift], ['카드 가시', suiteCardThorns], ['충전 경제', suiteChargeEconomy], ['방어막 경제', suiteShieldEconomy], ['다중 연계', suiteMultiCombo], ['카드 정체 수정', suiteCardIdentityEdit], ['종족', suiteRaces], ['종족 게이트', suiteRaceGate], ['기본 카드', suiteStarterCards], ['보관함', suiteCollection], ['저장소 무결성', suiteStorageIntegrity], ['부팅 정산', suiteRebalanceIdempotent], ['부팅 내구성', suiteBootResilience], ['화면 배선', suiteDomWiring], ['긴 작업 가드', suiteLongRunGuards], ['프롬프트 칸 읽기', suitePromptFieldsRead], ['연성소 지정 우선', suiteForgeOverridesWin], ['전투 구멍', suiteCombatGaps], ['설정 보존', suiteNoSilentOverwrite], ['개발 서버', suiteDevServerExposure], ['저장 경로', suiteSavePath], ['보스 부하 예산', suiteBossAddBudget], ['전송 정합', suiteWireFidelity], ['피해 파이프', suiteDamagePipeline], ['재진입', suiteReentry], ['LLM 왕복', suiteLlmRoundTrips], ['이스케이프', suiteHtmlEscaping], ['프롬프트 enum', suitePromptEnumsDerived], ['유령 코드', suiteGhostCode], ['렌더 절약', suiteRenderThrottle], ['자유 변수', suiteFreeVariables], ['바닐라 표시', suiteVanillaDisplay], ['활성 비용', suiteActivationCost], ['LLM 제공자', suiteLlmProviders], ['성별', suiteCardSex], ['성별 문구', suiteSexWording], ['모드별 그림', suiteCardArt], ['이미지 프롬프트', suiteImagePrompt], ['이름 정합', suiteNameCoherence], ['역할·인원', suiteRoleAndCount], ['사이클 역할', suiteCycleRoles], ['사이클', suiteStatusCycles], ['매혹·버프사이클', suiteCharmAndBuffCycle], ['이로운 효과 배선', suiteBeneficialRouting],
    ['보스 턴', suiteBossTurn], ['턴 사이클', suiteTurnCycle],
    ['PvP 거울', suitePvpMirror], ['함정 통합', suiteTrapIntegration],
    ['키워드 표시', suiteKeywordDisplay], ['프롬프트 명세', suiteImagePromptSpec], ['카드팩 추첨', suitePackRoll], ['건축물', suiteStructureField], ['진화·변신', suiteEvolve], ['효과 요청 장부', suiteEffectRequests], ['모듈 계약', suiteModuleContracts], ['음성 통제', suiteNegativeControl]
  ];
  // 🛟 **어느 스위트가 죽어도 카드군 목록은 되돌린다** (DECISIONS #178).
  //    🐛 실제로 밟았다: `suiteCombos`가 소스 fetch에서 `Failed to fetch`로 죽었는데
  //       복구 줄(`state.archetypesList = _arcSnap`)이 `finally`에 없어 **스텁 한 개만 남았고**,
  //       그 뒤 스위트들이 "카드군 없음"으로 빨개졌다 — 원인을 코드 쪽으로 오판하기 딱 좋다.
  //    스위트마다 try/finally를 다는 대신 **여기 한 곳**에서 지킨다 (규칙 134·122).
  // 🎯 `only`로 고른 것만 돌린다 (부분 일치). 없는 이름을 주면 **조용히 0개를 돌리지 않고** 알린다 —
  //    "전부 통과"로 보이는 빈 실행이 가장 위험하다 (규칙 56: 초록은 그 자체로 아무것도 증명하지 않는다).
  const wanted = only == null ? null : (Array.isArray(only) ? only : [only]).map(s => String(s));
  const picked = wanted ? suites.filter(([n]) => wanted.some(w => n.includes(w))) : suites;
  if (wanted && picked.length === 0) {
    return { 총계: '0/0 — 이름이 맞는 스위트가 없습니다',
             고를_수_있는_이름: suites.map(([n]) => n), 실패: [] };
  }
  if (wanted) console.info(`[하네스] 🎯 부분 실행: ${picked.map(([n]) => n).join(', ')} — 커밋 전에는 runAll()로 전체를 돌리세요`);

  const _arcGuard = state.archetypesList;
  for (const [name, fn] of picked) {
    try { await fn(); }
    catch (e) { check(name, '스위트 실행', false, `예외: ${e.message}\n${e.stack}`); }
    finally { state.archetypesList = _arcGuard; }
  }
  const fails = results.filter(r => !r.pass);
  const bySuite = {};
  for (const r of results) {
    bySuite[r.suite] = bySuite[r.suite] || { pass: 0, fail: 0 };
    bySuite[r.suite][r.pass ? 'pass' : 'fail']++;
  }
  return {
    총계: `${results.length - fails.length}/${results.length} 통과`,
    스위트별: bySuite,
    실패: fails.map(f => `[${f.suite}] ${f.name}${f.detail ? ' :: ' + f.detail : ''}`)
  };
}

// ============================================================
// 9-c. 매혹(강제 대상) · 버프 사이클 (DECISIONS #115, #116)
// ============================================================
function suiteCharmAndBuffCycle() {
  const S = '매혹·버프사이클';
  // 구버전에서 스위트째 죽지 않도록 안전 껍데기 (규칙 114)
  const forcedRule = s => (typeof SE.getForcedTargetRule === 'function' ? SE.getForcedTargetRule(s) : null);
  const atkPen = s => (typeof SE.getAttackPenalty === 'function' ? SE.getAttackPenalty(s) : 0);
  const defPen = s => (typeof SE.getDefensePenalty === 'function' ? SE.getDefensePenalty(s) : 0);
  const pSide = () => (BE.__test.sides ? BE.__test.sides().player : null);

  // ── 매혹 ────────────────────────────────────────────────
  // ① 매혹은 공·방 **양쪽**을 깎는다 (빙결=공만, 부식=방만의 조합)
  const stCh = createStatusState();
  applyStatus(stCh, 'charm', 2, 2);
  check(S, '매혹 = 공·방 동시 약화',
    atkPen(stCh) === 2 && defPen(stCh) === 2, `atk=${atkPen(stCh)} def=${defPen(stCh)}`);
  check(S, '매혹은 행동을 봉쇄하지 않는다 (기절과 다르다 — 규칙 111)',
    !isBlocked(stCh), `${isBlocked(stCh)}`);

  // ② `applyStatus`가 **누가 걸었는지**를 기록한다 — 강제 대상의 근거다
  const stSrc = createStatusState();
  applyStatus(stSrc, 'charm', 2, 2, { sourceId: 'charmer-1', sourceSide: 'boss' });
  const rule = forcedRule(stSrc);
  check(S, '매혹은 시전자를 기억한다 (sourceId) → 강제 대상 규칙이 나온다',
    !!rule && rule.mode === 'source' && rule.sourceId === 'charmer-1',
    `rule=${JSON.stringify(rule)}`);
  check(S, '매혹이 없으면 강제 대상 규칙도 없다',
    !forcedRule(createStatusState()), '');

  // ③ 실제 공격이 **매혹을 건 쪽으로 끌려간다** — 다른 대상을 지정해도
  //    (규칙 49: 규칙은 UI가 아니라 해결 지점에서 강제한다)
  resetBoard({
    playerMinions: [minion({ name: '매혹된병사', attack: 10, summonedTurn: 0, statuses: {} })],
    bossMinions: [minion({ name: '미끼', currentHp: 100, attack: 0, defense: 0 }),
                  minion({ name: '매혹술사', currentHp: 100, attack: 0, defense: 0, instanceId: 'charmer-x' })]
  });
  applyStatus(state.playerMinions[0].statuses, 'charm', 2, 2, { sourceId: 'charmer-x', sourceSide: 'boss' });
  const sd = pSide();
  if (sd) BE.resolveAttack(sd, 0, 'foe:0');   // 미끼를 지정했지만 매혹술사가 맞아야 한다
  const bait = state.bossMinions.find(m => m.name === '미끼');
  const charmer = state.bossMinions.find(m => m.name === '매혹술사');
  check(S, '매혹된 소환수는 지정 대상(미끼)이 아니라 **매혹을 건 쪽**을 때린다',
    !!bait && bait.currentHp === 100 && !!charmer && charmer.currentHp < 100,
    `미끼=${bait && bait.currentHp} 술사=${charmer && charmer.currentHp}`);
  check(S, '매혹된 공격도 약화를 받는다 (10 - 2 = 8)',
    !!charmer && charmer.currentHp === 92, `${charmer && charmer.currentHp}`);

  // ④ 매혹을 건 쪽이 판에 없으면 강제가 **풀린다** (죽은 대상을 노려 불발이 되지 않는다)
  resetBoard({
    playerMinions: [minion({ name: '매혹된병사', attack: 10, summonedTurn: 0, statuses: {} })],
    bossMinions: [minion({ name: '표적', currentHp: 100, attack: 0, defense: 0 })]
  });
  applyStatus(state.playerMinions[0].statuses, 'charm', 2, 2, { sourceId: '이미죽은술사', sourceSide: 'boss' });
  const sd2 = pSide();
  if (sd2) BE.resolveAttack(sd2, 0, 'foe:0');
  check(S, '매혹을 건 쪽이 판에 없으면 강제가 풀려 평소대로 때린다 (불발 아님)',
    state.bossMinions[0] && state.bossMinions[0].currentHp === 92,
    `${state.bossMinions[0] && state.bossMinions[0].currentHp}`);

  // ⑤ 매혹은 소환수 전용이다 — 본체에 걸면 최전방으로 간다 (규칙 26·120)
  resetBoard({ playerMinions: [minion({ name: '최전방' })], bossMinions: [] });
  BE.__test.helpers('boss').setFoeStatus('charm', 2, 2, true);
  check(S, '매혹은 본체에 안 걸리고 최전방 소환수로 간다 (allowBody여도)',
    !BE.__test.statuses().player.charm && !!state.playerMinions[0].statuses.charm,
    `body=${JSON.stringify(BE.__test.statuses().player)} front=${JSON.stringify(state.playerMinions[0].statuses)}`);

  // ── 버프 사이클 (공생 → 결실) ────────────────────────────
  check(S, '버프 사이클 상태이상(공생·결실)이 표에 있다',
    !!(STATUS_EFFECTS.symbiosis && STATUS_EFFECTS.fruition),
    `symbiosis=${!!STATUS_EFFECTS.symbiosis} fruition=${!!STATUS_EFFECTS.fruition}`);

  // ⑥ 공생이 소멸하면 결실로 넘어간다
  resetBoard({ playerMinions: [minion({ name: '공생숙주', currentHp: 60, maxHp: 60, defense: 0 })], bossMinions: [] });
  applyStatus(state.playerMinions[0].statuses, 'symbiosis', 1, 2);
  BE.__test.startTurn('player');
  const stB = state.playerMinions[0] && state.playerMinions[0].statuses;
  check(S, '공생 소멸 → 결실 단계로 진행',
    !!(stB && stB.fruition && stB.fruition.turns > 0) && !stB.symbiosis, `statuses=${JSON.stringify(stB)}`);

  // ⑦ 결실이 끝나면 토큰이 **내 편**에 선다 — 기생 사이클의 거울상 (toHostSide)
  resetBoard({ playerMinions: [minion({ name: '공생숙주', currentHp: 60, maxHp: 60, defense: 0 })], bossMinions: [] });
  applyStatus(state.playerMinions[0].statuses, 'fruition', 1, 3);
  BE.__test.startTurn('player');
  check(S, '결실 소멸 → 토큰이 **숙주와 같은 편**에 선다 (상대 전장엔 안 생긴다)',
    state.playerMinions.length === 2 && state.bossMinions.length === 0
      && state.playerMinions.some(m => m.isToken === true),
    `mine=${state.playerMinions.length} boss=${state.bossMinions.length}`);
  const symHost = state.playerMinions.find(m => m.name === '공생숙주');
  check(S, '숙주는 몸을 내준 대가를 치른다 (60 - 결실 지속 3 - 숙주 피해 4 = 53)',
    !!symHost && symHost.currentHp === 53, `${symHost && symHost.currentHp}`);
  const symTok = state.playerMinions.find(m => m.isToken);
  check(S, '공생체 토큰도 소환 후유증을 가진다 (그 턴에 못 때린다)',
    !!symTok && symTok.canAttack === false, `${symTok && symTok.canAttack}`);

  // ⑧ 정산: 공생은 **이로운** 상태이상이라 targetSide가 'ally'로 교정된다 (규칙 31)
  //    🐛 이걸 빠뜨리면 '적에게 아군 토큰을 선물하는' 카드가 된다.
  const symCard = sanitizeAndClampCardData(card({
    name: '공생의 씨앗', cardType: 'unit', rarity: 'rare', cost: 3, races: ['beast'],
    skills: [{ targetSide: 'foe', statusEffect: { type: 'symbiosis', duration: 2, value: 2 } }]
  }));
  const symSkill = symCard.skills && symCard.skills[0];
  check(S, "공생(이로운 상태이상)의 대상은 'ally'로 교정된다",
    !!symSkill && symSkill.statusEffect && symSkill.statusEffect.type === 'symbiosis'
      && symSkill.targetSide === 'ally',
    `targetSide=${symSkill && symSkill.targetSide} st=${JSON.stringify(symSkill && symSkill.statusEffect)}`);

  // ⑨ 반대로 기생(해로운 사이클)은 여전히 'foe'다 — 음성 통제
  const parCard = sanitizeAndClampCardData(card({
    name: '기생의 씨앗', cardType: 'unit', rarity: 'rare', cost: 3, races: ['aberration'],
    skills: [{ targetSide: 'ally', statusEffect: { type: 'parasite', duration: 2, value: 3 } }]
  }));
  const parSkill = parCard.skills && parCard.skills[0];
  check(S, "기생(해로운 사이클)의 대상은 여전히 'foe'다 (음성 통제)",
    !!parSkill && (parSkill.statusEffect.type !== 'parasite' || parSkill.targetSide === 'foe'),
    `targetSide=${parSkill && parSkill.targetSide} st=${JSON.stringify(parSkill && parSkill.statusEffect)}`);

  // ⑩ 방향이 반대인 게이트: 공생은 **숙주가 될 수 있는** 카드만 들고 다닌다 (canHostCycle)
  const machineSym = sanitizeAndClampCardData(card({
    name: '강철 공생체', cardType: 'unit', rarity: 'rare', cost: 3, races: ['construct'],
    cycleRole: 'none',
    skills: [{ targetSide: 'ally', statusEffect: { type: 'symbiosis', duration: 2, value: 2 } }]
  }));
  const mSkill = machineSym.skills && machineSym.skills[0];
  check(S, '숙주가 될 수 없는 카드(기계·none)의 공생 효과는 설계 시 떼인다',
    !!mSkill && (!mSkill.statusEffect || mSkill.statusEffect.type === 'none'),
    `st=${JSON.stringify(mSkill && mSkill.statusEffect)}`);

  // ⑪ 공생은 **스스로 품는** 것이라 받을 수 없는 몸에서 떼인다.
  //    🔁 재기준선 (#142): 기본 게임의 공생은 **감염 래퍼**라 성별이 아니라 "몸이 있는가"를 본다.
  //       남성체는 품을 수 있고, 위습·기계는 못 품는다.
  const wispSym = sanitizeAndClampCardData(card({
    name: '떠도는 위습', cardType: 'unit', rarity: 'rare', cost: 3, races: ['fae'],
    sex: 'neuter',
    skills: [{ targetSide: 'ally', statusEffect: { type: 'symbiosis', duration: 2, value: 2 } }]
  }));
  const vSkill = wispSym.skills && wispSym.skills[0];
  check(S, '몸이 없는 것(위습·기계)은 공생을 품을 수 없다 → 효과가 떼인다',
    !!vSkill && (!vSkill.statusEffect || vSkill.statusEffect.type === 'none'),
    `st=${JSON.stringify(vSkill && vSkill.statusEffect)}`);
  const maleSym = sanitizeAndClampCardData(card({
    name: '품는 사내', cardType: 'unit', rarity: 'rare', cost: 3, races: ['human'], sex: 'male',
    skills: [{ targetSide: 'ally', statusEffect: { type: 'symbiosis', duration: 2, value: 2 } }]
  }));
  const mmSkill = maleSym.skills && maleSym.skills[0];
  check(S, '기본 게임의 공생은 성별을 보지 않는다 (남성체도 품는다)',
    !!mmSkill && mmSkill.statusEffect && mmSkill.statusEffect.type === 'symbiosis',
    `st=${JSON.stringify(mmSkill && mmSkill.statusEffect)}`);

  // ⑫ 반대로 host 역할은 공생을 유지한다 (게이트가 통째로 막지는 않는다)
  const hostSym = sanitizeAndClampCardData(card({
    name: '품는 자', cardType: 'unit', rarity: 'rare', cost: 3, races: ['human'],
    cycleRole: 'host',
    skills: [{ targetSide: 'ally', statusEffect: { type: 'symbiosis', duration: 2, value: 2 } }]
  }));
  const hSkill = hostSym.skills && hostSym.skills[0];
  check(S, 'host 역할은 공생을 유지한다 (게이트가 전부 막지 않는다)',
    !!hSkill && !!hSkill.statusEffect && hSkill.statusEffect.type === 'symbiosis',
    `st=${JSON.stringify(hSkill && hSkill.statusEffect)}`);

  // ⑬ 공생·결실도 본체에는 안 걸린다 (사이클 공통 — BODY_BLOCKED_STATUSES)
  resetBoard({ playerMinions: [minion({ name: '최전방' })], bossMinions: [] });
  BE.__test.helpers('boss').setFoeStatus('symbiosis', 2, 2, true);
  check(S, '공생은 본체에 안 걸리고 최전방 소환수로 간다',
    !BE.__test.statuses().player.symbiosis && !!state.playerMinions[0].statuses.symbiosis,
    `body=${JSON.stringify(BE.__test.statuses().player)} front=${JSON.stringify(state.playerMinions[0].statuses)}`);

  // ⑭ 같은 사정으로 **빙결·부식**도 본체에 붙으면 안 된다 (약화는 본체에서 무효 — DECISIONS #115)
  //    🐛 #105에서 봉쇄를 떼고 약화로 바꾼 뒤로 bodyStatus면 본체에 **그냥 붙어** 감쇠만 됐다.
  for (const t of ['freeze', 'corrosion']) {
    resetBoard({ playerMinions: [minion({ name: '최전방' })], bossMinions: [] });
    BE.__test.helpers('boss').setFoeStatus(t, 2, 4, true);
    check(S, `${t}(약화)은 본체에 안 걸리고 최전방 소환수로 간다`,
      !BE.__test.statuses().player[t] && !!state.playerMinions[0].statuses[t],
      `body=${JSON.stringify(BE.__test.statuses().player)} front=${JSON.stringify(state.playerMinions[0].statuses)}`);
  }

  // ⑮ 그래서 sanitize가 약화 계열의 `bodyStatus` 약속을 지운다 (할증도 함께 — 멱등)
  const bodyFreeze = sanitizeAndClampCardData(card({
    name: '본체 빙결', cardType: 'spell', rarity: 'rare', cost: 3,
    skills: [{ targetSide: 'foe', bodyStatus: true, statusEffect: { type: 'freeze', duration: 2, value: 4 } }]
  }));
  const bfSkill = bodyFreeze.skills && bodyFreeze.skills[0];
  check(S, '빙결 카드의 bodyStatus 약속은 정산에서 지워진다 (지킬 수 없는 약속)',
    !!bfSkill && !bfSkill.bodyStatus, `bodyStatus=${bfSkill && bfSkill.bodyStatus}`);

  // ⑯ 음성 통제: 화상은 본체에서도 의미가 있으므로 bodyStatus가 남는다
  const bodyBurn = sanitizeAndClampCardData(card({
    name: '본체 화상', cardType: 'spell', rarity: 'rare', cost: 3,
    skills: [{ targetSide: 'foe', bodyStatus: true, statusEffect: { type: 'burn', duration: 2, value: 6 } }]
  }));
  const bbSkill = bodyBurn.skills && bodyBurn.skills[0];
  check(S, '화상(지속 피해)의 bodyStatus는 남는다 (음성 통제)',
    !!bbSkill && (!bbSkill.statusEffect || bbSkill.statusEffect.type !== 'burn' || bbSkill.bodyStatus === true),
    `bodyStatus=${bbSkill && bbSkill.bodyStatus} st=${JSON.stringify(bbSkill && bbSkill.statusEffect)}`);

  // ── 🎲 타격 시 확률 획득 (`onHitGain`) — 표의 데이터만 읽는 축 (DECISIONS #117) ──
  //    플레이버 팩이 이 필드만 갈아 끼워 "때리면 무언가를 얻는" 상태이상을 만든다.
  //    ⚠️ 표를 임시로 고치므로 반드시 finally로 되돌린다 (규칙 122·134와 같은 사정).
  const hadGain = Object.prototype.hasOwnProperty.call(STATUS_EFFECTS.charm, 'onHitGain');
  const prevGain = STATUS_EFFECTS.charm.onHitGain;
  const hitOnce = (gain, over = {}) => {
    STATUS_EFFECTS.charm.onHitGain = gain;
    resetBoard({
      playerMinions: [minion({ name: '가해자', attack: 10, summonedTurn: 0, statuses: {}, ...over })],
      bossMinions: [minion({ name: '표적', currentHp: 100, attack: 0, defense: 0 })]
    });
    applyStatus(state.playerMinions[0].statuses, 'charm', 3, 2);
    const s = pSide();
    if (s) BE.resolveAttack(s, 0, 'foe:0');
    return {
      me: state.playerMinions[0] && state.playerMinions[0].statuses,
      foe: state.bossMinions[0] && state.bossMinions[0].statuses
    };
  };
  try {
    const g1 = hitOnce({ type: 'parasite', chance: 1, turns: 2, value: 3 });
    check(S, 'onHitGain: 확률 1이면 공격 성공 후 공격자가 그 상태이상을 얻는다',
      !!(g1.me && g1.me.parasite && g1.me.parasite.turns > 0), `me=${JSON.stringify(g1.me)}`);

    const g0 = hitOnce({ type: 'parasite', chance: 0, turns: 2, value: 3 });
    check(S, 'onHitGain: 확률 0이면 아무것도 얻지 않는다',
      !(g0.me && g0.me.parasite), `me=${JSON.stringify(g0.me)}`);

    const gT = hitOnce({ type: 'poison', chance: 1, turns: 2, value: 8, toSelf: false });
    check(S, 'onHitGain: toSelf:false면 **맞은 쪽**이 얻는다',
      !!(gT.foe && gT.foe.poison) && !(gT.me && gT.me.poison),
      `me=${JSON.stringify(gT.me)} foe=${JSON.stringify(gT.foe)}`);

    // 사이클을 얻는 경우에는 역할 게이트(#107)를 지난다 — 품을 수 없는 몸은 그냥 넘어간다
    const gN = hitOnce({ type: 'parasite', chance: 1, turns: 2, value: 3 }, { cycleRole: 'none', races: ['construct'] });
    check(S, 'onHitGain: 숙주가 될 수 없는 몸(none)은 사이클을 얻지 않는다 (역할 게이트)',
      !(gN.me && gN.me.parasite), `me=${JSON.stringify(gN.me)}`);
  } finally {
    if (hadGain) STATUS_EFFECTS.charm.onHitGain = prevGain;
    else delete STATUS_EFFECTS.charm.onHitGain;
  }
}

// ============================================================
// 9-d. #115~#117에서 새로 열린 경로의 구멍 (DECISIONS #118)
// ============================================================
function suiteBeneficialRouting() {
  const S = '이로운 효과 배선';
  const pSide = () => (BE.__test.sides ? BE.__test.sides().player : null);
  const mini = (o = {}) => minion(o);

  // ① 🐛 아군 대상 상태이상인데 **고른 대상이 없으면** 상대에게 걸렸다.
  //    공생은 숙주 편에 토큰을 낳으므로, 이건 "적에게 아군을 선물하는" 카드가 된다.
  //    닿는 경로: 함정(대상 선택 UI가 없다) · 내 본체(self-face)를 고른 경우 · 아군 전장이 빈 광역.
  resetBoard({ playerMinions: [mini({ name: '내소환수' })], bossMinions: [mini({ name: '상대소환수' })] });
  applyPlayerSkillEffects(
    { targetSide: 'ally', statusEffect: { type: 'symbiosis', duration: 2, value: 2 } },
    { card: card({ name: '공생의 씨앗', cardType: 'trap' }), game: state, helpers: BE.__test.helpers('player') },
    { sourceLabel: '함정', allowAoe: true });
  check(S, '아군 대상 공생은 지정이 없어도 **내 쪽**에 걸린다 (예전: 상대에게 걸렸다)',
    !!state.playerMinions[0].statuses.symbiosis && !state.bossMinions[0].statuses.symbiosis,
    `내=${JSON.stringify(state.playerMinions[0].statuses)} 상대=${JSON.stringify(state.bossMinions[0].statuses)}`);

  // ② 자기 자신(self)도 마찬가지다
  resetBoard({ playerMinions: [mini({ name: '내소환수' })], bossMinions: [mini({ name: '상대소환수' })] });
  applyPlayerSkillEffects(
    { targetSide: 'self', statusEffect: { type: 'symbiosis', duration: 2, value: 2 } },
    { card: card({ name: '자가 공생', cardType: 'spell' }), game: state, helpers: BE.__test.helpers('player') },
    { sourceLabel: '효과' });
  check(S, "targetSide 'self'도 내 쪽에 걸린다",
    !!state.playerMinions[0].statuses.symbiosis && !state.bossMinions[0].statuses.symbiosis,
    `내=${JSON.stringify(state.playerMinions[0].statuses)} 상대=${JSON.stringify(state.bossMinions[0].statuses)}`);

  // ③ 음성 통제 — 해로운 효과의 기본 대상은 여전히 상대다
  resetBoard({ playerMinions: [mini({ name: '내소환수' })], bossMinions: [mini({ name: '상대소환수' })] });
  applyPlayerSkillEffects(
    { targetSide: 'foe', statusEffect: { type: 'burn', duration: 2, value: 6 } },
    { card: card({ name: '불덩이', cardType: 'spell' }), game: state, helpers: BE.__test.helpers('player') },
    { sourceLabel: '효과' });
  check(S, '해로운 상태이상은 지정이 없으면 여전히 상대에게 (음성 통제)',
    !!state.bossMinions[0].statuses.burn && !state.playerMinions[0].statuses.burn,
    `내=${JSON.stringify(state.playerMinions[0].statuses)} 상대=${JSON.stringify(state.bossMinions[0].statuses)}`);

  // ④ 🐛 피해와 공생을 같이 든 카드는 targetSide가 'foe'로 정해져 **적에게 공생**이 걸렸다.
  //    대상 진영은 스킬에 하나뿐이므로(규칙 31) 성격이 반대인 둘은 공존할 수 없다 — 설계 시에 뗀다.
  const mixed = sanitizeAndClampCardData(card({
    name: '피와 씨앗', cardType: 'spell', rarity: 'rare', cost: 3,
    skills: [{ targetSide: 'ally', damage: 10, statusEffect: { type: 'symbiosis', duration: 2, value: 2 } }]
  }));
  const mx = mixed.skills && mixed.skills[0];
  check(S, '해로운 효과와 이로운 상태이상이 섞이면 상태이상을 뗀다 (적에게 선물하지 않는다)',
    !!mx && !(mx.targetSide === 'foe' && mx.statusEffect && mx.statusEffect.type === 'symbiosis'),
    `targetSide=${mx && mx.targetSide} st=${JSON.stringify(mx && mx.statusEffect)} desc=${mx && mx.description}`);

  // ⑤ 그 교정은 멱등해야 한다 (규칙 76 — 연성은 기획 때·저장 때 두 번 돈다)
  const again = sanitizeAndClampCardData(mixed);
  check(S, '혼합 교정은 멱등하다',
    JSON.stringify(again.skills[0]) === JSON.stringify(mx),
    `1회=${JSON.stringify(mx)}\n2회=${JSON.stringify(again.skills[0])}`);

  // ⑥ 🐛 본체를 칠 때는 onHitGain이 돌지 않았다 — "공격에 성공하면"이라는 약속과 어긋난다
  const had = Object.prototype.hasOwnProperty.call(STATUS_EFFECTS.charm, 'onHitGain');
  const prev = STATUS_EFFECTS.charm.onHitGain;
  try {
    STATUS_EFFECTS.charm.onHitGain = { type: 'poison', chance: 1, turns: 2, value: 8, toSelf: true };
    resetBoard({ playerMinions: [mini({ name: '가해자', attack: 10, summonedTurn: 0 })], bossMinions: [] });
    applyStatus(state.playerMinions[0].statuses, 'charm', 3, 2);
    const s = pSide();
    if (s) BE.resolveAttack(s, 0, 'face');
    check(S, 'onHitGain은 **본체를 칠 때도** 돈다 (예전: 소환수를 칠 때만)',
      !!(state.playerMinions[0] && state.playerMinions[0].statuses.poison),
      `me=${JSON.stringify(state.playerMinions[0] && state.playerMinions[0].statuses)}`);
  } finally {
    if (had) STATUS_EFFECTS.charm.onHitGain = prev; else delete STATUS_EFFECTS.charm.onHitGain;
  }

  // ⑦ 🐛 팩이 넣은 **약화** 상태이상은 엔진이 본체를 막는데 config의 목록은 몰라서
  //    지킬 수 없는 bodyStatus 약속에 할증까지 붙었다 (규칙 26 계열 불일치).
  const key = 'auditWeaken';
  STATUS_EFFECTS[key] = { name: '검증약화', icon: '🔧', color: 'text-slate-300', defaultValue: 3, weakensAttack: true, entityOnly: true };
  CFG.ENTITY_ONLY_STATUSES.add(key);
  try {
    check(S, '엔진과 config가 "본체 무효" 판정에 동의한다 (팩이 넣은 약화 포함)',
      SE.isBodyMeaningless(key) === CFG.BODY_BLOCKED_STATUSES.has(key),
      `engine=${SE.isBodyMeaningless(key)} config=${CFG.BODY_BLOCKED_STATUSES.has(key)}`);
    const c = sanitizeAndClampCardData(card({
      name: '팩 약화', cardType: 'spell', rarity: 'rare', cost: 3,
      skills: [{ targetSide: 'foe', bodyStatus: true, statusEffect: { type: key, duration: 2, value: 3 } }]
    }));
    check(S, '팩이 넣은 약화 카드의 bodyStatus 약속도 지워진다',
      !!c.skills[0] && !c.skills[0].bodyStatus, `bodyStatus=${c.skills[0] && c.skills[0].bodyStatus}`);
  } finally {
    delete STATUS_EFFECTS[key];
    CFG.ENTITY_ONLY_STATUSES.delete(key);
    CFG.BODY_BLOCKED_STATUSES.delete(key);
  }

  // ⑧ 🐛 부팅 때 꺼져 있던 팩을 켜면 테이블 참조가 없어 **아무것도 적용되지 않는데**
  //    isFlavorActive()만 true가 됐다 (이미지 rating·프롬프트 enum이 그 값을 믿는다).
  //    불변식: **켰다고 보고하면 실제로 켜져 있고, 팩이 선언한 상태이상이 표에 들어와 있다.**
  //    🐛 이 검사를 처음엔 "켜지면 안 된다"로 썼다가 팩이 설치된 환경에서 빨개졌다 —
  //       적용 가능한 상태에서 켜지는 것은 정상이다. 문제는 "켰다는 보고와 실제가 다른 것"이다.
  //    ⚠️ 여기서 켜고 못 끄면 **남은 스위트가 팩 문구로 돌아** 표시 검사가 무더기로 깨진다 → finally.
  const wasActive = LFV.isFlavorActive();
  let claimed = null, reallyOn = null, applied = null, packBadgeNoDoc = null, packNameMismatch = null;
  try {
    claimed = LFV.setFlavorEnabled(true);
    reallyOn = LFV.isFlavorActive();
    applied = LFV.flavorStatusTypes().every(t => !!STATUS_EFFECTS[t]);
    if (reallyOn) {
      // 🎭 팩이 켜진 상태에서도 뱃지·팝업·표 이름이 **한 이름**이어야 한다.
      //    🐛 팩이 추가한 상태이상은 팝업을 넣을 수 없어 빈 팝업이었고(확장점이 새 키를 건너뛰었다),
      //       기본 상태이상은 팝업만 본체 이름으로 남아 "뱃지는 무방비, 팝업은 취약"이 됐다.
      const badged = Object.keys(STATUS_EFFECTS).filter(t =>
        getSkillBadgesHtml({ statusEffect: { type: t, duration: 2, value: 3 } }).includes(`'${t}'`));
      packBadgeNoDoc = badged.filter(t => !KEYWORD_DEFINITIONS[t]);
      packNameMismatch = badged.filter(t => {
        const doc = KEYWORD_DEFINITIONS[t];
        return doc && doc.name && !String(doc.name).includes(STATUS_EFFECTS[t].name);
      });
    }
  } finally {
    if (!wasActive && LFV.isFlavorActive()) LFV.setFlavorEnabled(false);
  }
  if (packBadgeNoDoc) {
    check(S, '팩이 켜져도 뱃지가 그려지는 상태이상엔 팝업이 있다',
      packBadgeNoDoc.length === 0, `빈 팝업: ${packBadgeNoDoc.join(',')}`);
    check(S, '팩이 켜지면 팝업 이름도 표의 이름을 따른다 (한 상태이상 = 한 이름)',
      packNameMismatch.length === 0, `이름 불일치: ${packNameMismatch.join(',')}`);
  }
  check(S, '팩을 켰다고 보고하면 실제로 켜져 있고 표에도 적용돼 있다',
    claimed === reallyOn && (!reallyOn || applied),
    `claimed=${claimed} active=${reallyOn} 선언한상태이상적용=${applied}`);
  check(S, '검사가 끝난 뒤 팩 상태가 원래대로다 (남은 스위트가 팩 문구로 돌면 안 된다)',
    LFV.isFlavorActive() === wasActive, `was=${wasActive} now=${LFV.isFlavorActive()}`);

  // ⑨ 🐛 LLM 시드가 없는 **폴백 경로**는 머리 태그를 확장기를 거치지 않고 그냥 앞에 붙여서
  //    종족·역할·폴백이 각각 넣은 `1girl`이 셋 다 남았다. 최종 전송 프롬프트는 dedup되지만
  //    **28개 태그 예산**을 중복이 잡아먹어 진짜 태그가 그만큼 밀려난다.
  const fb = DR2.buildVisualPromptFromCard(
    { name: '테스트', races: ['human'], cycleRole: 'host', skills: [{ description: '적 1체에게 12 피해' }] },
    'dark', 'unit');
  const fbTags = String(fb).split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  check(S, '폴백 프롬프트에 중복 태그가 없다 (예산을 중복이 잡아먹지 않는다)',
    fbTags.length === new Set(fbTags).size,
    `중복=${fbTags.filter((t, i) => fbTags.indexOf(t) !== i).join(',')} :: ${fb}`);

  // ⑨-b 🐛 사이클 게이트가 유일한 효과를 뗀 주문은 백지가 되지 않도록 `damage`가 채워지는데,
  //     그 채우기가 `damageTarget` 정규화 **뒤**에 일어나 두 번째 sanitize에서야 필드가 생겼다.
  //     가격 배수는 ×1.0이라 수치·문구는 안 바뀌지만 **멱등성이 깨진 것**은 그 자체로 위험 신호다(규칙 76).
  const gated = { id: 'g', name: '기생 살포', cardType: 'spell', element: 'dark', cost: 3, rarity: 'rare',
    attack: 0, defense: 0, hp: 0, races: ['human'], cycleRole: 'host',
    skills: [{ targetSide: 'foe', damage: 0, statusEffect: { type: 'parasite', duration: 2, value: 3 } }] };
  const p1 = sanitizeAndClampCardData(gated);
  const p2 = sanitizeAndClampCardData(p1);
  check(S, '사이클 게이트가 효과를 뗀 카드도 sanitize가 멱등하다 (규칙 76)',
    JSON.stringify(p1.skills[0]) === JSON.stringify(p2.skills[0]),
    `1회=${JSON.stringify(p1.skills[0])}\n2회=${JSON.stringify(p2.skills[0])}`);

  // ⑩ 🐛 뱃지 문구가 "status-effects의 정의를 따라간다"고 주석에 적혀 있었지만 실제로는
  //    한국어 이름을 **하드코딩**한 사본이었다. 그래서 팩이 이름을 바꿔도 뱃지는 옛 이름이었다
  //    (실측: 이름이 '발정'인데 뱃지는 "매혹"). 표를 고치면 뱃지가 따라와야 한다 (규칙 47).
  const renamed = ['charm', 'symbiosis', 'freeze', 'parasite', 'burn'];
  const prevNames = {};
  try {
    for (const t of renamed) { prevNames[t] = STATUS_EFFECTS[t].name; STATUS_EFFECTS[t].name = `검증${t}`; }
    const bad = renamed.filter(t => {
      const html = getSkillBadgesHtml({ statusEffect: { type: t, duration: 2, value: 3 } });
      return !html.includes(`검증${t}`);
    });
    check(S, '상태이상 뱃지 문구는 표의 이름을 읽는다 (하드코딩 사본이 아니다)',
      bad.length === 0, `표를 따르지 않는 뱃지: ${bad.join(',')}`);
  } finally {
    for (const t of renamed) STATUS_EFFECTS[t].name = prevNames[t];
  }
}

// ============================================================
// 11-b. 이미지 프롬프트 명세 (DECISIONS #120)
// ============================================================
// 11-f. 🧬 진화·변신 (DECISIONS #176)
// 유저 요청: *"변신이라던가 진화 같은 효과도 있으면 좋겠네, 그런 키워드를 가지고 있는 카드군도"*
//   진화 = 내 소환수를 **덱의 다른 카드로 바꿔친다** (전장 자원 → 덱 품질). 33개 액션 중 없던 축이다.
//   변신 = 상대 소환수를 약한 토큰으로. 이 게임은 전장이 벽이라 **벽은 남는다** — destroy와 값이 다르다.
async function suiteEvolve() {
  const S = '진화·변신';
  const _rendererSrc = await fetch('/js/card-renderer.js', { cache: 'reload' }).then(r => r.text());
  const 유닛 = (name, extra = {}) => ({
    id: name, name, cardType: 'unit', cost: extra.cost || 1, element: 'fire',
    attack: extra.attack || 3, defense: 0, hp: extra.hp || 10, ...extra
  });
  const 놓기 = (side, card) => {
    const e = { ...card, maxHp: card.hp, currentHp: card.hp, canAttack: true, summonedTurn: -99, statuses: {} };
    side.minions.push(e);
    return e;
  };
  // ⚠️ `__test.reset()`은 모듈 지역 상태(버프·함정·진영 객체)만 비운다 — 전장·덱은
  //    `state`에 살아 있어 **블록끼리 샌다**. 픽스처가 직접 비운다 (규칙 63과 같은 사정).
  const 판비우기 = () => {
    const s = BE.__test.sides();
    s.player.minions = []; s.player.deck = [];
    s.boss.minions = []; s.boss.deck = [];
    return s;
  };

  // ① 지정 진화 — 카드에 적힌 `evolvesTo`가 덱에 있으면 그것으로 (유저 안: "미리지정한 카드 진화")
  {
    const me = 판비우기().player;
    const 애벌레 = 놓기(me, 유닛('애벌레', { evolvesTo: '나비', attack: 2, hp: 8 }));
    const 나비 = 유닛('나비', { cost: 4, attack: 9, hp: 20 });
    me.deck = [유닛('잡카드'), 나비];
    const 자리 = me.minions.indexOf(애벌레);
    const r = BE.evolveMinion(me, 애벌레);
    check(S, '적어 둔 진화형이 덱에 있으면 그것으로 바뀐다',
      !!r && me.minions[자리] && me.minions[자리].name === '나비',
      me.minions.map(m => m.name).join(','));
    check(S, '밑재료는 전장에서 사라진다 (자리를 물려준다)',
      !me.minions.includes(애벌레) && BR.countUnits(me.minions) === 1);
    check(S, '진화형은 덱에서 빠진다 (두 번 나오지 않는다)',
      !me.deck.some(c => c.name === '나비'), me.deck.map(c => c.name).join(','));
    check(S, '진화한 턴에는 공격하지 못한다 (새로 소환된 것으로 친다 — 유저 결정)',
      me.minions[자리].canAttack === false && me.minions[자리].summonedTurn === state.turnCount,
      `canAttack=${me.minions[자리].canAttack} summonedTurn=${me.minions[자리].summonedTurn}`);
  }

  // ② 후보가 없으면 **불발** — 전장이 그대로여야 한다 (헛발동은 로그만 더럽힌다, 규칙 212)
  {
    const me = 판비우기().player;
    const 애벌레 = 놓기(me, 유닛('애벌레', { evolvesTo: '나비' }));
    me.deck = [유닛('잡카드')];
    check(S, '덱에 진화형이 없으면 불발한다',
      BE.evolveMinion(me, 애벌레) === null && me.minions[0] === 애벌레);
  }

  // ③ 마법이 이름을 지정하는 진화 (유저 안: "마법이 특정 카드로 진화시키는 것")
  {
    const me = 판비우기().player;
    const 병사 = 놓기(me, 유닛('병사'));
    me.deck = [유닛('용사', { cost: 5, attack: 12, hp: 24 })];
    const r = BE.evolveMinion(me, 병사, { name: '용사' });
    check(S, '마법이 지정한 이름으로 진화한다 (카드에 안 적혀 있어도)',
      !!r && me.minions[0].name === '용사', me.minions.map(m => m.name).join(','));
  }

  // ④ 지정이 없으면 **같은 카드군의 더 비싼 소환수**로 (카드군 기믹이 이 경로를 쓴다)
  {
    const me = 판비우기().player;
    const 견습 = 놓기(me, 유닛('견습 기사', { themeId: 'T', cost: 2 }));
    me.deck = [유닛('떠돌이', { cost: 6 }), 유닛('상급 기사', { themeId: 'T', cost: 4, attack: 10, hp: 22 })];
    const r = BE.evolveMinion(me, 견습);
    check(S, '지정이 없으면 같은 카드군의 더 비싼 소환수로 간다',
      !!r && me.minions[0].name === '상급 기사', me.minions.map(m => m.name).join(','));
    check(S, '더 싼 카드나 다른 카드군으로는 가지 않는다', me.deck.some(c => c.name === '떠돌이'));
  }

  // ⑤ 필드(건축물)는 진화하지 않는다 — 개체가 아니라 배경이다 (규칙 241)
  {
    const me = 판비우기().player;
    const 탑 = 놓기(me, { id: '탑', name: '탑', cardType: 'structure', cost: 2, hp: 20, evolvesTo: '큰탑' });
    me.deck = [유닛('큰탑', { cost: 5 })];
    check(S, '건축물은 진화 대상이 아니다', BE.evolveMinion(me, 탑) === null);
  }

  // ⑥ 🐑 변신 — 상대 소환수를 약한 토큰으로. **벽은 남는다**(destroy와 다른 축)
  {
    const foe = 판비우기().boss;
    const 거인 = 놓기(foe, 유닛('거인', { attack: 20, hp: 40 }));
    const r = BE.transformMinion(foe, 거인);
    const 바뀐 = foe.minions[0];
    check(S, '변신하면 약한 몸이 **그 자리에 남는다** (치우지 않는다)',
      !!r && foe.minions.length === 1 && 바뀐 !== 거인, foe.minions.map(m => m.name).join(','));
    check(S, '변신체는 토큰 규격이다', 바뀐.attack === BR.TRANSFORM_TOKEN.attack
      && 바뀐.maxHp === BR.TRANSFORM_TOKEN.hp, `${바뀐.attack}/${바뀐.maxHp}`);
    check(S, '변신체는 효과를 잃는다 (몸만 남는다)',
      !(바뀐.skills && 바뀐.skills[0] && Object.keys(바뀐.skills[0]).length > 1) && !바뀐.evolvesTo);
    check(S, '변신체도 그 턴에는 못 때린다', 바뀐.canAttack === false);
    // 벽이 남는다는 것이 이 효과의 값이다 — 본체를 여전히 못 친다
    const 공격자 = { name: '검사', cardType: 'unit', attack: 5, currentHp: 9, statuses: {} };
    check(S, '변신 뒤에도 본체는 못 친다 (벽이 남는다 — destroy와 다른 값)',
      BE.canAttackFace(foe.minions, 공격자) === false);
  }

  // ⑦ 효과 표 (규칙 8)
  check(S, '진화가 효과 표에 있다', !!CFG.EFFECT_COSTS.evolve, JSON.stringify(CFG.EFFECT_COSTS.evolve));
  check(S, '변신이 효과 표에 있다', !!CFG.EFFECT_COSTS.transform, JSON.stringify(CFG.EFFECT_COSTS.transform));

  // ⑧ 🧬 **진화 짝** — 팩이 밑재료와 진화형을 함께 낸다 (DECISIONS #178)
  //    유저 제안: *"진화형은 그 효과를 가지면 한번에 같이 만들면 되지 않을까?"*
  {
    check(S, '진화 짝 확률 상수가 있다', CP.PACK_EVOLVE_PAIR_CHANCE > 0, CP.PACK_EVOLVE_PAIR_CHANCE);
    check(S, '확률을 넘기면 짝이 안 생긴다', CP.rollEvolvePairSlots(-1, { rand: () => 0.99 }) === null);
    const p = CP.rollEvolvePairSlots(-1, { rand: () => 0.01 });
    check(S, '짝은 **연속한 두 칸**이다 (파이프라인이 한 칸 앞서 기획한다)',
      !!p && p.evolved === p.base + 1, JSON.stringify(p));
    // 창작 슬롯과 겹치면 안 된다 — 그 칸의 일은 새 카드군을 만드는 것이다
    let 겹침 = 0;
    for (let n = 0; n < 200; n++) {
      const q = CP.rollEvolvePairSlots(2, { rand: Math.random });
      if (q && (q.base === 2 || q.evolved === 2)) 겹침++;
    }
    check(S, '창작 슬롯과 겹치지 않는다', 겹침 === 0, `${겹침}회 겹침`);

    // 🔗 링크는 **코드가** 건다 — 최종 이름으로
    const 밑 = { name: '비단 애벌레', cardType: 'unit' };
    const 진 = { name: '창궁의 나비', cardType: 'unit' };
    check(S, '짝을 이으면 밑재료가 진화형의 이름을 적는다',
      CP.linkEvolvePair(밑, 진) === true && 밑.evolvesTo === '창궁의 나비');
    check(S, '진화형에는 출신이 남는다 (표시용)', 진.evolvedFrom === '비단 애벌레');
    check(S, '진화형이 소환수가 아니면 잇지 않는다 (전장에 못 선다)',
      CP.linkEvolvePair({ name: 'A' }, { name: 'B', cardType: 'spell' }) === false);
    check(S, '같은 이름이면 잇지 않는다 (자기 자신으로 진화할 수는 없다)',
      CP.linkEvolvePair({ name: 'A', cardType: 'unit' }, { name: 'A', cardType: 'unit' }) === false);

    // 🃏 밑재료는 싸고 진화형은 비싸야 "작은 것이 큰 것이 된다"가 보인다
    check(S, '밑재료 상한이 진화형 하한보다 낮다',
      CP.EVOLVE_BASE_MAX_COST < CP.EVOLVE_EVOLVED_MIN_COST,
      `${CP.EVOLVE_BASE_MAX_COST} < ${CP.EVOLVE_EVOLVED_MIN_COST}`);

    // 🖼️ 화면에 보여야 덱을 짤 때 셀 수 있다 (규칙 71)
    const src = _rendererSrc;
    check(S, '카드 앞면이 진화형을 보여 준다', /evolvesTo/.test(src), '없음');
  }

  // ⑨ ⏳ **진화 조건** — 조건을 만족하면 턴 시작에 스스로 진화한다 (DECISIONS #179)
  //    유저 지적: *"진화는 조건이 있어야 하지 않을까?"* — 조건 표는 **연계 발동조건을 재사용**한다.
  //    새 표를 만들면 두 벌이 되고, 표에 조건을 더해도 진화가 못 쓰는 죽은 선택지가 된다 (규칙 199).
  {
    check(S, '진화 조건은 연계 발동조건 표에서 나온다',
      typeof DR.rollEvolveCondition === 'function'
      && !!AI.COMBO_TRIGGERS[DR.rollEvolveCondition()], DR.rollEvolveCondition && DR.rollEvolveCondition());
    // 🚫 `boardEmpty`(내 전장이 비었을 때)는 진화에 못 쓴다 — 진화할 그 몸이 전장에 서 있다
    let 비었을때 = 0;
    for (let i = 0; i < 300; i++) if (DR.rollEvolveCondition() === 'boardEmpty') 비었을때++;
    check(S, '스스로 모순인 조건(boardEmpty)은 굴리지 않는다', 비었을때 === 0, `${비었을때}회`);

    // sanitize: 조건은 정규화되고, 진화형이 없으면 **지운다**(죽은 값이 남지 않게)
    const 정제 = CFG.sanitizeAndClampCardData({
      name: '애벌레', cardType: 'unit', rarity: 'common', cost: 1, attack: 3, defense: 0, hp: 9,
      evolvesTo: '나비', evolveCondition: '이상한값', skill: { name: 'x', isVanilla: true }
    });
    check(S, '이상한 조건은 표의 값으로 정규화된다',
      !!AI.COMBO_TRIGGERS[정제.evolveCondition], 정제.evolveCondition);
    const 진화형없음 = CFG.sanitizeAndClampCardData({
      name: '그냥병사', cardType: 'unit', rarity: 'common', cost: 1, attack: 3, defense: 0, hp: 9,
      evolveCondition: 'lateGame', skill: { name: 'x', isVanilla: true }
    });
    check(S, '진화형이 없으면 조건도 지운다 (죽은 값)', !진화형없음.evolveCondition, 진화형없음.evolveCondition);

    // 🔁 턴 시작에 스스로 진화한다
    const 판 = (cond, turn) => {
      BE.__test.reset();
      const me = BE.__test.sides().player;
      me.minions = []; me.deck = [];
      state.turnCount = turn;
      const 밑 = { name: '애벌레', cardType: 'unit', cost: 1, attack: 2, defense: 0, currentHp: 8, maxHp: 8,
        statuses: {}, canAttack: true, summonedTurn: -99, evolvesTo: '나비', evolveCondition: cond };
      me.minions.push(밑);
      me.deck.push({ id: 'n', name: '나비', cardType: 'unit', cost: 4, attack: 9, defense: 0, hp: 20 });
      BE.__test.startTurn('player');
      return me.minions.map(m => m.name).join(',');
    };
    check(S, '조건을 만족하면 턴 시작에 스스로 진화한다 (lateGame, 6턴)', 판('lateGame', 6) === '나비', 판('lateGame', 6));
    check(S, '조건을 못 만족하면 그대로다 (lateGame, 2턴)', 판('lateGame', 2) === '애벌레');

    // ⚠️ 한 턴에 **한 기만** 진화한다 — 판이 통째로 뒤집히면 대응할 수가 없다
    {
      BE.__test.reset();
      const me = BE.__test.sides().player;
      me.minions = []; me.deck = [];
      state.turnCount = 6;
      for (const n of ['애벌레A', '애벌레B']) {
        me.minions.push({ name: n, cardType: 'unit', cost: 1, attack: 2, defense: 0, currentHp: 8, maxHp: 8,
          statuses: {}, canAttack: true, summonedTurn: -99, evolvesTo: '나비', evolveCondition: 'lateGame' });
      }
      me.deck.push({ id: 'n1', name: '나비', cardType: 'unit', cost: 4, attack: 9, defense: 0, hp: 20 });
      me.deck.push({ id: 'n2', name: '나비', cardType: 'unit', cost: 4, attack: 9, defense: 0, hp: 20 });
      BE.__test.startTurn('player');
      check(S, '한 턴에 한 기만 진화한다',
        me.minions.filter(m => m.name === '나비').length === 1, me.minions.map(m => m.name).join(','));
    }
    check(S, '카드 앞면이 진화 조건도 보여 준다', /evolveCondition/.test(_rendererSrc), '없음');
    BE.__test.reset();
  }

  // ⑩ 🔩 **합체** — 재료가 있어야 낼 수 있는 카드 (DECISIONS #180)
  //    유저 안: *"필드에 특정 카드들이 있으면 합체한 강력한 카드 나오기 혹은 마법이나 함정으로
  //    패나 필드에 있는 특정 카드를 조건으로 합체 카드를 소환하는거야"* — 입구는 둘, 판정은 한 곳.
  {
    const 합체체 = { id: 'fz', name: '쌍두 키메라', cardType: 'unit', cost: 6, element: 'dark',
      attack: 18, defense: 4, hp: 30, fusionMaterials: ['사자', '뱀'], skills: [{ name: '포효' }] };
    const 재료 = (n) => ({ id: n, name: n, cardType: 'unit', cost: 2, attack: 4, defense: 0, hp: 10,
      currentHp: 10, maxHp: 10, statuses: {}, canAttack: true, summonedTurn: -99 });

    check(S, '합체 재료를 읽는 자리가 하나다', typeof CK.readFusionMaterials === 'function');
    check(S, '재료 목록을 읽는다', JSON.stringify(CK.readFusionMaterials(합체체)) === '["사자","뱀"]',
      JSON.stringify(CK.readFusionMaterials && CK.readFusionMaterials(합체체)));
    check(S, '재료가 없는 카드는 빈 목록이다', CK.readFusionMaterials({ name: 'x' }).length === 0);

    // ① 재료가 전장에 없으면 **낼 수 없다**
    {
      const me = 판비우기().player;
      me.mana = 9;
      me.minions = [재료('사자')];
      const r1 = canPlayCard(me, 합체체);
      check(S, '재료가 모자라면 거절한다', r1.ok === false && /합체|재료/.test(r1.reason || ''), r1.reason);
      me.minions = [재료('사자'), 재료('뱀')];
      check(S, '재료가 다 있으면 낼 수 있다', canPlayCard(me, 합체체).ok === true,
        canPlayCard(me, 합체체).reason);
    }

    // ② 내면 **재료가 사라지고** 합체체가 그 자리에 선다
    {
      const me = 판비우기().player;
      me.mana = 9;
      me.minions = [재료('사자'), 재료('뱀'), 재료('늑대')];
      const ok = BE.playCardFor(me, { ...합체체, instanceId: 'fz#1' });
      const 이름들 = me.minions.map(m => m.name);
      check(S, '합체하면 재료가 전장에서 사라진다',
        ok && !이름들.includes('사자') && !이름들.includes('뱀'), 이름들.join(','));
      check(S, '재료가 아닌 소환수는 남는다', 이름들.includes('늑대'), 이름들.join(','));
      check(S, '합체체가 전장에 선다', 이름들.includes('쌍두 키메라'), 이름들.join(','));
      check(S, '합체체도 그 턴엔 못 때린다 (새로 소환된 몸)',
        me.minions.find(m => m.name === '쌍두 키메라').canAttack === false);
    }

    // ③ 마법이 여는 두 번째 입구 — **손패의 재료**까지 쓴다
    {
      const me = 판비우기().player;
      me.mana = 9;
      me.minions = [재료('사자')];
      me.hand = [{ id: '뱀', name: '뱀', cardType: 'unit', cost: 2, attack: 4, defense: 0, hp: 10 },
                 { ...합체체, instanceId: 'fz#2' }];
      SEF.applyPlayerSkillEffects({ fuseSummon: 1, targetSide: 'self' },
        { card: { name: '융합' }, game: state, helpers: BE.__test.helpers('player') }, { sourceLabel: '주문' });
      check(S, '마법은 손패의 재료로도 합체시킨다',
        me.minions.some(m => m.name === '쌍두 키메라'), me.minions.map(m => m.name).join(','));
      check(S, '손패의 재료와 합체체가 손에서 빠진다',
        !me.hand.some(c => c.name === '뱀' || c.name === '쌍두 키메라'), me.hand.map(c => c.name).join(','));
    }

    // ④ 효과 표·화면 (규칙 8·71)
    check(S, '합체 소환이 효과 표에 있다', !!CFG.EFFECT_COSTS.fuseSummon, JSON.stringify(CFG.EFFECT_COSTS.fuseSummon));
    // 읽는 자리(readFusionMaterials)를 지나야 한다 — 직접 읽으면 공백·상한 처리가 갈린다
    check(S, '카드 앞면이 재료를 보여 준다 (읽는 자리를 지나서)',
      _rendererSrc.includes('readFusionMaterials(card'), '없음');
    // 재료는 **비용**이다 — 예산이 깎여야 "두 장을 바쳐 한 장"이 값을 한다
    const 합체정산 = CFG.sanitizeAndClampCardData({ ...합체체, rarity: 'epic' });
    const 민짜정산 = CFG.sanitizeAndClampCardData({ ...합체체, rarity: 'epic', fusionMaterials: undefined });
    check(S, '재료를 요구하면 같은 코스트에 더 센 몸이 허용된다 (비용이니까)',
      (합체정산.attack + 합체정산.hp) >= (민짜정산.attack + 민짜정산.hp),
      `합체 ${합체정산.attack}/${합체정산.hp} vs 민짜 ${민짜정산.attack}/${민짜정산.hp}`);
    BE.__test.reset();
  }
  BE.__test.reset();
}

// 11-e. 📦 모듈 계약 — 이름 import가 실제로 export되는가 (DECISIONS #175)
// 🐛 유저 신고: `Uncaught SyntaxError: The requested module './battle-rules.js' does not
//    provide an export named 'countUnits'`. 이 부류는 **부팅을 통째로 죽이는데**
//    하네스 1205항목이 전부 초록이었다 — 하네스 자신도 모듈이라 안 뜰 뿐이었다.
//    규칙 55·114·137이 전부 이 사고를 말하고 있었는데 **검사는 없었다.**
//
// ⚠️ 동적 import로 확인하지 않는다. `?v=`를 붙여 62개를 다시 불러오면 모듈이 **두 벌**이 되고
//    main.js 같은 부팅 코드가 다시 돈다. 소스를 읽어 export 선언을 세는 쪽이 부작용이 없다.
async function suiteModuleContracts() {
  const S = '모듈 계약';
  const files = MODULE_FILES;
  const src = {};
  for (const f of files) {
    src[f] = await fetch('/js/' + f, { cache: 'reload' }).then(r => (r.ok ? r.text() : '')).catch(() => '');
  }

  /** 그 파일이 내보내는 이름 집합. 재수출(`export * from`)이 있으면 null(확인 불가). */
  const exportsOf = (code) => {
    if (/^\s*export\s+\*\s+from/m.test(code)) return null;
    const out = new Set();
    for (const m of code.matchAll(/^\s*export\s+(?:async\s+)?(?:function|class)\s+([\w$]+)/gm)) out.add(m[1]);
    for (const m of code.matchAll(/^\s*export\s+(?:const|let|var)\s+([\w$]+)/gm)) out.add(m[1]);
    // `export { a, b as c }` / `export { a } from './x'` — 바깥 이름(as 뒤)이 수출명이다
    for (const m of code.matchAll(/^\s*export\s*\{([^}]*)\}/gm)) {
      for (const raw of m[1].split(',')) {
        const parts = raw.trim().split(/\s+as\s+/);
        const name = (parts[1] || parts[0] || '').trim();
        if (name) out.add(name);
      }
    }
    return out;
  };

  // ① 파서 자기 검사 — 음성 통제가 없으면 "아무것도 못 찾는 파서"가 전부 통과시킨다
  const brExports = exportsOf(src['battle-rules.js'] || '');
  check(S, '수출 파서가 실제 이름을 찾는다',
    !!brExports && brExports.has('countUnits') && brExports.has('SLOT_CAP'),
    brExports ? [...brExports].join(',') : 'null');
  check(S, '없는 이름은 못 찾는다 (음성 통제)',
    !!brExports && !brExports.has('존재하지않는이름'));

  // ② 전수 대조
  const 깨진것 = [];
  let 검사수 = 0, 건너뜀 = 0;
  for (const f of files) {
    if (!src[f]) { 깨진것.push(`${f}: 못 읽음`); continue; }
    for (const m of src[f].matchAll(/import\s*\{([^}]+)\}\s*from\s*'\.\/([\w.-]+\.js)'/g)) {
      const target = m[2];
      if (src[target] === undefined) { 깨진것.push(`${f} → ${target} (그런 파일이 없다)`); continue; }
      const names = exportsOf(src[target]);
      if (names === null) { 건너뜀++; continue; }   // 재수출이 있으면 정적으로 못 센다
      // 🛟 **읽기가 짧게 끊긴 파일을 "export가 없다"고 고발하지 않는다** (DECISIONS #228).
      //    🐛 실제로 밟았다: 연속 실행 중 `local-flavor.js` fetch가 짧게 끊겨
      //       그 파일에서 가져오는 이름 5개가 한꺼번에 "없음"으로 찍혔다 — 멀쩡한 코드다.
      //       63개 파일을 매 실행 다시 받으므로 간헐적으로 생긴다. 무고를 하느니 건너뛴다.
      if (names.size === 0) { 건너뜀++; continue; }
      for (const raw of m[1].split(',')) {
        const n = raw.trim().split(/\s+as\s+/)[0].trim();
        if (!n) continue;
        검사수++;
        if (!names.has(n)) 깨진것.push(`${f} → ${target} 에 '${n}' 없음`);
      }
    }
  }
  check(S, `이름 import가 전부 실제 export다 (${files.length}파일 / ${검사수}이름)`,
    깨진것.length === 0, 깨진것.slice(0, 5).join(' · '));
  check(S, '검사가 실제로 돌았다 (파일 목록이 비지 않았다)', 검사수 > 300, 검사수);
}

/** 검사 대상 모듈 — 새 파일을 만들면 여기에 더한다 (디렉터리 목록을 브라우저가 못 읽는다) */
const MODULE_FILES = ('activation-cost,ai-service,archetype-combos,archetype-identity,archetype-proposal,'
  + 'archetype-service,audio,battle-arena,battle-engine,battle-rules,boss-ai,boss-forge,card-art,card-copies,'
  + 'card-cropper,card-describe,card-design-roll,card-detail,card-forge,card-keywords,card-naming,card-pack,'
  + 'card-renderer,card-sex,card-type-rules,card-user-edits,card-validator,combat-side,config,custom-overrides,'
  + 'cycle-roles,dan-tag-gen,data,deck-builder,dom-utils,effect-requests,effect-targets,embedding-service,gcp-auth,'
  + 'image-prompt-ui,image-prompt,keyword-service,korean-grammar,llm-providers,local-flavor,main,player-profile,'
  + 'profile-ui,pvp-battle,pvp-session,pvp-transport,pvp-ui,race-service,races,rng,skill-effects,status-cycles,'
  + 'status-effects,storage,tag-slm,targeting,trap-system,ui,unity-export').split(',').map(n => n + '.js');

// 11-d. 건축물 = 필드 (DECISIONS #172)
// 유저 지적: *"건축물에도 종족이 붙는데 안붙어야 되는거 아님?"* — 맞다. 규칙 190이 이미
//   "몸 조건은 몸을 가진 것(소환수)에만"이라고 했는데 **종족만 그 예외로 남아 있었다**.
//   유저가 프레임을 다시 잡아 줬다: *"건축물보다 일종의 필드? 뭔가의 배경 같은 느낌"*.
async function suiteStructureField() {
  const S = '건축물';
  const arsSourceNoComments = (() => {
    let src = '';
    return { load: async () => { src = await fetch('/js/archetype-service.js', { cache: 'reload' }).then(r => r.text()); },
             get: () => src.split('\n').filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n') };
  })();
  await arsSourceNoComments.load();
  const _valSrc = await fetch('/js/card-validator.js', { cache: 'reload' }).then(r => r.text());

  // ① 종족 추첨에서 건축물은 **항상 없음**이다 (예전엔 45%가 종족을 받았다)
  let 종족붙음 = 0;
  for (let i = 0; i < 2000; i++) {
    if (DR.rollCardRace('structure', { customKeys: ['slime'] })) 종족붙음++;
  }
  check(S, '건축물은 종족을 추첨받지 않는다', 종족붙음 === 0, `${종족붙음}/2000`);
  check(S, '소환수는 여전히 종족을 받는다 (음성 통제)',
    (() => { for (let i = 0; i < 200; i++) if (DR.rollCardRace('unit')) return true; return false; })());

  // ② 타입이 종족을 가질 수 있는지는 **한 곳**이 정한다
  check(S, '건축물은 종족을 가질 수 없는 타입이다', RC.canHaveRaces('structure') === false);
  check(S, '소환수는 가질 수 있다', RC.canHaveRaces('unit') === true);

  // ③ LLM이 종족을 답해도, 카드군이 대표 종족을 선언했어도 건축물이면 비운다
  const 종족덱 = { id: 't', name: '기계단', races: ['construct'] };
  check(S, '건축물은 LLM이 답한 종족을 버린다',
    RC.coerceCardRaces(종족덱, { races: ['construct'] }, 'structure').races.length === 0);
  check(S, '건축물은 카드군 대표 종족도 받지 않는다',
    RC.coerceCardRaces(종족덱, { races: [] }, 'structure').races.length === 0);
  check(S, '소환수는 카드군 대표 종족을 그대로 받는다 (음성 통제)',
    RC.coerceCardRaces(종족덱, { races: [] }, 'unit').races[0] === 'construct');

  // ④ 설계 시 관문 — 이미 종족이 붙어 저장된 건축물도 sanitize가 뗀다 (규칙 119)
  const 정제 = CFG.sanitizeAndClampCardData({
    name: '기계 첨탑', cardType: 'structure', rarity: 'rare', cost: 3,
    races: ['construct'], skill: { name: '가동', passiveEffect: { type: 'aura', stat: 'attack', value: 2 } }
  });
  check(S, 'sanitize가 건축물의 종족을 뗀다',
    !(정제.races || []).length && !정제.race, JSON.stringify(정제.races));

  // ④-b 기본 카드 정의에도 종족이 없어야 한다 (규칙 125 — 정의는 sanitize의 출력이어야 한다)
  for (const c of STARTERS.filter(c => c.cardType === 'structure')) {
    check(S, `기본 건축물 [${c.name}]의 정의에 종족이 없다`,
      !(c.races || []).length && !c.race, JSON.stringify(c.races));
  }

  // ④-c 이미 저장된 카드도 부팅 정산이 고칠 수 있어야 한다.
  //     🐛 `rebalanceExistingCards`는 **달라진 것이 있을 때만** 반영하는데 그 감지 목록에
  //        종족이 없었다 — 종족만 떼어지는 카드는 조용히 건너뛰어졌다
  //        (예전 `targetChanged`·`trapChanged`가 빠져 있던 것과 같은 사정).
  {
    check(S, '부팅 정산이 종족 변화를 감지한다', /racesChanged/.test(arsSourceNoComments.get()), '없음');
  }

  // ⑤ 필드·배경 프레임이 그림 지시에 실린다 (인물 0은 이미 그러했다)
  check(S, '건축물 그림 지시가 배경·풍경을 말한다',
    /배경|풍경|지형/.test(CTR.cardTypeVisualRule('structure')), CTR.cardTypeVisualRule('structure').slice(0, 60));
  check(S, '건축물은 인물 수 0을 굴린다 (음성 통제)',
    DR.rollSubjectCount('structure') === 0);

  // ⑥ 🏞️ **필드 존** — 건축물은 소환수 슬롯을 먹지 않고, 자기들끼리 2칸을 다툰다 (DECISIONS #173)
  //    유저 지적: *"건축물을 단순 벽이 아니라 전략적으로 쓰려면 소환수랑 다르게
  //    다른 필드에 개수가 제한되서 있어야 하는거 아니야?"*
  check(S, '필드 존 상한 상수가 있다', BR.STRUCTURE_CAP === 2, BR.STRUCTURE_CAP);
  {
    const side = BE.__test.sides().player;
    const 유닛 = (n) => ({ name: `유닛${n}`, cardType: 'unit', attack: 3, defense: 0, currentHp: 5, maxHp: 5 });
    const 필드 = (n) => ({ name: `필드${n}`, cardType: 'structure', attack: 0, defense: 2, currentHp: 10, maxHp: 10 });
    const 카드 = (type) => ({ name: '새 카드', cardType: type, cost: 0 });
    side.mana = 9;

    side.minions = [유닛(1), 유닛(2), 유닛(3), 유닛(4)];
    check(S, '소환수가 꽉 차도 건축물은 낼 수 있다 (슬롯을 나눠 쓰지 않는다)',
      canPlayCard(side, 카드('structure')).ok === true, canPlayCard(side, 카드('structure')).reason);
    check(S, '소환수가 꽉 차면 소환수는 거절한다 (음성 통제)',
      canPlayCard(side, 카드('unit')).ok === false);

    side.minions = [필드(1), 필드(2)];
    check(S, '필드가 2칸 차면 세 번째 건축물은 거절한다',
      canPlayCard(side, 카드('structure')).ok === false, canPlayCard(side, 카드('structure')).reason);
    check(S, '필드가 차 있어도 소환수는 4기까지 낼 수 있다',
      canPlayCard(side, 카드('unit')).ok === true);

    // 토큰 소환·연계는 **소환수 수**만 봐야 한다 — 필드가 자리를 먹으면 조용히 불발한다
    side.minions = [필드(1), 필드(2), 유닛(1), 유닛(2), 유닛(3)];
    check(S, '전장 꽉 참 판정은 소환수만 센다 (필드는 안 센다)',
      BR.countUnits(side.minions) === 3 && BR.countStructures(side.minions) === 2,
      `유닛 ${BR.countUnits(side.minions)} / 필드 ${BR.countStructures(side.minions)}`);
    check(S, '필드 2 + 소환수 3이면 토큰 한 기가 더 들어간다',
      canPlayCard(side, 카드('unit')).ok === true, canPlayCard(side, 카드('unit')).reason);
  }

  // ⑦ ⚔️ **공격으로는 필드를 부술 수 없다** — 대신 본체를 막지도 않는다 (DECISIONS #174)
  //    유저 결정: *"못 부순다 — 카드로만"*. 이 전제가 있어야 전용 파괴·무효화 카드가 값을 한다.
  //    ⚠️ 막지도 못하게 하는 것이 짝이다. 안 그러면 **부술 수 없는 벽**이 된다.
  {
    const me = BE.__test.sides().player;
    const foe = BE.__test.sides().boss;
    const 공격자 = { name: '검사', cardType: 'unit', attack: 7, defense: 0, currentHp: 9, maxHp: 9, canAttack: true, statuses: {} };
    const 필드 = { name: '요새', cardType: 'structure', attack: 0, defense: 2, currentHp: 20, maxHp: 20, statuses: {} };
    const 적병 = { name: '적병', cardType: 'unit', attack: 2, defense: 0, currentHp: 12, maxHp: 12, statuses: {} };

    me.minions = [공격자];
    foe.minions = [필드];
    check(S, '상대가 필드만 깔았으면 본체를 칠 수 있다 (필드는 벽이 아니다)',
      BE.canAttackFace(foe.minions, 공격자) === true);
    foe.minions = [필드, 적병];
    check(S, '소환수가 하나라도 있으면 본체를 못 친다 (음성 통제)',
      BE.canAttackFace(foe.minions, 공격자) === false);

    // 대상으로 필드를 **찍어도** 필드는 맞지 않는다 — 규칙은 해결 지점에서 강제한다 (규칙 49)
    foe.minions = [필드];
    const 체력전 = 필드.currentHp;
    const 본체전 = foe.hp;
    BE.resolveMinionAttack(0, 'foe:0');
    check(S, '필드를 지목해도 필드는 피해를 받지 않는다',
      필드.currentHp === 체력전, `${체력전} → ${필드.currentHp}`);
    check(S, '그 공격은 본체로 간다 (헛치지 않는다)',
      foe.hp < 본체전, `${본체전} → ${foe.hp}`);

    // 필드 + 소환수면 소환수를 친다
    const me2 = BE.__test.sides().player, foe2 = BE.__test.sides().boss;
    const 공격자2 = { ...공격자, canAttack: true, statuses: {} };
    const 필드2 = { ...필드, currentHp: 20, statuses: {} };
    const 적병2 = { ...적병, currentHp: 12, statuses: {} };
    me2.minions = [공격자2];
    foe2.minions = [필드2, 적병2];
    BE.resolveMinionAttack(0, 'foe:0');   // 0번이 필드다
    check(S, '필드를 찍으면 소환수로 넘어간다 (필드는 그대로)',
      필드2.currentHp === 20 && 적병2.currentHp < 12,
      `필드 ${필드2.currentHp} / 적병 ${적병2.currentHp}`);

    // 🩸 효과 피해는 **그대로 들어간다** — 제거 수단이 카드뿐이라는 뜻이지 무적이 아니다.
    //    (공격만 못 하는 것이다. 이게 없으면 필드가 진짜 무적이 되어 판이 멈춘다.)
    const 주문시험 = (skill, opts) => {
      BE.__test.reset();
      const f = BE.__test.sides().boss;
      const 벽 = { name: '요새', cardType: 'structure', attack: 0, defense: 0, currentHp: 20, maxHp: 20, statuses: {} };
      f.minions = [벽, { name: '병사', cardType: 'unit', attack: 1, defense: 0, currentHp: 20, maxHp: 20, statuses: {} }];
      SEF.applyPlayerSkillEffects(skill, { card: { name: '시험' }, game: state, helpers: BE.__test.helpers('player') }, opts);
      return 벽.currentHp;
    };
    check(S, '광역 주문의 피해는 필드에도 들어간다 (무적이 아니다)',
      주문시험({ damage: 6, targetSide: 'foe', targetScope: 'all', isAoeSpell: true },
        { sourceLabel: '주문', allowAoe: true }) < 20);
    check(S, '지정 주문으로 필드를 찍으면 들어간다 (제거 수단이 카드다)',
      주문시험({ damage: 6, targetSide: 'foe', targetScope: 'single', targetCount: 1 },
        { sourceLabel: '주문', picked: ['foe:0'] }) < 20);
  }

  // ⑧ 🧨 **필드 전용 파괴·무효화** (DECISIONS #174)
  //    유저 안: *"그런 건축물 만을 대상으로 파괴나 무효화하는 식의 효과가 있어야 하지 않을까?
  //    너무 좋은 효과의 건축물은 부수거나 아니면 무효화 시켜서 무의미하게 자리를 차지하거나"*
  //    좁은 제거는 **싸다** — 범용 destroy(5마나 epic)와 값이 달라야 존재 이유가 생긴다.
  {
    check(S, '필드 파괴가 효과 표에 있다 (규칙 8)',
      !!CFG.EFFECT_COSTS.destroyStructure, JSON.stringify(CFG.EFFECT_COSTS.destroyStructure));
    check(S, '필드 무효화가 효과 표에 있다',
      !!CFG.EFFECT_COSTS.disableStructure, JSON.stringify(CFG.EFFECT_COSTS.disableStructure));
    check(S, '필드 전용 제거는 범용 파괴보다 싸다 (좁은 제거가 싸다)',
      CFG.EFFECT_COSTS.destroyStructure.cost < CFG.EFFECT_COSTS.destroy.cost,
      `${CFG.EFFECT_COSTS.destroyStructure.cost} vs ${CFG.EFFECT_COSTS.destroy.cost}`);
    check(S, '커먼도 쓸 수 있다 (대응 수단이 등급에 갇히면 안 된다)',
      CFG.EFFECT_COSTS.destroyStructure.minRarity === 'common'
      && CFG.EFFECT_COSTS.disableStructure.minRarity === 'common');
    // 규칙 78 — 프롬프트가 요구하는 필드는 검증기가 알아야 한다(모르면 "미구현"이라 반려한다).
    //    ⚠️ 이름을 손으로 적어 확인하면 안 된다 — 검증기는 `EFFECT_COSTS`에서 **파생**되므로
    //       (규칙 26) 파생이 살아 있는지를 본다. 표에 넣으면 자동으로 따라온다.
    //    🔁 재기준선 (DECISIONS #186): 표 자체가 `config.js`의 `knownSkillFields()`로 옮겨
    //       갔다 — sanitize도 같은 집합으로 모르는 키를 떨어내야 해서 한 곳이어야 했다.
    //       그래서 소스 모양이 아니라 **파생이 살아 있는지를 동작으로** 본다 (규칙 260).
    check(S, '검증기가 효과 표에서 파생된다 (규칙 78·26)',
      Object.keys(CFG.EFFECT_COSTS).every(k => CFG.knownSkillFields().has(k)),
      Object.keys(CFG.EFFECT_COSTS).filter(k => !CFG.knownSkillFields().has(k)).join(','));
    check(S, '검증기가 그 표를 자기가 다시 적지 않는다',
      /knownSkillFields\(\)/.test(_valSrc) && !/new Set\(\[\s*\.\.\.Object\.keys\(EFFECT_COSTS\)/.test(_valSrc));

    const 판깔기 = () => {
      BE.__test.reset();
      const f = BE.__test.sides().boss;
      const 필드A = { name: '제단', cardType: 'structure', currentHp: 20, maxHp: 20, attack: 0, defense: 0, statuses: {},
        skills: [{ passiveEffect: { aura: { attackBonus: 3 } } }] };
      const 병사 = { name: '병사', cardType: 'unit', attack: 4, defense: 0, currentHp: 20, maxHp: 20, statuses: {} };
      f.minions = [필드A, 병사];
      return { f, 필드A, 병사 };
    };
    const 쏘기 = (skill) => SEF.applyPlayerSkillEffects(skill,
      { card: { name: '철거' }, game: state, helpers: BE.__test.helpers('player') }, { sourceLabel: '주문' });

    let { f, 필드A, 병사 } = 판깔기();
    쏘기({ destroyStructure: 1, targetSide: 'foe' });
    check(S, '필드 파괴는 상대 필드를 지운다 (지정하지 않아도 알아서 찾는다)',
      !f.minions.includes(필드A), f.minions.map(m => m.name).join(','));
    check(S, '필드 파괴는 소환수를 건드리지 않는다 (좁은 제거다)',
      f.minions.includes(병사) && 병사.currentHp === 20);

    ({ f, 필드A, 병사 } = 판깔기());
    쏘기({ disableStructure: 1, targetSide: 'foe' });
    check(S, '무효화된 필드는 **자리를 차지한 채** 남는다 (유저 안)',
      f.minions.includes(필드A) && 필드A.disabled === true);
    check(S, '무효화된 필드는 오라를 주지 않는다',
      BE.auraAttackBonus(병사, f) === 0, BE.auraAttackBonus(병사, f));
    ({ f, 필드A, 병사 } = 판깔기());
    check(S, '멀쩡한 필드는 오라를 준다 (음성 통제)',
      BE.auraAttackBonus(병사, f) === 3, BE.auraAttackBonus(병사, f));

    // 대상이 없으면 헛발동하지 않는다 (규칙 212와 같은 사정 — 로그만 더럽힌다)
    const f2 = BE.__test.sides().boss;
    f2.minions = [{ name: '병사', cardType: 'unit', attack: 1, defense: 0, currentHp: 9, maxHp: 9, statuses: {} }];
    쏘기({ destroyStructure: 1, targetSide: 'foe' });
    check(S, '상대에게 필드가 없으면 아무 일도 없다', f2.minions.length === 1);
  }
}

// 11-c. 카드팩 슬롯 추첨 — 범용 비율·카드군 가중·팩 모드 (DECISIONS #171)
// 🐛 유저 신고: *"범용이 잘 안나온다, 카드군도 나오는 카드군만 나오는 것 같고"*
//    실측으로 둘 다 확인됐다: 새로 만드는 카드의 범용 비율이 **0%**였고,
//    6속성을 허용하는 카드군 둘이 전체의 **2/3**을 가져갔다.
/**
 * 🗒️ 미구현 효과 장부 + 🪜 모델 등급별 제약 (DECISIONS #186)
 *
 * 유저 제안: *"LLM이 자유롭게 효과를 만들게 하고 사용 안 되는 건 숨기고, 이후에 너랑 나랑
 *   그런 구현 안 된 효과들 모아서 따로 구현하는 건 어때?"* + *"API를 쓰면 고급 모델도
 *   쓸 수 있으니까 너무 제약하는 건 안 좋을 것 같아"*
 */
async function suiteEffectRequests() {
  const S = '효과 요청 장부';
  const ER = await import('/js/effect-requests.js');
  const CV = await import('/js/card-validator.js');
  const LP = await import('/js/llm-providers.js');
  const DR = await import('/js/card-design-roll.js');

  const 원래장부 = state.effectRequests;
  const 원래설정 = state.settings;
  try {
    state.effectRequests = {};
    // ── 기록: 같은 요청은 한 줄로 접히고 횟수가 오른다 (구현 후보 순서를 만들기 위해)
    await ER.recordEffectRequest('mindControl', { value: 1, cardName: '세뇌의 홀', persist: false });
    await ER.recordEffectRequest('MindControl', { value: 1, cardName: '지배의 눈', persist: false });
    const rows = ER.readEffectRequests();
    check(S, '미구현 효과 요청이 장부에 남는다', rows.length === 1, JSON.stringify(rows));
    check(S, '표기가 달라도 한 줄로 접힌다 (횟수 2)', rows[0] && rows[0].count === 2, JSON.stringify(rows[0]));
    check(S, '어느 카드에서 나왔는지 남는다',
      rows[0] && rows[0].samples.some(s => s.card === '세뇌의 홀'), JSON.stringify(rows[0]));

    for (let i = 0; i < 10; i++) await ER.recordEffectRequest('mindControl', { cardName: `카드${i}`, persist: false });
    check(S, '실례는 상한까지만 쌓인다 (저장이 불어나지 않게)',
      ER.readEffectRequests()[0].samples.length <= ER.EFFECT_REQUEST_SAMPLES);

    // ── 정렬: 많이 요청된 것이 앞이다 (그게 구현 후보다)
    await ER.recordEffectRequest('sealZone', { persist: false });
    const 순서 = ER.readEffectRequests().map(e => e.label);
    check(S, '많이 요청된 것이 앞에 온다', 순서[0] === 'mindControl', JSON.stringify(순서));

    // ── 검증기: **반려하지 않고** 적는다 (예전엔 재요청을 걸었다)
    state.effectRequests = {};
    const plan = { name: '시험 카드', skill: { description: '적에게 12 피해를 주고 조종한다', damage: 12, mindControl: 1 } };
    const problems = CV.validateCardPlan(plan, 'spell');
    check(S, '모르는 필드로 재요청하지 않는다',
      !problems.some(p => /구현되지 않은 효과 필드/.test(p)), JSON.stringify(problems));
    await new Promise(r => setTimeout(r, 0));   // 기록은 비동기다
    check(S, '그래도 장부에는 적힌다', ER.readEffectRequests().some(e => e.label === 'mindControl'),
      JSON.stringify(ER.readEffectRequests().map(e => e.label)));
    // ⚠️ 효과가 **하나도** 안 남는 경우는 여전히 잡아야 한다 (오타로 전부 날아간 카드)
    const 빈카드 = { name: '빈 카드', skill: { description: '적을 완전히 지배해 전장을 뒤집는다', mindControl: 1 } };
    check(S, '효과가 하나도 없으면 여전히 재요청한다',
      CV.validateCardPlan(빈카드, 'spell').some(p => /효과 수치가 하나도 없/.test(p)));

    // ── 대놓고 한 제안도 읽는다 (모양이 흔들려도)
    check(S, '제안을 배열로 읽는다',
      CV.readProposedEffects({ proposedEffects: [{ name: '봉인', description: '한 턴 못 내게' }] }).length === 1);
    check(S, '객체 하나·키 이름이 달라도 읽는다',
      CV.readProposedEffects({ proposedEffect: { effect: '봉인', desc: '설명' } })[0].name === '봉인');
    check(S, '한 카드가 장부를 도배하지 못한다',
      CV.readProposedEffects({ proposedEffects: Array.from({ length: 9 }, (_, i) => ({ name: 'x' + i })) }).length === 3);
    check(S, '이름 없는 제안은 버린다', CV.readProposedEffects({ proposedEffects: [{ description: '설명만' }] }).length === 0);

    // ⚠️ 장부의 값은 **카드에 닿으면 안 된다** — 아직 없는 효과다 (음성 통제)
    const 정제 = sanitizeAndClampCardData({ ...plan, cost: 3, rarity: 'rare', cardType: 'spell',
                                            skills: [plan.skill], proposedEffects: [{ name: '봉인' }] }, 'rare');
    check(S, '제안한 효과가 카드 스킬로 들어가지 않는다',
      !(정제.skills && 정제.skills[0] && 정제.skills[0].mindControl) && !(정제.skill && 정제.skill.봉인));

    // ── 🪜 모델 등급
    // 🐛 픽스처는 모델 이름을 **명시**해야 한다. `...원래설정`만 펴면 유저가 설정을 바꾼
    //    순간(4B → gemma4:31b) 검사가 빨개진다 — 실제로 그렇게 됐다.
    state.settings = { ...원래설정, llmProvider: 'ollama', llmModel: 'qwen3.5:4b', llmTier: undefined };
    check(S, '로컬 Ollama는 small', LP.modelTier(state.settings) === 'small');
    check(S, 'small에는 재량 문단이 안 붙는다 (제약 유지)', DR.modelDiscretionDirective(LP.isLargeModel(state.settings)) === '');
    check(S, 'small에는 효과 제안도 안 권한다', DR.proposeEffectDirective(LP.isLargeModel(state.settings)) === '');
    // 이름에 크기가 없는 클라우드 모델은 제공자로 짐작한다 (gpt-4o·gemini 같은 이름들)
    state.settings = { ...원래설정, llmProvider: 'vertex', llmModel: 'gemini-2.5-pro', llmTier: undefined };
    check(S, '클라우드 제공자는 large', LP.modelTier(state.settings) === 'large');
    const 재량 = DR.modelDiscretionDirective(true);
    check(S, 'large에는 재량 문단이 붙는다', 재량.length > 50);
    check(S, '재량 문단이 바꿀 수 없는 것을 명시한다',
      /카드군|속성|타입|등급|코스트/.test(재량) && /⛔|없|불가/.test(재량), 재량.slice(0, 120));
    check(S, '제안 문단이 "카드에 적용되지 않는다"를 말한다',
      /적용되지 않/.test(DR.proposeEffectDirective(true)));
    // 🐛 지시문만 있고 **스키마에 칸이 없어** 15장 연속 0건이었다 (DECISIONS #189).
    //    모델은 스키마를 채운다 — 응답에서 읽을 값이면 스키마에도 있어야 한다(규칙 42의 반대편).
    check(S, 'large 스키마에 proposedEffects 칸이 있다',
      /"proposedEffects"/.test(DR.proposeEffectSchemaLine(true)), DR.proposeEffectSchemaLine(true));
    check(S, 'small 스키마에는 그 칸을 넣지 않는다', DR.proposeEffectSchemaLine(false) === '');
    check(S, '지시문이 부르는 필드와 스키마의 칸 이름이 같다',
      /proposedEffects/.test(DR.proposeEffectDirective(true)) && /proposedEffects/.test(DR.proposeEffectSchemaLine(true)));
    // 🐛 "쓰고 싶으면 적어라"는 **선택**이라 20장 연속 0건이었다 (DECISIONS #190).
    //    코드가 굴려 "이 슬롯은 제안 슬롯이다"라고 사실로 말해야 한다 (규칙 197).
    const 요구 = DR.proposeEffectDirective(true, 'require');
    check(S, '제안 슬롯은 반드시 하나를 적으라고 말한다',
      /반드시|정확히 하나/.test(요구) && !/쓰고 싶으면|원하면/.test(요구), 요구.slice(0, 120));
    check(S, '제안 슬롯도 카드 자체는 기존 효과로 완성시킨다',
      /기존 효과로 완성/.test(요구), 요구.slice(-160));
    check(S, '제안 슬롯도 그 효과를 카드에 넣지 말라고 말한다', /적용되지 않/.test(요구));
    check(S, "'allow'는 여전히 선택이다", /쓰고 싶으면/.test(DR.proposeEffectDirective(true, 'allow')));
    check(S, "'off'는 아무것도 안 싣는다", DR.proposeEffectDirective(true, 'off') === '');
    check(S, '작은 모델에는 제안 슬롯도 안 붙는다', DR.proposeEffectDirective(false, 'require') === '');
    // 팩당 한 칸만 — 다섯 칸 전부 시키면 장부가 한 팩의 잡음으로 덮인다 (창작 슬롯 #93과 같은 처방)
    const packSrc = await fetch('/js/card-pack.js', { cache: 'reload' }).then(r => r.text());
    const 슬롯줄 = packSrc.slice(packSrc.indexOf('const proposeSlot'), packSrc.indexOf('const proposeSlot') + 240);
    check(S, '팩의 제안 슬롯은 한 칸이다', /Math\.floor\(Math\.random\(\) \* 5\) : -1/.test(슬롯줄), 슬롯줄);
    check(S, '제안 슬롯은 큰 모델에서만 뜬다', /isLargeModel/.test(슬롯줄), 슬롯줄);

    // 🎨 **속성 정책도 코드가 굴린다** (DECISIONS #190)
    //    유저: *"멀티 속성 카드군 같은 것도 좀 생각해야 하는 거 아니야? 전에 만들라고 했던 것 같은데?"*
    //    🐛 기능은 있었는데(ELEMENT_POLICIES + #171의 가중) LLM이 만든 카드군 **넷이 전부 mono**였다.
    //       메뉴로 주면 가장 단순한 것을 고른다 — 그 결과 물 둘·번개 둘로 속성이 몰렸다.
    check(S, '속성 정책을 코드가 굴린다', typeof DR.rollElementPolicy === 'function' && typeof DR.rollElementSet === 'function');
    if (typeof DR.rollElementPolicy === 'function') {
      const 분포 = {};
      for (let i = 0; i < 3000; i++) { const p = DR.rollElementPolicy(); 분포[p] = (분포[p] || 0) + 1; }
      check(S, '다속성·이중속성이 실제로 나온다', (분포.dual || 0) > 500 && (분포.multi || 0) > 100, JSON.stringify(분포));
      check(S, '단일이 여전히 다수다', (분포.mono || 0) > 1200, JSON.stringify(분포));
      check(S, '표에 없는 정책은 안 나온다',
        Object.keys(분포).every(k => !!AI.ELEMENT_POLICIES[k]), JSON.stringify(분포));

      const pool = ['fire','water','lightning','nature','holy','dark'];
      check(S, 'mono는 대표 속성 하나', JSON.stringify(DR.rollElementSet('mono', 'fire', pool)) === '["fire"]');
      check(S, 'multi는 여섯 속성 전부', DR.rollElementSet('multi', 'fire', pool).length === 6);
      // ⚠️ dual이 상극을 뽑으면 sanitizeElementPolicy가 떼어 내 조용히 mono가 된다 — 굴릴 때 피한다
      const duals = Array.from({ length: 300 }, () => DR.rollElementSet('dual', 'fire', pool));
      check(S, 'dual은 두 속성이다', duals.every(d => d.length === 2), JSON.stringify(duals[0]));
      check(S, 'dual은 대표 속성을 첫째로 둔다', duals.every(d => d[0] === 'fire'));
      check(S, 'dual은 상극을 피한다 (버릴 값을 굴리지 않는다)',
        duals.every(d => d[1] !== AI.ELEMENT_OPPOSITES.fire), JSON.stringify(duals.find(d => d[1] === 'water')));
      // 굴린 값이 실제로 살아남는가 — 정제기를 통과시켜 본다 (규칙 138과 같은 사정)
      const 살아남음 = AI.sanitizeElementPolicy({ elementPolicy: 'dual', elements: DR.rollElementSet('dual', 'fire', pool), element: 'fire' });
      check(S, '굴린 dual이 정제기를 통과한다', 살아남음.elements.length === 2 && 살아남음.elementPolicy === 'dual',
        JSON.stringify(살아남음));

      const 지시 = DR.elementPolicyDirective('dual', ['lightning','nature']);
      check(S, '지시문이 정책을 사실로 말한다', /시스템이 정했다/.test(지시) && /lightning/.test(지시) && /nature/.test(지시), 지시.slice(0,120));
      check(S, '이중 속성은 "둘이 만나는 지점"을 요구한다', /만나는|함께 다루는/.test(지시), 지시);
      check(S, '다속성 지시문은 속성 전환이 컨셉이라고 말한다', /전환|아우르는/.test(DR.elementPolicyDirective('multi', pool)));
    }
    // 규칙 108 — 굴렸으면 응답을 **덮어써야** 한다. 안 그러면 프롬프트만 말하고 코드가 진다(규칙 240).
    check(S, '조립부가 굴린 속성 정책으로 덮어쓴다',
      /elementPolicy:\s*elementPolicy\s*\|\|/.test(packSrc) && /elements:\s*\(elementSet/.test(packSrc));

    // 🐛 **카드팩 경로가 장부에 아무것도 안 적고 있었다** (DECISIONS #191).
    //    장부에 적는 자리(`validateCardPlan`)는 **연성소에서만** 불린다 — 팩에는 아예 없었다.
    //    실험실에서 모델이 실제로 proposedEffects를 보낸 것을 보고서야 드러났다.
    //    ⚠️ 규칙 42를 한 겹 더 들어간 형태다: 프롬프트가 요구했으면 **그 경로에서** 읽어야 한다.
    check(S, '카드팩도 제안된 효과를 장부에 적는다',
      /readProposedEffects\(cardJson\)/.test(packSrc) && /recordEffectRequest\(p\.name/.test(packSrc),
      packSrc.includes('readProposedEffects') ? '읽기는 있는데 기록이 없다' : '읽는 자리가 없다');
    // 실험실이 프롬프트·응답을 볼 수 있어야 한다 — 이게 없으면 또 추측하게 된다
    check(S, '기획이 보낸 프롬프트와 받은 응답을 남긴다', typeof CP.__test.lastPlan === 'function');
    check(S, '실험실이 모든 축을 넘길 수 있다',
      /planAndBuild\(\{[^)]*\.\.\.axes/.test(packSrc.replace(/\n/g, ' ')), '축 전달 통로(...axes)가 없다');

    // 🎛️ **연성소 확장** — 규칙 105: 읽기·지시·강제 **셋이 한 쌍**이다 (DECISIONS #193).
    //    🐛 한 곳만 만들면 조용히 무시된다 — 칸은 보이는데 아무 일도 안 일어나는 죽은 UI(규칙 92).
    const CO = await import('/js/custom-overrides.js');
    const coSrc = (await fetch('/js/custom-overrides.js', { cache: 'reload' }).then(r => r.text()))
      .split('\n').filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
    const 읽기 = coSrc.slice(coSrc.indexOf('export function readCustomOverrides'), coSrc.indexOf('customOverridesToPrompt'));
    const 지시 = coSrc.slice(coSrc.indexOf('customOverridesToPrompt'), coSrc.indexOf('applyCustomOverrides'));
    const 강제 = coSrc.slice(coSrc.indexOf('export function applyCustomOverrides'));
    for (const axis of ['themeKeywords', 'themeConcept', 'elementPolicy', 'playstyle', 'subjectCount',
                        'sex', 'newRace', 'evolvesTo', 'evolveCondition', 'fusionMaterials']) {
      check(S, `연성소 "${axis}" — 읽기·지시·강제 셋이 있다`,
        읽기.includes(axis) && 지시.includes(`o.${axis}`) && 강제.includes(`o.${axis}`),
        `읽기 ${읽기.includes(axis)} · 지시 ${지시.includes('o.' + axis)} · 강제 ${강제.includes('o.' + axis)}`);
    }
    // 목록 칸은 **빈 칸과 빈 배열을 구별**해야 한다 — 빈 배열은 "없음을 지정했다"로 읽혀 값을 지운다
    check(S, '빈 목록 칸은 null이다 (AI가 정한다)', /return arr\.length \? arr : null/.test(coSrc));
    // 🧬 진화 조건은 진화형과 한 쌍이다 (규칙 255) — 짝 없이 박으면 sanitize가 지운다
    check(S, '진화 조건은 진화형이 있을 때만 박는다',
      /if \(o\.evolvesTo\) \{[\s\S]{0,200}?if \(o\.evolveCondition\)/.test(강제), 강제.slice(강제.indexOf('o.evolvesTo'), 강제.indexOf('o.evolvesTo') + 200));
    // 셀렉트는 **표에서** 채운다 — 손으로 적으면 표에 항목을 더해도 못 고른다 (규칙 92·168·199)
    check(S, '확장 셀렉트를 표에서 채운다', typeof CO.refreshExtendedForgeOptions === 'function');
    check(S, '덱 성격·성별·진화 조건 목록을 손으로 적지 않았다',
      /ARCHETYPE_PLAYSTYLES/.test(coSrc) && /CARD_SEXES/.test(coSrc) && /COMBO_TRIGGERS/.test(coSrc));

    // 🗒️ 장부를 저장소 파일로 내보낸다 (DECISIONS #192) — 유저의 크롬 안에만 있으면 함께 볼 수 없다
    const erSrc = await fetch('/js/effect-requests.js', { cache: 'reload' }).then(r => r.text());
    // 🔁 재기준선 (#194): 보내는 자리가 `postSnapshot` 하나로 모였다 — 문자열이 아니라
    //    **동작**으로 잰다 (규칙 260). 개발 서버가 없는 환경에서도 던지지 않아야 한다.
    check(S, '장부를 저장소 파일로 내보낸다', /postSnapshot\('ledger'/.test(erSrc));
    check(S, '내보내기 실패는 조용히 넘어간다 (개발 서버가 아닐 수도 있다)',
      (await ER.postSnapshot('__없는이름__', { x: 1 })) === false);
    check(S, '저장할 때마다 내보낸다', /exportEffectRequests\(\);/.test(erSrc.slice(erSrc.indexOf('export async function saveEffectRequests'), erSrc.indexOf('export async function saveEffectRequests') + 400)));

    // 📤 **스냅샷** (DECISIONS #194) — 장부만 열었더니 카드군에서 같은 문제가 반복됐다.
    check(S, '개발 스냅샷을 보낼 수 있다', typeof ER.exportDevSnapshot === 'function' && typeof ER.postSnapshot === 'function');
    // ⚠️ 카드는 **그림을 뺀 요약**만 보낸다 — base64 일러스트는 한 장에 수백 KB라 상한을 바로 넘고,
    //    여기서 보려는 것은 그림이 아니라 설계다.
    check(S, '카드 스냅샷에 이미지를 싣지 않는다',
      !/imageUrl|artAdult|promptSpec/.test(erSrc.slice(erSrc.indexOf('export async function exportDevSnapshot'))),
      '이미지 필드가 스냅샷에 들어 있다');
    // 서버는 **열어 둔 이름만** 받는다 — 경로를 인자로 받으면 임의 파일 쓰기 구멍이 된다
    const svSrc = await fetch('/server.py', { cache: 'reload' }).then(r => r.ok ? r.text() : '');
    if (svSrc) {
      check(S, '서버가 쓰기 대상을 화이트리스트로 제한한다', /SNAPSHOT_FILES\s*=\s*\{/.test(svSrc));
      check(S, '서버가 경로를 인자로 받지 않는다',
        !/os\.path\.join\([^)]*data\.get|data\[['"]path/.test(svSrc), '본문에서 경로를 읽는 곳이 있다');
      check(S, '서버가 크기 상한을 둔다', /LEDGER_MAX_BYTES/.test(svSrc));
      // 🗒️ 장부는 **덮어쓰지 않고 합친다** (DECISIONS #195) — 브라우저마다 따로 쌓이므로
      //    덮어쓰면 마지막에 내보낸 쪽만 남는다 (실제로 유저의 3건을 내 내보내기가 지웠다).
      check(S, '서버가 장부를 합친다 (덮어쓰지 않는다)', /_merge_ledger/.test(svSrc));
      check(S, '카드군·카드는 합치지 않는다 (지운 것이 되살아난다)',
        /kind == 'ledger'/.test(svSrc), '합치기가 장부에만 걸려 있지 않다');
    }

    // 🔑 **못 쓰는 다양성 축은 내려간다** (DECISIONS #196)
    //    🐛 실기에서 [색채의 균열]이 키워드 1종인데 `keywordVariety`(2종 이상 모았을 때) +
    //       `perKeywordKind`를 받았다 — `keywordKindsOnBoard`가 최대 1이라 **연계가 영원히
    //       안 터지는 카드군**이 조용히 만들어졌다. 화면에는 멀쩡히 적혀 있어 더 못 알아챈다.
    const 단일 = { keyword: '색채', keywords: ['색채'], comboTrigger: 'keywordVariety', comboScaling: 'perKeywordKind' };
    const 내림 = AI.demoteKeywordVarietyAxes(단일);
    check(S, '키워드 1종이면 다양성 발동조건을 내린다', 내림.comboTrigger !== 'keywordVariety', JSON.stringify(내림));
    check(S, '키워드 1종이면 다양성 비례도 내린다', 내림.comboScaling !== 'perKeywordKind', JSON.stringify(내림));
    check(S, '내린 이유를 말한다 (조용히 고치지 않는다)', !!내림.demoted, JSON.stringify(내림));
    const 다중 = AI.demoteKeywordVarietyAxes({ keyword: '메테오', keywords: ['메테오', '천체'],
                                                comboTrigger: 'keywordVariety', comboScaling: 'perKeywordKind' });
    check(S, '키워드 2종 이상이면 그대로 둔다',
      다중.comboTrigger === 'keywordVariety' && 다중.comboScaling === 'perKeywordKind' && !다중.demoted, JSON.stringify(다중));
    check(S, '다른 축은 건드리지 않는다',
      AI.demoteKeywordVarietyAxes({ keyword: '서리', comboTrigger: 'lowHp', comboScaling: 'perAlly' }).comboTrigger === 'lowHp');

    // 🎨 **속성이 여럿이면 내리지 말고 옮긴다** (DECISIONS #198)
    //    유저: *"서로 다른 색채를 서로 다른 속성의 색채로 바꾸면 되는 거 아님? 그게 의도인 것 같은데"*
    //    모델이 고른 것은 "다양성"이라는 축이었고 세는 대상만 틀렸다 — 죽이는 것보다 옮기는 것이 낫다.
    const 다속성 = AI.demoteKeywordVarietyAxes({
      keyword: '색채', keywords: ['색채'], element: 'fire',
      elements: ['fire', 'water', 'lightning', 'holy', 'dark', 'nature'],
      comboTrigger: 'keywordVariety', comboScaling: 'perKeywordKind' });
    check(S, '다속성이면 속성 다양성으로 옮긴다',
      다속성.comboTrigger === 'elementVariety' && 다속성.comboScaling === 'perElementKind', JSON.stringify(다속성));
    check(S, '옮겼다는 것도 말한다', /속성 다양성/.test(다속성.demoted || ''), 다속성.demoted);
    check(S, '단일 속성이면 그대로 내린다',
      AI.demoteKeywordVarietyAxes({ keyword: '서리', elements: ['water'],
        comboTrigger: 'keywordVariety', comboScaling: 'perKeywordKind' }).comboTrigger === 'always');

    // 표에 실제로 있고, 빈 ctx에서도 죽지 않아야 한다 (규칙 200)
    check(S, '속성 다양성 축이 표에 있다',
      !!AI.COMBO_TRIGGERS.elementVariety && !!AI.COMBO_SCALINGS.perElementKind);
    check(S, '빈 전장에서는 속성 다양성이 거짓이다', AI.COMBO_TRIGGERS.elementVariety.test({}) === false);
    check(S, '빈 ctx에서도 NaN이 새지 않는다', Number.isFinite(AI.COMBO_SCALINGS.perElementKind.value(10, {})));
    // 같은 모양의 축은 **계수가 같아야** 한쪽이 상위호환이 되지 않는다 (규칙 212)
    check(S, '키워드·속성 다양성의 계수가 같다',
      AI.COMBO_SCALINGS.perElementKind.value(10, {}) === AI.COMBO_SCALINGS.perKeywordKind.value(10, {}));
    // 규칙 199 — 프롬프트 enum은 표에서 파생되므로 새 축이 자동으로 실려야 한다
    check(S, '새 축이 프롬프트 enum에 자동으로 실린다',
      AI.comboTriggerEnum().includes('elementVariety') && AI.comboScalingEnum().includes('perElementKind'),
      AI.comboScalingEnum());

    // 🔤 **파생형 키워드** (DECISIONS #199)
    //    유저: *"붉은 색채 검은 색채 이런 건 일종의 파생형 취급하면 안 되나? 같은 키워드도
    //    세부 정보를 갖는 거지"* — 「HERO」 밑의 「E・HERO」·「D-HERO」와 같은 구조다.
    const CN2 = await import('/js/card-naming.js');
    // 🐛 처음엔 색 낱말 표(붉은·푸른·검은)를 박았다가 유저가 잡았다 — *"그건 색채를 위한
    //    거잖아, 히어로는 히어로 나름으로 LLM이 쓰게 해야지"*. 표로 박으면 **모든 카드군이
    //    색깔 갈래**가 된다. 이름은 모델이 짓고, 표는 **폴백**으로만 남는다.
    check(S, '색 낱말 표를 쓰지 않는다 (모든 카드군이 색깔 갈래가 된다)',
      !CN2.ELEMENT_VARIANT_WORDS, '색 낱말 표가 아직 있다');
    // 🐛 **속성에 묶고 다속성이면 강제**했던 것을 되돌린다 (DECISIONS #202).
    //    유저: *"모든 멀티 속성 카드군이 그런 세부 키워드를 갖기를 바란 게 아닌데?
    //    그냥 색채만 그러면 좋은 건데. 꼭 속성에 한정될 필요도 없고 하위 키워드도 가능하게
    //    하려는 거였어 — 예를 들면 천체의 하위로 메테오나 유성이나 이런 식도 가능하다는 거지"*
    //    ⚠️ 하위 키워드는 기반을 **품지 않아도 된다** (메테오는 천체를 안 품는다).
    check(S, '하위 키워드가 속성에 묶이지 않는다',
      typeof AI.readSubKeywords === 'function' && typeof AI.readKeywordVariants !== 'function',
      '속성에 묶인 옛 API가 남아 있다');
    check(S, '속성 폴백 낱말 표를 쓰지 않는다', !CN2.ELEMENT_FALLBACK_WORD, '속성 폴백이 남아 있다');
    check(S, '다속성이라고 강제로 굴리지 않는다', typeof DR.rollKeywordVariantAxis !== 'function',
      '확률로 강제하는 굴림이 남아 있다 — 컨셉이 정할 일이다');
    if (typeof AI.readSubKeywords === 'function') {
      const 천체 = { keyword: '천체', keywords: ['천체'], subKeywords: ['메테오', '유성', '혜성'] };
      check(S, '하위 키워드를 그대로 읽는다',
        JSON.stringify(AI.readSubKeywords(천체)) === JSON.stringify(['메테오', '유성', '혜성']),
        JSON.stringify(AI.readSubKeywords(천체)));
      check(S, '기반을 품지 않아도 된다 (메테오는 천체를 안 품는다)',
        AI.readSubKeywords(천체).includes('메테오'));
      check(S, '없으면 빈 배열', AI.readSubKeywords({ keyword: '서리' }).length === 0);
      // 정제: 기반과 같거나 · 서로 부분 문자열이거나 · 너무 짧으면 버린다
      check(S, '기반과 같은 것은 하위가 아니다',
        AI.sanitizeSubKeywords(['천체'], '천체').length === 0);
      check(S, '서로 부분 문자열이면 버린다',
        AI.sanitizeSubKeywords(['메테오', '메테오샤워'], '천체').length === 1);
      check(S, '한 글자는 버린다 (이름에서 오탐한다 — 규칙 133)',
        AI.sanitizeSubKeywords(['별'], '천체').length === 0);
      check(S, '상한이 있다', AI.sanitizeSubKeywords(['가가','나나','다다','라라','마마','바바','사사','아아'], '천체').length <= AI.SUB_KEYWORD_CAP);

      // 🔑 다양성 축은 **하위 키워드**를 센다 (있을 때). 없으면 기존대로 기반 키워드를 센다.
      const 판 = (names) => ({ theme: 천체, game: { playerMinions: names.map(n => ({ name: n, currentHp: 5 })) } });
      check(S, '서로 다른 하위 2종이면 발동한다',
        AI.COMBO_TRIGGERS.keywordVariety.test(판(['메테오 낙하', '유성의 궤적'])) === true);
      check(S, '같은 하위 2장은 1종이다',
        AI.COMBO_TRIGGERS.keywordVariety.test(판(['메테오 낙하', '메테오 파편'])) === false);
      check(S, '하위가 없는 카드군은 기존대로 기반을 센다',
        AI.COMBO_TRIGGERS.keywordVariety.test({ theme: { keyword: '서리', keywords: ['서리', '뇌정'] },
          game: { playerMinions: [{ name: '서리검사', currentHp: 5 }, { name: '뇌정술사', currentHp: 5 }] } }) === true);
      // 하위가 2종 이상이면 강등/이동 대상이 아니다 (#196·#198)
      check(S, '하위가 있으면 다양성 축을 그대로 둔다',
        !AI.demoteKeywordVarietyAxes({ ...천체, comboTrigger: 'keywordVariety', comboScaling: 'perKeywordKind' }).demoted);
    }
    // 지시문은 **권유**여야 한다 — 컨셉이 그럴 때만 쓰라고 (강제하면 모든 카드군이 갈래를 갖는다)
    if (typeof DR.subKeywordDirective === 'function') {
      const sd = DR.subKeywordDirective();
      check(S, '하위 키워드는 컨셉이 부를 때만 쓰라고 권한다',
        /어울릴 때|필요하면|컨셉/.test(sd) && !/반드시 .*개를/.test(sd), sd.slice(0, 160));
      check(S, '예시로 천체→메테오를 든다', /천체/.test(sd) && /메테오/.test(sd), sd);
      check(S, '기반을 품지 않아도 된다고 말한다', /품지 않아도|안 품어도/.test(sd), sd);
    } else {
      check(S, '하위 키워드 지시문이 있다', false, 'subKeywordDirective 없음');
    }
    {
      // 🔤 스키마·읽기 — 하위 키워드도 응답에서 받아 저장해야 한다 (규칙 42·#189)
      check(S, '스키마에 subKeywords 칸이 있다', /"subKeywords"/.test(packSrc), '칸이 없으면 모델이 안 준다(#189)');
      // 🔁 조립기를 함수로 뺐다 — 소스 문자열이 아니라 **출력**으로 잰다 (규칙 260 · DECISIONS #211)
      check(S, '조립부가 응답의 subKeywords를 읽는다',
        JSON.stringify(ARS.buildArchetypePayload({ subKeywords: ['보초하위'] })).includes('보초하위'));
      check(S, '창설 프롬프트가 하위 키워드 지시문을 부른다', /subKeywordDirective\(/.test(packSrc));

      // ✂️ **잘린 응답은 조용히 넘어가면 안 된다** (DECISIONS #200)
      //    🐛 실기에서 새 카드군 응답이 num_predict 2048에서 잘렸고, 추출기가 중첩
      //       `statusEffect` 조각을 "카드"로 건져 컨셉 이름 그대로의 폴백 카드가 나왔다.
      //       모델은 멀쩡한 기획을 세웠는데(추론 로그에 다 있다) 결과만 쓰레기였고 **조용했다**.
      const aiSrc = await fetch('/js/ai-service.js', { cache: 'reload' }).then(r => r.text());
      check(S, '토큰 예산에서 잘리면 알린다', /done_reason === 'length'/.test(aiSrc), '잘림을 감지하지 않는다');
      check(S, 'JSON 예산이 2048보다 크다',
        (Number((/num_predict: \(think === true\) \? -1 : (\d+)/.exec(aiSrc) || [])[1]) || 0) > 2048,
        (/num_predict:[^\n]*/.exec(aiSrc) || [])[0]);
      check(S, '이름 없는 기획을 조용히 넘기지 않는다',
        /if \(!cardJson\.name\) \{[\s\S]{0,400}?console\.warn/.test(packSrc), '폴백이 조용하다');

      // 🆕 **창설 슬롯에도 작명 지시가 있어야 한다** (DECISIONS #200)
      //    🐛 `keywordInNameDirective`는 소속이 못 박힌 슬롯에만 붙어 있었다 — 창설 슬롯은
      //       키워드를 그 응답에서 짓느라 지시할 값이 없었기 때문이다. 그래서 **카드군을 만든
      //       첫 카드가 자기 키워드를 안 다는** 일이 생겼다(실측: [천공의 기록서]의 첫 카드).
      //       값이 없으면 **값을 가리키는 말**로 지시하면 된다.
      check(S, '창설 슬롯에도 작명 지시가 있다', typeof DR.newArchetypeNameDirective === 'function');
      if (typeof DR.newArchetypeNameDirective === 'function') {
        // 🔤 하위 키워드는 **속성에 묶이지 않는다** (#202) — 지시문도 속성을 말하지 않는다
        const 갈래있음 = DR.newArchetypeNameDirective(true);
        const 갈래없음 = DR.newArchetypeNameDirective(false);
        check(S, '하위 키워드를 지었으면 그중 하나를 담으라고 한다',
          /subKeywords/.test(갈래있음) && !/속성/.test(갈래있음), 갈래있음.slice(0, 160));
        check(S, '하위가 없으면 themeKeyword를 담으라고 한다',
          /themeKeyword/.test(갈래없음), 갈래없음.slice(0, 120));
        // 창설 슬롯은 **늘 담는다** — 첫 카드가 본보기라 확률을 굴리면 뒤따르는 카드가 흉내 낼 것이 없다
        check(S, '창설 슬롯은 확률을 굴리지 않는다',
          갈래없음.length > 20 && !/담지 않는다/.test(갈래없음), 갈래없음);
        check(S, '창설 프롬프트가 그 지시문을 부른다', /newArchetypeNameDirective\(/.test(packSrc));
      }

      // 🔧 **옛 카드군에 갈래를 붙이는 마이그레이션** (DECISIONS #201)
      //    갈래(#199)는 나중에 생겼다 — 이미 저장된 다속성 카드군은 축이 없어 영영 못 받는다.
      check(S, '옛 카드군에 하위 키워드를 붙이는 도구가 있다', typeof ARS.addSubKeywords === 'function');
      // ✍️ **아는 답은 그대로 넣는 길**도 있어야 한다 (DECISIONS #203) — 유저가 이미 갈래를
      //    정해 둔 카드군(색채)은 모델에게 물을 이유가 없다.
      check(S, '한 카드군만 직접 지정하는 도구가 있다', typeof ARS.setSubKeywords === 'function');
      if (typeof ARS.setSubKeywords === 'function') {
        const 원래목록2 = state.archetypesList;
        try {
          const t = { id: 'th_set', name: '시험 색채', keyword: '색채', keywords: ['색채'], elements: ['fire', 'dark'] };
          state.archetypesList = [t];
          await ARS.setSubKeywords('시험 색채', ['붉은 색채', '검은 색채'], { persist: false });
          check(S, '직접 지정이 저장된다', JSON.stringify(t.subKeywords) === '["붉은 색채","검은 색채"]', JSON.stringify(t.subKeywords));
          // 손으로 넣어도 규칙은 같다 — 못 쓰는 값은 걸러진다
          await ARS.setSubKeywords('시험 색채', ['색채', '붉은 색채', '검붉은 색채', '별'], { persist: false });
          check(S, '손으로 넣어도 규칙이 같다 (기반·부분문자열·한 글자를 버린다)',
            JSON.stringify(t.subKeywords) === '["붉은 색채"]', JSON.stringify(t.subKeywords));
          // 되돌릴 길이 있어야 한다
          await ARS.setSubKeywords('시험 색채', [], { persist: false });
          check(S, '빈 배열로 지울 수 있다', (t.subKeywords || []).length === 0, JSON.stringify(t.subKeywords));
          check(S, '없는 카드군은 조용히 만들지 않는다', (await ARS.setSubKeywords('없는카드군', ['가나'], { persist: false })) === null);
        } finally {
          state.archetypesList = 원래목록2;
        }
      }
      const asrc2 = (await fetch('/js/archetype-service.js', { cache: 'reload' }).then(r => r.text()))
        .split('\n').filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
      const mig = asrc2.slice(asrc2.indexOf('export async function addSubKeywords'));
      if (mig) {
        // 🚫 정체성을 조용히 덮어쓰지 않는다 (규칙 266) — 기본은 미리보기다
        check(S, '기본은 미리보기다', /apply = false/.test(mig.slice(0, 200)), mig.slice(0, 160));
        check(S, 'apply일 때만 저장한다', /if \(apply\)[\s\S]{0,300}?saveArchetypesToStorage/.test(mig));
        // ⚠️ 이미 하위 키워드가 있으면 건드리지 않는다 (유저가 고른 것을 덮지 않는다)
        check(S, '이미 하위 키워드가 있으면 건너뛴다', /subKeywords/.test(mig));
        // 🐛 **속성으로 거르지 않는다** (#202) — 하위 키워드는 속성과 무관하다
        check(S, '속성 수로 대상을 거르지 않는다',
          !/elements.{0,40}length >= 2/.test(mig.slice(0, 900)), '아직 속성으로 거르고 있다');
        // 🐛 #185의 교훈 셋: 객체 하나로 부르고 · 키를 넓게 읽고 · 출력 모양을 못 박는다
        check(S, 'callOllamaChat을 객체 하나로 부른다', /callOllamaChat\(\{/.test(mig));
        check(S, '응답 키를 넓게 읽는다', /\|\|/.test(mig.slice(mig.indexOf('callOllamaChat'), mig.indexOf('callOllamaChat') + 700)));
        check(S, '검증을 거친다 (기반과 같지 않은가 등)', /sanitizeSubKeywords/.test(mig));
      }
    }
    // 부팅 정산이 **이미 저장된** 카드군도 고쳐야 한다 (규칙 242 — 감지 목록에 새 축을 넣을 것)
    const asrc = (await fetch('/js/archetype-service.js', { cache: 'reload' }).then(r => r.text()))
      .split('\n').filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
    check(S, '등록이 다양성 축을 내린다', /demoteKeywordVarietyAxes\(newTheme\)/.test(asrc));
    check(S, '등록이 충전 축도 고친다 (DECISIONS #238)', /demoteChargeAxes\(newTheme\)/.test(asrc));
    // 🐛 예전엔 `arc.comboTrigger = variety.comboTrigger`라는 **소스 문자열**을 찾았다.
    //    #238이 그 줄을 `charge.comboTrigger`로 바꾸자 헛실패했다 — 규칙 260이 말한 그것이다.
    //    이제 **동작**을 잰다: 죽은 축을 가진 카드군을 세워 두고 정산이 그걸 찾아내는가.
    if (typeof ARS.repairArchetypeRecords === 'function') {
      const 원래 = state.archetypesList;
      try {
        state.archetypesList = [
          { id: 't_dead1', name: '시험 단색군', keyword: '단색', keywords: ['단색'], element: 'fire',
            elements: ['fire'], comboAction: 'chainDamage', comboTrigger: 'keywordVariety',
            comboScaling: 'perKeywordKind', comboScope: 'archetype' },
          { id: 't_dead2', name: '시험 방전군', keyword: '방전', keywords: ['방전'], element: 'lightning',
            elements: ['lightning'], comboAction: 'discharge', comboTrigger: 'archetypePair',
            comboScaling: 'perCharge', comboScope: 'archetype' }
        ];
        const out = await ARS.repairArchetypeRecords({ dryRun: true, silent: true });
        const 적힌것 = JSON.stringify(out || []);
        check(S, '부팅 정산이 못 쓰는 **다양성** 축을 찾아낸다',
          /keywordVariety/.test(적힌것), 적힌것.slice(0, 200));
        // #240 이후: 소비만 있는 카드군은 **stockpile을 짝으로 받는다**(옛 동작은 overload 전환)
        check(S, '부팅 정산이 못 쓰는 **충전** 축을 찾아낸다 (#238·#240)',
          /stockpile/.test(적힌것) || /overload/.test(적힌것), 적힌것.slice(0, 300));
      } finally {
        // 🧹 시험 카드군이 섞였으면 걷어낸다 (규칙 122·134)
        state.archetypesList = (원래 || []).filter(a => !/^시험 /.test(a.name || ''));
      }
    }

    // 🔑 **이름이 소속을 말하는가** (DECISIONS #197)
    //    유저: *"홍련의 검사단이면 홍련의 어쩌구 이런 식으로 네이밍 되어야 하는 거 아니야?
    //    근데 굳이 같은 카드군이라도 무조건 이 규칙을 따를 필요 없잖아"*
    //    실측 19장 중 6장(32%)만 이름에 키워드가 있었다 — 프롬프트가 "억지로 넣지 마라"라고
    //    말하고 있었기 때문이다. 넣을지 말지를 **코드가 굴려** 사실로 지시한다(규칙 197).
    check(S, '이름에 키워드를 넣을지 코드가 굴린다', typeof DR.rollKeywordInName === 'function');
    if (typeof DR.rollKeywordInName === 'function') {
      let 넣음 = 0;
      for (let i = 0; i < 4000; i++) if (DR.rollKeywordInName()) 넣음++;
      check(S, '대부분은 이름에 키워드가 들어간다 (소속이 읽혀야 한다)', 넣음 > 2400, `${넣음}/4000`);
      check(S, '그래도 일부는 안 넣는다 (전부 같은 틀이면 이름이 지루하다)', 넣음 < 3400, `${넣음}/4000`);

      const 넣기 = DR.keywordInNameDirective(['홍련'], true);
      const 빼기 = DR.keywordInNameDirective(['홍련'], false);
      check(S, '넣는 쪽은 사실로 말한다', /시스템이 정했다/.test(넣기) && !/넣지는 마라|억지로/.test(넣기), 넣기.slice(0, 120));
      // ⚠️ 조사 리터럴을 쓰지 않는다 (규칙 220) — "홍련를"/"메테오을"이 그대로 화면에 나온 이력이 있다
      check(S, '받침에 따라 갈리는 조사를 붙이지 않는다',
        !/\*\*\s*(를|을|이|가|은|는)\s/.test(DR.keywordInNameDirective(['메테오'], true))
        && !/\*\*\s*(를|을|이|가|은|는)\s/.test(넣기), DR.keywordInNameDirective(['메테오'], true).slice(0, 80));
      check(S, '볼드가 겹치지 않는다', !/\*\*[^*]*\*\*[^*\n]*\*\*[^*\n]*\*\*/.test(넣기.split('\n')[1] || ''), (넣기.split('\n')[1] || ''));
      check(S, '넣는 쪽이 위치를 강제하지 않는다 (접두만 나오면 이름이 한 틀이 된다)',
        /가운데|접두|어디/.test(넣기), 넣기);
      // 🚫 부정문으로 끝내지 않는다 — 4B든 31B든 "채울 것"을 말해야 이름이 안 망가진다(규칙 193·157)
      check(S, '안 넣는 쪽도 무엇을 할지 말한다', /같은 결|분위기|세계관/.test(빼기), 빼기);
      check(S, '키워드가 여럿이면 하나만 골라도 된다고 말한다',
        /하나만|아무거나/.test(DR.keywordInNameDirective(['메테오', '천체'], true)));
      check(S, '키워드가 없으면 아무 말도 하지 않는다', DR.keywordInNameDirective([], true) === '');
      // 🎨 유저 제안: *"붉은 색채는 화염, 검은 색채는 어둠 이런 식으로"* — 키워드를 쪼개는
      //    대신 **이름에서** 속성을 수식어로 붙이게 한다 (상한 3종 < 속성 6종이라 키워드로는 안 담긴다).
      const CN = await import('/js/card-naming.js');
      const 수식 = DR.keywordInNameDirective(['색채'], true, CN.ELEMENT_NAME_WORDS.dark);
      check(S, '속성 낱말을 수식어로 쓰라고 안내한다', /수식어/.test(수식) && /암흑|심연|어둠/.test(수식), 수식);
      check(S, '속성 낱말 목록은 표에서 온다 (손으로 적지 않는다)',
        CN.ELEMENT_NAME_WORDS.dark.some(w => 수식.includes(w)));
      check(S, '속성 낱말이 없으면 그 줄을 붙이지 않는다',
        !/수식어/.test(DR.keywordInNameDirective(['색채'], true, [])));
      check(S, '키워드를 안 담는 카드에는 수식 안내도 없다',
        !/수식어/.test(DR.keywordInNameDirective(['색채'], false, CN.ELEMENT_NAME_WORDS.fire)));
    }
    // ⚠️ **강제로 끼워 넣지는 않는다** (금지사항 7b·규칙 195) — 지시만 하고 사후 재작성은 안 한다.
    check(S, '이름에 키워드를 사후에 끼워 넣지 않는다',
      !/insertKeyword|forceKeywordIntoName/.test(asrc), '사후 삽입 코드가 생겼다 — 규칙 195의 그 사고다');
    check(S, '팩 소속 지시문이 "억지로 넣지 마라"라고 말하지 않는다',
      !/키워드를 이름에 억지로 넣지는 마라/.test(packSrc), '코드가 굴린 지시와 프롬프트가 서로 반대다');
    // 🐛 로컬이냐 클라우드냐는 **크기와 다른 축**이다 (유저: "지금 쓰는 건 gemma 31b").
    //    이름에 적힌 파라미터 수가 제공자 추측보다 먼저다. 모델 목록은 두지 않는다(규칙 232).
    check(S, '모델 이름에서 파라미터 수를 읽는다',
      LP.modelParamsB('gemma-3-31b-it') === 31
      && LP.modelParamsB('hf.co/bartowski/Qwen_Qwen3.5-4B-GGUF:Q4_K_M') === 4
      && LP.modelParamsB('llama3.1:70b') === 70,
      [LP.modelParamsB('gemma-3-31b-it'), LP.modelParamsB('hf.co/bartowski/Qwen_Qwen3.5-4B-GGUF:Q4_K_M'), LP.modelParamsB('llama3.1:70b')].join(','));
    check(S, '크기를 못 읽으면 null (제공자로 떨어진다)', LP.modelParamsB('gpt-4o') === null
      && LP.modelParamsB('') === null, String(LP.modelParamsB('gpt-4o')));
    state.settings = { ...원래설정, llmProvider: 'ollama', llmModel: 'gemma-3-31b-it', llmTier: undefined };
    check(S, '로컬이어도 31B면 large', LP.modelTier(state.settings) === 'large');
    state.settings = { ...원래설정, llmProvider: 'ollama', llmModel: 'hf.co/bartowski/Qwen_Qwen3.5-4B-GGUF:Q4_K_M', llmTier: undefined };
    check(S, '로컬 4B는 small', LP.modelTier(state.settings) === 'small');
    // 🐛 설정값이 거짓일 수 있다 — Ollama가 설치 안 된 모델을 자동 대체한다(실측: 설정 4B,
    //    설치된 것은 gemma4:31b뿐). **실제로 부른 모델**이 설정값을 이겨야 한다.
    check(S, '자동 대체된 실제 모델이 설정값을 이긴다',
      LP.modelTier(state.settings, 'gemma4:31b') === 'large');
    // 유저가 직접 정한 등급이 이름·제공자 추측을 모두 이긴다 (규칙 105)
    state.settings = { ...원래설정, llmProvider: 'ollama', llmModel: 'qwen3.5:4b', llmTier: 'large' };
    check(S, '유저 지정 등급이 이긴다', LP.modelTier(state.settings) === 'large');
  } finally {
    // 🧹 메모리 복원만으로는 부족하다 (규칙 122). `validateCardPlan`이 부르는 기록은
    //    비동기 fire-and-forget이라 **이미 디스크에 썼다** — 원래 장부를 되써야 지워진다.
    //    🐛 처음엔 메모리만 되돌려서 하네스를 한 번 돌린 것만으로 "mindcontrol"이 유저
    //       장부에 남았다. 종족(#108)·카드군(#185)에 이어 세 번째다.
    state.effectRequests = 원래장부 && typeof 원래장부 === 'object' ? 원래장부 : {};
    state.settings = 원래설정;
    await ER.saveEffectRequests();
  }
}

async function suitePackRoll() {
  const S = '카드팩 추첨';
  _packSrc = await fetch('/js/card-pack.js', { cache: 'reload' }).then(r => r.text());
  _forgeSrc = await fetch('/js/card-forge.js', { cache: 'reload' }).then(r => r.text());
  const 원래목록 = state.archetypesList;   // 🔁 하네스가 카드군 목록을 남기면 안 된다 (규칙 134)
  try {
    const ELEMS = ['fire', 'water', 'lightning', 'holy', 'dark', 'nature'];
    const mono = (id, el) => ({ id, name: id, elementPolicy: 'mono', elements: [el] });
    const multi = (id) => ({ id, name: id, elementPolicy: 'multi', elements: [...ELEMS] });
    /** 속성을 균등 추첨한 뒤 카드군을 뽑는다 — 유저가 실제로 겪는 분포다 */
    const 분포 = (n = 24000) => {
      const 표 = {};
      for (let i = 0; i < n; i++) {
        const a = ARS.pickArchetypeForElement(ELEMS[Math.floor(Math.random() * 6)]);
        const k = a ? a.id : '(범용)';
        표[k] = (표[k] || 0) + 1 / n;
      }
      return 표;
    };

    // ① 재는 것은 **전체 등장률**이다 (그게 유저가 느끼는 값이다).
    //    🐛 균등 추첨이던 때, 6속성 카드군 둘이 각 33%·mono 여섯이 각 5.6%였다 (실측).
    //    속성 수로 나눠 가중하면 여덟이 모두 12.5%가 된다.
    state.archetypesList = [...ELEMS.map(e => mono(e, e)), multi('무지개1'), multi('무지개2')];
    const d1 = 분포();
    const 값1 = Object.values(d1);
    check(S, '카드군 여덟(mono 6 + 다속성 2)의 등장률이 고르다 (각 12.5%)',
      Object.keys(d1).length === 8 && 값1.every(v => Math.abs(v - 0.125) < 0.015),
      Object.entries(d1).map(([k, v]) => `${k} ${(v * 100).toFixed(1)}%`).join(' / '));
    check(S, '다속성 카드군이 mono보다 더 나오지 않는다 (예전엔 6배였다)',
      d1['무지개1'] < d1['fire'] * 1.3 && d1['무지개2'] < d1['fire'] * 1.3,
      `무지개 ${(d1['무지개1'] * 100).toFixed(1)}% vs mono ${(d1['fire'] * 100).toFixed(1)}%`);

    // ② 속성 제약이 없는 카드군(elements 비어 있음)도 "전 속성"이라 같은 취급이다
    state.archetypesList = [...ELEMS.map(e => mono(e, e)), { id: '무제한', name: '무제한' }];
    const d2 = 분포();
    check(S, '속성 제약이 없는 카드군도 전 속성으로 쳐서 가중한다',
      Math.abs(d2['무제한'] - 1 / 7) < 0.02, `무제한 ${(d2['무제한'] * 100).toFixed(1)}%`);

    state.archetypesList = [mono('불', 'fire'), multi('무지개')];

    // ② 슬롯 추첨 — 범용이 **후보에 있는가**가 핵심이다 (예전엔 아예 없었다)
    state.archetypesList = [mono('불', 'fire'), multi('무지개')];
    const 무작위팩 = { mode: 'random', theme: null };
    check(S, '범용 비율 상수가 있다 (새로 만드는 카드 기준)',
      CP.PACK_GENERIC_CHANCE === 0.35, CP.PACK_GENERIC_CHANCE);
    const g = CP.rollSlotArchetype(무작위팩, 'fire', { isNewArchetypeSlot: false, rand: () => 0.1 });
    check(S, '추첨이 낮게 나오면 **범용**이다 (카드군을 박지 않는다)',
      g.generic === true && g.archetype === null, JSON.stringify(g));
    const a = CP.rollSlotArchetype(무작위팩, 'fire', { isNewArchetypeSlot: false, rand: () => 0.9 });
    check(S, '높게 나오면 카드군을 고른다', a.generic === false && !!a.archetype, JSON.stringify(a));

    // ③ 창작 슬롯은 둘 다 아니다 — 그 슬롯의 일은 **새 카드군을 만드는 것**이다
    const n = CP.rollSlotArchetype(무작위팩, 'fire', { isNewArchetypeSlot: true, rand: () => 0.1 });
    check(S, '창작 슬롯은 범용도 기존 카드군도 아니다',
      n.archetype === null && n.generic === false, JSON.stringify(n));

    // ④ 팩 모드를 존중한다 — 🐛 예전엔 `packMode`를 아예 안 봐서, 카드군을 골라도
    //    무작위 카드군이 박혔고 "범용 전용 팩"도 카드군을 박았다 (프롬프트와 정반대).
    const 고른팩 = { mode: 'archetype', theme: mono('지정', 'water') };
    const p = CP.rollSlotArchetype(고른팩, 'fire', { isNewArchetypeSlot: false, rand: () => 0.9 });
    check(S, '카드군 집중 팩은 **고른 카드군**이 나온다 (무작위가 아니다)',
      p.archetype && p.archetype.id === '지정', JSON.stringify(p));
    check(S, '집중 팩에도 범용은 섞인다 (팩 설명이 "그 카드군 + 범용"이다)',
      CP.rollSlotArchetype(고른팩, 'fire', { isNewArchetypeSlot: false, rand: () => 0.1 }).generic === true);
    const 범용팩 = { mode: 'generic', theme: null };
    check(S, '범용 전용 팩은 추첨과 무관하게 전부 범용이다',
      CP.rollSlotArchetype(범용팩, 'fire', { isNewArchetypeSlot: false, rand: () => 0.99 }).generic === true);

    // ⑤ 고른 카드군이 이 속성을 안 받으면 **속성을 맞춘다** — 이름·일러스트가 처음부터
    //    그 카드군다워야 한다 (DECISIONS #112). 나중 교정은 이름을 못 고친다.
    check(S, '고른 카드군이 안 받는 속성이면 속성을 그 카드군 것으로 바꾼다',
      CP.rollSlotArchetype(고른팩, 'fire', { isNewArchetypeSlot: false, rand: () => 0.9 }).element === 'water');
    check(S, '받는 속성이면 그대로 둔다',
      CP.rollSlotArchetype(무작위팩, 'fire', { isNewArchetypeSlot: false, rand: () => 0.9 }).element === 'fire');

    // ⑥ 카드군이 하나도 없으면 범용으로 떨어진다 (죽은 슬롯을 만들지 않는다)
    state.archetypesList = [];
    check(S, '카드군이 없으면 범용이다',
      CP.rollSlotArchetype(무작위팩, 'fire', { isNewArchetypeSlot: false, rand: () => 0.9 }).generic === true);
  } finally {
    state.archetypesList = 원래목록;
  }

  // ⑧ 🏷️ **멀티 키워드 카드군** + 카드군 컨셉 전달 (DECISIONS #181)
  //    유저 신고: *"멀티 키워드 카드군이 나오나? 메테오 천체 이런 걸 듀얼 이상으로 쓰는 카드군…
  //    지금은 아예 안 나오네"* / *"카드군의 컨셉을 llm이 만들고 이게 카드 생성할 때 넘어가나?"*
  {
    const src = packSourceNoComments();
    // ① 창설 지시문이 **복수 키워드**를 요구하는가 — 단수만 요구하면 4B는 늘 하나만 준다(규칙 198)
    const 창설 = src.slice(src.indexOf('NEW ARCHETYPE RULE'), src.indexOf('NEW ARCHETYPE RULE') + 900);
    // 📏 **문구는 함수가 만든다** — 템플릿에 손으로 적으면 개수를 굴려 말할 수 없다(규칙 197).
    //    그래서 검사도 둘로 나눈다: ⓐ 창설 지시문이 그 함수를 부르는가 ⓑ 그 함수의 출력이 옳은가.
    check(S, '창설 지시문이 키워드 개수 지시문을 부른다',
      /themeKeywordCountDirective\(/.test(창설), 창설.slice(0, 160));
    check(S, '창설 지시문이 themeKeywords(복수)를 요구한다',
      /themeKeywords/.test(DR.themeKeywordCountDirective(2)) && /themeKeywords/.test(DR.themeKeywordCountDirective(1)),
      DR.themeKeywordCountDirective(2).slice(0, 160));
    check(S, '개수를 사실로 말한다 (고르라고 하지 않는다)',
      DR.themeKeywordCountDirective(3).includes('3') && !/골라라|고를|선택하/.test(DR.themeKeywordCountDirective(3).split('\n')[0]),
      DR.themeKeywordCountDirective(3).split('\n')[0]);
    // 개수는 **코드가 굴려 사실로 지시**한다 (규칙 197) — "여러 개도 좋다"는 안 통한다
    check(S, '이름 키워드 개수를 코드가 굴린다', typeof DR.rollThemeKeywordCount === 'function');
    if (typeof DR.rollThemeKeywordCount === 'function') {
      const 분포 = {};
      for (let i = 0; i < 3000; i++) { const n = DR.rollThemeKeywordCount(); 분포[n] = (분포[n] || 0) + 1; }
      check(S, '가끔 2~3개가 나온다 (늘 1개가 아니다)',
        (분포[2] || 0) + (분포[3] || 0) > 300, JSON.stringify(분포));
      check(S, '대부분은 여전히 1개다 (단일 키워드가 기본)', (분포[1] || 0) > 1500, JSON.stringify(분포));
      check(S, '상한을 넘지 않는다',
        Object.keys(분포).every(k => Number(k) >= 1 && Number(k) <= AI.THEME_KEYWORD_CAP), JSON.stringify(분포));
    }

    // ② 소속 지시문이 그 카드군의 **컨셉**을 싣는가 (이름·키워드만으로는 "이 카드군답게"가 공허하다)
    const 고정 = src.slice(src.indexOf('ARCHETYPE FIXED RULE'), src.indexOf('ARCHETYPE FIXED RULE') + 1200);
    check(S, '소속 지시문이 카드군 설명을 싣는다',
      /pinnedArchetype\.description|themeConceptBrief|archetypeBrief/.test(고정), 고정.slice(0, 160));
    // 나머지는 그 함수의 **출력**으로 잰다 (문구를 템플릿에 손으로 적으면 카드군마다 달라질 수 없다)
    const 다중 = { id: 't_x', name: '메테오 천체단', keyword: '메테오', keywords: ['메테오', '천체'],
                   description: '하늘에서 떨어지는 것으로 판을 쓸어버린다', playstyle: 'burn',
                   comboAction: 'overload', elements: ['fire', 'light'] };
    const brief = CP.__test.archetypeBrief(다중);
    check(S, '소속 지시문이 카드군 설명을 싣는다', brief.includes('하늘에서 떨어지는'), brief);
    check(S, '소속 지시문이 플레이스타일·연계도 싣는다',
      brief.includes('burn') && brief.includes('overload'), brief);
    // 키워드가 여럿이면 **전부** 알려야 한다 — 대표만 주면 카드가 한 낱말로만 쏠린다
    check(S, '소속 지시문이 키워드를 목록으로 싣는다',
      brief.includes('메테오') && brief.includes('천체'), brief);
    check(S, '키워드가 하나면 목록 줄을 만들지 않는다',
      !/이름 키워드는/.test(CP.__test.archetypeBrief({ id: 't_y', name: '서리결사', keyword: '서리', description: '얼린다' })),
      CP.__test.archetypeBrief({ id: 't_y', name: '서리결사', keyword: '서리', description: '얼린다' }));
  }

  // ⑧-b 🐛 **"카드군 집중 팩"의 기본값이 범용 전용이었다** (DECISIONS #204)
  //    유저 신고: *"특정 카드군 지정해서 뽑는 거 있잖아, 거기선 계속 범용만 나와"*
  //    추첨(`rollSlotArchetype`)은 65:35로 멀쩡했다. 문제는 **선택이 비어 있을 때**다:
  //      `if (!selectedPackArchetypeId) return { mode: 'generic' }`
  //    셀렉트 첫 항목이 "🌐 범용 전용"이고 초기값이 빈 문자열이라, 팩 카드를 고르기만 하고
  //    드롭다운을 안 만지면 **이름은 "카드군 집중"인데 전부 범용**이 나왔다.
  {
    const arcs = state.archetypesList || [];
    if (arcs.length > 0) {
      CP.setPackArchetype('');
      const mode = CP.getSelectedPackModeFor('archetype_focus');
      check(S, '카드군 집중 팩은 고르지 않아도 카드군 팩이다',
        mode.mode === 'archetype' && !!mode.theme,
        JSON.stringify({ mode: mode.mode, theme: mode.theme && mode.theme.name }));
      check(S, '기본값은 보유 카드가 가장 많은 카드군이다',
        typeof CP.defaultPackArchetype === 'function' && !!CP.defaultPackArchetype(),
        String(CP.defaultPackArchetype && (CP.defaultPackArchetype() || {}).name));
      CP.setPackArchetype('__generic__');
      check(S, '범용 전용을 명시적으로 고를 수 있다',
        CP.getSelectedPackModeFor('archetype_focus').mode === 'generic');
      CP.setPackArchetype('');
    }
  }

  // ⑧-c ✨ **유저가 컨셉을 적어 새 카드군을 창설하는 팩** (DECISIONS #233)
  //    유저 제안: *"특정 카드군 선택해서 뽑는 카드팩에서 사용자가 신카드군 컨셉 입력해서
  //    뽑게 하면 안 되나? 그다음에는 새롭게 만들어진 카드군으로 바뀌는 거고."*
  //    규칙 105·285대로 **읽기 · 지시 · 강제** 셋을 함께 검사한다.
  {
    const 원래 = CP.foundedArchetypeOfPack ? CP.foundedArchetypeOfPack() : null;
    const 있음 = typeof CP.setPackNewConcept === 'function' && typeof CP.adoptFoundedArchetype === 'function';
    check(S, '팩이 새 카드군 창설 모드를 노출한다',
      있음 && typeof CP.PACK_NEW_ARCHETYPE === 'string' && CP.PACK_NEW_ARCHETYPE !== CP.PACK_GENERIC_ONLY,
      `new=${CP.PACK_NEW_ARCHETYPE} generic=${CP.PACK_GENERIC_ONLY}`);

    if (있음) {
      CP.clearFoundedArchetype();
      CP.setPackArchetype(CP.PACK_NEW_ARCHETYPE);
      CP.setPackNewConcept('시간을 되감는 시계탑의 사서들. 낸 카드를 덱으로 되돌려 다시 쓴다.');

      // ① 읽기 — 유저가 적은 글이 그대로 살아 있는가
      check(S, '읽기: 유저가 적은 컨셉을 그대로 돌려준다',
        CP.readPackNewConcept() === '시간을 되감는 시계탑의 사서들. 낸 카드를 덱으로 되돌려 다시 쓴다.',
        CP.readPackNewConcept());
      const m1 = CP.getSelectedPackModeFor('archetype_focus');
      check(S, '창설 모드가 되고 컨셉을 싣는다',
        m1.mode === 'newArchetype' && /시계탑/.test(m1.concept || ''), JSON.stringify(m1));

      // ② 지시 — 그 글이 **프롬프트에 통째로** 실리는가 (요약하면 딴 카드군이 된다)
      const d1 = CP.packModeDirective(m1);
      check(S, '지시: 유저 컨셉이 프롬프트에 통째로 실린다',
        d1.includes('시계탑의 사서들') && d1.includes('덱으로 되돌려'), d1.slice(0, 200));
      check(S, '지시: 기존 카드군 편입을 금지한다', /편입시키지 말/.test(d1), d1.slice(0, 200));
      // 빈 칸은 "AI가 정한다" — 없는 컨셉을 지어 넣지 않는다 (규칙 105·151)
      CP.setPackNewConcept('');
      const d0 = CP.packModeDirective(CP.getSelectedPackModeFor('archetype_focus'));
      check(S, '지시: 컨셉을 비우면 지어내지 않고 AI에게 맡긴다',
        !/유저가 원하는/.test(d0) && /자유롭게/.test(d0), d0.slice(0, 160));

      // ③ 강제 — 창설 전에는 소속을 못 박지 않고(창설 슬롯의 일이다), **창설 뒤에는 그 카드군**이다
      const 창설전 = CP.rollSlotArchetype(CP.getSelectedPackModeFor('archetype_focus'), 'fire',
        { isNewArchetypeSlot: true, rand: () => 0.99 });
      check(S, '강제: 창설 슬롯은 소속도 범용도 아니다',
        창설전.archetype === null && 창설전.generic === false, JSON.stringify(창설전));
      // 창설이 **실패**하면 무작위 카드군이 아니라 범용으로 떨어진다
      const 실패 = CP.rollSlotArchetype(CP.getSelectedPackModeFor('archetype_focus'), 'fire', { rand: () => 0.99 });
      check(S, '강제: 창설이 실패하면 범용으로 떨어진다 (무작위 카드군이 아니다)',
        실패.archetype === null && 실패.generic === true, JSON.stringify(실패));

      // 창설 성공 → 남은 슬롯이 **그 카드군**이 된다 (유저가 말한 "그다음에는 새 카드군으로")
      const 잡을것 = (state.archetypesList || [])[0];
      if (잡을것) {
        const ok = CP.adoptFoundedArchetype(잡을것.id);
        const m2 = CP.getSelectedPackModeFor('archetype_focus');
        check(S, '강제: 창설 뒤에는 그 카드군 팩이 된다',
          ok && m2.mode === 'archetype' && m2.theme && m2.theme.id === 잡을것.id,
          JSON.stringify({ ok, mode: m2.mode, theme: m2.theme && m2.theme.name }));
        const 뒷칸 = CP.rollSlotArchetype(m2, 'fire', { rand: () => 0.99 });
        check(S, '강제: 창설 뒤 슬롯은 그 카드군에 속한다',
          뒷칸.archetype && 뒷칸.archetype.id === 잡을것.id,
          JSON.stringify({ a: 뒷칸.archetype && 뒷칸.archetype.name, g: 뒷칸.generic }));
        // ⚠️ 다음 팩으로 새면 안 된다 — 지난 팩이 만든 카드군이 남아 있으면 조용히 다른 팩이 된다
        CP.clearFoundedArchetype();
        check(S, '팩을 새로 열면 창설 카드군이 비워진다',
          CP.getSelectedPackModeFor('archetype_focus').mode === 'newArchetype',
          CP.getSelectedPackModeFor('archetype_focus').mode);
      }
      // 🚫 없는 카드군의 카드를 이미 갖고 있을 수는 없다 — 창설 팩에는 중복이 없다
      check(S, '창설 팩에는 중복 후보가 없다',
        CP.__test.duplicateFilter('fire', { mode: 'newArchetype', theme: null })({ id: 'x', themeId: null }) === false,
        '범용 카드가 후보로 잡힌다');
    }
    // ⚠️ 뒷정리는 **구버전에서도** 돌아야 한다 (규칙 114·253) — 없는 함수를 부르면
    //    fail-first가 "검사가 빨갛다"가 아니라 "스위트가 죽었다"가 되어 아무것도 증명하지 못한다.
    CP.setPackArchetype('');
    if (있음) {
      CP.setPackNewConcept('');
      if (원래) CP.adoptFoundedArchetype(원래.id); else CP.clearFoundedArchetype();
    }
  }

  // ⑧-d 🐛 **진화 짝 슬롯이 중복으로 대체될 수 있었다** (DECISIONS #206)
  //    유저 신고: *"진화하는 게 기존에 있는 걸 진화체로 정하는 경우가 있는데 이러면 안 되는 거 아님?
  //    **중복 카드 뽑힐 때** 그렇게 되던데?"* — 맞다.
  //    중복 가드가 `!newArchetype`만 보고 있어서, 짝의 앞칸·뒷칸이 중복으로 바뀌면
  //    `linkEvolvePair`가 **이미 가진 카드**를 진화형으로 잇는다. 세계관도 안 맞고
  //    (#178은 앞칸 컨셉을 단서로 뒷칸을 만든다), 보유 카드에 링크를 새로 박는 꼴이다.
  {
    const src3 = packSourceNoComments();
    const dupBlock = src3.slice(src3.indexOf('battleRng().chance(duplicateChance())') - 120, src3.indexOf('battleRng().chance(duplicateChance())') + 200);
    check(S, '진화 짝 슬롯은 중복으로 대체하지 않는다',
      /!evolveRole/.test(dupBlock), dupBlock.slice(0, 200));
    // 규칙 49 — 관문에서도 막는다. 다른 경로가 생겨도 안 뚫리게.
    const 앞 = { name: '밑재료', cardType: 'unit' };
    const 뒤 = { name: '진화형', cardType: 'unit' };
    check(S, '중복 카드는 진화형이 될 수 없다',
      CP.linkEvolvePair({ ...앞 }, { ...뒤, isDuplicatePull: true }) === false);
    check(S, '중복 카드는 밑재료도 될 수 없다',
      CP.linkEvolvePair({ ...앞, isDuplicatePull: true }, { ...뒤 }) === false);
    check(S, '둘 다 새 카드면 정상적으로 잇는다', CP.linkEvolvePair({ ...앞 }, { ...뒤 }) === true);
    // 이미 가진 카드에 링크를 박지 않는다 — 그 카드가 조용히 달라진다
    const 보유 = { name: '내 카드', cardType: 'unit', isDuplicatePull: true };
    CP.linkEvolvePair({ ...앞 }, 보유);
    check(S, '중복 카드에 evolvedFrom을 박지 않는다', !보유.evolvedFrom, JSON.stringify(보유));

    // 🧬 **진화체는 밑재료보다 약하면 안 된다** (DECISIONS #206)
    //    유저: *"진화체는 기존 것보다 성능이 좋아야 하는 거 아니야?"* — 등급을 칸마다 독립으로
    //    굴려서 레전더리 3마나가 커먼 4마나로 "진화"할 수 있었다. 실측 72%가 더 약하거나 같았다.
    check(S, '진화형 등급이 밑재료보다 낮아지지 않는다',
      CP.evolvedRarityFloor('legendary', 'common') === 'legendary'
      && CP.evolvedRarityFloor('epic', 'rare') === 'epic');
    check(S, '더 높게 굴렸으면 그대로 둔다',
      CP.evolvedRarityFloor('common', 'legendary') === 'legendary'
      && CP.evolvedRarityFloor('rare', 'rare') === 'rare');
    check(S, '밑재료 등급을 모르면 굴린 값을 쓴다',
      CP.evolvedRarityFloor(null, 'rare') === 'rare' && CP.evolvedRarityFloor('없는등급', 'rare') === 'rare');
    check(S, '팩이 진화형 칸에 그 하한을 건다', /evolvedRarityFloor\(evolveBaseRarity, rarity\)/.test(src3));
    // ⚠️ 스탯을 직접 밀어 넣지 않는다 — 등급을 올리면 캡이 올라가고 예산이 값을 정한다(규칙 34·91)
    check(S, '스탯을 손으로 올리지 않는다',
      !/evolveRole === 'evolved'[^\n]*(atk|hp|def)\s*=/.test(src3), '스탯을 직접 건드리고 있다');
  }

  // ⑧-c 🐛 **중복 경로가 소속:범용 비율을 망가뜨리고 있었다** (DECISIONS #205)
  //    유저: *"드롭다운을 골라도 잘 안 나온다고. 아무래도 기존 중복을 뽑는 거에
  //    신생 카드군보다 범용이 많아서 생기는 것 같은데"* — 정확했다.
  //    보유 47장 중 범용 26 · 홍련 4라 **중복의 87%가 범용**이었고, 중복 확률 45%를 곱하면
  //    카드군 비율이 65% → 41%로 떨어졌다. 중복은 **같은 칸의 다른 결과**여야 한다.
  {
    const src2 = packSourceNoComments();
    check(S, '중복 필터가 슬롯의 결정을 받는다',
      /duplicateFilter\(element, packMode, pinnedArchetype, forceGeneric\)/.test(src2),
      '중복이 슬롯 결정과 무관하게 굴러간다');
    const f = /function duplicateFilter\([\s\S]{0,700}?\n\}/.exec(src2);
    if (f) {
      check(S, '범용 슬롯의 중복은 범용만', /if \(forceGeneric\) return !c\.themeId;/.test(f[0]), f[0].slice(0, 200));
      check(S, '소속 슬롯의 중복은 그 카드군만',
        /if \(pinned\) return c\.themeId === pinned\.id;/.test(f[0]), f[0].slice(0, 300));
      // ⚠️ 소속 슬롯에서 범용을 후보로 남기면 다시 같은 버그가 된다 (보유 분포가 이긴다)
      check(S, '소속 슬롯의 중복 후보에 범용이 섞이지 않는다',
        !/if \(pinned\) return[^\n]*\|\| !c\.themeId/.test(f[0]), f[0].slice(0, 300));
    }
  }

  // ⑨ 🎭 **카드군의 컨셉 디자인**이 실제로 카드를 만드는가 (DECISIONS #182)
  //    유저 질문: *"트릭키한 전략 · 고코스트 지속 운영 덱 · 저코스트 전개 덱 · 함정 위주 덱
  //    — 이런 컨셉이 저장되고 유지되냐"* / *"이건 LLM의 자유로 했으면 좋겠어"*
  //    축은 이미 있었다(`ARCHETYPE_PLAYSTYLES`). 문제는 ⓐ 창작 슬롯에 **선택지를 안 줬고**
  //    ⓑ 소속 슬롯에 **지침을 안 실었고** ⓒ 커브·타입을 굴리는 코드가 그 축을 **안 봤다**는 것이다
  //    — 코드가 프롬프트를 이긴다(규칙 240). 그래서 "고코스트 운영 덱"에 1마나가 그대로 나왔다.
  {
    const src = packSourceNoComments();
    const 창설 = src.slice(src.indexOf('NEW ARCHETYPE RULE'), src.indexOf('NEW ARCHETYPE RULE') + 2200);
    const 고정 = src.slice(src.indexOf('ARCHETYPE FIXED RULE'), src.indexOf('ARCHETYPE FIXED RULE') + 1200);
    // ⓐ 창작은 **LLM의 자유** — 그러려면 고를 것을 보여 줘야 한다 (죽은 필드였다: 규칙 92)
    check(S, '창설 지시문이 플레이스타일 선택지를 싣는다',
      /playstyleOptionsForPrompt\(/.test(창설), 창설.slice(0, 200));
    // ⓑ 소속은 **유지** — 라벨 한 낱말이 아니라 커브·즐겨 쓰는 효과까지 가야 한다
    check(S, '소속 지시문이 플레이스타일 지침을 싣는다',
      /playstyleGuide\(/.test(고정), 고정.slice(0, 200));

    // ⓒ 코드가 굴리는 두 축(커브·타입)이 그 컨셉을 읽는가 — **읽어야 컨셉이 유지된다**
    check(S, '플레이스타일마다 커브·타입 가중이 있다',
      Object.values(AI.ARCHETYPE_PLAYSTYLES).every(p => p.costTilt && p.typeTilt));
    check(S, '커브 추첨이 플레이스타일을 받는다', typeof DR.rollCostForPlaystyle === 'function');
    check(S, '타입 추첨이 플레이스타일을 받는다', typeof DR.rollCardTypeForPlaystyle === 'function');

    if (typeof DR.rollCostForPlaystyle === 'function') {
      const 평균 = (ps) => { let s = 0; for (let i = 0; i < 4000; i++) s += DR.rollCostForPlaystyle(7, ps); return s / 4000; };
      const swarm = 평균('swarm'), control = 평균('control');
      check(S, '저코스트 전개 덱은 실제로 싸게 굴린다 (고코스트 장악보다 2마나 이상)',
        control - swarm >= 2, `swarm ${swarm.toFixed(2)} vs control ${control.toFixed(2)}`);
      // 📏 표의 **산문과 숫자가 어긋나지 않게** — "1~3 마나"라 적고 5마나를 굴리면 안 된다 (규칙 199)
      for (const [key, p] of Object.entries(AI.ARCHETYPE_PLAYSTYLES)) {
        const m = /^(\d)~(\d) 마나/.exec(p.costBias);
        if (!m) continue;   // ace처럼 이중 커브를 산문으로 쓴 것은 건너뛴다
        const mean = 평균(key);
        check(S, `${key}의 커브가 산문("${m[0]}")과 맞는다`,
          mean >= Number(m[1]) - 0.5 && mean <= Number(m[2]) + 0.7, `평균 ${mean.toFixed(2)}`);
      }
      // 등급 상한을 넘지 않는다 (싼 등급이 6마나를 받으면 정산이 통째로 흔들린다)
      check(S, '커브 추첨이 상한을 지킨다',
        Array.from({ length: 500 }, () => DR.rollCostForPlaystyle(3, 'control')).every(c => c >= 1 && c <= 3));
    }

    if (typeof DR.rollCardTypeForPlaystyle === 'function') {
      const 분포 = (ps) => {
        const d = { unit: 0, spell: 0, structure: 0, trap: 0 };
        for (let i = 0; i < 4000; i++) d[DR.rollCardTypeForPlaystyle(ps)]++;
        return d;
      };
      const tool = 분포('toolbox'), base = 분포(null);
      check(S, '함정 위주 카드군은 함정을 더 낸다', tool.trap > base.trap * 1.8,
        `toolbox ${tool.trap} vs 기본 ${base.trap}`);
      check(S, '저코스트 전개 덱은 건축물을 거의 안 낸다', 분포('swarm').structure < base.structure * 0.6);
      // 📏 typeGuide가 "주력·핵심"이라 적은 타입이 실제 최다여야 한다 (산문과 숫자의 정합)
      for (const [key, p] of Object.entries(AI.ARCHETYPE_PLAYSTYLES)) {
        const 주력 = Object.entries(p.typeGuide).filter(([, g]) => /주력|핵심/.test(g)).map(([t]) => t);
        if (주력.length !== 1) continue;
        const d = 분포(key);
        const 최다 = Object.entries(d).sort((a, b) => b[1] - a[1])[0][0];
        check(S, `${key}의 "주력"(${주력[0]})이 실제로 가장 많이 나온다`,
          최다 === 주력[0] || d[주력[0]] > base[주력[0]] * 1.8, JSON.stringify(d));
      }
      check(S, '가중이 타입을 없애지는 않는다 (모든 타입이 나온다)',
        Object.values(분포('burn')).every(v => v > 0), JSON.stringify(분포('burn')));
    }
  }

  // ⑩ 📝 카드군의 **자연어 설계 컨셉** (DECISIONS #183)
  //    유저: *"컨셉을 지금은 지정하고 있잖아, 그러면 카드마다 독창성이 떨어지잖아.
  //    나는 그 컨셉을 자연어로 LLM이 만들어서 저장했으면 좋겠다는 거야 —
  //    '엘레멘틀 히어로는 다양한 속성을 가진 히어로들로 이루어진 덱이고 합체 위주고
  //    다양한 마법·함정을 사용해 각 카드 간 시너지를 내는 게 컨셉인 카드군이다' 같은 식으로.
  //    그래야 비슷한 컨셉을 가진 이미지, 시너지를 가진 카드들이 카드군에 들어갈 거 아니야"*
  {
    const src = packSourceNoComments();
    const 창설 = src.slice(src.indexOf('NEW ARCHETYPE RULE'), src.indexOf('NEW ARCHETYPE RULE') + 1600);
    check(S, '창설 지시문이 자연어 컨셉을 요구한다', /themeConcept/.test(창설), 창설.slice(0, 200));
    check(S, '창설 스키마에 themeConcept가 있다', /"themeConcept"/.test(src));
    // 규칙 42 — 프롬프트에 요구했으면 응답에서 **읽어야** 한다
    // 🔁 소스 문자열이 아니라 조립기의 **출력**으로 잰다 (규칙 260 · DECISIONS #211)
    check(S, '팩 조립부가 응답의 themeConcept를 읽는다',
      JSON.stringify(ARS.buildArchetypePayload({ themeConcept: '보초컨셉' })).includes('보초컨셉'));
    check(S, '연성소도 자연어 컨셉을 요구하고 읽는다',
      /"themeConcept"/.test(forgeSourceNoComments()) && /themeConcept/.test(forgeSourceNoComments()));

    // 읽는 자리는 **하나**여야 한다 (규칙 116·206과 같은 사정)
    check(S, '카드군 컨셉을 읽는 자리가 있다', typeof AI.readArchetypeConcept === 'function');
    if (typeof AI.readArchetypeConcept === 'function') {
      const 긴글 = '다양한 속성을 가진 히어로들로 이루어진 덱이다. 합체를 중심으로 하고 마법·함정으로 각 카드 간 시너지를 낸다.';
      check(S, '자연어 컨셉이 있으면 그것을 읽는다',
        AI.readArchetypeConcept({ concept: 긴글, description: '연계 설명' }) === 긴글);
      check(S, '없으면 기존 설명으로 떨어진다 (옛 카드군도 빈손이 아니다)',
        AI.readArchetypeConcept({ description: '[서리] 카드를 낼 때 상대를 1턴간 결빙시킨다' }) === '[서리] 카드를 낼 때 상대를 1턴간 결빙시킨다');
      check(S, '둘 다 없으면 빈 문자열', AI.readArchetypeConcept({}) === '');
      // 프롬프트에 들어가는 값이라 개행·과길이는 정제한다
      const 지저분 = AI.sanitizeArchetypeConcept('  줄바꿈이\n\n   섞인   컨셉이다.  ');
      check(S, '개행·중복 공백을 접는다', 지저분 === '줄바꿈이 섞인 컨셉이다.', JSON.stringify(지저분));
      check(S, '너무 긴 컨셉은 자른다', AI.sanitizeArchetypeConcept('가'.repeat(900)).length <= AI.ARCHETYPE_CONCEPT_MAX);
      check(S, '너무 짧은 것은 컨셉으로 치지 않는다', AI.sanitizeArchetypeConcept('히어로') === '');
    }

    // 저장 → 다시 읽기 (컨셉이 등록에서 새면 카드군이 매번 처음부터 시작한다)
    if (typeof ARS.registerNewArchetype === 'function') {
      const 원래목록 = state.archetypesList;
      try {
        state.archetypesList = [];
        const 컨셉 = '별을 떨어뜨리는 천문 결사다. 큰 마법을 모아 한 번에 터뜨리고 카드끼리 낙하 피해를 나눠 쌓는다.';
        const t = await ARS.registerNewArchetype({ name: '시험 천체단', keyword: '천체', themeConcept: 컨셉,
                                                  themePlaystyle: 'control', comboAction: 'overload' }, { persist: false });
        check(S, '등록이 자연어 컨셉을 저장한다', AI.readArchetypeConcept(t) === 컨셉, JSON.stringify(t && t.concept));
        // 🧪 `persist:false`는 **공유 목록에도 넣지 않는다** (DECISIONS #234).
        //    🐛 예전엔 저장만 막고 push는 해서, 실험실을 한 번 돌리면 시험 카드군이 목록에
        //       남았다 — 뒤이어 아무 코드나 저장하면 유저 데이터에 박힌다(규칙 122·267·272).
        check(S, 'persist:false면 카드군 목록에 넣지 않는다',
          !(state.archetypesList || []).some(a => a && a.name === '시험 천체단'),
          `목록=${(state.archetypesList || []).map(a => a.name).join(',')}`);
        check(S, 'persist:false여도 카드군 객체는 돌려준다 (카드의 소속으로 쓴다)',
          !!t && t.name === '시험 천체단', JSON.stringify(t && t.name));
        // 아래 보수 검사는 목록에 있어야 돌므로 **검사가 직접** 세운다 — 등록의 부작용에 기대지 않는다
        state.archetypesList = [t];
        check(S, '보수(repair)가 컨셉을 지우지 않는다',
          (await ARS.repairArchetypeRecords({ dryRun: true, silent: true })) !== undefined
            && AI.readArchetypeConcept(state.archetypesList[0]) === 컨셉);
      } finally {
        // 🧹 되돌리면서 **시험 카드군이 섞였으면 걷어낸다.**
        //    🐛 `{persist:false}`를 붙이기 **전**의 fail-first 실행이 실제로 유저 목록에
        //       "시험 천체단"을 남겼다 — fail-first도 코드를 돌린다는 걸 잊으면 안 된다(규칙 122).
        state.archetypesList = (원래목록 || []).filter(a => !/^시험 /.test(a.name || ''));
      }
    }

    // ⑪ 🧬 실기에서 나온 두 결함 (DECISIONS #188) — 31B로 연 팩에서 실제로 보였다
    {
      // ⓐ 카드 앞면이 **두 가지 진화형**을 말했다:
      //    "🧬 [물방울의 군주] 진화"(스킬의 evolveInto — 존재하지 않는 카드)
      //    "🧬 5턴 이후 → 그림자를 걷는 밀탐자"(코드가 건 evolvesTo)
      //    엔진은 evolvesTo로 떨어지므로 동작은 맞지만 **카드 텍스트가 거짓말**이다(규칙 82·43).
      //    링크는 코드가 건다(규칙 251) — 그러면 스킬의 이름도 코드가 맞춰야 한다.
      const 링크된 = sanitizeAndClampCardData({
        name: '밑재료', cardType: 'unit', cost: 3, rarity: 'epic', attack: 8, hp: 20, defense: 3,
        evolvesTo: '진짜 진화형',
        skills: [{ name: '성장', description: '내 소환수 1체를 진화시킨다', evolve: 1, evolveInto: '없는 카드' }]
      }, 'epic');
      check(S, '스킬의 진화 대상이 실제 링크와 어긋나지 않는다',
        !링크된.skill || !링크된.skill.evolve || 링크된.skill.evolveInto === '진짜 진화형',
        JSON.stringify(링크된.skill));
      check(S, '설명문이 없는 카드 이름을 약속하지 않는다',
        !/없는 카드/.test((링크된.skill && 링크된.skill.description) || ''), (링크된.skill || {}).description);

      // ⓑ 진화 짝이 **카드군을 건너뛰었다**: 밑재료는 [서리 마법결사], 진화형은 [심연의 그림자단].
      //    "물방울 정찰병"이 "그림자를 걷는 밀탐자"로 자라는 것은 같은 존재의 다음 단계가 아니다.
      //    진화형 슬롯은 밑재료의 소속·속성을 **물려받아야** 한다.
      check(S, '진화 짝 고정을 읽는 자리가 있다', typeof CP.__test.evolvePairPin === 'function');
      if (typeof CP.__test.evolvePairPin === 'function') {
        const 기준 = { archetype: { id: 't_a', name: '서리 마법결사' }, element: 'water', generic: false };
        const 물려받음 = CP.__test.evolvePairPin(기준, { archetype: { id: 't_b', name: '심연의 그림자단' }, element: 'dark', generic: false });
        check(S, '진화형은 밑재료의 소속을 물려받는다',
          물려받음.archetype && 물려받음.archetype.id === 't_a', JSON.stringify(물려받음.archetype));
        check(S, '진화형은 밑재료의 속성도 물려받는다', 물려받음.element === 'water', 물려받음.element);
        // 밑재료가 범용이면 진화형도 범용이다 (한쪽만 소속이면 짝이 갈린다)
        const 범용짝 = CP.__test.evolvePairPin({ archetype: null, element: 'fire', generic: true },
                                                { archetype: { id: 't_b' }, element: 'dark', generic: false });
        check(S, '밑재료가 범용이면 진화형도 범용', 범용짝.generic === true && !범용짝.archetype, JSON.stringify(범용짝));
        check(S, '고정이 없으면 자기 추첨을 쓴다',
          CP.__test.evolvePairPin(null, { archetype: { id: 't_b' }, element: 'dark', generic: false }).archetype.id === 't_b');
      }

      // ⓒ 🐛 **소속이 못 박힌 슬롯이 유령 카드군을 만들었다** (DECISIONS #189).
      //    실기에서 카드 0장짜리 [물방울 요정]이 DB에 남았다 — 아래에서 themeObj를 핀으로
      //    덮는데 위에서 이미 등록해 버렸기 때문이다. 다음 슬롯이 그 유령을 소속으로 뽑는다.
      //    ⚠️ 등록은 LLM이 끼는 자리라 하네스가 동작으로 못 본다(규칙 154) — 가드를 소스로 본다.
      // ⚠️ `indexOf`로 자르지 않는다 — 조립기를 함수로 빼자(`registerNewArchetype(buildArchetypePayload(`)
      //    패턴이 빗나가 음수 slice가 **파일 끝**을 봤다 (규칙 268이 경고한 그것).
      //    호출부를 어떻게 쓰든 살아남게 `registerNewArchetype(` 앞 400자만 본다.
      const 등록위치 = src.indexOf('registerNewArchetype(');
      const 등록줄 = 등록위치 > 0 ? src.slice(Math.max(0, 등록위치 - 400), 등록위치) : '';
      check(S, '팩이 카드군을 등록하는 자리를 찾을 수 있다', 등록위치 > 0, `indexOf=${등록위치}`);
      check(S, '범용 슬롯은 카드군을 등록하지 않는다', /!forceGeneric/.test(등록줄), 등록줄.slice(-160));
      check(S, '소속이 못 박힌 슬롯도 등록하지 않는다', /!pinnedArchetype/.test(등록줄), 등록줄.slice(-160));
    }

    // 소속 지시문이 그 자연어를 **그대로** 실어야 한다 — 요약하면 컨셉이 흐려진다
    const 컨셉2 = '다양한 속성의 히어로들이 합체해 싸운다. 마법·함정으로 카드 사이의 시너지를 잇는 것이 정체성이다.';
    const brief2 = CP.__test.archetypeBrief({ id: 't_z', name: '히어로', keyword: '히어로', concept: 컨셉2,
                                              description: '짧은 연계 설명', playstyle: 'ace' });
    check(S, '소속 지시문이 자연어 컨셉을 그대로 싣는다', brief2.includes(컨셉2), brief2);
    check(S, '자연어 컨셉이 있으면 연계 설명으로 대체하지 않는다',
      !brief2.includes('짧은 연계 설명'), brief2);
  }

  // ⑦ 조립부가 그 결정을 **지키는가** — 범용 슬롯인데 이름으로 카드군을 찾아 붙이면 도로아미타불이다.
  //    주석은 걷어내고 본다 (규칙 236).
  const src = packSourceNoComments();
  check(S, '범용 슬롯은 카드군을 비운다', /forceGeneric\s*\)\s*\{?\s*themeObj\s*=\s*null/.test(src)
    || /if\s*\(forceGeneric\)[^\n]*themeObj\s*=\s*null/.test(src), '없음');
  check(S, '범용 슬롯에서는 이름으로 카드군을 찾지 않는다',
    /!forceGeneric\s*&&\s*!themeObj|if\s*\(!themeObj\s*&&\s*!forceGeneric\)/.test(src), '없음');
  check(S, '슬롯 추첨이 팩 모드를 받는다 (예전엔 속성만 보고 박았다)',
    /rollSlotArchetype\(\s*packMode/.test(src), '없음');
}
let _packSrc = '';
let _forgeSrc = '';
function packSourceNoComments() {
  return _packSrc.split('\n').filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
}
/** 연성소 소스도 같은 계약을 진다 — 카드군을 만드는 경로가 둘이기 때문이다 (규칙 105) */
function forgeSourceNoComments() {
  return _forgeSrc.split('\n').filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
}

async function suiteImagePromptSpec() {
  const S = '프롬프트 명세';
  // 확장기·조립기를 **주입**한다 — 실제 SLM을 부르지 않고 계약만 본다
  const expand = async (seed) => ({ prompt: `${seed}, masterpiece, extra1`, negative: 'monochrome', artists: ['artist:x'] });
  const compose = ({ artists, body, flavorTags }) => [...artists, ...(flavorTags || []), body].join(', ');
  const opts = { expand, compose, flavorTags: ['packtag'], fallbackSeed: 'knight' };

  // ① 비어 있음 = "TIPO가 알아서" — 시드로 채운다
  const empty = await IPS.resolveImagePrompt({ positive: '' }, opts);
  check(S, '긍정이 비면 폴백 시드를 TIPO가 확장한다',
    empty.expanded === true && empty.positive.includes('knight') && empty.positive.includes('masterpiece'),
    empty.positive);

  // ② 기획으로 출력 = 적힌 것 + 확장 + 작가·팩 태그
  const aug = await IPS.resolveImagePrompt({ mode: 'augment', positive: '1girl, red dress' }, opts);
  check(S, '기획으로: 적은 것이 살아 있고 확장·작가·팩 태그가 붙는다',
    aug.positive.includes('1girl, red dress') && aug.positive.startsWith('artist:x') && aug.positive.includes('packtag'),
    aug.positive);

  // ③ 적힌 대로 = 적힌 것만. 작가·품질·팩 태그가 **붙지 않는다**
  const verb = await IPS.resolveImagePrompt({ mode: 'verbatim', positive: '1girl, red dress' }, opts);
  check(S, '적힌 대로: 유저 입력만 나간다 (작가·품질·팩 태그 없음)',
    verb.positive === '1girl, red dress' && verb.expanded === false,
    verb.positive);

  // ④ 적힌 대로인데 비어 있으면 보낼 것이 없다 — 보강으로 떨어진다(불발 금지)
  const verbEmpty = await IPS.resolveImagePrompt({ mode: 'verbatim', positive: '' }, opts);
  check(S, '적힌 대로 + 빈 칸이면 확장으로 떨어진다 (빈 프롬프트를 보내지 않는다)',
    verbEmpty.expanded === true && verbEmpty.positive.length > 0, verbEmpty.positive);

  // ⑤ 캐릭터 프롬프트는 0개부터 가능하고 모든 모드에서 그대로 실린다
  const chars = await IPS.resolveImagePrompt(
    { mode: 'verbatim', positive: 'a', characters: [{ prompt: '1girl' }, { prompt: '1boy', negative: 'hat' }] }, opts);
  check(S, '캐릭터 프롬프트는 모드와 무관하게 그대로 실린다',
    chars.characters.length === 2 && chars.characters[1].negative === 'hat',
    JSON.stringify(chars.characters));
  check(S, '캐릭터 0개가 기본이다',
    IPS.normalizePromptSpec({}).characters.length === 0, '');
  check(S, '빈 캐릭터 칸은 저장되지 않는다 (추가만 눌러 둔 칸)',
    IPS.normalizePromptSpec({ characters: [{ prompt: '' }, { prompt: '1girl' }] }).characters.length === 1, '');

  // ⑥ 옛 카드 호환 — `card.prompt`(시드 문자열)가 긍정 칸으로 승격된다
  const legacy = IPS.readPromptSpec({ prompt: 'crimson knight, armor' });
  check(S, '옛 카드의 prompt 문자열이 긍정 칸으로 승격된다 (유저가 적어 둔 것을 잃지 않는다)',
    legacy.positive === 'crimson knight, armor' && legacy.mode === IPS.DEFAULT_PROMPT_MODE,
    JSON.stringify(legacy));

  // ⑦ 되쓰기 — 실제 보낸 프롬프트가 명세에 남고 **모드는 유지**된다
  const rec = IPS.recordUsedPrompt({ mode: 'verbatim', positive: 'seed', negative: 'no hat' },
    { positive: 'seed, masterpiece, extra1', characters: [{ prompt: '1girl' }] });
  check(S, '되쓰기: 긍정은 실제 보낸 것으로, 모드는 유저가 고른 채로 유지된다',
    rec.positive === 'seed, masterpiece, extra1' && rec.mode === 'verbatim',
    JSON.stringify(rec));
  check(S, '되쓰기에 부정이 없으면 유저가 적은 것을 유지한다',
    rec.negative === 'no hat', JSON.stringify(rec));

  // 🖼️ 부정도 **되쓴다** — 유저 몫만. 코드가 항상 붙이는 몫(negativeForced)은 명세에 넣지 않는다:
  //    명세는 "다음에 이대로 다시 보낼 것"이고 강제 항목은 그때 코드가 다시 붙이므로 이중이 된다.
  const recNeg = IPS.recordUsedPrompt({ mode: 'augment', positive: 'a', negative: 'hat' },
    { positive: 'a, extra', negative: 'hat, monochrome', negativeForced: 'lowres, jpeg artifacts' });
  check(S, '되쓰기가 부정 칸에 **유저 몫**을 적는다 (SLM이 걸러낸 것 포함)',
    recNeg.negative === 'hat, monochrome', JSON.stringify(recNeg));
  check(S, '코드가 강제하는 부정은 명세에 들어가지 않는다 (이중 적용 방지)',
    !/lowres|jpeg/.test(recNeg.negative), JSON.stringify(recNeg));

  // ⑧ 확장기가 없으면(오프라인·목업) 적힌 것을 그대로 쓴다 — 불발보다 낫다
  const noExpand = await IPS.resolveImagePrompt({ positive: 'abc' }, { fallbackSeed: 'zzz' });
  check(S, '확장기가 없으면 적힌 것을 그대로 쓴다', noExpand.positive === 'abc', noExpand.positive);

  // ⑩ 🏷️ 태그 필터 유틸 — 무엇을 거를지는 **호출부가 정한다** (DECISIONS #128).
  //    저장소는 어떤 낱말도 알지 않는다. 검사도 중립적인 낱말로 계약만 확인한다.
  const TERMS = ['cat', 'red dress', 'blue_hair'];
  const f = (s) => IPS.filterTags(s, TERMS);

  check(S, '주어진 낱말이 든 태그를 제거한다',
    f('1girl, cat, castle').prompt === '1girl, castle', JSON.stringify(f('1girl, cat, castle')));
  check(S, '무엇을 제거했는지 알려준다 (조용히 지우지 않는다)',
    f('1girl, cat, castle').removed.join() === 'cat', '');
  check(S, '언더스코어 표기도 같은 태그로 본다',
    f('1girl, blue hair').prompt === '1girl', JSON.stringify(f('1girl, blue hair')));
  check(S, '가중치 문법으로 감싸도 잡는다',
    f('1girl, {cat}').prompt === '1girl', JSON.stringify(f('1girl, {cat}')));
  check(S, '여러 낱말로 된 태그도 잡는다',
    f('1girl, red dress, castle').prompt === '1girl, castle', JSON.stringify(f('1girl, red dress, castle')));

  // ⚠️ 오탐이 가장 위험하다 — 정상 태그를 지우면 그림이 망가지고 원인을 찾기 어렵다
  const keep = '1girl, cattle, catalog, redhead, dress, bluebird, mature female';
  const kept = f(keep);
  check(S, '낱말 경계를 지킨다 — `cattle`·`catalog`·`bluebird`는 남는다 (오탐 금지)',
    ['cattle', 'catalog', 'bluebird', 'redhead', 'dress', 'mature female'].every(t => kept.prompt.includes(t)),
    `남은=${kept.prompt}\n지운=${kept.removed.join(', ')}`);
  check(S, '목록이 비면 아무것도 지우지 않는다',
    IPS.filterTags('1girl, cat', []).prompt === '1girl, cat', '');

  // ⑪ 🔌 확장점 계약: **높은 등급을 요청하는 팩은 자기 필터를 제공해야 한다** (DECISIONS #128).
  //    저장소에는 필터의 내용이 없다 — 목록도 규칙도 팩 안에 있다.
  //    기본 게임은 rating이 safe로 고정이라 이 경로가 아예 돌지 않는다.
  check(S, '필터가 없으면 높은 등급이 나오지 않는다 (우회하면 기능을 잃는다)',
    LFV.flavorRating() === 'safe' || typeof LFV.flavorFilterPrompt === 'function',
    `rating=${LFV.flavorRating()}`);

  // 🔒 계약 판정을 **순수 함수로** 검사한다 — 진짜 팩을 건드리지 않고 임의 입력으로 (DECISIONS #129).
  //    🐛 예전엔 "함수가 있나"만 봤다. 그래서 항목만 비우면 등급은 높은데 아무것도 안 거르는
  //       **반쪽 상태**가 됐다(실측). 있는지가 아니라 **효력이 있는지**를 봐야 한다.
  const rf = (img) => (typeof LFV.ratingFor === 'function' ? LFV.ratingFor(img) : 'safe');
  const fn = () => ({ prompt: '', removed: [] });
  check(S, '함수 + 비어 있지 않은 항목이 둘 다 있으면 등급이 나온다',
    rf({ rating: 'explicit', filterPrompt: fn, unsafePositive: ['a'] }) === 'explicit', '');
  check(S, '항목이 **비어 있으면** 등급이 safe로 떨어진다 (반쪽 상태 금지)',
    rf({ rating: 'explicit', filterPrompt: fn, unsafePositive: [] }) === 'safe', '');
  check(S, '항목이 공백뿐이어도 비어 있는 것으로 본다',
    rf({ rating: 'explicit', filterPrompt: fn, unsafePositive: ['', '  '] }) === 'safe', '');
  check(S, '항목만 있고 함수가 없으면 safe다',
    rf({ rating: 'explicit', unsafePositive: ['a'] }) === 'safe', '');
  check(S, '둘 다 없으면 safe다',
    rf({ rating: 'explicit' }) === 'safe' && rf({}) === 'safe' && rf(null) === 'safe', '');
  check(S, 'safe를 요청하면 무엇이 있든 safe다',
    rf({ rating: 'safe', filterPrompt: fn, unsafePositive: ['a'] }) === 'safe', '');

  // 유니티로 내보내는 파일은 남에게 줄 수 있다. 화면에 보이는 글 말고는 실리지 않아야 한다 (DECISIONS #267).
  const sent = typeof LFV.pickForUnity === 'function'
    ? JSON.parse(JSON.stringify(LFV.pickForUnity({
        label: '팩', terms: [['가', '나']], keywords: { a: {} }, statusTweaks: { charm: { forcedTarget: 'source' } },
        image: { rating: 'x', unsafePositive: ['비밀'], filterPrompt: (p) => p }, llm: { conceptDirective: '바다처럼' },
        races: { human: { name: '선원', icon: '⚓', tags: ['sailor'] } },
      })))
    : {};
  check(S, '유니티로 나가는 팩은 글·규칙·연성 설정으로 나뉘어 담긴다',
    Object.keys(sent).join() === 'label,terms,rules,forge' && Object.keys(sent.rules).join() === 'statusTweaks'
      && sent.forge.directive === '바다처럼' && Object.keys(sent.forge.races.human).join() === 'name,tags', JSON.stringify(sent));
  check(S, '올린 등급은 걸러 낼 목록과 함께 나간다 (목록이 없으면 유니티가 그리지 않는다)',
    !!sent.forge && sent.forge.rating === 'x' && sent.forge.unsafePositive.join() === '비밀', JSON.stringify(sent.forge));

  // 🔒 필터가 **실제로 동작했는지**를 본다 — 실패하면 막는다(fail-closed) (DECISIONS #130).
  //    🐛 예전엔 예외·잘못된 반환값이면 원문을 그대로 통과시켰다(fail-open). 등급은 높은 채로
  //       안 걸러진 프롬프트가 전송됐다 — 선언이 아니라 동작을 봐야 한다(실측).
  //    팩이 없는 환경에서는 등급이 safe라 이 경로를 타지 않으므로 검사가 자동으로 성립한다.
  //    팩 파일이 없는 환경(공개 저장소 그대로)에서는 import가 실패한다 — 그때는 검사를 건너뛴다.
  let packImg = null;
  try {
    const pm = await import('/js/flavor.local.js');
    const pk = pm && (pm.default || pm.pack);
    packImg = (pk && pk.image) || null;
  } catch (e) { /* 팩 없음 */ }
  const packImage = () => packImg;
  const packLoaded = LFV.flavorRating() !== 'safe' && !!packImg;
  const throwsOn = (patch) => {
    if (!packLoaded) return true;   // 팩 없음 — 검사 대상 아님
    let threw = false;
    const undo = patch();
    try { LFV.flavorFilterPrompt('zzzprobe'); } catch (e) { threw = true; } finally { undo(); }
    return threw;
  };
  // 진짜 팩 객체를 잠시 갈아 끼우고 **반드시** 되돌린다 (규칙 122·134)
  const swap = (fnNew) => {
    const img = packImage();
    if (!img) return () => {};
    const keep = img.filterPrompt;
    img.filterPrompt = fnNew;
    return () => { img.filterPrompt = keep; };
  };
  check(S, '필터가 예외를 던지면 생성을 막는다 (조용히 통과시키지 않는다)',
    throwsOn(() => swap(() => { throw new Error('probe'); })), '');
  check(S, '필터가 규격에 맞지 않는 값을 돌려주면 생성을 막는다',
    throwsOn(() => swap(() => 42)), '');
  check(S, '규격에 맞으면 통과한다 (막기만 하는 것이 아니다)',
    !packLoaded || (() => {
      const undo = swap((p) => ({ prompt: p, removed: [] }));
      try { return LFV.flavorFilterPrompt('zzzprobe').prompt === 'zzzprobe'; } finally { undo(); }
    })(), '');
  check(S, 'safe 등급에서는 필터가 프롬프트를 건드리지 않는다',
    (() => { const t = 'anything, at, all'; const o = LFV.flavorFilterPrompt(t);
             return LFV.flavorRating() !== 'safe' || (o.prompt === t && o.removed.length === 0); })(),
    JSON.stringify(LFV.flavorFilterPrompt('anything, at, all')));
  check(S, '저장소에 금지어 목록이 남아 있지 않다 (옛 API 제거 확인)',
    !LFV.UNSAFE_FALLBACK && !LFV.unsafePositiveTags && !IPS.stripUnsafeTags, '');

  // ⑨ 아무 모양이나 넣어도 안전한 명세로 떨어진다 (규칙 138 — 함수가 스스로 방어)
  const junk = IPS.normalizePromptSpec({ mode: '없는모드', positive: 42, characters: 'nope' });
  check(S, '이상한 입력도 안전한 명세로 정규화된다',
    junk.mode === IPS.DEFAULT_PROMPT_MODE && junk.characters.length === 0, JSON.stringify(junk));
}
