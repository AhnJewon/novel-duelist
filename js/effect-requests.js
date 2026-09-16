// effect-requests.js - 🗒️ **미구현 효과 요청 장부** (DECISIONS #186)
//
// 유저 제안: *"LLM이 자유롭게 효과나 이런 걸 만들게 하고, 사용 안 되는 건 숨기고,
//   이후에 너랑 나랑 그런 구현 안 된 효과들 모아서 따로 구현하는 건 어때?"*
//
// 왜 이게 맞나. 지금까지 LLM이 모르는 효과 필드를 쓰면 `card-validator`가 **반려**하고
// 재요청을 돌렸다. 그 결과는 셋 다 나쁘다:
//   ① 시간이 두 배로 든다 (재요청)
//   ② 모델이 결국 아는 효과로 물러선다 — 카드가 평균으로 수렴한다
//   ③ **그 아이디어가 사라진다.** 무엇을 만들고 싶어 했는지 아무 데도 안 남는다
// 이제는 카드에서 **떼되 장부에 적는다.** 카드는 거짓말하지 않고(규칙 82·43),
// 아이디어는 남아서 우리가 진짜 효과로 구현할 후보가 된다.
//
// ⚠️ 장부의 값이 엔진에 닿으면 안 된다. 여기 있는 것은 **아직 없는 것**이다.
//    읽는 곳은 콘솔 표 하나뿐이고, 카드 데이터에는 절대 되돌려 넣지 않는다.
// ⚠️ 장부는 유저 데이터다 — 하네스는 `{ persist: false }`로 부른다 (규칙 122·267).

import { state, dbSave, dbLoad } from './storage.js';

const STORAGE_KEY = 'nd_effect_requests';

/** 서로 다른 요청 종류의 상한. 넘으면 **가장 적게 요청된 것부터** 버린다. */
export const EFFECT_REQUEST_CAP = 200;
/** 한 종류당 남기는 실례(實例) 수. 많이 쌓아도 판단이 좋아지지 않고 저장만 커진다. */
export const EFFECT_REQUEST_SAMPLES = 3;

function store() {
  if (!state.effectRequests || typeof state.effectRequests !== 'object') state.effectRequests = {};
  return state.effectRequests;
}

/** 표시·집계용 키. 이름만 다른 같은 요청이 갈라지지 않게 접는다. */
export function normalizeRequestKey(key) {
  return String(key || '').trim().replace(/\s+/g, '').toLowerCase().slice(0, 60);
}

/**
 * 🗒️ 못 쓰는 효과 요청을 한 건 적는다.
 *
 * @param key     LLM이 쓴 필드명 또는 제안한 효과 이름
 * @param opts.value    그 필드에 담겨 있던 값 (숫자·문자열이면 그대로, 객체면 축약)
 * @param opts.note     LLM이 붙인 설명 (제안 경로에서 온다)
 * @param opts.cardName 어느 카드를 만들다 나왔나
 * @param opts.source   'unknownField' | 'proposed'
 */
export async function recordEffectRequest(key, { value = null, note = '', cardName = '', source = 'unknownField', persist = true } = {}) {
  const k = normalizeRequestKey(key);
  if (!k) return null;

  const db = store();
  const now = new Date().toISOString();
  const entry = db[k] || { key: k, label: String(key).trim(), count: 0, firstSeen: now, samples: [], sources: [] };

  entry.count += 1;
  entry.lastSeen = now;
  if (!entry.sources.includes(source)) entry.sources.push(source);

  // 실례는 **앞쪽 것을 남긴다** — 처음 몇 건이 그 요청이 무엇인지 가장 잘 말한다
  if (entry.samples.length < EFFECT_REQUEST_SAMPLES) {
    entry.samples.push({ card: String(cardName || '').slice(0, 40), value: summarizeValue(value), note: String(note || '').slice(0, 160) });
  }
  db[k] = entry;

  // 상한을 넘으면 **적게 요청된 것부터** 버린다 — 자주 나온 것이 구현 후보다
  const keys = Object.keys(db);
  if (keys.length > EFFECT_REQUEST_CAP) {
    keys.sort((a, b) => db[a].count - db[b].count);
    for (const dead of keys.slice(0, keys.length - EFFECT_REQUEST_CAP)) delete db[dead];
  }

  if (persist) await saveEffectRequests();
  return entry;
}

function summarizeValue(v) {
  if (v == null) return '';
  if (typeof v === 'object') {
    try { return JSON.stringify(v).slice(0, 120); } catch (e) { return '[object]'; }
  }
  return String(v).slice(0, 120);
}

/** 요청이 많은 순으로 (구현 후보 순서다) */
export function readEffectRequests() {
  return Object.values(store()).sort((a, b) => b.count - a.count);
}

export async function saveEffectRequests() {
  await dbSave(STORAGE_KEY, store());
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(store())); } catch (e) { /* IndexedDB로 충분 */ }
  exportEffectRequests();   // 🗒️ 저장소 파일로도 흘려보낸다 (DECISIONS #192)
}

// ── 🗒️ 저장소 파일로 내보내기 ──────────────────────────────
//
// 유저 신고: *"내가 크롬에서 카드를 만들면 너가 못 보잖아? … 브라우저 데이터로 저장되니
//   이걸 어떻게 확인할 수가 없네"*
//
// 맞는 지적이다. 장부는 IndexedDB에 쌓이므로 **그 브라우저 안에만** 있다. 함께 보려면
// 저장소 안의 파일이어야 한다 — 개발 서버에 던지면 `_verify/effect-requests.json`이 된다.
//
// ⚠️ **실패해도 조용히 넘어간다.** 개발 서버가 아닌 곳(정적 호스팅·file://)에서도 게임은
//    돌아야 한다. 내보내기는 편의지 기능이 아니다.
// ⚠️ 몰아서 보낸다 — 카드 한 장이 여러 건을 적으면 그때마다 POST가 나간다.
let _exportTimer = null;
let _lastExport = null;

export function exportEffectRequests({ now = false } = {}) {
  const send = async () => {
    _exportTimer = null;
    const body = JSON.stringify(store());
    if (body === _lastExport) return;      // 바뀐 게 없으면 건너뛴다
    if (await postSnapshot('ledger', store())) _lastExport = body;
  };
  if (now) return send();
  clearTimeout(_exportTimer);
  _exportTimer = setTimeout(send, 1500);
  return Promise.resolve();
}

/**
 * 📤 개발 서버의 **열려 있는 이름**으로 스냅샷을 보낸다 (DECISIONS #194).
 * @returns 성공 여부. 실패는 던지지 않는다 — 개발 서버가 아닌 곳에서도 게임은 돌아야 한다.
 */
export async function postSnapshot(kind, data) {
  try {
    const res = await fetch('/_verify/' + kind, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });
    return res.ok;
  } catch (e) { return false; }
}

/**
 * 📤 **지금 브라우저의 상태를 저장소 파일로** 보낸다 (DECISIONS #194).
 *
 * 🐛 장부(#192)만 열었더니 한 층 위에서 같은 문제가 반복됐다 — 유저가 크롬에서 만든
 *    카드군을 함께 볼 수가 없었다. 브라우저마다 IndexedDB가 따로이기 때문이다.
 *
 * ⚠️ 카드는 **그림을 뺀 요약**만 보낸다. base64 일러스트는 한 장에 수백 KB라 상한(1MB)을
 *    바로 넘고, 무엇보다 여기서 보려는 것은 그림이 아니라 **설계**다.
 * ⚠️ 이건 개발 편의지 백업이 아니다 — 게임의 저장은 IndexedDB 그대로다.
 */
export async function exportDevSnapshot() {
  const arcs = (state.archetypesList || []);
  const cards = (state.cardsCollection || []).map(c => ({
    name: c.name, cardType: c.cardType, rarity: c.rarity, cost: c.cost,
    element: c.element, themeName: c.themeName, races: c.races,
    attack: c.attack, defense: c.defense, hp: c.hp,
    skill: c.skill ? { description: c.skill.description, ...c.skill, passiveEffect: undefined } : null,
    evolvesTo: c.evolvesTo, evolveCondition: c.evolveCondition, fusionMaterials: c.fusionMaterials,
    flavorText: c.flavorText
  }));
  const ok = {
    ledger: await postSnapshot('ledger', store()),
    archetypes: await postSnapshot('archetypes', arcs),
    cards: await postSnapshot('cards', cards)
  };
  const 실패 = Object.entries(ok).filter(([, v]) => !v).map(([k]) => k);
  if (실패.length) console.warn(`[스냅샷] ⚠️ 보내지 못한 것: ${실패.join(', ')} — 개발 서버가 떠 있나요?`);
  else console.info(`[스냅샷] 📤 카드군 ${arcs.length}개 · 카드 ${cards.length}장 · 장부 ${readEffectRequests().length}종을 _verify/ 로 보냈습니다.`);
  return ok;
}

export async function loadEffectRequests() {
  let stored = await dbLoad(STORAGE_KEY);
  if (!stored) {
    try { stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'); } catch (e) { stored = null; }
  }
  if (!stored || typeof stored !== 'object') return 0;
  state.effectRequests = stored;
  return Object.keys(stored).length;
}

/** 콘솔용 — 무엇을 만들고 싶어 했는지 많이 나온 순으로 본다 */
export function showEffectRequests(limit = 30) {
  const rows = readEffectRequests().slice(0, limit).map(e => ({
    요청: e.label,
    횟수: e.count,
    출처: e.sources.join(','),
    예시: (e.samples[0] && (e.samples[0].note || e.samples[0].value)) || '',
    카드: (e.samples[0] && e.samples[0].card) || ''
  }));
  if (rows.length === 0) { console.info('[효과 요청] 🗒️ 아직 쌓인 요청이 없습니다.'); return []; }
  console.table(rows);
  console.info(`[효과 요청] 🗒️ 총 ${readEffectRequests().length}종 — 구현하면 EFFECT_COSTS에 등록하세요 (금지사항 8).`);
  return rows;
}

/** 콘솔용 — 구현했거나 쓸모없는 요청을 지운다 (인자 없으면 전부) */
export async function clearEffectRequests(key = null) {
  if (key) delete store()[normalizeRequestKey(key)];
  else state.effectRequests = {};
  await saveEffectRequests();
  console.info(`[효과 요청] 🧹 ${key ? `"${key}"를` : '전부'} 지웠습니다.`);
}
