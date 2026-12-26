// 웹의 시작 카드, 보스, 카드군을 유니티가 읽을 JSON 하나로 내보낸다.
//   node --experimental-default-type=module Tools/parity/export-data.mjs
import { writeFileSync } from 'node:fs';
import { data, state } from './web-game.mjs';
import { bossPowerCards, exportArchetype, exportBoss, exportCard } from './card-export.mjs';

const cards = data.DEFAULT_STARTER_CARDS.map(exportCard);
const library = {
  cards,
  starterDeck: state.activeDeckCardIds?.length > 0 ? state.activeDeckCardIds : cards.map((c) => c.id),
  bosses: data.BOSS_DATA.map(exportBoss),
  bossPowerCards: bossPowerCards(),
  archetypes: data.DEFAULT_THEME_ARCHETYPES.map(exportArchetype),
};
const target = new URL('../../Assets/NovelDuelist/Data/Resources/card-library.json', import.meta.url);
writeFileSync(target, JSON.stringify(library, null, 2) + '\n');
console.log(`카드 ${cards.length}장, 덱 ${library.starterDeck.length}장, 보스 ${library.bosses.length}종 → ${target.pathname}`);
process.exit(0);
