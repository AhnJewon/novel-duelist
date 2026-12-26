// unity-export.js - 보관함을 유니티판(UnityPort)이 읽는 파일로 내보낸다
//
// 웹 카드는 같은 뜻을 적는 방식이 여럿이다: skill과 skills[0], 숫자 대신 true, 연계의 옛 이름,
// 최상위에 적힌 함정 조건. 유니티가 그걸 다시 해석하면 정규화가 두 언어에 두 벌이 되어 갈라진다.
// 그래서 **웹이 읽은 결과**를 적어 보내고, 유니티는 적힌 대로만 읽는다.
// 개발 도구(UnityPort/Tools/parity)도 같은 함수를 써서 시작 카드와 대조용 판을 만든다.

import { state } from './storage.js';
import { getCopies } from './card-copies.js';
import { readArt } from './card-art.js';
import { readCardSex } from './card-sex.js';
import { readRaces, getAllowedRaces } from './races.js';
import { flavorDisplayText } from './local-flavor.js';
import { normalizeComboAction } from './archetype-combos.js';
import { readThemeKeywords, readSubKeywords, readThemeConceptKeywords, readThemeCombos, readThemeStatuses,
         normalizeComboScope, normalizeScaling } from './archetype-identity.js';

/** 유니티 쪽 CollectionImport.cs의 값과 같아야 한다. 형식을 바꾸면 버전을 올린다. */
export const UNITY_EXPORT_FORMAT = 'novel-duelist-unity';
export const UNITY_EXPORT_VERSION = 1;

const ART_MAX_SIDE = 640;
const ART_QUALITY = 0.85;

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

export function pickFilled(source, fields) {
  return Object.fromEntries(fields.filter((f) => !isEmpty(source[f])).map((f) => [f, source[f]]));
}

function exportSkill(skill) {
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
  const out = pickFilled({ cardType: 'unit', ...card }, CARD_FIELDS);
  // 성별 추론은 이미지 프롬프트까지 읽는데 그 글은 옮기지 않으므로, 결과만 적어 보낸다.
  if (out.cardType === 'unit') out.sex = readCardSex(card);
  if (out.races) out.races = readRaces(card);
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
    ...pickFilled(a, ['id', 'name', 'element', 'elements', 'keyword', 'description', 'concept', 'comboScopeValue']),
    keywords: readThemeKeywords(a),
    subKeywords: readSubKeywords(a),
    conceptKeywords: readThemeConceptKeywords(a),
    races: getAllowedRaces(a),
    combos: readThemeCombos(a)
      .map((c) => ({ ...c, action: normalizeComboAction(c.action) }))
      .filter((c) => c.action),
    comboStatuses: readThemeStatuses(a),
    comboScope: normalizeComboScope(a.comboScope),
    comboScaling: normalizeScaling(a.comboScaling),
  };
}

/** 보관함, 출전 덱, 카드군. 그림은 뺀다 (그림은 브라우저에서만 바꿀 수 있어 따로 얹는다). */
export function buildUnityExport({ cardsCollection = [], activeDeckCardIds = [], archetypesList = [] } = {}) {
  return {
    format: UNITY_EXPORT_FORMAT,
    version: UNITY_EXPORT_VERSION,
    cards: cardsCollection.map((c) => ({ ...exportCard(c), copies: getCopies(c) })),
    archetypes: archetypesList.map(exportArchetype),
    deck: [...activeDeckCardIds],
  };
}

/** 유니티는 webp를 읽지 못하므로 JPEG로 바꾼다. 못 읽는 그림은 null이다. */
function toJpegBase64(url) {
  return new Promise((resolve) => {
    const img = new Image();
    if (/^https?:/.test(url)) img.crossOrigin = 'anonymous';
    img.onerror = () => resolve(null);
    img.onload = () => {
      const scale = Math.min(1, ART_MAX_SIDE / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      try {
        resolve(canvas.toDataURL('image/jpeg', ART_QUALITY).split(',')[1] || null);
      } catch (e) {
        resolve(null);   // 외부 서버가 읽기를 막은 그림
      }
    };
    img.src = url;
  });
}

/** 보관함의 "유니티로 내보내기" 버튼 */
export async function exportForUnity() {
  const file = buildUnityExport(state);
  // 유니티판은 플레이버 팩에서 화면에 보이는 글만 읽는다. 팩이 켜져 있어도 그림은 기본 그림만 보낸다.
  const flavor = flavorDisplayText();
  if (flavor) file.flavor = flavor;
  const arts = await Promise.all(state.cardsCollection.map(async (card) => {
    const url = readArt(card, 'base').imageUrl;
    return [card.id, url ? await toJpegBase64(url) : null];
  }));
  file.art = Object.fromEntries(arts.filter(([, jpeg]) => jpeg));

  const link = document.createElement('a');
  const blobUrl = URL.createObjectURL(new Blob([JSON.stringify(file)], { type: 'application/json' }));
  link.href = blobUrl;
  link.download = `novel_duelist_unity_${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(blobUrl);

  const missing = file.cards.length - Object.keys(file.art).length;
  alert(`유니티용 파일을 저장했습니다. 카드 ${file.cards.length}장, 카드군 ${file.archetypes.length}개`
    + (missing > 0 ? `\n그림이 없거나 읽지 못한 카드: ${missing}장` : ''));
}
