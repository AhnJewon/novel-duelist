// 웹 원본의 전투 엔진을 브라우저 없이 node에서 불러온다.
// 화면 함수가 만지는 최소한의 DOM만 흉내 내고, 규칙 코드는 js/를 그대로 쓴다.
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

const js = (name) => import(new URL(`../../../js/${name}`, import.meta.url));

export const engine = await js('battle-engine.js');
export const { state } = await js('storage.js');
export const data = await js('data.js');
export const { sanitizeAndClampCardData } = await js('config.js');
export const { battleRng } = await js('rng.js');
export const { readCardSex } = await js('card-sex.js');
export const { collectTargetKeys, readTargetSpec, needsTargetPick } = await js('effect-targets.js');
export const identity = await js('archetype-identity.js');
export const combos = await js('archetype-combos.js');
export const races = await js('races.js');
export const { canPlayCard } = await js('combat-side.js');
export const cardKeywords = await js('card-keywords.js');
