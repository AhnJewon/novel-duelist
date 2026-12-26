// archetype-service.js - LLM 자율 생성 카드군(Archetype/Theme) 영구 누적 DB & 범용 TCG 콤보 엔진

import { state, dbLoad, dbSave, saveCardsToStorage, saveActiveDeckToStorage } from './storage.js';
import { DEFAULT_STARTER_CARDS, DEFAULT_THEME_ARCHETYPES } from './data.js';
import { runArchetypeCombo, normalizeComboAction, inferComboActionFromText, ARCHETYPE_COMBO_ACTIONS } from './archetype-combos.js';
import { evaluateCardPower, sanitizeAndClampCardData } from './config.js';
import { nameMatchesType, fixCardName, forceTypeHead, MAX_CARD_NAME_LEN } from './card-naming.js';
import { inferCardSex } from './card-sex.js';               // ⚥ 성별 추론 (DECISIONS #140)
import { isUserEdited } from './card-user-edits.js';        // ✏️ 유저가 고른 값은 건드리지 않는다
import { sanitizeElementPolicy, normalizeTrigger, normalizeScaling,
         coerceCardElement, describeCombo, isElementAllowed, getAllowedElements, ELEMENT_OPPOSITES,
         normalizeComboScope, normalizeComboScopePair, describeScope, normalizeComboStatus, comboStatusList, readThemeStatuses, sanitizeThemeStatuses, MAX_THEME_STATUSES, filterComboStatuses, sanitizeThemeKeywords, readThemeKeywords, sanitizeThemeConceptKeywords,
         inferComboStatusFromText, DEFAULT_COMBO_STATUS,
         normalizePlaystyle, inferPlaystyle, playstyleTag,
         sanitizeArchetypeConcept, readArchetypeConcept, playstyleLabel, demoteKeywordVarietyAxes, demoteChargeAxes, readThemeCombos, sanitizeSubKeywords } from './archetype-identity.js';   // 📝 자연어 설계 컨셉 (DECISIONS #183)
import { findSimilarArchetypes, compareArchetypeSemantics, ensureArchetypeEmbeddings,
         refreshArchetypeEmbedding, clearAllEmbeddings, resetEmbeddingCache,
         EMBED_SIM_MERGE, EMBED_SIM_GRAY } from './embedding-service.js';

export const STORAGE_KEY_ARCHETYPES = 'novel_duelist_archetypes';

/** 이름 충돌을 가를 때 쓰는 속성 한국어 표기 */
const ELEMENT_LABELS = { fire: '작열', water: '심해', lightning: '뇌명', holy: '성광', dark: '흑야', nature: '녹야' };

// 카드군 테마 로드 (IndexedDB 영구 저장소 연동)
export async function loadArchetypes() {
  try {
    const idbThemes = await dbLoad(STORAGE_KEY_ARCHETYPES);
    if (idbThemes && Array.isArray(idbThemes) && idbThemes.length > 0) {
      const merged = [...idbThemes];
      DEFAULT_THEME_ARCHETYPES.forEach(def => {
        if (!merged.some(m => m.id === def.id || m.name === def.name)) {
          merged.push(def);
        }
      });
      state.archetypesList = merged;
      await dbSave(STORAGE_KEY_ARCHETYPES, state.archetypesList);
    } else {
      const stored = localStorage.getItem(STORAGE_KEY_ARCHETYPES);
      state.archetypesList = stored ? JSON.parse(stored) : [...DEFAULT_THEME_ARCHETYPES];
      await dbSave(STORAGE_KEY_ARCHETYPES, state.archetypesList);
    }
  } catch (e) {
    state.archetypesList = [...DEFAULT_THEME_ARCHETYPES];
  }
}

export async function saveArchetypesToStorage() {
  await dbSave(STORAGE_KEY_ARCHETYPES, state.archetypesList);
  try {
    localStorage.setItem(STORAGE_KEY_ARCHETYPES, JSON.stringify(state.archetypesList));
  } catch (e) {
    console.warn('localStorage 용량 초과: IndexedDB로 테마 데이터 영구 저장 완료.');
  }
}

// ============================================================
// 🔗 카드군 동일성 판정 (Archetype Identity Resolution)
// ------------------------------------------------------------
// LLM은 같은 컨셉을 매번 조금씩 다른 표기로 뱉는다.
//   "홍련의 검사단" / "홍련 검사단" / "홍련검사단"
// 완전일치(===) 비교만으로는 이게 전부 별개 카드군으로 누적되므로,
// 신규 등록 전에 반드시 이 게이트를 통과시켜 기존 카드군으로 흡수시킨다.
// 임베딩/추가 LLM 호출 없이 전부 동기 처리된다.
// ============================================================

// 병합 임계값 (문자 bigram Dice 계수)
export const ARCHETYPE_SIM_STRONG = 0.82; // 이 이상이면 표기만 봐도 동일 카드군
export const ARCHETYPE_SIM_WEAK = 0.70;   // 이 이상 + 콤보/속성 일치면 동일 카드군

// 표기 흔들림 제거. 조사 '의', 공백, 따옴표, 구두점을 털어낸다.
// ('~단 / ~결사 / ~기사단' 같은 접미사는 카드군 정체성이라 보존한다)
export function normalizeArchetypeName(raw = '') {
  return String(raw)
    .replace(/['"“”‘’\[\]()【】<>「」]/g, '')
    .replace(/의(?=\s)/g, '')             // "홍련의 검사단" -> "홍련 검사단"
    .replace(/[\s·・、,.\-–—~!?:;]/g, '')  // "홍련 검사단"   -> "홍련검사단"
    .toLowerCase()
    .trim();
}

function toBigrams(s) {
  const set = new Set();
  if (s.length === 1) { set.add(s); return set; }
  for (let i = 0; i < s.length - 1; i++) set.add(s.slice(i, i + 2));
  return set;
}

// 문자 bigram Dice 계수 (0~1)
export function stringSimilarity(a = '', b = '') {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const A = toBigrams(a);
  const B = toBigrams(b);
  if (A.size === 0 || B.size === 0) return 0;
  let inter = 0;
  A.forEach(g => { if (B.has(g)) inter++; });
  return (2 * inter) / (A.size + B.size);
}

// 카드군명을 어절 단위로 쪼갠다. "홍련의 검사단" -> ["홍련", "검사단"]
function tokenizeArchetypeName(raw = '') {
  return String(raw)
    .replace(/['"“”‘’\[\]()【】<>「」]/g, '')
    .replace(/의(?=\s)/g, '')
    .split(/[\s·・、,]+/)
    .map(t => t.trim().toLowerCase())
    .filter(Boolean);
}

// 두 카드군 후보가 같은 카드군인가? 같으면 {reason, score}, 아니면 null.
export function compareArchetypeIdentity(a, b) {
  if (!a || !b) return null;

  const aName = normalizeArchetypeName(a.name || '');
  const bName = normalizeArchetypeName(b.name || '');
  const aKey = normalizeArchetypeName(a.keyword || '');
  const bKey = normalizeArchetypeName(b.keyword || '');

  if (!aName && !aKey) return null;
  if (!bName && !bKey) return null;

  // 1. 키워드 완전일치 (1글자 키워드는 오탐이 심해 제외)
  if (aKey && bKey && aKey === bKey && aKey.length >= 2) {
    return { reason: 'keyword-exact', score: 1 };
  }

  // 2. 정규화 이름 완전일치 — "홍련의 검사단" == "홍련검사단"
  if (aName && bName && aName === bName) {
    return { reason: 'name-exact', score: 1 };
  }

  // 3. 키워드가 상대 카드군명에 통째로 들어있음 (유희왕식 소속 판정)
  if (aKey.length >= 2 && bName.includes(aKey)) return { reason: 'keyword-in-name', score: 0.93 };
  if (bKey.length >= 2 && aName.includes(bKey)) return { reason: 'keyword-in-name', score: 0.93 };

  // 4. 이름 포함 관계 — "홍련검사" ⊂ "홍련검사단"
  const shorter = aName.length <= bName.length ? aName : bName;
  const longer = aName.length <= bName.length ? bName : aName;
  if (shorter.length >= 3 && longer.includes(shorter)) {
    return { reason: 'name-containment', score: 0.9 };
  }

  // 5. 표기 유사도 (이름 / 키워드 중 높은 쪽)
  const score = Math.max(
    stringSimilarity(aName, bName),
    (aKey && bKey) ? stringSimilarity(aKey, bKey) : 0
  );

  if (score >= ARCHETYPE_SIM_STRONG) {
    return { reason: `name-similarity(${score.toFixed(2)})`, score };
  }

  // 6. 회색지대는 '효과'로 판정한다.
  //    comboAction은 8종뿐이라 blocking key로 신뢰도가 높다.
  if (score >= ARCHETYPE_SIM_WEAK) {
    const aAct = a.comboAction || (a.synergy && a.synergy.type);
    const bAct = b.comboAction || (b.synergy && b.synergy.type);
    if (aAct && bAct && aAct === bAct) {
      return { reason: `similar+sameCombo(${score.toFixed(2)})`, score };
    }
    if (a.element && b.element && a.element === b.element && score >= 0.78) {
      return { reason: `similar+sameElement(${score.toFixed(2)})`, score };
    }
  }

  // 7. 공통 어미 명사(head noun) + 동일 콤보 + 동일 속성
  //    "뇌제 발키리" / "뇌신 발키리" 처럼 수식어만 갈아끼운 케이스를 잡는다.
  //    세 조건을 모두 요구하므로 "화염 기사단"/"서리 기사단" 같은 정당한 분리는 살아남는다.
  const aTokens = tokenizeArchetypeName(a.name);
  const bTokens = tokenizeArchetypeName(b.name);
  if (aTokens.length > 1 && bTokens.length > 1) {
    const aHead = aTokens[aTokens.length - 1];
    const bHead = bTokens[bTokens.length - 1];
    const aAct = a.comboAction || (a.synergy && a.synergy.type);
    const bAct = b.comboAction || (b.synergy && b.synergy.type);
    if (aHead && aHead === bHead && aHead.length >= 2
        && aAct && bAct && aAct === bAct
        && a.element && b.element && a.element === b.element) {
      return { reason: `sameHeadNoun+combo(${aHead})`, score: 0.8 };
    }
  }

  return null;
}

// 신규 카드군 후보를 누적 DB와 대조. 흡수 대상이 있으면 {match, reason, score} 반환.
export function resolveArchetype(themeData, list = null) {
  const pool = list || state.archetypesList || DEFAULT_THEME_ARCHETYPES;
  if (!themeData || !pool || pool.length === 0) return null;

  // LLM이 기존 id를 그대로 지목했고 실제 존재하면 그게 정답
  if (themeData.id) {
    const byId = pool.find(a => a.id === themeData.id);
    if (byId) return { match: byId, reason: 'id-exact', score: 1 };
  }

  // 과거에 흡수된 별칭(aliases)과도 대조
  const candName = normalizeArchetypeName(themeData.name || '');
  if (candName) {
    const byAlias = pool.find(a => (a.aliases || []).some(al => normalizeArchetypeName(al) === candName));
    if (byAlias) return { match: byAlias, reason: 'alias-exact', score: 1 };
  }

  let best = null;
  for (const arc of pool) {
    const verdict = compareArchetypeIdentity(themeData, arc);
    if (verdict && (!best || verdict.score > best.score)) {
      best = { match: arc, reason: verdict.reason, score: verdict.score };
    }
  }
  return best;
}

/**
 * 신규 카드군 후보를 누적 DB와 대조한다. **의미 유사도까지 함께 본다.**
 *
 * 판정 순서:
 *   1. 문자열 게이트 (동기, 무료) — 표기 변형을 잡는다
 *   2. 의미 게이트 (임베딩) — "빙결의 절도" vs "영토 동결령"처럼
 *      문자열로는 0에 가깝지만 의미가 같은 경우를 잡는다
 *
 * 임베딩 모델이 없으면 1번만 수행한다 (기존 동작과 동일).
 *
 * @returns { match, reason, score, source:'string'|'embedding' } 또는 null
 */
export async function resolveArchetypeAsync(themeData, list = null) {
  // 1) 문자열 게이트 먼저 (임베딩 호출 없이 확정되면 그대로 끝낸다)
  const byString = resolveArchetype(themeData, list);
  if (byString && byString.score >= ARCHETYPE_SIM_STRONG) {
    return { ...byString, source: 'string' };
  }

  // 2) 의미 게이트
  try {
    const conceptText = [themeData.name, themeData.keyword, themeData.element,
                         themeData.comboAction, themeData.description].filter(Boolean).join(' / ');
    const similar = await findSimilarArchetypes(conceptText, { topK: 3, element: themeData.element });
    if (similar.length > 0) {
      const top = similar[0];
      if (top.similarity >= EMBED_SIM_MERGE) {
        return {
          match: top.arc,
          reason: `semantic(${top.similarity.toFixed(3)})`,
          score: top.similarity,
          source: 'embedding'
        };
      }
      // 회색지대는 흡수하지 않고 정보만 돌려준다. 판단은 호출부(피드백 루프)의 몫이다.
      if (top.similarity >= EMBED_SIM_GRAY) {
        return {
          match: top.arc,
          reason: `semantic-gray(${top.similarity.toFixed(3)})`,
          score: top.similarity,
          source: 'embedding',
          gray: true
        };
      }
    }
  } catch (e) {
    console.warn('[Archetype] 의미 게이트 실패, 문자열 판정만 사용:', e.message);
  }

  return byString ? { ...byString, source: 'string' } : null;
}

// 🔍 카드 이름/콘셉트 텍스트로 소속 카드군 추론 (themeName이 없는 카드용 폴백)
export function findMatchingArchetype(conceptText = '', element = '') {
  if (!state.archetypesList || state.archetypesList.length === 0) return null;
  const raw = (conceptText || '').toLowerCase();
  const norm = normalizeArchetypeName(conceptText);
  if (!norm) return null;

  let bestMatch = null;
  let highestScore = 0;

  for (const arc of state.archetypesList) {
    let score = 0;
    const name = normalizeArchetypeName(arc.name || '');
    const keyword = normalizeArchetypeName(arc.keyword || '');
    const seeds = (arc.seeds || []).map(s => (s || '').toLowerCase());

    if (keyword && keyword.length >= 2 && norm.includes(keyword)) score += 10;
    if (name && norm.includes(name)) score += 15;
    // 표기가 흔들려도 잡히도록 유사도 가산 (최대 12점)
    if (name) score += Math.round(stringSimilarity(norm, name) * 12);
    if (element && arc.element === element) score += 3;

    for (const seed of seeds) {
      if (seed && raw.includes(seed)) score += 5;
    }

    if (score > highestScore && score >= 8) {
      highestScore = score;
      bestMatch = arc;
    }
  }

  return bestMatch;
}

// 카드군 표기에서 괄호·따옴표 같은 장식을 벗겨낸다.
// LLM은 "(절) [빙결의 절도]" 처럼 대괄호·소괄호를 즐겨 붙이는데,
// 이게 그대로 키워드가 되면 카드 이름이 "(절) [서리의 얼음술사]"처럼 지저분해진다.
function stripDecorations(raw = '') {
  return String(raw)
    .replace(/[\[\]（）()【】〈〉《》「」『』"'“”‘’]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// 카드군 키워드를 정제한다.
//
// ⚠️ 한 글자 키워드 금지: 카드 이름 포함 판정(`name.includes(keyword)`)과
//    동일성 판정에 모두 쓰이는데, 한 글자는 관계없는 단어에 마구 걸린다.
//    실제로 "빙결의 절도"에서 키워드가 '절' 하나로 잡혀
//    카드 이름이 "(절) [서리의 얼음술사]"가 되고 카드군 매칭도 망가졌다.
export function sanitizeArchetypeKeyword(rawKeyword = '', archetypeName = '') {
  let kw = stripDecorations(rawKeyword);

  // 조사만 남은 꼬리 제거 ("홍련의" -> "홍련")
  kw = kw.replace(/(의|은|는|이|가|을|를)$/, '').trim();

  // 2~5글자면 그대로 채택
  if (kw.length >= 2 && kw.length <= 5) return kw;

  // 너무 짧거나 길면 카드군 이름의 첫 어절에서 다시 뽑는다
  const nameTokens = stripDecorations(archetypeName)
    .split(/[\s·・、,]+/)
    .map(t => t.replace(/(의|은|는|이|가|을|를)$/, '').trim())
    .filter(t => t.length >= 2);

  if (nameTokens.length > 0) {
    const head = nameTokens[0];
    return head.length > 5 ? head.slice(0, 4) : head;
  }

  // 최후 폴백: 이름 앞 2글자
  const fallback = stripDecorations(archetypeName).replace(/\s/g, '').slice(0, 2);
  return fallback || kw.slice(0, 2);
}

// ✨ LLM이 생성한 새로운 카드군 테마 등록 및 DB 영구 누적 저장
export async function registerNewArchetype(themeData, { persist = true } = {}) {
  if (!themeData || !themeData.name) return null;
  if (!state.archetypesList) state.archetypesList = [...DEFAULT_THEME_ARCHETYPES];

  const trimmedName = stripDecorations(themeData.name);
  const trimmedKeyword = sanitizeArchetypeKeyword(
    themeData.keyword || themeData.themeKeyword || '', trimmedName);

  // 🔗 신규 등록 전 동일성 게이트 — 표기만 다른 같은 카드군은 여기서 흡수된다
  const resolved = await resolveArchetypeAsync({
    id: themeData.id,
    name: trimmedName,
    keyword: trimmedKeyword,
    element: themeData.element,
    comboAction: themeData.comboAction || themeData.themeComboAction,
    synergy: themeData.synergy
  });
  const existing = (resolved && !resolved.gray) ? resolved.match : null;

  if (existing) {
    // 기존 카드군으로 흡수 & 정보 보강
    // 🐛 수정: 예전에는 원시값을 그대로 넣어 LLM이 뱉은 enum 문자열
    //          ("search|freeze|shieldHeal")이 그대로 저장됐다.
    const incomingAction = normalizeComboAction(themeData.comboAction || themeData.themeComboAction);
    if (incomingAction && !existing.comboAction) existing.comboAction = incomingAction;
    if (themeData.themeComboDesc && !existing.description) existing.description = themeData.themeComboDesc;
    // 🎭 플레이스타일이 비어 있으면 이 기회에 채운다.
    //    ⚠️ 이미 있으면 덮어쓰지 않는다 — 카드군의 성격은 한 번 정해지면 유지되어야
    //       그 카드군 카드들이 일관된 방향으로 쌓인다.
    if (!existing.playstyle) existing.playstyle = inferPlaystyle(existing);
    // 📝 자연어 컨셉도 **빈 칸만** 채운다 (DECISIONS #183). 흡수하는 쪽이 이미 정체성을
    //    가졌으면 덮지 않는다 — 카드군의 컨셉이 새 카드마다 흔들리면 쌓이질 않는다.
    if (!existing.concept) {
      const 들어온컨셉 = sanitizeArchetypeConcept(themeData.concept || themeData.themeConcept);
      if (들어온컨셉) existing.concept = 들어온컨셉;
    }

    // 🏷️ 흡수되는 쪽이 **다중 키워드**였으면 그 키워드는 버려진다 (DECISIONS #152).
    //    위 정책대로 기존 카드군의 성격은 덮지 않지만, 조용히 버리지는 않는다 —
    //    "서리+뇌정 결사"를 만들었는데 기존 "서리" 카드군에 흡수되면 유저는 왜 뇌정이
    //    안 먹히는지 알 방법이 없다. 유지가 맞는지는 화면에서 보고 판단할 문제다.
    const incomingKws = readThemeKeywords({ keyword: trimmedKeyword,
                                            keywords: themeData.keywords || themeData.themeKeywords });
    const keptKws = readThemeKeywords(existing);
    const dropped = incomingKws.filter(k => !keptKws.includes(k));
    if (dropped.length > 0) {
      console.info(`[카드군] 🏷️ 흡수로 버려진 키워드: [${dropped.join(', ')}] `
        + `— [${existing.name}]은(는) [${keptKws.join(', ')}]를 유지합니다`);
    }

    // 흡수한 표기 변형을 별칭으로 남겨두면 다음 판정이 더 정확해진다
    if (trimmedName && trimmedName !== existing.name) {
      if (!existing.aliases) existing.aliases = [];
      if (!existing.aliases.includes(trimmedName)) existing.aliases.push(trimmedName);
      console.log(`[Archetype DB] 🔗 중복 카드군 흡수: "${trimmedName}" → [${existing.name}] (사유: ${resolved.reason})`);
    }
    if (trimmedKeyword && !(existing.seeds || []).includes(trimmedKeyword)) {
      existing.seeds = [...(existing.seeds || []), trimmedKeyword];
    }

    if (persist) await saveArchetypesToStorage();
    return existing;
  }

  // 액션 추론 (키워드 힌트 테이블은 archetype-combos.js가 단일 소스)
  const comboAction = normalizeComboAction(themeData.comboAction || themeData.themeComboAction)
    || inferComboActionFromText(themeData.description || themeData.themeComboDesc || '');

  const newId = themeData.id || `theme_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
  // 🎨 속성 정책 교정 (상극 조합 제거, 개수 상한 적용)
  const elementSpec = sanitizeElementPolicy({
    elementPolicy: themeData.elementPolicy,
    elements: themeData.elements,
    element: themeData.element || 'fire'
  });

  // 🔑 범위·값을 먼저 맞춘다. 못 쓰는 키워드면 범위가 내려가고 이유를 알려 준다 (#150)
  const scopePair = normalizeComboScopePair(themeData.comboScope, themeData.comboScopeValue);
  if (scopePair.demoted) console.info(`[카드군] ${trimmedName}: ${scopePair.demoted}`);
  delete scopePair.demoted;

  // 🏷️ 이름 키워드는 **여러 개일 수 있다** (DECISIONS #152). 대표(`keyword`)는 늘 목록의
  //    첫째다 — 병합·작명 교정·UI가 대표 하나를 읽으므로 어긋나면 화면과 규칙이 갈린다.
  const kwSpec = sanitizeThemeKeywords({
    keyword: trimmedKeyword,
    keywords: themeData.keywords || themeData.themeKeywords
  });

  const newTheme = {
    id: newId,
    name: trimmedName,
    title: themeData.title || trimmedName,
    keyword: kwSpec.keyword || trimmedKeyword,
    keywords: kwSpec.keywords,
    icon: themeData.icon || '⚜️',
    badge: themeData.badge || 'bg-slate-800 text-slate-200 border-slate-600',
    description: themeData.description || themeData.themeComboDesc || `${trimmedName} 카드군 연계`,

    // 📝 이 카드군이 **무엇인가** — LLM이 쓴 자연어 설계 컨셉 (DECISIONS #183).
    //    카드를 만들 때마다 지시문에 통째로 실린다. 그래서 여기가 카드군의 정체성이고,
    //    `description`(연계 한 줄)이나 `playstyle`(6종 요약)은 그 아래에 붙는 부속이다.
    concept: sanitizeArchetypeConcept(themeData.concept || themeData.themeConcept),

    // 🔤 하위 키워드 (DECISIONS #199·#202). 속성과 무관하고, 컨셉이 부를 때만 LLM이 짓는다.
    //    기반을 품지 않아도 된다 — "천체" 밑의 "메테오"처럼 같은 세계관의 다른 이름이면 된다.
    subKeywords: sanitizeSubKeywords(themeData.subKeywords, kwSpec.keyword || trimmedKeyword),

    // 🎨 속성 정책
    element: elementSpec.element,           // 대표 속성 (기존 필드 호환)
    elements: elementSpec.elements,         // 허용 속성 목록
    elementPolicy: elementSpec.elementPolicy, // mono | dual | multi

    // 🎭 플레이스타일 — 카드군 전체의 덱 설계도 (유저 비노출, LLM 가이드 전용)
    //    LLM이 지정하지 않으면 연계·이름·설명에서 추론한다.
    playstyle: normalizePlaystyle(themeData.playstyle || themeData.themePlaystyle)
      || inferPlaystyle({ ...themeData, comboAction }),

    // ⚡ 고유 연계 = 액션 × 발동조건 × 증가방식
    // 🎭 **연계는 여럿일 수 있다** (DECISIONS #240). 평평한 세 필드는 **대표(첫째)**이고
    //    `combos`가 목록이다 — `keyword`/`keywords`와 같은 패턴(규칙 206).
    //    읽기는 `readThemeCombos` 한 곳이므로, 목록이 비면 대표에서 한 칸을 만든다.
    //    ⚠️ 모델이 지어낸 액션 이름은 여기서 **걸러 낸다** — `archetype-identity`는 액션 표를
    //       import할 수 없으므로(순환) 정규화는 둘 다 닿는 이 자리에서 한다 (DECISIONS #241).
    //       하나도 안 남으면 대표 하나로 떨어진다(읽기가 보장한다).
    combos: readThemeCombos({
      combos: (Array.isArray(themeData.combos || themeData.themeCombos)
        ? (themeData.combos || themeData.themeCombos) : [])
        .map(c => {
          const a = normalizeComboAction(typeof c === 'string' ? c : (c && c.action));
          if (!a) {
            console.info(`[카드군] 🎭 ${trimmedName}: 모르는 연계 "${typeof c === 'string' ? c : (c && c.action)}"를 버렸습니다.`);
            return null;
          }
          return { action: a, trigger: c && c.trigger, scaling: c && c.scaling,
            ...(c && Array.isArray(c.statuses) ? { statuses: c.statuses } : {}) };   // 💫 연계별 상태이상 (#258 · 규칙 42)
        }).filter(Boolean),
      comboAction, comboTrigger: themeData.comboTrigger, comboScaling: themeData.comboScaling
    }),
    comboAction: comboAction,
    // 🔑 키워드가 1종이면 다양성 축(keywordVariety·perKeywordKind)은 **영원히 거짓**이다 —
    //    아래 `varietyFix`가 내려 준다 (DECISIONS #196). 값은 그 뒤에 덮어쓴다.
    comboTrigger: normalizeTrigger(themeData.comboTrigger),
    comboScaling: normalizeScaling(themeData.comboScaling),
    // 🔑 범위와 값은 **함께** 정규화한다 (DECISIONS #150). 따로 처리하면 keyword 카드군이
    //    값을 안 줬을 때 `'unit'`이 들어가 연계가 영영 안 터진다.
    ...scopePair,
    // 💫 이 카드군이 다루는 상태이상 (inflict·spread·harvest가 읽는다) — DECISIONS #136
    // 💫 모델이 **선택지 안의 값**을 줬을 때만 그걸 쓴다 (DECISIONS #211).
    //    🐛 `값이 있으면 normalize`로 하면, 4B가 지어낸 선택지 밖 값(실측: `"none"` —
    //       enum에 없는데 모델이 만들어 냈다)이 `normalizeComboStatus`에서 **기본값 shock으로**
    //       뭉개진다. 그건 이름·컨셉에서 유추하는 것(`inferComboStatusFromText`)보다 나쁘다.
    //       "값이 있다"와 "쓸 수 있는 값이다"는 다르다 — 규칙 203과 같은 사정이다.
    //    💫 목록이 오면 목록으로 (DECISIONS #256) — 대표는 늘 첫째다.
    ...pickComboStatuses(themeData,
      `${trimmedName} ${trimmedKeyword} ${themeData.description || themeData.themeComboDesc || ''}`),
    // 🎯 컨셉 키워드 — 이 카드군이 다루는 효과 키워드 (DECISIONS #153). 모르는 값은 걸러진다.
    ...sanitizeThemeConceptKeywords({
      comboKeywords: themeData.comboKeywords || themeData.themeComboKeywords
    }),
    comboValue: themeData.comboValue || 8,

    synergy: {
      type: comboAction,
      name: `${trimmedName} 연계`,
      desc: themeData.themeComboDesc || themeData.description || `[${trimmedName}] 카드군 상호 연계`
    },
    seeds: themeData.seeds || [trimmedName, trimmedKeyword],
    aliases: [],
    createdAt: new Date().toISOString()
  };

  // 🔑 못 쓰는 다양성 축을 내린다 (DECISIONS #196). 키워드가 정해진 **뒤**에 판정해야 한다.
  //    조용히 고치지 않는다 — 왜 컨셉과 다른 연계가 되었는지 알 수 있어야 한다(규칙 196).
  const varietyFix = demoteKeywordVarietyAxes(newTheme);
  if (varietyFix.demoted) {
    console.info(`[카드군] 🔑 ${newTheme.name}: ${varietyFix.demoted}`);
    newTheme.comboTrigger = varietyFix.comboTrigger;
    newTheme.comboScaling = varietyFix.comboScaling;
  }
  // ⚡ 충전을 **쓰기만** 하는 축도 같은 이유로 못 쓴다 (DECISIONS #238).
  //    ⚠️ 다양성 축 **뒤에** 판정한다 — 액션을 옮기면 조건·비례의 가부가 달라진다.
  const chargeFix = demoteChargeAxes(newTheme);
  if (chargeFix.demoted) {
    console.info(`[카드군] ⚡ ${newTheme.name}: ${chargeFix.demoted}`);
    newTheme.combos = chargeFix.combos;     // 🎭 목록이 권위, 평평한 필드는 대표다 (#240)
    newTheme.comboAction = chargeFix.comboAction;
    newTheme.comboTrigger = chargeFix.comboTrigger;
    newTheme.comboScaling = chargeFix.comboScaling;
    if (newTheme.synergy) newTheme.synergy.type = chargeFix.comboAction;
  }

  // 🧪 `persist: false`는 **공유 목록도 건드리지 않는다** (DECISIONS #234).
  //    🐛 예전엔 저장·임베딩만 막고 `state.archetypesList`에는 push했다. 디스크는 그 순간
  //       깨끗하지만 목록이 더러워지고, 뒤이어 **아무 코드나** `saveArchetypesToStorage()`를
  //       부르면 시험 카드군이 유저 데이터에 박힌다 (실측: 실험실 한 번에 [시간기억자]가 남았다).
  //       "저장 안 함"은 **경로 전체**여야 한다 — 규칙 122·267·272가 적은 그 패턴의 네 번째다.
  //    ⚠️ 그래도 객체는 **돌려준다** — 호출부는 이 카드의 소속으로 쓴다. 등록되지 않았을 뿐
  //       카드가 말하는 카드군은 그대로다.
  if (persist) {
    state.archetypesList.push(newTheme);
    await saveArchetypesToStorage();
    await refreshArchetypeEmbedding(newTheme);
    console.log(`[Archetype DB] ✨ 신규 카드군 등록: [${newTheme.name}] (총 ${state.archetypesList.length}개)`);
  } else {
    console.info(`[Archetype DB] 🧪 카드군 [${newTheme.name}]을(를) **등록하지 않았습니다** (persist:false — 실험실·하네스).`);
  }
  return newTheme;
}

// ⚔️ 전장 내 카드군 전개 현황 평가기
//
// ⚠️ 설계 방침: 이 게임은 오토체스식 "같은 종족 N체 = 스탯 +N"을 쓰지 않는다.
//    카드군의 가치는 오직 유희왕식 연계(덱 서치 / 연쇄 / 특수 소환 / 결빙 등)로만 표현한다.
//    따라서 여기서는 스탯 보너스를 절대 계산하지 않으며, 전개 수는 순수 정보용이다.
//    (전개 수 자체는 chainDamage 콤보가 "같은 카드군 아군이 있으면 위력 증가"를
//     판정할 때 쓰이지만, 그 판정은 archetype-combos.js가 직접 수행한다)
export function evaluateFieldSynergy(minions = []) {
  if (!minions || minions.length === 0) return { synergies: [] };

  const themeCounts = {};
  minions.forEach(m => {
    const tId = m.themeId || (m.theme ? m.theme.id : null) || m.themeName;
    if (tId) themeCounts[tId] = (themeCounts[tId] || 0) + 1;
  });

  const pool = state.archetypesList || DEFAULT_THEME_ARCHETYPES;
  const active = [];

  for (const [tId, count] of Object.entries(themeCounts)) {
    if (count < 2) continue; // 2장 이상 전개됐을 때만 표시
    const theme = pool.find(a => a.id === tId || a.name === tId)
      || DEFAULT_THEME_ARCHETYPES.find(a => a.id === tId || a.name === tId);
    if (!theme) continue;

    active.push({
      themeId: theme.id,
      themeName: theme.name,
      icon: theme.icon || '⚜️',
      count,
      comboAction: normalizeComboAction(theme.comboAction || (theme.synergy && theme.synergy.type)),
      desc: theme.description || `${theme.name} 카드군 전개 중`
    });
  }

  return { synergies: active };
}

// 특정 소환수가 속한 카드군의 전개 정보를 찾는다 (UI 표시용)
export function findSynergyForEntity(synergyInfo, entity) {
  if (!synergyInfo || !synergyInfo.synergies || !entity) return null;
  return synergyInfo.synergies.find(s =>
    (entity.themeId && s.themeId === entity.themeId) ||
    (entity.themeName && s.themeName === entity.themeName)
  ) || null;
}

// 🎴 카드군 콤보 실행 (구현 테이블은 archetype-combos.js)
// 이전에는 플레이어용/보스용 8분기 if 사슬을 각각 들고 있어 약 280줄이 중복이었다.
function resolveThemeForCard(card, gameState) {
  const themeName = card.themeName || (card.theme && card.theme.name);
  const themeId = card.themeId || (card.theme && card.theme.id);
  if (!themeName && !themeId) return null;

  const pool = (gameState && gameState.archetypesList) || state.archetypesList || [];
  return pool.find(a =>
      a.id === themeId ||
      a.name === themeName ||
      (card.themeKeyword && a.keyword === card.themeKeyword))
    || DEFAULT_THEME_ARCHETYPES.find(a => a.id === themeId || a.name === themeName)
    || null;
}

/**
 * 카드를 낸 진영의 카드군 연계를 발동한다.
 *
 * 진영은 인자가 아니라 **게임 뷰**가 정한다 — 플레이어 카드는 state, 상대 카드는
 * 진영을 뒤집은 거울 뷰(battle-engine의 viewFor)와 그 진영의 헬퍼(helpersFor)를 넘긴다.
 * 🐛 예전엔 triggerBossArchetypeCombo가 따로 있어 보스 전용 구현 한 벌을 태웠다 (DECISIONS #94).
 */
export function triggerArchetypeCombo(card, gameState, helpers) {
  if (!card) return null;
  const theme = resolveThemeForCard(card, gameState);
  if (!theme) return null;
  return runArchetypeCombo(theme, card, gameState, helpers);
}

// LLM 프롬프트용 카드군 목록 문자열 생성
//
// ⚠️ 카드군 전체를 싣지 마세요. 실측으로 카드군 40개 = 약 8,600토큰이고
//    fast 모드 num_ctx가 8192라 목록만으로 컨텍스트가 넘칩니다.
//    카드 설계 지시와 스키마가 밀려나 생성 품질이 무너집니다.
//
// 임베딩 모델이 있으면 컨셉과 의미가 가까운 top-k만 싣고,
// 없으면 보유 카드 수 상위 N개로 폴백합니다.

function formatArchetypeLine(a, extra = '') {
  // 설명은 앞 60자만. 전체를 싣던 것이 토큰 낭비의 주범이었다.
  const desc = String(a.description || '').slice(0, 60);
  // 🎭 플레이스타일을 함께 싣는다 — LLM이 기존 카드군에 카드를 보탤 때
  //    그 카드군의 방향을 알아야 어울리는 카드를 만든다.
  return `- id:"${a.id}" | 이름:[${a.name}] | 키워드:"${a.keyword}" | 속성:${a.element} | 연계:${a.comboAction || 'search'} | 스타일:${playstyleTag(a)}${extra} → ${desc}`;
}

/** 폴백: 보유 카드 수 상위 N개 (임베딩 없을 때) */
export function getArchetypesPromptSummary(limit = 12) {
  const list = state.archetypesList || DEFAULT_THEME_ARCHETYPES;
  if (!list || list.length === 0) {
    return '(현재 등록된 카드군 없음 - 자유롭게 신규 카드군을 창설하세요)';
  }

  const counts = {};
  (state.cardsCollection || []).forEach(c => {
    const id = c.themeId || (c.theme && c.theme.id);
    if (id) counts[id] = (counts[id] || 0) + 1;
  });

  const sorted = [...list].sort((a, b) => (counts[b.id] || 0) - (counts[a.id] || 0));
  const shown = sorted.slice(0, limit);
  const lines = shown.map(a => formatArchetypeLine(a));

  if (sorted.length > shown.length) {
    lines.push(`- (그 외 ${sorted.length - shown.length}개 카드군은 생략됨)`);
  }
  return lines.join('\n');
}

/**
 * 컨셉과 의미가 가까운 카드군만 골라 프롬프트에 싣는다.
 * 임베딩 모델이 없으면 자동으로 위 폴백을 쓴다.
 *
 * @param conceptText 사용자 컨셉 / 카드 이름 등
 * @param topK        실을 개수 (기본 6)
 */
export async function getRelevantArchetypesPrompt(conceptText = '', topK = 6) {
  const list = state.archetypesList || [];
  if (list.length === 0) {
    return '(현재 등록된 카드군 없음 - 자유롭게 신규 카드군을 창설하세요)';
  }
  // 카드군이 적으면 그냥 전부 싣는 게 낫다
  if (list.length <= topK) {
    return list.map(a => formatArchetypeLine(a)).join('\n');
  }

  try {
    const similar = await findSimilarArchetypes(conceptText, { topK });
    if (similar.length > 0) {
      const lines = similar.map(({ arc, similarity }) =>
        formatArchetypeLine(arc, ` | 의미유사도:${similarity.toFixed(2)}`)
      );
      lines.push(`- (전체 ${list.length}개 중 컨셉과 가장 가까운 ${similar.length}개만 표시)`);
      return lines.join('\n');
    }
  } catch (e) {
    console.warn('[Archetype] 의미 검색 실패, 보유 수 기준으로 폴백:', e.message);
  }

  return getArchetypesPromptSummary(topK);
}

// ============================================================
// 🧹 이미 누적된 중복 카드군 병합 마이그레이션
// ------------------------------------------------------------
// 동일성 게이트가 없던 시절에 쌓인 표기 변형 카드군들을 대표 1개로 합치고,
// 보유 카드의 소속(themeId/themeName/themeKeyword)까지 재매핑한다.
// 덮어쓰기 전 스냅샷을 남기므로 restoreArchetypeBackup()으로 되돌릴 수 있다.
// ============================================================
export const STORAGE_KEY_ARCHETYPES_BACKUP = 'novel_duelist_archetypes_backup_pre_merge';

// 중복 쌍에서 살아남을 대표를 고른다: 기본 제공 카드군 > 보유 카드 많은 쪽 > 먼저 만들어진 쪽
function pickSurvivor(a, b, cardCounts) {
  const aDefault = DEFAULT_THEME_ARCHETYPES.some(d => d.id === a.id);
  const bDefault = DEFAULT_THEME_ARCHETYPES.some(d => d.id === b.id);
  if (aDefault !== bDefault) return aDefault ? a : b;

  const aCount = cardCounts[a.id] || 0;
  const bCount = cardCounts[b.id] || 0;
  if (aCount !== bCount) return aCount > bCount ? a : b;

  const aTime = Date.parse(a.createdAt || '') || 0;
  const bTime = Date.parse(b.createdAt || '') || 0;
  return aTime <= bTime ? a : b;
}

export async function mergeDuplicateArchetypes({ dryRun = false, silent = false } = {}) {
  const list = state.archetypesList || [];
  if (list.length < 2) return { merged: 0, remaining: list.length, mapping: {}, log: [] };

  const cardCounts = {};
  (state.cardsCollection || []).forEach(c => {
    const id = c.themeId || (c.theme && c.theme.id);
    if (id) cardCounts[id] = (cardCounts[id] || 0) + 1;
  });

  const canonical = [];
  const mapping = {};   // 흡수된 id -> 대표 id
  const log = [];

  for (const arc of list) {
    let absorbed = false;

    for (let i = 0; i < canonical.length; i++) {
      const verdict = compareArchetypeIdentity(arc, canonical[i]);
      if (!verdict) continue;

      const survivor = pickSurvivor(canonical[i], arc, cardCounts);
      const loser = (survivor === arc) ? canonical[i] : arc;

      if (!survivor.aliases) survivor.aliases = [];
      if (loser.name && loser.name !== survivor.name && !survivor.aliases.includes(loser.name)) {
        survivor.aliases.push(loser.name);
      }
      if (!survivor.comboAction && loser.comboAction) survivor.comboAction = loser.comboAction;
      if (!survivor.description && loser.description) survivor.description = loser.description;
      survivor.seeds = Array.from(new Set([...(survivor.seeds || []), ...(loser.seeds || [])]));

      // 이전에 loser로 매핑돼 있던 것들도 새 대표로 재지정 (연쇄 병합 대응)
      Object.keys(mapping).forEach(k => { if (mapping[k] === loser.id) mapping[k] = survivor.id; });
      mapping[loser.id] = survivor.id;

      canonical[i] = survivor;
      log.push({ 흡수됨: loser.name, 대표: survivor.name, 사유: verdict.reason });
      absorbed = true;
      break;
    }

    if (!absorbed) canonical.push(arc);
  }

  const mergedCount = log.length;
  if (mergedCount === 0) {
    if (!silent) console.log('[Archetype DB] ✅ 중복 카드군 없음.');
    return { merged: 0, remaining: canonical.length, mapping, log };
  }

  if (!silent) {
    console.group(`[Archetype DB] 🧹 중복 카드군 ${mergedCount}건 병합 (${list.length}개 → ${canonical.length}개)`);
    console.table(log);
    console.groupEnd();
  }

  if (dryRun) return { merged: mergedCount, remaining: canonical.length, mapping, log, dryRun: true };

  // 롤백용 스냅샷: 카드군 목록 + 카드별 소속을 함께 저장해야 완전 복원이 된다
  const cards = state.cardsCollection || [];
  await dbSave(STORAGE_KEY_ARCHETYPES_BACKUP, {
    savedAt: new Date().toISOString(),
    list,
    cardThemes: cards.map((c, idx) => ({
      idx,
      id: c.id,
      themeId: c.themeId,
      themeName: c.themeName,
      themeKeyword: c.themeKeyword
    }))
  });

  // 보유 카드의 소속 재매핑
  let remapped = 0;
  cards.forEach(c => {
    const oldId = c.themeId || (c.theme && c.theme.id);
    const targetId = oldId ? mapping[oldId] : null;
    if (!targetId) return;
    const target = canonical.find(a => a.id === targetId);
    if (!target) return;
    c.themeId = target.id;
    c.themeName = target.name;
    c.themeKeyword = target.keyword;
    if (c.theme) c.theme = target;
    remapped++;
  });

  state.archetypesList = canonical;
  await saveArchetypesToStorage();
  if (remapped > 0) await saveCardsToStorage();

  if (!silent) {
    console.log(`[Archetype DB] ✅ 병합 완료 — 카드 ${remapped}장의 소속을 대표 카드군으로 재매핑했습니다. 되돌리려면 콘솔에서 restoreArchetypeBackup() 실행.`);
  }
  return { merged: mergedCount, remaining: canonical.length, mapping, log, remapped };
}

// ⏪ 병합 직전 스냅샷으로 완전 복원 (카드군 목록 + 카드 소속)
export async function restoreArchetypeBackup() {
  const backup = await dbLoad(STORAGE_KEY_ARCHETYPES_BACKUP);
  if (!backup || !backup.list) {
    console.warn('[Archetype DB] 복원할 백업 스냅샷이 없습니다.');
    return false;
  }

  state.archetypesList = backup.list;
  await saveArchetypesToStorage();

  const cards = state.cardsCollection || [];
  let restored = 0;
  (backup.cardThemes || []).forEach(snap => {
    const card = (snap.id && cards.find(c => c.id === snap.id)) || cards[snap.idx];
    if (!card) return;
    card.themeId = snap.themeId;
    card.themeName = snap.themeName;
    card.themeKeyword = snap.themeKeyword;
    restored++;
  });
  if (restored > 0) await saveCardsToStorage();

  console.log(`[Archetype DB] ⏪ ${backup.savedAt} 시점으로 복원했습니다. (카드군 ${backup.list.length}개, 카드 소속 ${restored}건)`);
  if (window._renderGrimoire) window._renderGrimoire();
  return true;
}

// ============================================================
// 🏷️ 카드 이름에 카드군 키워드 강제 삽입 (유희왕식 소속 판정)
// ------------------------------------------------------------
// 덱 서치 콤보가 c.name.includes(theme.keyword)에 의존하므로,
// 이름에 키워드가 없으면 같은 카드군인데도 서치 대상에서 누락된다.
// 프롬프트에서 1차로 지시하고, 그래도 빠지면 여기서 보정한다.
// ============================================================
/**
 * 카드 이름 정리. **키워드를 강제로 붙이지 않는다.**
 *
 * 예전에는 유희왕식으로 "이름에 카드군 키워드 필수 포함"을 강제했다.
 * 하지만 유희왕이 그 룰을 쓰는 이유는 물리 카드라 DB 조회가 불가능해서다.
 * 이 게임은 카드마다 themeId를 들고 있고 카드에 카드군 뱃지도 따로 표시되므로
 * 그 제약을 물려받을 이유가 없다. 강제로 붙이니 "빙결의 동결의 수호자" 같은
 * 이름이 나왔다.
 *
 * 여기서는 LLM이 붙인 장식만 벗겨낸다. 키워드를 이름에 녹이는 것은
 * 프롬프트에서 '권장'하고, 잘 안 되면 그냥 뱃지에 맡긴다.
 */
export function cleanCardName(cardName = '') {
  let name = String(cardName || '');

  // 앞머리의 짧은 괄호 마커 제거: "(절) [서리의 얼음술사]" -> "[서리의 얼음술사]"
  name = name.replace(/^\s*[\[(（【〔][^\])）】〕]{1,6}[\])）】〕]\s*/, '');

  // 남은 괄호·따옴표 장식 제거
  name = stripDecorations(name);

  // 꼬리의 영어 부제 제거: "동결의 수호자 - Frost Guardian" -> "동결의 수호자"
  name = name.replace(/\s*[-–—:]\s*[A-Za-z][A-Za-z0-9\s']*$/, '').trim();

  return name;
}

// 구버전 호환 별칭 (theme 인자는 무시된다)
/** 카드 이름 길이 상한. LLM이 프롬프트의 "12자 이내"를 자주 어긴다. */
// 📏 작명 상한은 card-naming.js 한 곳에서 나온다 (규칙 26) — 프롬프트도 같은 값을 읽는다

/**
 * 카드명 정리 + **카드군 이름 중복 제거**.
 *
 * 🐛 LLM이 카드군 이름을 통째로 앞에 붙이는 일이 있다:
 *      "심연의 그림자단 심연의 암살자"   ← 카드군 + 실제 이름
 *    카드에는 소속이 뱃지로 따로 표시되므로 접두는 군더더기다.
 *    게다가 길어서 UI에서 잘려 나간다 ("심연의 그림자단 심연의 …").
 *
 * ⚠️ 키워드가 이름에 **한 번** 들어가는 건 자연스럽다 ("심연의 암살자 레이븐").
 *    카드군 이름이 통째로 접두일 때만 벗긴다.
 */
export function enforceKeywordInName(cardName = '', theme = null, cardType = 'unit') {
  let name = cleanCardName(cardName);

  if (theme && theme.name) {
    const full = String(theme.name).trim();
    // ⚠️ **어절 경계에서만** 뗀다. 접두 바로 뒤가 구분자여야 한다.
    //    🐛 그냥 `startsWith`로 떼다가 카드군 "천계기둥"의 이름 "천계기둥의 심판"이
    //       **"의 심판"** 이 됐다 (유저 신고). "천계기둥의"는 한 어절이라 그 중간을
    //       자르면 조사만 남는다. 경계를 지키면 이런 이름은 손대지 않고 그대로 둔다 —
    //       카드군이 이름에 녹아 있는 것은 군더더기가 아니라 정상적인 작명이다.
    const boundary = name.charAt(full.length);
    if (full && name.length > full.length && name.startsWith(full) && /[\s\-–—:]/.test(boundary)) {
      const rest = name.slice(full.length).replace(/^[\s\-–—:]+/, '').trim();
      // 남은 부분이 이름 구실을 할 때만 벗긴다 (조사로 시작하면 이름이 아니다)
      if (rest.length >= 2 && !/^[의은는이가을를에와과로]\s*/.test(rest)) name = rest;
    }

    // 🐛 카드 이름이 **카드군 이름 그 자체**인 경우.
    //    LLM이 "심연의 그림자단" 소속 카드를 그냥 "심연의 그림자단"이라 지어서,
    //    서로 다른 카드 여러 장이 전부 같은 이름으로 보관함에 쌓였다.
    //    카드군은 뱃지로 이미 표시되므로 이건 이름이 아니다 — 정체를 붙여준다.
    if (name === full || name === full.replace(/(단|군|대|회|결사|기사단)$/, '')) {
      name = forceTypeHead(full, cardType, Math.random);
    }
  }

  // 길이 상한 — 어절 경계에서 자르되 **뒤에서부터** 채운다.
  // 한국어 이름은 뒤쪽이 정체를 담는다 ("... 어둠의 암살자 카엘").
  // 앞에서 자르면 수식어만 남고 정작 누구인지가 사라진다.
  if (name.length > MAX_CARD_NAME_LEN) {
    const parts = name.split(/\s+/).filter(Boolean);
    let acc = '';
    for (let i = parts.length - 1; i >= 0; i--) {
      const next = acc ? `${parts[i]} ${acc}` : parts[i];
      if (next.length > MAX_CARD_NAME_LEN) break;
      acc = next;
    }
    name = acc || name.slice(-MAX_CARD_NAME_LEN);

    // 뒤에서 자르다 보면 앞에 문장 조각이 남는다 ("가진 어둠의 암살자 카엘").
    // 관형형 어미로 끝나는 첫 어절은 버린다.
    const toks = name.split(/\s+/);
    if (toks.length >= 3 && /(?:한|은|는|던|린|긴|진)$/.test(toks[0]) && !/의$/.test(toks[0])) {
      name = toks.slice(1).join(' ');
    }
  }

  return name.trim();
}


// 기본 카드군(data.js)의 정의가 바뀌면 저장본에 반영한다.
//
// 🐛 loadArchetypes()는 "없는 것만 추가"하므로, data.js에서 기존 카드군의
//    속성 정책·설명 등을 고쳐도 이미 저장된 사용자에게는 영원히 반영되지 않았다.
//    사용자가 쌓은 정보(별칭·시드·생성시각)는 보존한다.
const DEFINITION_FIELDS = ['name', 'title', 'keyword', 'icon', 'badge', 'description',
                           'element', 'elements', 'elementPolicy', 'races',
                           'comboAction', 'comboTrigger', 'comboScaling', 'comboStatus', 'synergy'];

function syncDefaultArchetypeDefinitions() {
  const changes = [];
  for (const def of DEFAULT_THEME_ARCHETYPES) {
    const stored = (state.archetypesList || []).find(a => a.id === def.id);
    if (!stored) continue;

    const diff = [];
    for (const key of DEFINITION_FIELDS) {
      if (!(key in def)) continue;
      const before = JSON.stringify(stored[key]);
      const after = JSON.stringify(def[key]);
      if (before !== after) {
        stored[key] = JSON.parse(after);
        diff.push(key);
      }
    }
    // 시드는 합집합으로 (사용자가 쌓은 것 보존)
    if (Array.isArray(def.seeds)) {
      const merged = Array.from(new Set([...(stored.seeds || []), ...def.seeds]));
      if (merged.length !== (stored.seeds || []).length) {
        stored.seeds = merged;
        diff.push('seeds');
      }
    }
    if (diff.length > 0) changes.push({ 카드군: def.name, 갱신필드: diff.join(', ') });
  }
  return changes;
}

// ============================================================
// 🧰 기존 카드군 레코드 보수 (1회성 마이그레이션)
// ------------------------------------------------------------
// 게이트 이전에 만들어진 레코드에는 아래 문제가 섞여 있다.
//   - 키워드가 "(절)" 처럼 괄호를 달고 있거나 한 글자
//   - comboAction에 LLM이 뱉은 enum 원문("search|freeze|shieldHeal")이 그대로 저장
//   - 카드 이름이 "(절) [서리의 얼음술사]" 형태
// 이름/키워드가 바뀌면 카드 소속 판정도 따라 바뀌므로 카드까지 같이 갱신한다.
// ============================================================
/**
 * 📝 **컨셉이 없는 옛 카드군에 자연어 설계 컨셉을 써 넣는다** (DECISIONS #183).
 *
 * `concept` 필드는 나중에 생겼다. 이미 있던 카드군은 `readArchetypeConcept`가 연계 한 줄로
 * 떨어뜨려 동작하지만, 그 한 줄은 "무엇을 하는가"일 뿐 "어떤 카드군인가"가 아니다.
 * 콘솔에서 `writeArchetypeConcepts()`로 미리 보고, 마음에 들면 `{ apply: true }`로 저장한다.
 *
 * ⚠️ 기본이 **미리보기**인 이유: LLM이 쓴 글이 카드군의 정체성으로 굳고, 앞으로 그 카드군의
 *    모든 카드가 이 글을 읽는다. 조용히 덮어쓰면 유저가 모르는 사이 카드군이 바뀐다
 *    (규칙 151·176과 같은 사정).
 * ⚠️ 이미 컨셉이 있는 카드군은 건드리지 않는다.
 */
export async function writeArchetypeConcepts({ apply = false, only = null } = {}) {
  const { callOllamaChat } = await import('./ai-service.js');
  const list = (state.archetypesList || []).filter(a =>
    !a.concept && (!only || a.id === only || a.name === only));
  if (list.length === 0) { console.info('[카드군] 📝 컨셉을 채울 카드군이 없습니다.'); return []; }

  const 결과 = [];
  for (const a of list) {
    const kws = readThemeKeywords(a);
    const 표본 = (state.cardsCollection || []).filter(c => c.themeId === a.id).slice(0, 6).map(c => c.name);
    const prompt = `카드게임의 카드군(아키타입) 소개문을 쓴다.

카드군 이름: ${a.name}
이름 키워드: ${kws.join(', ')}
속성: ${(a.elements || [a.element]).join('/')}
덱 성격: ${playstyleLabel(a.playstyle || inferPlaystyle(a))}
연계: ${a.description || ''}
이 카드군의 카드들: ${표본.length ? 표본.join(', ') : '(아직 없음)'}

위를 보고 **이 카드군이 무엇인지** 자연어 2~4문장으로 써라. 담을 것:
① 어떤 존재들인가 ② 덱으로서 무엇을 하는가 ③ 카드끼리 어떻게 시너지를 내는가
④ 그림의 공통 인상(무엇이 늘 보이는가)
예: "다양한 속성을 가진 히어로들로 이루어진 카드군이다. 합체를 중심으로 하고, 마법과 함정을
폭넓게 써서 카드 사이의 시너지를 잇는다. 그림은 늘 변신 포즈와 빛나는 문장이 함께 보인다."

⚠️ **한국어 산문으로만** 써라. 엔진 용어(toolbox, swarm, burn, shieldHeal, doubleCast 같은 영어 키)나
효과 수치를 문장에 넣지 마라 — 그런 낱말이 들어가면 다음 카드들이 그 낱말을 흉내 낸다.

출력은 JSON 하나다: {"concept": "여기에 그 2~4문장"}`;

    try {
      // ⚠️ `callOllamaChat`은 **객체 하나**를 받고 카드 정보는 user 메시지에 넣는다 (규칙 39).
      //    🐛 처음에 `(prompt, opts)` 두 인자로 불러 `messages`가 undefined였다 — 하네스가
      //       볼 수 없는 자리라 실기에서야 드러났다 (규칙 154).
      const out = await callOllamaChat({
        messages: [
          { role: 'system', content: '너는 카드게임 디자이너다. JSON 한 개만 출력한다: {"concept": "..."}' },
          { role: 'user', content: prompt }
        ],
        temperature: 0.8
      });
      // 🐛 4B는 키 이름을 자주 흘린다 — 실측에서 `{name, description}`으로 돌려줬다.
      //    스키마를 시켜도 지켜지지 않으므로 **읽는 쪽이 넓게** 받는다 (규칙 42의 반대 방향).
      const concept = sanitizeArchetypeConcept(out && (out.concept || out.themeConcept || out.description));
      if (!concept) { console.warn(`[카드군] ⚠️ [${a.name}] 컨셉 생성 실패 — 건너뜁니다`); continue; }
      결과.push({ 카드군: a.name, 컨셉: concept });
      if (apply) a.concept = concept;
    } catch (e) {
      console.warn(`[카드군] ⚠️ [${a.name}] 컨셉 생성 오류:`, e.message);
    }
  }

  console.table(결과);
  if (apply) {
    await saveArchetypesToStorage();
    console.info(`[카드군] 📝 ${결과.length}개 카드군에 컨셉을 저장했습니다.`);
  } else {
    console.info('[카드군] 👀 미리보기입니다. 저장하려면 writeArchetypeConcepts({ apply: true })');
  }
  return 결과;
}


/**
 * ✍️ **한 카드군의 하위 키워드를 직접 정한다** (DECISIONS #203).
 *
 * 유저: *"지금 있는 거는 **색채만** 내가 말한 대로 색깔 붙여서 넣고 나머지는 그대로 두고,
 *   새로 만들어지는 것들 중 그런 컨셉을 가진 거에만 세부 키워드를 적용하고 싶은데?"*
 *
 * `addSubKeywords()`는 LLM에게 **맡기는** 길이고, 이건 **아는 답을 그대로 넣는** 길이다.
 * 색채처럼 유저가 이미 갈래를 정해 둔 카드군은 모델에게 물을 이유가 없다.
 *
 * ⚠️ 저장 전에 `sanitizeSubKeywords`를 지난다 — 손으로 넣어도 규칙은 같다
 *    (서로 부분 문자열 금지·한 글자 금지·기반과 같으면 금지).
 * ⚠️ 빈 배열을 주면 **지운다** — 되돌릴 길이 있어야 한다.
 *
 * @example setSubKeywords('색채의 균열', ['붉은 색채','푸른 색채','노란 색채','하얀 색채','검은 색채','초록 색채'])
 */
export async function setSubKeywords(nameOrId, list = [], { persist = true } = {}) {
  const a = (state.archetypesList || []).find(x => x.id === nameOrId || x.name === nameOrId);
  if (!a) {
    console.warn(`[카드군] ✍️ "${nameOrId}" 카드군을 찾지 못했습니다. 있는 것: `
      + (state.archetypesList || []).map(x => x.name).join(', '));
    return null;
  }
  const base = a.keyword || readThemeKeywords(a)[0] || '';
  const subs = sanitizeSubKeywords(list, base);
  const 버려진 = (Array.isArray(list) ? list : []).filter(k => !subs.includes(String(k).trim()));
  if (버려진.length) {
    console.warn(`[카드군] ✍️ 규칙에 걸려 버린 값: ${버려진.join(', ')} `
      + '(서로 부분 문자열이거나 · 한 글자거나 · 기반 키워드와 같습니다)');
  }
  a.subKeywords = subs;
  if (persist) await saveArchetypesToStorage();   // 🧪 하네스는 영속 계층을 건드리지 않는다 (규칙 122·267)
  console.info(`[카드군] ✍️ [${a.name}]의 하위 키워드: ${subs.length ? subs.join(' · ') : '(지웠습니다)'}`);
  return subs;
}

/**
 * 🎭 **한 카드군의 연계를 직접 정한다** (DECISIONS #243).
 *
 * 유저 신고: `explainArchetype('태양폭풍')`이 `1/1 overload`로 나온다.
 * 🐛 #238의 부팅 보수가 `discharge` → `overload`로 바꿔 **저장**한 뒤에 #240이 정책을
 *    "짝을 붙인다"로 바꿨다. 이미 돌아간 마이그레이션은 정책을 바꿔도 **되돌아오지 않는다** —
 *    원래 의도(`discharge`)가 데이터에서 지워졌기 때문이다.
 *
 * ⚠️ 그렇다고 `overload`를 일괄로 되돌리면 안 된다. `overload`는 #154가 **일부러 남긴**
 *    닫힌 형태이고, 그걸 고른 카드군까지 덮으면 유저가 고른 것을 지운다(규칙 297).
 *    그래서 **하나만 직접 정하는 길**을 연다 — `setSubKeywords`와 같은 처방(규칙 300).
 *
 * ⚠️ 손으로 넣어도 **정제 규칙은 같다**: 모르는 액션은 버리고(규칙 196으로 콘솔에 남긴다),
 *    충전 경제가 성립하는지 `demoteChargeAxes`를 지난다.
 * ⚠️ 빈 배열이면 **지운다** — 평평한 대표 하나로 돌아간다.
 * ⚠️ 쓰기가 있으니 `{ persist: false }`를 함께 둔다 (규칙 267 — 하네스가 그걸 쓴다).
 *
 * @example setThemeCombos('태양폭풍의 잔영', [{ action:'stockpile' }, { action:'discharge', trigger:'charged', scaling:'perCharge' }])
 */
export async function setThemeCombos(nameOrId, list = [], { persist = true } = {}) {
  const a = (state.archetypesList || []).find(x => x.id === nameOrId || x.name === nameOrId)
    || (state.archetypesList || []).find(x => String(x.name || '').includes(nameOrId));
  if (!a) {
    console.warn(`[카드군] 🎭 "${nameOrId}" 카드군을 찾지 못했습니다. 있는 것: `
      + (state.archetypesList || []).map(x => x.name).join(', '));
    return null;
  }

  const raw = Array.isArray(list) ? list : [];
  const 버려진 = [];
  const 정제 = raw.map(c => {
    const 원본 = typeof c === 'string' ? c : (c && c.action);
    const action = normalizeComboAction(원본);
    if (!action) { 버려진.push(String(원본)); return null; }
    return { action, trigger: c && c.trigger, scaling: c && c.scaling,
      ...(c && Array.isArray(c.statuses) ? { statuses: filterComboStatuses(c.statuses) } : {}) };   // 💫 연계별 상태이상 (#258)
  }).filter(Boolean);
  if (버려진.length) console.warn(`[카드군] 🎭 모르는 연계라 버렸습니다: ${버려진.join(', ')}`);

  if (정제.length === 0) {
    delete a.combos;                                   // 평평한 대표 하나로 되돌린다
    if (persist) await saveArchetypesToStorage();
    console.info(`[카드군] 🎭 [${a.name}]의 연계 목록을 지웠습니다 (대표 "${a.comboAction}" 하나만 남습니다).`);
    return readThemeCombos(a);
  }

  // 충전 경제가 성립하는지 확인하고 필요하면 고친다 — 손으로 넣어도 관문은 같다
  const fixed = demoteChargeAxes({ ...a, combos: 정제 });
  if (fixed.demoted) console.info(`[카드군] ⚡ ${a.name}: ${fixed.demoted}`);
  a.combos = fixed.combos;
  a.comboAction = fixed.comboAction;                   // 대표는 늘 첫째 (규칙 206)
  a.comboTrigger = fixed.comboTrigger;
  a.comboScaling = fixed.comboScaling;
  if (a.synergy) a.synergy.type = fixed.comboAction;

  if (persist) await saveArchetypesToStorage();
  console.info(`[카드군] 🎭 [${a.name}]의 연계: `
    + fixed.combos.map(c => `${c.action}(${c.trigger}/${c.scaling}${c.statuses && c.statuses.length ? ' · ' + c.statuses.join('+') : ''})`).join(' + '));
  return fixed.combos;
}

/**
 * 💫 **한 카드군의 상태이상 목록을 직접 정한다** (DECISIONS #256 — 규칙 300의 처방).
 *
 * 유저 질문: *"뇌염이면 감전 + 화상 아님?"* — 유저가 이미 답을 아는 카드군은 모델에게 물을
 * 이유가 없고, 나머지를 건드릴 이유도 없다.
 * ⚠️ 정제 규칙은 같다 — 봉쇄·없는 이름은 버리고 콘솔에 남긴다(규칙 196). 최대 `MAX_THEME_STATUSES`.
 * ⚠️ 빈 배열이면 목록을 지우고 대표 하나로 돌아간다.
 * ⚠️ `{ persist: false }`는 하네스용이다(규칙 267).
 *
 * @example setThemeStatuses('태양폭풍의 잔영', ['shock', 'burn'])
 */
export async function setThemeStatuses(nameOrId, list = [], { persist = true } = {}) {
  const a = (state.archetypesList || []).find(x => x.id === nameOrId || x.name === nameOrId)
    || (state.archetypesList || []).find(x => String(x.name || '').includes(nameOrId));
  if (!a) {
    console.warn(`[카드군] 💫 "${nameOrId}" 카드군을 찾지 못했습니다. 있는 것: `
      + (state.archetypesList || []).map(x => x.name).join(', '));
    return null;
  }
  const raw = Array.isArray(list) ? list : [list];
  const 허용 = comboStatusList();
  const 버려진 = raw.filter(s => !허용.includes(s));
  if (버려진.length) console.warn(`[카드군] 💫 쓸 수 없는 상태이상이라 버렸습니다: ${버려진.join(', ')} (고를 수 있는 것: ${허용.join(', ')})`);
  const 유효 = raw.filter(s => 허용.includes(s));
  if (유효.length > MAX_THEME_STATUSES) console.warn(`[카드군] 💫 최대 ${MAX_THEME_STATUSES}개입니다 — 앞의 ${MAX_THEME_STATUSES}개만 씁니다.`);

  if (유효.length === 0) {
    delete a.comboStatuses;
    if (persist) await saveArchetypesToStorage();
    console.info(`[카드군] 💫 [${a.name}]의 상태이상 목록을 지웠습니다 (대표 "${a.comboStatus}" 하나만 남습니다).`);
    return readThemeStatuses(a);
  }
  // 손으로 준 순서가 곧 대표 순서다 — 기존 대표를 앞에 세우지 않도록 대표부터 갈아 끼운다
  const 정제 = sanitizeThemeStatuses({ comboStatus: 유효[0], comboStatuses: 유효 });
  a.comboStatus = 정제.comboStatus;
  a.comboStatuses = 정제.comboStatuses;
  if (persist) await saveArchetypesToStorage();
  console.info(`[카드군] 💫 [${a.name}]의 상태이상: ${정제.comboStatuses.join(' + ')}`);
  return 정제.comboStatuses;
}

/**
 * 🔧 **옛 카드군에 하위 키워드를 붙인다** (DECISIONS #201·#202).
 *
 * 하위 키워드는 나중에 생겼다(#199). 이미 저장된 카드군은 `subKeywords`가 없어서
 * 영영 갈래를 못 받는다 — 새로 만들어지는 카드군만 혜택을 보는 셈이다.
 * 콘솔에서 `addSubKeywords()`로 미리 보고, 마음에 들면 `{ apply: true }`로 저장한다.
 *
 * ⚠️ **기본이 미리보기**다 (규칙 266). 갈래는 그 카드군의 정체성이 되고 앞으로 카드
 *    이름에 실린다 — 조용히 덮어쓰면 유저가 모르는 사이 카드군이 바뀐다.
 * ⚠️ **속성으로 거르지 않는다** (#202) — 갈래는 속성과 무관하다. 대신 **모델이 "이 카드군은
 *    갈래가 안 어울린다"고 답할 수 있게** 두고, 그 답을 존중한다. 갈래가 모든 카드군에
 *    어울리지는 않는다는 것이 유저의 지적이었다.
 * ⚠️ 이미 `subKeywords`가 있으면 건드리지 않는다.
 */
export async function addSubKeywords({ apply = false, only = null } = {}) {
  const { callOllamaChat } = await import('./ai-service.js');
  const 대상 = (state.archetypesList || []).filter(a => {
    if (Array.isArray(a.subKeywords) && a.subKeywords.length) return false;   // 이미 있다
    return !only || a.id === only || a.name === only;
  });
  if (대상.length === 0) { console.info('[카드군] 🔧 하위 키워드를 붙일 카드군이 없습니다.'); return []; }

  const 결과 = [];
  for (const a of 대상) {
    const base = a.keyword || readThemeKeywords(a)[0] || '';
    if (!base) continue;

    const prompt = `카드게임 카드군에 **하위 키워드(갈래)**를 지을지 정한다.
실제 TCG의 「HERO」 밑 「E・HERO」·「D・HERO」, 또는 "천체" 밑 "메테오"·"유성" 같은 구조다.

카드군 이름: ${a.name}
기반 키워드: ${base}
속성: ${(Array.isArray(a.elements) ? a.elements : [a.element]).filter(Boolean).join(', ')}
이 카드군은 이런 것이다: ${readArchetypeConcept(a) || '(설명 없음)'}

이 컨셉이 **여러 갈래로 나뉘는가**를 먼저 판단하라.
- 나뉜다면: 2~6개의 하위 키워드를 지어라.
- 한 덩어리라면: 빈 배열을 돌려라. **억지로 짓지 마라** — 안 어울리는 카드군에 갈래를 두면
  컨셉이 흐려진다.

⚠️ 기반 키워드 "${base}" 를 품지 않아도 된다 (메테오는 천체를 안 품는다). 같은 세계관의 다른 이름이면 된다.
⚠️ 무엇으로 가를지는 네가 정한다 — 속성·계보·분대·현상 무엇이든.
⚠️ 서로 한쪽이 다른 쪽에 포함되면 안 된다. 각 2~12자. 한국어로.

출력은 JSON 하나다: {"subKeywords": ["…", "…"]}  (안 어울리면 {"subKeywords": []})`;

    try {
      const out = await callOllamaChat({
        messages: [
          { role: 'system', content: '너는 카드게임 디자이너다. JSON 한 개만 출력한다.' },
          { role: 'user', content: prompt }
        ],
        temperature: 0.8
      });
      // 🐛 키 이름을 자주 흘린다 (#185) — 읽는 쪽이 넓어야 한다
      const raw = (out && (out.subKeywords || out.keywords || out.list)) || (Array.isArray(out) ? out : null);
      const subs = sanitizeSubKeywords(raw, base);
      if (subs.length < 2) {
        console.info(`[카드군] — [${a.name}] 갈래를 두지 않습니다 (모델 판단 또는 쓸 만한 것이 2개 미만)`);
        continue;
      }
      결과.push({ 카드군: a.name, 기반: base, 갈래: subs.join(' · ') });
      if (apply) a.subKeywords = subs;
    } catch (e) {
      console.warn(`[카드군] ⚠️ [${a.name}] 갈래 생성 오류:`, e.message);
    }
  }

  console.table(결과);
  if (apply) {
    await saveArchetypesToStorage();
    console.info(`[카드군] 🔧 ${결과.length}개 카드군에 하위 키워드를 저장했습니다.`);
  } else {
    console.info('[카드군] 👀 미리보기입니다. 저장하려면 addSubKeywords({ apply: true })');
  }
  return 결과;
}

export async function repairArchetypeRecords({ dryRun = false, silent = false } = {}) {
  const list = state.archetypesList || [];

  // 기본 카드군 정의를 data.js와 동기화 (속성 정책 등 신규 필드 반영)
  const defSync = dryRun ? [] : syncDefaultArchetypeDefinitions();
  if (defSync.length > 0 && !silent) {
    console.group(`[Archetype Sync] 🔃 기본 카드군 ${defSync.length}건 정의 갱신`);
    console.table(defSync);
    console.groupEnd();
  }
  const log = [];

  for (const arc of list) {
    const before = { name: arc.name, keyword: arc.keyword, comboAction: arc.comboAction };

    const fixedName = stripDecorations(arc.name);
    const fixedKeyword = sanitizeArchetypeKeyword(arc.keyword, fixedName);
    const fixedAction = normalizeComboAction(arc.comboAction)
      || normalizeComboAction(arc.synergy && arc.synergy.type)
      || inferComboActionFromText(arc.description || '');

    // 💫 상태이상 축은 나중에 생겼다(DECISIONS #136). 비워 두면 연계는 읽는 시점에 기본값을
    //    쓰는데 **설명문에는 아무것도 안 적혀** "적힌 것과 다르게 동작"한다 — 명시적으로 채운다.
    //    ⚠️ 비었거나 **기본값 그대로**일 때만 컨셉에서 다시 추론한다. 전부 기본값으로 밀면
    //       "산란의 모체"가 감전을 다루게 된다 — 유저 요청("컨셉에 맞게")의 정반대다.
    //       추론 결과가 값과 같아지면 멱등해진다.
    const fixedStatus = (arc.comboStatus && arc.comboStatus !== DEFAULT_COMBO_STATUS)
      ? normalizeComboStatus(arc.comboStatus)
      : inferComboStatusFromText(`${arc.name || ''} ${arc.keyword || ''} ${arc.description || ''}`);

    // 🏷️ 다중 키워드는 나중에 생겼다(DECISIONS #152). 목록이 비어 있으면 대표로 채운다 —
    //    비워 두면 `readThemeKeywords`가 대표를 대신 읽어 동작은 같지만, 저장된 값과
    //    읽히는 값이 갈려 있는 상태가 남는다 (상태이상 축을 채운 것과 같은 사정).
    const fixedKeywords = sanitizeThemeKeywords({ keyword: fixedKeyword, keywords: arc.keywords }).keywords;

    const changes = [];
    if (fixedName !== arc.name) changes.push(`이름 "${arc.name}" → "${fixedName}"`);
    if (fixedKeyword !== arc.keyword) changes.push(`키워드 "${arc.keyword}" → "${fixedKeyword}"`);
    if (JSON.stringify(fixedKeywords) !== JSON.stringify(arc.keywords || [])) {
      changes.push(`키워드 목록 → [${fixedKeywords.join(', ')}]`);
    }
    if (fixedAction !== arc.comboAction) changes.push(`콤보 "${arc.comboAction}" → "${fixedAction}"`);
    if (fixedStatus !== arc.comboStatus) changes.push(`상태이상 축 "${arc.comboStatus || '없음'}" → "${fixedStatus}"`);
    // 💫 목록은 **가진 카드군만** 정제한다 (DECISIONS #256). 옛 카드군에 한 칸짜리 목록을 새로 박지
    //    않는다 — 박아 두면 기본 카드군 정의(`syncDefaultArchetypeDefinitions`)가 대표를 바꿀 때
    //    옛 대표가 목록에 남아 둘째로 끌려온다. 없으면 `readThemeStatuses`가 대표로 한 칸을 만든다.
    const fixedStatuses = Array.isArray(arc.comboStatuses)
      ? readThemeStatuses({ comboStatus: fixedStatus, comboStatuses: arc.comboStatuses })
      : undefined;
    if (fixedStatuses && JSON.stringify(fixedStatuses) !== JSON.stringify(arc.comboStatuses)) {
      changes.push(`상태이상 목록 → [${fixedStatuses.join(', ')}]`);
    }

    // 🔑 다양성 축은 이름 키워드가 2종 이상일 때만 뜻이 있다 (DECISIONS #196).
    //    이미 저장된 카드군에도 적용한다 — [색채의 균열]이 키워드 1종인데 `keywordVariety`를
    //    들고 있어 **연계가 영원히 안 터지는** 상태였다(실측). 부팅 정산이 그걸 고친다(규칙 242).
    const variety = demoteKeywordVarietyAxes({ ...arc, keyword: fixedKeyword, keywords: fixedKeywords });
    if (variety.demoted) changes.push(variety.demoted);

    // ⚡ 충전을 쓰기만 하는 축도 이미 저장된 카드군에서 고친다 (DECISIONS #238 · 규칙 242).
    //    실측: [태양폭풍의 잔영]이 `discharge` + `perCharge`인데 충전을 만드는 액션이 없어
    //    **연계가 한 번도 안 터졌다**(5회 발동 전부 불발). #196과 같은 모양이다.
    //    ⚠️ 다양성 축 뒤에 돌린다 — 액션을 옮기면 조건·비례의 가부가 달라진다.
    const charge = demoteChargeAxes({ ...arc, comboAction: fixedAction,
      comboTrigger: variety.comboTrigger, comboScaling: variety.comboScaling });
    if (charge.demoted) changes.push(charge.demoted);

    if (changes.length === 0) continue;

    if (!dryRun) {
      arc.name = fixedName;
      arc.keyword = fixedKeyword;
      arc.keywords = fixedKeywords;
      arc.comboStatus = fixedStatus;
      if (fixedStatuses) arc.comboStatuses = fixedStatuses;
      // ⚡ 충전 보정이 **액션까지** 옮길 수 있다 (#238) — 그래서 `fixedAction`이 아니라 여기 값을 쓴다
      arc.combos = charge.combos;            // 🎭 목록이 권위다 (#240)
      arc.comboAction = charge.comboAction;
      arc.comboTrigger = charge.comboTrigger;      // 🔑 못 쓰는 다양성·충전 축은 내려간다 (#196·#238)
      arc.comboScaling = charge.comboScaling;
      if (arc.synergy) arc.synergy.type = charge.comboAction;
    }
    log.push({ 카드군: before.name, 수정: changes.join(' / ') });
  }

  // 카드 이름 정리 + 소속 정보 동기화 + 속성 정책 교정
  const cards = state.cardsCollection || [];
  let cardFixes = 0;
  const elementLog = [];
  const nameLog = [];
  // 이번 보수에서 이미 쓰인 카드 이름 (중복 방지)
  const usedNames = new Set();
  for (const card of cards) {
    const theme = list.find(a => a.id === card.themeId || a.name === card.themeName);

    // 🏷️ 타입에 안 맞는 이름 교정 (건축물인데 "심연의 그림자 암살자" 등)
    //    이름 정리보다 **먼저** 해야 키워드 삽입이 교정된 이름 위에서 돈다.
    const typeName = nameMatchesType(card.name, card.cardType || 'unit')
      ? card.name
      : fixCardName(card.name, card.cardType || 'unit');
    const nameTypeFixed = typeName !== card.name;

    // 기본 카드의 이름은 사람이 지은 것이라 떼지 않는다. 세라피나가 "성역의 수호사제" 소속이 되면서
    // 카드군 이름과 겹치는 앞머리가 통째로 잘려 "세라피나"만 남았다 (DECISIONS #266).
    const isStarterName = DEFAULT_STARTER_CARDS.some(s => s.id === card.id && s.name === card.name);
    let cleaned = isStarterName ? card.name : enforceKeywordInName(typeName, theme || null, card.cardType || 'unit');

    // 🐛 서로 다른 카드가 같은 이름으로 쌓여 있었다.
    //    (LLM이 카드군 이름을 그대로 카드 이름으로 써서 "심연의 그림자단"이 3장)
    //    acquireCard는 이름+카드군으로 중복을 판정하므로, 이름이 겹치면
    //    별개 카드가 중복으로 오인되거나 보관함에서 구분이 안 된다.
    //    같은 이름이 이미 있으면 다른 정체 단어로 다시 짓는다.
    if (usedNames.has(cleaned)) {
      for (let attempt = 0; attempt < 6 && usedNames.has(cleaned); attempt++) {
        cleaned = forceTypeHead(theme ? theme.name : cleaned, card.cardType || 'unit');
      }
      // 그래도 겹치면 속성으로 갈라준다 (무한 반복보다 낫다)
      if (usedNames.has(cleaned)) {
        const elName = (ELEMENT_LABELS[card.element] || card.element || '');
        cleaned = `${elName} ${cleaned}`.trim();
      }
    }
    usedNames.add(cleaned);

    // 🐛 카드군 속성 정책 위반 교정.
    //    카드팩이 카드군을 알기 전에 속성을 뽑아 저장하던 시절의 카드들은
    //    [심연의 그림자단](어둠/mono)에 화염·번개 카드가 섞여 있다.
    //    → card-pack.js에서 원인을 막았고, 여기서 기존 카드를 되돌린다.
    const elemFix = coerceCardElement(theme || null, card.element);
    const elementChanged = elemFix.changed && elemFix.element !== card.element;

    const nameSame = cleaned === card.name;
    const themeSame = !theme || (card.themeName === theme.name && card.themeKeyword === theme.keyword);
    if (nameSame && themeSame && !elementChanged) continue;

    // ⚠️ 로그는 값을 바꾸기 **전에** 남긴다 (안 그러면 dark → dark로 찍힌다)
    if (elementChanged) {
      elementLog.push({
        카드: card.name,
        카드군: theme ? theme.name : '-',
        변경: `${card.element} → ${elemFix.element}`
      });
    }
    if (nameTypeFixed) {
      nameLog.push({
        타입: card.cardType || 'unit',
        변경: `${card.name} → ${cleaned}`
      });
    }

    if (!dryRun) {
      card.name = cleaned;
      if (theme) {
        card.themeName = theme.name;
        card.themeKeyword = theme.keyword;
      }
      if (elementChanged) card.element = elemFix.element;
    }
    cardFixes++;
  }

  // ⚥ 성별 축은 나중에 생겼다 (DECISIONS #140). 비워 두면 읽는 시점에 추론되지만, 화면·크롭
  //    모달이 "자동"으로만 보여 유저가 무엇인지 알 수 없다 — 컨셉에서 추론해 **명시적으로** 채운다.
  //    유저가 직접 고른 값(#138 기록)은 건드리지 않는다.
  let sexFixes = 0;
  for (const card of cards) {
    if (card.sex || isUserEdited(card, 'sex')) continue;
    const inferred = inferCardSex(card);
    if (!dryRun) card.sex = inferred;
    sexFixes++;
  }

  if (elementLog.length > 0 && !silent) {
    console.group(`[Element Repair] 🎨 카드군 속성 정책 위반 ${elementLog.length}건 교정${dryRun ? ' (미리보기)' : ''}`);
    console.table(elementLog);
    console.warn('일러스트는 이전 속성으로 그려진 상태입니다. 그림까지 맞추려면 해당 카드를 다시 생성하세요.');
    console.groupEnd();
  }

  if (nameLog.length > 0 && !silent) {
    console.group(`[Name Repair] 🏷️ 타입과 안 맞는 이름 ${nameLog.length}건 교정${dryRun ? ' (미리보기)' : ''}`);
    console.table(nameLog);
    console.groupEnd();
  }

  if (!silent) {
    if (log.length === 0 && cardFixes === 0) {
      console.log('[Archetype Repair] ✅ 보수할 레코드 없음.');
    } else {
      console.group(`[Archetype Repair] 🧰 카드군 ${log.length}건 / 카드 ${cardFixes}건 보수${dryRun ? ' (미리보기)' : ''}`);
      if (log.length) console.table(log);
      console.groupEnd();
    }
  }

  // 🐛 `sexFixes`가 이 조건에 없었다 (DECISIONS #213). 성별만 달라진 경우 보정한 값이
  //    저장되지 않아 **매 부팅 같은 일을 다시** 했다 — #208(종족 되쓰기 누락)과 같은 모양이다.
  //    "센 것은 반드시 저장 조건에 넣는다"가 규칙 242의 짝이다.
  if (!dryRun && (log.length > 0 || cardFixes > 0 || sexFixes > 0 || defSync.length > 0)) {
    await saveArchetypesToStorage();
    if (cardFixes > 0 || sexFixes > 0) await saveCardsToStorage();
    if (window._renderGrimoire) window._renderGrimoire();
  }

  return { archetypes: log.length, cards: cardFixes, log, dryRun };
}

// ============================================================
// ⚖️ 보유 카드에 효과 예산 재적용 (1회성 마이그레이션)
// ------------------------------------------------------------
// 예산 시스템 도입 이전에 만들어진 카드는 등급에 안 맞는 효과를 갖고 있다.
// (RARE인데 무적/실드관통/처형을 동시에 보유 등)
// ============================================================
export const STORAGE_KEY_CARDS_BACKUP = 'novel_duelist_cards_backup_pre_rebalance';

/**
 * 💫 카드군의 상태이상 축을 정한다. (DECISIONS #211)
 *
 * 🐛 "값이 있으면 쓴다"가 아니라 **"선택지 안의 값이면 쓴다"**이다.
 *    실기에서 4B가 enum에 없는 `comboStatus: "none"`을 지어냈는데, 그걸 그대로
 *    `normalizeComboStatus`에 넣으면 기본값 `shock`으로 뭉개진다 — 이름·컨셉에서
 *    유추하는 것(`inferComboStatusFromText`)보다 **나쁜** 결과다.
 *    규칙 203과 같은 사정: 못 쓰는 값이면 값을 추측하지 말고 원래 경로로 떨어뜨린다.
 */
function pickComboStatus(themeData = {}, textForInference = '') {
  const said = themeData.comboStatus || themeData.themeComboStatus;
  if (comboStatusList().includes(said)) return normalizeComboStatus(said);
  return inferComboStatusFromText(textForInference);
}

/**
 * 💫 상태이상 **목록**을 정한다 (DECISIONS #256). 대표는 `pickComboStatus`가 정하던 그대로이고
 * (선택지 밖 값이면 추론으로 — #211), 모델이 `comboStatuses`를 줬으면 **쓸 수 있는 것만** 뒤에 붙인다.
 * ⚠️ 목록의 둘째가 선택지 밖이면 조용히 버리지 말고 콘솔에 남긴다(규칙 196).
 * @returns {{ comboStatus: string, comboStatuses: string[] }}
 */
function pickComboStatuses(themeData = {}, textForInference = '') {
  const said = themeData.comboStatuses || themeData.themeComboStatuses;
  const 목록 = Array.isArray(said) ? said : [];
  // 대표: 명시한 comboStatus가 쓸 수 있으면 그것, 아니면 목록의 첫 유효값, 그것도 없으면 추론
  const 허용 = comboStatusList();
  const 대표후보 = themeData.comboStatus || themeData.themeComboStatus;
  const 대표 = 허용.includes(대표후보) ? 대표후보
    : (목록.find(s => 허용.includes(s)) || pickComboStatus(themeData, textForInference));
  const 버려진 = 목록.filter(s => !허용.includes(s));
  if (버려진.length) console.info(`[카드군] 💫 쓸 수 없는 상태이상이라 뺐습니다: ${버려진.join(', ')}`);
  return sanitizeThemeStatuses({ comboStatus: 대표, comboStatuses: 목록 });
}

/** 🧪 하네스가 판정만 재도록 — 등록은 하지 않는다 (규칙 122) */
export const __test = { pickComboStatus, pickComboStatuses };

/**
 * LLM 응답(카드 JSON) → `registerNewArchetype` 페이로드. **조립하는 자리는 하나다.** (DECISIONS #211)
 *
 * 🐛 예전엔 카드팩과 연성소가 **각자** 객체 리터럴을 쌓았고, 예상대로 갈라졌다:
 *   · `comboStatus` — 두 프롬프트가 스키마로 요구하고 안내문까지 싣는데 **둘 다 안 넘겼다.**
 *     바로 옆 `comboTrigger`·`comboScaling`·`comboScope`는 넘기면서. 그래서 새 카드군의
 *     상태이상 축이 전부 키워드 추측 휴리스틱으로 정해졌다 (규칙 42).
 *   · `keywords`·`concept`·`subKeywords`·`comboKeywords` — **연성소만** 흘렸다. 그 결과
 *     연성소에서 만든 카드군은 늘 `concept: ''`이라 `archetypeBrief`가 공허했고(#183이 무의미),
 *     키워드가 1종이라 `demoteKeywordVarietyAxes`가 즉시 다양성 축을 내렸다(#196을 구조적으로 재생산).
 *
 * 규칙 42는 "응답에서 필드 읽기를 빠뜨리지 마라"인데, **생성 경로가 둘이면 빠뜨릴 자리도 둘**이다
 * (규칙 283). 조립기를 하나로 두는 것이 그걸 구조적으로 막는 유일한 방법이다.
 *
 * @param src       LLM이 준 카드 JSON (필드 이름은 프롬프트 스키마 그대로)
 * @param overrides 코드가 굴려 **이겨야 하는** 값 (속성 정책 등 — 규칙 108·240)
 */
export function buildArchetypePayload(src = {}, overrides = {}) {
  const payload = {
    id: src.themeId || null,
    name: src.themeName,
    keyword: src.themeKeyword,
    keywords: src.themeKeywords,            // 🏷️ 다중 이름 키워드 (규칙 206)
    concept: src.themeConcept,              // 📝 LLM이 쓴 자연어 설계 컨셉 (#183)
    subKeywords: src.subKeywords,           // 🔤 하위 키워드 (#202)
    comboKeywords: src.comboKeywords,       // 🎯 이 카드군이 다루는 효과 키워드 (#153)
    playstyle: src.themePlaystyle,          // 🎭 기계용 요약 (#182)
    comboAction: src.themeComboAction || src.comboAction,
    comboTrigger: src.comboTrigger,
    comboScaling: src.comboScaling,
    // 🎭 연계 목록 — 프롬프트가 요구했으면 **읽어야** 한다 (규칙 42 · DECISIONS #241).
    //    🐛 여기가 조립의 단일 관문이므로(#211) 빠뜨리면 팩 경로가 통째로 목록을 잃는다.
    combos: src.themeCombos || src.combos,
    comboScope: src.comboScope,
    comboScopeValue: src.comboScopeValue,
    comboStatus: src.comboStatus,           // 💫 inflict·spread·harvest가 읽는다 (#136)
    comboStatuses: src.comboStatuses,       // 💫 목록 — 읽지 않으면 스키마 칸이 죽는다 (#256 · 규칙 42)
    elementPolicy: src.elementPolicy,
    elements: src.elements,
    themeComboDesc: src.themeComboDesc || src.themeSynergyDesc
  };
  // ⚠️ 코드가 굴린 값이 이긴다 — 단 `undefined`로 덮지는 않는다 (규칙 108·240).
  for (const [k, v] of Object.entries(overrides)) {
    if (v !== undefined && v !== null) payload[k] = v;
  }
  payload.synergy = { desc: payload.themeComboDesc || `[${payload.name}] 카드군 연계` };
  return payload;
}

/**
 * 정산 결과를 카드에 되쓴다. (DECISIONS #208)
 *
 * ⚠️ **위 감지 목록(`costChanged`·`statsChanged`·`racesChanged`…)과 한 쌍이다.**
 *    감지한 축을 여기서 안 되쓰면 그 카드는 **매 부팅 영원히** 다시 감지된다 —
 *    그때마다 보관함 전체(실측 6.4MB)를 깊은 복사해 백업하고 재저장한다.
 *
 * 🐛 실제로 `racesChanged`가 그랬다. 건축물은 sanitize가 종족을 떼는데(#172) 되쓰기에
 *    `card.races`가 없어서, 종족 달린 건축물 카드가 매 부팅 "고쳤다"고 찍히고
 *    **실제로는 한 번도 안 고쳐졌다.** 규칙 242의 한 겹 안쪽이다 —
 *    감지 목록에 넣는 것만으로는 부족하고 **되쓰기에도** 넣어야 한다.
 *
 * 나머지 축(대상·설명·함정 발동조건)은 전부 `skill` 안에 있어 `card.skill`로 함께 간다.
 * 하네스 `부팅 정산` 스위트가 **멱등성**으로 이 쌍을 지킨다 (2회차에 0장).
 */
export function applyRebalanceFix(card, fixed) {
  card.skill = fixed.skill;
  card.skills = [fixed.skill];
  card.attack = fixed.attack;
  card.hp = fixed.hp;
  card.defense = fixed.defense;
  card.cost = fixed.cost;
  card.races = fixed.races || [];
  return card;
}

export async function rebalanceExistingCards({ dryRun = false, silent = false } = {}) {
  const cards = state.cardsCollection || [];
  const log = [];
  const touched = [];

  for (const card of cards) {
    const before = evaluateCardPower(card);

    // 🐛 예전에는 여기서 `if (!overBudget && !illegal) continue`로 걸렀다.
    //    그래서 **예산 초과만** 고쳤고, 반대 방향 — 값에 비해 마나를 과하게
    //    내는 카드 — 는 손대지 않았다. 코스트 하향(enforcePowerBudget 2-a)이
    //    생긴 뒤로는 그쪽도 고칠 수 있다.
    //    ("6마나 커먼 소환수, 효과 없음" 같은 카드가 보관함에 쌓여 있었다)
    //
    //    ⚠️ 모든 카드를 무조건 통과시키지는 않는다. 실제로 **달라지는 것이
    //       있을 때만** 기록한다. 안 그러면 멀쩡한 카드까지 설명문이
    //       다시 쓰이는 등 불필요한 변경이 생긴다.
    const fixed = sanitizeAndClampCardData(card);
    const after = evaluateCardPower(fixed);

    const oldSkill = (card.skills && card.skills[0]) || card.skill || {};
    const newSkill = fixed.skill || {};
    const costChanged = before.cost !== after.cost;
    const effectsChanged = before.effects.length !== after.effects.length;
    const statsChanged = (card.attack || 0) !== (fixed.attack || 0)
      || (card.hp || 0) !== (fixed.hp || 0)
      || (card.defense || 0) !== (fixed.defense || 0);
    // 🐛 대상·설명 교정은 코스트나 효과 수를 바꾸지 않아 **감지되지 않았다.**
    //    ("자신 1체에 12 피해" 같은 카드가 보관함에 남아 있었다 → DECISIONS #74)
    const targetChanged = (oldSkill.targetSide || 'foe') !== (newSkill.targetSide || 'foe')
      || (oldSkill.targetScope || 'single') !== (newSkill.targetScope || 'single');
    // 🪤 발동조건이 붙거나 바뀌는 것도 감지해야 한다.
    //    🐛 이게 없어서 **발동조건 없는 死함정**이 재조정에 안 걸렸다
    //       (보관함 함정 6/6이 트리거 없이 남아 있었다).
    const trapChanged = (oldSkill.trapTrigger || '') !== (newSkill.trapTrigger || '');
    // 🏞️ 종족이 떼어지는 것도 감지해야 한다 (DECISIONS #172).
    //    🐛 감지 목록에 없으면 "종족만 달라지는" 카드는 조용히 건너뛰어져, 건축물에 붙어
    //       저장된 종족이 영영 남는다 — 위 `targetChanged`·`trapChanged`가 빠져 있던 것과 같다.
    const racesChanged = JSON.stringify(card.races || []) !== JSON.stringify(fixed.races || []);
    const descChanged = String(oldSkill.description || '') !== String(newSkill.description || '');
    if (!before.overBudget && before.illegal.length === 0
        && !costChanged && !effectsChanged && !statsChanged
        && !targetChanged && !descChanged && !trapChanged && !racesChanged) continue;

    log.push({
      카드: card.name,
      등급: card.rarity,
      타입: card.cardType || 'unit',
      '전(사용)': before.used,
      '후(사용)': after.used,
      '지불가능': after.affordable,
      '마나': `${before.cost} → ${after.cost}`,
      사유: before.overBudget ? '예산 초과'
        : costChanged ? '마나 과다'
        : trapChanged ? '함정 발동조건 보정'
        : targetChanged ? '대상 교정'
        : (effectsChanged || statsChanged) ? '효과/스탯 교정'
        : '설명문 교정',
      // 🔍 **어느 축이 달랐는지 전부** 적는다 (DECISIONS #228).
      //    🐛 `사유`는 우선순위 하나만 말해서, "매 부팅 또 뜬다"는 신고가 왔을 때
      //       무엇이 되쓰이지 않는지 알 수가 없었다 — #208을 고치고도 재발했다.
      //       되쓰기(`applyRebalanceFix`)가 못 고치는 축이 있으면 여기 이름이 남는다.
      축: [before.overBudget && '예산초과', before.illegal.length > 0 && '등급위반',
           costChanged && '코스트', effectsChanged && '효과수', statsChanged && '스탯',
           targetChanged && '대상', descChanged && '설명문', trapChanged && '함정조건',
           racesChanged && '종족'].filter(Boolean).join('+'),
      제거됨: before.effects.filter(e => !after.effects.some(a => a.key === e.key)).map(e => e.label).join(', ')
    });
    touched.push({ card, fixed });
  }

  if (!silent) {
    if (log.length === 0) console.log('[Balance] ✅ 재조정이 필요한 카드 없음 (예산 초과·마나 과다·효과 위반 모두 없음).');
    else {
      console.group(`[Balance] ⚖️ 카드 ${log.length}장 재조정${dryRun ? ' (미리보기)' : ''}`);
      console.table(log);
      console.groupEnd();
    }
  }

  if (dryRun || log.length === 0) return { count: log.length, log, dryRun };

  // 되돌릴 수 있도록 스냅샷을 먼저 남긴다.
  // 카드 효과를 지우는 파괴적 작업이므로 백업 없이 실행하면 안 된다.
  await dbSave(STORAGE_KEY_CARDS_BACKUP, {
    savedAt: new Date().toISOString(),
    cards: JSON.parse(JSON.stringify(cards))
  });

  touched.forEach(({ card, fixed }) => applyRebalanceFix(card, fixed));

  await saveCardsToStorage();
  if (window._renderGrimoire) window._renderGrimoire();
  if (!silent) {
    console.log('[Balance] 되돌리려면 콘솔에서 restoreCardsBackup() 실행.');
  }
  return { count: log.length, log };
}

// ⏪ 재조정 직전 카드 스냅샷으로 복원
export async function restoreCardsBackup() {
  const backup = await dbLoad(STORAGE_KEY_CARDS_BACKUP);
  if (!backup || !Array.isArray(backup.cards)) {
    console.warn('[Balance] 복원할 카드 백업이 없습니다.');
    return false;
  }
  state.cardsCollection = backup.cards;
  await saveCardsToStorage();
  console.log(`[Balance] ⏪ ${backup.savedAt} 시점 카드 ${backup.cards.length}장으로 복원했습니다.`);
  if (window._renderGrimoire) window._renderGrimoire();
  return true;
}

// ============================================================
// 🔄 카드군 초기화
// ------------------------------------------------------------
// LLM이 만든 카드군을 전부 지우고 기본 카드군(data.js)만 남긴다.
// 게이트·임베딩이 없던 시절에 쌓인 이상한 카드군을 청소하고
// 처음부터 다시 쌓고 싶을 때 쓴다.
//
// ⚠️ 카드는 기본적으로 보존한다. NovelAI 이미지 생성 비용이 들어간 자산이다.
//    소속만 잃고 '범용 카드'가 되며, 이후 카드군에 다시 편입시킬 수 있다.
// ============================================================
export const STORAGE_KEY_RESET_BACKUP = 'novel_duelist_archetypes_backup_pre_reset';

/**
 * @param opts.keepDefaults  기본 카드군 8종 유지 (기본 true)
 * @param opts.deleteCards   소속 카드까지 삭제 (기본 false — 범용으로 전환만)
 * @param opts.dryRun        미리보기
 */
export async function resetArchetypes({ keepDefaults = true, deleteCards = false, dryRun = false } = {}) {
  const list = state.archetypesList || [];
  const cards = state.cardsCollection || [];

  const defaultIds = new Set(DEFAULT_THEME_ARCHETYPES.map(d => d.id));
  const survivors = keepDefaults
    ? list.filter(a => defaultIds.has(a.id))
    : [];
  const removed = list.filter(a => !survivors.some(s => s.id === a.id));
  const removedIds = new Set(removed.map(a => a.id));

  const affectedCards = cards.filter(c => c.themeId && removedIds.has(c.themeId));

  const summary = {
    제거될_카드군: removed.map(a => `${a.name} (kw:${a.keyword})`),
    유지될_카드군: survivors.map(a => a.name),
    영향받는_카드: affectedCards.length,
    카드_처리: deleteCards ? '삭제' : '범용으로 전환 (보존)'
  };

  if (dryRun) {
    console.group('[Archetype Reset] 미리보기');
    console.log(summary);
    console.groupEnd();
    return { ...summary, dryRun: true };
  }

  if (removed.length === 0 && affectedCards.length === 0) {
    console.log('[Archetype Reset] ✅ 제거할 카드군이 없습니다.');
    return { ...summary, removed: 0 };
  }

  // 되돌릴 수 있도록 스냅샷
  await dbSave(STORAGE_KEY_RESET_BACKUP, {
    savedAt: new Date().toISOString(),
    archetypes: JSON.parse(JSON.stringify(list)),
    cards: JSON.parse(JSON.stringify(cards))
  });

  if (deleteCards) {
    const keepIds = new Set(cards.filter(c => !(c.themeId && removedIds.has(c.themeId))).map(c => c.id));
    state.cardsCollection = cards.filter(c => keepIds.has(c.id));
    state.activeDeckCardIds = (state.activeDeckCardIds || []).filter(id => keepIds.has(id));
  } else {
    affectedCards.forEach(c => {
      c.themeId = null;
      c.themeName = null;
      c.themeKeyword = null;
      c.isGeneric = true;
      if (c.theme) delete c.theme;
    });
  }

  state.archetypesList = survivors.length > 0 ? survivors : [...DEFAULT_THEME_ARCHETYPES];

  // 임베딩 벡터도 함께 정리
  await clearAllEmbeddings();
  resetEmbeddingCache();

  await saveArchetypesToStorage();
  await saveCardsToStorage();
  await saveActiveDeckToStorage();
  await ensureArchetypeEmbeddings({ silent: false });

  console.group(`[Archetype Reset] 🔄 카드군 ${removed.length}개 제거, 카드 ${affectedCards.length}장 ${deleteCards ? '삭제' : '범용 전환'}`);
  console.table(removed.map(a => ({ 제거된_카드군: a.name, 키워드: a.keyword, 속성: a.element })));
  console.log('되돌리려면 콘솔에서 restoreArchetypeReset() 실행.');
  console.groupEnd();

  if (window._renderGrimoire) window._renderGrimoire();
  return { ...summary, removed: removed.length };
}

/** ⏪ 초기화 직전 스냅샷으로 복원 */
export async function restoreArchetypeReset() {
  const backup = await dbLoad(STORAGE_KEY_RESET_BACKUP);
  if (!backup || !backup.archetypes) {
    console.warn('[Archetype Reset] 복원할 백업이 없습니다.');
    return false;
  }
  state.archetypesList = backup.archetypes;
  state.cardsCollection = backup.cards;
  await saveArchetypesToStorage();
  await saveCardsToStorage();
  resetEmbeddingCache();
  await ensureArchetypeEmbeddings({ silent: false });
  console.log(`[Archetype Reset] ⏪ ${backup.savedAt} 시점으로 복원했습니다.`);
  if (window._renderGrimoire) window._renderGrimoire();
  return true;
}

/**
 * 🎯 이 속성으로 쓸 **기존 카드군 하나**를 미리 고른다 (DECISIONS #112).
 *
 * 🐛 왜 코드가 고르나: 예전엔 프롬프트에 후보 6개를 싣고 LLM에게 고르게 했다.
 *    그런데 이름은 LLM이 **먼저** 짓고 카드군은 뒤에 붙으므로, 유사도 게이트가
 *    제안한 카드군을 다른 것으로 흡수하면 이름과 소속이 어긋난다.
 *    실측: "화염 …"이라 지어 놓고 소속이 [심연의 그림자단]인 카드가 계속 나왔다.
 *    카드군을 **먼저** 정해 프롬프트에 박으면 이름이 처음부터 그 카드군답게 나온다
 *    (효과 성향·함정 조건·종족과 같은 방식 — 규칙 108·123).
 *
 * ⚠️ 이 속성을 **허용하는** 카드군만 고른다. 그래야 `coerceCardElement`가
 *    나중에 속성을 갈아치우지 않는다 — 그 교정이 이름 모순의 다른 절반이었다.
 *
 * @returns 카드군 객체, 또는 null(후보가 없으면 예전처럼 LLM에게 맡긴다)
 */
/**
 * @param opts.from 후보를 좁힌다 (없으면 `state.archetypesList` 전체).
 *   👹 보스 덱이 쓴다 — **보관함에 카드가 실제로 있는** 카드군만 넘겨야 한다 (DECISIONS #250).
 *   ⚠️ 가중 추첨은 여기 한 곳이다. 호출부에서 직접 고르지 마세요 — #171의 `1/허용속성수`
 *      가중이 빠져 다속성 카드군이 다시 판을 독차지한다 (규칙 26).
 */
export function pickArchetypeForElement(element, { rand = Math.random, from = null } = {}) {
  const 후보 = Array.isArray(from) ? from : (state.archetypesList || []);
  const list = 후보.filter(a => a && a.id && a.name && isElementAllowed(a, element));
  if (list.length === 0) return null;
  // 🎯 **속성 수로 나눠 가중한다** (DECISIONS #171).
  //    🐛 균등 추첨이었을 때, 6속성을 허용하는 다속성 카드군은 **어떤 속성 추첨에도**
  //       후보로 들어와서 mono 카드군의 6배를 가져갔다 — 실측으로 카드군 8개 중
  //       multi 둘이 전체의 **2/3**(각 33%)이었고 mono 여섯은 각 5.6%였다.
  //       유저 신고: *"카드군도 나오는 카드군만 나오는 것 같고"*.
  //    가중치를 `1/허용속성수`로 두면 각 카드군의 **전체 등장 확률**이 같아진다.
  //    ⚠️ 다속성 카드군을 후보에서 빼는 게 아니다 — 여전히 모든 속성에서 나오되,
  //       "아무 속성에서나 튀어나오는" 이득만 사라진다.
  const weights = list.map(a => 1 / elementBreadth(a));
  const total = weights.reduce((s, w) => s + w, 0);
  let roll = rand() * total;
  for (let i = 0; i < list.length; i++) {
    roll -= weights[i];
    if (roll < 0) return list[i];
  }
  return list[list.length - 1];
}

/** 이 카드군이 몇 속성을 받는가. 제약이 없으면 전 속성으로 친다(= 가장 넓다). */
function elementBreadth(theme) {
  const allowed = getAllowedElements(theme);
  return Math.max(1, allowed.length || Object.keys(ELEMENT_OPPOSITES).length);
}

/**
 * 🔎 **이 카드군의 연계가 기계적으로 무엇을 하는가.** (DECISIONS #237)
 *
 * 유저 질문: *"태양 폭풍의 잔영 카드군의 효과도 구현 한거야?"* — 화면에 보이는 것은 LLM이 쓴
 * **설명문**이고, 실제로 도는 것은 `comboAction` 하나다. 둘이 어긋나도 아무 오류가 안 난다.
 *
 * ⚠️ **연계 하나는 효과 하나만 한다**(규칙 212). 설명문이 두 가지를 약속하면 그중 하나는
 *    반드시 빈말이다 — `설명문이_더_약속하나`가 그걸 짚는다.
 * ⚠️ 읽기만 한다. 저장·수정을 하지 않는다.
 *
 * @param nameLike 카드군 이름의 일부 (비우면 전부)
 */
export function explainArchetype(nameLike = '') {
  const list = (state.archetypesList || [])
    .filter(a => !nameLike || String(a.name || '').includes(nameLike));
  if (list.length === 0) {
    console.warn(`[카드군] 🔎 "${nameLike}"에 맞는 카드군이 없습니다. 있는 것: `
      + (state.archetypesList || []).map(a => a.name).join(' / '));
    return [];
  }
  // 🎭 연계는 **여럿일 수 있다** (DECISIONS #240) — 목록을 한 칸씩 펼쳐 보인다.
  //    🐛 예전엔 `a.comboAction`(대표) 하나만 찍어서, 두 축을 가진 카드군의 **둘째가 안 보였다**.
  //       "이 카드군이 무엇을 하는가"를 묻는 진단이 절반만 답하고 있었다 (규칙 116·206).
  const rows = [];
  for (const a of list) {
    const combos = readThemeCombos(a);
    const 설명 = readArchetypeConcept(a) || a.description || '';
    // 설명문이 **연계 수보다 많은 일**을 약속하는가 — 연계 하나는 효과 하나만 한다(규칙 212).
    //    ⚠️ 문턱을 연계 수에서 유도한다 — 2연계 카드군이 두 가지를 말하는 것은 정상이다.
    const 약속수 = (설명.match(/(?:하며|하고|또한|동시에|\+|및)/g) || []).length;
    const 과약속 = 약속수 > combos.length;
    combos.forEach((c, i) => {
      const spec = ARCHETYPE_COMBO_ACTIONS[c.action];
      rows.push({
        이름: i === 0 ? a.name : '　↳',                      // 같은 카드군의 둘째 줄임을 눈으로 알게
        '연계': `${i + 1}/${combos.length}`,
        '실제로 도는 것': spec ? `${c.action} (${spec.label})${c.statuses && c.statuses.length ? ' · ' + c.statuses.join('+') : ''}` : '❌ 없음',   // 💫 연계별 상태이상 (#258)
        발동조건: c.trigger,
        증가방식: c.scaling,
        // 아래 셋은 카드군 단위 축이라 첫 줄에만 찍는다 (같은 값을 반복하면 표가 읽기 어렵다)
        범위: i === 0 ? (a.comboScope || 'archetype') : '',
        상태이상축: i === 0 ? readThemeStatuses(a).join(' + ') : '',   // 💫 목록 전부 (#256)
        '설명문이 더 약속하나': i === 0
          ? (과약속 ? `⚠️ 설명문은 ${약속수 + 1}가지를 말하는데 연계는 ${combos.length}개다` : 'ok')
          : ''
      });
    });
  }
  console.table(rows);
  return rows;
}
