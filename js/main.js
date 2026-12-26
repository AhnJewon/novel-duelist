import { state, loadInitialData } from './storage.js';
import { pvpHost, pvpJoin, pvpLeave, pvpCopyRoom, getPvpStatus, renderPvpPanel } from './pvp-ui.js';
import { loadProfile, getProfile } from './player-profile.js';
import { moveArenaTo } from './battle-arena.js';
import { renderProfilePanel, profileSave, profileSetElement, profileSetAvatar, profileClearImage, profileGenerate } from './profile-ui.js';
import { refreshCustomThemeOptions, onCustomThemePick } from './custom-overrides.js';
import { loadBosses, openBossForgeModal, closeBossForgeModal, generateBossWithLLM, generateAIBoss, generateMockBoss, saveAndFightBoss } from './boss-forge.js';
import { initBattle, playCard, attackWithMinion, playerEndTurn, changeBoss, restartBattle, renderBattleUI, clearBattleLogs } from './battle-engine.js';
import { updateForgePromptPreview, shuffleConceptInput, addTag, clearForgePrompt, expandCurrentPromptWithDanTagGen, generatePromptWithLLM, generatePromptSmartRandom, generateAICard, generateMockCard, setForgeType } from './card-forge.js';
import { renderGrimoire, filterCollection, filterType, filterTheme, searchCollection, filterRarity, filterCost, filterEffect, filterTrapTrigger, filterRace, filterDeckStatus, sortCollection, resetGrimoireFilters, addToActiveDeck, removeFromActiveDeck, clearActiveDeck, autoFillRecommendedDeck, exportDeckJson, importDeckJsonPrompt, resetStarterCardsPrompt } from './deck-builder.js';
import { exportForUnity } from './unity-export.js';
import { renderPackShop, openBoosterPack, savePackCardsToCollection, addPackCardsToActiveDeck, onPackResolutionChange, setPackArchetype, setPackNewConcept } from './card-pack.js';
import { switchTab, checkCustomModelInput, checkCustomLlmInput, openSettingsModal, closeSettingsModal, saveSettingsFromModal, syncReasoningSelects, onLlmProviderChange, refreshLlmModels } from './ui.js';
import { checkOllamaOnline } from './ai-service.js';
import { toggleMute } from './audio.js';
import { openCardCropModal, closeCardCropModal, onCropScaleChange, onCropXChange, onCropYChange, setCropPreset, saveCardCropSettings, downloadOriginalArt, initCropperDragEvents, rerollCardPromptAndTags, rerollCardImageAI, uploadCardArt, onReferenceToggle, onReferenceStrengthChange, onReferenceFidelityChange, onReferenceTypeChange } from './card-cropper.js';
import { loadArchetypes, registerNewArchetype, findMatchingArchetype, mergeDuplicateArchetypes, restoreArchetypeBackup, repairArchetypeRecords, rebalanceExistingCards, restoreCardsBackup,
  resetArchetypes, restoreArchetypeReset, writeArchetypeConcepts, addSubKeywords, setSubKeywords, setThemeCombos, setThemeStatuses, explainArchetype } from './archetype-service.js';
import { loadEffectRequests, showEffectRequests, clearEffectRequests, exportDevSnapshot } from './effect-requests.js';   // 🗒️ DECISIONS #186·#194
import { showKeywordInfo, closeKeywordInfoModal } from './keyword-service.js';
import { getDust, getCopies, MAX_CARD_COPIES } from './card-copies.js';
import { loadLocalFlavor } from './local-flavor.js';   // 🎭 로컬 플레이버 팩 (js/flavor.local.js가 있을 때만)
import { loadCustomRaces } from './race-service.js';   // 🧬 LLM이 만든 종족 복원 (반드시 loadLocalFlavor 앞)
import { populateForgeSelects } from './card-forge.js';   // 🧬 종족·역할 셀렉트 (팩 이름 반영 — 반드시 loadLocalFlavor 뒤)
import { ensureArchetypeEmbeddings, checkEmbeddingAvailable, findSimilarArchetypes } from './embedding-service.js';
import { escapeHtml } from './dom-utils.js';   // 🚀 부팅 실패 띠 (DECISIONS #209)

// Setup window bindings for HTML onclick handlers
window.state = state;
Object.assign(window, {
  switchTab, toggleMute, initBattle, playCard, attackWithMinion, playerEndTurn, changeBoss, restartBattle, checkOllamaOnline,
  clearBattleLogs,   // 🔌 전투 로그 '지우기' 버튼 (index.html) — 바인딩이 없어 ReferenceError였다 (DECISIONS #210)
  updateForgePromptPreview,   // 🔌 연성소 속성·종족·사이클역할 셀렉트 — 등급 셀렉트만 '_' 이름으로 동작했다 (#210)
  shuffleConceptInput, addTag, clearForgePrompt, expandCurrentPromptWithDanTagGen, generatePromptWithLLM, generatePromptSmartRandom, generateAICard, generateMockCard, setForgeType,
  renderPackShop, openBoosterPack, savePackCardsToCollection, addPackCardsToActiveDeck, onPackResolutionChange, setPackArchetype,
  filterCollection, filterType, filterTheme, searchCollection, filterRarity, filterCost, filterEffect, filterTrapTrigger, filterRace, filterDeckStatus, sortCollection, resetGrimoireFilters, addToActiveDeck, removeFromActiveDeck, clearActiveDeck, autoFillRecommendedDeck, exportDeckJson, importDeckJsonPrompt, resetStarterCardsPrompt, exportForUnity,
  openSettingsModal, closeSettingsModal, saveSettingsFromModal, checkCustomModelInput, checkCustomLlmInput, onLlmProviderChange, refreshLlmModels,
  openBossForgeModal, closeBossForgeModal, generateBossWithLLM, generateAIBoss, generateMockBoss, saveAndFightBoss,
  openCardCropModal, closeCardCropModal, onCropScaleChange, onCropXChange, onCropYChange, setCropPreset, saveCardCropSettings, downloadOriginalArt, uploadCardArt, onReferenceToggle, onReferenceStrengthChange, onReferenceFidelityChange, onReferenceTypeChange,
  rerollCardPromptAndTags, rerollCardImageAI,
  loadArchetypes, registerNewArchetype, findMatchingArchetype, mergeDuplicateArchetypes, restoreArchetypeBackup,
  repairArchetypeRecords, writeArchetypeConcepts, addSubKeywords, setSubKeywords, rebalanceExistingCards, restoreCardsBackup,
  showEffectRequests, clearEffectRequests, exportDevSnapshot,
  ensureArchetypeEmbeddings, checkEmbeddingAvailable, findSimilarArchetypes,
  resetArchetypes, restoreArchetypeReset, explainArchetype, setThemeCombos, setThemeStatuses,
  showKeywordInfo, closeKeywordInfoModal,
  getDust, getCopies,
  pvpHost, pvpJoin, pvpLeave, pvpCopyRoom, getPvpStatus,
  profileSave, profileSetElement, profileSetAvatar, profileClearImage, profileGenerate, getProfile,
  onCustomThemePick: () => onCustomThemePick(state.archetypesList || [])
});

// Setup cyclic references
window._renderGrimoire = renderGrimoire;
window._updateForgePromptPreview = updateForgePromptPreview;
window._reapplyForgePlan = () => import('./card-forge.js').then(m => m.reapplyForgePlan());   // ⚖️ 예산 초과 허용 토글 → LLM 재호출 없이 재정산 (DECISIONS #100)
window._renderBattleUI = renderBattleUI;
window._renderPvpPanel = renderPvpPanel;
window._renderProfilePanel = renderProfilePanel;
window._refreshCustomThemes = () => refreshCustomThemeOptions(state.archetypesList || []);
window._renderPackShop = renderPackShop;
window._setPackArchetype = (id) => { setPackArchetype(id); };
// ✨ 새 카드군 컨셉 입력 (카드군 집중 팩) — DECISIONS #233
window._setPackNewConcept = (text) => { setPackNewConcept(text); };

// ============================================================
// 🚀 부팅 단계 실행기 (DECISIONS #209)
// ------------------------------------------------------------
// 🐛 예전엔 아래 목록이 **가드 없는 await 20개**였다. 하나라도 거절되면 unhandled rejection이
//    되어 그 뒤가 통째로 안 돈다 — `initBattle()`·`renderPackShop()`·`loadProfile()`이
//    실행되지 않은 채 화면만 그려져서, 유저에게는 "다 떴는데 아무것도 안 눌린다"로 보인다.
//    그리고 **아무 말도 없다.** 규칙 154("하네스가 못 보는 경로")가 정확히 이 자리다.
//
// 한 단계의 실패가 다음 단계를 막지 않게 한다. 부팅 단계는 대부분 서로 독립이고,
// 의존이 있는 것(정산은 카드 로드 뒤)은 순서로 이미 표현돼 있다.
// ⚠️ 실패를 **삼키지는 않는다** — 콘솔에 남기고, 끝나면 화면에 띠로 알린다.
// ============================================================
const _bootFailures = [];

export async function bootStep(step, fn) {
  try {
    return await fn();
  } catch (e) {
    _bootFailures.push({ step, message: (e && e.message) || String(e) });
    console.error(`[부팅] '${step}' 단계 실패 — 나머지는 계속 진행합니다:`, e);
    return undefined;
  }
}

export function bootFailures() { return _bootFailures.slice(); }

/** 하네스 전용 — 시험용으로 넣은 기록만 지운다 (검사 격리, 규칙 63) */
export function __clearBootFailures(match) {
  for (let i = _bootFailures.length - 1; i >= 0; i--) {
    if (!match || _bootFailures[i].step.includes(match)) _bootFailures.splice(i, 1);
  }
}

/** 실패한 단계를 화면에 알린다 — 콘솔만 보는 사람은 없다 (규칙 71). export는 하네스·실기 확인용. */
export function showBootFailureBanner() {
  if (_bootFailures.length === 0) return;
  const bar = document.createElement('div');
  bar.className = 'fixed top-0 inset-x-0 z-[9999] px-4 py-2 bg-red-950 border-b border-red-500 '
    + 'text-red-200 text-[11px] font-bold flex items-center justify-between gap-3';
  const list = _bootFailures.map(f => f.step).join(', ');
  bar.innerHTML = `<span>⚠️ 부팅 중 ${_bootFailures.length}개 단계가 실패했습니다 — `
    + `<span class="font-normal">${escapeHtml(list)}</span>. 콘솔(F12)에 원인이 있습니다.</span>`;
  const close = document.createElement('button');
  close.textContent = '✕';
  close.className = 'shrink-0 px-2 text-red-300 hover:text-white';
  close.onclick = () => bar.remove();
  bar.appendChild(close);
  document.body.appendChild(bar);
}

window.addEventListener('DOMContentLoaded', async () => {
  await bootStep('카드군 DB', () => loadArchetypes());
  await bootStep('보관함·덱·설정', () => loadInitialData());
  bootStep('추론 모드 선택칸', () => syncReasoningSelects());   // 🧠 저장된 설정으로 — 예전엔 부팅 시 아무 칸도 안 맞췄다 (DECISIONS #96)
  await bootStep('카드군 보수', () => repairArchetypeRecords());   // 🧰 괄호 키워드·원시 comboAction·지저분한 카드명 정리
  await bootStep('중복 카드군 병합', () => mergeDuplicateArchetypes());   // 🧹 보수 후에 해야 정확
  await bootStep('카드 재정산', () => rebalanceExistingCards());   // ⚖️ 등급 예산 초과 카드 재조정
  await bootStep('의미 벡터', () => ensureArchetypeEmbeddings({ silent: false }));  // 🧠 모델 없으면 조용히 건너뜀
  await bootStep('보스 목록', () => loadBosses());
  // 🎭 로컬 플레이버 팩 — 보스 목록까지 **불러온 뒤**, 화면을 그리기 **전에** 이름 테이블을 갈아끼운다.
  //    🐛 loadBosses보다 먼저 부르면 보스 이름만 원본으로 되돌아온다(저장된 목록이 나중에 덮어쓴다) — DECISIONS #103
  await bootStep('저장된 종족', () => loadCustomRaces());   // 🧬 팩이 이름을 덮을 기회를 뒤에 준다
  await bootStep('효과 요청 장부', () => loadEffectRequests());   // 🗒️ (DECISIONS #186)
  await bootStep('플레이버 팩', () => loadLocalFlavor());
  bootStep('연성소 셀렉트', () => populateForgeSelects());   // 🧬 팩이 이름을 바꾼 뒤에 채운다
  bootStep('전투 초기화', () => initBattle());
  bootStep('전장 배치', () => moveArenaTo('pve'));   // PvP 시작 시 온라인 탭으로 옮겨간다
  bootStep('연성소 미리보기', () => updateForgePromptPreview());
  bootStep('카드팩 상점', () => renderPackShop());
  await bootStep('듀얼리스트 프로필', () => loadProfile());   // 👤
  bootStep('PvP 패널', () => renderPvpPanel());   // 🌐 방 만들기/참가
  bootStep('프로필 패널', () => renderProfilePanel());
  bootStep('크롭 드래그', () => initCropperDragEvents());
  if (window.lucide) window.lucide.createIcons();
  showBootFailureBanner();
});
