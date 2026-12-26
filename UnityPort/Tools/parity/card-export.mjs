// 웹 카드 객체를 유니티 Card 클래스가 읽는 JSON으로 바꾼다.
import { combos, data, identity, races, readCardSex, sanitizeAndClampCardData } from './web-game.mjs';

const CARD_FIELDS = [
  'id', 'name', 'title', 'cardType', 'element', 'races', 'themeId', 'themeName', 'themeKeyword', 'rarity',
  'cost', 'attack', 'defense', 'hp', 'directAttack', 'evolvesTo', 'evolveCondition', 'fusionMaterials', 'sex', 'hostImmune',
];
const COUNT_FIELDS = new Set([
  'destroy', 'destroyStructure', 'disableStructure', 'fuseSummon', 'evolve', 'elementShift', 'transform',
  'searchDeck', 'summonToken', 'drawCards', 'invulnerableTurns',
]);
const isEmpty = (v) => v === null || v === undefined || v === '' || v === false || v === 0
  || (Array.isArray(v) && v.length === 0);

function pick(source, fields) {
  return Object.fromEntries(fields.filter((f) => !isEmpty(source[f])).map((f) => [f, source[f]]));
}

export function exportSkill(skill) {
  if (!skill) return undefined;
  const out = {};
  for (const [key, value] of Object.entries(skill)) {
    if (isEmpty(value) || key === 'cost') continue;
    if (key === 'activated') out.activated = exportSkill(value);
    else if (key === 'statusEffect' && (!value.type || value.type === 'none')) continue;
    else if (value === true && COUNT_FIELDS.has(key)) out[key] = 1;
    else out[key] = value;
  }
  return out;
}

export function exportCard(card) {
  const out = pick({ cardType: 'unit', ...card }, CARD_FIELDS);
  // 성별 추론은 이미지 프롬프트까지 읽는데 그 글은 옮기지 않으므로, 결과만 적어 보낸다.
  if (out.cardType === 'unit') out.sex = readCardSex(card);
  if (out.races) out.races = races.readRaces(card);
  const skill = exportSkill((card.skills && card.skills[0]) || card.skill);
  if (skill) {
    // 옛 카드는 함정 조건을 카드 최상위에 적었다.
    if (card.trapTrigger && !skill.trapTrigger) skill.trapTrigger = card.trapTrigger;
    if (card.condition && !skill.condition) skill.condition = card.condition;
    out.skill = skill;
  }
  return out;
}

/** 카드군마다 연계를 적는 방식이 여럿이라(옛 이름, 대표 하나, 목록), 웹이 읽은 결과를 적어 보낸다. */
export function exportArchetype(a) {
  return {
    ...pick(a, ['id', 'name', 'element', 'elements', 'keyword', 'description', 'comboScopeValue']),
    keywords: identity.readThemeKeywords(a),
    subKeywords: identity.readSubKeywords(a),
    conceptKeywords: identity.readThemeConceptKeywords(a),
    races: races.getAllowedRaces(a),
    combos: identity.readThemeCombos(a)
      .map((c) => ({ ...c, action: combos.normalizeComboAction(c.action) }))
      .filter((c) => c.action),
    comboStatuses: identity.readThemeStatuses(a),
    comboScope: identity.normalizeComboScope(a.comboScope),
    comboScaling: identity.normalizeScaling(a.comboScaling),
  };
}

export function exportBoss(b) {
  return pick(b, ['id', 'name', 'title', 'element', 'maxHp', 'shield', 'dialogueOnStart', 'dialogueLowHp', 'themeId', 'themeName']);
}

/** 보스 전용 카드는 웹에서 덱에 들어가기 직전에 예산 정산을 받는다. 정산이 끝난 모습으로 내보낸다. */
export function bossPowerCards() {
  return data.BOSS_POWER_CARDS.map((card) => {
    const fixed = sanitizeAndClampCardData({ ...card, rarity: card.rarity || 'rare' });
    return exportCard({ ...fixed, skills: [fixed.skill] });
  });
}
