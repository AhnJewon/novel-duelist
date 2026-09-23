// stalemate-sim.js — 🫗 교착 실측기 (DECISIONS #231)
//
// 밸런스 수치를 바꾸기 전에 **재라**(규칙 67·69). 이 파일은 그 잣대다.
//
// 재는 것은 유저가 신고한 그 지문이다:
//   *"뒤로 갈수록 플레이어는 손패가 주는 반면 보스는 그러지 않으니, 후반으로 갈수록
//     플레이어는 마나가 넘쳐나도 낼 카드가 없고 반면 보스는 계속 내니 그런거여."*
// → **후반 턴의 `손패끝`과 `남은마나`** 두 값이 핵심이고, 나머지는 부작용 감시용이다.
//
// 쓰는 법 (브라우저 콘솔):
//   const M = await import('/_verify/stalemate-sim.js?v=' + Date.now());
//   console.table((await M.measure()).턴별);   console.log((await M.measure()).요약);
//
// ⚠️ **저장소를 건드리지 않는다** (규칙 122·267·272). `initBattle`은 저장하지 않고,
//    끝에 `__test.reset()`으로 모듈 지역 전투 상태를 되돌린다.
// ⚠️ 보스를 바꾸지 않는다 — 비교는 **같은 보스**끼리여야 한다(규칙 69).
//    지금 선택된 보스 이름이 결과에 함께 찍히므로 전/후가 같은지 눈으로 확인하라.
// ⚠️ 대상 지정이 필요한 카드를 건너뛰면 딜이 낮게 나온다(규칙 73) — 봇의 `chooseTargets`와
//    같은 정책으로 골라 준다.

import * as BE from '../js/battle-engine.js';
import { needsTargetPick, readTargetSpec, collectTargetKeys } from '../js/effect-targets.js';
import { canPlayCard } from '../js/combat-side.js';
import { state } from '../js/storage.js';
import { DRY_HAND_FLOOR, countStructures, isStructureEntity } from '../js/battle-rules.js';

/** 봇의 `chooseTargets`와 같은 정책 — 내 진영 기준 */
function pickTargetsFor(card) {
  const skill = (card.skills && card.skills[0]) || card.skill || null;
  if (!skill || !needsTargetPick(skill)) return null;
  const spec = readTargetSpec(skill);
  if (spec.scope === 'all' || spec.scope === 'random') return null;   // 효과가 스스로 정한다
  const keys = collectTargetKeys(state, spec);
  if (keys.length === 0) return null;
  const need = spec.scope === 'multi' ? Math.max(1, spec.count || 1) : 1;
  const foes = keys.filter(k => k.startsWith('foe:'));
  const ordered = spec.side === 'foe' ? [...foes, ...keys.filter(k => k === 'face')] : keys;
  return ordered.slice(0, need);
}

/** 한 판. 플레이어는 "낼 수 있으면 비싼 것부터 다 낸다 → 전부 공격"이라는 단순 정책. */
/**
 * 🔇 실측 중에는 `alert()`을 막는다 (DECISIONS #264).
 * 🐛 판이 결판나면 `checkBattleStatus`가 승리·패배 `alert()`을 띄운다 — 브라우저가 **누가 확인을 누를 때까지**
 *    페이지를 멈춘다. 내장 브라우저는 대화상자를 자동으로 닫아 안 드러났고, 크롬(보유 157장)에서는 첫 패배에서
 *    "렌더러가 멈췄다"로 보여 무한 루프로 오인했다(추적 로그로 봇 턴 **뒤**에 멈추는 것을 확인). 게임의 대화상자는 그대로 둔다.
 */
async function withSilentAlerts(fn) {
  const had = typeof window !== 'undefined' && typeof window.alert === 'function';
  const orig = had ? window.alert : null;
  if (had) window.alert = () => {};
  try { return await fn(); } finally { if (had) window.alert = orig; }
}

async function playOne(seed, turns, observe = null) {
  BE.initBattle({ seed });
  const rows = [];
  for (let t = 0; t < turns; t++) {
    if (BE.isGameOver()) break;
    // 🫁 턴마다 한 번 숨을 쉰다 — 안 쉬면 판 전체가 마이크로태스크로만 돌아 **렌더러가 멈춘 것처럼** 보이고
    //    (보유 157장 크롬에서 4분 넘게 응답 없음), 진짜 무한 루프와 구별할 수 없다. 진행 상황도 남긴다.
    //    ⚠️ `setTimeout(0)`이 아니라 MessageChannel이다 — 크롬은 **뒤에 있는 탭의 타이머를 분 단위로 늦춰**
    //       (실측: 157장 크롬에서 한 판이 1분 넘게 한 턴에 멈춰 있었다) 실측이 몇십 분이 된다. 메시지는 안 늦춘다.
    await new Promise(r => { const ch = new MessageChannel(); ch.port1.onmessage = () => r(); ch.port2.postMessage(0); });
    if (typeof window !== 'undefined') window.__simProgress = { seed, 턴: t, turnCount: state.turnCount, 단계: '내 턴' };
    if (!BE.__test.startTurn('player')) break;
    if (observe) observe('player');   // ⚡ 기동 기회 관측 (DECISIONS #264) — 턴 시작 직후 = 기동할 수 있는 시점
    const me = BE.__test.sides().player;
    const 손시작 = me.hand.length;
    let 낸장수 = 0;
    for (let guard = 0; guard < 12; guard++) {
      const cands = me.hand.filter(c => canPlayCard(me, c).ok);
      if (cands.length === 0) break;
      cands.sort((a, b) => (b.manaCost || 0) - (a.manaCost || 0));
      if (!BE.playCardFor(me, cands[0], { picked: pickTargetsFor(cands[0]) })) break;
      낸장수++;
    }
    // ⚠️ 죽으면 인덱스가 밀린다 — 정체(instanceId)로 자리를 다시 찾는다
    const ids = me.minions
      .filter(m => m && m.canAttack && m.currentHp > 0 && m.cardType !== 'structure')
      .map(m => m.instanceId);
    for (const id of ids) {
      const i = me.minions.findIndex(m => m && m.instanceId === id);
      if (i < 0 || !me.minions[i].canAttack) continue;
      try { BE.resolveAttack(me, i); } catch (e) { /* 한 방이 막혀도 측정은 잇는다 */ }
      if (BE.isGameOver()) break;
    }
    const foe = BE.__test.sides().boss;
    rows.push({
      seed, 턴: state.turnCount, 손시작, 낸장수, 손끝: me.hand.length,
      남은마나: me.mana, 최대마나: me.maxMana,
      내전장: me.minions.length, 상대손: foe.hand.length, 상대전장: foe.minions.length,
      내HP: me.hp, 상대HP: foe.hp,
      // 🛡️ 방어막은 쓰이지 않으면 **쌓이기만** 한다 (DECISIONS #239) — 그래서 함께 잰다
      내방어막: me.shield || 0, 상대방어막: foe.shield || 0,
      // 🧱 건축물의 방어력이 방어막이 되면서(#245) **얼마나 오래 서 있는가**가 달라진다.
      //    진영 방어막만 재면 그 변화가 통째로 안 보인다 (규칙 175 — 재는 값이 답을 담아야 한다).
      내건축물: countStructures(me.minions), 상대건축물: countStructures(foe.minions),
      내건축물방어막: (me.minions || []).reduce((a, m) => a + ((isStructureEntity(m) && m.shield) || 0), 0)
    });
    if (observe) observe('player', { count: false });   // ⚡ 이번 턴에 낸 몸도 **등록**한다 — 다음 턴 전에 죽는 몸(기회 0)이 빠지면 평균이 부푼다
    BE.__test.endTurn('player');
    if (BE.isGameOver()) break;
    if (observe) observe('boss');     // ⚡ 봇 턴 직전 관측 — 봇 턴 시작의 지속 피해로 죽는 몸은 한 번 더 세질 수 있다(오차는 위쪽)
    if (typeof window !== 'undefined') window.__simProgress = { seed, 턴: t, turnCount: state.turnCount, 단계: '봇 턴' };
    await BE.__test.takeBotTurn({ pace: 0 });
    if (observe) observe('boss', { count: false });     // ⚡ 봇이 낸 몸 등록 (위와 같은 이유)
  }
  // 🏁 판의 끝은 **마지막 행이 아니라 지금 상태**에서 읽는다 (DECISIONS #239).
  //    🐛 행은 봇 턴 **앞에서** 쌓이므로, 봇이 나를 죽인 판도 마지막 행에는 내 체력이 남아 있다 —
  //       그대로 세면 패배가 전부 "무승부"로 찍힌다 (규칙 175: 재는 값이 답을 담고 있는지 볼 것).
  const S = BE.__test.sides();
  rows.끝 = (S.boss.hp <= 0) ? '승' : (S.player.hp <= 0 ? '패' : '무승부');
  return rows;
}

const avg = (xs, k) => (xs.length ? +(xs.reduce((a, r) => a + r[k], 0) / xs.length).toFixed(2) : 0);

/**
 * @param seeds  판마다 다른 시드 — 한 판만 재면 그 판의 오픈 핸드를 재는 것이다
 * @param turns  판당 최대 턴
 * @param lateFrom  "후반"의 시작 턴 — 교착은 여기서부터 보인다
 */
export async function measure({ seeds = [101, 202, 303, 404, 505], turns = 14, lateFrom = 8 } = {}) {
  // ⚠️ **전제를 먼저 단언한다** (규칙 175). 부팅이 끝나기 전에 재면 출전 덱이 비어 있어
  //    판이 3턴 만에 끝나는데 숫자는 멀쩡해 보인다 — 실제로 한 번 그렇게 헛측정했다.
  const 덱장수 = BE.getActiveDeckCards().length;
  const 보유 = (state.cardsCollection || []).length;
  if (덱장수 < 10 || 보유 < 10) {
    throw new Error(`[교착 실측] 부팅이 덜 됐다 — 출전 덱 ${덱장수}장 / 보유 ${보유}장. 새로고침 뒤 잠시 기다렸다 다시 재라.`);
  }
  const 턴별 = [];
  // 🏁 **결판이 나는가** — 유저 신고의 핵심이다 (DECISIONS #239).
  //    *"결판이 안 나"* 는 평균값이 아니라 **판의 끝**을 물어야 답이 나온다.
  //    턴 상한에 걸려 끝났다 = 결판이 안 난 것이다.
  const 결과 = { 승: 0, 패: 0, 무승부: 0 };
  for (const s of seeds) {
    const rows = await withSilentAlerts(() => playOne(s, turns));
    턴별.push(...rows);
    결과[rows.끝 || '무승부']++;      // '무승부' = 턴 상한까지 갔다 = 결판이 안 났다
  }
  BE.__test.reset();
  const 후반 = 턴별.filter(r => r.턴 >= lateFrom);
  return {
    턴별,
    요약: {
      보스: state.currentBoss && state.currentBoss.name,
      손패하한: DRY_HAND_FLOOR, 출전덱: 덱장수, 보유: 보유,
      판수: seeds.length, 총턴: 턴별.length, 후반턴: 후반.length,
      '🏁 결판': `승 ${결과.승} · 패 ${결과.패} · 무승부(턴 상한) ${결과.무승부}`,
      '후반 손패끝': avg(후반, '손끝'), '후반 남은마나': avg(후반, '남은마나'),
      '후반 낸장수': avg(후반, '낸장수'), '후반 상대손': avg(후반, '상대손'),
      '후반 내전장': avg(후반, '내전장'), '후반 상대전장': avg(후반, '상대전장'),
      '후반 내HP': avg(후반, '내HP'), '후반 상대HP': avg(후반, '상대HP'),
      '후반 내방어막': avg(후반, '내방어막'), '후반 상대방어막': avg(후반, '상대방어막'),
      // 🧱 건축물이 얼마나 서 있는가 (DECISIONS #245)
      '후반 내건축물': avg(후반, '내건축물'), '후반 상대건축물': avg(후반, '상대건축물'),
      '후반 내건축물방어막': avg(후반, '내건축물방어막'),
      '전체 내건축물': avg(턴별, '내건축물'),
      '전체 손패끝': avg(턴별, '손끝'), '전체 남은마나': avg(턴별, '남은마나')
    }
  };
}

/**
 * ⚡ **기동 기회 실측** (DECISIONS #264) — 몸이 전장에서 **자기 턴을 몇 번 살아서 맞는가**.
 *
 * 유저 질문: *"기동 예산 몸 체력에 연동하는 거 측정해봐"*. 기동의 값은 "한 번 × 쓸 수 있는 턴 수"인데
 * `ACTIVATED_RULES.expectedTurns`는 몸과 무관하게 소환수 1.5 · 건축물 2.5로 **추정**한 값이다.
 * 1/0/3 몸이 가벼운 기동을 사느라 스탯을 다 내준 실기(#263)가 이 질문의 출발점이다.
 *
 * 기회 = 소환된 **다음** 자기 턴부터, 그 턴 시작에 살아 있으면 1 (기동과 같은 문 — 소환된 턴에는 못 쓴다).
 * ⚠️ 판이 턴 상한으로 끝날 때 살아 있던 몸은 **더 쓸 수 있었다**(중도 절단) — 그래서 평균은 하한이다.
 *    절단된 몸의 비율을 함께 낸다.
 * ⚠️ 양 진영을 모두 센다 — 봇이 빌려 간 유저 카드도 같은 규칙으로 산다.
 */
export async function measureActivationChances({ seeds = [101, 202, 303, 404, 505, 606, 707, 808], turns = 14 } = {}) {
  const 덱장수 = BE.getActiveDeckCards().length;
  if (덱장수 < 10) throw new Error(`[기동 실측] 부팅이 덜 됐다 — 출전 덱 ${덱장수}장.`);
  const 몸들 = [];                                  // { 진영, 타입, 체력, 수비, 기회, 절단 }
  for (const seed of seeds) {
    const 장부 = new Map();                          // instanceId → 기록 (판마다 새로)
    const observe = (key, { count = true } = {}) => {
      const side = BE.__test.sides()[key];
      for (const m of side.minions || []) {
        if (!m || !(m.currentHp > 0)) continue;
        const id = `${key}:${m.instanceId || m.id || m.name}`;
        if (!장부.has(id)) 장부.set(id, { 진영: key, 타입: isStructureEntity(m) ? 'structure' : 'unit',
          체력: m.maxHp || m.currentHp, 수비: m.defense || 0, 방어막: m.maxShield || 0, 기회: 0, 절단: false });
        if (!count) continue;                                                              // 등록만
        if (Number.isFinite(m.summonedTurn) && m.summonedTurn >= state.turnCount) continue;   // 소환된 턴
        장부.get(id).기회++;
      }
    };
    await withSilentAlerts(() => playOne(seed, turns, observe));
    // 끝날 때 살아 있으면 절단 — 판이 **결판으로** 끝났으면 절단이 아니다(더 쓸 턴이 없었다)
    const S = BE.__test.sides();
    const 결판 = S.boss.hp <= 0 || S.player.hp <= 0;
    for (const key of ['player', 'boss']) {
      for (const m of S[key].minions || []) {
        const r = 장부.get(`${key}:${m.instanceId || m.id || m.name}`);
        if (r && m.currentHp > 0 && !결판) r.절단 = true;
      }
    }
    몸들.push(...장부.values());
  }
  BE.__test.reset();

  const 구간 = [[1, 5], [6, 10], [11, 20], [21, 30], [31, 999]];
  const 줄 = (xs, 이름) => {
    if (!xs.length) return null;
    const 평균 = xs.reduce((a, r) => a + r.기회, 0) / xs.length;
    const 영 = xs.filter(r => r.기회 === 0).length;
    return { 구간: 이름, 표본: xs.length, '평균 기회': +평균.toFixed(2),
      '기회 0 (한 번도 못 씀)': `${Math.round(영 / xs.length * 100)}%`,
      '절단(더 쓸 수 있었음)': `${Math.round(xs.filter(r => r.절단).length / xs.length * 100)}%` };
  };
  const 소환수 = 몸들.filter(r => r.타입 === 'unit');
  const 표 = 구간.map(([a, b]) => 줄(소환수.filter(r => r.체력 >= a && r.체력 <= b), `소환수 체력 ${a}~${b > 900 ? '' : b}`)).filter(Boolean);
  표.push(줄(소환수, '소환수 전체'));
  표.push(줄(몸들.filter(r => r.타입 === 'structure'), '건축물 전체'));
  return { 보스: state.currentBoss && state.currentBoss.name, 판수: seeds.length, 표: 표.filter(Boolean), 몸들 };
}
