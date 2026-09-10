// image-prompt-ui.js - 🖼️ 프롬프트 편집기 UI **한 벌** (DECISIONS #120)
//
// 연성소(카드 1장)와 크롭 모달(기존 카드 리롤)이 같은 편집기를 쓴다.
// 🐛 두 화면에 각각 태그 칸을 두면 반드시 갈라진다 — 이 프로젝트에서 여러 번 그랬다
//    (`#forge-rarity`/`#custom-rarity` 두 칸이 값을 되쓰며 원을 그린 일 — 규칙 85).
//
// 칸 구성은 NovelAI를 따른다: **긍정 · 부정 · 캐릭터 프롬프트 0개 이상**.
//
// ⚠️ 값은 `innerHTML`이 아니라 `.value`로 넣는다. 프롬프트에는 LLM이 만든 문자열이 섞여 있어서
//    HTML에 그대로 끼우면 따옴표 하나로 깨진다 (금지사항 3).

import { PROMPT_MODES, DEFAULT_PROMPT_MODE, normalizePromptSpec, describePromptSpec, DEFAULT_NEGATIVE } from './image-prompt.js';
import { flavorNegativeTags } from './local-flavor.js';   // 🔒 코드가 항상 더하는 네거티브를 보여 주려고 읽는다

const FIELD_CLS = 'w-full bg-[#0d1020] border border-purple-500/40 focus:border-amber-400 rounded-xl p-2.5 text-[11px] text-white outline-none leading-relaxed';
const CHIP_CLS = 'px-2.5 py-1 rounded-lg text-[10.5px] font-bold border transition';

/**
 * 편집기를 host 안에 만든다. 이미 만들어져 있으면 값만 갱신한다.
 * @param host  담을 요소
 * @param spec  프롬프트 명세
 * @param opts  { idPrefix, onGenerate?(mode), compact? }
 */
export function renderPromptEditor(host, spec, opts = {}) {
  if (!host) return;
  const p = opts.idPrefix || 'ipe';
  const s = normalizePromptSpec(spec);

  if (host.dataset.ipeBuilt !== p) {
    host.dataset.ipeBuilt = p;
    host.innerHTML = `
      <div class="space-y-2">
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <p class="text-[10.5px] font-bold text-slate-300">🖼️ 이미지 프롬프트 <span id="${p}-summary" class="text-slate-500 font-normal"></span></p>
          <div class="flex items-center gap-1" id="${p}-modes"></div>
        </div>

        <div>
          <label class="text-[10px] text-emerald-300 font-bold">긍정 프롬프트</label>
          <textarea id="${p}-positive" rows="3" class="${FIELD_CLS}"
            placeholder="비우면 TIPO가 전부 채웁니다. 적으면 위 모드에 따라 보강하거나 그대로 보냅니다."></textarea>
        </div>

        <div>
          <label class="text-[10px] text-rose-300 font-bold">부정 프롬프트</label>
          <textarea id="${p}-negative" rows="2" class="${FIELD_CLS}" placeholder="빼고 싶은 것 (선택). 생성 뒤 실제로 보낸 것이 여기 적힙니다."></textarea>
          <!-- 🔒 코드가 항상 붙이는 몫 — 읽기 전용으로 **보여만** 준다 (DECISIONS #122).
               🐛 예전엔 생성 직후에만 띄워서, 모달을 다시 열면 사라졌다("부정 프롬이 안 보인다").
                  이제 렌더할 때마다 계산해 **항상** 보인다 — 생성 전에도 무엇이 붙을지 알 수 있다. -->
          <div id="${p}-neg-forced-box" class="mt-1">
            <p class="text-[9.5px] text-slate-500">🔒 여기에 <b>코드가 항상 더하는 것</b> (지워도 다시 붙습니다)</p>
            <pre id="${p}-neg-forced" class="text-[9.5px] font-mono leading-snug whitespace-pre-wrap text-slate-400 bg-black/50 p-1.5 rounded-lg border border-slate-700/60 max-h-16 overflow-y-auto"></pre>
          </div>
          <!-- 🔒 긍정에서 잘라낸 태그 — 조용히 지우지 않는다 (DECISIONS #125) -->
          <div id="${p}-stripped-box" class="hidden mt-1">
            <p class="text-[9.5px] text-amber-400">✂️ 긍정에서 제외된 태그 <span class="text-slate-500">— 성인 등급에서 막는 항목입니다</span></p>
            <pre id="${p}-stripped" class="text-[9.5px] font-mono leading-snug whitespace-pre-wrap text-amber-300/80 bg-black/50 p-1.5 rounded-lg border border-amber-900/60 max-h-14 overflow-y-auto"></pre>
          </div>
        </div>

        <div class="space-y-1.5">
          <div class="flex items-center justify-between">
            <label class="text-[10px] text-cyan-300 font-bold">캐릭터 프롬프트 <span class="text-slate-500 font-normal">— 0개부터 가능</span></label>
            <button type="button" id="${p}-add-char" class="${CHIP_CLS} bg-cyan-950 text-cyan-200 border-cyan-600/60 hover:bg-cyan-900">+ 캐릭터 추가</button>
          </div>
          <div id="${p}-chars" class="space-y-1.5"></div>
        </div>
      </div>`;

    // 모드 토글 — 생성 버튼이 이 값을 읽는다
    const modeBox = host.querySelector(`#${p}-modes`);
    for (const m of Object.values(PROMPT_MODES)) {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.mode = m.key;
      b.className = CHIP_CLS;
      b.textContent = m.label;
      b.title = m.hint;
      b.addEventListener('click', () => {
        host.dataset.ipeMode = m.key;
        paintModes(host, p);
        paintSummary(host, p);
      });
      modeBox.appendChild(b);
    }

    host.querySelector(`#${p}-add-char`).addEventListener('click', () => {
      addCharRow(host, p, { prompt: '', negative: '' });
      paintSummary(host, p);
    });
    host.addEventListener('input', () => paintSummary(host, p));
  }

  // 값 채우기 (.value로 — 이스케이프 문제를 만들지 않는다)
  host.querySelector(`#${p}-positive`).value = s.positive;
  host.querySelector(`#${p}-negative`).value = s.negative;
  const charBox = host.querySelector(`#${p}-chars`);
  charBox.innerHTML = '';
  for (const c of s.characters) addCharRow(host, p, c);
  host.dataset.ipeMode = s.mode || DEFAULT_PROMPT_MODE;
  paintModes(host, p);
  paintForcedNegative(host, p);
  paintSummary(host, p);
}

/**
 * 🔒 "코드가 항상 더하는 것"을 계산해서 보여 준다 — **생성 전에도** 보인다 (DECISIONS #122·#125).
 * 기본 네거티브는 image-prompt.js의 상수, 팩이 더한 몫은 local-flavor에서 읽는다.
 */
function paintForcedNegative(host, p) {
  const pre = host.querySelector(`#${p}-neg-forced`);
  if (!pre) return;
  const parts = [DEFAULT_NEGATIVE, flavorNegativeTags().join(', ')].filter(Boolean);
  pre.textContent = parts.join(', ').replace(/_/g, ' ');
}

function addCharRow(host, p, c) {
  const box = host.querySelector(`#${p}-chars`);
  if (!box) return;
  const row = document.createElement('div');
  row.className = 'flex items-start gap-1.5';
  row.dataset.charRow = '1';
  const idx = box.children.length + 1;
  row.innerHTML = `
    <span class="text-[10px] text-slate-500 pt-2 shrink-0 w-4">${idx}</span>
    <div class="flex-1 space-y-1">
      <input type="text" data-char-prompt class="${FIELD_CLS}" placeholder="캐릭터 ${idx} — 예: 1girl, silver hair, red dress">
      <input type="text" data-char-negative class="${FIELD_CLS}" placeholder="이 캐릭터에서 뺄 것 (선택)">
    </div>
    <button type="button" data-char-remove class="${CHIP_CLS} bg-rose-950 text-rose-200 border-rose-700/60 hover:bg-rose-900 shrink-0 mt-1">−</button>`;
  row.querySelector('[data-char-prompt]').value = c.prompt || '';
  row.querySelector('[data-char-negative]').value = c.negative || '';
  row.querySelector('[data-char-remove]').addEventListener('click', () => {
    row.remove();
    renumberChars(host, p);
    paintSummary(host, p);
  });
  box.appendChild(row);
}

function renumberChars(host, p) {
  const rows = host.querySelectorAll(`#${p}-chars [data-char-row]`);
  rows.forEach((r, i) => {
    const n = r.querySelector('span');
    if (n) n.textContent = String(i + 1);
    const pi = r.querySelector('[data-char-prompt]');
    if (pi) pi.placeholder = `캐릭터 ${i + 1} — 예: 1girl, silver hair, red dress`;
  });
}

function paintModes(host, p) {
  const cur = host.dataset.ipeMode || DEFAULT_PROMPT_MODE;
  host.querySelectorAll(`#${p}-modes button`).forEach(b => {
    const on = b.dataset.mode === cur;
    b.className = `${CHIP_CLS} ${on
      ? 'bg-amber-500 text-black border-amber-300'
      : 'bg-[#191d33] text-slate-400 border-slate-700 hover:text-slate-200'}`;
  });
}

function paintSummary(host, p) {
  const el = host.querySelector(`#${p}-summary`);
  if (el) el.textContent = `— ${describePromptSpec(readPromptEditor(host, p))}`;
}

/** 편집기에서 명세를 읽는다 */
export function readPromptEditor(host, idPrefix = 'ipe') {
  if (!host) return normalizePromptSpec({});
  const p = idPrefix;
  const val = (sel) => { const el = host.querySelector(sel); return el ? el.value : ''; };
  const chars = [...host.querySelectorAll(`#${p}-chars [data-char-row]`)].map(r => ({
    prompt: (r.querySelector('[data-char-prompt]') || {}).value || '',
    negative: (r.querySelector('[data-char-negative]') || {}).value || ''
  }));
  return normalizePromptSpec({
    mode: host.dataset.ipeMode || DEFAULT_PROMPT_MODE,
    positive: val(`#${p}-positive`),
    negative: val(`#${p}-negative`),
    characters: chars
  });
}

/**
 * 🖼️ **진짜 보낸 프롬프트**를 칸에 되쓴다 — 칸이 시드가 아니라 기록이 되는 지점 (DECISIONS #120).
 *
 * 부정은 두 몫으로 나눠 쓴다 (DECISIONS #122):
 *   · `used.negative`       → 편집 가능한 칸 (유저가 적은 것 + SLM이 이 카드에서 걸러낸 것)
 *   · `used.negativeForced` → 읽기 전용 안내 (기본 품질 + 팩이 더한 몫 — 코드가 항상 붙인다)
 * 🐛 예전엔 부정을 아예 안 보여 줬다. "지울 수 있다고 착각한다"는 이유였지만, 그러면 실제로
 *    무엇이 나갔는지 알 수 없어 "칸은 기록이다"라는 약속이 절반만 지켜졌다 (유저 지적).
 */
export function writeUsedPrompt(host, used, idPrefix = 'ipe') {
  if (!host || !used) return;
  const p = idPrefix;
  const flash = (el) => {
    if (!el) return;
    el.classList.add('ring-2', 'ring-emerald-400');
    setTimeout(() => el.classList.remove('ring-2', 'ring-emerald-400'), 800);
  };
  const pos = host.querySelector(`#${p}-positive`);
  if (pos && used.positive) {
    pos.value = used.positive;
    flash(pos);
  }
  const neg = host.querySelector(`#${p}-negative`);
  if (neg && used.negative !== undefined) {
    neg.value = used.negative;
    flash(neg);
  }
  // 🔒 코드가 붙인 몫 — 실제로 보낸 값으로 갱신한다 (렌더 때 이미 계산해 뒀지만 실측값이 더 정확하다)
  const forcedPre = host.querySelector(`#${p}-neg-forced`);
  if (forcedPre && used.negativeForced) forcedPre.textContent = used.negativeForced;

  // ✂️ 긍정에서 잘라낸 태그 — 조용히 지우지 않는다
  const strBox = host.querySelector(`#${p}-stripped-box`);
  const strPre = host.querySelector(`#${p}-stripped`);
  if (strBox && strPre) {
    const list = Array.isArray(used.strippedTags) ? used.strippedTags : [];
    if (list.length > 0) {
      strPre.textContent = list.join(', ');
      strBox.classList.remove('hidden');
    } else {
      strBox.classList.add('hidden');
    }
  }
  if (Array.isArray(used.characters)) {
    const box = host.querySelector(`#${p}-chars`);
    if (box) {
      box.innerHTML = '';
      for (const c of used.characters) addCharRow(host, p, c);
    }
  }
  paintSummary(host, p);
}
