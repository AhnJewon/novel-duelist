// 웹 데이터를 유니티가 읽는 JSON으로 바꾼다. 카드와 카드군은 웹의 "유니티로 내보내기"와 같은 함수를 쓴다.
import { data, sanitizeAndClampCardData, unityExport } from './web-game.mjs';

export const { exportArchetype, exportCard } = unityExport;

export function exportBoss(b) {
  return unityExport.pickFilled(b,
    ['id', 'name', 'title', 'element', 'maxHp', 'shield', 'dialogueOnStart', 'dialogueLowHp', 'themeId', 'themeName']);
}

/** 보스 전용 카드는 웹에서 덱에 들어가기 직전에 예산 정산을 받는다. 정산이 끝난 모습으로 내보낸다. */
export function bossPowerCards() {
  return data.BOSS_POWER_CARDS.map((card) => {
    const fixed = sanitizeAndClampCardData({ ...card, rarity: card.rarity || 'rare' });
    return exportCard({ ...fixed, skills: [fixed.skill] });
  });
}
