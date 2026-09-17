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
import { DRY_HAND_FLOOR } from '../js/battle-rules.js';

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
async function playOne(seed, turns) {
  BE.initBattle({ seed });
  const rows = [];
  for (let t = 0; t < turns; t++) {
    if (BE.isGameOver()) break;
    if (!BE.__test.startTurn('player')) break;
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
      내HP: me.hp, 상대HP: foe.hp
    });
    BE.__test.endTurn('player');
    if (BE.isGameOver()) break;
    await BE.__test.takeBotTurn({ pace: 0 });
  }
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
  for (const s of seeds) 턴별.push(...(await playOne(s, turns)));
  BE.__test.reset();
  const 후반 = 턴별.filter(r => r.턴 >= lateFrom);
  return {
    턴별,
    요약: {
      보스: state.currentBoss && state.currentBoss.name,
      손패하한: DRY_HAND_FLOOR, 출전덱: 덱장수, 보유: 보유,
      판수: seeds.length, 총턴: 턴별.length, 후반턴: 후반.length,
      '후반 손패끝': avg(후반, '손끝'), '후반 남은마나': avg(후반, '남은마나'),
      '후반 낸장수': avg(후반, '낸장수'), '후반 상대손': avg(후반, '상대손'),
      '후반 내전장': avg(후반, '내전장'), '후반 상대전장': avg(후반, '상대전장'),
      '후반 내HP': avg(후반, '내HP'), '후반 상대HP': avg(후반, '상대HP'),
      '전체 손패끝': avg(턴별, '손끝'), '전체 남은마나': avg(턴별, '남은마나')
    }
  };
}
