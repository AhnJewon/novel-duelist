// card-cropper.js - 카드 이미지 확대 뷰어 & 인터랙티브 프레임 크롭/위치 조절기 & 이미지/태그 리롤러

import { state, saveCardsToStorage, saveActiveDeckToStorage, saveSettingsToStorage, optimizeCardImage } from './storage.js';
import { createCardElement } from './card-renderer.js';
import { audio } from './audio.js';
import { generateNovelAIImage, getLastImageRequest, PRECISE_REF_DEFAULTS, PRECISE_REF_TYPES, supportsPreciseReference } from './ai-service.js';
import { extractCoreSeedsFromConcept } from './dan-tag-gen.js';
import { expandTagsDetailed } from './tag-slm.js';
import { readPromptSpec, recordUsedPrompt, isPromptSpecEmpty } from './image-prompt.js';       // 🖼️ 프롬프트 명세 (DECISIONS #120)
import { renderPromptEditor, readPromptEditor, writeUsedPrompt } from './image-prompt-ui.js';  // 🖼️ 편집기 (연성소와 한 벌)
// 🧬 종족·역할 수정 (DECISIONS #131) — 옵션은 테이블에서 채우고, 사이클 경고는 역할 게이트로 판정한다
import { RACE_CONFIG, readRaces, canHaveRaces } from './races.js';
import { canSeedCycle, canHostCycle, gateFor } from './cycle-roles.js';
import { readThemeKeywords } from './archetype-identity.js';   // ⚜️ 소속 키워드는 읽는 자리 한 곳 (규칙 206)
import { CARD_SEXES } from './card-sex.js';   // ⚥ 성별 축 (DECISIONS #140)
import { CYCLE_STATUSES, BENEFICIAL_STATUSES, sanitizeAndClampCardData,
         RARITY_STYLE, RARITY_BALANCE_CAPS, ELEMENT_CONFIG, CARD_TYPES } from './config.js';   // ⚙️ 정체 축 표 (DECISIONS #244)
import { STATUS_EFFECTS } from './status-effects.js';
import { escapeHtml } from './dom-utils.js';
import { markUserEdits, rememberOriginalName, readSkillName, writeSkillName } from './card-user-edits.js';   // ✏️ 고친 항목을 기록 (DECISIONS #138)
// 🖼️ 모드별 일러스트 — 크롭 모달은 **지금 모드의 변형**을 편집한다 (DECISIONS #143)
import { cardImage, cardCrop, readArt, writeArt, activeArtVariant, describeActiveVariant, DEFAULT_CROP } from './card-art.js';

// 🃏 카드 일러스트 프레임 **안쪽**(img 요소 박스) 크기 — 카드 205px − 좌우 여백 2×10 − 테두리 2×1 = 183, 높이 135 − 2 = 133.
//    🐛 처음엔 205×135로 잡아 세로가 11% 어긋났다(실측 h 0.244 vs 0.274). 미리보기 카드가 있으면 그 DOM에서 직접 잰다.
const CARD_FRAME_W = 183;
const CARD_FRAME_H = 183;   // 1:1 프레임 (DECISIONS #101)

/** 미리보기 카드의 실제 프레임 안쪽 크기 (렌더러가 바뀌어도 계산이 따라간다) */
function measureFrame() {
  const frame = document.querySelector('#crop-card-preview-box .card-art-frame');
  if (frame && frame.clientWidth > 0 && frame.clientHeight > 0) return { fw: frame.clientWidth, fh: frame.clientHeight };
  return { fw: CARD_FRAME_W, fh: CARD_FRAME_H };
}

/**
 * 📐 카드 프레임에 실제로 보이는 원본 이미지 영역(원본 대비 0~1 분수).
 * 렌더러 규칙 그대로: object-fit: cover → object-position X% Y% → transform: scale(S) (origin X% Y%).
 *
 * 🐛 예전 가이드 프레임은 `85/scale × 62/scale`이라는 근사치로 그려서, 프레임이 실제 카드에 보이는 영역과 어긋났다.
 *    그래서 "이미 크롭된 이미지를 놓고 수정하는 것처럼" 보였다 (DECISIONS #100).
 */
export function visibleRegionOnImage(iw, ih, crop, fw = CARD_FRAME_W, fh = CARD_FRAME_H) {
  const S = Math.max(0.05, crop.scale || 1.0);
  const X = (crop.x !== undefined ? crop.x : 50) / 100;
  const Y = (crop.y !== undefined ? crop.y : 35) / 100;
  const k = Math.max(fw / iw, fh / ih);            // cover 배율
  const offX = (fw - iw * k) * X;                  // object-position: 넘치는 만큼을 X 비율로 배분 (≤ 0)
  const offY = (fh - ih * k) * Y;
  const ox = X * fw, oy = Y * fh;                  // transform-origin (요소 박스 기준)
  const winW = fw / S, winH = fh / S;              // scale(S) 뒤 요소 박스에서 보이는 창
  const winL = ox * (1 - 1 / S), winT = oy * (1 - 1 / S);
  // 요소 좌표 → 원본 픽셀 → 분수
  return {
    x: (winL - offX) / k / iw, y: (winT - offY) / k / ih,
    w: winW / k / iw,          h: winH / k / ih
  };
}

/** 역산: 클릭한 원본 위치(분수)가 프레임 중앙에 오도록 object-position X/Y(%)를 구한다 */
export function positionForCenter(iw, ih, crop, cx, cy, fw = CARD_FRAME_W, fh = CARD_FRAME_H) {
  const r = visibleRegionOnImage(iw, ih, { ...crop, x: 50, y: 50 }, fw, fh);   // 창 크기는 X/Y와 무관
  const solve = (c, wf) => (wf >= 1 ? 50 : Math.round(Math.max(0, Math.min(1, (c - wf / 2) / (1 - wf))) * 100));
  return { x: solve(cx, r.w), y: solve(cy, r.h) };
}

let activeCroppingCard = null;
let currentCrop = { scale: 1.0, x: 50, y: 35 };
let isDragging = false;

const MOCK_ELEMENT_ARTS = {
  fire: [
    'https://images.unsplash.com/photo-1578632767115-351597cf2477?w=800&auto=format&fit=crop&q=80',
    'https://images.unsplash.com/photo-1563089145-599997674d42?w=800&auto=format&fit=crop&q=80',
    'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?w=800&auto=format&fit=crop&q=80'
  ],
  water: [
    'https://images.unsplash.com/photo-1534447677768-be436bb09401?w=800&auto=format&fit=crop&q=80',
    'https://images.unsplash.com/photo-1579783902614-a3fb3927b675?w=800&auto=format&fit=crop&q=80'
  ],
  lightning: [
    'https://images.unsplash.com/photo-1563089145-599997674d42?w=800&auto=format&fit=crop&q=80',
    'https://images.unsplash.com/photo-1578632767115-351597cf2477?w=800&auto=format&fit=crop&q=80'
  ],
  holy: [
    'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?w=800&auto=format&fit=crop&q=80',
    'https://images.unsplash.com/photo-1534447677768-be436bb09401?w=800&auto=format&fit=crop&q=80'
  ],
  dark: [
    'https://images.unsplash.com/photo-1579783902614-a3fb3927b675?w=800&auto=format&fit=crop&q=80',
    'https://images.unsplash.com/photo-1563089145-599997674d42?w=800&auto=format&fit=crop&q=80'
  ],
  nature: [
    'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?w=800&auto=format&fit=crop&q=80',
    'https://images.unsplash.com/photo-1534447677768-be436bb09401?w=800&auto=format&fit=crop&q=80'
  ]
};

export function openCardCropModal(card) {
  if (!card) return;
  activeCroppingCard = card;

  // 🖼️ 지금 모드의 변형을 편집한다 (DECISIONS #143). 팩이 켜져 있으면 성인용이다.
  const openCrop = cardCrop(card);
  currentCrop = {
    scale: openCrop.scale !== undefined ? openCrop.scale : 1.0,
    x: openCrop.x !== undefined ? openCrop.x : 50,
    y: openCrop.y !== undefined ? openCrop.y : 35
  };

  const modal = document.getElementById('card-crop-modal');
  if (!modal) return;

  // 카드 기본 정보 표시
  const nameEl = document.getElementById('crop-card-name');
  const metaEl = document.getElementById('crop-card-meta');
  const fullImg = document.getElementById('crop-full-art-img');
  
  if (nameEl) nameEl.innerText = card.name;
  // 🖼️ 지금 어느 그림을 편집하는지 밝힌다 — 안 밝히면 "왜 그림이 안 바뀌지"가 된다 (#143)
  if (metaEl) {
    const v = describeActiveVariant();
    const borrowed = activeArtVariant() === 'adult' && !readArt(card, 'adult').imageUrl;
    metaEl.innerText = `[${(card.rarity || 'common').toUpperCase()}] ${card.element?.toUpperCase()} | `
      + `${card.cardType?.toUpperCase() || 'UNIT'} | 🖼️ ${v}용 그림`
      + (borrowed ? ' (아직 없어 기본용을 보는 중 — 새로 뽑으면 여기에 저장됩니다)' : '');
  }
  // ✏️ 성능과 무관한 항목 편집 칸 채우기
  const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v || ''; };
  setVal('crop-card-name-input', card.name);
  setVal('crop-card-title-input', card.title);
  // ⚔️ 효과명 (DECISIONS #257) — 바닐라는 효과가 없는 것이 정의라 이름을 달 자리가 없다 (규칙 191)
  {
    const el = document.getElementById('crop-card-skill-name-input');
    if (el) {
      const 없음 = !!card.isVanilla || !((card.skills && card.skills[0]) || card.skill);
      el.value = 없음 ? '' : readSkillName(card);
      el.disabled = 없음;
      el.placeholder = 없음 ? '효과명 — 바닐라 카드는 효과가 없어 이름도 없습니다' : '효과명 (⚔️ 뒤에 뜨는 이름)';
    }
  }
  setVal('crop-card-flavor-input', (card.skill && card.skill.flavorText) || (card.skills && card.skills[0] && card.skills[0].flavorText) || '');
  fillRaceRoleSelects(card);   // 🧬 종족·역할 (DECISIONS #131)
  paintReferenceNote();        // 🎨 레퍼런스 토글·안내 (DECISIONS #145)
  const finalBox = document.getElementById('crop-final-prompt');
  if (finalBox) finalBox.classList.add('hidden');
  
  // 🖼️ 프롬프트 편집기 — 카드에 기록된 명세를 그대로 띄운다 (DECISIONS #120).
  //    🐛 예전에는 프롬프트가 비어 있으면 **규칙 기반 시드를 만들어 칸을 채웠다.** 그래서 칸이
  //       "제안"처럼 보였고, 유저가 무엇을 적어도 생성 때 통째로 확장돼 원하는 그림이 안 나왔다.
  //       이제 비어 있으면 **비운 채로** 둔다 — 비어 있음이 곧 "TIPO가 알아서" 라는 뜻이다.
  const promptHost = document.getElementById('crop-prompt-editor');
  //    🖼️ 명세도 **그 변형의 것**을 띄운다 — 모드마다 다른 그림을 원하니 프롬프트도 따로다 (#143)
  if (promptHost) renderPromptEditor(promptHost, readPromptSpec(readArt(card)), { idPrefix: 'crop-ipe' });
  
  const resSelect = document.getElementById('crop-resolution-select');
  if (resSelect) {
    resSelect.value = card.resolution || state.settings.resolution || 'square-normal';
  }
  
  if (fullImg) {
    // 원본 크기를 알아야 가이드 프레임을 정확히 그린다 — 로드된 뒤 한 번 더 그린다
    fullImg.onload = () => updateCropPreview();
    fullImg.src = cardImage(card);
  }

  // 슬라이더 및 수치 UI 동기화
  syncInputsFromCurrentCrop();
  updateCropPreview();

  modal.classList.remove('hidden');
  modal.classList.add('flex');
  audio.playDraw();
}

export function closeCardCropModal() {
  const modal = document.getElementById('card-crop-modal');
  if (modal) {
    modal.classList.add('hidden');
    modal.classList.remove('flex');
  }
  activeCroppingCard = null;
}

export function syncInputsFromCurrentCrop() {
  const scaleInput = document.getElementById('crop-scale-input');
  const scaleVal = document.getElementById('crop-scale-val');
  const xInput = document.getElementById('crop-x-input');
  const xVal = document.getElementById('crop-x-val');
  const yInput = document.getElementById('crop-y-input');
  const yVal = document.getElementById('crop-y-val');

  const sc = currentCrop.scale !== undefined ? currentCrop.scale : 1.0;
  if (scaleInput) scaleInput.value = sc;
  if (scaleVal) scaleVal.innerText = `${sc.toFixed(2)}x`;
  if (xInput) xInput.value = currentCrop.x !== undefined ? currentCrop.x : 50;
  if (xVal) xVal.innerText = `${currentCrop.x !== undefined ? currentCrop.x : 50}%`;
  if (yInput) yInput.value = currentCrop.y !== undefined ? currentCrop.y : 35;
  if (yVal) yVal.innerText = `${currentCrop.y !== undefined ? currentCrop.y : 35}%`;
}

export function onCropScaleChange(val) {
  currentCrop.scale = Math.max(0.4, Math.min(3.0, parseFloat(val) || 1.0));
  const scaleVal = document.getElementById('crop-scale-val');
  if (scaleVal) scaleVal.innerText = `${currentCrop.scale.toFixed(2)}x`;
  updateCropPreview();
}

export function onCropXChange(val) {
  currentCrop.x = parseInt(val) || 0;
  const xVal = document.getElementById('crop-x-val');
  if (xVal) xVal.innerText = `${currentCrop.x}%`;
  updateCropPreview();
}

export function onCropYChange(val) {
  currentCrop.y = parseInt(val) || 0;
  const yVal = document.getElementById('crop-y-val');
  if (yVal) yVal.innerText = `${currentCrop.y}%`;
  updateCropPreview();
}

export function setCropPreset(preset) {
  if (preset === 'fit') {
    // 🖼️ 전체 맞춤 — 원본 전체가 프레임 안에 들어오는 배율을 **계산**한다 (cover 배율 k 대비 contain 배율).
    //    정사각형 원본은 1:1 프레임에서 1.0, 세로 원본(832×1216)은 그 비율만큼 축소된다.
    //    🐛 예전엔 0.85 고정 — 4:3 프레임·정사각형 원본에만 맞는 숫자였다.
    const img = document.getElementById('crop-full-art-img');
    const iw = (img && img.naturalWidth) || 1, ih = (img && img.naturalHeight) || 1;
    const { fw, fh } = measureFrame();
    const k = Math.max(fw / iw, fh / ih);
    const fit = Math.min(fw / (iw * k), fh / (ih * k));
    currentCrop = { scale: Math.max(0.4, Math.round(fit * 100) / 100), x: 50, y: 50 };
  } else if (preset === 'center') {
    // 🌟 1.0x 전체 중앙
    currentCrop = { scale: 1.0, x: 50, y: 50 };
  } else if (preset === 'face') {
    // 👤 인물 얼굴 / 머리 부분 (상단 10% 포커스)
    currentCrop = { scale: 1.2, x: 50, y: 10 };
  } else if (preset === 'upper') {
    // ⚔️ 상반신 / 가슴 무기 (상단 35% 포커스)
    currentCrop = { scale: 1.0, x: 50, y: 35 };
  } else if (preset === 'lower') {
    // 🦵 하반신 / 발 / 마법진 (하단 85% 포커스)
    currentCrop = { scale: 1.0, x: 85, y: 85 };
  } else if (preset === 'zoom') {
    // 🔍 역동적 초근접 줌
    currentCrop = { scale: 1.8, x: 50, y: 25 };
  }
  syncInputsFromCurrentCrop();
  updateCropPreview();
}

export function updateCropPreview() {
  if (!activeCroppingCard) return;

  // 1. 실시간 미리보기 3D 카드 렌더링
  const previewBox = document.getElementById('crop-card-preview-box');
  if (previewBox) {
    previewBox.innerHTML = '';
    const tempCard = {
      ...activeCroppingCard,
      crop: { ...currentCrop }
    };
    const cardEl = createCardElement(tempCard, null, false);
    previewBox.appendChild(cardEl);
  }

  // 2. 대형 뷰어 내의 가이드 프레임 — 카드 프레임에 **실제로 보이는** 원본 영역을 그린다.
  //    뷰어는 원본 전체를 object-contain으로 보여주므로(레터박스), 원본 분수 → 표시 사각형 → 컨테이너 % 로 옮긴다.
  const viewportBox = document.getElementById('crop-viewport-box');
  const fullImg = document.getElementById('crop-full-art-img');
  const container = document.getElementById('crop-viewer-container');
  if (viewportBox && fullImg && container) {
    const iw = fullImg.naturalWidth || 1, ih = fullImg.naturalHeight || 1;
    const cw = container.clientWidth || 1, ch = container.clientHeight || 1;
    const c = Math.min(cw / iw, ch / ih);                     // contain 배율
    const dw = iw * c, dh = ih * c;                           // 표시된 원본 크기
    const dx = (cw - dw) / 2, dy = (ch - dh) / 2;             // 레터박스 여백
    const { fw, fh } = measureFrame();                         // 미리보기 카드의 실제 프레임 안쪽 크기
    const r = visibleRegionOnImage(iw, ih, currentCrop, fw, fh);
    // 원본 밖으로 나간 부분(scale < 1의 여백)은 잘라서 그린다
    const x0 = Math.max(0, r.x), y0 = Math.max(0, r.y);
    const x1 = Math.min(1, r.x + r.w), y1 = Math.min(1, r.y + r.h);
    viewportBox.style.left = `${((dx + x0 * dw) / cw) * 100}%`;
    viewportBox.style.top = `${((dy + y0 * dh) / ch) * 100}%`;
    viewportBox.style.width = `${(((x1 - x0) * dw) / cw) * 100}%`;
    viewportBox.style.height = `${(((y1 - y0) * dh) / ch) * 100}%`;
  }
}

// 🏷️ 1. 카드 콘셉트에 맞게 Danbooru 태그 자동 재작성 (리롤)
export async function rerollCardPromptAndTags() {
  if (!activeCroppingCard) return;

  const concept = activeCroppingCard.name || '판타지 영웅';
  const element = activeCroppingCard.element || 'fire';
  const cardType = activeCroppingCard.cardType || 'unit';

  // 🐛 "다시 생성을 눌러도 항상 같은 것만 나온다" — extractCoreSeedsFromConcept는 규칙 기반이라 **결정론적**이다.
  //    같은 이름·속성이면 늘 같은 태그가 나왔다. 시드는 그대로 두고 SLM(TIPO)이 매번 다르게 확장한 16태그를 준다.
  //    SLM이 없으면 규칙 기반이라 예전처럼 같은 결과가 나온다 (DECISIONS #100).
  const seeds = extractCoreSeedsFromConcept(concept, element, cardType);
  let newPrompt = seeds;
  let newNegative = '';
  try {
    const d = await expandTagsDetailed(seeds, element, cardType, 16);
    if (d && d.prompt) newPrompt = d.prompt;
    // 🐛 SLM이 낸 **부정 태그를 버리고 있었다.** SLM은 `monochrome`·`sketch`처럼 이 카드에서
    //    빼야 할 것을 간헐적으로 내는데(실측: 3회 중 1~2회), 그걸 긍정만 받아 쓰고 흘렸다.
    if (d && d.negative) newNegative = d.negative;
  } catch (e) { /* 규칙 기반 시드로 폴백 */ }
  activeCroppingCard.prompt = newPrompt;

  // 🎲 "태그 재작성" — 두 칸을 **모두** 채운다. 그리고 모드를 `verbatim`으로 바꾼다:
  //    🐛 예전에는 재작성으로 16태그를 넣어 놓고 생성 버튼이 그것을 **다시 확장**해(기본 모드가
  //       augment) 유저가 방금 고른 태그가 또 바뀌었다 — "재작성했는데 생성하면 또 달라진다"(유저 지적).
  //       재작성의 결과물은 이미 완성된 태그 묶음이므로 **적힌 대로** 보내는 것이 맞다.
  //       더 확장하고 싶으면 유저가 '기획으로 출력'을 직접 누르면 된다.
  const promptHost = document.getElementById('crop-prompt-editor');
  if (promptHost) {
    writeUsedPrompt(promptHost, { positive: newPrompt, negative: newNegative }, 'crop-ipe');
    const verb = promptHost.querySelector('[data-mode="verbatim"]');
    if (verb) verb.click();
  }

  audio.playMagic();
}

// 🎨 2. NovelAI V4.5로 카드 이미지 실시간 재생성 (리롤)
export async function rerollCardImageAI(isMock = false) {
  if (!activeCroppingCard) return;

  // 🖼️ 편집기의 명세가 곧 요청이다 (DECISIONS #120). 비어 있으면 카드 이름으로 시드를 만들어
  //    TIPO가 채우게 한다 — 칸을 미리 채우지 않으므로 그 폴백이 여기 있어야 한다.
  const promptHost = document.getElementById('crop-prompt-editor');
  const spec = promptHost ? readPromptEditor(promptHost, 'crop-ipe') : readPromptSpec(activeCroppingCard);
  const userPrompt = spec.positive || activeCroppingCard.prompt || '';
  const element = activeCroppingCard.element || 'fire';
  const cardType = activeCroppingCard.cardType || 'unit';

  const loadingEl = document.getElementById('crop-reroll-loading');
  const loadingText = document.getElementById('crop-reroll-loading-text');

  const resSelect = document.getElementById('crop-resolution-select');
  const chosenRes = (resSelect && resSelect.value) ? resSelect.value : (state.settings.resolution || 'square-normal');

  if (isMock || !state.settings.apiKey) {
    if (!isMock && !state.settings.apiKey) {
      alert(`NovelAI API Key가 설정되지 않아 고품질 모의 일러스트로 리롤합니다. (선택 비율: ${chosenRes})`);
    }
    const pool = MOCK_ELEMENT_ARTS[element] || MOCK_ELEMENT_ARTS.fire;
    const nextMock = pool[Math.floor(Math.random() * pool.length)];
    
    // 🖼️ 지금 모드의 변형에 쓴다 — 팩을 켠 채 뽑으면 성인용이 채워진다 (DECISIONS #143)
    writeArt(activeCroppingCard, activeArtVariant(),
      { imageUrl: nextMock, promptSpec: spec, prompt: userPrompt });   // 목업이어도 유저 명세는 남긴다
    activeCroppingCard.resolution = chosenRes;
    await applyUpdatedCardArt(activeCroppingCard);
    audio.playSlash();
    return;
  }

  if (loadingEl) loadingEl.classList.remove('hidden');
  // 💰 레퍼런스를 실으면 더 이상 0 Anlas가 아니다 — 진행 중에도 그렇게 적는다 (규칙 189)
  const refWillLoad = !!state.settings.useReferenceImage
    && supportsPreciseReference(state.settings.model || 'nai-diffusion-4-5-full')
    && referenceSourceFor(activeCroppingCard).startsWith('data:image');
  if (loadingText) loadingText.innerText =
    `NovelAI V4.5로 새 일러스트 연성 중... (${chosenRes} · ${refWillLoad ? '+5 Anlas · 🎯 레퍼런스' : '0 Anlas'})`;

  try {
    const rawImage = await generateNovelAIImage({
      prompt: userPrompt,
      promptSpec: spec,
      element: element,
      cardType: cardType,
      resolution: chosenRes,
      // 🎯 Precise Reference — 유저가 켰을 때만. 생성당 +5 Anlas다 (DECISIONS #145).
      //    기준은 **기본용 그림**이라, 성인·사이클 그림이 그 인물을 따라간다.
      //    Fidelity 반전은 ai-service가 전송 직전에 한 번만 한다 — 여기서는 화면 값 그대로 넘긴다.
      reference: {
        enabled: !!state.settings.useReferenceImage,
        imageUrl: referenceSourceFor(activeCroppingCard),
        strength: state.settings.referenceStrength,
        fidelity: state.settings.referenceFidelity,
        refType: currentRefType()
      },
      // 🖼️ 진짜 보낸 프롬프트를 칸과 카드에 되쓴다 — 칸이 기록이 되는 지점 (DECISIONS #120)
      onResolved: (used) => {
        const nextSpec = recordUsedPrompt(spec, used);
        writeArt(activeCroppingCard, activeArtVariant(),
          { promptSpec: nextSpec, prompt: nextSpec.positive });
        if (promptHost) writeUsedPrompt(promptHost, used, 'crop-ipe');
      }
    });

    const optimized = await optimizeCardImage(rawImage);
    writeArt(activeCroppingCard, activeArtVariant(), { imageUrl: optimized, prompt: userPrompt });
    activeCroppingCard.resolution = chosenRes;

    await applyUpdatedCardArt(activeCroppingCard);
    renderCropFinalPrompt();
    audio.playVictory();
  } catch (err) {
    console.error('이미지 리롤 실패:', err);
    alert(`이미지 리롤 중 오류가 발생했습니다:\n${err.message}`);
  } finally {
    if (loadingEl) loadingEl.classList.add('hidden');
  }
}

/** 🖼️ 방금 NovelAI에 실제로 보낸 프롬프트를 모달에 보여준다 (태그 칸은 시드일 뿐이다) */
function renderCropFinalPrompt() {
  const req = getLastImageRequest();
  const box = document.getElementById('crop-final-prompt');
  if (!box) return;
  if (!req) { box.classList.add('hidden'); return; }
  box.textContent = `${req.width}×${req.height} · seed ${req.seed} · ${req.prompt.split(',').length}태그\n${req.prompt}\n— 네거티브: ${req.negative}`;
  box.classList.remove('hidden');
}

/**
 * ⚙️ **카드의 정체 축**을 채운다 — 등급·속성·타입·소속 + 스탯·코스트 (DECISIONS #244).
 *
 * 유저 요청: *"크롭 모달에서 효과를 제외한 카드의 모든 걸 바꿀 수 있게 해줘."*
 *
 * ⚠️ option을 `index.html`에 손으로 적지 않는다 — 표에 항목을 더해도 못 고르는 죽은 UI가
 *    된다 (규칙 92·168·285). 여기서 `RARITY_STYLE`·`ELEMENT_CONFIG`·`CARD_TYPES`·
 *    `state.archetypesList`를 읽어 채운다.
 * ⚠️ 이 축들은 **성능에 영향이 있다** — 저장할 때 `sanitizeAndClampCardData`를 다시 태우고
 *    무엇이 바뀌었는지 알린다 (규칙 162 · 종족·성별에서 이미 쓴 처방).
 */
function fillIdentitySelects(card) {
  const fill = (id, head, entries, cur) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.innerHTML = `<option value="">${head}</option>`
      + entries.map(([k, label]) => `<option value="${escapeHtml(k)}">${escapeHtml(label)}</option>`).join('');
    el.value = [...el.options].some(o => o.value === cur) ? cur : '';
  };
  fill('crop-card-rarity-input', '⭐ 등급',
    Object.entries(RARITY_STYLE).map(([k, s]) => [k, `⭐ ${s.name}`]), card.rarity || '');
  fill('crop-card-element-input', '🎨 속성',
    Object.entries(ELEMENT_CONFIG).map(([k, e]) => [k, `${e.icon} ${e.name}`]), card.element || '');
  fill('crop-card-type-input', '🃏 카드 타입',
    Object.entries(CARD_TYPES).map(([k, t]) => [k, `${t.icon} ${t.name}`]), card.cardType || 'unit');
  // ⚜️ 소속 — 빈 값은 **범용**이다 (소속 없음). 판정 권위는 `themeId`다 (금지사항 7b).
  fill('crop-card-theme-input', '🌐 범용 (소속 없음)',
    (state.archetypesList || []).map(a => [a.id, `${a.icon || '⚜️'} ${a.name}`]), card.themeId || '');

  const num = (id, v) => { const el = document.getElementById(id); if (el) el.value = Number.isFinite(v) ? v : 0; };
  num('crop-card-cost-input', parseInt(card.cost) || 0);
  num('crop-card-attack-input', parseInt(card.attack) || 0);
  num('crop-card-defense-input', parseInt(card.defense) || 0);
  num('crop-card-hp-input', parseInt(card.hp) || 0);

  const hint = document.getElementById('crop-card-identity-hint');
  if (hint) {
    const caps = RARITY_BALANCE_CAPS[card.rarity] || RARITY_BALANCE_CAPS.common;
    // 🧱 건축물의 수비 칸은 **방어막**이다 (DECISIONS #245) — 같은 필드인데 뜻이 달라서,
    //    라벨을 그대로 두면 유저가 소환수의 피격당 경감으로 읽는다.
    const 방어라벨 = (card.cardType === 'structure') ? '방어막' : '수비';
    // 📊 상한을 **미리** 보여 준다 — 저장하고 나서야 깎이면 "왜 바뀌었지"가 된다 (규칙 71)
    hint.innerText = `${(card.rarity || 'common').toUpperCase()} 상한 — 코스트 ${caps.costRange.join('~')}`
      + ` · 공격 ${caps.atkRange.join('~')} · ${방어라벨} ${caps.defRange.join('~')} · 체력 ${caps.hpRange.join('~')}`
      + ' (넘으면 저장할 때 맞춰집니다. 예산이 마지막 말을 합니다)';
  }
}

/** ✏️ 크롭 모달의 이름·영문 제목·플레이버 입력을 카드에 반영한다 — 성능과 무관한 항목만 (DECISIONS #100) */
function readCardInfoEdits(card) {
  const v = (id) => { const el = document.getElementById(id); return el ? el.value.trim() : null; };
  const name = v('crop-card-name-input');
  const title = v('crop-card-title-input');
  const flavor = v('crop-card-flavor-input');
  const changes = {};
  if (name && name !== card.name) changes.name = name;
  if (title !== null && title !== (card.title || '')) changes.title = title;
  // ⚔️ 효과명 — 비우면 안 바꾼다(빈 이름표는 카드에 ⚔️만 남긴다). 잠긴 칸(바닐라)은 읽지 않는다
  const skillNameEl = document.getElementById('crop-card-skill-name-input');
  if (skillNameEl && !skillNameEl.disabled) {
    const skillName = skillNameEl.value.trim();
    if (skillName && skillName !== readSkillName(card)) changes.skillName = skillName;
  }
  const curFlavor = (card.skill && card.skill.flavorText) || '';
  if (flavor !== null && flavor !== curFlavor) changes.flavorText = flavor;

  // 🧬 종족·역할 — LLM이 틀리게 넣는 일이 있어 유저가 바로잡을 수 있게 열었다 (DECISIONS #131).
  //    빈 값은 "지정 없음"이다: 종족 없음 / 역할은 종족 기본값.
  const race = v('crop-card-race-input');
  const curRace = readRaces(card)[0] || '';
  if (race !== null && race !== curRace) changes.races = race ? [race] : [];

  // ⚥ 성별 — 종족과도 기생과도 별개 축이다 (DECISIONS #140). 빈 값은 "컨셉에서 추론".
  const sexEl = document.getElementById('crop-card-sex-input');
  const sex = sexEl ? String(sexEl.value || '').trim() : null;
  if (sex !== null && sex !== (card.sex || '')) changes.sex = sex || undefined;

  const immuneEl = document.getElementById('crop-card-host-immune');
  if (immuneEl && !!immuneEl.checked !== (card.hostImmune === true)) {
    changes.hostImmune = immuneEl.checked ? true : undefined;
  }

  // ⚙️ 정체 축 (DECISIONS #244) — 등급·속성·타입·소속. 빈 값은 "안 바꾼다"가 아니라
  //    소속에서만 **범용**을 뜻한다(셀렉트의 첫 항목이 곧 그 값이다).
  const one = (id, cur, { blankMeans = null } = {}) => {
    const el = document.getElementById(id);
    if (!el) return;
    const val = String(el.value || '').trim();
    if (!val && blankMeans === null) return;      // 비울 수 없는 축(등급·속성·타입)은 무시
    const next = val || blankMeans;
    return next !== (cur || blankMeans) ? next : undefined;
  };
  const rarity = one('crop-card-rarity-input', card.rarity);
  if (rarity !== undefined) changes.rarity = rarity;
  const element = one('crop-card-element-input', card.element);
  if (element !== undefined) changes.element = element;
  const cardType = one('crop-card-type-input', card.cardType || 'unit');
  if (cardType !== undefined) changes.cardType = cardType;
  // ⚜️ 소속은 **비울 수 있다** — 빈 값 = 범용(소속 없음)
  const themeEl = document.getElementById('crop-card-theme-input');
  if (themeEl) {
    const tid = String(themeEl.value || '').trim();
    if (tid !== (card.themeId || '')) changes.themeId = tid;
  }

  // 📊 스탯·코스트 — 등급 상한 안에서만 살아남는다. 예산이 마지막 말을 한다(규칙 34·91).
  const n = (id, cur) => {
    const el = document.getElementById(id);
    if (!el || el.value === '') return undefined;
    const num = parseInt(el.value, 10);
    if (!Number.isFinite(num) || num < 0) return undefined;
    return num !== (parseInt(cur) || 0) ? num : undefined;
  };
  for (const [key, id] of [['cost', 'crop-card-cost-input'], ['attack', 'crop-card-attack-input'],
                           ['defense', 'crop-card-defense-input'], ['hp', 'crop-card-hp-input']]) {
    const v2 = n(id, card[key]);
    if (v2 !== undefined) changes[key] = v2;
  }
  return changes;
}

/** ⚙️ 정체·스탯을 바꿨는가 — 바꿨으면 저장할 때 정산을 다시 태운다 (규칙 162 · DECISIONS #244) */
const IDENTITY_FIELDS = ['rarity', 'element', 'cardType', 'themeId', 'cost', 'attack', 'defense', 'hp'];
function touchesBalance(changes) {
  return ['races', 'sex', 'hostImmune', ...IDENTITY_FIELDS]
    .some(f => Object.prototype.hasOwnProperty.call(changes, f));
}

function applyCardInfoEdits(card, changes) {
  // ✏️ **고쳤다는 사실**을 카드에 남긴다. 이게 없으면 기본 카드 마이그레이션이 v1 문구로
  //    추측할 수밖에 없고, 표가 없는 종족·역할·플레이버는 조용히 초기화된다 (DECISIONS #138).
  markUserEdits(card, changes);
  // 🗃️ 보관함 중복 판정이 이름을 쓰므로 **개명 전 이름**을 남긴다 — 안 남기면 팩에서 같은
  //    카드가 원래 이름으로 한 장 더 들어온다 (DECISIONS #139).
  if (changes.name) rememberOriginalName(card, changes.name);
  if (changes.name) card.name = changes.name;
  if (changes.title !== undefined) card.title = changes.title;
  if (changes.skillName) writeSkillName(card, changes.skillName);   // ⚔️ skill·skills[0] 함께 (규칙 62)
  if (changes.flavorText !== undefined) {
    if (card.skill) card.skill.flavorText = changes.flavorText;
    if (Array.isArray(card.skills) && card.skills[0]) card.skills[0].flavorText = changes.flavorText;
  }
  if (changes.races !== undefined) {
    card.races = changes.races.slice();
    delete card.race;             // LLM이 쓰던 단수 필드가 남아 있으면 readRaces가 그걸 먼저 본다
  }
  if (Object.prototype.hasOwnProperty.call(changes, 'sex')) {
    if (changes.sex) card.sex = changes.sex;
    else delete card.sex;         // 비우면 컨셉 추론으로 되돌린다
  }
  if (Object.prototype.hasOwnProperty.call(changes, 'hostImmune')) {
    if (changes.hostImmune) card.hostImmune = true;
    else delete card.hostImmune;
  }

  // ⚙️ 정체 축 (DECISIONS #244). 수치는 그대로 넣고 **정산이 상한에 맞춘다** —
  //    여기서 미리 깎으면 정산과 두 곳에서 같은 일을 하게 된다 (규칙 26).
  for (const f of ['rarity', 'element', 'cardType', 'cost', 'attack', 'defense', 'hp']) {
    if (Object.prototype.hasOwnProperty.call(changes, f)) card[f] = changes[f];
  }
  // ⚜️ 소속은 셋이 한 묶음이다 — id만 바꾸면 화면(이름)과 규칙(id)이 갈린다 (규칙 206·#17)
  if (Object.prototype.hasOwnProperty.call(changes, 'themeId')) {
    const t = (state.archetypesList || []).find(a => a.id === changes.themeId);
    if (t) {
      card.themeId = t.id;
      card.themeName = t.name;
      card.themeKeyword = readThemeKeywords(t)[0] || t.keyword || '';
    } else {
      delete card.themeId; delete card.themeName; delete card.themeKeyword;   // 🌐 범용
    }
  }
}

/**
 * 🧬 종족·역할 셀렉트를 **테이블에서** 채운다 (index.html에 박아 두지 않는다 — 팩이 이름을
 * 바꾸면 화면이 따라가야 한다, DECISIONS #106). 카드의 현재 값을 골라 둔다.
 */
function fillRaceRoleSelects(card) {
  const fill = (id, head, entries, cur) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.innerHTML = `<option value="">${head}</option>` +
      entries.map(([k, spec]) => `<option value="${k}">${spec.icon} ${escapeHtml(spec.name)}</option>`).join('');
    el.value = [...el.options].some(o => o.value === cur) ? cur : '';
  };
  // 🏞️ 건축물은 필드·배경이라 종족이 없다 (DECISIONS #172). 고를 수 있게 두면
  //    저장할 때 sanitize가 조용히 떼어 내 **죽은 UI**가 된다 (규칙 92).
  const canRace = canHaveRaces(card.cardType || 'unit');
  fill('crop-card-race-input', canRace ? '🚫 종족 없음' : '🏞️ 필드는 종족 없음',
    canRace ? Object.entries(RACE_CONFIG) : [], canRace ? (readRaces(card)[0] || '') : '');
  const raceEl = document.getElementById('crop-card-race-input');
  if (raceEl) raceEl.disabled = !canRace;
  // ⚥ 성별 — 기생과 **다른 축**이다 (DECISIONS #140). 비우면 컨셉에서 추론한다.
  fill('crop-card-sex-input', '🎲 컨셉에서 추론', Object.entries(CARD_SEXES), card.sex || '');
  fillIdentitySelects(card);
  const immune = document.getElementById('crop-card-host-immune');
  if (immune) immune.checked = card.hostImmune === true;
  paintCycleInfo(card);
  paintRaceRoleWarning(card);
  ['crop-card-race-input', 'crop-card-sex-input', 'crop-card-host-immune'].forEach(id => {
    const el = document.getElementById(id);
    if (el && !el.dataset.warnBound) {
      el.dataset.warnBound = '1';
      el.addEventListener('change', () => paintRaceRoleWarning(activeCroppingCard));
    }
  });
}

/**
 * 🦠 기생 축은 **읽기 전용 안내**다 — 매개는 효과에서, 숙주는 성별에서 파생되므로
 *    따로 고를 것이 없다. 유저가 무엇을 보고 있는지는 알려 준다.
 */
function paintCycleInfo(card) {
  const el = document.getElementById('crop-card-cycle-info');
  if (!el) return;
  const probe = { ...card, sex: sexSelectValue() || card.sex, hostImmune: immuneChecked() };
  // 두 축은 상충하지 않는다 — 옮기면서 걸릴 수도 있다 (#141)
  const host = canHostCycle(probe, 'parasite') ? '걸릴 수 있음(숙주)' : '걸리지 않음';
  const vector = canSeedCycle(probe, null) ? '옮길 수 있음(사이클 효과 보유)' : '옮기지 못함';
  el.innerText = `🦠 기생 — 받는 쪽: ${host} / 옮기는 쪽: ${vector}`;
}

function sexSelectValue() {
  const el = document.getElementById('crop-card-sex-input');
  return el ? String(el.value || '').trim() : '';
}

function immuneChecked() {
  const el = document.getElementById('crop-card-host-immune');
  return !!(el && el.checked);
}

/**
 * ⚠️ 역할을 바꾸면 카드의 사이클 효과가 **정산에서 떼일 수 있다** (규칙 119 — 걸 수 없는 카드는
 * 효과를 들고 다니지 않는다). 저장 전에 미리 알려 준다 — 조용히 사라지면 원인을 찾기 어렵다.
 */
function paintRaceRoleWarning(card) {
  const box = document.getElementById('crop-card-race-warn');
  if (!box || !card) return;
  const skill = (card.skills && card.skills[0]) || card.skill || {};
  const st = skill.statusEffect;
  const type = st && st.type && st.type !== 'none' ? st.type : null;
  if (!type || !CYCLE_STATUSES.has(type)) { box.classList.add('hidden'); return; }

  const raceSel = document.getElementById('crop-card-race-input');
  const probe = { ...card, sex: sexSelectValue() || card.sex, hostImmune: immuneChecked(),
                  races: (raceSel && raceSel.value) ? [raceSel.value] : [] };
  delete probe.race;
  // 🌾 이로운 사이클(공생)은 **스스로 품는** 것이라 숙주가 될 수 있어야 한다.
  //    해로운 사이클은 몸을 보지 않는다 — 기계도 포자를 뿌린다 (#141).
  const ok = BENEFICIAL_STATUSES.has(type) ? canHostCycle(probe, type) : gateFor(type).canSeed(probe);
  paintCycleInfo(probe);
  if (ok) { box.classList.add('hidden'); return; }
  const stName = (STATUS_EFFECTS[type] && STATUS_EFFECTS[type].name) || type;
  box.textContent = `⚠️ 숙주가 될 수 없는 몸으로 저장하면 [${stName}] 효과가 정산에서 떼입니다 (스스로 품는 효과입니다).`;
  box.classList.remove('hidden');
}

// ============================================================
// 🖼️ 내 이미지 올리기 (DECISIONS #144)
// ------------------------------------------------------------
// 생성이 실패하거나(오프라인·API 키 없음·검열) 결과가 마음에 안 들 때의 **탈출구**다.
// 지금까지는 다시 뽑는 것 말고는 방법이 없었다 — 유저 제안으로 열었다.
//
// 올린 그림은 **지금 보고 있는 변형**(기본/성인)에 저장된다. 최적화 경로는 생성 그림과
// 같은 것을 쓴다(`optimizeCardImage`) — 원본 그대로 두면 base64가 저장소를 터뜨린다.
// ============================================================

// ============================================================
// 🎯 Precise Reference 토글 (DECISIONS #145)
// ------------------------------------------------------------
// 사이클(임신) 단계마다 인물이 달라지는 문제를 붙잡는다. 바이브 트랜스퍼도 img2img도 아니다 —
// 인물의 **정체만** 가져오고 구도·자세는 프롬프트가 정하므로, "같은 캐릭터의 다음 장면"이 된다.
// 기본 꺼짐이고(+5 Anlas), 종류·Strength·Fidelity는 설정에 남겨 다음에 열 때도 기억한다.
// ============================================================

/** 레퍼런스로 쓸 그림 — **기본용**이 기준이다. 성인/사이클 그림이 그 인물을 따라가야 한다. */
export function referenceSourceFor(card) {
  if (!card) return '';
  const base = readArt(card, 'base').imageUrl || '';
  // 외부 URL(기본 카드의 스톡 이미지)은 못 싣는다 — buildReferenceParams가 걸러 주지만 안내를 위해 여기서도 본다
  return base;
}

export function onReferenceToggle(on) {
  state.settings.useReferenceImage = !!on;
  saveSettingsToStorage();
  paintReferenceNote();
}

/** Strength — 레퍼런스를 얼마나 따를 것인가. */
export function onReferenceStrengthChange(v) {
  state.settings.referenceStrength = clampSetting(v, PRECISE_REF_DEFAULTS.strength);
  saveSettingsToStorage();
  const out = document.getElementById('crop-reference-strength-val');
  if (out) out.innerText = state.settings.referenceStrength.toFixed(2);
}

/** Fidelity — 얼마나 엄격하게 붙잡을 것인가. 반전은 **전송 직전**에 한 번만 한다. */
export function onReferenceFidelityChange(v) {
  state.settings.referenceFidelity = clampSetting(v, PRECISE_REF_DEFAULTS.fidelity);
  saveSettingsToStorage();
  const out = document.getElementById('crop-reference-fidelity-val');
  if (out) out.innerText = state.settings.referenceFidelity.toFixed(2);
}

export function onReferenceTypeChange(v) {
  state.settings.referenceType = PRECISE_REF_TYPES[v] ? v : PRECISE_REF_DEFAULTS.refType;
  saveSettingsToStorage();
  paintReferenceNote();
}

const clampSetting = (v, fallback) => {
  const n = Number.isFinite(parseFloat(v)) ? parseFloat(v) : fallback;
  return Math.max(0, Math.min(1, n));
};
const settingOr = (v, fallback) => (Number.isFinite(parseFloat(v)) ? parseFloat(v) : fallback);
/** 지금 고른 레퍼런스 종류. 모르는 값이 저장돼 있어도 기본값으로 떨어진다. */
function currentRefType() {
  const t = state.settings.referenceType;
  return PRECISE_REF_TYPES[t] ? t : PRECISE_REF_DEFAULTS.refType;
}

function paintReferenceNote() {
  const box = document.getElementById('crop-reference-note');
  const chk = document.getElementById('crop-use-reference');
  const row = document.getElementById('crop-reference-strength-row');
  const on = !!state.settings.useReferenceImage;
  if (chk) chk.checked = on;
  if (row) row.classList.toggle('hidden', !on);

  // 셀렉트는 표에서 채운다 — 종류를 추가하면 화면이 저절로 따라온다 (규칙 26)
  const sel = document.getElementById('crop-reference-type');
  const kind = currentRefType();
  if (sel) {
    if (sel.options.length !== Object.keys(PRECISE_REF_TYPES).length) {
      sel.innerHTML = Object.entries(PRECISE_REF_TYPES)
        .map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('');
    }
    sel.value = kind;
  }
  const hint = document.getElementById('crop-reference-type-hint');
  if (hint) hint.innerText = PRECISE_REF_TYPES[kind].hint;

  const paintSlider = (id, val) => {
    const s = document.getElementById(id);
    const o = document.getElementById(`${id}-val`);
    if (s) s.value = String(val);
    if (o) o.innerText = val.toFixed(2);
  };
  paintSlider('crop-reference-strength', settingOr(state.settings.referenceStrength, PRECISE_REF_DEFAULTS.strength));
  paintSlider('crop-reference-fidelity', settingOr(state.settings.referenceFidelity, PRECISE_REF_DEFAULTS.fidelity));

  if (!box) return;
  if (!on) { box.innerText = ''; return; }
  // 세 가지가 다 맞아야 실린다 — 못 실릴 이유를 **미리** 알린다 (규칙 189)
  const src = referenceSourceFor(activeCroppingCard);
  const model = state.settings.model || 'nai-diffusion-4-5-full';
  if (!supportsPreciseReference(model)) {
    box.innerText = `⚠️ Precise Reference는 V4.5 전용입니다 — 지금 모델(${model})에는 실리지 않습니다.`;
  } else if (!src.startsWith('data:image')) {
    box.innerText = '⚠️ 기본용 그림이 외부 링크(스톡 이미지)라 실을 수 없습니다 — 먼저 기본용을 뽑거나 올려 주세요.';
  } else {
    box.innerText = '✅ 기본용 그림을 레퍼런스로 싣습니다. 생성 1회당 +5 Anlas가 듭니다.';
  }
}

/** 브라우저가 멈추지 않는 선. 최적화가 800px로 줄이지만 **읽기 전에** 걸러야 한다. */
export const MAX_UPLOAD_BYTES = 12 * 1024 * 1024;

/**
 * 올린 파일이 쓸 만한가. **순수 함수**라 하네스가 파일 없이 검사한다.
 * @returns {{ok:boolean, reason?:string}}
 */
export function validateUploadedArt(file) {
  if (!file) return { ok: false, reason: '파일이 선택되지 않았습니다.' };
  if (!String(file.type || '').startsWith('image/')) {
    return { ok: false, reason: `이미지 파일이 아닙니다 (${file.type || '알 수 없음'}).` };
  }
  if ((file.size || 0) > MAX_UPLOAD_BYTES) {
    const mb = (MAX_UPLOAD_BYTES / 1024 / 1024).toFixed(0);
    return { ok: false, reason: `파일이 너무 큽니다 (최대 ${mb}MB). 줄여서 다시 올려 주세요.` };
  }
  return { ok: true };
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result || ''));
    fr.onerror = () => reject(new Error('파일을 읽지 못했습니다.'));
    fr.readAsDataURL(file);
  });
}

/** 파일 입력의 onchange 핸들러 */
export async function uploadCardArt(input) {
  const file = input && input.files && input.files[0];
  const label = document.getElementById('crop-upload-label');
  const setLabel = (t) => { if (label) label.innerText = t; };
  if (input) input.value = '';   // 같은 파일을 다시 골라도 onchange가 뜨게

  const gate = validateUploadedArt(file);
  if (!gate.ok) { alert(`🖼️ ${gate.reason}`); return; }
  if (!activeCroppingCard) return;

  setLabel('🖼️ 불러오는 중...');
  try {
    const raw = await readFileAsDataUrl(file);
    const optimized = await optimizeCardImage(raw);
    // 올린 그림은 **크롭을 기본값으로** 되돌린다 — 남의 그림에 이전 크롭을 씌우면 어긋난다 (#143)
    writeArt(activeCroppingCard, activeArtVariant(), { imageUrl: optimized, crop: { ...DEFAULT_CROP } });
    currentCrop = { ...DEFAULT_CROP };
    syncInputsFromCurrentCrop();
    await applyUpdatedCardArt(activeCroppingCard);
    audio.playVictory();
    setLabel(`🖼️ 올렸습니다 (${describeActiveVariant()}용)`);
    setTimeout(() => setLabel('🖼️ 내 이미지 올리기'), 2500);
  } catch (e) {
    console.warn('[Upload] 실패:', e);
    alert(`🖼️ 이미지를 불러오지 못했습니다: ${e.message}`);
    setLabel('🖼️ 내 이미지 올리기');
  }
}

// 🖼️ 업데이트된 카드 이미지 적용 및 저장 헬퍼
async function applyUpdatedCardArt(card) {
  // 1. 대형 뷰어 및 미리보기 업데이트
  const fullImg = document.getElementById('crop-full-art-img');
  if (fullImg) fullImg.src = cardImage(card);

  // 2. cardsCollection 동기화
  const targetCard = state.cardsCollection.find(c => c.id === card.id);
  if (targetCard) {
    // 🖼️ 방금 뽑은 **그 변형**만 옮긴다 — 반대쪽 모드의 그림을 덮으면 안 된다 (#143)
    writeArt(targetCard, activeArtVariant(), readArt(card, activeArtVariant()));
  }

  // 3. IndexedDB & localStorage 저장
  await saveCardsToStorage();
  await saveActiveDeckToStorage();

  // 4. UI 및 프리뷰 리렌더링
  updateCropPreview();
  if (window._renderGrimoire) window._renderGrimoire();
  if (window._renderBattleUI) window._renderBattleUI();
}

// 🖱️ 인터랙티브 드래그 및 클릭 핸들러 (대형 이미지 영역에서 클릭 또는 드래그로 즉시 위치 조절)
export function initCropperDragEvents() {
  const container = document.getElementById('crop-viewer-container');
  if (!container) return;

  function updatePositionFromEvent(e) {
    const rect = container.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const clickY = e.clientY - rect.top;

    // 클릭한 원본 위치가 **프레임 중앙**에 오게 한다 (컨테이너 % 를 그대로 object-position에 넣던 옛 방식은
    // 레터박스·scale을 무시해 클릭한 곳과 보이는 곳이 어긋났다)
    const fullImg = document.getElementById('crop-full-art-img');
    const iw = (fullImg && fullImg.naturalWidth) || 1, ih = (fullImg && fullImg.naturalHeight) || 1;
    const c = Math.min(rect.width / iw, rect.height / ih);
    const dw = iw * c, dh = ih * c, dx = (rect.width - dw) / 2, dy = (rect.height - dh) / 2;
    const cx = Math.max(0, Math.min(1, (clickX - dx) / dw));
    const cy = Math.max(0, Math.min(1, (clickY - dy) / dh));
    const { fw, fh } = measureFrame();
    const pos = positionForCenter(iw, ih, currentCrop, cx, cy, fw, fh);
    currentCrop.x = pos.x;
    currentCrop.y = pos.y;

    syncInputsFromCurrentCrop();
    updateCropPreview();
  }

  container.addEventListener('mousedown', (e) => {
    isDragging = true;
    updatePositionFromEvent(e);
  });

  window.addEventListener('mousemove', (e) => {
    if (!isDragging) return;
    updatePositionFromEvent(e);
  });

  window.addEventListener('mouseup', () => {
    if (isDragging) {
      isDragging = false;
    }
  });

  // 휠로 줌 조절 (0.4x ~ 3.0x 지원)
  container.addEventListener('wheel', (e) => {
    e.preventDefault();
    const zoomDelta = e.deltaY > 0 ? -0.05 : 0.05;
    currentCrop.scale = Math.max(0.4, Math.min(3.0, parseFloat((currentCrop.scale + zoomDelta).toFixed(2))));
    syncInputsFromCurrentCrop();
    updateCropPreview();
  }, { passive: false });
}

export async function saveCardCropSettings() {
  if (!activeCroppingCard) return;

  // 🖼️ 편집기의 명세를 카드에 저장한다 — 다음에 열면 그대로 뜬다 (DECISIONS #120)
  const promptHost = document.getElementById('crop-prompt-editor');
  if (promptHost) {
    const spec = readPromptEditor(promptHost, 'crop-ipe');
    writeArt(activeCroppingCard, activeArtVariant(),
      { promptSpec: spec, prompt: spec.positive || undefined });
  }

  // ✏️ 이름·영문 제목·플레이버 — 성능(수치·효과·코스트)은 여기서 안 건드린다
  const infoChanges = readCardInfoEdits(activeCroppingCard);
  applyCardInfoEdits(activeCroppingCard, infoChanges);

  // 🖼️ 크롭·프롬프트는 **지금 편집 중인 변형**에 저장한다 (DECISIONS #143).
  //    ⚠️ 크롭을 평면 필드에 쓰면 성인 그림의 크롭이 기본 그림에 씌워져 화면이 어긋난다.
  const variant = activeArtVariant();
  const artPatch = { crop: { ...currentCrop } };
  const editedArt = readArt(activeCroppingCard, variant);
  if (editedArt.imageUrl) artPatch.imageUrl = editedArt.imageUrl;
  if (editedArt.prompt) artPatch.prompt = editedArt.prompt;
  if (editedArt.promptSpec) artPatch.promptSpec = editedArt.promptSpec;
  writeArt(activeCroppingCard, variant, artPatch);

  // 1. cardsCollection 동기화
  const targetCard = state.cardsCollection.find(c => c.id === activeCroppingCard.id);
  if (targetCard) {
    writeArt(targetCard, variant, artPatch);
    applyCardInfoEdits(targetCard, infoChanges);

    // 🧬 종족·역할은 **게임플레이에 영향이 있다** — 사이클을 걸 수 있는지, 종족 시너지가
    //    붙는지가 달라진다. 그래서 고쳤으면 **정산을 다시 태운다** (DECISIONS #131).
    //    🐛 태우지 않으면 "파종체가 아닌데 기생을 들고 있는" 카드가 남아 규칙 119가 깨진다.
    //       정산은 멱등하므로(규칙 76) 안 바뀐 카드에는 아무 일도 없다.
    //    ⚙️ 등급·속성·타입·소속·스탯도 같은 이유로 정산을 탄다 (DECISIONS #244).
    if (touchesBalance(infoChanges)) {
      const 전 = {
        skill: JSON.stringify((targetCard.skills && targetCard.skills[0]) || {}),
        cost: targetCard.cost, attack: targetCard.attack, defense: targetCard.defense, hp: targetCard.hp
      };
      // ⚠️ 등급이 바뀌면 캡이 바뀌므로 **새 등급으로** 정산해야 한다 — 안 넘기면 옛 등급의 캡을 쓴다
      const fixed = sanitizeAndClampCardData(targetCard, targetCard.rarity);
      Object.assign(targetCard, fixed);
      Object.assign(activeCroppingCard, fixed);

      // 🔇 조용히 바꾸지 않는다 — 무엇이 왜 달라졌는지 말한다 (규칙 71·196)
      const 달라진것 = [];
      for (const [k, 라벨] of [['cost', '코스트'], ['attack', '공격'], ['defense', '수비'], ['hp', '체력']]) {
        if ((parseInt(전[k]) || 0) !== (parseInt(targetCard[k]) || 0)) {
          달라진것.push(`${라벨} ${전[k]} → ${targetCard[k]}`);
        }
      }
      const 효과바뀜 = 전.skill !== JSON.stringify((targetCard.skills && targetCard.skills[0]) || {});
      if (효과바뀜) 달라진것.push('효과 일부가 규칙에 맞게 정산됨');
      if (달라진것.length > 0) {
        console.log('[카드 수정] 정산이 값을 맞췄습니다:', 달라진것);
        alert(`⚖️ 규칙에 맞게 정산됐습니다:\n· ${달라진것.join('\n· ')}\n\n`
          + '(등급 상한과 파워 예산이 마지막 말을 합니다)');
      }
    }
  }

  // 2. IndexedDB & localStorage 저장
  await saveCardsToStorage();
  await saveActiveDeckToStorage();

  audio.playMagic();

  // 3. 현재 탭 실시간 리렌더링
  if (window._renderGrimoire) window._renderGrimoire();
  if (window._renderBattleUI) window._renderBattleUI();

  alert(`✨ [${activeCroppingCard.name}] 카드의 일러스트 프레임/크롭 설정이 성공적으로 저장되었습니다!`);
  closeCardCropModal();
}

export function downloadOriginalArt() {
  if (!activeCroppingCard || !cardImage(activeCroppingCard)) return;
  const link = document.createElement('a');
  link.href = cardImage(activeCroppingCard);
  link.download = `${activeCroppingCard.name}_original_art.png`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

/** 🧪 하네스가 편집 칸 읽기·반영을 저장 없이 잰다 (규칙 122 — 저장 경로를 태우지 않는다) */
export const __test = { readCardInfoEdits, applyCardInfoEdits };
