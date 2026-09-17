// card-naming.js - 카드 타입에 어울리는 이름 규칙
//
// 문제: 구조물 카드에 "심연의 그림자 암살자" 같은 **소환수 이름**이 붙었다.
//       주문 카드에 인물 이름이 붙기도 했다.
//
// 원인 셋:
//   1) 카드팩이 baseConcept를 cardType과 **무관하게** 골랐다.
//      (구조물 롤인데 "그림자 속의 암흑 뱀파이어" 컨셉을 받음)
//   2) LLM 프롬프트에 타입별 작명 규칙이 없었다.
//   3) LLM이 규칙을 어겨도 걸러내는 검사가 없었다.
//
// 이 모듈이 셋 다 담당한다. 작명 규칙을 바꾸고 싶으면 **여기 한 곳만** 고치세요.
//
// 한국어 카드 이름은 **끝 단어가 정체를 결정한다** ("~의 암살자" / "~의 제단").
// 그래서 접미 어휘로 판정한다.

// 🔤 낱말을 갈아 끼우면 조사가 어긋난다 (규칙 170·220). korean-grammar는 import 0이라 순환이 없다.
import { fixParticles } from './korean-grammar.js';

/**
 * 타입별 작명 규칙.
 *
 *   head      — 이름 끝에 와야 하는 어휘 (이게 카드의 정체를 말한다)
 *   forbidden — 이 타입에 쓰면 안 되는 어휘 (다른 타입의 head)
 *   label     — 한국어 타입명
 *   guide     — LLM에게 줄 지시문
 *   fallback  — 규칙 위반 시 이름을 재조립할 때 쓸 접미사
 */
export const CARD_TYPE_NAMING = {
  unit: {
    label: '소환수',
    head: ['검사', '검성', '암살자', '마도사', '대마도사', '사제', '수호사제', '기사', '성기사',
           '용병', '전사', '무투가', '궁수', '대궁수', '마왕', '군주', '여왕', '왕', '사도',
           '발키리', '드래곤', '흑염룡', '비룡', '골렘', '슬라임', '해골', '망령', '뱀파이어',
           '엘프', '요정', '정령', '수호자', '파수꾼', '추적자', '사냥꾼', '광전사', '술사',
           '마녀', '무녀', '성녀', '신관', '집행자', '처형자', '수확자', '방랑자', '순례자'],
    forbidden: ['제단', '첨탑', '수정탑', '요새', '성벽', '결계', '신전', '분수대', '포탑', '철옹성',
                '술', '격', '파', '진', '의식', '주문', '일격', '스트라이크', '폭발',
                '함정', '올가미', '매복', '역습', '반격', '봉인'],
    guide: '살아 있는 것의 이름. 끝 낱말이 **누구인지**를 말하게 하라 — 직책·종족·고유명 무엇이든 좋다.',
    // 🎨 예시는 **서로 다른 모양**이어야 한다 — 이게 곧 템플릿이 되기 때문이다 (아래 주석 참고)
    samples: [['홑묶음', '무쇠 파수꾼'], ['관형절', '이름을 잃은 검성'], ['서술형', '별을 삼킨 드래곤'],
              ['고유명', '잿불 사냥개 카엘'], ['소유격', '심연의 암살자 레이븐']]
  },
  spell: {
    label: '주문',
    head: ['술', '주술', '마술', '비술', '격', '일격', '타격', '파', '폭발', '폭격', '강림',
           '의식', '주문', '선언', '각인', '봉인술', '수확술', '연성', '해방', '개방',
           '스트라이크', '버스트', '노바', '레이', '블래스트', '웨이브', '스톰', '리프'],
    forbidden: ['검사', '검성', '암살자', '마도사', '사제', '기사', '용병', '전사', '발키리',
                '드래곤', '골렘', '마녀', '군주', '마왕', '수호자',
                '제단', '첨탑', '요새', '성벽', '결계', '신전', '포탑',
                '함정', '올가미', '매복'],
    guide: '한순간 일어나는 **일**의 이름. 끝 낱말이 그 현상을 가리키게 하라 (사람도 건물도 아닌 것).',
    samples: [['홑묶음', '메테오 스트라이크'], ['관형절', '별이 지는 밤'], ['서술형', '숨결 하나로 태우다'],
              ['수량', '천 개의 칼날'], ['소유격', '칠흑의 영혼 수확술']]
  },
  structure: {
    label: '건축물',
    // 🏞️ 구조물만이 아니라 **지형**도 필드다 (DECISIONS #172) — 건축물은 판에 깔리는 배경이다.
    //    지형 낱말이 없으면 "얼어붙은 설원" 같은 멀쩡한 필드 이름이 타입 혼동으로 교정됐다.
    head: ['제단', '첨탑', '수정탑', '탑', '요새', '철옹성', '성', '성벽', '결계', '신전',
           '사원', '분수대', '포탑', '방벽', '관문', '문', '보루', '주둔지', '거점',
           '유적', '묘소', '무덤', '심장부', '중추', '코어', '기지',
           '설원', '화산', '숲', '늪', '협곡', '황야', '폐허', '성역', '낙원', '벌판',
           '대지', '지대', '바다', '호수', '동굴', '터', '땅', '섬'],
    forbidden: ['검사', '검성', '암살자', '마도사', '사제', '기사', '용병', '전사', '발키리',
                '드래곤', '골렘', '마녀', '군주', '마왕', '뱀파이어', '엘프', '궁수',
                '술', '격', '일격', '스트라이크', '폭발',
                '함정', '올가미', '매복'],
    guide: '그 판에 **깔리는 장소**의 이름. 끝 낱말이 지형이나 구조물을 가리키게 하라 (사람이 아닌 것).',
    samples: [['홑묶음', '잿빛 성벽'], ['관형절', '해가 들지 않는 협곡'], ['서술형', '아무도 없는 신전'],
              ['고유명', '카르낙 관문'], ['소유격', '심연의 마왕 제단']]
  },
  trap: {
    label: '함정',
    head: ['함정', '올가미', '매복', '역습', '반격', '봉인', '계략', '술책', '덫', '족쇄',
           '사슬', '결계진', '역전', '차단', '무효화', '응수', '보복', '저주'],
    forbidden: ['검사', '검성', '암살자', '마도사', '사제', '기사', '용병', '전사', '발키리',
                '드래곤', '골렘', '마녀', '군주', '마왕',
                '제단', '첨탑', '요새', '성벽', '신전', '포탑'],
    guide: '숨어 있다가 **되받아치는 것**의 이름. 끝 낱말이 덫·되갚음을 가리키게 하라.',
    samples: [['홑묶음', '무저갱 족쇄'], ['관형절', '되돌아오는 칼날'], ['서술형', '약속된 보복'],
              ['수량', '세 번째 응수'], ['소유격', '심연의 그림자 올가미']]
  }
};

export function getNamingSpec(cardType) {
  return CARD_TYPE_NAMING[cardType] || CARD_TYPE_NAMING.unit;
}

/**
 * 카드 이름 길이 상한. 작명에 관한 값은 **이 파일 한 곳**에서 나온다 (규칙 26).
 * 프롬프트도 이 값을 읽는다 — 🐛 예전엔 프롬프트가 "MAXIMUM 12"라고 따로 적어서,
 * 코드가 16까지 허용하는데 모델에게는 4글자를 덜 준 셈이었다.
 */
export const MAX_CARD_NAME_LEN = 16;

/**
 * LLM 프롬프트에 넣을 타입별 작명 지시문.
 *
 * 🐛 유저 지적: *"너무 멋없는 이름만 자꾸 나오네. 규칙이 LLM의 성능을 막는 느낌이야."*
 *    맞았다. 예전 지시문의 문제는 셋이었다.
 *
 *    ① **예시가 전부 한 모양이었다** (`A의 B C`: "홍련의 검성 아스카", "심연의 암살자 레이븐").
 *       바로 윗줄이 "Do NOT use repetitive formulas"였는데, 모델은 부정문보다 **예시**를
 *       따른다 — 그래서 나오는 이름이 전부 `~의 ~ ~`였다. 이제 예시를 **서로 다른 모양**으로
 *       주고 "골라 쓰라"고 말한다. 예시가 곧 문법이므로 이게 유일하게 효과 있는 손잡이다.
 *    ② **금지어를 8개씩 나열했다** — 4B 모델에게 금지어 나열은 프라이밍이고 주의를 먹는다
 *       (규칙 157). 타입 혼동은 어차피 `nameMatchesType`이 읽는 시점에 잡으므로,
 *       프롬프트에는 **끝 낱말이 무엇을 가리켜야 하는지**만 긍정문으로 말한다.
 *    ③ 소환수에 "**반드시** 직책이나 종족으로 끝낼 것"이라 했는데 코드는 그걸 요구하지
 *       않는다(블랙리스트 판정). 근거 없이 모델을 좁히던 문장이다.
 *
 * ⚠️ `samples`를 고칠 때 **전부 같은 모양으로 만들지 마세요.** 그 순간 다시 틀이 됩니다.
 */
/**
 * 🎲 이 카드 이름의 **모양**을 굴린다.
 *
 * 🐛 메뉴로는 안 된다. 모양 다섯 개를 이름 붙여 나열하고 "매번 바꿔라"라고 해도
 *    4B 모델은 가장 익숙한 틀(소유격 `A의 B`)로 수렴했다 — 실측으로 팩 5장이 전부 그랬다.
 *    이 저장소가 효과 성향·종족·함정 조건에서 이미 배운 것과 같다 (규칙 108·123):
 *    **코드가 굴려 사실로 지시한다.** "다양하게 하라"는 지시는 통하지 않는다.
 *
 * ⚠️ 강제(재작성)는 하지 않는다. 한국어 이름을 정규식으로 고치면 놓치거나 문장을
 *    망가뜨린다 (규칙 81·165). 굴려서 **하나만** 지시하는 데까지가 이 함수의 몫이다.
 */
export function rollNameShape(cardType = 'unit', rng = Math.random) {
  const list = getNamingSpec(cardType).samples || [];
  if (!list.length) return null;
  return list[Math.floor(rng() * list.length) % list.length][0];
}

/**
 * @param shape `rollNameShape`가 고른 모양. 주면 지시문이 **그 하나만** 말한다
 *              (메뉴를 주면 모델이 평균을 내서 익숙한 틀로 돌아간다).
 */
export function buildNamingRule(cardType, shape = null) {
  const spec = getNamingSpec(cardType);
  const picked = (spec.samples || []).find(([k]) => k === shape);
  if (picked) {
    return `- 이 카드는 **${spec.label}(${cardType})** 이다. 이름은 ${spec.guide}\n` +
           // ⚠️ 뒤에 조사를 붙이지 마세요 — "관형절으로"가 됩니다 (ㄹ받침 뒤는 '로', 규칙 170)
           `- 이름의 모양: **${picked[0]}** (시스템이 골랐다 — 반드시 따를 것).\n` +
           `  그 모양의 보기: "${picked[1]}" — 낱말은 베끼지 말고 **틀만** 가져올 것.\n` +
           `- ${MAX_CARD_NAME_LEN}자 이내.`;
  }
  // 🎨 모양에 **이름**을 붙여 선택지로 준다. 예시만 늘어놓으면 작은 모델은 평균을 내서
  //    가장 익숙한 틀(소유격 `A의 B`)로 수렴한다 — 실측으로 확인했다. 그래서 소유격은
  //    **맨 뒤**에 둔다: 첫 자리가 가장 세다.
  const lines = (spec.samples || []).map(([shape, ex]) => `  · ${shape}: "${ex}"`).join('\n');
  return `- 이 카드는 **${spec.label}(${cardType})** 이다. 이름은 ${spec.guide}\n` +
         `- 이름의 **모양을 매번 바꿔라.** 아래는 서로 다른 틀이고, 베끼지 말고 틀만 골라 쓴다:\n${lines}\n` +
         `- 짧아도(2글자) 길어도(${MAX_CARD_NAME_LEN}자) 좋다. 앞 카드와 같은 틀을 반복하지 않는다.`;
}

/** 소환수를 뺀 나머지 타입의 head 총집합 — "사물 이름"으로 끝났다는 신호 */
const NON_UNIT_HEADS = ['spell', 'structure', 'trap']
  .flatMap(t => CARD_TYPE_NAMING[t].head);

/**
 * 이름이 이 타입에 어울리는가.
 *
 * 🐛 예전에는 "다른 타입 단어를 **포함**하지 않으면 통과"로 봤다. 두 방향으로 틀렸다.
 *   · 놓침: "홍련의 검성 아스카"(주문), "빙결의 대마도사 루시아"(건축물)가 통과했다.
 *           고유명사로 끝나서 끝단어 검사를 빠져나갔다.
 *   · 오탐: "심연의 마왕 제단"(건축물)을 막았다. 마왕은 수식어일 뿐 정체가 아니다.
 *
 * 한국어 카드 이름은 **끝 단어가 정체를 결정한다.** 그래서 기준을 뒤집었다:
 *   주문·건축물·함정 — 반드시 자기 타입의 head로 **끝나야** 한다.
 *   소환수           — 고유명사로 끝나는 게 자연스러우므로(아스카, 카엘)
 *                      "다른 타입의 head로 끝나지만 않으면" 통과.
 */
export function nameMatchesType(name = '', cardType = 'unit') {
  const n = String(name || '').trim();
  if (!n) return false;

  if (cardType === 'unit') {
    return !NON_UNIT_HEADS.some(w => n.endsWith(w));
  }
  const spec = getNamingSpec(cardType);
  // ✅ 자기 타입의 head로 끝나면 당연히 통과
  if (spec.head.some(w => n.endsWith(w))) return true;

  // 🐛 예전에는 여기서 끝이었다 — **화이트리스트**라서 목록에 없는 끝단어는 전부 갈아치웠다.
  //    한국어에는 주문·함정에 어울리는 낱말이 끝없이 많은데(화살·칼날·섬광·낙뢰·결계…) 목록은
  //    유한하므로, 멀쩡한 이름이 계속 교정됐다 (유저 지적):
  //      "보옥수의 결정 화살" → "보옥수의 결정 주문"      ← 화살이 목록에 없어서
  //      "히어로의 역습 결계" → "히어로의 역습 족쇄"      ← 결계가 함정 목록에 없어서
  //    고치려던 문제는 "건축물인데 이름이 암살자" 같은 **타입 혼동**이었다. 그건 `forbidden`
  //    (= 다른 타입의 정체 단어)로 잡힌다. 그래서 판정을 **블랙리스트**로 뒤집었다:
  //    금지어로 끝나지만 않으면 통과한다 — 목록에 없는 새 낱말도 자유롭게 쓸 수 있다.
  return !spec.forbidden.some(w => n.endsWith(w));
}

/** 이 이름이 정확히 어떤 타입처럼 보이는지 (진단용) */
export function detectNameType(name = '') {
  const n = String(name || '').trim();
  for (const [type, spec] of Object.entries(CARD_TYPE_NAMING)) {
    if (spec.head.some(w => n.endsWith(w))) return type;
  }
  return null;
}

/**
 * 타입에 안 맞는 이름을 고친다.
 *
 * 통째로 새로 짓지 않고 **수식어는 살린다** — LLM이 만든 분위기를 버리면 아깝다.
 *   "심연의 그림자 암살자" (구조물)  →  "심연의 그림자 제단"
 *
 * @param {string} name      원래 이름
 * @param {string} cardType  unit|spell|structure|trap
 * @param {function} rand    0~1 난수 함수 (전투 밖이라 Math.random 기본값)
 */
export function fixCardName(name = '', cardType = 'unit', rand = Math.random) {
  const spec = getNamingSpec(cardType);
  let n = String(name || '').trim();
  if (!n) n = spec.label;

  if (nameMatchesType(n, cardType)) return n;

  // 끝에 붙은 **다른 타입의 정체 단어**를 떼어낸다.
  // 긴 단어부터 지워야 "대마도사"가 "마도사"보다 먼저 잡힌다.
  const others = Object.entries(CARD_TYPE_NAMING)
    .filter(([t]) => t !== cardType)
    .flatMap(([, s]) => s.head)
    .sort((a, b) => b.length - a.length);
  for (const w of others) {
    if (n.endsWith(w)) { n = n.slice(0, -w.length).trim(); break; }
  }

  // 소환수 이름은 고유명사로 끝난다 ("심연의 암살자 카엘").
  // 위에서 못 떼어냈다면 마지막 토큰이 고유명사이므로 그것도 버린다.
  if (n === String(name || '').trim()) {
    const parts = n.split(/\s+/).filter(Boolean);
    if (parts.length > 1) n = parts.slice(0, -1).join(' ');
  }

  // 떼고 남은 꼬리 조사 정리 ("심연의 그림자 " / "~의")
  n = n.replace(/[의,\s]+$/g, '').trim();

  // ⚠️ 판정에는 1글자 head('술','격','파')도 쓰지만 **이름을 지을 때는 쓰지 않는다.**
  //    "홍련의 검성 격" 같은 어색한 이름이 나온다.
  const pool = spec.head.filter(w => w.length >= 2);
  const head = pool[Math.floor(rand() * pool.length)] || spec.label;
  if (!n) return head;
  return `${n} ${head}`;
}

/**
 * 컨셉 문구가 어떤 타입에 어울리는지 추정한다.
 * 카드팩이 cardType에 맞는 컨셉을 고르는 데 쓴다.
 * (판정 못 하면 null — 아무 타입에나 써도 되는 중립 컨셉)
 */
export function conceptTypeHint(concept = '') {
  return detectNameType(concept);
}

/**
 * 타입 정체 단어를 **무조건** 붙인다.
 *
 * fixCardName()은 이름이 타입에 맞으면 그대로 두지만,
 * "카드 이름이 카드군 이름 그 자체"인 경우엔 그래도 이름 구실을 못 한다.
 *   "심연의 그림자단" (소환수) → 타입 판정은 통과하지만 카드 이름이 아니다
 * 이럴 때 쓴다.
 *
 * @param base    수식어로 쓸 문구 (카드군 이름 등)
 * @param rand    0~1 난수
 */
export function forceTypeHead(base = '', cardType = 'unit', rand = Math.random) {
  const spec = getNamingSpec(cardType);
  // 카드군 이름의 집단 접미사를 떼어 수식어로 만든다 ("심연의 그림자단" → "심연의 그림자")
  let stem = String(base || '').trim().replace(/(기사단|결사|사단|단|군|대|회)$/, '').trim();
  stem = stem.replace(/[의,\s]+$/g, '').trim();

  const pool = spec.head.filter(w => w.length >= 2);
  const head = pool[Math.floor(rand() * pool.length)] || spec.label;
  return stem ? `${stem} ${head}` : head;
}

// ============================================================
// 🎨 이름의 속성 낱말을 최종 속성에 맞춘다 (DECISIONS #112)
// ============================================================
//
// 🐛 카드팩은 **카드군을 알기 전에** 팩 속성 목록에서 element를 먼저 뽑는다.
//    LLM이 그 속성으로 이름을 짓고("화염의 …"), 그 뒤에
//      ① 카드군이 유사도 게이트에 흡수되거나(제안한 카드군 ≠ 최종 카드군)
//      ② `coerceCardElement`가 카드군 정책에 맞춰 속성을 갈아치운다
//    그런데 수리는 **스킬 설명문에만** 걸려 있었다. 이름은 그대로 남았다.
//    → "화염 어쩌구"인데 소속이 [심연의 그림자단]인 카드가 계속 나왔다 (유저 지적).
//
// ⚠️ 카드군 키워드를 이름에 **끼워 넣지 않는다** (금지사항 7b). 소속 판정 권위는 `themeId`다.
//    여기서 하는 일은 **모순을 없애는 것**뿐이다 — 속성 낱말만 최종 속성의 것으로 바꾼다.

/**
 * 속성별 이름 낱말. 앞쪽이 대표 표기이고 나머지는 LLM이 즐겨 쓰는 변형이다.
 * ⚠️ 짧은 낱말(불·물)은 넣지 않는다 — "불멸"·"물결" 같은 무관한 이름을 망친다.
 */
export const ELEMENT_NAME_WORDS = {
  fire:      ['화염', '작열', '홍련', '염화', '업화', '불꽃', '화룡', '적염'],
  water:     ['빙결', '심해', '서리', '한파', '결빙', '수룡', '창해'],
  lightning: ['뇌명', '전격', '번개', '뇌전', '천둥', '뇌룡', '섬광'],
  holy:      ['성광', '신성', '성역', '광휘', '천상', '축복'],
  dark:      ['암흑', '심연', '흑야', '어둠', '암야', '흑염', '나락'],
  nature:    ['녹야', '자연', '수풀', '대지', '삼림', '녹음', '야생']
};

/**
 * 🔤 이 이름이 **이미 그 속성으로 읽히는가.** (DECISIONS #235)
 *
 * 🐛 예전엔 `ELEMENT_NAME_WORDS[element]`에 **글자까지 똑같은 낱말**이 있어야만 "이미 맞다"로
 *    봤다. 그래서 유저 실측에서 이런 일이 났다:
 *
 *      `대지를 태운 뇌염의 화신` (lightning) → `뇌명를 태운 뇌염의 화신`
 *
 *    "뇌염"은 누가 봐도 번개인데 목록에 든 것은 뇌명·뇌전·뇌룡이라 못 알아봤고, 그래서
 *    멀쩡한 이름에 번개 낱말을 **하나 더** 박아 넣었다 (유저: *"이거 이름 괜찮은데 너무
 *    바꿔 버리는 것 같네"*).
 *
 * 그래서 낱말이 아니라 **어간(첫 글자)**으로 본다 — 뇌명·뇌전·뇌룡의 어간 `뇌`가 "뇌염"에 있다.
 *
 * ⚠️ 이 판정의 오탐은 **안전한 쪽**이다: "이미 맞다"고 잘못 보면 이름을 **그대로 두는** 것이라
 *    최악이 "덜 고침"이다. 반대로 놓치면 멀쩡한 이름이 망가진다 — 규칙 81·165·197이
 *    한국어 이름을 정규식으로 고치지 말라고 적은 바로 그 이유다.
 * ⚠️ 그래서 어간은 **그 속성 자기 목록**에서만 뽑는다. 속성마다 따로 재므로
 *    "전사"의 `전`이 불 카드를 번개로 읽는 일은 없다 (불 어간에 `전`이 없다).
 */
export function readsAsElement(name = '', element = 'fire') {
  const text = String(name || '');
  const words = ELEMENT_NAME_WORDS[element];
  if (!text || !words) return false;
  if (words.some(w => text.includes(w))) return true;
  return words.some(w => w.length > 1 && text.includes(w[0]));
}

/** 이름 안에서 **최종 속성이 아닌** 속성 낱말을 찾는다. @returns {{word, from}|null} */
export function findConflictingElementWord(name = '', element = 'fire') {
  const text = String(name || '');
  for (const [key, words] of Object.entries(ELEMENT_NAME_WORDS)) {
    if (key === element) continue;
    for (const w of words) {
      if (text.includes(w)) return { word: w, from: key };
    }
  }
  return null;
}

/**
 * 이름의 속성 낱말을 최종 속성의 대표 낱말로 바꾼다.
 * 최종 속성 낱말이 이미 이름에 있으면 건드리지 않는다 (중복 방지).
 *
 * @returns {{ name, changed, from, word }}
 */
export function retuneNameToElement(name = '', element = 'fire') {
  const orig = String(name || '');
  const target = ELEMENT_NAME_WORDS[element];
  if (!target) return { name: orig, changed: false };
  // ① 이미 그 속성으로 읽히면 **그대로 둔다** — 낱말이 아니라 어간으로 본다 (DECISIONS #235)
  if (readsAsElement(orig, element)) return { name: orig, changed: false };

  const hit = findConflictingElementWord(orig, element);
  if (!hit) return { name: orig, changed: false };

  // ② 낱말을 갈아 끼우면 **조사가 어긋난다** — "서리를" → "화염**를**"이 그대로 나갔다.
  //    받침이 바뀌었으니 조사도 다시 맞춘다 (규칙 170·220). 🐛 유저 실측: "뇌명를 태운".
  const next = fixParticles(orig.split(hit.word).join(target[0]));
  return { name: next, changed: next !== orig, from: hit.from, word: hit.word };
}
