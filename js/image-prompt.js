// image-prompt.js - 🖼️ 이미지 프롬프트 **명세** 한 곳 (DECISIONS #120)
//
// 예전에는 화면의 태그 칸이 **시드**였다. 유저가 무엇을 적어도 태그 SLM(TIPO)이 통째로
// 확장했고, 실제 전송된 프롬프트는 다른 것이었다 — 유저가 원하는 그림을 끝내 못 뽑는 구조였다.
//
// 이제 칸은 **실제 프롬프트**다:
//   · 비어 있으면      → TIPO가 채운다 (예전 동작)
//   · 기획으로 출력    → 적힌 것 + TIPO 보강
//   · 적힌 대로 출력   → 적힌 것만. 작가·품질·팩 태그도 붙이지 않는다
// 그리고 생성이 끝나면 **진짜 보낸 프롬프트를 칸에 되쓴다.** 그래서 다음 생성은 방금 그림을
// 그대로 재현하거나(적힌 대로) 거기서 더 나아갈 수 있다(기획으로).
//
// 칸 구성은 NovelAI를 따른다: 긍정 · 부정 · **캐릭터 프롬프트 0개 이상**.
//
// ⚠️ 이 파일은 ai-service를 import하지 않는다 (명세 → 해석 한 방향). 확장기는 인자로 받는다.
//    tag-slm·dan-tag-gen도 import하지 않아 순환이 생기지 않는다.

/**
 * 모드는 둘뿐이다. "비어 있음"은 모드가 아니라 **입력 상태**다 —
 * augment에 빈 긍정이 오면 TIPO가 전부 채우므로 예전 동작과 같아진다.
 */
export const PROMPT_MODES = {
  augment:  { key: 'augment',  label: '기획으로 출력',  hint: '적은 것에 TIPO가 더한다 (비우면 전부 TIPO)' },
  verbatim: { key: 'verbatim', label: '적힌 대로 출력', hint: '적은 것만 보낸다 (작가·품질 태그도 안 붙는다)' }
};
export const DEFAULT_PROMPT_MODE = 'augment';

/**
 * 기본 네거티브 — 품질 방어. 등급·팩과 무관하게 항상 붙는다.
 * 여기 둔 이유: 화면(편집기)도 "코드가 항상 더하는 것"을 보여 줘야 하는데, 그러려면
 * ai-service를 import해야 한다. 이 파일은 import가 0이라 아무 쪽에서나 읽을 수 있다.
 */
export const DEFAULT_NEGATIVE = 'lowres, bad anatomy, bad hands, text, error, missing fingers, extra digit, fewer digits, cropped, worst quality, low quality, normal quality, jpeg artifacts, signature, watermark, username, blurry, artist name';

/**
 * 🔒 **긍정 프롬프트에서** 금지 태그를 잘라낸다 (DECISIONS #125).
 *
 * 네거티브에 넣는 것보다 이쪽이 강하고 싸다:
 *   · 강하다 — 긍정에 없는 태그는 모델을 그쪽으로 **끌지 않는다.** 네거티브는 확률적 억제일 뿐이다.
 *   · 싸다   — 네거티브에 넣은 낱말은 그림체째로 밀어내는 대가를 치른다 (규칙 15 / #45).
 *   · 정확하다 — 이 파이프라인의 프롬프트는 **쉼표로 끊긴 단부루 태그**다. 산문이 아니므로
 *               토큰 경계가 분명해서 "지우려던 것만" 지운다.
 *
 * @param prompt  쉼표로 끊긴 태그 문자열
 * @param blocked 금지 낱말 목록 (태그 전체가 아니라 **낱말** 단위로 본다)
 * @returns { prompt, removed[] }
 *
 * ⚠️ 낱말 경계(`\b`)로 본다. `child`가 `childish`를 지우지 않고, `1girl`은 살아남는다.
 *    가중치 문법(`{tag}`·`[tag]`)과 언더스코어도 정규화해서 비교한다 — 우회를 막는다.
 */
export function stripUnsafeTags(prompt, blocked = []) {
  const terms = (blocked || []).map(t => String(t || '').trim().toLowerCase()).filter(Boolean);
  if (!prompt || terms.length === 0) return { prompt: String(prompt || ''), removed: [] };

  const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // 낱말 경계 — 한쪽이 낱말 문자가 아니면 경계로 본다 (공백·쉼표·괄호·문자열 끝)
  const res = terms.map(t => new RegExp(`(^|[^a-z0-9_])${escape(t).replace(/\s+/g, '[\\s_]+')}([^a-z0-9_]|$)`, 'i'));

  const removed = [];
  const kept = String(prompt).split(',').filter(raw => {
    // 비교용 정규화: 가중치 괄호 제거 · 언더스코어를 공백으로 · 소문자
    const norm = raw.replace(/[{}[\]()]/g, ' ').replace(/_/g, ' ').trim().toLowerCase();
    if (!norm) return false;
    if (res.some(re => re.test(norm))) { removed.push(raw.trim()); return false; }
    return true;
  });
  return { prompt: kept.map(t => t.trim()).filter(Boolean).join(', '), removed };
}

/** 빈 명세 — 카드팩의 기본값이다 (전부 비어 있으면 TIPO가 알아서 채운다) */
export function createPromptSpec(over = {}) {
  return normalizePromptSpec(over);
}

/**
 * 어떤 모양이 들어와도 안전한 명세로 떨어뜨린다.
 * 🐛 `getAllowedRaces`처럼 조용히 빈 값을 돌려주면 잘못된 객체를 넘겨도 오류가 안 난다(규칙 138).
 *    그래서 여기서는 **문자열도 받아준다** — 옛 `card.prompt`(시드 문자열) 마이그레이션 경로다.
 */
export function normalizePromptSpec(raw) {
  if (typeof raw === 'string') return { mode: DEFAULT_PROMPT_MODE, positive: raw.trim(), negative: '', characters: [] };
  const src = raw && typeof raw === 'object' ? raw : {};
  const mode = PROMPT_MODES[src.mode] ? src.mode : DEFAULT_PROMPT_MODE;
  const chars = Array.isArray(src.characters) ? src.characters : [];
  return {
    mode,
    positive: String(src.positive || '').trim(),
    negative: String(src.negative || '').trim(),
    // 캐릭터는 **0개부터** 가능하다. 빈 문자열 칸은 저장하지 않는다(추가만 눌러 둔 칸).
    characters: chars.map(c => (typeof c === 'string' ? { prompt: c } : (c || {})))
                     .map(c => ({ prompt: String(c.prompt || '').trim(), negative: String(c.negative || '').trim() }))
                     .filter(c => c.prompt || c.negative)
  };
}

/**
 * 카드에서 명세를 읽는다. 없으면 옛 `card.prompt`(시드)를 긍정 칸으로 승격한다 —
 * 유저가 예전에 적어 둔 태그를 잃지 않게 한다.
 */
export function readPromptSpec(card) {
  if (!card) return createPromptSpec();
  if (card.promptSpec) return normalizePromptSpec(card.promptSpec);
  return normalizePromptSpec(card.prompt || '');
}

/** 명세가 비어 있는가 (전부 비었으면 TIPO가 알아서 한다) */
export function isPromptSpecEmpty(spec) {
  const s = normalizePromptSpec(spec);
  return !s.positive && !s.negative && s.characters.length === 0;
}

/**
 * 🎯 명세 → **실제 보낼 프롬프트**.
 *
 * @param spec  프롬프트 명세
 * @param opts  {
 *   expand,        // async (seedText) => { prompt, negative, artists } — 태그 SLM 확장기(주입)
 *   fallbackSeed,  // 긍정이 비었을 때 쓸 시드 (카드 이름·종족 등으로 만든 것)
 *   compose,       // (({artists, body, flavorTags})) => string — 조립기(주입, 작가 1번 규칙 #111)
 *   flavorTags     // 팩 태그
 * }
 * @returns { positive, negative, characters, mode, expanded }
 *
 * ⚠️ `verbatim`은 확장기를 **부르지 않는다.** 작가·품질·팩 태그도 붙이지 않는다 —
 *    "적힌 대로"가 그런 뜻이다. 단 **네거티브의 안전 항목은 코드가 강제한다**(#103):
 *    그건 이 함수가 아니라 ai-service가 붙이므로 여기서 뺄 수 없다.
 */
export async function resolveImagePrompt(spec, opts = {}) {
  const s = normalizePromptSpec(spec);
  const { expand = null, fallbackSeed = '', compose = null, flavorTags = [] } = opts;

  // 적힌 대로 — 확장 없음. 긍정이 비어 있으면 보낼 것이 없으므로 보강 모드로 떨어진다.
  if (s.mode === 'verbatim' && s.positive) {
    return { positive: s.positive, negative: s.negative, characters: s.characters, mode: 'verbatim', expanded: false };
  }

  const seed = s.positive || String(fallbackSeed || '').trim();
  if (!expand) {
    // 확장기가 없으면(오프라인·목업) 적힌 것을 그대로 쓴다 — 불발보다 낫다
    return { positive: seed, negative: s.negative, characters: s.characters, mode: s.mode, expanded: false };
  }

  const ex = await expand(seed);
  const body = (ex && ex.prompt) || seed;
  const positive = compose
    ? compose({ artists: (ex && ex.artists) || [], body, flavorTags })
    : body;
  const negative = [s.negative, ex && ex.negative].filter(Boolean).join(', ');
  return { positive, negative, characters: s.characters, mode: s.mode, expanded: true };
}

/**
 * 생성이 끝난 뒤 **진짜 보낸 프롬프트**를 명세에 되쓴다.
 * 이게 "칸이 시드가 아니라 기록"이 되는 지점이다 (DECISIONS #120).
 * 모드는 유저가 고른 것을 유지한다 — 되쓰기가 모드를 바꾸면 다음 클릭이 딴 일을 한다.
 *
 * 부정은 **유저 몫만** 담는다(`used.negative`). 코드가 항상 붙이는 몫(`negativeForced`)은
 * 명세에 넣지 않는다 — 명세는 "다음에 이대로 다시 보낼 것"이고, 강제 항목은 그때 코드가
 * 다시 붙이므로 여기 담으면 이중으로 들어간다 (DECISIONS #122).
 */
export function recordUsedPrompt(spec, used) {
  const s = normalizePromptSpec(spec);
  if (!used) return s;
  return {
    mode: s.mode,
    positive: String(used.positive || s.positive || '').trim(),
    negative: String(used.negative !== undefined ? used.negative : s.negative || '').trim(),
    characters: Array.isArray(used.characters) ? normalizePromptSpec({ characters: used.characters }).characters : s.characters
  };
}

/** 사람이 읽는 한 줄 요약 — 모달 상단 표시용 */
export function describePromptSpec(spec) {
  const s = normalizePromptSpec(spec);
  if (isPromptSpecEmpty(s)) return '비어 있음 — TIPO가 전부 채웁니다';
  const parts = [PROMPT_MODES[s.mode].label];
  if (s.positive) parts.push(`긍정 ${s.positive.split(',').filter(t => t.trim()).length}태그`);
  if (s.negative) parts.push('부정 있음');
  if (s.characters.length) parts.push(`캐릭터 ${s.characters.length}`);
  return parts.join(' · ');
}
