// custom-overrides.js - 카드 연성소 세부 커스터마이즈
//
// 사용자가 카드군·키워드·등급·마나·스탯·연계·함정조건을 직접 지정할 수 있다.
// 비워둔 항목만 LLM이 정한다. 지정한 값도 파워 예산 검증은 그대로 거친다.

import { ARCHETYPE_COMBO_ACTIONS } from './archetype-combos.js';
import { comboStatusList, describeStatusAxis, readThemeKeywords,
         ARCHETYPE_PLAYSTYLES, COMBO_TRIGGERS } from './archetype-identity.js';
import { STATUS_EFFECTS } from './status-effects.js';
import { escapeHtml } from './dom-utils.js';
import { CARD_SEXES, describeSexForGate } from './card-sex.js';   // ⚥ 성별 표 (DECISIONS #140)
import { gateFor } from './cycle-roles.js';   // 🔄 설명은 **활성 래퍼**를 따른다 (규칙 142 · DECISIONS #230)
import { state } from './storage.js';         // 🧬 진화형·합체 재료 후보 = 보유 카드
import { RARITY_STYLE } from './config.js';   // ⭐ 등급 목록은 표에서 (DECISIONS #244)

/**
 * 🎛️ 연성소 세부 커스터마이즈 값 수집.
 * 비어 있는 항목은 null — LLM이 알아서 정한다.
 */
export function readCustomOverrides() {
  const v = (id) => {
    const el = document.getElementById(id);
    const s = el ? String(el.value || '').trim() : '';
    return s.length > 0 ? s : null;
  };
  const n = (id) => {
    const s = v(id);
    if (s === null) return null;
    const num = parseInt(s, 10);
    return Number.isFinite(num) ? num : null;
  };
  // 🔤 쉼표로 나눈 목록 칸. 빈 칸은 null(= AI가 정한다)이고 빈 배열이 아니다 —
  //    빈 배열은 "아무것도 없음을 지정했다"로 읽혀 강제 단계에서 값을 지운다.
  const list = (id, cap = 3) => {
    const s = v(id);
    if (s === null) return null;
    const arr = s.split(',').map(x => x.trim()).filter(Boolean).slice(0, cap);
    return arr.length ? arr : null;
  };

  return {
    // 🎛️ 원칙: **유저가 고른 것은 그대로, 비운 것은 LLM이 정한다** (DECISIONS #98).
    //    카드 타입은 항상 고른다(라디오). 속성은 "AI 결정"(빈 값)일 수 있다.
    //    🐛 예전엔 둘을 프롬프트로만 말하고 코드로 강제하지 않아, LLM이 다른 타입·속성을 답하면
    //       화면 선택이 LLM 값으로 덮어써졌다.
    cardType: (document.querySelector('input[name="forge-card-type-radio"]:checked') || {}).value || v('forge-card-type'),
    element: v('forge-element'),
    // 🧬 종족·사이클 역할 — 비우면 LLM/종족 기본값 (DECISIONS #106·#107). 규칙 105: 읽기·지시·강제 세 곳이 한 쌍이다.
    race: v('forge-race'),
    cycleRole: v('forge-cycle-role'),
    // 🔒 카드 이름 — #forge-name은 입력이면서 AI 결과가 쓰이는 칸이라, **유저가 직접 친 경우**(data-by-user)만 강제한다.
    //    🐛 예전엔 유저가 이름을 써 두고 기획을 눌러도 LLM 이름이 덮어썼고, 저장 때 작명 규칙이 또 고쳤다 (DECISIONS #100).
    name: (() => { const el = document.getElementById('forge-name'); return (el && el.dataset.byUser === '1' && el.value.trim()) ? el.value.trim() : null; })(),
    themeId: selectedThemeId(),
    themeName: v('custom-theme-name'),
    themeKeyword: v('custom-theme-keyword'),
    // ⭐ 등급은 본 폼의 #forge-rarity **한 곳**에서만 읽는다.
    //    예전에는 여기 #custom-rarity가 따로 있어서 값이 두 곳에서 들어왔고,
    //    저장은 #forge-rarity를 읽어 어느 쪽이 이기는지 알 수 없었다 → DECISIONS #92
    //    빈 값('')은 "AI 결정 / 가챠" — null로 넘겨야 LLM이 정한다.
    rarity: v('forge-rarity'),
    cost: n('custom-cost'),
    attack: n('custom-attack'),
    hp: n('custom-hp'),
    defense: n('custom-defense'),
    comboAction: v('custom-combo-action'),
    comboTrigger: v('custom-combo-trigger'),
    comboScaling: v('custom-combo-scaling'),
    comboStatus: v('custom-combo-status'),      // 💫 상태이상 축 (DECISIONS #136)
    trapTrigger: v('custom-trap-trigger'),
    trapCondition: v('custom-trap-condition'),
    effectDesc: v('custom-effect-desc'),
    // ── 🆕 연성소 확장 (DECISIONS #193) — 팩이 굴리는 축을 유저도 지정할 수 있게 열었다.
    //    규칙 105: 읽기(여기) · 지시(customOverridesToPrompt) · 강제(applyCustomOverrides) 셋이 한 쌍이다.
    //    비운 칸은 전부 null → "AI/추첨이 정한다"는 뜻이다 (DECISIONS #98).
    themeKeywords: list('custom-theme-keywords'),      // 🏷️ 이름 키워드 여러 개 (#152·#181)
    themeConcept: v('custom-theme-concept'),           // 📝 카드군 자연어 컨셉 (#183)
    elementPolicy: v('custom-element-policy'),         // 🎨 속성 정책 (#190)
    playstyle: v('custom-playstyle'),                  // 🎭 덱 성격 (기계용 요약)
    effectRole: v('custom-effect-role'),               // ⚔️ 효과 성향 (#102)
    subjectCount: n('custom-subject-count'),           // 👥 그림의 인원 수 (#113)
    sex: v('custom-sex'),                              // ⚥ 성별 = 숙주 가능 여부 (#140)
    newRace: v('custom-new-race'),                     // 🧬 새 종족 창설 (#108)
    evolvesTo: v('custom-evolves-to'),                 // 🧬 진화형 (#176)
    evolveCondition: v('custom-evolve-condition'),     // ⏳ 진화 조건 (#179)
    fusionMaterials: list('custom-fusion-materials')   // 🔩 합체 재료 (#180)
    ,
    // ⚖️ 예산 초과 허용 — 요구한 효과를 깎지 않고, 마나 상한을 넘는 초과분은 가루로 결제 (DECISIONS #100)
    allowOverBudget: !!(document.getElementById('custom-allow-over') && document.getElementById('custom-allow-over').checked)
  };
}

/** 커스텀 값을 LLM 프롬프트 지시문으로 변환 */
export function customOverridesToPrompt(o) {
  const lines = [];
  if (o.name) lines.push(`- 카드 이름("name")은 반드시 "${o.name}" 그대로 쓸 것 — 한 글자도 바꾸지 말 것. 서사·스킬은 이 이름에 맞춰 짓는다.`);
  if (o.element) lines.push(`- 속성(element)은 반드시 "${o.element}"로 할 것`);
  if (o.race) lines.push(`- 종족(races)은 반드시 ["${o.race}"]로 할 것. 그림 묘사(visualSeeds)도 이 종족에 맞출 것`);
  if (o.cycleRole) lines.push(`- 사이클 역할(cycleRole)은 반드시 "${o.cycleRole}"로 할 것`);
  if (o.themeId) {
    // 기존 카드군을 골랐다 — id를 그대로 쓰게 해야 새 카드군이 생기지 않는다
    lines.push(`- 카드군은 기존 카드군 "${o.themeName}"에 편입시킬 것. "themeId"에 "${o.themeId}"를 그대로 복사하고 "themeName"도 한 글자도 바꾸지 말 것.`);
  } else if (o.themeName) {
    lines.push(`- 카드군은 반드시 "${o.themeName}"으로 할 것 (기존에 있으면 그 id 재사용)`);
  }
  if (o.themeKeyword) {
    // 🔑 키워드는 카드군에 종속되지 않는다. 기존 카드군을 고른 채로 다른 키워드를
    //    넣으면 그건 **이 카드의** 키워드다 — 카드군을 갈아타라는 뜻이 아니다.
    //    (소속 판정의 권위는 themeId — DECISIONS #17)
    // ⚠️ 조사가 받침에 따라 갈리는 문장은 피한다 ("역린"다 / "홍련"이다) — korean-grammar.js가
    //    닿지 않는 프롬프트 문자열이므로 애초에 조사가 붙지 않게 쓴다.
    lines.push(o.themeId
      ? `- 이 카드의 핵심 키워드: "${o.themeKeyword}" — 이름과 컨셉에 자연스럽게 녹일 것. 단 소속 카드군은 위에 지정한 대로이며 "themeId"를 바꾸지 말 것.`
      : `- 카드군 키워드는 "${o.themeKeyword}"로 할 것`);
  }
  if (o.rarity) lines.push(`- 등급(rarity)은 반드시 "${o.rarity}"로 할 것`);
  if (o.cost !== null) lines.push(`- 마나 코스트는 ${o.cost}로 할 것`);
  if (o.attack !== null) lines.push(`- 공격력은 ${o.attack}로 할 것`);
  if (o.hp !== null) lines.push(`- 체력은 ${o.hp}로 할 것`);
  if (o.defense !== null) lines.push(`- 방어력은 ${o.defense}로 할 것`);
  if (o.comboAction) lines.push(`- 카드군 연계 액션(themeComboAction)은 "${o.comboAction}"로 할 것`);
  if (o.comboTrigger) lines.push(`- 연계 발동조건(comboTrigger)은 "${o.comboTrigger}"로 할 것`);
  if (o.comboScaling) lines.push(`- 연계 증가방식(comboScaling)은 "${o.comboScaling}"로 할 것`);
  if (o.comboStatus) lines.push(`- 이 카드군이 다루는 상태이상(comboStatus)은 "${o.comboStatus}"로 할 것`);
  if (o.trapTrigger) lines.push(`- 함정 발동조건(trapTrigger)은 "${o.trapTrigger}"로 할 것`);
  if (o.trapCondition) lines.push(`- 함정 조건값(condition)은 "${o.trapCondition}"으로 할 것`);
  if (o.effectDesc) lines.push(`- 카드 효과는 이 요구를 **반드시 구현**할 것 (설명문이 아니라 skill의 효과 필드에 수치로): "${o.effectDesc}". 여러 효과를 적었으면 전부 넣는다 — 예산은 시스템이 마나로 정산한다.`);
  if (o.allowOverBudget) lines.push(`- 예산 초과가 허용된 카드다: 효과 개수·크기를 "1~2개로 절제"하지 말고 요구를 그대로 담을 것. 마나·가루 정산은 시스템이 한다.`);

  // ── 🆕 연성소 확장 (DECISIONS #193). 지시는 여기, 강제는 `applyCustomOverrides`다.
  if (o.themeKeywords) {
    lines.push(`- 이 카드군의 이름 키워드는 **${o.themeKeywords.join(' · ')}** 다 — "themeKeywords"에 그대로 넣고 "themeKeyword"에는 첫째를 쓸 것.`);
  }
  if (o.themeConcept) lines.push(`- 카드군 컨셉("themeConcept")은 이것이다: "${o.themeConcept}" — 카드를 이 컨셉 안의 한 장으로 설계할 것.`);
  if (o.elementPolicy) lines.push(`- 카드군 속성 정책("elementPolicy")은 "${o.elementPolicy}"로 할 것.`);
  if (o.playstyle) lines.push(`- 카드군 덱 성격("themePlaystyle")은 "${o.playstyle}"로 할 것.`);
  if (o.subjectCount != null) lines.push(`- 그림에 등장하는 인원은 **${o.subjectCount}명**이다 — "visualSeeds"를 그 인원에 맞춰 쓸 것.`);
  if (o.sex) lines.push(`- 이 카드의 성별("sex")은 "${o.sex}"다.`);
  if (o.newRace) lines.push(`- 이 카드는 **새 종족 "${o.newRace}"**를 창설한다. "newRace"에 이름·특징을 적고 "races"에도 넣을 것.`);
  // 🧬 진화·합체는 **이름으로 가리키는 링크**다 (규칙 251·#180). 이름을 지어내지 말라고 못 박는다.
  if (o.evolvesTo) {
    lines.push(`- 이 카드는 **[${o.evolvesTo}]로 진화**한다. "evolvesTo": "${o.evolvesTo}" 를 그대로 쓰고, 이름을 바꾸거나 새로 짓지 말 것.`);
  }
  if (o.evolveCondition) lines.push(`- 진화 조건("evolveCondition")은 "${o.evolveCondition}"이다.`);
  if (o.fusionMaterials) {
    lines.push(`- 이 카드는 **합체체**다. 전장에 [${o.fusionMaterials.join('], [')}]가 있어야 낼 수 있다 — "fusionMaterials"에 그 이름들을 그대로 쓸 것 (새 이름을 짓지 말 것).`);
  }
  if (o.effectRole) {
    // ⚠️ 성향 문구는 `card-design-roll`이 소유한다 — 여기서 다시 쓰면 갈라진다(규칙 26).
    //    여기서는 "유저가 정했다"는 사실만 알리고, 실제 지시문은 호출부가 붙인다.
    lines.push(`- 효과 성향은 **${o.effectRole}**로 유저가 지정했다 (아래 성향 지시문을 따를 것).`);
  }

  if (lines.length === 0) return '';
  return `\n🎛️ 사용자 지정 (반드시 지킬 것):\n${lines.join('\n')}\n`;
}

/**
 * LLM 응답에 커스텀 값을 덮어쓴다.
 * 프롬프트 지시를 무시하는 경우가 있으므로 코드에서 한 번 더 강제한다.
 * (수치는 이후 파워 예산 검증을 거치므로 여기서 확정되지 않는다)
 */
export function applyCustomOverrides(data, o) {
  if (!o) return data;
  const out = { ...data };
  // 🎛️ 유저가 고른 타입·속성은 LLM 답과 무관하게 그대로다. 속성은 뒤에서 카드군 속성 정책(coerceCardElement, 규칙 7)이
  //    한 번 더 볼 수 있다 — 그건 카드군의 규칙이지 LLM의 취향이 아니다.
  if (o.cardType) out.cardType = o.cardType;
  if (o.element) out.element = o.element;
  // 🧬 고른 종족은 그대로 남는다. coerceCardRaces는 **비었을 때만** 채우므로 여기서 넣으면 끝까지 간다.
  if (o.race) out.races = [o.race];
  if (o.cycleRole) out.cycleRole = o.cycleRole;
  if (o.name) { out.name = o.name; out.nameLocked = true; }   // 저장 경로의 작명 교정·키워드 삽입도 건너뛴다
  if (o.allowOverBudget) out.allowOverBudget = true;          // enforcePowerBudget이 깎지 않고 powerDebt로 돌려준다
  // ⚜️ 소속의 권위는 themeId다 (DECISIONS #17). 프롬프트의 "id를 그대로 복사"
  //    지시에만 기대면 4B 모델이 흘려서 소속이 조용히 새 카드군으로 샌다.
  //    코드에서 못을 박아야 키워드를 바꿔도 소속이 안 바뀐다.
  if (o.themeId) {
    out.themeId = o.themeId;
  } else if (o.themeName) {
    // ✏️ 새 카드군 창작 — 유저가 이름만 줬다. 그런데 4B 모델은 "겹치면 기존 id를 복사하라"는 재사용 규칙을
    //    따라 기존 themeId를 같이 뱉는다. 그걸 남겨두면 applyGeneratedCardData가 그 기존 카드군에 **고정**해
    //    유저의 새 카드군은 영영 생기지 않았다 (DECISIONS #96). 소속 판정은 proposeArchetype(게이트·LLM 판정)에 맡긴다.
    out.themeId = null;
  }
  if (o.themeName) out.themeName = o.themeName;
  if (o.themeKeyword) out.themeKeyword = o.themeKeyword;
  // ── 🆕 연성소 확장 강제 (DECISIONS #193). 프롬프트로만 말하면 모델이 흘린다(규칙 105).
  if (o.themeKeywords) {
    // 🏷️ 대표는 목록의 **첫째**다 — `sanitizeThemeKeywords`와 같은 약속이어야 화면과 규칙이 안 갈린다(규칙 206).
    out.themeKeywords = o.themeKeywords;
    if (!o.themeKeyword) out.themeKeyword = o.themeKeywords[0];
  }
  if (o.themeConcept) out.themeConcept = o.themeConcept;
  if (o.elementPolicy) out.elementPolicy = o.elementPolicy;
  if (o.playstyle) out.themePlaystyle = o.playstyle;
  if (o.subjectCount !== null) out.subjectCount = o.subjectCount;
  if (o.sex) out.sex = o.sex;
  // 🧬 새 종족은 **객체**로 넣는다 (DECISIONS #211).
  //    🐛 예전엔 `out.newRace = o.newRace`로 문자열을 그대로 덮었다. 소비부
  //       (`card-forge.js`의 `plannedCard.newRace.name`)는 객체를 요구하므로
  //       `'수정족'.name === undefined`라 분기가 **절대 안 탔다** — 칸에 이름을 쓰면
  //       새 종족이 오히려 **덜** 생겼다. 이름만 덮고 LLM이 쓴 특징은 남긴다.
  if (o.newRace) {
    const llm = (out.newRace && typeof out.newRace === 'object') ? out.newRace : {};
    out.newRace = { ...llm, name: o.newRace };
  }
  // 🧬 진화·합체 링크는 **코드가 박는다** (규칙 251) — 이름 교정 세 곳을 지나도 살아남아야 한다.
  //    ⚠️ `evolveCondition`은 `evolvesTo`와 **한 쌍**이다 (규칙 255) — 짝 없이 넣으면 sanitize가 지운다.
  if (o.evolvesTo) {
    out.evolvesTo = o.evolvesTo;
    if (o.evolveCondition) out.evolveCondition = o.evolveCondition;
  }
  if (o.fusionMaterials) out.fusionMaterials = o.fusionMaterials;
  if (o.rarity) out.rarity = o.rarity;
  if (o.cost !== null) out.cost = o.cost;
  if (o.attack !== null) out.attack = o.attack;
  if (o.hp !== null) out.hp = o.hp;
  if (o.defense !== null) out.defense = o.defense;
  if (o.comboAction) out.themeComboAction = o.comboAction;
  if (o.comboTrigger) out.comboTrigger = o.comboTrigger;
  if (o.comboScaling) out.comboScaling = o.comboScaling;
  if (o.comboStatus) out.comboStatus = o.comboStatus;
  if (o.trapTrigger) {
    out.trapTrigger = o.trapTrigger;
    out.cardType = 'trap';
  }
  if (o.trapCondition) {
    // 조건값 하나를 받아 trapTrigger가 요구하는 칸에 넣는다
    const t = out.trapTrigger || '';
    const key = t === 'foePlaysElement' ? 'element'
      : t === 'foePlaysArchetype' ? 'archetype'
      : t === 'foePlaysKeyword' ? 'keyword' : null;
    if (key) out.condition = { [key]: o.trapCondition };
  }
  return out;
}

// ============================================================
// ⚜️ 기존 카드군 선택
// ------------------------------------------------------------
// 예전에는 자유 입력만 가능해서, 기존 카드군에 카드를 보태려면
// 이름을 **정확히 똑같이** 타이핑해야 했다. 한 글자만 달라도 새 카드군이
// 생겨 카드군이 난립했다 (DECISIONS #1의 근본 원인과 같다).
//
// 이제 목록에서 고르면 이름·키워드·id가 한 번에 채워진다.
// '직접 입력'을 고르면 예전처럼 자유 창작도 된다 — 둘 다 필요하다.
// ⚠️ 잠그는 것은 **이름뿐**이다. 키워드는 기본값만 채우고 열어둔다 (DECISIONS #92).
// ============================================================

/** 카드군 선택기를 현재 DB로 채운다. 연성소 탭을 열 때마다 호출한다. */
/**
 * ⚡ 연계 액션 셀렉트를 **표에서** 채운다.
 *
 * 🐛 예전엔 index.html이 14개 option을 손으로 들고 있었다. 액션을 추가해도 연성소에서는
 *    고를 수 없었고(프롬프트 목록과 조용히 갈라진다 — 규칙 26·92), 등급 표기도 따로였다.
 */
export function refreshComboActionOptions() {
  const sel = document.getElementById('custom-combo-action');
  if (!sel) return;
  const keep = sel.value;
  const byTier = { 1: [], 2: [], 3: [], 4: [] };
  for (const [key, spec] of Object.entries(ARCHETYPE_COMBO_ACTIONS)) {
    byTier[spec.tier || 1].push(
      `<option value="${key}">${escapeHtml(spec.label)} (${spec.tier || 1})</option>`);
  }
  sel.innerHTML = `<option value="">액션: AI 결정</option>` +
    [1, 2, 3, 4].map(t => byTier[t].join('')).join('');
  if (keep && [...sel.options].some(o => o.value === keep)) sel.value = keep;

  // 💫 상태이상 축도 같은 시점에. 목록은 STATUS_EFFECTS에서 유도하므로 팩이 넣은 것도 뜬다.
  const stSel = document.getElementById('custom-combo-status');
  if (!stSel) return;
  const keepSt = stSel.value;
  stSel.innerHTML = `<option value="">상태이상: AI 결정</option>` +
    comboStatusList().map(t => {
      const s = STATUS_EFFECTS[t];
      return `<option value="${t}">${s.icon} ${escapeHtml(s.name)} — ${escapeHtml(describeStatusAxis(t))}</option>`;
    }).join('');
  if (keepSt && [...stSel.options].some(o => o.value === keepSt)) stSel.value = keepSt;

  refreshExtendedForgeOptions();
}

/**
 * 🎛️ 확장 칸들도 **표에서** 채운다 (DECISIONS #193).
 *
 * ⚠️ option을 index.html에 손으로 적지 마세요 — 표에 항목을 더해도 연성소에서는 못 고르는
 *    죽은 UI가 됩니다 (규칙 92·168·199, 연계 액션에서 이미 한 번 겪었습니다).
 */
export function refreshExtendedForgeOptions() {
  const fill = (id, entries, blank) => {
    const sel = document.getElementById(id);
    if (!sel) return;
    const keep = sel.value;
    sel.innerHTML = `<option value="">${blank}</option>`
      + entries.map(([v, l]) => `<option value="${escapeHtml(v)}">${escapeHtml(l)}</option>`).join('');
    if (keep && [...sel.options].some(o => o.value === keep)) sel.value = keep;
  };

  // ⭐ 등급 — 🐛 예전엔 `index.html`에 option 네 줄이 **손으로** 박혀 있었다 (DECISIONS #244).
  //    등급을 하나 더해도 연성소에서는 못 고르는 죽은 UI가 된다 (규칙 92·168·285).
  //    빈 값은 "AI 결정 / 가챠"다 — 연성소 선택칸의 규약(규칙 105)과 같다.
  fill('forge-rarity',
    Object.entries(RARITY_STYLE).map(([k, s]) => [k, s.name]),
    '🎲 AI 결정 / 가챠');

  fill('custom-playstyle',
    Object.entries(ARCHETYPE_PLAYSTYLES).map(([k, p]) => [k, `${p.label} — ${p.short}`]),
    '덱 성격: AI 결정');
  // ⚥ 화면에는 4분류를 그대로 보인다 — 연성소는 유저가 정확히 지정하는 곳이다 (#140).
  // 🔄 설명은 **지금 쓰는 래퍼**에서 유도한다 (DECISIONS #230). 기본 게임은 감염(infection)이라
  //    "숙주 가능/불가"가 나오고, 팩이 번식으로 갈아 끼우면 "임신 가능/불가"가 저절로 나온다.
  //    🐛 예전엔 표의 desc를 그대로 써서 **기본 모드에도 "임신"이 보였다** (유저 신고).
  const sexGate = gateFor('parasite');
  fill('custom-sex',
    Object.entries(CARD_SEXES).map(([k]) => [k, `${CARD_SEXES[k].icon} ${CARD_SEXES[k].name} — ${describeSexForGate(k, sexGate)}`]),
    '성별: AI 결정');
  // ⏳ 진화 조건은 연계 발동조건 표를 재사용한다. `boardEmpty`만 못 쓴다 (규칙 254).
  fill('custom-evolve-condition',
    Object.entries(COMBO_TRIGGERS).filter(([k]) => k !== 'boardEmpty').map(([k, t]) => [k, t.label || k]),
    '진화 조건: 없음');

  // 🧬🔩 진화형·합체 재료는 **보유 카드 이름**이어야 링크가 산다 (#180: id는 팩마다 새로 생긴다)
  const dl = document.getElementById('owned-card-names');
  if (dl) {
    dl.innerHTML = (state.cardsCollection || [])
      .filter(c => (c.cardType || 'unit') === 'unit')
      .map(c => `<option value="${escapeHtml(c.name)}">`).join('');
  }
}

export function refreshCustomThemeOptions(archetypes = []) {
  // 액션 목록도 같은 시점에 맞춘다 — 연성소를 열 때마다 표와 동기된다
  refreshComboActionOptions();

  const sel = document.getElementById('custom-theme-select');
  if (!sel) return;

  const keep = sel.value;
  sel.innerHTML =
    `<option value="">— AI가 결정 (기본) —</option>` +
    `<option value="__new__">✏️ 직접 입력 / 새 카드군 창작</option>` +
    archetypes
      .filter(a => a && a.id && a.name)
      .sort((a, b) => String(a.name).localeCompare(String(b.name), 'ko'))
      .map(a => {
        // 🏷️ 카드군은 이름 키워드를 여러 개 가질 수 있다 — 목록을 다 보인다 (규칙 71).
        //    안 보이면 "서리+뇌정 카드군"인 줄 모르고 한쪽만 모은다.
        const kws = readThemeKeywords(a);
        const kw = kws.length ? ` (${kws.join('·')})` : '';
        const els = (a.elements || [a.element]).filter(Boolean).join('/');
        return `<option value="${a.id}">${a.name}${kw}${els ? ' · ' + els : ''}</option>`;
      }).join('');

  // 선택이 남아 있으면 유지 (렌더 때마다 초기화되면 성가시다)
  if (keep && [...sel.options].some(o => o.value === keep)) sel.value = keep;
}

/**
 * 선택 변경 처리.
 * 기존 카드군을 고르면 이름은 채우고 잠근다 (오타로 새 카드군이 생기는 걸 막는다).
 *
 * 🔑 키워드는 잠그지 않는다.
 *    예전에는 이름과 함께 readOnly로 묶어서 "카드군을 고르면 키워드도 그 카드군 것"이
 *    강제됐다. 그런데 키워드는 꼭 카드군에 종속적인 게 아니다 — 같은 카드군 안에서도
 *    카드마다 다른 낱말을 축으로 삼고 싶을 수 있다.
 *    소속 판정의 권위는 어차피 `themeId`이므로(DECISIONS #17), 키워드를 바꿔도
 *    소속은 흔들리지 않는다. 그래서 **기본값만 채워주고 편집은 열어둔다.**
 */
export function onCustomThemePick(archetypes = []) {
  const sel = document.getElementById('custom-theme-select');
  const nameEl = document.getElementById('custom-theme-name');
  const kwEl = document.getElementById('custom-theme-keyword');
  if (!sel || !nameEl || !kwEl) return;

  // 키워드 칸은 어떤 선택에서도 항상 편집 가능하다
  kwEl.readOnly = false;
  kwEl.classList.remove('opacity-60');

  const val = sel.value;

  if (val === '' ) {                    // AI 결정 — 비운다
    nameEl.value = ''; kwEl.value = '';
    nameEl.readOnly = false;
    nameEl.classList.remove('opacity-60');
    return;
  }
  if (val === '__new__') {              // 자유 창작 — 직접 쓰게 둔다
    // 🐛 수정: 직전에 고른 카드군의 이름·키워드가 채워진 채 "새 카드군 창작"으로 넘어왔다.
    //    그대로 생성하면 새 카드군이 아니라 그 카드군에 흡수된다. **자동으로 채운 값만**
    //    비운다 — 유저가 직접 쓴 글은 남긴다.
    if (archetypes.some(a => a && a.name === nameEl.value)) nameEl.value = '';
    if (archetypes.some(a => a && a.keyword && a.keyword === kwEl.value)) kwEl.value = '';
    nameEl.readOnly = false;
    nameEl.classList.remove('opacity-60');
    nameEl.focus();
    return;
  }

  const t = archetypes.find(a => a && a.id === val);
  if (!t) return;
  nameEl.value = t.name || '';
  // 카드군 키워드는 **기본값**이다. 유저가 덮어쓰면 그 값이 그대로 쓰인다.
  // (onchange는 선택이 실제로 바뀔 때만 오므로 같은 카드군을 다시 골라 덮어쓸 일은 없다)
  kwEl.value = t.keyword || '';
  // 고른 카드군의 **이름**만 수정 불가 — 이름을 손대면 새 카드군이 만들어진다
  nameEl.readOnly = true;
  nameEl.classList.add('opacity-60');
}

/** 지금 선택된 기존 카드군의 id (자유 입력이면 null) */
export function selectedThemeId() {
  const sel = document.getElementById('custom-theme-select');
  if (!sel) return null;
  const v = sel.value;
  return (v && v !== '__new__') ? v : null;
}

// ============================================================
// 🎛️ "고른 것은 그대로, 비운 것은 AI" — 해석기 (규칙 105 · DECISIONS #211)
// ------------------------------------------------------------
// 🐛 연성소가 `custom.effectRole`·`custom.subjectCount`를 **읽고 프롬프트에도 실으면서**
//    굴린 값으로 덮어썼다. 그래서 프롬프트가 한 문단 안에서
//      "효과 성향은 **defensive**로 유저가 지정했다"
//      "성향은 **offensive**이다 — 반드시 따를 것"
//    을 동시에 말했고, `enforceEffectRole`이 유저가 요청한 필드를 **떼어 갔다**.
//    규칙 105는 읽기·지시·**강제** 셋이 한 쌍이어야 한다는 것인데 강제 슬롯이 비어 있었다.
//
// ⚠️ 굴림 자체를 없애지는 않는다 — 비우면 4B 모델이 늘 같은 값을 고른다 (규칙 108·271).
//    `roll`을 인자로 받는 이유는 하네스가 네트워크·무작위 없이 우선순위만 재기 위해서다(규칙 153).
// ============================================================

/** 효과 성향: 유저 지정 > 굴림. `custom.effectDesc`(효과를 직접 적었다)가 있으면 굴리지 않는다. */
export function resolveEffectRole(custom = {}, targetType = 'unit', roll = () => null) {
  if (custom.effectRole) return custom.effectRole;
  if (custom.effectDesc) return null;   // 유저가 적은 효과 자체가 성향이다
  return roll(targetType);
}

/** 그림의 인원 수: 유저 지정 > 굴림. 0명(순수 현상)도 지정이므로 `!= null`로 본다. */
export function resolveSubjectCount(custom = {}, targetType = 'unit', roll = () => 1) {
  if (custom.subjectCount != null) return custom.subjectCount;
  return roll(targetType);
}
