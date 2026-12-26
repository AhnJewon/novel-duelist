// 시작 카드에는 드문 효과(융합, 변신, 사이클 등)가 거의 없다. 규칙을 고루 밟도록 무작위 카드를 만든다.
const ELEMENTS = ['fire', 'water', 'lightning', 'holy', 'dark', 'nature'];
const STATUSES = ['stun', 'freeze', 'charm', 'corrosion', 'burn', 'poison', 'shock', 'vulnerable',
  'parasite', 'gestation', 'symbiosis', 'fruition'];
const KEYWORDS = ['statusEffect', 'pierceShield', 'damage', 'shield', 'multiHit', 'drawCards'];
const TRIGGERS = ['foePlaysUnit', 'foePlaysSpell', 'foePlaysStructure', 'foeTrapActivates', 'foePlaysElement',
  'foePlaysArchetype', 'foePlaysKeyword', 'foeAttacks', 'selfLowHp', 'foeShielded'];
const COSTS = ['discardHand', 'sacrificeMinion', 'sacrificeStructure', 'payHp'];
const RACES = ['human', 'beast', 'undead', 'dragon', 'construct'];
const RARITIES = ['common', 'rare', 'epic', 'legendary'];

/** 카드 만들기 전용 난수. 전투 난수와 섞이면 안 된다. */
export function makeRandom(seed) {
  let s = seed >>> 0;
  const next = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const int = (min, max) => min + Math.floor(next() * (max - min + 1));
  return { next, int, chance: (p) => next() < p, pick: (list) => list[int(0, list.length - 1)] };
}

function effects(r) {
  return {
    damage: () => ({ damage: r.int(3, 20) }),
    multiHit: () => ({ damage: r.int(2, 6), multiHit: r.int(2, 3) }),
    crit: () => ({ damage: r.int(4, 12), critChance: 0.5, critMultiplier: r.pick([undefined, 2, 1.5]) }),
    execute: () => ({ damage: r.int(4, 12), executeThreshold: 0.5 }),
    lifesteal: () => ({ damage: r.int(4, 14), lifestealPercent: 0.5 }),
    pierce: () => ({ damage: r.int(4, 10), pierceShield: true }),
    aoe: () => ({ damage: r.int(3, 9), isAoeSpell: true, targetScope: undefined }),
    direct: () => ({ directAttack: true }),
    shield: () => ({ shield: r.int(3, 40) }),
    heal: () => ({ heal: r.int(3, 15), hpTarget: r.pick(['body', 'minion', undefined]) }),
    maxHp: () => ({ maxHpGain: r.int(2, 8) }),
    mana: () => ({ manaGain: r.int(1, 3) }),
    draw: () => ({ drawCards: r.int(1, 3) }),
    discard: () => ({ discardCard: true }),
    double: () => ({ doubleCastNext: true }),
    invulnerable: () => ({ invulnerableTurns: r.int(1, 2) }),
    reduction: () => ({ damageReduction: r.int(10, 60), reductionTurns: r.pick([undefined, 1, 3]) }),
    thorns: () => ({ thornsPercent: r.pick([0.2, 0.35, 0.5]) }),
    attackDown: () => ({ attackDown: r.int(1, 6) }),
    silence: () => ({ silence: true }),
    destroy: () => ({ destroy: r.int(1, 2) }),
    destroyStructure: () => ({ destroyStructure: 1 }),
    disableStructure: () => ({ disableStructure: 1 }),
    fuse: () => ({ fuseSummon: 1 }),
    evolve: () => ({ evolve: r.int(1, 2), evolveInto: r.pick([undefined, '무작위 3', '무작위 8']) }),
    elementShift: () => ({ elementShift: r.int(1, 2), elementShiftTo: r.pick([...ELEMENTS, undefined]) }),
    transform: () => ({ transform: r.int(1, 2) }),
    search: () => ({ searchDeck: r.int(1, 2) }),
    token: () => ({ summonToken: r.int(1, 2) }),
    status: () => ({
      statusEffect: { type: r.pick(STATUSES), duration: r.int(1, 3), value: r.pick([0, 3, 6]) },
      bodyStatus: r.chance(0.3),
    }),
  };
}

function targeting(r) {
  return {
    targetSide: r.pick(['foe', 'foe', 'foe', 'ally', 'self', 'any', undefined]),
    targetScope: r.pick(['single', 'single', 'multi', 'all', 'random', undefined]),
    targetCount: r.pick([1, 2, 3, undefined]),
    damageTarget: r.pick(['any', 'any', 'body', 'field', undefined]),
  };
}

function randomSkill(r, name) {
  const table = effects(r);
  const skill = { name, ...targeting(r) };
  for (let i = r.int(1, 3); i > 0; i--) Object.assign(skill, table[r.pick(Object.keys(table))]());
  if (r.chance(0.15)) skill.activationCost = r.pick(COSTS);
  return skill;
}

function randomPassive(r, archetypes) {
  const passive = {};
  if (r.chance(0.4)) passive.manaPerTurn = r.int(1, 2);
  if (r.chance(0.3)) passive.endTurnShield = r.int(2, 8);
  if (r.chance(0.3)) passive.endTurnAoeShield = r.int(2, 6);
  if (r.chance(0.3)) passive.endTurnAoeHeal = r.int(2, 6);
  if (r.chance(0.6)) {
    passive.aura = {
      attackBonus: r.int(0, 4), defenseBonus: r.int(0, 3), damageReduction: r.pick([0, 15, 50]),
      scope: r.pick(['all', 'archetype', 'element', 'cardType']),
    };
    if (passive.aura.scope === 'element' && r.chance(0.5)) passive.aura.scopeValue = r.pick(ELEMENTS);
    if (passive.aura.scope === 'cardType') passive.aura.scopeValue = r.pick(['unit', 'structure', undefined]);
  }
  return passive;
}

function randomCard(r, index, archetypes) {
  const cardType = r.pick(['unit', 'unit', 'unit', 'unit', 'spell', 'spell', 'structure', 'trap']);
  const theme = r.chance(0.6) ? r.pick(archetypes) : null;
  const name = `무작위 ${index}`;
  const onField = cardType === 'unit' || cardType === 'structure';
  const card = {
    id: `random-${index}`, name, cardType, element: r.pick(ELEMENTS), rarity: r.pick(RARITIES), cost: r.int(0, 5),
    attack: cardType === 'unit' ? r.int(0, 12) : 0,
    defense: onField ? r.int(0, 6) : 0,
    hp: onField ? r.int(4, 30) : 0,
  };
  if (theme) Object.assign(card, { themeId: theme.id, themeName: theme.name, themeKeyword: theme.keyword });

  const skill = cardType === 'unit' && r.chance(0.25) ? { name: '바닐라', isVanilla: true } : randomSkill(r, `효과 ${index}`);
  if (cardType === 'structure') skill.passiveEffect = randomPassive(r, archetypes);
  if (cardType === 'trap') {
    skill.trapTrigger = r.pick(TRIGGERS);
    skill.condition = { element: r.pick(ELEMENTS), archetype: r.pick(archetypes).name, keyword: r.pick(KEYWORDS) };
  }
  if (onField && r.chance(0.3)) skill.activated = randomSkill(r, `기동 ${index}`);
  card.skills = [skill];

  if (cardType !== 'unit') return card;
  if (r.chance(0.2)) Object.assign(card, { evolvesTo: `무작위 ${r.int(0, 29)}` });
  if (card.evolvesTo) {
    card.evolveCondition = r.pick(['always', 'lowHp', 'bossShielded', 'handRich', 'lateGame', 'earlyGame', 'foeBoardFull',
      'deckLow', 'statusOnBoard', 'elementVariety', 'archetypePair', 'charged']);
  }
  if (r.chance(0.12)) card.fusionMaterials = [`무작위 ${r.int(0, 29)}`];
  if (r.chance(0.4)) card.races = [r.pick(RACES)];
  return card;
}

// 앞의 연계가 뒤의 연계에 쓸 것을 만들어 준다. 따로 뽑으면 뒤쪽은 거의 불발이라 대조할 것이 없다.
const PAIRS = [['inflict', 'spread'], ['inflict', 'harvest'], ['stockpile', 'discharge'], ['stackDeck', 'deckCast'],
  ['specialSummon', 'fusion'], ['shieldHeal', 'shieldToBlade'], ['pact', 'cleanse'], ['chainDamage', 'echo']];

/** 연계의 모든 액션, 조건, 증가 방식, 범위가 고루 나오는 카드군. */
export function randomArchetypes(seed, tables, count = 4) {
  const r = makeRandom(seed * 104729);
  const some = (list, max) => Array.from({ length: r.int(0, max) }, () => r.pick(list));
  const combo = () => ({
    action: r.pick(tables.actions),
    trigger: r.chance(0.5) ? 'always' : r.pick(tables.triggers),
    scaling: r.pick(tables.scalings),
    ...(r.chance(0.2) ? { statuses: some(STATUSES, 4) } : {}),
  });
  return Array.from({ length: count }, (_, i) => {
    const elements = [...new Set([r.pick(ELEMENTS), ...some(ELEMENTS, 3)])];
    // 카드 이름이 "무작위 12" 꼴이므로 숫자 앞자리가 이름 키워드 노릇을 한다.
    const keywords = [`위 ${r.int(1, 9)}`, ...some(['위 1', '위 2', '위 3', '무작위'], 2)];
    return {
      id: `theme-${i}`, name: `카드군 ${i}`, element: elements[0], elements, keyword: keywords[0], keywords,
      subKeywords: r.chance(0.3) ? some(['위 1', '위 2', '위 3', '위 4'], 4) : undefined,
      comboKeywords: some(tables.cardKeywords, 3).concat(r.pick(['directAttack', 'pierceShield'])),
      races: r.chance(0.5) ? some(RACES, 2) : undefined,
      combos: r.chance(0.5)
        ? r.pick(PAIRS).map((action) => ({ ...combo(), action }))
        : Array.from({ length: r.pick([1, 1, 2, 3]) }, combo),
      comboStatus: r.pick(STATUSES),
      comboStatuses: some(STATUSES, 3),
      comboScope: r.pick(['archetype', 'archetype', ...tables.scopes]),
      comboScopeValue: r.pick([undefined, 'unit', 'spell', 'structure', 'trap']),
      comboScaling: r.pick(tables.scalings),
    };
  });
}

export function randomCards(seed, archetypes, count = 30) {
  const r = makeRandom(seed);
  return Array.from({ length: count }, (_, i) => randomCard(r, i, archetypes));
}
