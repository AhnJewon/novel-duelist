// 웹 원본으로 무작위 수를 두며 여러 판을 진행하고, 수마다 판 전체 상태를 기록한다.
// 유니티 코어는 같은 시드와 같은 수로 같은 상태가 나와야 한다 (Tests/Editor/WebParityTests.cs).
//   node --experimental-default-type=module Tools/parity/record-games.mjs <출력 폴더> <판 수> [시작 시드] [팩 규칙 파일]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import {
  applyRules, battleRng, canPlayCard, cardKeywords, collectTargetKeys, combos, data, engine, identity, needsTargetPick, readTargetSpec, state,
} from './web-game.mjs';
import { bossPowerCards, exportArchetype, exportBoss, exportCard } from './card-export.mjs';
import { makeRandom, randomArchetypes, randomCards } from './random-cards.mjs';

const MAX_TURNS = 14;
const [outDir, gameCount = '10', firstSeed = '1', rulesFile] = process.argv.slice(2);
if (!outDir) throw new Error('출력 폴더를 적어 주세요.');

const rules = rulesFile ? JSON.parse(readFileSync(rulesFile, 'utf8')) : null;
if (rules) applyRules(rules);

const skillOf = (card) => (card.skills && card.skills[0]) || card.skill || null;
const flag = (value) => (value ? 1 : 0);

function describeEntity(e) {
  const statuses = Object.entries(e.statuses || {}).filter(([, s]) => s && s.turns > 0)
    .map(([type, s]) => `${type}:${s.turns}:${s.value}:${s.sourceId ?? ''}`).join(',');
  return [
    e.instanceId, e.name, e.element ?? '', `${e.attack || 0}/${e.defense || 0}/${e.currentHp}/${e.maxHp}`, `sh${e.shield || 0}`,
    `can${flag(e.canAttack)}`, `turn${e.summonedTurn ?? -1}`, `used${e.activatedUsed || 0}`, `off${flag(e.disabled)}`,
    `mute${flag(e.silenced)}`, `direct${flag(e.directAttack)}`, `brief${flag(Number.isFinite(e.ephemeralUntil))}`, `block${e.blockedBy || ''}`, statuses,
  ].join('|');
}

const describeMap = (map) => Object.entries(map || {}).map(([key, value]) => `${key}:${value}`).sort().join(' ');

function describeSide(side) {
  const ids = (cards) => cards.map((c) => c.instanceId).join(' ');
  const b = side.buffs;
  const statuses = Object.entries(side.statuses).filter(([, s]) => s && s.turns > 0)
    .map(([type, s]) => `${type}:${s.turns}:${s.value}`).join(',');
  return [
    `hp ${side.hp}/${side.maxHp} shield ${side.shield} mana ${side.mana}/${side.maxMana}`,
    `deck ${ids(side.deck)}`, `hand ${ids(side.hand)}`, `traps ${ids(side.traps)}`,
    `board ${side.minions.map(describeEntity).join(' ; ')}`, `status ${statuses}`,
    `buffs ${flag(b.doubleCast)} ${flag(b.pierceShield)} ${b.invulnerable || 0} ${b.damageReduction || 0} `
      + `${b.damageReductionTurns || 0} ${Math.round((b.thorns || 0) * 100)} ${b.thornsTurns || 0}`,
    `charges ${describeMap(b.charges)}`, `combo ${describeMap(b.lastCombo)}`,
  ].join('\n');
}

function snapshot() {
  const { player, boss } = engine.__test.sides();
  return `turn ${state.turnCount} rng ${battleRng().calls}\n${describeSide(player)}\n${describeSide(boss)}`;
}

const comboTables = {
  actions: Object.keys(combos.ARCHETYPE_COMBO_ACTIONS),
  triggers: Object.keys(identity.COMBO_TRIGGERS),
  scalings: Object.keys(identity.COMBO_SCALINGS),
  scopes: Object.keys(identity.COMBO_SCOPES),
  cardKeywords: Object.keys(cardKeywords.CARD_KEYWORDS),
};

// 원본의 회수 순환은 전장 표시(필드 정지, 침묵, 찰나)를 덱까지 가져가고, 토큰은 체력 30으로 돌아온다.
// 유니티는 "온전한 몸으로 돌려보낸다"는 뜻대로 고쳤으므로 기록할 때도 그렇게 맞춘다.
const recycle = combos.ARCHETYPE_COMBO_ACTIONS.recycle;
const originalRecycle = recycle.run;
recycle.run = (ctx) => {
  const result = originalRecycle(ctx);
  if (!result) return result;
  const card = ctx.game.playerDeck[ctx.game.playerDeck.length - 1];
  for (const key of ['disabled', 'silenced', 'ephemeralUntil', 'activatedUsed']) delete card[key];
  card.hp = card.maxHp;
  if (card.cardType === 'structure') card.defense = card.maxShield;
  return result;
};

/**
 * 보스 전용 카드는 효과를 skills와 skill 두 곳에 들고 있는데, 원본의 침묵은 skills만 지운다.
 * 유니티 카드는 효과가 한 벌이라 침묵이 온전히 듣는다. 기록도 한 벌만 남겨 맞춘다.
 */
function dropSkillCopies() {
  const { player, boss } = engine.__test.sides();
  for (const card of [...player.deck, ...player.hand, ...boss.deck, ...boss.hand, ...state.bossDeckSource]) {
    if (card.skills?.[0]) delete card.skill;
  }
}

/** 팩 규칙은 드문 상태이상에만 걸린다. 카드 절반이 그 상태이상을 쓰게 하고 성별도 섞는다. */
function favorRules(cards, seed) {
  const r = makeRandom(seed * 104729);
  const types = [...Object.keys(rules.statusEffects), ...Object.keys(rules.statusTweaks), 'parasite', 'symbiosis'];
  for (const card of cards) {
    if (card.cardType === 'unit') card.sex = r.pick(['female', 'male', 'futa', 'neuter']);
    const status = skillOf(card)?.statusEffect;
    if (status?.type && r.chance(0.5)) status.type = r.pick(types);
  }
}

const isOver = () => state.playerHp <= 0 || state.currentBoss.currentHp <= 0;

function choosePlay(r) {
  const { player } = engine.__test.sides();
  const options = player.hand.map((card, i) => i).filter((i) => canPlayCard(player, player.hand[i]).ok);
  if (options.length === 0) return null;
  const index = r.pick(options);
  const card = player.hand[index];
  const slot = r.chance(0.3) ? r.int(0, player.minions.length) : null;
  const skill = skillOf(card);
  let picked = null;
  if (card.cardType !== 'trap' && skill && needsTargetPick(skill)) {
    const spec = readTargetSpec(skill);
    const keys = collectTargetKeys(state, spec);
    const need = Math.min(keys.length, spec.scope === 'multi' ? spec.count : 1);
    picked = [];
    while (picked.length < need) picked.push(...keys.splice(r.int(0, keys.length - 1), 1));
    if (picked.length === 0) picked = null;
  }
  return { do: 'play', index, slot, picked };
}

function chooseAttack(r) {
  const { player, boss } = engine.__test.sides();
  const ready = player.minions.map((m, i) => i).filter((i) => player.minions[i].canAttack && player.minions[i].attack > 0
    && player.minions[i].cardType !== 'structure');
  if (ready.length === 0) return null;
  const targets = ['face', ...boss.minions.map((_, i) => `foe:${i}`)];
  return { do: 'attack', slot: r.pick(ready), target: r.pick(targets) };
}

function chooseActivation(r) {
  const { player } = engine.__test.sides();
  const ready = player.minions.map((_, i) => i).filter((i) => engine.canActivate(player, player.minions[i]).ok);
  return ready.length > 0 ? { do: 'activate', slot: r.pick(ready) } : null;
}

async function perform(action) {
  const { player } = engine.__test.sides();
  if (action.do === 'play') engine.playCardFor(player, player.hand[action.index], action);
  else if (action.do === 'attack') engine.resolveAttack(player, action.slot, action.target);
  else if (action.do === 'activate') engine.activateMinionAbility(action.slot);
  else {
    engine.__test.endTurn('player');
    await engine.__test.takeBotTurn({ pace: 0 });
    if (!isOver()) engine.__test.startTurn('player');
  }
}

async function recordGame(seed) {
  const r = makeRandom(seed * 7919);
  // 세 판 중 한 판은 실제 시작 카드로 둔다.
  const archetypes = seed % 3 === 0 ? data.DEFAULT_THEME_ARCHETYPES : randomArchetypes(seed, comboTables);
  const cards = seed % 3 === 0 ? data.DEFAULT_STARTER_CARDS : randomCards(seed, archetypes);
  if (rules && seed % 3 !== 0) favorRules(cards, seed);
  const deck = seed % 3 === 0
    ? cards.map((c) => c.id)
    : Array.from({ length: 18 }, () => r.pick(cards).id);
  const boss = data.BOSS_DATA[seed % data.BOSS_DATA.length];

  state.cardsCollection = cards.map((card) => {
    const copy = structuredClone(card);
    // 원본은 함정 조건을 skill에 저장하고 최상위에서 읽는다. 저장된 뜻대로 돌도록 올려 준다.
    const skill = skillOf(copy);
    if (skill?.trapTrigger) Object.assign(copy, { trapTrigger: skill.trapTrigger, condition: skill.condition });
    return copy;
  });
  state.activeDeckCardIds = deck;
  state.bossesList = [boss];
  state.currentBossIdx = 0;
  state.archetypesList = archetypes;
  engine.initBattle({ seed });
  dropSkillCopies();

  const steps = [{ state: snapshot() }];
  while (!isOver() && state.turnCount < MAX_TURNS) {
    const chooser = r.pick([choosePlay, choosePlay, choosePlay, chooseAttack, chooseAttack, chooseActivation, null]);
    const action = chooser ? chooser(r) : { do: 'end' };
    if (!action) continue;
    await perform(action);
    steps.push({ ...action, state: snapshot() });
  }
  return {
    seed,
    ...(rules ? { rules } : {}),
    library: {
      cards: cards.map(exportCard), starterDeck: deck, bosses: [exportBoss(boss)],
      bossPowerCards: bossPowerCards(), archetypes: archetypes.map(exportArchetype),
    },
    steps,
  };
}

/** 수 하나를 한 줄로 적는다. 기록을 다시 만들었을 때 달라진 수만 diff에 보인다. */
function toJson({ seed, rules: used, library, steps }) {
  const lines = steps.map((step) => JSON.stringify(step)).join(',\n');
  return `{"seed":${seed},${used ? `"rules":${JSON.stringify(used)},` : ''}"library":${JSON.stringify(library)},"steps":[\n${lines}\n]}\n`;
}

mkdirSync(outDir, { recursive: true });
let steps = 0;
for (let i = 0; i < Number(gameCount); i++) {
  const seed = Number(firstSeed) + i;
  const game = await recordGame(seed);
  steps += game.steps.length;
  writeFileSync(`${outDir}/game-${String(seed).padStart(4, '0')}.json`, toJson(game));
}
console.log(`${gameCount}판, ${steps}수를 기록했습니다 → ${outDir}`);
process.exit(0);
