// card-detail.js - 전장 카드 상세 팝오버
//
// 전장 슬롯은 작아서 이름·이미지·수치만 들어간다. 스킬 설명이 안 보이면
// 무슨 카드인지 알 수 없어 판단을 못 한다.
//
// ⚠️ 클릭은 이미 "공격"에 쓰이고 있다. 그래서 상세는 다른 입력으로 연다:
//    · 데스크톱 — 마우스 올리기(hover)
//    · 모바일   — 길게 누르기(long press). 탭은 그대로 공격이다.
//
// 팝오버는 body 직속으로 띄운다. 전장 슬롯은 overflow-hidden이라
// 안쪽에 그리면 잘려 나간다.

import { describeRaces } from './races.js';   // 🧬 종족 (DECISIONS #106)
import { bodyBadge } from './card-sex.js';
import { gateFor } from './cycle-roles.js';   // 🔄 표시 문구는 사이클 래퍼를 따른다 (DECISIONS #142)
import { escapeHtml } from './dom-utils.js';
import { ELEMENT_CONFIG, RARITY_STYLE } from './config.js';
import { readDirectAttack, describeCardKeyword } from './card-keywords.js';
import { describeStatuses } from './status-effects.js';   // 🩹 전장 카드의 상태 (DECISIONS #253)

const PANEL_ID = 'card-detail-popover';
const LONG_PRESS_MS = 380;

let _pressTimer = null;

function panel() {
  let p = document.getElementById(PANEL_ID);
  if (!p) {
    p = document.createElement('div');
    p.id = PANEL_ID;
    p.className = 'fixed z-[70] hidden pointer-events-none';
    document.body.appendChild(p);
  }
  return p;
}

function statRow(label, value, tone) {
  return `<div class="flex items-center justify-between gap-3">
    <span class="text-slate-400">${label}</span>
    <span class="font-black ${tone}">${value}</span>
  </div>`;
}

/**
 * 🩹 **전장에 선 카드가 지금 받고 있는 것** — 상태이상·부여된 키워드·무효화·찰나 (DECISIONS #253).
 *
 * 유저 신고: *"적 카드 상세 보기에 적이 걸린 버프나 디버프는 확인 불가능 하던데?"*
 * 🐛 상세는 **카드에 적힌 것**(스탯·스킬)만 보여 줬다. 전장에서 붙은 것은 내 소환수 칸의
 *    작은 아이콘 띠가 전부였고, 상대 칸에는 그것마저 없었다. 판단에 필요한 정보인데
 *    "무엇이 걸렸나"를 로그를 거슬러 읽어야 알 수 있었다(규칙 71).
 *
 * ⚠️ 양 진영 **공용**이다 — 상대 것만 따로 만들면 반드시 갈라진다(규칙 191의 앞면/상세 한 쌍과 같은 사정).
 * ⚠️ 보관함·손패의 카드(전장에 안 선 것)에는 아무것도 붙지 않는다 — 빈 섹션을 그리지 않는다.
 */
function fieldStateHtml(card) {
  const rows = [];
  for (const s of describeStatuses(card.statuses)) {
    rows.push(`<span class="${s.color}">${escapeHtml(s.label)}</span>`);
  }
  const granted = Object.keys(card.keywordGranted || {}).filter(k => card.keywordGranted[k]);
  for (const k of granted) {
    const label = describeCardKeyword(k) || k;
    rows.push(`<span class="text-yellow-300">✨ 부여됨: ${escapeHtml(label)}</span>`);
  }
  if (card.disabled) rows.push('<span class="text-purple-300">🚫 무효화 — 패시브·오라가 멎었다</span>');
  if (Number.isFinite(card.ephemeralUntil)) rows.push('<span class="text-yellow-300">⏳ 찰나 — 이번 턴이 끝나면 사라진다</span>');
  if (rows.length === 0) return '';
  return `
      <div class="border-t border-slate-700/60 pt-1.5 space-y-0.5">
        <div class="font-black text-slate-400 text-[10px]">지금 걸려 있는 것</div>
        ${rows.map(r => `<div class="text-[10.5px] font-bold">${r}</div>`).join('')}
      </div>`;
}

/** 카드/전장 엔티티 → 상세 HTML */
function detailHtml(card) {
  const elCfg = ELEMENT_CONFIG[card.element] || ELEMENT_CONFIG.fire;
  const rarity = RARITY_STYLE[card.rarity] || null;
  const skill = (card.skills && card.skills[0]) || card.skill || null;
  const type = card.cardType || 'unit';
  const typeLabel = { unit: '⚔️ 소환수', spell: '🔮 주문', structure: '🏛️ 건축물', trap: '🪤 함정' }[type] || type;

  return `
    <div class="w-64 rounded-xl border-2 ${elCfg.border} bg-[#0d1020]/98 backdrop-blur-sm shadow-2xl p-3 space-y-2 text-xs">
      <div class="flex items-start justify-between gap-2">
        <div class="min-w-0">
          <div class="font-black text-sm text-slate-100 break-words">${escapeHtml(card.name || '')}</div>
          <div class="text-[10px] text-slate-400">${typeLabel} · ${escapeHtml(elCfg.name)}${describeRaces(card) ? " · " + escapeHtml(describeRaces(card)) : ""}${bodyBadge(card, gateFor('parasite')) ? " · " + escapeHtml(bodyBadge(card, gateFor('parasite'))) : ""}</div>
        </div>
        <span class="text-lg shrink-0">${elCfg.icon}</span>
      </div>

      <div class="flex flex-wrap gap-1">
        ${rarity ? `<span class="px-1.5 py-0.5 rounded text-[9px] font-black ${rarity.badge || 'bg-slate-800 text-slate-300'}">${String(card.rarity || '').toUpperCase()}</span>` : ''}
        ${card.themeName ? `<span class="px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-950/80 text-amber-300 border border-amber-600/50">♠ ${escapeHtml(card.themeName)}</span>` : ''}
        ${card.isOpponentCard ? `<span class="px-1.5 py-0.5 rounded text-[9px] font-bold bg-cyan-950/80 text-cyan-300 border border-cyan-600/50">상대 카드</span>` : ''}
      </div>

      <div class="space-y-0.5 border-t border-slate-700/60 pt-1.5">
        ${Number.isFinite(card.cost) ? statRow('마나', card.cost, 'text-cyan-300') : ''}
        ${type !== 'spell' && type !== 'trap' && type !== 'structure' ? statRow('공격력', card.attack ?? 0, 'text-red-300') : ''}
        ${/* 🧱 건축물의 방어력 칸은 방어막이다 (DECISIONS #245). 전장에 선 몸이면 잔량까지 보인다.
              그리고 건축물은 공격하지 않으므로(#174) 늘 0인 공격력 줄은 아예 빼는 것이 정직하다. */''}
        ${type === 'structure'
          ? statRow('방어막', Number.isFinite(card.maxShield)
              ? `${card.shield ?? 0} / ${card.maxShield}`
              : (card.defense ?? 0), 'text-slate-200')
          : (type !== 'spell' && type !== 'trap' ? statRow('방어력', card.defense ?? 0, 'text-blue-300') : '')}
        ${Number.isFinite(card.currentHp)
          ? statRow('체력', `${card.currentHp} / ${card.maxHp ?? card.hp ?? 0}`, 'text-emerald-300')
          : (type !== 'spell' && type !== 'trap' ? statRow('체력', card.hp ?? 0, 'text-emerald-300') : '')}
      </div>

      ${skill ? (skill.isVanilla
        // 🃏 바닐라 — 효과가 아니라 플레이버다. "⚔️ 효과" 머리말을 붙이면
        //    효과가 있는 것처럼 오해된다. 스탯으로 값을 하는 카드임을 밝힌다.
        ? `
        <div class="border-t border-slate-700/60 pt-1.5 space-y-1">
          <div class="font-black text-slate-400 text-[11px]">🃏 바닐라 — 효과 없이 스탯으로 싸운다</div>
          <div class="text-slate-400/90 italic leading-relaxed text-[11px] break-words">${escapeHtml(skill.description || '')}</div>
        </div>`
        : `
        <div class="border-t border-slate-700/60 pt-1.5 space-y-1">
          <div class="font-black text-amber-300 text-[11px]">⚔️ ${escapeHtml(skill.name || '효과')}</div>
          <div class="text-slate-300 leading-relaxed text-[11px] break-words">${escapeHtml(skill.description || '설명 없음')}</div>
          ${/* 📜 규칙 텍스트와 플레이버를 나눠 보여준다 → DECISIONS #91 */''}
          ${skill.flavorText
            ? `<div class="text-slate-500 italic leading-relaxed text-[10px] break-words border-t border-slate-800 pt-1">${escapeHtml(skill.flavorText)}</div>`
            : ''}
        </div>`) : ''}

      ${fieldStateHtml(card)}

      ${/* 🗑️ 도발 표시는 제거됐다 (DECISIONS #84). 전장에 서 있는 것만으로 벽이다. */''}
      ${readDirectAttack(card) ? `<div class="text-purple-300 font-bold text-[10px]">⚔️ 직접 공격 — 상대 전장을 무시하고 본체를 칩니다</div>` : ''}
    </div>`;
}

/** 화면 밖으로 나가지 않게 위치를 잡는다 */
function place(p, anchor) {
  const r = anchor.getBoundingClientRect();
  p.style.visibility = 'hidden';
  p.classList.remove('hidden');
  const pr = p.firstElementChild.getBoundingClientRect();

  let left = r.right + 10;
  if (left + pr.width > window.innerWidth - 8) left = r.left - pr.width - 10;
  if (left < 8) left = Math.max(8, (window.innerWidth - pr.width) / 2);

  let top = r.top;
  if (top + pr.height > window.innerHeight - 8) top = window.innerHeight - pr.height - 8;
  if (top < 8) top = 8;

  p.style.left = `${Math.round(left)}px`;
  p.style.top = `${Math.round(top)}px`;
  p.style.visibility = '';
}

export function showCardDetail(card, anchor) {
  if (!card || !anchor) return;
  const p = panel();
  p.innerHTML = detailHtml(card);
  place(p, anchor);
}

export function hideCardDetail() {
  const p = document.getElementById(PANEL_ID);
  if (p) p.classList.add('hidden');
  if (_pressTimer) { clearTimeout(_pressTimer); _pressTimer = null; }
}

/**
 * 요소에 상세 보기 입력을 붙인다.
 * 클릭(공격)은 건드리지 않는다.
 */
export function attachCardDetail(el, card) {
  if (!el || !card) return;

  el.addEventListener('mouseenter', () => showCardDetail(card, el));
  el.addEventListener('mouseleave', hideCardDetail);

  // 모바일: 길게 누르면 상세. 탭은 그대로 공격이다.
  el.addEventListener('touchstart', () => {
    if (_pressTimer) clearTimeout(_pressTimer);
    _pressTimer = setTimeout(() => showCardDetail(card, el), LONG_PRESS_MS);
  }, { passive: true });
  ['touchend', 'touchcancel', 'touchmove'].forEach(evt =>
    el.addEventListener(evt, hideCardDetail, { passive: true }));

  // 스크롤하면 위치가 틀어지므로 닫는다
  el.addEventListener('wheel', hideCardDetail, { passive: true });
}
