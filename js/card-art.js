// card-art.js - 🖼️ 카드 일러스트를 **모드별로** 보관한다 (DECISIONS #143)
//
// 왜.
//   성별·사이클이 그림 태그에 들어가면서(#140) 기본 모드와 성인 모드가 **다른 그림**을
//   원하게 됐다. 한 장만 두면 팩을 켤 때마다 덮어써야 하고, 끄면 성인 그림이 그대로 남는다.
//   유저 요청: *"성인 팩을 키면 성인용 이미지와 기본용 이미지가 달라졌으면 좋겠어.
//   카드 한 장당 이미지를 두 개 저장하는 거야."*
//
// 저장 모양.
//   기본용은 **기존 평면 필드 그대로** 둔다 (`imageUrl`·`crop`·`prompt`·`promptSpec`).
//   그래야 이미 저장된 카드가 마이그레이션 없이 그대로 기본 그림이 된다.
//   성인용만 `card.artAdult = { imageUrl, crop, prompt, promptSpec }`로 묶어서 얹는다.
//
// ⚠️ 카드 그림을 읽는 코드는 `card.imageUrl`을 직접 보지 말고 `cardImage(card)`를 쓰세요.
//    직접 읽으면 팩을 켜도 기본 그림이 나옵니다 — 화면마다 갈라지는 그 버그(규칙 85)입니다.

import { isFlavorActive } from './local-flavor.js';

/** 변형 목록. 기본은 평면 필드에, 나머지는 `holder`에 담긴다. */
export const ART_VARIANTS = {
  base:  { key: 'base',  label: '기본',   holder: null },
  adult: { key: 'adult', label: '성인',   holder: 'artAdult' }
};

export const ART_FIELDS = ['imageUrl', 'crop', 'prompt', 'promptSpec'];

/** 지금 화면이 보여 줄 변형. 팩이 켜져 있으면 성인용이다. */
export function activeArtVariant() {
  return isFlavorActive() ? 'adult' : 'base';
}

function holderOf(card, variant, create = false) {
  const spec = ART_VARIANTS[variant] || ART_VARIANTS.base;
  if (!spec.holder) return card;
  if (!card[spec.holder] && create) card[spec.holder] = {};
  return card[spec.holder] || null;
}

/** 그 변형의 그림 묶음. 없으면 빈 객체. */
export function readArt(card, variant = null) {
  if (!card) return {};
  const box = holderOf(card, variant || activeArtVariant());
  if (!box) return {};
  const out = {};
  for (const f of ART_FIELDS) if (box[f] !== undefined) out[f] = box[f];
  return out;
}

/** 그 변형에 그림을 쓴다. `undefined`인 필드는 건드리지 않는다. */
export function writeArt(card, variant, patch = {}) {
  if (!card) return card;
  const box = holderOf(card, variant || activeArtVariant(), true);
  for (const f of ART_FIELDS) if (patch[f] !== undefined) box[f] = patch[f];
  return card;
}

/** 그 변형에 실제로 그림이 있는가 */
export function hasArt(card, variant = null) {
  const art = readArt(card, variant);
  return !!(art.imageUrl && String(art.imageUrl).trim());
}

/**
 * 화면에 보일 그림 URL.
 *
 * ⚠️ 성인 그림이 있어도 **기본 모드에서는 보이지 않는다** — 팩을 끄면 기본 게임이어야 한다.
 *    반대로 성인 모드에서 성인 그림이 아직 없으면 기본 그림을 빌려 쓴다 (빈 칸보다 낫다).
 */
export function cardImage(card) {
  if (!card) return '';
  const variant = activeArtVariant();
  const mine = readArt(card, variant);
  if (mine.imageUrl) return mine.imageUrl;
  if (variant === 'adult') return readArt(card, 'base').imageUrl || '';
  return '';
}

/** 화면에 쓸 크롭 — 그림과 **같은 변형**의 것이어야 한다 (다른 그림에 남의 크롭을 씌우면 어긋난다) */
export function cardCrop(card) {
  const variant = activeArtVariant();
  const mine = readArt(card, variant);
  if (mine.imageUrl) return mine.crop || DEFAULT_CROP;
  if (variant === 'adult') return readArt(card, 'base').crop || DEFAULT_CROP;
  return DEFAULT_CROP;
}

export const DEFAULT_CROP = { scale: 1.0, x: 50, y: 35 };

/** 지금 어떤 변형을 보고 있는지 사람이 읽는 이름 (크롭 모달 안내용) */
export function describeActiveVariant() {
  const spec = ART_VARIANTS[activeArtVariant()];
  return spec ? spec.label : '기본';
}

/**
 * 🖼️ 그림이 없을 때 쓸 **요청을 만들지 않는** 투명 1×1 (DECISIONS #224).
 *
 * 🐛 `src="${cardImage(card)}"`는 그림이 없으면 `src="undefined"`가 되어 **카드마다 404**를
 *    불렀다. 이 앱은 전체 재렌더가 잦아(검색 키 입력·전투 이벤트마다) 그 수가 빠르게 는다.
 * ⚠️ `src=""`로 바꾸면 안 된다 — 빈 값은 **현재 문서 URL로 해석돼** 오히려 페이지를 다시 받는다.
 *    data URI만이 요청을 아예 만들지 않는다.
 */
export const BLANK_ART = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

/** 카드 그림 또는 투명 1×1 — `<img src>`에 바로 넣는다 */
export function cardImageOrBlank(card) {
  return cardImage(card) || BLANK_ART;
}
