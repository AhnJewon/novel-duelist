// keyword-service.js - TCG 전투 키워드 & 카드군 테마 상세 정보 팝업 모달

import { state } from './storage.js';
import { DEFAULT_THEME_ARCHETYPES } from './data.js';
import { getAllowedElements, ELEMENT_POLICIES, describeCombo, readThemeCombos, comboStatusesOf } from './archetype-identity.js';
import { ARCHETYPE_COMBO_ACTIONS } from './archetype-combos.js';
import { escapeHtml } from './dom-utils.js';
import { ELEMENT_CONFIG } from './config.js';

/**
 * ⚜️ 카드군의 연계를 **전부**, **실제로 하는 대로** 한 줄씩 말한다 (DECISIONS #255).
 *
 * 🐛 예전 모달 헤더는 `theme.comboAction`(대표 하나)만 읽어서, 연계가 둘인 카드군의 둘째가
 *    안 보였다 — [태양폭풍의 잔영]이 "충전 축적"만 말하고 "충전 방출"은 말하지 않았다(규칙 325).
 * 🐛 그리고 `comboStatus`를 액션과 상관없이 붙여 "[⚡ 감전] 발동"이라 적었는데, 쌓기·방출은
 *    상태이상을 **쓰지 않는** 액션이다 — 실측으로 그 카드군 연계는 감전을 0번 걸었다.
 *    상태이상은 그 액션이 `usesStatus`일 때만 말한다.
 * ⚠️ 읽기는 `readThemeCombos` 한 곳이다(규칙 321) — 연계 모양을 여기서 다시 해석하지 않는다.
 */
export function describeThemeCombos(theme) {
  return readThemeCombos(theme).map(c => {
    const spec = ARCHETYPE_COMBO_ACTIONS[c.action];
    return describeCombo({
      comboTrigger: c.trigger, comboScaling: c.scaling,
      comboStatuses: comboStatusesOf(theme, c, !!(spec && spec.usesStatus))   // 💫 연계별 목록 우선 (#258)
    },(spec && spec.label) || '연계');
  });
}

export const KEYWORD_DEFINITIONS = {
  multiHit: {
    name: '연타 (Multi-Hit)',
    icon: '🗡️',
    type: '전투 메카닉',
    subtitle: '연속 타격 피해',
    desc: '단일 턴에 공격 또는 스킬을 지정된 횟수만큼 연속으로 가격합니다. 각 타격마다 개별 방어 계산이 적용되어 누적 데미지를 폭발적으로 입힙니다.'
  },
  lifesteal: {
    name: '흡혈 (Life Steal)',
    icon: '🩸',
    type: '회복 메카닉',
    subtitle: '피해 비례 체력 회복',
    desc: '적에게 입힌 최종 피해의 일정 비율만큼 플레이어 또는 소환수의 체력을 즉시 회복합니다. 공방 일체의 유지력을 제공합니다.'
  },
  pierceShield: {
    name: '실드 관통 (Shield Pierce)',
    icon: '🎯',
    type: '방어 무시 메카닉',
    subtitle: '방어막 100% 무시 타격',
    desc: '적의 방어막(Shield)을 완전히 무시하고 적의 체력(HP)에 직접 피해를 직격합니다. 단단한 요새나 실드 위주의 적에게 치명적인 카운터 효과입니다.'
  },
  crit: {
    name: '치명타 (Critical Strike)',
    icon: '⚡',
    type: '전투 메카닉',
    subtitle: '치명타 확률 및 피해 증폭',
    desc: '일정 확률로 치명타가 발동하여 1.5배 ~ 2.0배의 강력한 폭발 피해를 입힙니다.'
  },
  drawCards: {
    name: '카드 드로우 (Draw)',
    icon: '🃏',
    type: '자원 메카닉',
    subtitle: '덱 서치 및 손패 보충',
    desc: '출전 덱에서 카드를 손패로 추가로 드로우합니다. 손패 우위를 점하여 다양한 연계 콤보를 전개할 수 있습니다.'
  },
  manaGain: {
    name: '마나 공급 (Mana Gain)',
    icon: '💎',
    type: '자원 메카닉',
    subtitle: '마나 즉시 충전',
    desc: '현재 마나를 즉시 충전합니다. 고코스트 강력한 카드나 추가 카드를 연속으로 시전할 수 있게 돕습니다.'
  },
  doubleCast: {
    name: '더블캐스트 (Double Cast)',
    icon: '✨',
    type: '비전 마법',
    subtitle: '다음 카드 2연속 발동',
    desc: '다음에 사용하는 카드(주문, 소환수 전투의 함성)가 추가 마나 소모 없이 2연속으로 발동합니다.'
  },
  invulnerable: {
    name: '절대 무적 결계 (Invulnerable)',
    icon: '🛡️',
    type: '방어 결계',
    subtitle: '모든 피해 100% 무효화',
    desc: '지정된 턴 동안 상대와 그 소환수들의 모든 물리 타격 및 마법 주문 피해를 완전 무효화(0 피해)합니다.'
  },
  execute: {
    name: '처형 (Execute)',
    icon: '💀',
    type: '필살 메카닉',
    subtitle: '위기 적 처형 극딜',
    desc: '적의 체력이 일정 기준 이하(예: 35% 이하)로 떨어졌을 때, 피해량이 2배로 증폭됩니다.'
  },
  // 🗑️ 도발(taunt)은 제거됐다 → DECISIONS #84
  //    전장 자체가 벽이 되면서 도발이 할 일이 없어졌다.
  //    그 자리를 설명하는 항목이 아래 '전장 차단'이다.
  fieldBlock: {
    name: '전장 차단 (Field Block)',
    icon: '🏟️',
    type: '기본 규칙',
    subtitle: '전장에 소환수가 있으면 본체를 칠 수 없다',
    // 🐛 "소환수나 건축물이"라고 적혀 있었다 — #174 이후 건축물(필드)은 본체를 막지 않는다(규칙 148·243).
    desc: '상대 전장에 소환수가 하나라도 서 있으면 본체를 공격할 수 없습니다. 먼저 전장을 비워야 합니다. 소환수 하나하나가 곧 방벽이므로 따로 도발 같은 키워드가 필요하지 않습니다. 건축물(필드)은 본체를 막지 않고, 공격으로 부술 수도 없습니다 — 카드 효과로만 처리합니다. 전장 안에서는 누구를 먼저 칠지 공격하는 쪽이 자유롭게 고릅니다. 이 규칙의 유일한 예외는 직접 공격입니다.'
  },
  directAttack: {
    name: '직접 공격 (Direct Attack)',
    icon: '⚔️',
    type: '전장 무시',
    subtitle: '상대 전장을 건너뛰고 본체를 친다',
    desc: '보통은 상대 전장에 소환수가 하나라도 있으면 본체를 칠 수 없습니다. 직접 공격은 그 규칙의 유일한 예외로, 상대의 소환수를 모두 건너뛰고 본체를 직격합니다. 그만큼 값이 비싸 레어 이상에만 붙습니다.'
  },
  // 🆕 DECISIONS #85 — 예전에는 카드 설명문에만 있고 엔진에 없던 동작들이다.
  // 🧬 변태 축 (DECISIONS #176)
  evolve: {
    name: '진화 (Evolve)',
    icon: '🧬',
    type: '변태 메카닉',
    subtitle: '전장의 몸을 덱의 상위 카드로 바꾼다',
    desc: '내 소환수 하나를 덱에 있는 다른 소환수로 그 자리에서 바꿔칩니다. 밑재료는 사라지고 진화형이 그 자리에 섭니다. 카드에 진화형이 적혀 있으면 그 카드로, 없으면 같은 카드군의 더 비싼 소환수로 갑니다. 덱에 그 카드가 없으면 아무 일도 일어나지 않습니다 — 진화 덱은 그것까지 계산해서 짜야 합니다. 진화한 소환수는 새로 소환된 것으로 쳐서 그 턴에는 공격하지 못합니다.'
  },
  transform: {
    name: '변신 (Transform)',
    icon: '🐑',
    type: '변태 메카닉',
    subtitle: '위협을 약한 몸으로 바꾼다 — 치우지는 않는다',
    desc: '상대 소환수 하나를 작고 약한 몸으로 바꿉니다. 파괴와 달리 그 자리는 그대로 차지하고 있어서 전장이 열리지 않습니다 — 이 게임은 상대 전장에 소환수가 있으면 본체를 칠 수 없으므로, 큰 위협을 지우되 벽은 남기는 셈입니다. 효과와 진화형도 함께 사라지고 몸만 남습니다.'
  },
  // 🧨 필드 전용 제거 (DECISIONS #174) — 건축물은 공격으로 못 부수므로 이게 유일한 대응 수단이다
  destroyStructure: {
    name: '필드 파괴 (Raze)',
    icon: '🧨',
    type: '제거 메카닉',
    subtitle: '상대 필드(건축물)만 부순다',
    desc: '상대의 필드 존에 있는 건축물을 체력과 무관하게 없앱니다. 소환수에는 통하지 않습니다. 건축물은 공격으로 부술 수 없으므로 이런 카드가 유일한 대응 수단이고, 그 대신 값이 쌉니다. 상대가 필드를 깔지 않았으면 아무 일도 일어나지 않습니다.'
  },
  disableStructure: {
    name: '필드 무효화 (Seal)',
    icon: '🚫',
    type: '제거 메카닉',
    subtitle: '효과만 멎게 하고 자리는 남긴다',
    desc: '상대 필드의 지속 패시브와 오라를 멎게 합니다. 파괴와 달리 그 건축물은 전장에 그대로 남아 필드 존 한 칸을 계속 차지합니다 — 상대는 그 자리에 새 건축물을 놓을 수 없습니다. 좋은 건축물을 없애는 대신 죽은 카드로 만들어 자리를 막는 쪽입니다.'
  },
  destroy: {
    name: '파괴 (Destroy)',
    icon: '💀',
    type: '제거 메카닉',
    subtitle: '체력과 무관하게 없앤다',
    desc: '지정한 소환수를 체력이 얼마나 남았든 즉시 전장에서 없앱니다. 수비력도 방어막도 소용없어, 크고 단단한 소환수일수록 이 효과의 값이 큽니다. 건축물에도 통합니다. 전장을 비워야 본체를 칠 수 있는 이 게임에서 가장 직접적인 돌파 수단입니다.'
  },
  searchDeck: {
    name: '덱 서치 (Search)',
    icon: '🔍',
    type: '자원 메카닉',
    subtitle: '덱에서 원하는 카드를 가져온다',
    desc: '덱에서 카드를 찾아 손으로 가져옵니다. 같은 카드군 카드를 우선으로 찾으므로, 카드군 연계의 핵심 카드를 원할 때 끌어올 수 있습니다. 무엇이 올지 모르는 드로우보다 강해서 값이 더 비쌉니다.'
  },
  summonToken: {
    name: '토큰 소환 (Summon)',
    icon: '👾',
    type: '전개 메카닉',
    subtitle: '4/2/10 토큰을 전장에 낸다',
    desc: '카드 한 장으로 전장에 소환수를 추가로 냅니다. 전장에 소환수가 있으면 상대가 본체를 칠 수 없으므로, 공격 수단인 동시에 방어 수단이기도 합니다. 소환된 턴에는 공격할 수 없습니다(소환 후유증).'
  },
  stun: {
    name: '기절 (Stun)',
    icon: '💫',
    type: '상태이상',
    subtitle: '1턴간 행동 완전 불능',
    desc: '기절 상태에 걸린 대상은 1턴 동안 어떤 공격이나 스킬도 사용할 수 없으며 턴이 강제 스킵됩니다.'
  },
  // 🐛 #105 이전 문구가 남아 "행동 봉쇄"라고 설명하고 있었다. 빙결은 봉쇄가 아니라 **공격력 약화**다
  //    (봉쇄는 기절 하나뿐 — 규칙 111). 뱃지를 눌러 읽는 설명이 실제 동작과 정반대였다.
  freeze: {
    name: '빙결 (Freeze)',
    icon: '❄️',
    type: '상태이상',
    subtitle: '공격력 약화',
    desc: '얼어붙어 제대로 휘두르지 못합니다. 지속 턴 동안 대상의 공격력이 표시된 값만큼 깎입니다 (행동은 할 수 있습니다).'
  },
  corrosion: {
    name: '부식 (Corrosion)',
    icon: '🧪',
    type: '상태이상',
    subtitle: '수비력 약화',
    desc: '갑주가 삭아 방어가 무너집니다. 지속 턴 동안 대상의 수비력이 표시된 값만큼 깎여 받는 피해가 늘어납니다.'
  },
  charm: {
    name: '매혹 (Charm)',
    icon: '💞',
    type: '상태이상',
    subtitle: '공격 대상이 강제된다 + 공·방 약화',
    desc: '매혹된 소환수는 매혹을 건 쪽을 공격해야 합니다 — 아군이라도 마찬가지입니다. 공격력과 수비력도 함께 깎입니다. 매혹을 건 것이 쓰러지면 강제가 풀립니다.'
  },
  parasite: {
    name: '기생 (Parasite)',
    icon: '🦠',
    type: '상태이상 · 사이클',
    subtitle: '지속 피해 → 성장으로 진행',
    desc: '심어진 것이 숙주를 갉아먹습니다. 지속 턴이 끝나면 사라지지 않고 성장 단계로 넘어갑니다. 숙주를 먼저 쓰러뜨리면 사이클이 끊깁니다.'
  },
  gestation: {
    name: '성장 (Gestation)',
    icon: '🌱',
    type: '상태이상 · 사이클',
    subtitle: '지속 피해 + 받는 피해 증가 → 부화',
    desc: '사이클의 마지막 단계입니다. 지속 턴이 끝나면 숙주를 뚫고 토큰이 태어나 기생을 건 쪽 전장에 섭니다. 자리가 없으면 한 턴 기다린 뒤 숙주 안에서 터집니다.'
  },
  symbiosis: {
    name: '공생 (Symbiosis)',
    icon: '🌾',
    type: '상태이상 · 사이클',
    subtitle: '스스로 받아들이는 이로운 사이클',
    desc: '기생의 거울상입니다. 내 소환수에게 걸고, 지속 피해를 대가로 치른 뒤 결실 단계로 넘어갑니다.'
  },
  fruition: {
    name: '결실 (Fruition)',
    icon: '🍂',
    type: '상태이상 · 사이클',
    subtitle: '지속 피해 → 내 편 토큰',
    desc: '지속 턴이 끝나면 숙주와 같은 편에 토큰이 태어납니다. 자리가 없으면 한 턴 기다린 뒤 안에서 터집니다.'
  },
  burn: {
    name: '화상 (Burn)',
    icon: '🔥',
    type: '상태이상',
    subtitle: '화염 지속 피해',
    desc: '매 턴 시작 시 방어막을 무시하고 고정 화염 지속 피해를 입습니다.'
  },
  shock: {
    name: '감전 (Shock)',
    icon: '⚡',
    type: '상태이상',
    subtitle: '피격 시 연쇄 번개 피해',
    desc: '감전 상태의 대상이 피해를 입을 때마다 추가 번개 충격 피해가 연쇄적으로 발생합니다.'
  },
  poison: {
    name: '맹독 (Poison)',
    icon: '☣️',
    type: '상태이상',
    subtitle: '누적 독 지속 피해',
    desc: '매 턴 종료 시 누적된 맹독 수치만큼 지속 피해를 입으며, 턴이 지날수록 치명적인 피해를 누적시킵니다.'
  },
  vulnerable: {
    name: '취약 (Vulnerable)',
    icon: '💥',
    type: '상태이상',
    subtitle: '받는 피해 +50% 증폭',
    desc: '취약 상태 동안 대상이 받는 모든 물리 및 마법 피해가 50% 추가 증폭됩니다.'
  },
  unit: {
    name: '소환수 (Unit)',
    icon: '⚔️',
    type: '카드 유형',
    subtitle: '전장 출진 전투 유닛',
    desc: '전장의 4개 슬롯 중 하나를 점유하여 직접 출진하는 생명체입니다. 공격력, 방어력, 체력을 가지며 매 턴 직접 적을 공격하고 아군을 지킵니다.'
  },
  spell: {
    name: '마법 / 주문 (Spell)',
    icon: '🔮',
    type: '카드 유형',
    subtitle: '즉발 비전 효과 & 묘지 소모',
    desc: '전장 슬롯을 차지하지 않고 즉시 시전되어 강력한 마법 피해, 전체 광역 폭격, 치유, 드로우 등을 실행한 후 묘지로 소모됩니다.'
  },
  structure: {
    name: '건축물 / 성물 (Structure)',
    icon: '🏛️',
    type: '카드 유형',
    subtitle: '지속 패시브 결계',
    desc: '공격력은 0이지만 높은 내구도를 지니며, 매 턴 시작 시 추가 마나를 공급하거나 턴 종료 시 방어막/치유를 제공하는 결계 성물입니다.'
  },
  generic: {
    name: '범용 카드 (Generic / Staple)',
    icon: '🌐',
    type: '카드 분류',
    subtitle: '특정 카드군에 얽매이지 않는 만능 용병/주문',
    desc: '특정 테마 카드군에 속하지 않고, 뛰어난 자체 스펙(드로우, 실드관통, 스턴, 마나 수급 등)을 보유하여 어떤 덱에도 자유롭게 투입할 수 있는 다목적 범용 카드입니다.'
  }
};

export function showKeywordInfo(keyOrThemeName, extraValue = '') {
  const modal = document.getElementById('keyword-info-modal');
  if (!modal) return;

  const iconEl = document.getElementById('keyword-modal-icon');
  const titleEl = document.getElementById('keyword-modal-title');
  const typeBadgeEl = document.getElementById('keyword-modal-type-badge');
  const subtitleEl = document.getElementById('keyword-modal-subtitle');
  const descEl = document.getElementById('keyword-modal-description');
  const extraBox = document.getElementById('keyword-modal-extra-box');
  const cardCountEl = document.getElementById('keyword-modal-card-count');
  const cardsListEl = document.getElementById('keyword-modal-cards-list');

  // 1. 기본 전투 키워드 사전에서 검색
  if (KEYWORD_DEFINITIONS[keyOrThemeName]) {
    const def = KEYWORD_DEFINITIONS[keyOrThemeName];
    if (iconEl) iconEl.innerText = def.icon;
    if (titleEl) titleEl.innerText = def.name;
    if (typeBadgeEl) typeBadgeEl.innerText = def.type;
    if (subtitleEl) subtitleEl.innerText = def.subtitle;
    if (descEl) descEl.innerText = def.desc;
    if (extraBox) extraBox.classList.add('hidden');
  } 
  // 2. 카드군(Archetype / Theme) 테마 검색
  else {
    const themeName = keyOrThemeName.replace(/^⚜️\s*/, '').trim();
    const allThemes = state.archetypesList || DEFAULT_THEME_ARCHETYPES;
    const theme = allThemes.find(t => t.name === themeName || t.id === themeName || t.keyword === themeName || themeName.includes(t.name) || themeName.includes(t.keyword));

    if (theme) {
      if (iconEl) iconEl.innerText = theme.icon || '⚜️';
      if (titleEl) titleEl.innerText = theme.name;
      if (typeBadgeEl) {
        typeBadgeEl.innerText = `⚜️ 카드군 (${theme.element.toUpperCase()})`;
        typeBadgeEl.className = 'px-2 py-0.5 rounded text-[10px] font-bold bg-amber-950 text-amber-200 border border-amber-500/70';
      }
      if (subtitleEl) {
        const els = getAllowedElements(theme);
        const policy = ELEMENT_POLICIES[theme.elementPolicy] || ELEMENT_POLICIES.mono;
        const elemText = els.length > 1 ? `${policy.label} (${els.join('/')})` : (els[0] || theme.element);
        subtitleEl.innerText = `키워드 [${theme.keyword}] · ${elemText}`;
      }
      if (descEl) {
        const 연계들 = describeThemeCombos(theme);
        // 🛡️ LLM이 쓴 글이다 — 이스케이프 없이 innerHTML에 넣지 않는다 (금지사항 3).
        //    🐛 예전엔 `theme.description`을 그대로 꽂았다.
        const 설명 = escapeHtml(theme.description || (theme.synergy ? theme.synergy.desc : '테마 카드 상호 연계'));
        descEl.innerHTML = `
          <div class="space-y-2">
            <div class="text-amber-300 font-bold">⚙️ 실제로 도는 연계${연계들.length > 1 ? ` (${연계들.length}개)` : ''}:</div>
            <div class="space-y-1">
              ${연계들.map(l => `<div class="p-2 rounded-xl bg-amber-950/40 border border-amber-500/40 text-amber-100 font-bold">⚜️ ${escapeHtml(l)}</div>`).join('')}
            </div>
            <div class="text-slate-400 text-[11px] font-bold">📜 카드군 소개</div>
            <div class="text-[12px] text-slate-300 leading-relaxed">${설명}</div>
            <div class="text-[11px] text-slate-400">
              💡 이 카드군 카드를 낼 때마다 위 연계의 조건을 확인해, 맞는 것이 <b>전부</b> 발동합니다.${연계들.length > 1 ? ' 연계가 여럿이면 각각의 위력은 조금씩 낮아집니다.' : ''}
            </div>
          </div>
        `;
        // 🗑️ "정통 TCG 룰: 덱 서치, 연쇄 폭격, 마력 공명 등…" 상투문을 지웠다 (DECISIONS #255) —
        //    **모든 카드군에 똑같이** 박혀 있어서, 그중 아무것도 안 하는 카드군에도 그렇게 약속했다.
      }

      // 내 마도서에 보유한 해당 테마 카드 탐색
      const matchingCards = (state.cardsCollection || []).filter(c => 
        c.themeName === theme.name || c.themeId === theme.id || (theme.keyword && c.name && c.name.includes(theme.keyword))
      );

      if (extraBox && cardCountEl && cardsListEl) {
        extraBox.classList.remove('hidden');
        cardCountEl.innerText = `총 ${matchingCards.length}장 보유`;
        cardsListEl.innerHTML = '';
        if (matchingCards.length > 0) {
          matchingCards.forEach(c => {
            const span = document.createElement('span');
            span.className = 'px-2 py-1 rounded-lg bg-black/60 border border-slate-700 text-[10.5px] text-slate-200 flex items-center gap-1';
            // 🛡️ 카드 이름도 LLM 문자열이다 (금지사항 3). 🐛 속성 아이콘이 불·물 말고는 전부 ⚡였다 —
            //    어둠·신성·자연 카드가 번개로 보였다. 표에서 읽는다(규칙 26).
            const icon = (ELEMENT_CONFIG[c.element] && ELEMENT_CONFIG[c.element].icon) || '❔';
            span.innerHTML = `<span>${icon}</span> <b>${escapeHtml(c.name || '')}</b>`;
            cardsListEl.appendChild(span);
          });
        } else {
          cardsListEl.innerHTML = '<span class="text-[11px] text-slate-500">현재 보관함에 해당 카드군 카드가 없습니다. 연성소에서 제작해보세요!</span>';
        }
      }
    } else {
      // 일반 단어
      if (iconEl) iconEl.innerText = '🏷️';
      if (titleEl) titleEl.innerText = themeName;
      if (typeBadgeEl) typeBadgeEl.innerText = '카드 속성/키워드';
      if (subtitleEl) subtitleEl.innerText = '특수 속성 정보';
      if (descEl) descEl.innerText = `${themeName} 효과입니다. 카드를 낼 때 해당 능력이 인게임에 반영됩니다.`;
      if (extraBox) extraBox.classList.add('hidden');
    }
  }

  modal.classList.remove('hidden');
  modal.classList.add('flex');
}

export function closeKeywordInfoModal() {
  const modal = document.getElementById('keyword-info-modal');
  if (modal) {
    modal.classList.add('hidden');
    modal.classList.remove('flex');
  }
}
