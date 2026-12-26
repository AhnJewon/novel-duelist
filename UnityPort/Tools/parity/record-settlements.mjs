// 규칙을 벗어난 카드를 잔뜩 만들어 웹의 정산(sanitizeAndClampCardData)에 넣고, 넣은 것과 나온 것을 기록한다.
// 실행: node --experimental-default-type=module record-settlements.mjs <개수> <시드> <저장할 파일>
import { writeFileSync } from 'node:fs';
import { sanitizeAndClampCardData, unityExport } from './web-game.mjs';
import { makeRandom } from './random-cards.mjs';

const [count = '250', seed = '1', file = 'settlements.json'] = process.argv.slice(2);
const r = makeRandom(Number(seed));

const ELEMENTS = ['fire', 'water', 'lightning', 'holy', 'dark', 'nature'];
const STATUSES = ['stun', 'freeze', 'charm', 'corrosion', 'burn', 'poison', 'shock', 'vulnerable',
  'parasite', 'gestation', 'symbiosis', 'fruition', 'none'];
const COSTS = ['none', 'discardHand', 'sacrificeMinion', 'sacrificeStructure', 'payHp', '없는 비용'];
const NAMES = ['심연의 암살자', '무쇠 골렘', '별을 삼킨 드래곤', '잿빛 성벽', '메테오 스트라이크', '수정 제단', '되돌아오는 칼날'];
const percent = () => r.int(1, 90) / 100;

const EFFECTS = {
  damage: () => r.int(1, 45), shield: () => r.int(1, 45), heal: () => r.int(1, 45), multiHit: () => r.int(1, 6),
  critChance: percent, lifestealPercent: percent, executeThreshold: percent, thornsPercent: percent,
  drawCards: () => r.int(1, 5), manaGain: () => r.int(1, 5), damageReduction: () => r.int(1, 90),
  maxHpGain: () => r.int(1, 15), attackDown: () => r.int(1, 25), invulnerableTurns: () => r.int(1, 3),
  destroy: () => r.int(1, 5), destroyStructure: () => r.int(1, 4), disableStructure: () => r.int(1, 4),
  evolve: () => r.int(1, 4), transform: () => r.int(1, 4), elementShift: () => r.int(1, 6),
  searchDeck: () => r.int(1, 5), summonToken: () => r.int(1, 5),
  pierceShield: () => true, directAttack: () => true, isAoeSpell: () => true, doubleCastNext: () => true,
  silence: () => true, discardCard: () => true,
};

function randomSkill() {
  const skill = { name: '시험 효과' };
  for (let i = r.int(0, 4); i > 0; i--) {
    const key = r.pick(Object.keys(EFFECTS));
    skill[key] = EFFECTS[key]();
  }
  if (r.chance(0.3)) skill.statusEffect = { type: r.pick(STATUSES), duration: r.int(1, 5), value: r.int(0, 15) };
  if (r.chance(0.15)) skill.bodyStatus = true;
  if (r.chance(0.7)) skill.targetSide = r.pick(['foe', 'ally', 'self', 'any']);
  if (r.chance(0.6)) skill.targetScope = r.pick(['single', 'multi', 'all', 'random']);
  if (r.chance(0.4)) skill.targetCount = r.int(1, 5);
  if (r.chance(0.4)) skill.damageTarget = r.pick(['body', 'field', 'any']);
  if (r.chance(0.3)) skill.hpTarget = r.pick(['body', 'minion']);
  if (r.chance(0.2)) skill.activationCost = r.pick(COSTS);
  if (r.chance(0.3)) skill.elementShiftTo = r.pick([...ELEMENTS, '없는 속성']);
  if (r.chance(0.3)) skill.evolveInto = '이름이 아주아주 길어서 잘려야 하는 진화형';
  return skill;
}

function randomPassive() {
  const passive = {};
  if (r.chance(0.3)) passive.manaPerTurn = r.int(1, 2);
  if (r.chance(0.3)) passive.endTurnShield = r.int(2, 26);
  if (r.chance(0.3)) passive.endTurnAoeShield = r.int(2, 26);
  if (r.chance(0.3)) passive.endTurnAoeHeal = r.int(2, 26);
  if (r.chance(0.5)) {
    passive.aura = { scope: r.pick(['all', 'archetype', 'element', 'cardType']), attackBonus: r.int(0, 8), defenseBonus: r.int(0, 8),
      damageReduction: r.int(0, 40) };
    if (passive.aura.scope === 'element') passive.aura.scopeValue = r.pick(ELEMENTS);
    if (passive.aura.scope === 'cardType') passive.aura.scopeValue = r.pick(['unit', 'spell', 'structure', 'trap']);
  }
  return passive;
}

function randomPlan(index) {
  const cardType = r.pick(['unit', 'unit', 'spell', 'structure', 'trap']);
  const skill = randomSkill();
  if (cardType === 'structure' && r.chance(0.8)) skill.passiveEffect = randomPassive();
  if (r.chance(0.3)) skill.activated = randomSkill();
  if (r.chance(cardType === 'trap' ? 0.8 : 0.1)) skill.trapTrigger = r.pick(['foeAttacks', 'selfLowHp', 'foePlaysSpell', '없는 조건']);
  if (cardType === 'unit' && r.chance(0.15)) skill.isVanilla = true;
  if (r.chance(0.3)) skill.flavorText = r.pick(['밤은 길다.', '숫자 3이 든 문장이다.', '아주 '.repeat(20) + '긴 문장이다.']);
  const plan = {
    id: `settle-${index}`, name: r.pick(NAMES), cardType, element: r.pick(ELEMENTS),
    rarity: r.pick(['common', 'rare', 'epic', 'legendary']), cost: r.int(0, 9),
    attack: r.int(0, 40), defense: r.int(0, 30), hp: r.int(0, 60), skill,
  };
  if (r.chance(0.2)) plan.evolvesTo = '자라난 모습';
  if (r.chance(0.2)) plan.evolveCondition = r.pick(['lowHp', '없는 조건']);
  return plan;
}

const log = console.log;
console.log = console.info = () => {};
const cases = Array.from({ length: Number(count) }, (_, i) => {
  const plan = randomPlan(i);
  const costLocked = r.chance(0.5);
  const settled = sanitizeAndClampCardData({ ...structuredClone(plan), costLocked });
  return { costLocked, plan, settled: unityExport.exportCard(settled) };
});
writeFileSync(file, `[\n${cases.map((c) => JSON.stringify(c)).join(',\n')}\n]\n`);
log(`${cases.length}장을 ${file}에 적었습니다.`);
