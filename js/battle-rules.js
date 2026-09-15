// battle-rules.js - 양 진영이 공유하는 전투 상수 (import 없음)
//
// ⚠️ 이 파일은 아무것도 import하지 않는다. combat-side ↔ archetype-identity ↔ skill-effects가
//    서로를 import하면 순환이 생기므로, 셋이 함께 쓰는 숫자는 여기서만 정한다.
//
// 🐛 예전에는 같은 숫자가 네 곳에 흩어져 있었다 — 슬롯은 4(플레이어)/3(보스) 두 값,
//    손패 상한은 7(플레이어)/5(보스)에 skill-effects·archetype-combos·HAND_CAP까지 복제됐다.
//    "보스는 콤보를 가진 봇 플레이어"(DECISIONS #94)이므로 양 진영이 한 값을 쓴다.

/** 전장 슬롯 수 — 양 진영 동일 */
export const SLOT_CAP = 4;

/** 손패 상한 — 양 진영 동일 */
export const HAND_CAP = 7;

/**
 * 🏞️ **필드 존** 칸 수 — 건축물이 설 수 있는 자리 (DECISIONS #173).
 *
 * 유저 지적: *"건축물을 단순 벽이 아니라 전략적으로 쓰려면 소환수랑 다르게 다른 필드에
 * 개수가 제한되서 있어야 하는거 아니야?"* — 맞다. 예전에는 건축물이 소환수 4칸을 **함께**
 * 썼다. 그래서 건축물을 깔면 그만큼 전장이 비어 얻어맞았고, "전장 압박을 포기하고 사는
 * 패시브"라는 나쁜 환율 때문에 실제로 잘 쓰이지 않았다.
 *
 * 이제 두 자원은 **따로** 다툰다 — 소환수는 `SLOT_CAP`, 건축물은 여기서 정하는 2칸.
 * ⚠️ 배열은 여전히 `side.minions` 하나다(참조가 190곳이라 쪼개면 오라·사망처리·대상키·
 *    PvP 거울이 전부 흔들린다). 나뉘는 것은 **상한과 화면**이다.
 */
export const STRUCTURE_CAP = 2;

/** 이 개체가 필드(건축물)인가 — 판정을 문자열 비교로 흩뿌리지 않는다 */
export function isStructureEntity(entity) {
  return !!entity && entity.cardType === 'structure';
}

/**
 * 전장의 **소환수** 수. `minions` 배열에는 건축물도 함께 들어 있으므로
 * "전장이 꽉 찼나"를 물을 때는 반드시 이걸 쓴다 — `length`를 쓰면 필드 2칸이
 * 소환수 자리를 먹은 것처럼 계산되어 토큰 소환·연계가 조용히 불발한다.
 */
export function countUnits(minions) {
  return (minions || []).filter(e => e && !isStructureEntity(e)).length;
}

/** 전장의 **필드(건축물)** 수 */
export function countStructures(minions) {
  return (minions || []).filter(isStructureEntity).length;
}

/**
 * 🐑 **변신체** 규격 (DECISIONS #176).
 *
 * 변신은 상대 소환수를 이 몸으로 바꿔친다 — 치우지 않고 **자리에 남긴다**.
 * 이 게임은 전장에 소환수가 있으면 본체를 못 치므로(#84), 큰 놈을 이걸로 바꿔도
 * **벽은 그대로**다. `destroy`(치우고 본체 직행)와 값이 정반대인 이유다.
 *
 * ⚠️ 공격력을 0으로 두지 마세요 — 반격이 사라져 "무해한 벽"이 되면 상대가 오히려 편해집니다.
 *    작지만 0은 아닌 값이 "치우기도 애매하고 두기도 거슬리는" 자리를 만듭니다.
 */
export const TRANSFORM_TOKEN = { name: '양', icon: '🐑', attack: 1, defense: 0, hp: 5 };

/**
 * 🌵 가시(피해 반사) 지속 턴. 콤보 스텝이 `turns`를 안 주면 이 값.
 * 유저 결정(DECISIONS #94): 예전엔 보스 전용·영구였다 — 한 번 걸리면 전투 끝까지.
 * 그 진영의 턴 시작마다 1씩 줄고 0이 되면 반사가 사라진다 (2 = 상대 턴 두 번 동안 반사).
 */
export const THORNS_TURNS = 2;

/** 🤖 봇이 액션 사이에 두는 간격(ms) — 사람이 로그를 따라 읽을 수 있게. 하네스는 0을 넘긴다. */
export const BOT_PACE_MS = 400;

/**
 * 💀 처형 배수 — 상대 본체가 문턱 이하일 때 피해 배수. 카드 효과(skill-effects)와 보스 콤보 스텝(boss-ai)이
 * 같은 값을 쓴다. 🐛 예전엔 카드 2배 / 스텝 2.2배 / 키워드 사전 "2.2배 이상"으로 셋이 달랐다 (DECISIONS #94).
 */
export const EXECUTE_MULT = 2;
