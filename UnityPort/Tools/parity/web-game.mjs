// 웹 원본의 전투 엔진을 브라우저 없이 node에서 불러온다.
// 화면 함수가 만지는 최소한의 DOM만 흉내 내고, 규칙 코드는 js/를 그대로 쓴다.
import { registerHooks } from 'node:module';

const store = new Map();
globalThis.window = globalThis;
globalThis.localStorage = {
  getItem: (key) => store.get(key) ?? null,
  setItem: (key, value) => store.set(key, String(value)),
  removeItem: (key) => store.delete(key),
};
const element = () => ({
  style: {}, classList: { add() {}, remove() {}, toggle() {} }, setAttribute() {}, appendChild() {},
});
globalThis.document = {
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener() {},
  createElement: element,
  body: element(),
};
globalThis.alert = () => {};
globalThis.addEventListener = () => {};

// 웹의 등장 효과는 "적 전체"라고 적혀 있어도 전체에 닿지 않는다. 유니티는 적힌 대로 닿으므로(#273) 기록할 때만 맞춘다.
const ENTRY_CASTS = ["{ sourceLabel: '전투의 함성', allowAoe: false });", '{ sourceLabel: label, allowAoe: false,'];
registerHooks({
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    if (!url.endsWith('/js/battle-engine.js')) return loaded;
    let source = String(loaded.source);
    for (const cast of ENTRY_CASTS) {
      if (source.split(cast).length !== 2) throw new Error(`웹 엔진에서 등장 효과를 찾지 못했습니다: ${cast}`);
      source = source.replace(cast, cast.replace('false', 'true'));
    }
    return { ...loaded, source };
  },
});

const js = (name) => import(new URL(`../../../js/${name}`, import.meta.url));

export const engine = await js('battle-engine.js');
const storage = await js('storage.js');
export const { state } = storage;
export const data = await js('data.js');
export const { sanitizeAndClampCardData } = await js('config.js');
export const { battleRng } = await js('rng.js');
export const { collectTargetKeys, readTargetSpec, needsTargetPick } = await js('effect-targets.js');
export const identity = await js('archetype-identity.js');
export const combos = await js('archetype-combos.js');
export const { canPlayCard } = await js('combat-side.js');
export const cardKeywords = await js('card-keywords.js');
const { STATUS_EFFECTS } = await js('status-effects.js');
const { STATUS_CYCLES } = await js('status-cycles.js');
export const unityExport = await js('unity-export.js');

/** 플레이버 팩의 상태이상 규칙을 얹는다 (local-flavor.js의 applyPackToTables와 같은 자리). */
export function applyRules({ statusEffects = {}, statusTweaks = {}, cycles = {} }) {
  Object.assign(STATUS_EFFECTS, statusEffects);
  for (const [type, tweak] of Object.entries(statusTweaks)) Object.assign(STATUS_EFFECTS[type], tweak);
  for (const [type, { payoff }] of Object.entries(cycles)) Object.assign(STATUS_CYCLES[type].payoff, payoff);
}

/** 웹이 켜질 때 보관함에 하는 일 (main.js의 부팅 순서). 순서를 바꾸면 결과가 달라진다. */
export async function bootCollection() {
  const archetypes = await js('archetype-service.js');
  await archetypes.loadArchetypes();
  await storage.loadInitialData();
  await archetypes.repairArchetypeRecords({ silent: true });
  await archetypes.mergeDuplicateArchetypes({ silent: true });
  await archetypes.rebalanceExistingCards({ silent: true });
}
