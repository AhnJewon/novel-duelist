// 웹의 시작 카드, 보스, 카드군을 유니티가 읽을 JSON 하나로 내보낸다.
//   node --experimental-default-type=module Tools/parity/export-data.mjs
import { writeFileSync } from 'node:fs';
import { bootCollection, data, unityExport, state } from './web-game.mjs';
import { bossPowerCards, exportBoss } from './card-export.mjs';

// data.js의 정의가 아니라 웹이 켜진 뒤의 보관함을 내보낸다. 웹은 켜질 때 카드를 정산하고
// 카드군의 상태이상을 설명에서 읽어 채운다. 그 뒤의 모습이 실제로 전투에 나간다.
await bootCollection();
const { cards, archetypes, deck } = unityExport.buildUnityExport(state);
const library = {
  cards,
  starterDeck: deck,
  bosses: data.BOSS_DATA.map(exportBoss),
  bossPowerCards: bossPowerCards(),
  archetypes,
};
const target = new URL('../../Assets/NovelDuelist/Data/card-library.json', import.meta.url);
writeFileSync(target, JSON.stringify(library, null, 2) + '\n');
console.log(`카드 ${cards.length}장, 덱 ${library.starterDeck.length}장, 보스 ${library.bosses.length}종 → ${target.pathname}`);
process.exit(0);
