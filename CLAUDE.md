# Novel Duelist — AI 에이전트용 안내

작업을 시작하기 전에 이 파일을 읽으세요. 상세 내용은 `docs/`에 있습니다.

| 문서 | 언제 읽나 |
|---|---|
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | 구조 파악, 어느 파일을 고칠지 판단 |
| [`docs/CONVENTIONS.md`](docs/CONVENTIONS.md) | 기능 추가 전 (**금지사항 포함**) |
| [`docs/DECISIONS.md`](docs/DECISIONS.md) | 기존 코드를 되돌리거나 바꾸기 전 |
| [`docs/TROUBLESHOOTING.md`](docs/TROUBLESHOOTING.md) | 뭔가 안 될 때 |
| [`docs/AI-MODELS.md`](docs/AI-MODELS.md) | LLM/이미지 생성 관련 작업 |

---

## 프로젝트 한 줄 요약

로컬 LLM(Ollama)이 카드를 기획하고 NovelAI가 일러스트를 그리는, 빌드 스텝 없는
바닐라 ES 모듈 웹 카드게임.

## 실행

```bash
./run_game.ps1
```

`file://`로 열면 CORS로 안 됩니다. 반드시 HTTP(포트 5173)로 서빙하세요.

빌드·테스트·린트 명령이 **없습니다.** 파일 저장 → 브라우저 새로고침이 전부입니다.

---

## 🚫 이것만은 하지 마세요

1. **카드군에 스탯 보너스를 붙이지 마세요.** 오토체스가 아니라 유희왕식 연계를
   지향합니다. 과거에 `bonusAtk`을 "죽은 코드 버그"로 오해해 되살렸다가 다시
   제거한 이력이 있습니다 → [DECISIONS #4](docs/DECISIONS.md)

2. **상태이상을 즉발 HP 차감으로 구현하지 마세요.** 반드시 `applyStatus()`로
   등록하세요. 안 그러면 카드에 적힌 "3턴 지속"과 실제 동작이 어긋납니다.

3. **LLM이 만든 문자열을 이스케이프 없이 HTML에 넣지 마세요.**
   `escapeHtml()` / `escapeJsString()`을 쓰세요.

4. **`window.event`를 쓰지 마세요.** 비표준이라 모듈 경로에서 `undefined`입니다.


5. **전투 로직에서 `Math.random()`을 쓰지 마세요.** `battleRng()`를 쓰세요 —
   P2P 락스텝 동기화가 깨집니다. → [DECISIONS #28](docs/DECISIONS.md)

6. **`state.playerHp`를 직접 만지지 마세요.** `side.hp`를 쓰세요 —
   진영을 바꿔 끼울 수 없게 됩니다. → [DECISIONS #29](docs/DECISIONS.md)
7. **새 카드 생성 경로를 만들면 `coerceCardElement()`를 반드시 끼우세요.** 안 넣으면
   어둠 카드군에 화염 카드가 섞입니다. → [DECISIONS #50](docs/DECISIONS.md)

7b. **카드 이름에 카드군 키워드를 강제로 붙이지 마세요.** 소속 판정 권위는 `themeId`입니다.
   → [DECISIONS #17](docs/DECISIONS.md)

8. **새 효과 키워드는 `config.js`의 `EFFECT_COSTS`에 반드시 등록하세요.** 누락하면
   등급 제한 없이 아무 카드에나 붙는 밸런스 구멍이 됩니다. → [DECISIONS #14](docs/DECISIONS.md)

9. **`_archive/`를 근거로 판단하지 마세요.** 로드되지 않는 참고용 사본입니다.
   항상 `js/`를 보세요.

10. **태그 SLM 출력을 정제 없이 NovelAI에 넣지 마세요.** 판권 캐릭터, 모순 태그
    (`red hair`+`blue hair` 동시), `blurry` 같은 유해 태그가 섞여 나옵니다.
    반드시 `cleanSlmTags()`를 거치세요. → [DECISIONS #44](docs/DECISIONS.md)

11. **NovelAI 프롬프트에서 소괄호 `()`를 벗기지 마세요.** NovelAI의 가중치 문법은
    `{}`/`[]`이고 `()`는 Stable Diffusion WebUI 문법입니다. `flame (weapon)`은
    정상적인 Danbooru 태그 이름입니다. → [DECISIONS #47](docs/DECISIONS.md)

12. **전장 마크업을 복제하지 마세요.** id가 두 벌이 되면 renderBattleUI가 숨겨진
    쪽을 갱신해 화면이 조용히 안 바뀝니다. `battle-arena.js`가 노드를 옮깁니다.
    → [DECISIONS #58](docs/DECISIONS.md)

13. **상대 손패 내용이나 다음 수를 UI에 노출하지 마세요.** 숨은 정보입니다.
    장수만 공개합니다. → [DECISIONS #56](docs/DECISIONS.md)

14. **상대 행동은 `applyFoeAction()` 하나로 들어옵니다.** PvE 봇(`boss-ai.js`)도 PvP
    원격도 같은 파이프를 지나 `playCardFor(side)`·`resolveAttack(side)`·`endTurn(side)`에
    닿습니다. 상대 카드를 다른 함수로 내면 한쪽만 고쳐지는 일이 반복됩니다 — 예전
    `playBossCard`/`playFoeCardPvp` 두 벌이 그랬습니다. → [DECISIONS #94](docs/DECISIONS.md)

15. **차단한 판권 태그를 네거티브 프롬프트로 보내지 마세요.** 캐릭터만이 아니라
    그 **그림체 전체**를 밀어내서 결과가 나빠집니다. → [DECISIONS #45](docs/DECISIONS.md)

---

## 자주 하는 작업의 진입점

| 하고 싶은 것 | 고칠 파일 |
|---|---|
| 새 카드군 연계 추가 | `js/archetype-combos.js` + `PLAYSTYLE_BY_ACTION`(archetype-identity.js) — 프롬프트·셀렉트는 파생된다 |
| 카드군 속성 정책 / 발동조건 / 증가방식 | `js/archetype-identity.js` **한 곳** |
| 카드군 플레이스타일 (덱 설계도) | `js/archetype-identity.js`의 `ARCHETYPE_PLAYSTYLES` |
| 건축물 패시브 · 오라 | `js/config.js`의 `buildStructurePassive` + `js/battle-engine.js`의 오라 계산 |
| 카드군 초기화 · 병합 · 보수 | `js/archetype-service.js` (콘솔에서 `resetArchetypes()`) |
| 전투 진영 공용 동작 (마나·드로우·슬롯) | `js/combat-side.js` |
| 양 진영 공용 상수 (슬롯 4·손패 7·가시 턴·처형 배수) | `js/battle-rules.js` (import 0) |
| 턴 경계 (마나 성장·드로우·감쇠·버프 감소) | `js/battle-engine.js`의 `startTurn(side)` / `endTurn(side)` |
| 직접공격(directAttack) 판정 | `js/card-keywords.js` **한 곳** (엔진·렌더러·상세가 공유) |
| 효과 대상 해석 (지정/전체/무작위) | `js/skill-effects.js`의 `resolveEffectTargets()` **한 곳** |
| 설명문 거짓말 관문 | `js/config.js`의 `findDescriptionLies()` **한 곳** |
| PvE / PvP 차이 (봇 vs 원격) | `initBattle({ foe })`의 `controller` — 규칙은 한 벌, 차이는 **컨트롤러**만 |
| 등급·마나·효과 밸런스 | `js/config.js`의 `RARITY_POWER` + `EFFECT_COSTS` |
| 덱 마나 커브 (코스트 분포) | `js/config.js`의 `COST_CURVE_WEIGHTS` |
| 봇(보스) 판단 — 카드 선택·대상·콤보 스텝·격노·램프(`BOSS_RAMP`) | `js/boss-ai.js` **한 곳** |
| 카드 타입별 예산 (소환수/건축물/마법/함정) | `js/config.js`의 `TYPE_POWER` **한 곳** |
| 효과 **크기**의 값 (피해 28 vs 8) | `js/config.js`의 `EFFECT_MAGNITUDE` **한 곳** |
| 전투 무작위 / 재현 | `js/rng.js` (`initBattle({seed})`) |
| 새 상태이상 추가 | `js/status-effects.js` **한 곳** |
| 공격 대상 강제 (매혹) | `js/status-effects.js`의 `forcedTarget` + `battle-engine.js`의 `resolveForcedTarget` |
| 사이클 단계·보상 토큰 (기생/공생) | `js/status-cycles.js`의 `STATUS_CYCLES` **한 곳** (`toHostSide`로 편을 뒤집습니다) |
| 종족 추가·이미지 태그·종족 시너지 | `js/races.js` **한 곳** (연계는 `comboScope: 'race'`) |
| 사이클을 누가 걸고 누가 걸리나 | `js/cycle-roles.js` **한 곳** (종족은 기본값만 제안) |
| LLM이 만든 종족 등록·병합·상한 | `js/race-service.js` **한 곳** (콘솔: `resetCustomRaces()`) |
| 상태이상 적용 범위 (소환수 전용 여부) | `js/status-effects.js`의 `entityOnly` + `config.js`의 `ENTITY_ONLY_STATUSES` |
| 스탯 체증·체감 곡선 | `js/config.js`의 `STAT_CURVE` |
| 새 스킬 뱃지 추가 | `js/card-renderer.js`의 `SKILL_BADGE_SPECS` |
| 밸런스 수치 조정 | `js/config.js`의 `RARITY_BALANCE_CAPS` **+ 프롬프트 텍스트도 함께** |
| 카드 생성 프롬프트 | `js/card-forge.js`(1장) / `js/card-pack.js`(5장) |
| 카드 타입별 프롬프트 규칙 | `js/card-type-rules.js` **한 곳** |
| 한국어 어법 교정 (조사·활용) | `js/korean-grammar.js` **한 곳** |
| 설명문 2단계 생성 · 검증 | `js/card-describe.js` **한 곳** |
| LLM 파라미터 | `js/ai-service.js`의 `callOllamaChat()` |
| 이미지 태그 규칙 (규칙 기반) | `js/dan-tag-gen.js` |
| 이미지 프롬프트 명세 (긍정·부정·캐릭터·모드) | `js/image-prompt.js` **한 곳** |
| 프롬프트 편집기 UI (연성소·크롭 공용) | `js/image-prompt-ui.js` **한 곳** |
| 태그 SLM · 작가/화풍 · 판권 정책 | `js/tag-slm.js` **한 곳** |
| 카드 타입별 작명 규칙 | `js/card-naming.js` **한 곳** |
| PvP 매칭 · 방 코드 UI | `js/pvp-ui.js` |
| 상대 행동 재생 (봇·원격 공용) | `js/battle-engine.js`의 `applyFoeAction()` → `playCardFor(side)` |
| 전장을 탭 사이로 옮기기 | `js/battle-arena.js` |
| 플레이어 프로필 · 초상 | `js/player-profile.js` / `js/profile-ui.js` |

## 핵심 불변식

- 전역 상태는 `storage.js`의 `state` **하나**. 리액티브가 없으므로 변경 후
  렌더 함수를 **직접 호출**해야 합니다.
- 전투 임시 상태(`sides`, `bossStatus`, `playerBuffs`, 함정 존 등)는 `battle-engine.js` 모듈
  지역 변수. `state`에 넣으면 저장소로 새어 나갑니다 (예외: 상대 마나 `state.bossMana`).
- `main.js`의 부팅 순서에는 의존성이 있습니다. `mergeDuplicateArchetypes()`는
  반드시 `loadInitialData()` **뒤에** 와야 합니다.
- 저장은 IndexedDB 우선 + localStorage 백업. 이미지가 base64라 5MB를 쉽게 넘깁니다.

## 검증 방법

테스트 프레임워크가 없습니다. 브라우저 콘솔에서 확인하세요.

전투 로직만이 아니라 **카드 생성·이름·프롬프트·제공자·종족·모듈 계약까지** 하네스가 지킵니다 (**1761항목**).
⚠️ 파일 이름(`battle-audit`)은 유산입니다 — 이 저장소의 **유일한 테스트 스위트**입니다:

```js
const A = await import('/_verify/battle-audit.js?v=' + Date.now()); await A.runAll();
```

반복 수정 중에는 관련 스위트만 좁혀 돌리고, **커밋 전에는 인자 없이 전체 2회**를 돌리세요:

```js
await A.runAll({ only: ['카드팩 추첨', '효과 요청 장부'] });
```

🧪 **카드 생성을 확인할 때는 팩을 열지 말고 실험실을 쓰세요** — `http://localhost:5173/_verify/card-lab.html`.
한 장만·그림 없이·축을 직접 지정해서 만들고, **실제로 나간 프롬프트와 LLM 원문 응답**을 보여 줍니다.
팩은 9~10분, 실험실은 100초 안팎입니다.

⚖️ **밸런스 수치를 바꾸기 전·후에는 재세요** (규칙 67·69·306) — `_verify/stalemate-sim.js`.
같은 보스·같은 덱으로 여러 판을 자동으로 돌려 **후반 손패·남은 마나·전장**을 냅니다.
⚠️ 새로고침 직후에 부르지 마세요 — 출전 덱이 아직 안 실렸으면 스스로 던집니다.

```js
const M = await import('/_verify/stalemate-sim.js?v=' + Date.now());
console.log((await M.measure()).요약);   console.table((await M.measure()).턴별);
```

스니펫은 [`docs/TROUBLESHOOTING.md`](docs/TROUBLESHOOTING.md) 마지막 절에 있습니다.

> **수정이 반영 안 되면 캐시입니다.** `await fetch('/js/파일.js', {cache:'reload'})`
> 후 새로고침하세요. 이게 가장 흔한 함정입니다.

## 코드 스타일

한국어 주석. **"왜"**를 남기세요 — "무엇"은 코드가 말합니다.
버그를 고쳤으면 `// 🐛 수정:` 으로 과거 동작을 적어두세요.

16. **건축물 오라를 `entity.attack`에 더해 저장하지 마세요.** 건축물이 죽어도
    보너스가 남습니다. 항상 읽는 시점에 `auraAttackBonus()`로 계산하세요.
    → [DECISIONS #67](docs/DECISIONS.md)

17. **건축물 패시브를 속성으로 분기하지 마세요.** 한 번 그렇게 했다가 자유도를
    죽여서 되돌렸습니다. 판단 주체는 **LLM > 카드군 플레이스타일** 순입니다.
    → [DECISIONS #67](docs/DECISIONS.md)

18. **카드팩 선택을 카드 id로 식별하지 마세요.** 중복 카드가 나오면 깨집니다.
    슬롯 인덱스(`data-pack-idx`)를 쓰세요. → [DECISIONS #68](docs/DECISIONS.md)

19. **`affordablePower`를 타입 없이 부르지 마세요.** 세 번째 인자가 카드 타입입니다.
    빼면 전부 소환수 예산으로 계산돼 타입별 분리가 무효가 됩니다.
    → [DECISIONS #69](docs/DECISIONS.md)

20. **`trapTrigger`에 비용을 매기지 마세요 (cost 0).** 발동조건은 제약이지 능력이
    아닙니다. 조건부 보상은 `TYPE_POWER.trap.budgetMult` 한 곳에서만 줍니다.
    → [DECISIONS #69](docs/DECISIONS.md)

21. **예산에 카드 타입 예외를 추가하지 마세요.** 예외가 필요해 보이면 거의 항상
    `TYPE_POWER` 수치가 잘못된 것입니다. 건축물 예외를 넣었다가 제거한 이력이
    있습니다. → [DECISIONS #69](docs/DECISIONS.md)

22. **`EFFECT_MAGNITUDE.perUnit`을 임의로 낮추지 마세요.** "커먼 등급 중간값 ≈ 1단위"
    기준으로 맞춰져 있습니다. 낮추면 **모든 카드가 비싸져** 코스트 곡선이 통째로
    올라갑니다. → [DECISIONS #70](docs/DECISIONS.md)

23. **`multiHit`을 `EFFECT_MAGNITUDE`에 추가하지 마세요.** `damage`가 이미
    총량(damage × multiHit)으로 값을 냅니다. 이중 청구가 됩니다.
    → [DECISIONS #70](docs/DECISIONS.md)

24. **효과 수치를 깎으면 설명문을 `describeSkillFromData`로 다시 쓰세요.**
    안 하면 카드에 28이라 적혀 있는데 20이 들어갑니다.
    📜 예전엔 `syncDescriptionNumbers`(산문의 숫자만 갈아 끼우기)를 돌리라고 적혀 있었지만,
       규칙 82·83이 산문 수리를 걷어낸 뒤 **아무도 부르지 않는 함수**로 남아 있다가 삭제됐습니다.
       규칙 텍스트는 이제 `describeSkillFromData`가 **다시 만듭니다** (DECISIONS #223).
    → [DECISIONS #70](docs/DECISIONS.md)

25. **소환수 상태이상을 두 곳에서 소모하지 마세요.** `tickMinionStatuses()`가
    유일한 소모 지점입니다. `refreshMinions`와 `resolveAttack`은 `blockedBy`
    플래그만 읽습니다. 두 번 소모하면 기절이 절반 턴만 갑니다.
    → [DECISIONS #72](docs/DECISIONS.md)

26. **상태이상 분류 목록을 손으로 복제하지 마세요.** `config.js`의
    `ENTITY_ONLY_STATUSES`·`BODY_BLOCKED_STATUSES`·`BENEFICIAL_STATUSES`·`BLOCKING_STATUSES`·
    `CYCLE_STATUSES`는 전부 **표에서 읽는 시점에 유도**됩니다. 분류를 바꾸려면
    `STATUS_EFFECTS`의 필드를 고치세요.
    🐛 예전엔 "순환 import를 피해 복제했다"고 적혀 있었지만 **그 순환은 없었습니다** —
    config.js는 이미 `STATUS_EFFECTS`를 import하고 있었고, 복제 때문에 팩이 넣은 약화
    상태이상이 지킬 수 없는 `bodyStatus` 할증을 받았습니다.
    → [DECISIONS #118](docs/DECISIONS.md)

27. **LLM 프롬프트(템플릿 리터럴) 안에서 백틱을 쓰지 마세요.** 리터럴이 조기
    종료돼 `SyntaxError`가 납니다. 큰따옴표를 쓰세요.
    → [DECISIONS #72](docs/DECISIONS.md)

28. **`STAT_CURVE`의 `pivot`을 옮기지 마세요.** pivot에서 선형과 같아지도록
    정규화돼 있어서, 옮기면 **모든 카드의 코스트가 움직입니다.**
    → [DECISIONS #71](docs/DECISIONS.md)

29. **소환수 피해 계산은 `damageEntity()` 한 곳입니다.** 수비력·오라·취약·감전이
    모두 여기서 처리됩니다. 우회해서 `currentHp`를 직접 깎으면 그 전부가 무시됩니다.
    → [DECISIONS #73](docs/DECISIONS.md)

30. **피해 로그에 요청값을 찍지 마세요.** `damageEntity`의 반환값(`dealt`)을 쓰고
    `describeDamageExtras()`로 근거를 붙이세요. 요청값을 찍으면 수비력·취약·감전이
    붙는 순간 로그가 거짓이 됩니다. → [DECISIONS #73](docs/DECISIONS.md)

31. **`targetSide`가 효과 성격과 맞는지 확인하세요.** 스킬 하나에 대상 진영은
    한 개뿐인데 한 카드에 성격이 다른 효과가 섞입니다. 해로운 효과에 `self`/`ally`,
    이로운 효과에 `foe`가 오면 `sanitizeAndClampCardData`가 교정합니다. 새 효과를
    추가하면 그 판정(`harmfulEffect`/`beneficialEffect`)에도 넣으세요.
    → [DECISIONS #74](docs/DECISIONS.md)

32. **`needsTargetPick`이 true인 효과는 `opts.picked`를 반드시 읽으세요.**
    heal이 이걸 어겨서 대상을 고르게 하고도 본체를 회복했습니다.
    → [DECISIONS #74](docs/DECISIONS.md)

33. **등급으로 코스트를 가두지 마세요.** 등급은 "그 코스트에서 얼마나 강한가"만
    정합니다. 코스트는 `COST_CURVE_WEIGHTS`에서 먼저 굴려 LLM에 넘깁니다.
    가두면 레어+ 카드가 1마나가 될 수 없어 **덱에서 저코스트가 사라집니다.**
    → [DECISIONS #75](docs/DECISIONS.md)

34. **`costLocked` 카드의 코스트를 예산으로 움직이지 마세요.** 대신 내용을 깎습니다.
    안 그러면 등급별 스탯 하한 때문에 1마나 카드가 전부 2마나로 밀립니다.
    → [DECISIONS #75](docs/DECISIONS.md)

35. **예산 정산 뒤에 효과를 되살리지 마세요.** 그러면 검사를 통과한 뒤 카드가
    조용히 예산을 넘깁니다. 효과가 없으면 **바닐라**(`isVanilla` + 플레이버)로
    두세요. → [DECISIONS #75](docs/DECISIONS.md)

36. **보스 소환수에도 소환 후유증을 적용하세요.** `summonedTurn`을 기록하고
    `refreshMinions`를 콤보 실행 **앞에** 부르세요. 뒤에 두면 이번 턴에 소환된
    소환수까지 풀려 후유증이 무효가 됩니다. → [DECISIONS #75](docs/DECISIONS.md)

37. **바닐라는 소환수 전용입니다.** 마법·함정·건축물은 효과가 전부라, 효과를 다
    지우면 발동해도 아무 일이 없는 백지 카드가 됩니다. 효과 제거 루프는
    비소환수의 **마지막 효과를 남깁니다.** → [DECISIONS #76](docs/DECISIONS.md)

38. **`describeSkillFromData`에 새 효과를 추가하면 `describeStructurePassive`에도
    넣으세요 (반대도).** 오라를 한쪽에만 넣어서 건축물이 빈 설명으로 나갔습니다.
    → [DECISIONS #76](docs/DECISIONS.md)

39. **`callOllamaChat`은 응답을 JSON으로 파싱합니다.** 평문을 요구하면 파싱에서
    통째로 실패합니다. 그리고 카드 정보는 **user 메시지**에 넣으세요 — system에만
    넣으면 4B 모델이 무시합니다. → [DECISIONS #76](docs/DECISIONS.md)

40. **설명문 검증은 스킬 필드가 아니라 `describeSkillFromData`의 결과(facts)를
    기준으로 하세요.** 필드로 대조하면 패시브·오라에서 오탐이 납니다.
    → [DECISIONS #76](docs/DECISIONS.md)

41. **`trapTrigger`를 효과로 세지 마세요.** 조건이지 능력이 아닙니다. 효과 수를
    셀 때 포함하면 **효과 0인 함정이 통과**합니다 (터져도 아무 일이 없음).
    → [DECISIONS #77](docs/DECISIONS.md)

42. **LLM 응답에서 필드를 읽는 것을 빠뜨리지 마세요.** 카드팩이 프롬프트로
    `trapTrigger`를 요구해놓고 응답에서 읽지 않아 **생성된 함정이 전부 死카드**였습니다.
    프롬프트에 필드를 추가하면 파싱·조립에도 반드시 함께 넣으세요.
    → [DECISIONS #77](docs/DECISIONS.md)

43. **설명문 2단계가 실패하면 1단계 원문을 남기지 말고 결정론적 문장으로 교체하세요.**
    sanitize는 원문이 있으면 숫자만 맞출 뿐 통째로 다시 쓰지 않습니다. 그래서
    "피해 160% 감소" 같은 미구현 서술이 살아남습니다.
    → [DECISIONS #77](docs/DECISIONS.md)

44. **프롬프트에 네 타입 규칙을 한꺼번에 싣지 마세요.** 타입은 생성 전에 정해지므로
    그 타입 규칙만 보냅니다 (`cardTypeRules()`). 다 보내면 LLM이 타입 특징을
    섞습니다 — 소환수에 함정식 효과, 함정에 소환수 문구가 나옵니다.
    → [DECISIONS #78](docs/DECISIONS.md)

45. **설명문 검증 패턴에 한국어 활용형을 넣으세요.** `/훔치/`는 "훔**친**다"를
    놓칩니다. 어간이 바뀌는 동사는 활용형도 함께 넣어야 합니다.
    → [DECISIONS #78](docs/DECISIONS.md)

46. **어법 검사에 임베딩을 쓰지 마세요.** 조사 오류는 임베딩상 0.997로 정문과
    거의 같습니다 (숫자 하나 바뀐 것보다 가깝습니다). 규칙 기반
    `korean-grammar.js`를 쓰세요. → [DECISIONS #79](docs/DECISIONS.md)

47. **카드 텍스트에 엔진 키를 그대로 쓰지 마세요.** `st.type`을 찍어서 카드에
    "freeze"가 나왔습니다. `STATUS_EFFECTS[type].name`처럼 한국어 이름을 쓰세요.
    → [DECISIONS #79](docs/DECISIONS.md)

48. **도발은 `readTaunt()`로만 판정하세요.** `taunt`가 카드 최상위와 `skill` 양쪽에
    존재합니다. 한쪽만 읽으면 조용히 무효가 됩니다 — 실제로 플레이어는 도발을
    **가질 수 없는** 상태였습니다. → [DECISIONS #80](docs/DECISIONS.md)

49. **전투 규칙은 UI가 아니라 해결 지점에서 강제하세요.** 도발 검사가
    `attackWithMinion`(목록 생성)에만 있어서 `resolveMinionAttack`은 주는 대로
    실행했고, PvP에서 도발을 넘어 때릴 수 있었습니다.
    → [DECISIONS #80](docs/DECISIONS.md)

50. **본체 공격 가능 여부는 `canAttackFace()`로만 판정하세요.** 전장에 소환수가
    있으면 본체를 칠 수 없습니다(유희왕식). 양 진영의 **해결 지점**에서 강제해야
    합니다 — UI 목록에만 두면 PvP 재생 경로가 뚫립니다.
    → [DECISIONS #81](docs/DECISIONS.md)

51. **연계 발동조건에서 `game.playerHp` 같은 필드를 직접 읽지 마세요.**
    `selfView(ctx)` / `foeView(ctx)`를 쓰세요. 직접 읽으면 보스 경로와 PvP 거울
    경로에서 조용히 **틀린 진영**을 봅니다. → [DECISIONS #83](docs/DECISIONS.md)

52. **대상 키를 만들면 그 키를 가진 DOM도 만드세요.** `collectTargetKeys`가
    `ally:N`/`self-face`를 돌려주는데 누를 곳이 없어서, 아군 대상 카드는
    **Esc 말고는 빠져나올 수 없었습니다.** → [DECISIONS #83](docs/DECISIONS.md)

53. **`makeMirroredGame`은 필드를 전부 뒤집으세요.** 일부만 뒤집으면 나머지는
    `undefined`이고, 그 결과가 조용히 번집니다 (`turnCount` 누락 → **NaN 피해**).
    → [DECISIONS #83](docs/DECISIONS.md)

54. **도발은 소환수를 노릴 때만 검사하세요.** 본체 지정까지 도발로 되돌리면
    `canAttackFace`가 통과시킨 `directAttack`을 바로 다음 줄이 부정합니다.
    → [DECISIONS #83](docs/DECISIONS.md)

55. **`export { x } from '...'`는 지역 바인딩을 만들지 않습니다.** 그 파일 안에서도
    쓰려면 `import`를 따로 하세요. → [DECISIONS #83](docs/DECISIONS.md)

56. **전투 코드를 고쳤으면 하네스를 돌리세요** (600항목, 약 5초):
    ```js
    const A = await import('/_verify/battle-audit.js?v=' + Date.now()); await A.runAll();
    ```
    ⚠️ 전부 초록인 결과는 그 자체로 아무것도 증명하지 않습니다. 새 검사를 쓸 때는
    **수정 전 코드에서 실패하는지** 반드시 확인하세요 (`git stash`).
    → [DECISIONS #83](docs/DECISIONS.md)

57. **도발(taunt)은 게임에서 제거됐습니다.** 되살리지 마세요. 전장에 소환수가
    있으면 본체를 칠 수 없는 규칙이 그 일을 대신합니다. 공격자는 상대 전장의
    소환수 중 **아무나** 고릅니다. → [DECISIONS #84](docs/DECISIONS.md)

58. **효과의 대상은 `resolveEffectTargets()`로만 해석하세요.** 효과마다 따로
    쓰면 갈라집니다 — `targetScope:'all'`이 피해에만 구현돼 있어서 "적 전체
    약화"가 첫 한 기만 약화시켰고, `'random'`은 아예 없었습니다.
    → [DECISIONS #85](docs/DECISIONS.md)

59. **상대 전용 효과 구현을 만들지 마세요.** 카드는 누가 내든 `playCardFor(side)` →
    `applyPlayerSkillEffects(skill, { game: viewFor(side), helpers: helpersFor(side) })`
    한 벌입니다. 예전 `resolveBossSpell`은 연타·치명타·처형·흡혈·드로우를 무시해서
    같은 카드가 보스 손에서는 3배 약했습니다. → [DECISIONS #85](docs/DECISIONS.md), [#94](docs/DECISIONS.md)

60. **카드팩 프롬프트에 효과 스키마를 빼먹지 마세요.** 설명문만 요구하면
    LLM은 화려한 문장을 쓰는데 엔진에는 굴린 `damage`만 들어가, **설명문이
    구조적으로 거짓**이 됩니다 (실측: 유저 카드 43장 중 29장).
    → [DECISIONS #85](docs/DECISIONS.md)

61. **설명문 검증은 `sanitize`에도 있어야 합니다.** `card-describe.js`의 검사는
    2단계 LLM 경로에서만 돌고, fastMode·오프라인이면 건너뜁니다.
    `sanitize`는 항상 지나므로 거기가 최후의 관문입니다.
    → [DECISIONS #85](docs/DECISIONS.md)

62. **`sanitizeAndClampCardData`는 `skill`과 `skills[0]`을 함께 갱신합니다.**
    호출부에서 `card.skills = [card.skill]`을 챙기게 두지 마세요 — 언젠가
    빠뜨리고, 엔진은 `skills[0]`을 읽습니다. → [DECISIONS #85](docs/DECISIONS.md)

63. **하네스 검사 사이에 대상 선택 모드를 남기지 마세요.** 켜진 채로 넘어가면
    다음 검사의 `attackWithMinion`이 "취소"로 해석해 즉시 반환합니다 —
    기능이 고장난 것처럼 보입니다. `__test.reset()`이 꺼줍니다.
    → [DECISIONS #85](docs/DECISIONS.md)

64. **양 진영 모두 마나를 씁니다.** 카드 선택은 반드시 `canPlayCard`를 통과한 후보
    안에서만 하세요 — 봇은 엄격하게 거절하고, 원격 상대는 미러 오차로 판이 어긋나지
    않게 경고 후 적용합니다(`trusted`). → [DECISIONS #86](docs/DECISIONS.md), [#94](docs/DECISIONS.md)

65. **보스 콤보의 `attack`/`magic` 스텝은 마나 제한을 받지 않습니다** (`boss-ai.js`의
    `executeStep`). 보스 공세를 조정할 때 카드 수만 만지면 효과가 없습니다 — 지배적인
    변수는 `BOSS_STEP_DAMAGE_MULT`입니다. → [DECISIONS #86](docs/DECISIONS.md)

66. **보스 생성기를 추가하면 `saveAndFightBoss`가 유일한 관문입니다.** 카드군
    선택(`readBossTheme`)을 생성기마다 붙이지 마세요 — 실제로 두 경로가
    빠뜨려서 UI 선택이 무시됐습니다. → [DECISIONS #86](docs/DECISIONS.md)

67. **밸런스 두 축은 `config.js`의 `PLAYER_BASE_HP`(100)와 `BOSS_STEP_DAMAGE_MULT`(0.4)입니다.**
    서로 얽혀 있어 한쪽만 바꾸면 반대쪽이 과보정됩니다. 바꾸기 전에 반드시
    실측하세요. → [DECISIONS #87](docs/DECISIONS.md)

68. **피해는 `damageTarget`(body/field/any)으로 값이 갈립니다.** 본체 직격은
    전장 차단을 우회하므로 ×1.5, 기물 전용은 ×0.7입니다. 화면·해결·가격
    **세 곳 모두**에 반영하세요. → [DECISIONS #87](docs/DECISIONS.md)

69. **밸런스를 잴 때 보스 목록을 기준값으로 되돌리세요.** 연성으로 만든 보스가
    `bossesList[0]`에 남으면 다른 보스와 싸운 결과를 비교하게 됩니다.
    → [DECISIONS #87](docs/DECISIONS.md)

70. **하네스 기대값을 숫자로 박지 마세요.** 밸런스 상수에서 유도하세요 —
    안 그러면 튜닝할 때마다 검사가 깨집니다. → [DECISIONS #87](docs/DECISIONS.md)

71. **기능을 만들면 화면에도 보이게 하세요.** 건축물 오라(방어력)와 소환 위치
    지정은 **로직이 맞는데도** 표시가 없어서 "동작 안 한다"는 오해를 샀습니다.
    → [DECISIONS #88](docs/DECISIONS.md)

72. **다중 대상 효과는 대상이 모자랄 때 남은 타수를 본체로 보냅니다.**
    그냥 버리면 카드가 값을 못 합니다 ("적 2체 10 피해"가 10만 들어갔습니다).
    → [DECISIONS #88](docs/DECISIONS.md)

73. **자동 플레이 측정 스크립트는 대상 선택을 처리해야 합니다.** `playCard`는
    대상 지정이 필요하면 카드를 손에 남기고 반환합니다 — 안 고르면 그 카드들이
    통째로 빠져 딜 측정이 낮게 나옵니다. → [DECISIONS #88](docs/DECISIONS.md)

74. **겹친 클릭 영역에는 `stopPropagation`을 넣으세요.** 상대 소환수는 본체 클릭
    영역 안에 있어서, 한 번의 클릭이 소환수와 본체를 **함께** 지정했습니다.
    → [DECISIONS #89](docs/DECISIONS.md)

75. **UI 동작은 `.click()`으로 검증하세요.** `pickTarget()` 같은 API를 직접 부르면
    DOM 이벤트 전파 버그를 통째로 놓칩니다 (실제로 한 번 놓쳤습니다).
    → [DECISIONS #89](docs/DECISIONS.md)

76. **`sanitizeAndClampCardData`는 멱등해야 합니다.** 카드 연성은 기획 때·저장 때
    두 번 돌립니다 — 멱등하지 않으면 유저가 확인한 카드가 저장 시점에 달라집니다.
    새 교정을 추가하면 **예산 정산 뒤에도** 성립하는지 확인하세요.
    → [DECISIONS #89](docs/DECISIONS.md)

77. **정산을 통과한 스킬을 저장 경로에서 다시 조립하지 마세요.** 기본값 위에
    스프레드하면 정산이 지운 효과가 되살아납니다. → [DECISIONS #89](docs/DECISIONS.md)

78. **프롬프트 스키마에 필드를 추가하면 `card-validator.js`의 `IMPLEMENTED_FIELDS`에도
    넣으세요.** 안 넣으면 LLM이 시키는 대로 쓴 필드를 "구현되지 않았다"며 반려하고
    재요청까지 돕니다. → [DECISIONS #90](docs/DECISIONS.md)

79. **설명문 검증 패턴은 낱말이 아니라 동사·부호에 앵커를 거세요.**
    `shield: /방어막|실드/`는 "적 방어막을 관통"·"적 실드를 제거"까지 잡아
    **엔진 자신의 정답 문장을 거짓말로 판정**했습니다.
    고칠 때는 **오탐과 놓침을 함께** 재세요. → [DECISIONS #90](docs/DECISIONS.md)

80. **숫자 뒤 경계는 `(?![\d%])`로 잡으세요.** `(?!\s*%)`는 되추적 때문에
    "30%"에서 "3"으로 물러나 매치됩니다 — 비율이 통째로 깨집니다.
    → [DECISIONS #90](docs/DECISIONS.md)

81. **자연어를 정규식으로 "수리"하지 마세요.** 놓치면 거짓말 카드, 오탐이면 문장
    손상입니다. `describeSkillFromData`로 다시 만들고 산문은 **채택/폐기**만
    하세요 — 최악이 "건조한 문장"입니다. → [DECISIONS #90](docs/DECISIONS.md)

82. **규칙 텍스트는 `describeSkillFromData`가 만듭니다. LLM 산문을 규칙 텍스트로
    쓰지 마세요.** 산문이 규칙 노릇을 하는 순간 검증·수리가 필요해지고, 정규식
    수리는 놓치면 거짓말·오탐이면 문장 손상입니다. 산문은 `flavorText`로.
    → [DECISIONS #91](docs/DECISIONS.md)

83. **`sanitizeAndClampCardData`에 "산문을 살려보는" 분기를 다시 넣지 마세요.**
    지운 수리 더미(% 치환·분수·숫자 동기화·체력 주어·반응형 절·거짓말 관문)가
    통째로 되돌아옵니다. → [DECISIONS #91](docs/DECISIONS.md)

84. **플레이버는 애매하면 버리세요.** 규칙 텍스트가 따로 정확하므로 플레이버를
    버려도 손해가 없습니다 — 이게 이 구조의 핵심입니다.
    → [DECISIONS #91](docs/DECISIONS.md)

85. **같은 값을 정하는 입력을 두 곳에 두지 마세요.** 등급이 `#forge-rarity`와
    `#custom-rarity` 두 칸에 있었고, 확정값을 셀렉트에 **되써서** 값이 원을
    그렸습니다 — 유저는 어느 쪽이 이기는지 알 수 없었습니다. 입력은 하나,
    확정값은 모듈 변수(`currentForgeRarity`), 우선순위는 `forgeRarity()` 한 곳.
    → [DECISIONS #92](docs/DECISIONS.md)

86. **카드군을 골랐을 때 잠그는 것은 `custom-theme-name`뿐입니다.** 키워드는
    기본값만 채우고 열어두세요 — 키워드는 카드군에 종속적이지 않습니다.
    대신 `themeId`를 **코드에서** 주입하고(`applyCustomOverrides`),
    `themeId`가 실재하면 `proposeArchetype`을 **건너뛰세요.** 안 그러면 키워드를
    바꿨을 뿐인데 병합·재명명·`seeds` 오염으로 소속이 끌려갑니다.
    → [DECISIONS #92](docs/DECISIONS.md)

87. **화면이 약속한 자리와 데이터가 넣는 자리가 다르면 화면을 고치세요.** 전장은
    빈칸 없는 배열이라 누를 수 있는 빈 칸은 `length` 자리 **하나**뿐입니다. 배지는
    실효값(`armedAt = min(무장, length)`)에 그리세요 — 배지가 뜬 칸 = 들어가는 칸.
    → [DECISIONS #93](docs/DECISIONS.md)

88. **소환 위치 무장은 소환에만 소모됩니다.** 주문·함정·시전 반려에서 풀지 마세요 —
    반려됐다고 풀면 "지정했는데 뒤로 갔다"는 바로 그 놀람을 만듭니다. 무장은 늘
    화면에 보이므로 숨은 상태가 아닙니다. 단 `initBattle`은 **반드시** 지웁니다.
    → [DECISIONS #93](docs/DECISIONS.md)

89. **전투 단위 상태는 `initBattle`에서 전부 초기화하세요.** `_pendingSummonSlot`·
    `_pendingPicked`·대상 선택 모드가 빠져 있어 지난 전투의 무장이 새 전투로 샜습니다.
    `__test.reset()`과 같은 목록이어야 합니다. → [DECISIONS #93](docs/DECISIONS.md)

90. **겹친 컨트롤은 상위 모드를 먼저 봅니다.** 그립은 카드 왼쪽 10px를 덮고
    `stopPropagation`을 하므로, 대상 선택 중에는 카드와 같게 `pickTarget`을 해야
    합니다. 안 그러면 대상 지정 대신 무장이 됩니다. → [DECISIONS #93](docs/DECISIONS.md)

91. **기획→저장 사이의 값은 DOM 밖에 살려두세요.** `completeForgedCard`가 마나·
    공/방/체를 캡에서 **다시 굴려** 기획 화면의 카드와 저장된 카드가 달랐습니다.
    `currentPlannedStats`(정산값) > 세부사항 지정값 > 추첨 순입니다. 미리보기도 같은
    값을 보입니다. → [DECISIONS #93](docs/DECISIONS.md)

92. **셀렉트를 만들면 읽는 코드도 만드세요. 라벨은 `ai-service.js`의 해상도 표와
    맞추세요.** `#forge-resolution`은 아무 코드도 읽지 않았고(죽은 UI), 라벨은
    `square-normal`을 1024라 적었습니다(실제 640 — 1024는 `square-large`).
    해상도는 팩·연성·설정 모달이 **한 설정값**을 공유합니다. → [DECISIONS #93](docs/DECISIONS.md)

93. **팩 프롬프트에 카드군 재사용 규칙과 창작 규칙을 함께 싣지 마세요.** 둘을 다
    주면 4B 모델은 늘 재사용을 고릅니다 — 실제로 새 카드군이 한 번도 안 나왔습니다.
    `PACK_NEW_ARCHETYPE_CHANCE`로 팩당 **한 슬롯만** 창작 규칙으로 바꿉니다.
    범용 팩·카드군 집중 팩은 제외입니다. → [DECISIONS #93](docs/DECISIONS.md)

94. **턴 경계는 `startTurn(side)`/`endTurn(side)` 둘뿐입니다.** 마나 성장·드로우·버프
    감소·상태이상 감쇠를 다른 곳에 두면 한 진영만 돌아갑니다. `turnCount`는 **리더**의
    턴 시작에만 오릅니다 — PvP 양 클라이언트가 같은 턴 번호를 갖는 조건입니다.
    → [DECISIONS #94](docs/DECISIONS.md)

95. **효과·연계에는 `viewFor(side)`/`helpersFor(side)`를 넘기세요.** `state`를 직접
    넘기면 상대 카드가 내 진영을 봅니다. 헬퍼 키는 **진영 상대적**입니다 —
    `dealDamageToFoe`·`setSelfStatus`·`setFoeStatus`·`setSelfBuff`·`discardFromFoe`.
    → [DECISIONS #94](docs/DECISIONS.md)

96. **PvP 덱은 좌석 순(리더 먼저)으로 섞습니다.** `instanceId`는 `좌석:id#세대.위치`로
    양 클라이언트가 같은 카드를 같은 이름으로 부릅니다. `initBattle`에서 RNG를 쓰는
    순서를 바꾸면 락스텝이 깨집니다. → [DECISIONS #94](docs/DECISIONS.md)

97. **본체에는 기절·빙결이 걸리지 않습니다 (양쪽 다).** `applyStatusRespectingScope`가
    최전방 소환수로 돌리고, sanitize는 봉쇄 상태이상의 `bodyStatus`를 지웁니다.
    `bodyStatus`는 화상·맹독에만 둡니다. → [DECISIONS #94](docs/DECISIONS.md)

98. **가시는 턴제 버프입니다** (`buffs.thorns`/`thornsTurns`, 기본 `THORNS_TURNS`).
    영구 반사·보스 전용으로 되돌리지 마세요. → [DECISIONS #94](docs/DECISIONS.md)

99. **보스 고유는 콤보·체력·대사·의도 UI뿐입니다.** 새 보스 전용 규칙을 엔진에 넣지
    마세요 — 봇의 **판단**은 `boss-ai.js`에, 규칙은 진영 매개 함수 한 벌에 둡니다.
    PvE는 "로컬 봇과의 PvP"입니다. → [DECISIONS #94](docs/DECISIONS.md)

100. **소환수 전투는 서로 때립니다.** 방어자의 공격력(+오라)이 공격자에게 되돌아오고,
    공격자의 수비력·오라·취약·감전은 같은 `damageEntity`가 처리합니다 — `resolveAttack`
    **한 곳**입니다. 본체·건축물은 반격하지 않습니다. 공격이 공짜였을 때는 고화력
    소환수가 영원히 전장에 남았습니다. → [DECISIONS #95](docs/DECISIONS.md)

101. **보스 파워 카드에 예산 밖 수치를 넣지 마세요.** `buildBossTacticalDeck`이
    `sanitizeAndClampCardData`(레어 등급)를 통과시킵니다 — PvP 상대 덱과 같은 관문입니다.
    예산의 2배였던 카드가 플레이어 규칙으로 돌아가자 3턴에 본체 100이 사라졌습니다.
    보스의 힘은 콤보와 체력으로 주세요. → [DECISIONS #95](docs/DECISIONS.md)

102. **콤보 스텝 강화는 소환수당 한 번입니다** (`stepBuffed`). 영구 중첩으로 되돌리면
    2~3턴마다 +3/+4가 쌓여 10턴에 공격력 +12가 됩니다 — 대응 수단이 없는 눈덩이입니다.
    → [DECISIONS #95](docs/DECISIONS.md)

103. **생각(think)과 JSON 출력을 한 호출에 같이 시키지 마세요.** Qwen3.5는 `think:true` +
    `format:json`이면 예산을 전부 생각에 쓰고 본문을 **빈 채** 끝냅니다 — 그게 "추론 모드
    JSON 파싱 실패"의 정체였습니다. JSON 호출은 항상 `think:false`, 심층 추론은 두 단계
    (think **무제한**(`num_predict -1`, 상한은 타임아웃) 기획 메모 → JSON 정형화)이며
    `callOllamaChat`이 자동으로 나눕니다. 생각에 토큰 상한을 두지 마세요 — 1500·3072 모두
    생각만 하다 잘려 본문이 비었고, 제한을 풀면 7천 토큰·2.5분에 끝납니다. 생각 지원
    모델에는 think를 **명시**하세요 — 기본값이 "생각함"입니다. → [DECISIONS #96](docs/DECISIONS.md)

104. **새 카드군 창작은 `themeId`를 비워야 합니다.** 유저가 이름만 준 경우 `applyCustomOverrides`가
    LLM이 복사해 온 기존 `themeId`를 지웁니다. 남겨두면 `pinnedTheme`가 기존 카드군에 고정해
    새 카드군이 영영 생기지 않습니다. → [DECISIONS #96](docs/DECISIONS.md)

105. **연성소 선택칸은 "고른 것은 그대로, 비운 것은 LLM"입니다.** 칸을 추가하면 `readCustomOverrides`(읽기) ·
    `customOverridesToPrompt`(지시) · `applyCustomOverrides`(강제) **세 곳을 한 쌍으로** 만드세요. 프롬프트로만 말하면
    4B 모델이 흘리고, 확정값을 셀렉트에 되쓰면 "AI 결정"이 고정값으로 변합니다 — 모듈 변수 + 해석기(`forgeRarity`·
    `forgeElement`)로. → [DECISIONS #98](docs/DECISIONS.md)

106. **연성소는 유저의 요구를 들어주는 곳입니다.** 유저가 직접 친 이름(`data-by-user`)은 잠기고, 효과 설명은
    `validateRequestedEffects`가 누락을 대조해 되묻습니다. "예산 초과 허용"(`allowOverBudget`)이면 `enforcePowerBudget`은
    **아무것도 깎지 않고** 마나만 올린 뒤 초과분을 `powerDebt`로 돌려주며, 연성소가 가루(`dustForExcessPower`)로
    결제합니다. 카드의 요구를 조용히 깎는 코드를 다시 넣지 마세요. → [DECISIONS #100](docs/DECISIONS.md)

107. **크롭 가이드는 렌더러 규칙 그대로 계산하세요** (`visibleRegionOnImage` 한 곳: object-fit cover → object-position →
    scale 원점). 근사치(`85/scale`)로 그리면 프레임이 실제 카드와 어긋나 "이미 크롭된 이미지를 편집하는" 것처럼 보입니다.
    화면의 태그 칸은 **시드**입니다 — 실제 전송 프롬프트는 `getLastImageRequest()`로 보여 주세요. → [DECISIONS #100](docs/DECISIONS.md)

108. **카드의 효과 성향·함정 조건은 코드가 굴려 지시하고 강제합니다** (`card-design-roll.js`). 4B 모델에게 "다양하게"는
    통하지 않습니다 — 늘 적 피해·foePlaysUnit을 고릅니다. 효과 기본값에 `damage: atk`를 넣지 마세요(규칙 35). 소환수는
    효과가 없으면 **바닐라**입니다. 팩 상점 이름을 프롬프트의 테마 단서로 쓰지 마세요("차원…" 카드군의 원인).
    → [DECISIONS #102](docs/DECISIONS.md)

109. **로컬 플레이버 팩은 표시·프롬프트·데이터 주도 항목까지만 바꿉니다** (`js/local-flavor.js` 확장점, 팩 파일은 `.gitignore`).
    문구·이미지 프롬프트·기획 지시문에 더해 **새 상태이상**(`STATUS_EFFECTS` 테이블 항목), 기존 상태이상의
   **동작 축**(`statusTweaks` — `forcedTarget`·`onHitGain`만 열린 화이트리스트), **카드군 시드**를 넣을 수 있습니다 —
    둘 다 데이터라 엔진 수정이 없고 가격은 기존 예산이 매깁니다. 전투 로직·예산 규칙을 팩이 건드릴 수 있게 만들지 마세요.
    `flavorRewrite`는 **우리가 만든** 문장의 낱말만 바꿉니다(규칙 81). 표시 문구를 단언하는 검사를 추가하면 하네스가
    `withFlavorDisabled`로 도는지 확인하세요. → [DECISIONS #103](docs/DECISIONS.md)

110. **사이클 상태이상은 소환수 전용입니다** (`js/status-cycles.js`: 기생 → 성장 → 부화). 단계 진행과 부화는
    소환수를 순회하며 처리하므로 본체에 걸리면 조용히 무효가 됩니다 — `BODY_BLOCKED_STATUSES`가 `bodyStatus`
    옵트인에서도 막습니다. 보상 토큰은 **디버프를 건 쪽**에 서고, 자리가 없으면 한 턴 기다린 뒤 파열 피해로
    전환합니다(불발로 날리지 않습니다). 숙주가 죽으면 사이클이 사라지는 것은 **상대의 대응 수단**이니 고치지
    마세요. → [DECISIONS #104](docs/DECISIONS.md)

111. **상태이상은 하나에 하나만 합니다.** 빙결=공격력 약화, 부식=방어력 약화, 화상·맹독=지속 피해,
    감전=연쇄, 취약=받피증, 기절=행동 불가. 🐛 빙결은 예전에 **기절과 코드가 완전히 같았고** 뱃지만
    "약화"를 약속했습니다. 같은 일을 하는 상태이상을 다시 만들지 마세요.
    → [DECISIONS #105](docs/DECISIONS.md)

112. **약화(빙결·부식)를 `entity.attack`/`defense`에 저장하지 마세요.** `getAttackPenalty()`·
    `getDefensePenalty()`로 **읽는 시점에** 뺍니다 (규칙 16과 같은 이유 — 상태가 풀려도 안 돌아옵니다).
    읽는 곳은 `resolveAttack`의 `finalAtk`와 `damageEntity`의 `baseDef` 둘뿐입니다. 영구 삭감이
    필요하면 그건 `attackDown`입니다. → [DECISIONS #105](docs/DECISIONS.md)

113. **감전은 진영 연쇄입니다.** 감전된 대상이 맞으면 그 진영의 감전된 **전원**이 자기 위력만큼
    맞습니다(수비력 무시). `damageEntity`에 `chainBoard`를 넘기는 호출부만 연쇄가 돕니다 —
    새 피해 경로를 만들면 그 전장을 함께 넘기세요. → [DECISIONS #105](docs/DECISIONS.md)

114. **하네스에서 새 API는 네임스페이스로 받으세요** (`import * as SE`). 이름 import로 받으면
    `git stash` 한 옛 코드에서 **모듈 로드가 통째로 죽어** fail-first가 아무것도 증명하지 못합니다
    ("검사가 빨갛다"가 아니라 "하네스가 안 뜬다"). → [DECISIONS #105](docs/DECISIONS.md)

115. **종족(race)을 속성처럼 강제하지 마세요.** 카드는 종족을 **0~2개** 가지고, 카드군과 어긋나도
    `coerceCardRaces`는 갈아치우지 않습니다(비었을 때만 대표 종족을 채웁니다). 유사도 게이트
    (`elementsOverlap`)에도 넣지 마세요 — 축을 곱하면 유사 카드군이 안 잡혀 병합이 죽습니다.
    → [DECISIONS #106](docs/DECISIONS.md)

116. **종족은 `readRaces(card)`로만 읽으세요.** LLM이 `races`(배열)와 `race`(문자열)를 섞어 씁니다.
    읽는 곳마다 처리하면 한쪽만 보는 버그가 납니다. 종족에 **스탯 보너스를 붙이지 마세요** —
    시너지는 `comboScope: 'race'`로 줍니다 (규칙 1과 같은 이유).
    → [DECISIONS #106](docs/DECISIONS.md)

117. **파이프가 든 문자열을 `perl -0pi -e 's\|…\|…\|'`로 바꾸지 마세요.** 구분자를 `\|`로 이스케이프하면
    Perl이 정규식 안에서 그냥 `|`로 되돌려 **교체(alternation)** 가 됩니다. 실제로 프롬프트 enum을 바꾸려다
    `import { cardTypeRules }`의 `cardType`이 치환됐습니다. 다른 구분자나 Edit 도구를 쓰세요.
    ⚠️ **여러 줄(`\n` 포함) 치환은 아예 쓰지 마세요.** 패턴이 안 맞으면 조용히 실패하는 데서
    끝나지 않고, 교체문이 **파일 맨 앞에 붙어** 첫 줄을 깨뜨립니다 — `card-forge.js`와 `CLAUDE.md`가
    실제로 그렇게 망가졌습니다(`import` 줄 앞에 코드가 붙어 `SyntaxError`). 여러 줄은 Edit 도구로.
    → [DECISIONS #106](docs/DECISIONS.md)

118. **사이클을 걸 수 있는가·걸릴 수 있는가는 `cycle-roles.js`가 정합니다.** 종족은 **기본값만
    제안**하고 카드의 `cycleRole`이 이깁니다 — 종족으로 하드코딩하면 "기생하는 기계" 같은 예외
    카드를 영영 만들 수 없습니다. 다종족은 `canGive`/`canHost`를 각각 **OR**로 합칩니다(좁게
    합치면 거의 항상 `none`이 됩니다). 종족이 없으면 제약도 없습니다.
    → [DECISIONS #107](docs/DECISIONS.md)

119. **받는 쪽은 실행 시, 거는 쪽은 설계 시에 막으세요.** 걸 수 없는 앞칸은 **건너뛰고** 걸 수 있는
    뒤칸으로 갑니다(불발보다 낫고 배치가 대응 수단이 됩니다). 반대로 못 거는 카드를 실행 시에
    막으면 손에 든 순간부터 죽은 카드가 되므로 `sanitize`가 효과를 뗍니다.
    → [DECISIONS #107](docs/DECISIONS.md)

120. **상태이상 적용 경로는 둘입니다.** 엔진의 `applyStatusRespectingScope`와 `skill-effects.js`의
    **지정 대상**(`St.explicit`) 분기입니다. 적용 규칙을 추가하면 **둘 다** 고치세요 — 엔진만
    고쳤다가 지정 경로가 뚫린 적이 있습니다. → [DECISIONS #107](docs/DECISIONS.md)

121. **LLM이 만든 종족은 `registerNewRace()`를 통해서만 들어옵니다.** 이름 정규화(꼬리 "족/종족/류"를
    뗀다) + 태그 자카드 + 총량 상한(`RACE_CAP`)이 걸려 있습니다. 게이트를 우회해 `RACE_CONFIG`에
    직접 넣지 마세요 — 종족이 무한히 늘면 `comboScope: 'race'` 시너지가 통째로 죽습니다.
    → [DECISIONS #108](docs/DECISIONS.md)

122. **하네스가 영속 계층을 건드리면 안 됩니다.** 메모리 복원(`finally`)만으로는 부족합니다 —
    `registerNewRace`가 항상 저장하는 바람에 검증을 한 번 돌린 것만으로 테스트 종족이 유저
    데이터에 남았고, 다음 실행이 빨갛게 됐습니다. 쓰기가 있는 API에는 `{ persist: false }` 같은
    문을 두고 하네스가 그걸 쓰게 하세요. → [DECISIONS #108](docs/DECISIONS.md)

123. **종족은 코드가 굴립니다** (`rollCardRace`). LLM에게 고르게 하지 마세요 — 규칙 108과 같은
    사정으로 거의 전부 `human`이 나옵니다. 우선순위는 **유저 지정 > 카드군 `races` > 추첨**이고,
    지시문은 "고르라"가 아니라 "이 종족이다"라고 말한 뒤 코드가 응답을 덮어씁니다. 새 종족을
    만드는 슬롯(#108)만 예외입니다. → [DECISIONS #109](docs/DECISIONS.md)

124. **호출부 규약에 기대지 말고 함수가 스스로 방어하게 하세요.** `rollCardRace`의 `customKeys`에
    기본 종족이 섞여 들어오자 타입별 가중치가 무너졌습니다(주문의 "종족 없음" 85% → 68%).
    이제 함수가 `custom` 여부를 직접 확인합니다. → [DECISIONS #109](docs/DECISIONS.md)

125. **기본 카드는 `sanitizeAndClampCardData`의 출력이어야 합니다.** 손으로 수치를 맞추면 어긋나고,
    어긋나면 부팅 때 `rebalanceExistingCards`가 **코스트를 올려** 맞춥니다 — 3마나로 적어 둔 카드가
    손에서는 6마나였습니다. 카드를 설계한 뒤 sanitize를 통과시켜 **그 출력을 적으세요.**
    하네스 '기본 카드' 스위트가 지킵니다. → [DECISIONS #110](docs/DECISIONS.md)

126. **등급을 낮추는 것이 코스트를 올리는 것보다 먼저입니다.** 등급별 스탯 하한이 코스트를
    밀어올립니다(legendary 소환수는 하한 스탯만으로 예산의 68%를 씁니다). "legendary 3마나에 화려한
    효과"는 규칙상 불가능합니다. 시작 덱에 legendary를 쌓지 마세요.
    → [DECISIONS #110](docs/DECISIONS.md)

127. **커브를 고쳤으면 1턴에 낼 것이 있는지 확인하세요.** 1턴 마나는 1입니다. 새 커브로 오픈 핸드가
    4/4/2/5마나가 나와 첫 턴이 통째로 버려진 적이 있습니다. 1마나 카드를 충분히 두세요.
    → [DECISIONS #110](docs/DECISIONS.md)

128. **기본 카드 마이그레이션은 판 번호가 아니라 `needsRefresh`(정의와 실제로 다른가)로 판단합니다.**
    🐛 판 번호만 보면 **어떤 정의로 갈렸는지**를 기록하지 못합니다 — 구버전 data.js가 로드된 채
    마이그레이션이 돌아 13장이 "완료"로 찍히고, 새 정의로 되돌린 뒤에는 갱신이 건너뛰어졌습니다.
    유저의 일러스트는 항상 보존하고, 이름은 `STARTER_V1_TEXT`와 다를 때만 보존합니다.
    → [DECISIONS #110](docs/DECISIONS.md)

129. **이미지 프롬프트 조립은 `composeImagePrompt()` 한 곳입니다. 작가·화풍 태그가 1번입니다.**
    CLIP은 앞쪽에 가중치를 싣습니다. 🐛 플레이버 팩 태그를 무조건 맨 앞에 붙여 작가 태그가
    1번 → 7번으로 밀렸고, 화풍 앵커가 일반 태그에 눌려 애니 화풍이 무너졌습니다("양키센스").
    순서는 **작가 → 팩 → 본문**입니다. 프롬프트 앞에 무언가를 덧붙이지 마세요.
    → [DECISIONS #111](docs/DECISIONS.md)

130. **팩의 `image.positive`는 적게 두세요.** 작가 바로 뒤는 여전히 힘이 실리는 자리라 일반 태그를
    쌓으면 같은 문제가 약하게 재발합니다. 화풍은 작가 태그가 잡습니다 — 팩에서 또 지정하면
    이중 지정으로 싸웁니다. → [DECISIONS #111](docs/DECISIONS.md)

131. **이름은 카드군·속성이 확정되기 전에 지어집니다.** 카드팩은 속성을 먼저 뽑고, 카드군은 흡수될 수
    있고, `coerceCardElement`가 속성을 갈아치웁니다. 그래서 이름에 모순이 남습니다 — 수리가 설명문에만
    걸려 있어 "화염 어쩌구"인데 소속이 [심연의 그림자단]인 카드가 나왔습니다. `retuneNameToElement`로
    이름의 속성 낱말도 맞추세요. **키워드를 끼워 넣지는 마세요**(금지사항 7b).
    → [DECISIONS #112](docs/DECISIONS.md)

132. **카드군은 이름보다 먼저 정하세요** (`pickArchetypeForElement`). 그 속성을 **허용하는** 카드군만
    고릅니다 — 그래야 `coerceCardElement`가 나중에 속성을 갈아치우지 않습니다. 프롬프트에 박고 코드가
    `themeObj`에 못을 박습니다(규칙 108). 창작 슬롯만 예외입니다.
    → [DECISIONS #112](docs/DECISIONS.md)

133. **속성 낱말 사전에 한 글자 낱말(`불`·`물`)을 넣지 마세요.** `불멸의 수호자`·`물결의 노래` 같은
    무관한 이름을 망칩니다. 하네스가 이 둘을 음성 통제로 지킵니다.
    → [DECISIONS #112](docs/DECISIONS.md)

134. **하네스가 `state.archetypesList`를 비우고 끝내지 마세요.** 스냅샷을 떠서 되돌리세요 — 예전엔
    `[]`로 비워서, 하네스를 한 번 돌린 뒤 카드 생성이 "카드군 없음"으로 동작했습니다(규칙 122와 같은
    사정). → [DECISIONS #112](docs/DECISIONS.md)

135. **역할(성별) 표시는 `isCycleSubject`(종족이 있는가)로 판단합니다.** 🐛 `both`를 DEFAULT라고
    무조건 숨겼더니 **마족·요정(실제로 양쪽)의 역할이 사라졌습니다.** `both`는 "제약 없음"(주문)과
    "실제로 양쪽"(마족)을 겸합니다 — 값으로 판단하지 마세요. 개체만 역할을 가집니다.
    → [DECISIONS #113](docs/DECISIONS.md)

136. **`solo`는 세 곳에 박혀 있습니다** — 타입 구도 표, 자연어 패턴 사전(`1girl`+`solo`), 그리고
    "인물 태그가 없으면 `1girl` 채우기" 보정. 인원을 늘릴 때 **세 곳 모두** 고치세요. 마지막 것이
    파이프라인 끝에서 `1girl`을 되살려 인원 태그와 싸운 적이 있습니다.
    → [DECISIONS #113](docs/DECISIONS.md)

137. **여러 모듈에 걸친 변경을 fail-first할 때는 의존하는 쪽까지 같이 stash하세요.** 남은 모듈이
    stash된 모듈의 새 함수를 import하면 **모듈 로드가 죽고 부팅이 멈춥니다** — 무관한 검사까지
    빨갛게 되어 원인을 오판합니다. → [DECISIONS #113](docs/DECISIONS.md)

138. **`getAllowedRaces`에 넘기는 것이 "카드군"인지 확인하세요.** 어떤 객체를 받아도 조용히 `[]`를
    돌려주므로 **잘못된 객체를 넘겨도 오류가 안 납니다** — 실제로 카드팩이 `PACK_THEMES` 항목
    (`races`가 없다)을 넘겨서 "카드군 races > 추첨" 우선순위가 통째로 끊겨 있었습니다.
    검사도 `allowed`를 배열 리터럴로 넘기지 말고 **`getAllowedRaces(카드군)`을 경유**하세요.
    → [DECISIONS #114](docs/DECISIONS.md)

139. **공격 대상 강제는 `resolveForcedTarget`이 매 공격마다 다시 풉니다** (매혹의 `forcedTarget`).
    걸어 둔 대상을 저장하지 마세요 — 그 몸이 죽으면 **강제가 풀려야** 합니다(불발이 아니라).
    `oppositeRole` 모드는 대상이 **내 편에 있을 수도** 있으므로, 공격 해결부는 대상 키의
    `ally:`/`foe:` 접두로 소유 진영을 정합니다. 오라·연쇄·사망 처리가 그 진영을 따라갑니다.
    → [DECISIONS #115](docs/DECISIONS.md)

140. **본체에는 약화(빙결·부식·매혹)가 걸리지 않습니다.** 본체엔 공격력·수비력이 없고 공격
    대상을 고르지도 않아 `bodyStatus`로 붙으면 **조용히 무효**가 됩니다. 판정은
    `isBodyMeaningless()` 한 곳이고 sanitize가 그 약속을 지웁니다. 새 상태이상을 만들 때
    "본체에서도 의미가 있는가"를 확인하세요 — 지속 피해·받피증만 의미가 있습니다.
    → [DECISIONS #115](docs/DECISIONS.md)

141. **상태이상이라고 다 해로운 것은 아닙니다.** 버프 사이클(공생·결실)은 `beneficial: true` /
    `BENEFICIAL_STATUSES`로 표시하고, `fixTargetSide`가 그걸 봅니다. 빠뜨리면 `targetSide`가
    `foe`로 교정돼 **적에게 아군 토큰을 선물하는** 카드가 됩니다. 버프 사이클의 역할 게이트는
    방향이 반대입니다 — `canSeedCycle`(걸 수 있나)이 아니라 `canHostCycle`(품을 수 있나).
    → [DECISIONS #116](docs/DECISIONS.md)

142. **하네스는 플레이버 팩 로드가 끝난 뒤에 돌리세요.** 새로고침 직후에 돌리면 팩이 **도중에**
    켜져 표시 문구 검사 12개가 빨개집니다 — 코드 문제로 오판하기 쉽습니다.
    `isFlavorActive()`가 true인 것을 확인하고 돌리세요 (팩이 없으면 해당 없음).
    → [DECISIONS #115](docs/DECISIONS.md)

143. **효과의 기본 대상은 `targetSide`를 따라 갈라야 합니다.** 지정(`picked`)이 없을 때
    무조건 상대에게 거는 분기를 만들지 마세요 — 상태이상이 전부 해로웠던 시절의 가정입니다.
    이로운 상태이상이 생긴 뒤 그 줄은 **적에게 아군 토큰을 선물하는** 경로가 됐고,
    함정·self-face 지정·빈 아군 광역 셋이 거기로 닿았습니다.
    → [DECISIONS #118](docs/DECISIONS.md)

144. **해로운 효과와 이로운 상태이상을 한 스킬에 담지 마세요.** 대상 진영은 하나뿐이라
    (규칙 31) 반드시 한쪽이 배신합니다. `sanitize`가 이로운 상태이상을 뗍니다 — 실행 시가
    아니라 **설계 시**입니다(규칙 119). → [DECISIONS #118](docs/DECISIONS.md)

145. **"공격 성공" 훅은 본체 분기에도 넣으세요.** `onHitGain`이 소환수 분기에만 있어서
    본체를 친 턴에는 약속이 지켜지지 않았습니다. 소환수 공격과 본체 공격은 `resolveAttack`
    안에서 갈라집니다 — 새 훅은 **양쪽**에. → [DECISIONS #118](docs/DECISIONS.md)

146. **부팅 때 꺼져 있던 플레이버 팩은 `setFlavorEnabled(true)`로 켤 수 없습니다.**
    테이블 참조를 안 잡아 둬서 아무것도 적용되지 않는데 `isFlavorActive()`만 true가 되는
    반쪽 상태가 됩니다. 이제 거절합니다 — 켜기는 새로고침(부팅 경로)입니다.
    → [DECISIONS #118](docs/DECISIONS.md)

147. **뱃지·팝업·규칙 텍스트는 모두 `STATUS_EFFECTS[type].name`을 읽습니다.** 한국어 이름을
    어디에도 다시 적지 마세요 — 뱃지가 하드코딩 사본이라서 팩이 이름을 바꿨을 때 **같은
    상태이상이 두 이름으로** 불렸습니다 — 규칙 텍스트는 표를 읽어 새 이름인데, 뱃지·팝업은 옛 이름이었습니다. 새 상태이상을 만들면
    `KEYWORD_DEFINITIONS`에도 넣으세요 — 없으면 뱃지를 눌러도 **빈 팝업**입니다(하네스가 표를
    순회해 잡습니다). → [DECISIONS #119](docs/DECISIONS.md)

148. **상태이상의 동작을 바꿨으면 `keyword-service.js`의 설명도 고치세요.** 빙결이 #105에서
    약화가 된 뒤에도 팝업은 "행동 봉쇄"라고 설명했습니다 — 유저가 읽는 유일한 규칙 설명이
    실제와 정반대였습니다. → [DECISIONS #119](docs/DECISIONS.md)

149. **키워드 팝업 본문은 평문으로 쓰세요.** `escapeHtml`을 지나므로 `**`나 `<b>`가 화면에
    그대로 노출됩니다(LLM 문자열이 들어올 수 있어 이스케이프가 맞습니다).
    → [DECISIONS #119](docs/DECISIONS.md)

150. **팩을 켠 채로도 한 번 조사하세요.** 하네스는 `withFlavorDisabled`로 돌기 때문에
    **팩이 켜진 화면은 검증 범위 밖**입니다. 표시 계층(뱃지·팝업·프롬프트)의 버그는 거기서만
    보입니다 — 실제로 다섯 개가 그렇게 나왔습니다. → [DECISIONS #119](docs/DECISIONS.md)

151. **이미지 프롬프트 칸은 시드가 아니라 기록입니다.** 생성이 끝나면 `onResolved`가 **실제로
    보낸 프롬프트**를 칸에 되씁니다. 칸을 "제안"으로 되돌리지 마세요 — 유저가 적은 것이
    조용히 변형되면 원하는 그림을 못 뽑습니다. 비어 있음이 곧 "TIPO가 알아서"라는 뜻이므로
    **빈 칸을 미리 채우지 마세요.** → [DECISIONS #120](docs/DECISIONS.md)

152. **"적힌 대로 출력"에는 아무것도 덧붙이지 마세요.** 작가·품질·팩 태그도, 구도 힌트
    (`solo`, `face focus`)도 붙이면 약속이 깨집니다. 유일한 예외는 **네거티브의 기본·연령 안전
    항목**입니다 — 코드가 강제하며 유저 입력으로 끌 수 없습니다(#103). 그래서 되쓰기도
    부정 칸은 덮지 않습니다. → [DECISIONS #120](docs/DECISIONS.md)

153. **프롬프트 편집기는 `image-prompt-ui.js` 한 벌입니다.** 연성소와 크롭 모달이 같은 것을
    씁니다. 화면마다 태그 칸을 따로 만들면 반드시 갈라집니다(규칙 85와 같은 사정).
    명세 해석은 `image-prompt.js` 한 곳이고 **확장기·조립기를 주입**받습니다 — 그래서 하네스가
    실제 SLM 없이 계약을 검사할 수 있습니다. → [DECISIONS #120](docs/DECISIONS.md)

154. **LLM·이미지 생성이 끼는 경로는 하네스가 보지 못합니다.** 연성소·카드팩·보스 연성을
    고쳤으면 **실기로 한 번 눌러 보세요.** 🐛 `completeForgedCard`가 없는 변수(`data`)를 읽어
    AI 연성이 #108 이후 **한 장도** 만들어지지 않았는데, 하네스는 600항목 전부 초록이었습니다.
    → [DECISIONS #121](docs/DECISIONS.md)

155. **네거티브는 적게, 그리고 정확하게.** 넣은 낱말은 겨냥한 것만 밀어내지 않고 **그림체째로**
    밀어냅니다(규칙 15). 특히 **체형·얼굴 인상·화풍**을 가리키는 낱말을
    연령 안전 목적으로 쓰지 마세요 — 애니 화풍 자체가 밀려납니다. Danbooru에 없는 낱말
    도 넣지 마세요: 정확히 겨냥하지 못하면서 주의만
    잡아먹습니다. → [DECISIONS #123](docs/DECISIONS.md)

156. **저장소에는 콘텐츠 필터의 내용을 두지 마세요.** 기본 게임은 `rating`이 `safe`로 고정이라
    그 경로가 아예 돌지 않습니다 — 내용을 두면 돌지도 않으면서 단서만 됩니다. 목록·규칙·구현은
    전부 팩이 갖고(`image.filterPrompt`), 저장소는 **계약과 호출 자리**만 갖습니다.
    → [DECISIONS #128](docs/DECISIONS.md)
    → [DECISIONS #127](docs/DECISIONS.md)

157. **4B 모델에 금지어를 나열하지 마세요.** 부정문("~쓰지 않는다")은 잘 안 따르고, 금지어를
    적는 것 자체가 그 낱말을 **프라이밍**합니다. 흔한 낱말(`소녀` 등)을 금지하면 작명·플레이버가
    통째로 왜곡됩니다. **긍정문 한 절**로 줄이세요 — 규칙 44와 같은 사정입니다.
    → [DECISIONS #124](docs/DECISIONS.md)

158. **콘텐츠 필터는 긍정 프롬프트에서 거릅니다** (팩의 `image.filterPrompt`). 네거티브로
    거르려 하지 마세요 — 확률적 억제일 뿐이고 화풍을 끌고 갑니다(규칙 155). LLM·SLM 지시문에도
    넣지 마세요 — 작은 모델의 지능만 깎습니다(#124). **긍정에 없는 태그는 모델을 끌지 않으므로**
    이쪽이 확실하고 대가가 없습니다. 캐릭터 프롬프트도 **같은 필터를 지나야** 합니다(우회 방지).
    제거된 태그는 화면에 알리세요 — 조용히 지우지 마세요.
    → [DECISIONS #128](docs/DECISIONS.md)
159. **높은 등급에는 전제 조건이 둘입니다.** `flavorRating()`은 팩이 `image.filterPrompt()` 함수와
    **비어 있지 않은** `image.unsafePositive` 목록을 **둘 다** 가졌을 때만 등급을 올려 줍니다.
    🐛 함수만 확인하던 때는 목록을 비우면 등급은 높고 필터는 무력한 **반쪽 상태**가 됐습니다.
    "있는지"가 아니라 **"효력이 있는지"**를 보세요. 이것이 "필터 없이 높은 등급"을 도달
    불가능하게 만듭니다(우회의 대가가 기능 상실). **이 조건을 풀지 마세요.**
    판정은 순수 함수 `ratingFor(image)`이므로 하네스가 임의 입력으로 검사합니다.
    → [DECISIONS #129](docs/DECISIONS.md)

160. **등급이 올라간 경로에서 필터가 실패하면 막으세요** (fail-closed). 🐛 `try/catch`로 감싸
    원문을 통과시키던 때는 등급은 높은 채 안 걸러진 프롬프트가 전송됐습니다 — `catch`가
    "안전하게 넘어가기"처럼 보이지만 **이 경로에서 안전한 쪽은 중단**입니다. 상위 호출부가
    이미 "생성 실패 → 목업 대체"를 처리하므로 결과는 그림이 안 나오는 것뿐입니다.
    → [DECISIONS #130](docs/DECISIONS.md)

161. **이미 완성된 태그 묶음을 시드로 다시 확장하지 마세요.** "태그 재작성"이 16태그를 넣어
    두면 생성 버튼(기본 `augment`)이 그걸 다시 30태그로 펼쳐, 유저가 방금 고른 것이 또
    바뀝니다. 완성물을 넣는 동작은 모드를 `verbatim`으로 함께 바꾸세요.
    → [DECISIONS #131](docs/DECISIONS.md)

162. **종족·역할은 이름·플레이버와 달리 성능에 영향이 있습니다.** 크롭 모달에서 고칠 수 있게
    열었지만, 저장 시 **`sanitizeAndClampCardData`를 다시 태우고** 효과가 떼일 수 있음을
    **미리 경고**해야 합니다. 안 태우면 "파종체가 아닌데 기생을 들고 있는" 카드가 남습니다
    (규칙 119). → [DECISIONS #131](docs/DECISIONS.md)

163. **타입 표에 축을 추가하면 읽는 코드도 만드세요.** `CARD_TYPE_CO_OCCURRENCE`의 `pose`·`quality`는
    정의만 되고 **한 번도 읽히지 않아** 마법·함정이 행위 없는 정적 그림만 냈습니다(규칙 92와
    같은 사정 — 죽은 UI/데이터). 새 타입을 추가할 때 **표에 항목이 없으면 `unit` 규칙으로
    떨어진다**는 것도 기억하세요 — 함정이 인물 초상으로 나온 원인입니다.
    → [DECISIONS #132](docs/DECISIONS.md)

164. **마법·함정은 "상황", 소환수는 "초상", 건축물은 "장소"입니다.** 마법·함정에 `no_humans`를
    넣지 마세요 — 시전자와 대상이 함께 나오는 장면이 유희왕식입니다. 인원 0(순수 현상)을 다룰
    때는 `parseInt('0') || 1` 클램프와 `no_humans` 제거 분기를 함께 확인하세요.
    → [DECISIONS #132](docs/DECISIONS.md)

165. **이름 교정은 블랙리스트로 하세요.** 화이트리스트(=자기 타입 목록에 있어야 통과)로 하면
    한국어의 끝없는 낱말 중 목록에 없는 것이 전부 교정됩니다 — `"…역습 결계"`·`"…결정 화살"`
    같은 멀쩡한 이름이 갈아치워졌습니다. 잡으려는 것은 **타입 혼동**이고 그건 `forbidden`이
    표현합니다. → [DECISIONS #133](docs/DECISIONS.md)

166. **정규화 사전이 원문을 대체하게 하지 마세요 — 보강만 하세요.** 🐛 `canonical.length ? canonical : 원문`
    이라 낱말 하나만 맞아도 LLM 문장이 통째로 버려졌습니다. 사전은 주체·속성만 알아서 **행위가
    사라집니다**("seals a demon" → `monster`). 원문 구절을 함께 넘기고, 확장기에서도 두 낱말
    이상인 구절은 태그로 남기세요 — NovelAI·TIPO 모두 구를 이해합니다.
    → [DECISIONS #134](docs/DECISIONS.md)

167. **SLM(TIPO)은 상황을 만들지 못합니다 — 태그를 늘릴 뿐입니다.** 장면은 **LLM의 `visualSeeds`**와
    **타입 표의 `pose`**에서 와야 합니다. 그림이 심심하면 SLM을 의심하기 전에 그 둘이 실제로
    전달되는지 보세요. → [DECISIONS #134](docs/DECISIONS.md)

168. **연계 액션 목록을 손으로 적지 마세요 — 표에서 파생됩니다.** 프롬프트 안내는
    `comboActionGuide()`, JSON enum은 `comboActionEnum()`, 연성소 셀렉트는
    `refreshComboActionOptions()`입니다. 🐛 사본이 **셋**이었고 이미 갈라져 있었습니다
    (`card-pack.js` 한 파일 안에서 8개 vs 14개, `index.html`이 또 14개). 새 액션을 추가하면
    `PLAYSTYLE_BY_ACTION`도 채우세요 — 빠지면 조용히 `control`로 떨어집니다.
    → [DECISIONS #135](docs/DECISIONS.md)

169. **새 연계는 값이 아니라 축을 더하세요.** 피해·방어막·드로우를 하나 더 만드는 것은
    카드군을 늘리지 않습니다 — 14종이 "센 것/약한 것" 두 가지로 느껴졌던 이유입니다.
    지금 열려 있는 축: 축적(`overload`) · 위치(`vanguard`) · 전환(`shieldToBlade`) ·
    탈취(`plunder`) · 지연(`pact`). 새 축을 열 때 **훅을 만들기 전에 기존 인프라로
    표현할 수 있는지** 보세요 — 지연은 본체에 허용된 취약으로 표현됐습니다.
    → [DECISIONS #135](docs/DECISIONS.md)

170. **`로`/`으로`는 ㄹ받침 예외가 있습니다.** 을/를과 같은 짝으로 다루면 "칼날으로"가
    나옵니다 — ㄹ받침 뒤에는 `로`입니다(칼날로·서울로·물로). 플레이버 팩이 낱말을 바꾼 뒤
    이 교정기를 태우므로 팩을 켠 **모든** 문장이 영향을 받습니다.
    → [DECISIONS #135](docs/DECISIONS.md)

171. **연계의 네 번째 축은 `comboStatus`입니다.** 상태이상을 거는 연계를 새로 만들지 말고
    이 축을 읽으세요 (`inflict`·`spread`·`harvest`). 선택지·설명·프롬프트·셀렉트는 전부
    `STATUS_EFFECTS`에서 **읽는 시점에** 유도되므로 팩이 넣은 상태이상도 자동으로 나옵니다.
    🚫 행동 봉쇄(기절)는 선택지에서 제외합니다 — 매 턴 터지는 연계에 한 턴 박탈은 과합니다.
    → [DECISIONS #136](docs/DECISIONS.md)

172. **연계 축을 추가하면 `pvp-session.js`의 `slimTheme`에도 실으세요.** 빠지면 내 화면의
    거울이 기본값으로 돌아 상대는 감전을 걸었는데 내 화면에서는 다른 것이 걸립니다 —
    락스텝이 조용히 어긋나고 아무 오류도 안 납니다. 저장된 카드군에는 `repairArchetypeRecords`가
    값을 채워야 합니다(비워 두면 동작은 기본값인데 설명문에는 아무것도 안 적힙니다).
    → [DECISIONS #136](docs/DECISIONS.md)

173. **상태이상을 **어디에** 거는지는 연계가 말하지 마세요.** 본체·최전방·숙주 가능한 뒤쪽 중
    무엇이 될지는 관문(`applyStatusRespectingScope`)이 고르고 스스로 로그를 찍습니다.
    🐛 "바알에게 수정 2턴"이라 적고 실제로는 소환수에 걸린 로그가 나왔습니다 — 연계가 확실히
    아는 것은 **어느 진영인가**까지입니다. → [DECISIONS #136](docs/DECISIONS.md)

174. **피해에서 파생되는 수치도 `dealt`로 계산하세요 — 로그만이 아닙니다** (규칙 30의 기계 버전).
    🐛 흡혈이 `Math.floor(요청피해 * %)`이라, 상대 방어막이 **전부** 막아도 회복했고 보스 스텝도
    같았습니다. 카드에 "가한 피해의 N%"라 적혀 있으면 실제로 들어간 값을 모아서 쓰세요
    (`skill-effects`의 `dealtTotal`, `boss-ai`의 `stepDealt`, `strikeFrontLine().dealt`).
    피해 분기가 여러 개인 함수에 새 분기를 넣으면 그 합계에도 더하세요.
    → [DECISIONS #137](docs/DECISIONS.md)

175. **로그 문구를 단언하는 검사는 앞말을 함께 담으세요.** `' 피해!'`만 찾으면 **엔진이 찍은
    정직한 줄**에 걸려 검사가 헛통과합니다 — 실제로 `sacrificeStrike`가 그렇게 통과했습니다.
    `'바쳐 %d 피해!'`처럼 그 줄만 가리키는 앞말을 붙이세요.
    → [DECISIONS #137](docs/DECISIONS.md)

176. **유저가 고친 항목은 "추측"하지 말고 `card.userEdited`에 기록하세요** (`js/card-user-edits.js`).
    🐛 기본 카드 마이그레이션이 v1 문구 표로 추측하다가, 표가 없는 **종족·역할·플레이버를
    조용히 초기화**했습니다. 게다가 종족 차이를 "정의가 바뀌었다"로 읽어 **유저의 수정이
    스스로 초기화를 불렀습니다.** 크롭 모달에 편집 칸을 추가하면
    `USER_EDITABLE_CARD_FIELDS`에도 넣으세요 — 빠지면 그 항목만 조용히 사라집니다.
    → [DECISIONS #138](docs/DECISIONS.md)

177. **"정의에 없는 키를 지우는" 루프는 유저 데이터를 함께 지웁니다.** 기본 카드 새로고침이
    그렇게 도는데, 일러스트·프롬프트 명세처럼 **기록(`userEdited`)도 명시적으로 되살려야**
    다음 부팅에 또 지워지지 않습니다. → [DECISIONS #138](docs/DECISIONS.md)

178. **부팅 마이그레이션을 함수로 꺼내세요 — 인라인이면 하네스가 못 봅니다.**
    `refreshStarterCards(cards)`가 `loadInitialData` 안에 있어서 이 버그가 700항목을
    통과했습니다. 마이그레이션은 "유저 것이 살아남는가"와 "그래도 정의는 갱신되는가"를
    **양쪽 다** 검사해야 합니다. → [DECISIONS #138](docs/DECISIONS.md)

179. **성별(`sex`)과 기생은 다른 축입니다** (`js/card-sex.js`). 숙주 가능 여부는 **성별**이,
    매개 여부는 **사이클 효과를 가졌는가**가 정합니다. 🐛 예전엔 `cycleRole` 한 필드가 둘을
    겸해서, 기생 능력도 없는 카드가 매개를 달고 성인 팩에서 성별이 어긋났습니다.
    저장은 4분류(female·male·futa·neuter)지만 **화면에는 가임/불임만** 보입니다 — 4분류는
    그림의 인물 태그를 정하기 위한 값입니다. → [DECISIONS #140](docs/DECISIONS.md)

180. **성별은 종족이 아니라 형태로 추론하세요.** 사람 모습의 정령은 가임, 위습 모양은 불임입니다.
    🐛 추론 사전에 `tower`를 넣었더니 "tower shield"(방패)를 든 병사가 무성이 됐습니다 —
    겹치는 뜻이 있는 낱말은 빼세요(규칙 133). 그리고 **적힌 인물 태그(`1boy`/`1girl`)가
    형태 추측을 이깁니다.** → [DECISIONS #140](docs/DECISIONS.md)

181. **종족 태그에 인물 태그(`1girl`)를 넣지 마세요.** 인물 태그는 성별 축이 정합니다 —
    종족이 정하면 남성 컨셉 카드가 여성으로 그려집니다(실제로 `human`이 그랬습니다).
    → [DECISIONS #140](docs/DECISIONS.md)

182. **뱃지를 "가임/불임"이라 쓰지 마세요.** 규칙이 정하는 것은 **받을 수 있는가**뿐인데
    가임은 임신**시키는** 쪽까지 포함하는 말이라, 남성체에 "불임"을 붙이면 거짓이 됩니다.
    `canBeHost` / `숙주 가능·숙주 불가`가 정확한 낱말입니다. → [DECISIONS #141](docs/DECISIONS.md)
    ⚠️ **뱃지만 고치지 마세요 — 같은 값을 쓰는 툴팁·셀렉트 라벨도 함께 세세요.**
    🐛 `CARD_SEXES[*].desc`에 "임신당할 수 있다"가 **문자열로 박혀** 있어서, 연성소 성별
    셀렉트가 기본 모드에 없는 임신을 말하고 남성체를 숙주가 아니라고 했습니다(유저 신고).
    문구는 `describeSexForGate(key, gateFor(...))`로 **래퍼에서 유도**하세요 — 표에 규칙
    낱말을 적는 순간 팩이 래퍼를 갈아 끼워도 따라갈 수 없습니다(규칙 26·147·184와 같은
    사정). → [DECISIONS #230](docs/DECISIONS.md)

183. **기생의 두 방향을 한 플래그로 막지 마세요.** 받는 쪽(숙주)은 **몸**(성별 + `hostImmune`),
    옮기는 쪽(파종)은 **하는 일**(사이클 효과 보유)입니다. 둘은 상충하지 않습니다 — 옮기면서
    걸릴 수도 있고, 기계·골렘은 걸리지 않지만 포자를 뿌릴 수 있습니다.
    🐛 `cycleImmune`이 둘을 함께 막아 부화한 기생체가 옮기지도 못했습니다.
    → [DECISIONS #141](docs/DECISIONS.md)

184. **사이클의 기믹은 하나, 조건 래퍼는 사이클마다입니다** (`CYCLE_GATES`).
    감염(기생)은 **살아 있으면** 걸리고 성별을 보지 않습니다 — 남성체도 기생충에 감염됩니다.
    번식(임신)만 성별이 조건입니다(받는 쪽 여성체·양성체, 거는 쪽 남성체·양성체).
    어느 래퍼를 쓰는지는 `STATUS_CYCLES[type].gate`에 적고, **팩이 한 줄로 갈아 끼웁니다.**
    🐛 조건을 한 벌로 두면 성별이 기생까지 정해 "기생충에 안 걸리는 남자"가 나옵니다.
    → [DECISIONS #142](docs/DECISIONS.md)

185. **사이클 관문에는 불리언이 아니라 종류를 넘기세요.** `canHostCycle(e, 'parasite')`처럼요.
    🐛 `canReceiveCycleStatus(e, isCycle)`가 불리언만 받아 **어느 래퍼로 판정할지 알 수
    없었습니다.** 표시 문구도 래퍼가 들고 있습니다 — 조건이 바뀌었는데 문구만 그대로면
    거짓말이 됩니다. → [DECISIONS #142](docs/DECISIONS.md)

186. **카드 그림은 모드별로 두 벌입니다** (`js/card-art.js`). 기본용은 기존 평면 필드
    (`imageUrl`·`crop`·`prompt`·`promptSpec`), 성인용은 `card.artAdult`에 묶입니다.
    ⚠️ **`card.imageUrl`을 직접 읽지 마세요 — `cardImage(card)`/`cardCrop(card)`를 쓰세요.**
    직접 읽으면 팩을 켜도 기본 그림이 나옵니다. 크롭·프롬프트도 **같은 변형**의 것이어야
    합니다 — 남의 크롭을 씌우면 화면이 어긋납니다. 기본 모드에서는 성인 그림이 보이지
    않고, 성인 모드에서 성인 그림이 없으면 기본 그림을 빌립니다.
    → [DECISIONS #143](docs/DECISIONS.md)

187. **그림을 얻는 길은 생성 말고 업로드도 있습니다** (`uploadCardArt`). 올린 그림은
    **지금 보고 있는 변형**에 저장되고 크롭은 기본값으로 초기화됩니다(남의 그림에 이전
    크롭을 씌우면 어긋납니다). 원본 base64를 그대로 저장하지 마세요 — `optimizeCardImage`를
    반드시 지나야 합니다. 파일 입력은 쓰고 나서 `value`를 비우세요, 안 그러면 같은 파일을
    다시 골랐을 때 `change`가 뜨지 않습니다. → [DECISIONS #144](docs/DECISIONS.md)

188. **이미지 레퍼런스는 NovelAI의 `Precise Reference`입니다** — 바이브 트랜스퍼도 img2img도
    아닙니다(둘 다 만들었다가 버렸습니다). 인물의 **정체만** 가져오고 구도·자세는 프롬프트가
    정합니다 — img2img는 그 그림을 캔버스로 삼아 구도까지 묶어서, "같은 캐릭터의 **다음 장면**"을
    만들 수 없습니다. `action`은 그대로 `'generate'`이고 `director_reference_*` **다섯 배열**을
    나란히 싣습니다(인덱스가 곧 레퍼런스 한 장). 종류는 `base_caption`에 —
    `character`/`style`/`character&style`. **V4.5 전용**이고 바이브와 함께 못 씁니다.
    ⚠️ **Fidelity는 반전해서 싣습니다**(`1 - fidelity`) — 그대로 보내면 고정밀로 놓아도 결과가
    흐려집니다. 반전은 `buildPreciseReferenceParams` **한 곳**에서만 하세요(두 곳이면 되돌아옵니다).
    이건 제3자 구현들의 보고이고 실제 응답으로 검증하지 못했습니다 — 결과가 웹 UI와 어긋나면
    여기를 가장 먼저 의심하세요. → [DECISIONS #145](docs/DECISIONS.md)

189. **유료(Anlas) 기능은 기본 꺼짐 + 명시적 경고입니다.** 이 프로젝트의 생성은 전부 0 Anlas
    규격(해상도·스텝)에 맞춰져 있습니다 — Precise Reference만 예외로 **생성 1회당 +5 Anlas**이고
    (레퍼런스 장수에 비례) `useReferenceImage`가 켜졌을 때만 실립니다. 🐛 img2img로 오해했던
    판에서 "과금 근거 없다"며 경고를 뺐다가 되살렸습니다 — 과금 여부는 **기능마다** 확인하세요.
    못 실릴 이유는 셋입니다(V4.5가 아님 · 외부 URL 그림 · 꺼짐). 셋 다 화면이 **미리** 서로 다른
    문구로 알려야 합니다 — 켜 놓고 안 되는 이유를 모르는 상황을 만들지 마세요.
    → [DECISIONS #145](docs/DECISIONS.md)

190. **몸 조건은 몸을 가진 것(소환수)에만 거세요.** 마법·함정·건축물은 개체가 아니라
    **외부에서 오는 힘**이라 성별을 물을 근거가 없습니다 — 촉수 함정·음충 마법·기생 제단이
    사이클을 걸 수 있어야 합니다. 🐛 번식 래퍼가 `canSire`만 봤는데 `inferCardSex`는 비소환수를
    `neuter`로 추론하므로, `sanitize`가 효과를 떼어 **"기생 함정"을 아예 만들 수 없었습니다.**
    반대로 **받는 쪽은 열지 마세요** — 함정은 전장에 서지 않고 건축물은 몸이 아닙니다.
    무성 **소환수**의 제약은 그대로입니다(무성은 관여하지 않습니다).
    → [DECISIONS #146](docs/DECISIONS.md)

191. **바닐라 카드에 효과 이름을 붙이지 마세요.** 효과가 없는 것이 정의인데 `⚔️ 스킬명`을
    달면 효과가 있는 것처럼 읽힙니다. 🐛 카드 **상세**는 이미 `🃏 바닐라`로 바꿔 찍고 있었는데
    **앞면만** 그 분기가 없었습니다 — 같은 사실을 두 화면이 다르게 말하면 유저는 버그로 읽습니다.
    카드 표시를 고칠 때는 `card-renderer.js`(앞면)와 `card-detail.js`(상세)를 **한 쌍으로** 보세요.
    → [DECISIONS #147](docs/DECISIONS.md)

192. **팩 컨셉은 카드마다 달라야 합니다.** 🐛 `pool = exact.length ? exact : neutral`이라
    타입 전용 컨셉이 **하나라도** 있으면 중립 후보를 통째로 버렸고(바로 위 주석은 정반대를
    약속하고 있었습니다), `allround`의 소환수 전용이 1개뿐이라 **소환수 전원이 같은 이름**으로
    나왔습니다. 전용을 앞에 두되 중립도 후보에 남기고, 팩 단위 `usedConcepts`로 안 쓴 것을
    먼저 주세요. 폴백 스킬명은 팩 공용 값이 아니라 **그 카드의 최종 이름**에서 만드세요 —
    이름 교정(`fixCardName`·`retuneNameToElement`)이 **끝난 뒤**에.
    → [DECISIONS #147](docs/DECISIONS.md)

193. **바닐라는 "덜 만드는 카드"가 아닙니다 — 효과 대신 이름과 그림으로 값을 합니다.**
    성향 지시문은 프롬프트 **맨 끝**(가장 힘이 실리는 자리)에 붙습니다. 🐛 바닐라 문구가
    "효과 수치는 전부 0/**생략**"으로 끝나고 채울 필드를 둘만 들어서, 4B 모델이 이름·
    `visualSeeds`까지 빼먹었고 카드가 **팩 컨셉 이름 + 폴백 플레이버**로 떨어졌습니다
    (규칙 157의 프라이밍). 성향 지시문에는 **빼라**가 아니라 **채울 것을 이름으로** 쓰세요.
    폴백으로 떨어졌으면 **콘솔에 남기세요** — 조용히 넘기면 다음 신고 때 원인을 추측하게 됩니다.
    → [DECISIONS #147](docs/DECISIONS.md)

194. **유저가 신고한 축만 고치세요.** "효과명이 이상하다"는 신고에 카드 **이름**을 정하는
    축까지 같은 커밋에서 바꾸면, 유저는 신고하지 않은 것이 변한 화면을 보고 개악으로 읽습니다.
    옆에서 진짜 버그를 발견했더라도 **커밋을 나누고 먼저 말하세요.**

195. **접두·접미를 뗄 때는 어절 경계를 확인하세요.** 🐛 `enforceKeywordInName`이 그냥
    `startsWith`로 카드군 접두를 떼다가, 카드군 "천계기둥"의 이름 `"천계기둥의 심판"`을
    **`"의 심판"`** 으로 만들었습니다 — `"천계기둥의"`는 한 어절이라 그 중간을 자르면 조사만
    남습니다. 접두 뒤가 구분자일 때만 떼고, 남은 것이 **조사로 시작하면 거절**하세요.
    한국어에서 부분 문자열 일치는 낱말 일치가 아닙니다 (규칙 133·180과 같은 사정).
    → [DECISIONS #147](docs/DECISIONS.md)

196. **이름을 바꾸는 곳은 전부 콘솔에 남기세요.** 카드 이름 교정은 셋인데
    (`fixCardName`·`enforceKeywordInName`·`retuneNameToElement`) 가운데 하나만 조용해서,
    이름이 잘려 나가도 **콘솔에 아무 흔적이 없었습니다.** 유저가 "콘솔에는 아무것도 안 뜬다"고
    하면 그건 로그가 빠진 곳이 있다는 뜻입니다. 조용히 고치는 코드는 조용히 망가집니다.

197. **"다양하게 하라"는 4B 모델에 통하지 않습니다 — 코드가 굴려 사실로 지시하세요.**
    작명은 이 처방(규칙 108·123)을 안 쓰고 있었습니다. 🐛 모양 다섯 개를 이름 붙여 나열하고
    "매번 바꿔라"라고 해도 팩 5장이 전부 `A의 B`였습니다 — 메뉴를 주면 모델은 평균을 내서
    가장 익숙한 틀로 수렴합니다. `rollNameShape()`가 굴린 **하나만** 지시하면 다른 틀이
    나오기 시작합니다. ⚠️ 강제(재작성)는 하지 마세요 — 한국어 이름을 정규식으로 고치면
    놓치거나 문장을 망가뜨립니다 (규칙 81·165).
    → [DECISIONS #148](docs/DECISIONS.md)

198. **프롬프트의 예시가 곧 문법입니다.** 예시를 전부 한 모양으로 주면서 옆줄에
    "Do NOT use repetitive formulas"라고 적어 봐야 소용없습니다 — 모델은 부정문보다 예시를
    따릅니다. **첫 예시가 가장 셉니다.** 그리고 프롬프트가 코드보다 엄한 제약을 말하고 있지
    않은지 보세요: 작명 프롬프트는 `MAXIMUM 12`인데 코드 상한은 16이었고("반드시 직책으로
    끝낼 것"도 코드는 요구하지 않았습니다), 둘 다 모델을 근거 없이 좁히고 있었습니다.
    → [DECISIONS #148](docs/DECISIONS.md)

199. **프롬프트 enum·안내문은 전부 표에서 파생하세요 — 조건·비례·범위도요.** 🐛 규칙 168을
    `comboAction`·`comboStatus`에만 적용해서, `comboTrigger`/`comboScaling`/`comboScope`는
    프롬프트에 손으로 적힌 채였습니다. 표에 조건을 추가해도 LLM이 **영영 고를 수 없는 죽은
    선택지**가 됩니다(규칙 92와 같은 사정). `comboTriggerEnum/Guide`·`comboScalingEnum/Guide`·
    `comboScopeEnum`을 쓰세요.
    → [DECISIONS #149](docs/DECISIONS.md)

200. **ctx에서 읽는 수치는 전부 없을 때를 막으세요.** 🐛 `perAlly`가 `{ allies }`를 그대로
    곱해서, 호출부가 안 넘기면 NaN이 위력으로 샜습니다 — `Math.max(1, Math.round(NaN))`도
    NaN이라 막지 못합니다(규칙 53). `alliesOf`/`turnOf`처럼 **읽는 함수**를 두고 거기서
    기본값을 주세요. 새 비례·조건을 추가하면 **빈 ctx 검사**를 함께 넣으세요 — 이 버그가
    그 검사 하나로 잡혔습니다.
    → [DECISIONS #149](docs/DECISIONS.md)

201. **연계의 축은 "내 형편"과 "상대 판" 둘 다 있어야 합니다.** 조건 7종·비례 4종이 전부
    내 체력·손패·턴만 읽던 시절에는 이기고 있을 때 더 세지는 눈덩이만 만들어졌습니다.
    `foeBoardFull`·`perFoeMinion`처럼 상대를 읽는 축이 역전을 만들고, `statusOnBoard`·
    `perStatus`처럼 **다른 연계가 만든 상태**를 읽는 축이 유기성을 만듭니다.
    → [DECISIONS #149](docs/DECISIONS.md)

202. **카드 키워드는 `card-keywords.js`의 `CARD_KEYWORDS` 표로 읽으세요.** 🐛 그 파일은
    "규칙 변경 키워드를 읽는 단일 소스"라고 적어 두고 `readDirectAttack` 하나만 갖고 있었고,
    그래서 **"이 카드가 무슨 키워드를 갖는가"를 묻는 방법이 없었습니다.** 표에는 **뱃지로
    보이는 것만** 담으세요 — 안 보이는 것으로 덱을 묶으면 무엇이 기여하는지 알 수 없습니다
    (규칙 71). 값의 문턱도 표에 적으세요(`multiHit: 1`은 연타가 아닙니다).
    → [DECISIONS #150](docs/DECISIONS.md)

203. **`comboScopeValue`는 범위와 함께 정규화하세요** (`normalizeComboScopePair`).
    범위마다 뜻이 다릅니다(cardType은 카드 타입, keyword는 키워드 키). 🐛 `|| 'unit'` 한 줄로
    처리하다가 keyword 카드군이 값을 안 주면 `hasCardKeyword(card,'unit')`이 늘 false가 되어
    **연계가 영영 안 터지는 카드군**이 조용히 만들어졌습니다. 못 쓰는 값이면 값을 추측하지 말고
    **범위를 내리세요** — 컨셉이 엉뚱해지는 것이 죽은 카드군보다 알아채기 어렵습니다.
    → [DECISIONS #150](docs/DECISIONS.md)

204. **굿스터프를 카드군으로 만들지 마세요.** 🐛 효과 키워드(관통·흡혈)로 카드를 묶는
    `comboScope: 'keyword'`를 만들었다가 제거했습니다 — 관통을 가진 카드는 소속이 달라도
    그냥 좋은 카드이고, 그걸 소속으로 묶으면 "카드군"이 뜻을 잃습니다. 카드군이 관통
    **컨셉**을 갖는 것은 소속 판정이 아니라 **부여**(`comboKeywords`)로 표현하세요.
    하네스가 음성 통제로 지킵니다. → [DECISIONS #151](docs/DECISIONS.md)

205. **카드게임 용어가 나오면 이 저장소의 필드 이름부터 확인하세요.** 유저가 말한 "키워드"는
    `theme.keyword`(서리·심연·뇌정)였는데 저는 효과 키워드(관통·흡혈)로 읽어 **세 번** 빗나갔습니다.
    도메인 낱말을 내가 아는 뜻으로 먼저 해석하면 구현·검사·문서 한 벌이 버려집니다
    (규칙 198과 같은 사정 — 추측 한 번의 비용이 큽니다).
    → [DECISIONS #151](docs/DECISIONS.md)

206. **카드군 이름 키워드는 여러 개일 수 있습니다** (`keyword` 대표 + `keywords` 목록,
    `element`/`elements`와 같은 패턴). 읽기는 **`readThemeKeywords()` 한 곳**입니다 —
    `theme.keyword`를 직접 읽으면 다중 키워드 카드군에서 한쪽만 봅니다(규칙 116과 같은 사정).
    정규화는 **대표를 늘 첫째로** 둡니다 — 어긋나면 화면과 규칙이 갈립니다.
    새 축을 추가하면 `slimTheme`(규칙 172)·`repairArchetypeRecords`·프롬프트 **응답 읽기**
    (규칙 42)를 함께 챙기세요. → [DECISIONS #152](docs/DECISIONS.md)

207. **연계 조건·비례는 `ctx.theme`을 읽을 수 있습니다.** `checkTrigger`/`applyScaling`이
    관문에서 `theme`을 ctx에 넣어 줍니다 — 호출부마다 챙기게 두면 한 곳을 빠뜨리고 그
    조건만 조용히 불발합니다. 개수가 아니라 **종류**를 세는 축(`perKeywordKind`)이
    "같은 카드 도배"와 "고르게 섞기"를 구별합니다.
    → [DECISIONS #152](docs/DECISIONS.md)

208. **카드군 흡수는 빈 칸만 채웁니다 — 버리는 것은 콘솔에 남기세요.** 동일성 게이트가
    대표 키워드로 판정하므로 "서리+뇌정 결사"는 기존 [서리] 카드군에 흡수되고 뇌정은
    버려집니다. 정책은 맞지만 조용하면 유저가 원인을 찾을 수 없습니다. 게이트를
    **키워드 집합 비교로 바꾸지 마세요** — 유사 카드군이 다시 불어납니다(#97·#112).
    → [DECISIONS #152](docs/DECISIONS.md)

209. **"관통 덱 컨셉"은 소속이 아니라 `comboKeywords`(다루는 것)입니다.** 카드군이 무엇을
    다루는지 선언하고 `keywordSynergy`·`perThemeKeyword`가 "그걸 실제로 깔았는가"를 읽습니다 —
    **선언과 덱이 맞아야 값을 합니다.** 13종 전부가 컨셉이 될 수 있습니다(규칙 204와 짝).
    → [DECISIONS #153](docs/DECISIONS.md)

210. **부여할 수 있는 키워드는 `GRANTABLE_KEYWORDS` 둘뿐입니다** — 엔진이 전투 중에 읽는
    것이 그 둘이기 때문입니다(`directAttack`은 `canAttackFace`가 소환수에서, `pierceShield`는
    `dealFaceDamage`가 **진영 버프**에서). 나머지 11종은 카드 효과 해석기 전용이라 소환수에
    얹으면 아무도 읽지 않습니다 — 화면에는 부여됐다고 뜨는 **죽은 기능**이 됩니다(규칙 92·163).
    목록을 늘리려면 **읽는 자리를 먼저** 만드세요. 부여는 소환수당 한 번입니다(규칙 102).
    → [DECISIONS #153](docs/DECISIONS.md)

211. **충전(`side.buffs.charges`)은 카드군마다 따로인 공용 자원입니다.** 생산(`stockpile`) ·
    조건(`charged`) · 비례(`perCharge`) · 소비(`discharge`)가 같은 풀을 읽습니다 —
    🐛 예전엔 `overload` 하나만 써서 액션 24개가 서로를 모르는 fire-and-forget이었습니다.
    한 풀을 카드군끼리 **공유하게 만들지 마세요** — 덱에 카드군을 섞을수록 이득이 되어
    정체성이 무너집니다. 조건·비례는 `ctx.helpers.charge`를 경유해 읽습니다(게임 뷰에 없습니다).
    → [DECISIONS #154](docs/DECISIONS.md)

212. **같은 자원을 쓰는 액션끼리 천장을 맞추세요.** `discharge`(5충전×6=30)와 `overload`
    (1회 방출 30)가 같은 천장입니다 — 다르면 한쪽이 상위호환이 됩니다. 그리고 **쌓는 액션에
    즉발 이득을 얹지 마세요**: 쌓는 동안 아무것도 안 하는 것이 그 액션이 치르는 값입니다
    ("콤보 하나는 효과 하나만"). 상한에 닿으면 **발동하지 마세요** — 헛발동은 로그만 더럽힙니다.
    → [DECISIONS #154](docs/DECISIONS.md)

213. **`echo`는 다른 액션을 입력으로 받는 유일한 연계입니다 — 재귀 가드가 셋입니다.**
    ① `_echoGuard`(되풀이 도중 중첩 차단) ② `echo`는 **기억에 남기지 않는다**
    (`runArchetypeCombo`의 기록부) ③ 기억이 `echo`여도 거절. 하나라도 빠지면 판이 멈춥니다.
    **불발(null)은 기록하지 마세요** — 터지지 않은 것을 되풀이할 수는 없습니다. 그리고
    되풀이한 연계가 불발이면 **반향도 불발**입니다(안 그러면 로그만 남고 아무 일도 없습니다).
    위력은 `tierAdjustedBase(되풀이할_액션)`으로 다시 계산하세요 — `ctx.scale`은 echo의
    등급 보정이 걸려 있습니다. → [DECISIONS #155](docs/DECISIONS.md)

214. **전투 전용 카드군 상태는 `side.buffs`에 두고 헬퍼로만 읽으세요** (`charge`·`recall`).
    저장에 새지 않고 `initBattle`이 버프를 비울 때 함께 사라집니다. **카드군마다 따로**여야
    합니다 — 한 칸을 공유하면 다른 카드군의 자원·기억을 써 버립니다.
    → [DECISIONS #154](docs/DECISIONS.md), [#155](docs/DECISIONS.md)

215. **덱의 끝이 맨 위입니다** (`drawTo`가 pop합니다). 맨 위로 올리려면 `push`,
    맨 아래로 보내려면 `pop` → `unshift`입니다. 반대로 하면 **아무 효과가 없습니다** —
    `plunder`가 같은 함정을 주석으로 남겨 뒀습니다.
    → [DECISIONS #156](docs/DECISIONS.md)


217. **확정 선택은 무작위보다 한 등급 비쌉니다.** `handDisrupt`(무작위 파기)는 tier 3,
    `ransack`(골라서 파기)은 tier 4입니다. 그리고 **무작위를 안 쓰는 선택**(가장 비싼 것
    등)은 `battleRng`를 거치지 않으므로 PvP 락스텝과 무관합니다 — 규칙 5를 어기는 게
    아닙니다. → [DECISIONS #156](docs/DECISIONS.md)

218. **새 연계를 만들기 전에 같은 자원을 건드리는 액션이 있는지 보세요.** 🐛 `ransack`(상대
    손패를 골라서 파기)을 만들었는데 `handDisrupt`(무작위 파기)가 **바로 위 몇 줄**에 있었습니다.
    "확정 선택"만 얹은 것은 새 축이 아니라 **같은 축의 큰 값**입니다(규칙 169). #151(굿스터프를
    카드군화)과 같은 유형의 실수입니다 — 30개 액션 중 **같은 자원**(손패·덱·전장·충전)을
    쓰는 것을 먼저 확인하세요. → [DECISIONS #157](docs/DECISIONS.md)

219. **활성 비용(`activationCost`)은 `js/activation-cost.js` 표 하나에서 나옵니다** —
    예산 할인(`evaluateCardPower`)과 실행 관문(`skill-effects.js` 맨 앞) 양쪽이 그 표를
    읽습니다. **비용은 카드 한 번**입니다: 관문을 효과 해석기 맨 앞에 두세요 — 효과마다
    치르면 한 카드가 여러 번 뭅니다. ⚠️ 할인을 **0.5 밑으로 내리지 마세요** —
    "비용 붙이고 효과 두 배"가 늘 이득이 되어 모든 카드가 비용 카드가 됩니다.
    ⚠️ **스탯에는 할인을 곱하지 마세요** — 비용은 효과를 쓸 때 치르고 몸은 남습니다.
    → [DECISIONS #158](docs/DECISIONS.md)

220. **문구에 `을(를)`·`은(는)` 같은 조사 리터럴을 쓰지 마세요.** 🐛 실기에서
    `"내 종속체 1체을(를) 치르고"`가 화면에 그대로 나왔습니다. `korean-grammar.js`를 거칠 수
    없는 자리(import 0이어야 하는 모듈, 프롬프트 문자열)라면 **애초에 조사가 붙지 않는
    문장**으로 쓰세요 — `[비용: …]`처럼요. 규칙 170과 같은 사정입니다.
    → [DECISIONS #158](docs/DECISIONS.md)

221. **필드에서 덱으로 되돌릴 때는 전장 상태를 벗기세요** (`statuses`·`summonedTurn`·
    `canAttack`·`keywordGranted`·`stepBuffed`·`blockedBy`). 🐛 그대로 넣으면 **체력 3짜리가
    덱에 남아** 다시 뽑아도 死카드입니다. `maxHp`로 체력을 되살리고, 덱의 **끝**에 넣으세요
    (규칙 215 — 앞에 넣으면 영영 안 돌아옵니다).
    → [DECISIONS #159](docs/DECISIONS.md)

222. **죽음을 가로채는 훅을 만들지 마세요 — 지금은 못 합니다.** `removeDead`가 **13곳**에서
    불립니다. 한두 곳만 가로채면 일부 죽음 경로에서만 되는 반쪽 기능이 됩니다(#94·규칙 120과
    같은 유형). 하려면 ① 소유 진영을 소환수에 새기고 ② 13곳을 한 지점으로 모으는 것이
    **선행 작업**입니다. 그 전까지 "죽으면 ~한다"는 기믹은 **죽기 전에 회수**하는 쪽으로
    표현하세요(`recycle`). → [DECISIONS #159](docs/DECISIONS.md)

223. **소환 후유증을 풀 때는 `summonedTurn`을 지우세요.** `refreshMinions`가
    `summonedTurn >= turnCount`로 판정하므로, `canAttack`만 켜면 다음 `refreshMinions`에서
    **다시 묶입니다** — "즉시 공격"이 한 프레임만 사는 거짓이 됩니다.
    → [DECISIONS #160](docs/DECISIONS.md)

224. **`resolveMinionAttack(slotIdx, targetKey)`는 2인자입니다.** 계획 문서에 있는 3인자
    (`sideKey, slotIdx, targetKey`) 버전은 실제 코드에 없습니다 — 상대 진영은
    `foeMinionAttack(slotIdx, minion, targetKey)`입니다. 🐛 계획서 시그니처를 코드 확인 없이
    써서 "피해 0"이 나왔고 기능이 깨진 것으로 오판했습니다. **계획서는 코드가 아닙니다.**
    → [DECISIONS #160](docs/DECISIONS.md)

225. **공짜 시전(`freeCast`)은 마나만 건너뜁니다.** 전장 상한 같은 다른 관문은 그대로
    지나야 합니다 — 우회하면 "슬롯 5기"가 생겨 규칙이 무너집니다. `spendCard(side, card,
    freeCast)`는 손패 제거를 그대로 시도하세요: 덱에서 온 카드는 손에 없어 `findIndex`가
    -1이고 조용히 넘어갑니다(별도 분기가 필요 없습니다).
    → [DECISIONS #161](docs/DECISIONS.md)

226. **연계가 카드를 내게 하려면 헬퍼로 주입하고 거기에 가드를 두세요.**
    `archetype-combos`는 엔진을 import할 수 없습니다(순환) — `helpers.castFromDeck`처럼
    주입합니다(`pvp-battle`·`boss-ai`와 같은 방식). 🚧 시전된 카드가 **또 자기 카드군
    연계를 터뜨리므로**, 그게 다시 같은 액션이면 덱이 통째로 나갑니다. 가드는 헬퍼 쪽에 두고,
    못 냈으면 **덱으로 되돌리세요**. → [DECISIONS #161](docs/DECISIONS.md)

227. **메인 LLM은 제공자를 갈아 끼울 수 있습니다** (`js/llm-providers.js`, import 0).
    `callOllamaChat`은 **이름만 유산**이고 뜻은 "메인 LLM 호출"입니다 — 호출부 12곳이
    그 계약(`format` 있으면 파싱된 객체, 없으면 원문)에 기대므로 이름을 바꾸지 마세요.
    분기는 그 함수 **맨 앞**입니다(아래는 전부 Ollama 전용: 모델 자동 대체·`think`·`options`).
    제공자를 추가하면 `buildRequest`/`extractText` 둘만 쓰고, OpenAI 규격이면 **조립기를
    공유**하세요(복제하면 갈라집니다). → [DECISIONS #163](docs/DECISIONS.md)

228. **클라우드 제공자에서 "연결 확인"을 실제 호출로 하지 마세요.** `checkOllamaOnline`은
    카드팩이 **열 때마다** 부릅니다 — 실제 호출로 확인하면 팩을 열 때마다 돈이 나갑니다.
    **키가 있는가**로만 판단하세요. 그리고 기본 제공자는 **로컬 Ollama**로 두세요 —
    설정을 안 만진 사람에게 과금되면 안 됩니다.
    → [DECISIONS #163](docs/DECISIONS.md)

229. **브라우저에서 직접 부르는 API는 제약을 화면에 적으세요.** 키가 localStorage에 **평문**
    저장되고, CORS를 막는 제공자는 아예 못 부릅니다(브라우저에는 `TypeError: Failed to fetch`
    로만 보입니다). 아는 것과 **모르는 것을 구분해** 적으세요 — Vertex·Gateway는 "확인하지
    못했습니다"라고 적고 검사로 못 박았습니다. 🔐 키를 **쿼리스트링에 넣지 마세요**(URL은
    로그·히스토리에 남습니다) — 헤더를 쓰세요. → [DECISIONS #163](docs/DECISIONS.md)

230. **Vertex의 "키"는 서비스 계정 JSON이고, 그건 토큰이 아니라 서명 재료입니다**
    (`js/gcp-auth.js`). JWT를 RS256으로 서명해 `token_uri`에서 액세스 토큰(1시간)으로
    바꿔야 합니다 — 브라우저 Web Crypto로 됩니다(토큰 엔드포인트 CORS 통과, 실측).
    **토큰은 메모리에만** 캐시하세요(localStorage에 넣으면 토큰까지 디스크에 남습니다).
    URL의 `PROJECT` 자리는 JSON의 `project_id`로 채우세요 — 안 채우면 404인데 원인이
    URL이라는 걸 알아채기 어렵습니다. 🔴 개인키는 API 키보다 위험하다는 것을 **화면에**
    적으세요. → [DECISIONS #164](docs/DECISIONS.md)

231. **`TypeError: Failed to fetch` 한 번으로 "CORS 막힘"이라 단정하지 마세요.** 그 오류는
    CORS·DNS·일시적 네트워크 장애를 구분하지 않습니다. 🐛 Vercel AI Gateway를 한 번의 실패로
    "막힘"이라 문서에 적었는데 다시 재니 통과였습니다. 가르는 방법: `mode:'no-cors'`로 보내
    **서버에 닿는지** 먼저 확인하세요(닿으면 opaque 응답, 못 닿으면 그때도 던집니다).
    → [DECISIONS #164](docs/DECISIONS.md)

232. **모델 목록은 제공자마다 다릅니다** — `models`(기본 목록) + `buildModelListRequest`/
    `extractModelList`(실시간 조회). 조회는 **GET이고 토큰을 안 써서 무료**지만 **버튼**으로
    두세요(창을 열 때마다 부르면 매번 네트워크를 탑니다). 🐛 **키가 없다고 미리 막지 마세요** —
    Vercel Gateway의 `/v1/models`는 인증 헤더가 **없을 때** 공개 목록을 주고 틀린 키에는
    401입니다. 🔧 구글은 `models/` 접두를 붙여 주므로 떼어 내세요(안 떼면 `…/models/models/x`).
    지금 쓰는 모델이 목록에 없으면 **앞에 끼워 넣으세요** — 안 그러면 셀렉트가 조용히 버리고
    저장 때 다른 모델이 됩니다. → [DECISIONS #165](docs/DECISIONS.md)

233. **CORS는 호스트가 아니라 엔드포인트·메서드 단위로 확인하세요.** 🐛 Vertex의
    `:generateContent`(POST)는 열려 있는데 **같은 호스트의 프로젝트 경로 GET은 막혀 있습니다** —
    한 엔드포인트가 된다고 전체가 되는 게 아닙니다. Vertex **목록 조회**는 프로젝트 없는
    `{지역호스트}/v1beta1/publishers/google/models`를 쓰세요(모델 목록은 프로젝트마다 다르지
    않습니다). ⚠️ **생성 호출은 프로젝트 경로가 맞습니다** — 같이 바꾸면 깨집니다.
    → [DECISIONS #166](docs/DECISIONS.md)

234. **인증을 얻는 자리는 `resolveLlmAuth` 하나입니다.** 🐛 생성 호출만 서비스 계정 JSON을
    토큰으로 교환하고 **모델 목록 조회는 JSON을 그대로 `Bearer`에 실어** 401이 났습니다.
    "인증을 어떻게 얻는가"를 두 곳에 쓰면 반드시 한쪽만 고쳐집니다(#94의 두 벌 구현,
    규칙 120과 같은 모양). 새 경로가 키를 쓰면 **그 함수를 지나게** 하세요 — 소스 검사가 지킵니다.
    → [DECISIONS #167](docs/DECISIONS.md)

235. **임베딩(bge-m3)·태그 SLM(TIPO)은 항상 로컬입니다** — `localOllamaUrl(settings)`을 쓰세요.
    🐛 `llmUrl`의 뜻을 "메인 LLM 주소"로 바꾸면서 그 둘이 같이 끌려가, 제공자를 Vertex로
    바꾸니 `…/publishers/google/api/tags`를 불러 CORS·404가 났습니다. **필드의 뜻을 바꾸면
    그 필드를 읽는 곳을 전부 세세요**(규칙 116·206과 같은 사정 — 이번엔 읽는 쪽을 안 셌습니다).
    → [DECISIONS #168](docs/DECISIONS.md)

236. **소스를 검사할 때는 주석을 걷어내세요.** 🐛 "이 필드를 직접 읽지 않는다"를 소스 전문에서
    찾았는데, **그 필드 이름을 설명하는 주석**에 걸려 헛실패했습니다. 주석 줄을 빼고 보세요 —
    규칙 175(로그 문구 검사에 앵커를 걸 것)와 같은 사정입니다.
    → [DECISIONS #168](docs/DECISIONS.md)

237. **Vertex의 404는 모델 이름이 아니라 경로를 의심하세요 — 축이 둘입니다.**
    **버전**(GA는 `/v1`, 신형·프리뷰는 `/v1beta1`)과 **위치**(지역 엔드포인트는 그 지역에
    배치된 모델만 받는다)입니다. 기본 위치는 `global`이고, 글로벌은 호스트에 지역 접두가
    **없습니다**(`aiplatform.googleapis.com`) — 호스트와 `locations/`를 **함께** 바꾸세요.
    모델 목록은 **전역 카탈로그**라 여기서 못 쓰는 모델이 섞여 있습니다(#166) — 그 사실을
    화면에 적으세요. → [DECISIONS #169](docs/DECISIONS.md), [#170](docs/DECISIONS.md)

238. **기본값을 바꿨으면 저장된 옛 기본값도 올리세요** (`upgradeLegacyLlmUrl`).
    🐛 기본값만 바꾸면 **이미 쓰던 사람에게는 아무 일도 일어나지 않습니다** — 저장된 값이
    이깁니다. ⚠️ 올리는 것은 **손대지 않은 옛 기본값 하나**뿐입니다. 유저가 직접 고른 값까지
    끌고 가면 "내가 고른 것이 조용히 바뀌는" 일이 됩니다(규칙 151·176과 같은 사정).
    → [DECISIONS #170](docs/DECISIONS.md)

239. **카드군 추첨은 `1/허용속성수`로 가중하세요.** 다속성 카드군은 **어떤 속성 추첨에도**
    후보로 들어오므로 균등 추첨이면 mono의 6배를 가져갑니다 — 실측으로 카드군 8개 중 다속성
    둘이 전체의 **2/3**이었습니다. 재야 할 값은 조건부 확률이 아니라 **속성을 균등 추첨했을
    때의 전체 등장률**입니다. → [DECISIONS #171](docs/DECISIONS.md)

240. **코드가 굴려 지시할 때는 선택지를 빠뜨리지 마세요 — 없는 선택지는 영영 안 나옵니다.**
    🐛 슬롯마다 카드군을 못 박으면서(#112) "소속 없음(범용)"을 후보에 안 넣어, 팩에서 새로
    만드는 카드의 범용 비율이 **0%**였습니다. 프롬프트는 "35~40%는 범용"이라 말하는 중이었고요 —
    **프롬프트와 코드가 다른 말을 하면 코드가 이깁니다**(규칙 108의 반대편). 같은 줄이 팩 모드도
    안 봐서 카드군 집중 팩·범용 전용 팩이 통째로 무시됐습니다. 추첨을 코드로 옮길 때는
    **그 축의 값 전부**가 후보에 있는지 세어 보세요. → [DECISIONS #171](docs/DECISIONS.md)

241. **건축물은 개체가 아니라 판에 깔리는 필드·배경입니다 — 종족이 없습니다.**
    판정은 `canHaveRaces(cardType)` 한 곳이고 추첨·정제·정산·편집 UI 넷이 그걸 읽습니다.
    🐛 규칙 190이 성별·사이클엔 그렇게 해 뒀는데 **종족만 예외로 남아** 건축물 45%가 종족을
    받았고, 몸 없는 카드가 종족 덱(`comboScope:'race'`)의 머릿수가 됐습니다. 그림은 인물 없는
    **넓은 경치**이고 이름은 구조물뿐 아니라 **지형**도 됩니다.
    → [DECISIONS #172](docs/DECISIONS.md)

242. **부팅 정산(`rebalanceExistingCards`)의 감지 목록에 새 축을 넣으세요.**
    "달라진 것이 있을 때만" 반영하므로, 목록에 없는 축만 달라지는 카드는 **조용히 건너뜁니다** —
    옛 값이 영영 남습니다. `targetChanged`·`trapChanged`·`racesChanged`가 전부 그렇게 뒤늦게
    추가됐습니다. sanitize에 교정을 넣으면 그 축의 감지도 함께 넣으세요.
    → [DECISIONS #172](docs/DECISIONS.md)

243. **필드(건축물)는 공격 대상이 아니고, 본체를 막지도 않습니다.** 판정은
    `attackableMinions()` 한 곳 — `canAttackFace`·UI 후보·리다이렉트·기본 대상·매혹·봇이
    전부 그걸 읽고, **해결 지점에서도** 막습니다(규칙 49). 셋이 한 묶음입니다: 공격 불가 ·
    본체 안 막음 · **효과 피해는 들어감**. 하나라도 빠지면 부술 수 없는 벽이거나 무적이 됩니다.
    → [DECISIONS #174](docs/DECISIONS.md)

244. **좁은 제거는 싸게 매기세요.** `destroyStructure`·`disableStructure`는 2마나 커먼이고
    범용 `destroy`는 5마나 epic입니다 — 상대가 그 카드 타입을 안 냈으면 死카드이기 때문입니다.
    값이 같으면 좁은 효과가 존재할 이유가 없습니다. 대응 수단을 높은 등급에 가두지도 마세요.
    → [DECISIONS #174](docs/DECISIONS.md)

245. **`import { x }`가 없는 이름을 가리키면 부팅이 통째로 멈춥니다 — 하네스는 그걸 못 봅니다.**
    하네스 자신도 모듈이라 "검사가 빨갛다"가 아니라 **아예 안 뜹니다**(규칙 114·137).
    `모듈 계약` 스위트가 62개 모듈의 이름 import 805개를 export 선언과 대조합니다.
    ⚠️ 동적 import로 확인하지 마세요 — `?v=`를 붙이면 모듈이 두 벌이 되고 `main.js` 부팅이
    다시 돕니다. 소스를 읽어 세세요. 새 모듈 파일을 만들면 `MODULE_FILES`에 더하세요.
    → [DECISIONS #175](docs/DECISIONS.md)

246. **모듈을 고친 뒤 하네스가 이상하면 먼저 새로고침하세요.** 페이지가 옛 모듈과 새 모듈을
    **섞어** 들고 있으면 무관한 검사가 빨개져 원인을 오판합니다 — 실제로 그렇게 한 번 헤맸고,
    유저가 신고한 `does not provide an export named …`도 같은 현상이었습니다(서버는 이미
    `no-store`를 보내고 있었습니다). → [DECISIONS #175](docs/DECISIONS.md)

247. **진화는 "전장 자원 → 덱 품질" 축입니다** (`evolveMinion`). 진화형은 **세 순서**로 찾습니다:
    마법이 지정한 이름(`evolveInto`) → 카드에 적은 `evolvesTo` → 같은 카드군의 더 비싼 소환수.
    덱에 없으면 **불발이고 그게 정상**입니다 — 덱을 그렇게 짜야 값을 합니다(불발은 로그로 말하세요).
    ⚠️ 진화체는 **새로 소환된 것**입니다. 후유증을 물려받게 하면 "갓 소환 → 즉시 진화 → 즉시
    공격"으로 규칙이 뚫립니다. 밑재료는 죽는 게 아니라 **교체**됩니다(사망 훅 없음).
    → [DECISIONS #176](docs/DECISIONS.md)

248. **변신은 치우지 않습니다 — 그래서 파괴와 다른 축입니다.** 상대 전장에 소환수가 있으면
    본체를 못 치므로(#84) 변신은 **벽을 남깁니다**. 공격력을 0으로 두지 마세요(반격 없는 벽은
    상대에게 편합니다). 효과·진화형은 **전부 벗기세요** — 남기면 약화가 아닙니다.
    → [DECISIONS #176](docs/DECISIONS.md)

249. **진영이 고정된 효과는 `harmful`/`beneficial` 분류를 반드시 맞추세요.** 🐛 진화를
    beneficial에 안 넣으면 `targetSide`가 'foe'로 교정돼 **상대를 진화시켜 주는** 카드가 됩니다 —
    규칙 141(버프 사이클이 적에게 토큰을 선물했던 사고)과 정확히 같은 모양입니다.
    → [DECISIONS #176](docs/DECISIONS.md)

250. **전장에 설 몸은 `makeFieldEntity()` 한 곳에서 만드세요.** 소환·진화·변신이 같은 모양을
    써야 합니다 — 몸을 두 곳에서 만들면 같은 카드가 경로에 따라 달라집니다(#94의 재발).
    → [DECISIONS #176](docs/DECISIONS.md)

251. **카드 사이의 링크는 코드가 겁니다 — LLM에게 이름을 맞추게 하지 마세요.** 이름은 생성
    뒤에도 세 곳이 고칩니다(`fixCardName`·`retuneNameToElement`·`enforceKeywordInName`).
    프롬프트에는 **세계관만** 잇게 하고, 실제 연결(`evolvesTo`)은 **둘 다 만들어 교정이 끝난 뒤**
    코드가 적으세요. 짝을 만드는 슬롯은 **연속**이어야 합니다 — 파이프라인이 한 칸만 앞서기
    때문입니다(#177). → [DECISIONS #178](docs/DECISIONS.md)

252. **이미 공개된 팩 슬롯을 다시 공개하지 마세요.** `revealSingleCardSlot`은 효과음·색종이를
    다시 터뜨리고 **선택 버튼을 새로 만들어 유저가 고른 상태를 지웁니다.** 카드 그림만 바꾸려면
    `repaintPackCard()`로 첫 자식만 교체하세요. → [DECISIONS #178](docs/DECISIONS.md)

253. **하네스는 어느 스위트가 죽어도 공유 상태를 되돌려야 합니다.** 🐛 `suiteCombos`가 소스
    fetch 실패로 죽자 `state.archetypesList`가 **스텁 한 개만 남은 채** 다음 스위트로 넘어가
무관한 검사가 빨개졌습니다(규칙 134가 경고한 그것). 스위트마다 try/finally를 다는 대신
    `runAllSuites`의 **한 자리**에서 되돌립니다. → [DECISIONS #178](docs/DECISIONS.md)

254. **진화 조건은 `COMBO_TRIGGERS`를 재사용합니다 — 새 표를 만들지 마세요** (규칙 199).
    🚫 `boardEmpty`만 진화에 못 씁니다(진화할 몸이 전장에 서 있으니 영원히 거짓). 판정은
    `startTurn`의 `refreshMinions` **뒤**이고 **한 턴에 한 기**만 자랍니다 — 넷이 동시에 크면
    대응할 수가 없습니다. → [DECISIONS #179](docs/DECISIONS.md)

255. **`evolvesTo`와 `evolveCondition`은 한 쌍입니다.** 🐛 조건을 조립 때 박으면 그 시점엔
    `evolvesTo`가 없어 **sanitize가 죽은 값으로 보고 지웁니다.** 링크와 조건은 같은 자리에서
    (`linkEvolvePair`) 함께 박으세요. → [DECISIONS #179](docs/DECISIONS.md)

256. **합체는 입구가 둘, 재료 판정은 하나입니다** (`missingFusionMaterials`).
    카드 자신(`fusionMaterials`)은 **전장 재료만**, 융합 마법(`fuseSummon`)은 **전장+손패**를 씁니다 —
    넓은 쪽이 그 주문의 값입니다. 재료는 **이름**으로 가리키고(`id`는 팩마다 새로 생겨 못 맞춥니다)
    읽는 자리는 `readFusionMaterials()` 하나입니다. 재료는 **살아 있는 소환수**만 됩니다.
    → [DECISIONS #180](docs/DECISIONS.md)

257. **재료 요구는 비용이라 예산이 깎입니다** (`1 - 0.2 × 재료수`, 하한 0.5).
    ⚠️ 활성 비용(#158)과 달리 **스탯에도** 곱합니다 — 합체체는 몸 자체가 보상이라, 스탯을 빼면
    재료 요구가 순수한 손해가 되어 아무도 안 만듭니다. 소환수만 재료를 요구할 수 있고
    (주문·함정·필드는 전장에 서지 않습니다) sanitize가 설계 시에 뗍니다(규칙 119).
    → [DECISIONS #180](docs/DECISIONS.md)

258. **카드군의 이름 키워드 개수는 코드가 굴려 사실로 지시하세요** (`rollThemeKeywordCount`).
    🐛 창설 지시문이 단수 `themeKeyword`만 요구해서, 복수 필드가 스키마에 있는데도 저장된
    카드군 **9개가 전부 키워드 1개**였습니다 — 멀티 키워드(`메테오`+`천체`)가 영영 안 나왔습니다.
    기계(#152)는 멀쩡했고 **지시문이 못 보게 하고 있었습니다.** 1개일 때도 복수 필드를 채우라고
    말하세요 — 그래야 읽는 자리가 늘 같습니다. → [DECISIONS #181](docs/DECISIONS.md)

259. **소속 지시문에는 그 카드군이 *무엇인지*를 실으세요** (`archetypeBrief`).
    이름·id·대표 키워드만으로는 "이 카드군답게 지어라"가 공허합니다 — 컨셉은 목록 줄에
    60자로 잘려 섞여 있을 뿐이라 모델이 아홉 줄에서 찾아 연결해야 했습니다. 키워드는
    **목록 전부**를 주세요(대표만 주면 다중 키워드 카드군이 한 낱말로 쏠립니다 — 규칙 206).
    → [DECISIONS #181](docs/DECISIONS.md)

260. **프롬프트 문구 검사는 소스 위치가 아니라 함수의 출력으로 재세요.** 🐛 템플릿 구간을
    `indexOf`로 잘라 정규식을 걸었더니, 문구를 함수로 뺀 순간(그게 옳은 구조다) 검사가
    헛실패했습니다. ⓐ 템플릿이 그 함수를 **부르는가** ⓑ 그 함수의 **출력이 옳은가** 둘로
    나누세요. 그리고 지시문 조립 함수는 **모듈 스코프**에 두세요 — 생성 함수 안에 넣으면
    `__test`에서 `is not defined`입니다. → [DECISIONS #181](docs/DECISIONS.md)

261. **카드군의 덱 설계 컨셉은 `playstyle` 하나입니다 — 저장되고, 추첨을 기울입니다.**
    "저코스트 전개 덱 · 고코스트 지속 운영 덱 · 함정 위주 덱"이 곧 `ARCHETYPE_PLAYSTYLES`
    6종입니다. 🐛 예전엔 커브가 `COST_CURVE_WEIGHTS`, 타입이 22/13/10% **고정 상수**라
    어느 카드군이든 같은 덱이 나왔습니다 — 프롬프트는 컨셉을 말하는데 코드가 이깁니다(규칙 240).
    지금은 `rollCostForPlaystyle`·`rollCardTypeForPlaystyle`이 표의 `costTilt`·`typeTilt`를
    곱합니다. ⚠️ **기울이되 없애지 마세요** — 곱셈이라 어떤 타입도 0이 되지 않습니다.
    함정 위주 덱도 소환수를 냅니다. → [DECISIONS #182](docs/DECISIONS.md)

262. **컨셉을 *고르는* 것은 LLM, *지키는* 것은 코드입니다.** 덱 설계는 그 카드군의
    정체성이라 모델이 잘합니다 — 창설 슬롯에 `playstyleOptionsForPrompt()`로 선택지를
    주세요(예전엔 채우라고만 하고 목록을 안 줘서 **죽은 필드**였습니다 — 규칙 92).
    반대로 이름 키워드 **개수**는 취향이 아니라 다양성 문제라 코드가 굴립니다(규칙 258).
    🐛 `playstyleGuide`가 **카드군 집중 팩에서만** 실려서, 일반 팩의 소속 카드는 자기
    카드군의 커브도 못 봤습니다. → [DECISIONS #182](docs/DECISIONS.md)

263. **표에 사람이 읽는 산문과 기계가 읽는 숫자를 같이 두면 하네스가 대조하게 하세요.**
    `costBias`("1~3 마나가 대부분")와 `costTilt`, `typeGuide`("**이 카드군의 주력**")와
    `typeTilt`가 그렇습니다 — 한쪽만 고치면 조용히 갈라집니다(규칙 26·199의 재발).
    실측 평균이 산문의 범위 안에 있는지, "주력"이라 적은 타입이 실제로 최다인지 재세요.
    → [DECISIONS #182](docs/DECISIONS.md)

264. **카드군의 정체성은 LLM이 쓴 *자연어*(`theme.concept`)입니다 — enum이 아닙니다.**
    6종 `playstyle`은 **덱의 모양**만 말합니다. "합체 위주"·"여러 속성의 히어로가 한 팀"·
    "변신 포즈와 빛나는 문장" 같은 것은 6칸에 안 들어갑니다 — 카드군이 90개여도 성격이
    6가지면 카드도 6가지로 수렴합니다. 창설 때 2~4문장을 쓰게 하고(존재 · 덱의 역할 ·
    **카드 간 시너지** · 그림의 공통 인상), 소속 지시문에 **통째로** 싣습니다. 요약하지 마세요.
    `playstyle`은 버리지 말고 **기계용 요약**으로 남기세요 — 커브·타입 추첨(규칙 261)과
    건축물 패시브가 그걸 읽습니다. → [DECISIONS #183](docs/DECISIONS.md)

265. **카드군 컨셉은 `readArchetypeConcept()`로만 읽으세요** (`concept` → `description` →
    `synergy.desc` 폴백). 필드가 나중에 생겨서 옛 카드군은 비어 있습니다 — 직접 읽으면
    그 카드군만 지시문이 공허해집니다(규칙 116·206과 같은 사정). 프롬프트에 통째로 실리는
    값이라 `sanitizeArchetypeConcept`가 개행을 접고 400자로 자릅니다.
    흡수(병합) 때는 **빈 칸만** 채우세요 — 컨셉이 카드마다 흔들리면 쌓이지 않습니다.
    → [DECISIONS #183](docs/DECISIONS.md)

266. **카드군의 정체성을 조용히 덮어쓰지 마세요.** `writeArchetypeConcepts()`(옛 카드군
    백필)는 **기본이 미리보기**이고 `{ apply: true }`로만 저장합니다 — 이 글이 앞으로 그
    카드군의 모든 카드에 읽히므로, 모르는 사이 바뀌면 유저는 카드가 변한 이유를 찾을 수
    없습니다 (규칙 151·176). → [DECISIONS #183](docs/DECISIONS.md)

267. **쓰기가 있는 API에는 `{ persist: false }`를 두세요 — 하네스가 그걸 씁니다** (규칙 122).
    🐛 `registerNewArchetype`이 늘 저장하고 임베딩까지 갱신해서, 등록을 검사하려면 유저
    데이터에 시험 카드군이 남았습니다. 종족(`registerNewRace`)에서 이미 한 번 데인 곳입니다.
    → [DECISIONS #183](docs/DECISIONS.md)

268. **검사가 빨갛다고 구현부터 고치지 마세요 — 검사를 먼저 읽으세요.** 🐛 한 판에 셋이
    제 검사 쪽 버그였습니다: 소스 슬라이스 900자가 새 문단에 밀렸고, `slice(indexOf(x) - 2500)`이
    음수가 되어 **파일 끝**을 봤고, 폴백 검사의 예시 문자열이 최소 길이에 걸렸습니다.
    특히 `indexOf` 기반 슬라이스는 문서가 길어지면 조용히 빗나갑니다.

269. **모르는 효과 필드는 반려하지 말고 장부에 적으세요** (`js/effect-requests.js`).
    반려하면 셋을 잃습니다 — 시간(호출 2회) · 품질(모델이 아는 효과로 물러서 평균에 수렴) ·
    **아이디어**(무엇을 만들고 싶어 했는지 안 남는다). 카드에서 떼는 것은 그대로입니다
    (규칙 82·43 — 규칙 텍스트는 `describeSkillFromData`가 다시 씁니다). 같은 요청은 한 줄로
    접히고 **횟수가 곧 구현 우선순위**입니다. 구현하면 `EFFECT_COSTS`에 넣고(금지사항 8)
    그 줄을 지우세요. ⚠️ 효과가 **하나도** 안 남는 경우는 여전히 재요청합니다.
    → [DECISIONS #186](docs/DECISIONS.md)

270. **엔진이 읽는 스킬 필드 표는 `config.js`의 `knownSkillFields()` 하나입니다.**
    🐛 `card-validator`가 사본을 들고 있었고, 그동안 **sanitize는 모르는 키를 그대로
    저장하고 있었습니다** — 검증기가 반려해 줘서 안 드러났을 뿐입니다. sanitize가 마지막
    관문에서 `stripUnknownSkillFields`로 떨어냅니다. 제안된 효과(`proposedEffects`)도
    카드에 남기지 마세요 — 엔진은 읽지 않는데 "이 카드가 가진 것"처럼 보입니다.
    → [DECISIONS #186](docs/DECISIONS.md)

271. **프롬프트 제약은 모델 등급에 따라 다릅니다** (`modelTier`/`isLargeModel`).
    "코드가 굴려 사실로 지시한다"(규칙 108·123·197·240)는 **4B 실측**에서 나온 처방입니다 —
    큰 모델에는 그냥 손해입니다. large면 굴린 값을 **권장**으로 말하고 바꿀 수 있게 하세요.
    ⚠️ **굴림 자체는 없애지 마세요** — 모델이 값을 안 주는 순간 기본값으로 떨어져 다양성이
    통째로 죽습니다. ⚠️ 바꿀 수 없는 것을 함께 적으세요: 카드군 소속·속성·타입·등급·코스트
    (여기까지 열면 슬롯 추첨 #112·#171·#182가 무의미해집니다). 판정은 **제공자**로 하세요 —
    모델 이름으로 크기를 재면 목록을 계속 손봐야 합니다(규칙 232).
    → [DECISIONS #186](docs/DECISIONS.md)

272. **쓰기가 비동기면 하네스의 메모리 복원은 늦습니다 — 디스크를 되쓰세요.**
    🐛 `validateCardPlan`이 부르는 장부 기록이 fire-and-forget이라 `finally`가 돌 때는
    이미 저장된 뒤였습니다. 종족(#108)·카드군(#185)에 이어 **세 번째**입니다. 검사가
    물어야 할 것은 "메모리를 되돌렸는가"가 아니라 **"디스크가 그대로인가"**입니다.
    → [DECISIONS #186](docs/DECISIONS.md)

273. **모델 등급은 제공자가 아니라 *크기*로 재세요** (`modelParamsB` → 20B 이상이면 large).
    🐛 제공자로만 재다가 **로컬 31B를 4B 취급**했습니다(유저: "지금 쓰는 건 gemma 31b").
    로컬/클라우드는 크기와 다른 축입니다 — 로컬에 31B가 있고 클라우드에 프런티어가 있습니다.
    이름의 `31b`·`4B`·`70b` 관례를 읽되 **모델 목록은 두지 마세요**(규칙 232).
    → [DECISIONS #187](docs/DECISIONS.md)

274. **`settings.llmModel`은 실제로 부른 모델이 아닙니다.** `callOllamaChat`이 설치 안 된
    모델을 **자동 대체**합니다 — 실측에서 설정은 4B인데 실제로는 `qwen3.8:27b`가 불렸습니다.
    크기·능력을 판단하는 코드는 `state._effectiveLlmModel`을 보세요. 그 값을 `settings`에
    되쓰지 마세요 (규칙 85·151 — 유저가 고른 값을 코드가 덮는 꼴입니다).
    `llm-providers.js`는 import 0이라(규칙 227) **호출부가 넘깁니다.**
    → [DECISIONS #187](docs/DECISIONS.md)

275. **`evolveInto`와 `evolvesTo`가 둘 다 있으면 링크가 이깁니다.** 🐛 실기에서 카드가 두
    가지 진화형을 말했습니다 — 스킬은 LLM이 지어낸 "[물방울의 군주]"(없는 카드), 카드는
    코드가 건 "그림자를 걷는 밀탐자". 엔진은 링크로 떨어져 동작은 맞지만 **텍스트가
    거짓말**입니다(규칙 82·43). sanitize가 맞추고 설명문을 다시 씁니다(규칙 24).
    ⚠️ `evolvesTo`가 없는 카드(마법의 자유 진화)는 건드리지 마세요 — 시전 시점에 덱에서
    찾는 것이라 설계 시 검증할 수 없습니다. → [DECISIONS #188](docs/DECISIONS.md)

276. **짝으로 만드는 슬롯은 추첨도 짝이어야 합니다** (`evolvePairPin`). 🐛 진화 짝의 두 칸이
    소속을 따로 굴려서, 밑재료는 [서리 마법결사]·💧인데 진화형은 [심연의 그림자단]·🌑이
    됐습니다 — 프롬프트는 "같은 존재의 다음 단계"라고 말하는 중이었습니다. 진화형은
    밑재료의 소속·속성·**범용 여부**를 물려받습니다(한쪽만 소속이면 그것도 갈라진 짝).
    → [DECISIONS #188](docs/DECISIONS.md)

277. **하네스 픽스처는 재는 값을 명시하세요 — `{...실제설정}`을 펴지 마세요.**
    🐛 유저가 모델을 4B → gemma4:31b로 바꾼 것만으로 등급 검사가 빨개졌습니다. 픽스처가
    실제 설정에서 모델 이름을 물려받고 있었기 때문입니다. 환경이 바뀌면 깨지는 검사는
    검사가 아니라 잡음입니다. → [DECISIONS #188](docs/DECISIONS.md)

278. **응답에서 읽을 값이면 JSON 스키마에 칸을 만드세요** (규칙 42의 반대편).
    🐛 `proposedEffects`를 지시문에서 부르기만 하고 스키마에 안 넣었더니 **15장 연속 0건**
    이었습니다. 모델은 스키마를 채웁니다. 반대로 **작은 모델에는 칸을 늘리지 마세요** —
    쓸 줄 모르는 칸은 다른 칸의 정확도만 떨어뜨립니다(규칙 44·157).
    → [DECISIONS #189](docs/DECISIONS.md)

279. **소속이 못 박힌 슬롯은 카드군을 등록하지 않습니다.** 🐛 모델이 못 박은 이름을 바꿔
    답하면 카드는 핀으로 되돌아가는데 **DB에는 카드 0장짜리 카드군이 남았습니다** —
    다음 슬롯이 그 유령을 소속으로 뽑습니다(`pickArchetypeForElement`는 카드 수를 안 봅니다).
    가드는 `!forceGeneric && !pinnedArchetype` 둘 다입니다. 모델이 핀을 어기면 **콘솔에
    남기세요**(규칙 196). → [DECISIONS #189](docs/DECISIONS.md)

280. **"카드 수 0"은 유령 카드군의 증거가 아닙니다.** 팩 카드는 **고르기 전에 저장되지
    않습니다** — 방금 만든 정상 카드군도 0장입니다. 추론만으로 유저 데이터를 지우지 마세요.
    → [DECISIONS #189](docs/DECISIONS.md)

281. **속성 정책(mono·dual·multi)도 코드가 굴립니다** (`rollElementPolicy`/`rollElementSet`).
    🐛 메뉴로 두자 LLM이 만든 카드군 **넷이 전부 mono**였고, 그 결과 물 둘·번개 둘로 속성이
    몰렸습니다 — 단일만 나오면 속성 칸이 여섯 개뿐이라 컨셉이 겹칩니다.
    ⚠️ **dual은 상극을 피해서 굴리세요** — 상극을 뽑으면 `sanitizeElementPolicy`가 떼어 내
    조용히 mono가 됩니다. 버릴 값을 굴리면 분포가 거짓말이 됩니다.
    → [DECISIONS #190](docs/DECISIONS.md)

282. **카드 생성을 확인할 때 팩을 열지 마세요 — `_verify/card-lab.html`을 쓰세요.**
    팩은 31B 기준 9~10분(5장+이미지+연출)인데 실험실은 한 장 **97~131초**입니다. 그리고
    **실제로 나간 프롬프트와 LLM 원문 응답**을 보여 줍니다(`__test.lastPlan()`) — 지금까지
    추측하던 두 가지입니다. ⚠️ 팩이 도는 중에 모듈을 고치고 새로고침하면 **팩이 죽습니다**
    (실제로 한 번 죽였습니다). → [DECISIONS #191](docs/DECISIONS.md)

283. **프롬프트가 요구했으면 그 경로에서 읽으세요** (규칙 42의 한 겹 안쪽).
    🐛 장부에 적는 자리(`validateCardPlan`)가 **연성소에서만** 불리고 카드팩에는 없어서,
    모델이 `proposedEffects`를 제대로 보내는데도 20장 넘게 0건이었습니다. 생성 경로가
    둘(팩·연성소)이면 **읽는 자리도 둘**입니다. → [DECISIONS #191](docs/DECISIONS.md)

284. **브라우저 저장소에 쌓이는 것은 유저와 함께 볼 수 없습니다 — 파일로 내보내세요.**
    장부는 IndexedDB에 있어 그 브라우저 안에만 있습니다(유저는 크롬, 나는 내장 브라우저).
    개발 서버의 `POST /_verify/ledger`가 `_verify/effect-requests.json`으로 씁니다.
    ⚠️ **쓰기 경로를 한 파일로 못 박으세요** — 경로를 인자로 받으면 임의 파일 쓰기 구멍이
    됩니다(서버가 `0.0.0.0`에 바인드되어 있습니다). ⚠️ 실패는 조용히 넘어가세요 —
    정적 호스팅에서도 게임은 돌아야 합니다. → [DECISIONS #192](docs/DECISIONS.md)

285. **연성소에 칸을 추가하면 읽기·지시·강제 셋을 함께 만드세요** (규칙 105의 재확인).
    하네스가 열 축(`themeKeywords`·`themeConcept`·`elementPolicy`·`playstyle`·`subjectCount`·
    `sex`·`newRace`·`evolvesTo`·`evolveCondition`·`fusionMaterials`) 각각에 대해 세 곳을
    셉니다. 목록 칸은 **빈 칸(null = AI가 정한다)과 빈 배열(없음을 지정했다)을 구별**하세요.
    셀렉트 목록은 표에서 채우고(index.html에 손으로 적지 마세요 — 규칙 92·168·199),
    이름으로 가리키는 링크(진화형·합체 재료)는 **보유 카드**를 `<datalist>`로 제안하세요.
    → [DECISIONS #193](docs/DECISIONS.md)

286. **`_verify/battle-audit.js`는 전투 전용이 아닙니다** — 75개 스위트 중 절반 이상이
    카드 생성·이름·프롬프트·제공자·종족·모듈 계약입니다. 이 저장소의 **유일한 테스트
    스위트**이고 파일 이름만 유산입니다. 반복 수정 중에는 `runAll({ only: ['카드팩 추첨'] })`로
    좁혀 돌리고, **커밋 전에는 인자 없이 전체 2회**를 돌리세요. ⚠️ 없는 이름을 주면
    0개를 돌리고 알립니다 — "전부 통과"로 보이는 빈 실행이 가장 위험합니다(규칙 56).

287. **브라우저 저장소에 있는 것은 전부 "함께 볼 수 없는 것"입니다** — 장부만이 아닙니다.
    🐛 #192에서 장부를 파일로 빼고 나서, 곧바로 **카드군**에서 같은 문제를 다시 겪었습니다
    (유저가 크롬에서 만든 카드군을 내가 볼 수 없었습니다). `exportDevSnapshot()`이 장부·
    카드군·카드 요약 셋을 `_verify/`로 보냅니다. ⚠️ 서버는 **이름만** 받아 화이트리스트에서
    찾습니다 — 경로를 인자로 받으면 임의 파일 쓰기 구멍입니다(`0.0.0.0` 바인드).
    ⚠️ 카드는 **그림을 뺀 요약**만 — base64는 상한을 바로 넘고, 볼 것은 설계입니다.
    ⚠️ 백업이 아닙니다. 저장은 IndexedDB 그대로입니다. → [DECISIONS #194](docs/DECISIONS.md)

288. **누적되는 것은 합치고, 스냅샷인 것은 덮어쓰세요.** 🐛 장부를 덮어쓰다가 유저가
    크롬에서 쌓은 3건을 내 내보내기가 지웠습니다 — 장부는 "무엇을 만들고 싶어 했는가"의
    **누적**이라 브라우저마다 따로 쌓입니다. 반대로 카드군·카드는 "한 브라우저의 현재
    모습"이라 합치면 **지운 것이 되살아납니다.** ⚠️ 합칠 때 횟수는 **더 큰 쪽**을 쓰세요 —
    더하면 재내보내기마다 불어나고, 그 값이 구현 우선순위를 정하므로 부풀면 잘못된 것을
    먼저 만들게 됩니다. → [DECISIONS #195](docs/DECISIONS.md)

289. **키워드가 1종인 카드군에 다양성 축(`keywordVariety`·`perKeywordKind`)을 두지 마세요.**
    🐛 실기에서 [색채의 균열]이 키워드 1종인데 "2종 이상 모았을 때"를 발동조건으로 받아
    **연계가 영원히 안 터지는 카드군**이 됐습니다 — 화면에는 멀쩡히 적혀 있어 더 못 알아챕니다.
    `demoteKeywordVarietyAxes`가 등록·부팅 정산 **양쪽**에서 내립니다(규칙 242 — 저장된
    카드군도 고쳐야 합니다). ⚠️ **키워드를 늘려서 맞추지 마세요** — 이름 키워드는 작명·병합·
    소속 판정이 함께 읽습니다(규칙 206·208). 축을 내리는 쪽이 부작용이 없습니다.
    → [DECISIONS #196](docs/DECISIONS.md)

290. **코드가 먼저 굴린 값과 LLM이 나중에 고른 축이 모순될 수 있습니다.** 키워드 개수는
    코드가 굴리고(#181) 연계 축은 모델이 고르므로, 그 사이에 "쓸 수 없는 조합"이 생깁니다.
    새 축을 열 때 **앞서 굴린 값으로 불가능해지지 않는지** 확인하고, 불가능하면 값을
    추측하지 말고 축을 내리세요(규칙 203). → [DECISIONS #196](docs/DECISIONS.md)

291. **소속을 *정하는* 것과 *읽히는* 것은 다른 축입니다.** 판정 권위는 `themeId`이고(#17)
    이름으로 판정하지 않습니다 — 하지만 **이름은 소속을 보여야** 합니다(실제 TCG가 그렇습니다).
    🐛 소속 지시문이 "키워드를 이름에 억지로 넣지는 마라"라고 말해서 소속 카드 19장 중
    6장(32%)만 이름에 키워드가 있었습니다. `rollKeywordInName()`이 **10장 중 7장**을 담게
    굴립니다 — 전부 담으면 죄다 "홍련의 ○○"이 되고, 안 담으면 소속이 안 읽힙니다.
    지시문은 **위치를 강제하지 마세요**(접두·가운데·뒤 자유). ⚠️ **사후에 끼워 넣지 마세요**
    (금지사항 7b·규칙 195) — 작명 시점에 지시만 하고 어겨도 고치지 않습니다.
    → [DECISIONS #197](docs/DECISIONS.md)

292. **못 쓰는 축은 죽이기 전에 *옮길 곳*이 있는지 보세요.** 🐛 [색채의 균열]의
    `keywordVariety`를 `always`로 내렸는데, 그 카드군의 컨셉은 "다양한 **속성**을 모은다"였고
    모델이 고른 "다양성"이라는 축 자체는 옳았습니다 — **세는 대상만 틀렸습니다.**
    `elementVariety`/`perElementKind`로 옮깁니다(속성 2종 이상일 때). 내리는 것은 안전하지만
    컨셉을 버립니다. ⚠️ 같은 모양의 축은 **계수를 같게** 하세요(규칙 212) — 다르면 한쪽이
    상위호환이 됩니다. → [DECISIONS #198](docs/DECISIONS.md)

293. **카드군은 기반 키워드 하나에 *갈래*를 둘 수 있습니다** (`keywordVariantAxis: 'element'`,
    「HERO」 밑의 「E・HERO」). 갈래가 기반 키워드를 품으므로 `includes(기반)` 매칭이 그대로
    살고, 키워드 1종짜리 카드군도 다양성 연계가 돕니다(#196이 구조적으로 사라집니다).
    ⚠️ 갈래는 **저장하지 말고 읽는 시점에 유도**하세요 — 목록으로 들면 속성이 바뀔 때
    갈라집니다. ⚠️ 단일 속성에는 주지 마세요(1종은 다양성이 아닙니다).
    → [DECISIONS #199](docs/DECISIONS.md)

294. **세계관 작명은 모델에게 맡기세요 — 코드가 굴리는 것은 *다양성이 필요한 축*입니다.**
    🐛 유저의 예시("붉은 색채/검은 색채")를 색 낱말 **표**로 박았다가 되돌렸습니다 —
    그건 "색채"라는 한 카드군의 발상인데, 표로 박으면 **모든 카드군이 색깔 갈래**가 됩니다.
    규칙 197을 잘못 적용한 것입니다. 코드는 **갈래를 둘지·몇 개인지**만 정하고 **이름은
    모델**이 짓습니다(#183의 컨셉과 같은 판단). 표는 모델이 안 줬을 때의 중립 폴백으로만.
    ⚠️ 모델이 지은 링크 문자열은 **검증하세요**(`sanitizeKeywordVariants`): 기반 키워드를
    품는가 · 서로 부분 문자열이 아닌가 · 허용 속성인가. → [DECISIONS #199](docs/DECISIONS.md)

295. **응답이 토큰 예산에서 잘리면 반드시 말하세요** (`done_reason === 'length'`).
    🐛 새 카드군 응답이 `num_predict: 2048`에서 잘렸는데 **조용했습니다** — 불완전한 JSON에서
    추출기가 중첩 `statusEffect` 조각을 "카드"로 건졌고, 조립부가 그걸로 컨셉 이름 그대로의
    폴백 카드를 만들었습니다. 모델은 멀쩡한 기획을 세웠는데(추론 로그에 다 있습니다) 결과만
    쓰레기였습니다. ⚠️ **프롬프트·응답에 필드를 더하면 예산을 다시 재세요** — 이 사고는
    #183(컨셉) + #199(갈래)가 응답을 키워서 났습니다. `num_predict`는 **상한이지 목표가
    아니라** 올려도 평소 비용은 그대로입니다. → [DECISIONS #200](docs/DECISIONS.md)

296. **지시할 값이 아직 없으면 *값을 가리키는 말*로 지시하세요.** 🐛 작명 지시(규칙 291)가
    소속이 못 박힌 슬롯에만 붙어 있었습니다 — 창설 슬롯은 키워드를 그 응답에서 짓느라
    넘길 값이 없었기 때문입니다. 그래서 **카드군을 만든 첫 카드가 자기 키워드를 안 달았습니다.**
    "네가 지은 themeKeyword를 담아라"로 충분합니다. ⚠️ 창설 슬롯은 **확률을 굴리지 말고 늘
    담게** 하세요 — 첫 카드가 본보기라, 안 담으면 뒤따르는 카드가 흉내 낼 것이 없습니다.
    → [DECISIONS #200](docs/DECISIONS.md)

297. **나중에 생긴 축은 옛 데이터에 붙일 길을 함께 만드세요.** 갈래(#199)·컨셉(#183) 모두
    새 카드군에만 붙어서, 이미 있던 카드군은 영영 못 받는 상태였습니다.
    `addKeywordVariants()` / `writeArchetypeConcepts()` 둘 다 **기본이 미리보기**이고
    `{apply:true}`로만 저장합니다(규칙 266). 붙일 수 없는 대상(단일 속성)과 이미 가진
    대상은 **건너뛰세요** — 조건을 무시하고 일괄 적용하면 유저가 고른 것을 덮습니다.
    → [DECISIONS #201](docs/DECISIONS.md)

298. **하위 키워드(`subKeywords`)는 속성과 무관하고, 기반을 품지 않아도 되고, 강제하지
    않습니다.** 「HERO」 밑 「E・HERO」, `천체` 밑 `메테오`·`유성` 같은 구조입니다.
    🐛 #199에서 셋 다 반대로 만들었다가 되돌렸습니다 — 속성에 묶고, 기반을 품게 하고,
    다속성이면 60%로 강제했습니다. **"갈래가 있는 카드군인가"는 다양성 문제가 아니라
    그 카드군의 컨셉**이라 규칙 197(코드가 굴린다)을 쓸 자리가 아닙니다.
    다양성 축은 **하위가 있으면 하위를**, 없으면 기반 키워드를 셉니다.
    → [DECISIONS #202](docs/DECISIONS.md)

299. **규칙 197을 쓰기 전에 "이게 다양성 문제인가"를 물으세요.** 코드가 굴려 사실로
    지시하는 처방은 **모델이 늘 같은 것을 고르는 축**(효과 성향·작명 모양·키워드 개수·
    속성 정책)에 씁니다. 세계관·정체성에 속하는 것(카드군 컨셉 #183 · 갈래 이름 #199 ·
    갈래를 둘지 #202)은 모델이 더 잘하고, 거기에 쓰면 **안 어울리는 곳까지 강제**됩니다.
    → [DECISIONS #202](docs/DECISIONS.md)

300. **일괄 마이그레이션 옆에 *하나만 직접 정하는* 길도 두세요.** 유저가 이미 답을 아는
    대상(색채 = 색깔 갈래)은 모델에게 물을 이유가 없고, 나머지를 건드릴 이유도 없습니다.
    `setSubKeywords(이름, [...])`가 그 길입니다. ⚠️ 손으로 넣어도 **정제 규칙은 같게**
    하고 걸러진 값은 콘솔에 남기세요(규칙 196). ⚠️ 빈 배열로 **지울 수 있어야** 합니다.
    ⚠️ 쓰기가 있으니 `{persist:false}`를 함께 두세요(규칙 267) — 없으면 하네스가 그 경로를
    검사하는 순간 유저 저장소를 덮습니다. → [DECISIONS #203](docs/DECISIONS.md)

301. **"값이 비었다"를 "아무것도 하지 마라"로 읽지 마세요.** 🐛 카드군 집중 팩이
    `if (!selectedId) return { mode: 'generic' }`이라, 팩 카드만 고르고 드롭다운을 안
    만지면 **이름은 "카드군 집중"인데 전부 범용**이 나왔습니다(유저 신고). 비어 있는 것은
    대개 "아직 안 골랐다"이고, 그때 해야 할 일은 **그 화면이 약속한 것**입니다.
    기본값을 주고(`defaultPackArchetype` — 보유 카드가 가장 많은 카드군), "아무것도 아님"을
    고르는 길은 **명시적인 값**으로 두세요(`PACK_GENERIC_ONLY`) — 빈 문자열과 구별해야
    기본값을 줄 수 있습니다. → [DECISIONS #204](docs/DECISIONS.md)

302. **"지름길" 경로가 분포를 바꾸지 않는지 따로 재세요** (중복·캐시·폴백).
    🐛 카드팩의 **중복 뽑기**가 `그 카드군 || 아무 범용`이라, 보유 47장 중 범용이 26장인
    유저에게는 중복의 87%가 범용이었습니다. 중복 확률이 45%라 카드군 비율이 65% → 42%로
    떨어졌고, "카드군 팩인데 범용만 나온다"가 됐습니다(유저 신고, #204를 고친 뒤에도).
    **중복은 같은 칸의 다른 결과**여야 합니다 — 슬롯이 정한 소속/범용 안에서만 고르세요.
    지름길은 대개 "이미 있는 것"에서 고르는데, 이미 있는 것은 **과거의 분포**입니다.
    → [DECISIONS #205](docs/DECISIONS.md)

303. **일이 있는 슬롯은 중복으로 대체하지 마세요** (창작 슬롯 · 진화 짝 슬롯).
    🐛 중복 가드가 `!newArchetype`만 봐서, 진화 짝의 한 칸이 중복이 되면 **이미 가진 카드**가
    진화형으로 이어졌습니다 — 세계관도 안 맞고(#178은 앞칸 컨셉으로 뒷칸을 만듭니다),
    보유 카드에 없던 `evolvesTo`/`evolvedFrom`을 박습니다. 관문(`linkEvolvePair`)에서도
    `isDuplicatePull`을 막으세요(규칙 49). → [DECISIONS #206](docs/DECISIONS.md)
304. **진화체는 밑재료보다 약할 수 없습니다** (`evolvedRarityFloor`).
    🐛 등급을 칸마다 독립으로 굴려서 **72%가 더 약하거나 같았습니다** — 레전더리 3마나가
    커먼 4마나로 "진화"할 수 있었습니다. 진화는 몸을 **교체**하므로(#176) 약해지면 함정입니다.
    ⚠️ **스탯을 직접 올리지 마세요** — 등급을 올리면 캡이 올라가고 예산이 값을 정합니다
    (규칙 34·91). 손으로 밀어 넣으면 정산이 다시 깎습니다.
    → [DECISIONS #206](docs/DECISIONS.md)

305. **"한쪽이 마른다"를 보면 공급보다 *소비*를 먼저 재세요.** 🐛 교착의 원인을 드로우
    비대칭으로 의심했는데, #94가 이미 양 진영을 `startTurn(side)` 한 벌로 합쳐 **둘 다
    턴당 1장**이었습니다. 비대칭인 것은 소비였습니다 — 플레이어는 낼 수 있는 것을 다 내고
    봇은 `cardLimitThisTurn`에 묶여 손에 쌓입니다. 보정(`DRY_HAND_FLOOR`)도 **양 진영 같은
    규칙**으로 두세요: 마른 쪽만 채워지므로 한쪽에만 주는 예외가 필요 없습니다.
    → [DECISIONS #231](docs/DECISIONS.md)

306. **밸런스를 재는 잣대를 저장소에 남기세요** (`_verify/stalemate-sim.js`).
    규칙 67·69는 "재고 바꾸라"인데, 재는 도구가 콘솔에만 있으면 다음에 또 새로 쓰고 조건이
    달라져 **비교가 안 됩니다.** ⚠️ 측정기는 재는 값보다 **"잴 수 있는 상태인가"를 먼저**
    물어야 합니다 — 새로고침 직후에 재니 출전 덱이 안 실려 판이 3턴에 끝났는데 요약 숫자는
    멀쩡해 보였습니다(규칙 175). 이제 덱이 비면 던집니다.
    → [DECISIONS #231](docs/DECISIONS.md)


307. **"본체에 걸 수 있다"와 "본체에 건다"는 다릅니다** (`prefersEntity`).
    🐛 관문이 `!entityOnly`면 **판을 보지도 않고** 본체에 걸어서, 취약이 늘 적 본체로 갔습니다
    (유저 신고). 무효는 아니지만 — 본체 취약은 `dealFaceDamage`가 제대로 읽습니다 —
    상대 전장에 소환수가 있으면 본체를 칠 수 없으므로(#84) **쓸 기회가 없는 구간**에
    걸립니다. 판이 있으면 판에, 비면 본체에 거세요. ⚠️ **"본체 가능한 상태이상 전부"로
    넓히지 마세요**: 감전은 본체가 맞을 때 판 전체로 번지는 **연쇄 허브**라 본체가 맞습니다.
    상태이상마다 본체에서 하는 일이 다르므로 **표의 플래그**로 하나씩 정합니다(규칙 26·109).
    ⚠️ 건축물은 고르지 마세요(#174) · `bodyStatus`로 **산** 본체 지정은 존중하세요(규칙 92).
    → [DECISIONS #232](docs/DECISIONS.md)

308. **새 카드군은 유저가 컨셉을 적어 만들 수도 있습니다** (카드군 집중 팩의 `__new__`).
    셀렉트 값이 셋입니다 — `''`(안 골랐다 → 기본 카드군) · `__generic__`(범용 전용) ·
    `__new__`(창설). 한 값에 여러 뜻을 담지 마세요(규칙 301). 컨셉 칸을 **비우는 것도
    유효한 선택**이라 그때는 지시문이 "네가 정하라"가 됩니다(규칙 105·151).
    ⚠️ 창설 슬롯은 **0번 확정**이고 그 칸 뒤에서는 기획 파이프라인(#177)을 한 번 멈춥니다 —
    안 그러면 방금 만든 카드군을 다음 칸이 못 씁니다. ⚠️ 창설이 실패하면 무작위 카드군이
    아니라 **범용**으로 떨어지고 콘솔에 남깁니다(규칙 196·240). ⚠️ 만들어진 카드군을
    셀렉트에 되쓰지 마세요 — 모듈 지역 변수에 두고 팩마다 비웁니다(규칙 85·151).
    → [DECISIONS #233](docs/DECISIONS.md)

309. **`persist: false`는 쓰기 호출만이 아니라 *공유 상태*도 건드리지 않아야 합니다.**
    🐛 `registerNewArchetype`이 저장·임베딩만 막고 `state.archetypesList`에는 push해서,
    실험실을 한 번 돌리면 시험 카드군이 목록에 남았습니다 — 뒤이어 **아무 코드나** 저장하면
    유저 데이터에 박힙니다. 종족(#108)·카드군(#185)·장부(#186)에 이은 **네 번째**입니다.
    "지금 저장 안 함"과 "저장되지 않음"은 다릅니다. ⚠️ 그래도 **객체는 돌려주세요** —
    호출부는 그걸 카드의 소속으로 씁니다. ⚠️ 검사가 그 push의 **부작용에 기대고** 있었습니다;
    픽스처는 검사가 직접 세우세요. → [DECISIONS #234](docs/DECISIONS.md)

310. **"이미 맞는가"를 낱말 일치로 보지 마세요 — 어간으로 보세요** (`readsAsElement`).
    🐛 `대지를 태운 뇌염의 화신`(lightning)이 `뇌명를 태운 뇌염의 화신`이 됐습니다.
    "뇌염"이 목록(뇌명·뇌전·뇌룡)에 **글자까지 같지 않아** 이미 번개인 걸 못 알아봤고,
    번개 낱말을 하나 더 박고, 조사까지 깼습니다(유저: *"이름 괜찮은데 너무 바꿔 버리는 것 같네"*).
    ⚠️ 이 판정의 **오탐은 안전한 쪽**입니다 — 잘못 "맞다"고 보면 이름을 그대로 두지만,
    놓치면 멀쩡한 이름이 망가집니다(규칙 81·165·197). ⚠️ 어간은 **그 속성 자기 목록**에서만
    뽑으세요(전체 풀이면 교정이 통째로 죽습니다). ⚠️ **낱말을 갈아 끼웠으면 조사를 다시
    맞추세요** — 받침이 바뀝니다(규칙 170·220). → [DECISIONS #235](docs/DECISIONS.md)

311. **새 효과를 구현할 때 손대는 자리는 아홉입니다.** ① `EFFECT_COSTS`(금지사항 8)
    ② `EFFECT_MAGNITUDE` ③ `describeSkillFromData`(규칙 24) ④ `harmful`/`beneficial`
    분류(규칙 249) ⑤ sanitize 클램프 ⑥ `skill-effects.js` 해석기 ⑦ `ALL_EFFECT_FIELDS`
    (#147 — 빠지면 `isVanilla`로 찍히면서 실제로는 동작합니다) ⑧ 뱃지(규칙 71)
    ⑨ **프롬프트 스키마 + 응답 읽기를 팩·연성소 둘 다**(규칙 42·278·283).
    `knownSkillFields()`는 ①에서 유도되므로 검증기는 따라옵니다(규칙 270).
    → [DECISIONS #236](docs/DECISIONS.md)

312. **장부는 이름이 아니라 *뜻*으로 묶어 세세요** (규칙 269의 실전판).
    🐛 `elementShift`·`colorShift`·`colorResonance`·`color_mix`·`hueSync`가 **전부 같은 요청**
    (속성을 바꿔 다속성 연계를 맞춘다)인데 이름이 달라 "4건짜리 하나"로 보였습니다 — 합치면
    8건으로 다른 축 전부보다 많았습니다. ⚠️ 장부는 **누적이고 브라우저마다 따로** 쌓이므로
    (#195) 파일에서 지워도 유저 브라우저에는 남습니다 — `clearEffectRequests(key)`를 함께
    안내하세요. ⚠️ 하네스가 남긴 표본("시험 카드"·"빈 카드")은 요청이 아니라 잡음입니다.
    → [DECISIONS #236](docs/DECISIONS.md)

313. **조사가 흔들리는 문장을 정규식으로 고치지 말고, 흔들리지 않게 쓰세요.**
    🐛 `"💧 물(으)로 변경"`이 그대로 나갔습니다(규칙 220). 속성 이름 뒤에 **"속성"을 붙이면**
    받침이 고정되어 조사가 늘 `으로`가 됩니다 — `"💧 물 속성으로 변경"`. 규칙 81·170과
    같은 사정입니다. → [DECISIONS #236](docs/DECISIONS.md)

314. **장부에서 "없는 기능"과 "입구가 없는 기능"을 가르세요.** 🌵 `damageReflection`은 이미
    `buffs.thorns`로 구현돼 있었고 `dealFaceDamage`가 읽고 있었습니다 — **거는 길**이 보스
    콤보 스텝뿐이었을 뿐입니다. 뒤쪽은 훨씬 쌉니다: 엔진·밸런스·PvP 동작이 이미 검증돼 있고
    표와 배선만 이으면 됩니다. ⚠️ 지속 턴 같은 값은 **상수에서 유도**하세요(규칙 70·98) —
    카드마다 적게 하면 콤보 스텝과 갈라집니다. ⚠️ 진영 버프는 **센 쪽을 남기세요**:
    약한 카드가 강한 결계를 덮으면 유저가 낸 순서 때문에 손해를 봅니다.
    → [DECISIONS #237](docs/DECISIONS.md)

315. **카드군의 "연계 액션"은 언제나 구현돼 있습니다 — 어긋나는 것은 *설명문*입니다.**
    `registerNewArchetype`이 LLM 응답을 35개 구현 액션 중 하나로 못 박으므로(`normalizeComboAction`
    → `inferComboActionFromText`) "없는 효과가 저장되는" 일은 없습니다. 그런데 연계는
    **효과 하나만** 하는데(규칙 212) LLM 설명문은 둘·셋을 약속하고, 그래도 **아무 오류가
    안 납니다**. 실측: [보옥수]가 "마나 +1 **및** 방어막 +5"라 적어 두고 실제로는 `manaCharge`
    하나만 돕니다. 확인은 콘솔에서 `explainArchetype('이름')`.
    → [DECISIONS #237](docs/DECISIONS.md)

316. **충전을 *쓰기만* 하는 카드군은 영원히 불발합니다** (`demoteChargeAxes`).
    충전 생산은 `stockpile`·`overload` 둘뿐인데 카드군은 `comboAction`을 **하나만** 가집니다 —
    `discharge`를 고른 카드군은 잔고를 만들 길이 없어 매번 `return null`입니다.
    🐛 실측: [태양폭풍의 잔영]이 5회 발동 전부 불발, 상대 체력 130 → 130인데 화면에는
    "축적된 충전량에 비례해 강력한 피해"라고 멀쩡히 적혀 있었습니다(#196과 같은 모양).
    ⚠️ 죽이지 말고 **`overload`로 옮기세요**(규칙 292) — 같은 컨셉의 닫힌 형태입니다.
    ⚠️ 옮긴 **뒤에** 조건·비례를 판정하세요 — overload가 잔고를 만들어 `charged`·`perCharge`가
    살아납니다. → [DECISIONS #238](docs/DECISIONS.md)

317. **장부가 비었다고 "다 된다"가 아닙니다 — 카드군 연계는 장부에 안 잡힙니다.**
    장부는 **카드의 스킬 필드**만 담습니다(모르는 키 · 제안된 효과). 카드군 연계는
    `registerNewArchetype`이 35개 구현 액션 중 하나로 **못 박으므로** 모르는 값이 남지 않고,
    따라서 적을 것도 없습니다. 그래서 [태양폭풍의 잔영]은 장부 기준 100% 구현인데 연계가
    한 번도 안 터졌습니다. **성립하지 않는 조합**은 다른 그물(`demote*Axes` + 하네스)이
    잡아야 합니다. 확인은 `explainArchetype('이름')`.
    → [DECISIONS #238](docs/DECISIONS.md)

318. **`runArchetypeCombo`의 3번째 인자는 *게임 뷰*입니다 — Side 객체가 아닙니다.**
    🐛 Side를 넘기면 `game.playerMinions`가 `undefined`라 `field`가 빈 배열이 되고,
    `archetypePair` 같은 **전장을 세는 조건이 언제나 거짓**이 됩니다. 그러면 고치기 전·후가
    똑같이 "불발"로 나와 **음성 통제가 헛통과**합니다(규칙 175). 플레이어는 `state`,
    상대는 `BE.__test.foeGame()`입니다. → [DECISIONS #238](docs/DECISIONS.md)

319. **쌓이기만 하고 줄지 않는 자원은 반드시 터집니다** (`SHIELD_CAP_RATIO`·`SHIELD_DECAY_PCT`).
    🐛 본체 방어막은 깎이는 곳이 셋뿐인데(피격 흡수·`shieldBreak`·`shieldToBlade`) 전장에
    소환수가 있으면 본체를 못 치므로(#84) 그 셋이 거의 안 돌았습니다 — 실측으로 보스 방어막이
    **140.8**까지 쌓였습니다(최대 체력 130보다 큽니다). ⚠️ **천장과 풍화는 다른 축**입니다:
    천장만 걸면 거기 눌러앉고, 풍화만 걸면 방어막이 임시 자원이 됩니다. 둘 다 걸어야
    "쌓이지도, 무의미하지도" 않습니다. ⚠️ 상한은 **세터 한 곳**에서 거세요 — 올리는 자리가
    열 곳이 넘습니다(규칙 29·49). → [DECISIONS #239](docs/DECISIONS.md)

320. **"결판이 안 난다"는 평균이 아니라 *판의 끝*으로 재세요.** 실측기가 턴별 평균만 내면
    무승부와 패배를 구별하지 못합니다. ⚠️ 그리고 **마지막 행이 아니라 지금 상태**를 읽으세요 —
    행은 봇 턴 **앞에서** 쌓이므로 봇이 나를 죽인 판도 마지막 행에는 내 체력이 남아 있어,
    그대로 세면 패배가 전부 "무승부"로 찍힙니다(실제로 그렇게 한 번 헛읽었습니다).
    → [DECISIONS #239](docs/DECISIONS.md)

321. **카드군은 연계를 여러 개 가질 수 있습니다** (`readThemeCombos` · DECISIONS #240).
    저장 모양은 `keyword`/`keywords`와 같습니다 — 평평한 `comboAction/Trigger/Scaling`이
    **대표(첫째)**, `combos`가 목록. ⚠️ **읽기는 `readThemeCombos()` 한 곳**입니다
    (`theme.comboAction`을 직접 읽으면 첫째만 봅니다 — 규칙 116·206).
    조건이 맞는 것이 **전부** 터지므로 `comboCountMult`가 각각의 위력을 깎습니다.
    ⚠️ `slimTheme`에 `combos`를 실으세요 — 안 실으면 거울이 대표 하나만 돌려 락스텝이
    어긋납니다(규칙 172). → [DECISIONS #240](docs/DECISIONS.md)

322. **못 쓰는 축은 내리기 전에 *모자란 쪽을 채울 수 있는지* 보세요** (규칙 292의 한 걸음 앞).
    `discharge`만 가진 카드군은 축을 바꾸는 대신 **`stockpile`을 짝으로 붙입니다** — 그래야
    카드군의 컨셉이 그대로 삽니다. ⚠️ **순서**: 짝을 먼저 붙이고 나서 "잔고가 생기는가"를
    판정하세요. 🐛 반대로 했더니 `perCharge`를 이미 내려 버린 뒤에 생산을 붙여, 살릴 수 있던
    축이 죽은 채로 남았습니다. → [DECISIONS #240](docs/DECISIONS.md)

323. **자원 문턱은 "그릇이 몇 개인가"에 따라 뜻이 달라집니다.** `charged`의 문턱이 1이던 것은
    카드군이 연계를 **하나만** 가질 때(생산과 소비가 서로 다른 카드군) 맞는 값이었습니다.
    한 카드군이 둘을 함께 갖게 되자 "1 쌓고 바로 터뜨리기"가 되어 **언제 터뜨릴지 고르는
    재미가 사라졌습니다**(#154). 문턱은 `battle-rules.js`의 `CHARGED_THRESHOLD` 한 곳이고
    `OVERLOAD_THRESHOLD`와 같은 값입니다. ⚠️ **쌓는 연계가 `charged`를 조건으로 가지면 영영
    시작하지 못합니다** — 조건이 자기 자신을 막습니다(#196·#238과 같은 모양).
    → [DECISIONS #240](docs/DECISIONS.md)

324. **새 축을 열었으면 *프롬프트에도* 열어야 모델이 고릅니다** (규칙 240·92의 재확인).
    #240이 `combos` 그릇을 넓혔는데 프롬프트가 연계를 하나만 요구해서, 두 축을 갖는 길은
    코드가 짝을 붙여 줄 때뿐이었습니다. ⚠️ 칸은 **큰 모델에만** 여세요(규칙 278) —
    `themeCombosSchemaLine(large)`가 `proposeEffectSchemaLine`과 같은 패턴입니다.
    ⚠️ 안내문이 **"둘을 고르면 세다"로 읽히면 안 됩니다** — 그러면 전부 2연계가 됩니다.
    "더 세지지 않는다 · 얻는 것은 리듬이다 · 같은 축을 두 번 고르지 마라"를 못 박으세요.
    ⚠️ 예시는 표에서 만드세요(규칙 168·199) — 손으로 적으면 액션 이름이 바뀔 때 갈라집니다.
    → [DECISIONS #241](docs/DECISIONS.md)

325. **축을 여럿으로 넓혔으면 *진단 도구*도 함께 넓히세요.** 🐛 `explainArchetype`이 #240
    뒤에도 대표 연계 하나만 찍어서, 2연계 카드군의 둘째 축이 안 보였습니다 — "무엇을
    하는가"를 묻는 도구가 절반만 답했습니다(규칙 116·206). ⚠️ 경고 문턱도 함께 유도하세요:
    "설명문이 더 약속하나"가 접속어 2개로 고정돼 있었는데, 2연계 카드군이 두 가지를 말하는
    것은 정상이라 전부 경고로 찍혔을 것입니다(규칙 70).
    → [DECISIONS #242](docs/DECISIONS.md)

326. **저장하는 마이그레이션은 한 번 돌면 되돌릴 수 없습니다.** 🐛 #238이 `discharge` →
    `overload`로 바꿔 **저장**한 뒤 #240이 정책을 "짝을 붙인다"로 바꿨는데, 원래 의도가
    데이터에서 지워져 새 정책이 붙잡을 것이 없었습니다(유저 카드군이 `1/1 overload`로 남음).
    정책이 바뀔 여지가 있으면 ① 원래 값을 남기거나 ② 되돌리는 길을 함께 주거나
    ③ 확신이 설 때까지 저장하지 마세요. ⚠️ 뒤늦게 고칠 때 **일괄로 되돌리지 마세요** —
    그 값을 의도해서 고른 카드군까지 덮습니다(규칙 297). `setThemeCombos(이름, [...])`처럼
    **하나만 직접 정하는 길**을 주세요(규칙 300). → [DECISIONS #243](docs/DECISIONS.md)

327. **존재 여부로만 감싼 검사는 fail-first에서 통째로 건너뜁니다.**
    🐛 `if (typeof X === 'function') { …검사들… }`만 두었더니 구버전에서 **24/24 전부 통과**로
    나왔습니다 — 아무것도 증명하지 못합니다(규칙 175). **없을 때 빨개지는 문**을 `if` 앞에
    따로 두세요. ⚠️ 그리고 스위트에 `await`를 쓰려면 `async function`으로 선언하세요 —
    아니면 하네스가 통째로 `SyntaxError`라 "안 뜹니다"(규칙 245).
    → [DECISIONS #243](docs/DECISIONS.md)

328. **"셀렉트인가"로 끝내지 말고 "목록이 어디서 오는가"를 보세요.** 🐛 `#forge-rarity`는
    셀렉트였지만 option 네 줄이 `index.html`에 **손으로** 박혀 있었습니다 — 등급을 하나 더해도
    연성소에서는 못 고르는 죽은 UI입니다(규칙 92·168·285가 연계 액션·종족·성별에서 이미 세 번
    겪은 그것). 셀렉트 목록은 **표에서** 채우세요. → [DECISIONS #244](docs/DECISIONS.md)

329. **크롭 모달은 효과를 뺀 카드의 모든 축을 고칩니다** — 등급·속성·타입·소속·스탯·코스트.
    ⚠️ 칸을 추가하면 `USER_EDITABLE_CARD_FIELDS`에도 넣으세요(규칙 176·285) — 빠지면 그
    항목만 마이그레이션이 조용히 초기화합니다. ⚠️ 성능 축을 바꿨으면 **정산을 다시 태우고
    새 등급을 넘기세요** — 안 넘기면 옛 등급의 캡으로 깎입니다. ⚠️ 등급 캡을 **미리** 화면에
    적고, 달라진 값을 저장 뒤에 말하세요(규칙 71·162). ⚠️ 효과(스킬 필드)는 열지 마세요 —
    예산·설명문·뱃지가 한 묶음이라 규칙 텍스트가 거짓이 됩니다(규칙 24·82).
    → [DECISIONS #244](docs/DECISIONS.md)

330. **건축물의 방어력 칸은 *방어막*입니다** (`structureShieldFrom` · DECISIONS #245).
    건축물은 공격을 주고받지 않으므로(#174) "피격마다 N 경감, 최소 1 관통"은 방향이
    뒤집힌 규칙이었습니다 — 잔공격은 전부 1로 막히고 **큰 한 방도 1이 됐습니다**
    (방어 14에 12 피해 = 1). 방어막은 총량이라 나눠 맞아도 합이 같습니다.
    ⚠️ `makeFieldEntity`에서 `defense`를 **0으로 덮으세요** — 남기면 경감과 흡수가 같은
    수치로 두 번 막습니다. ⚠️ 흡수 순서는 본체와 같게: 경감/수비 → 취약 → 감전 →
    **방어막** → 체력. ⚠️ 본체 방어막의 **풍화·상한은 걸지 마세요**(#239) — 그 둘은
    턴마다 *생산되는* 방어막을 막는 장치인데 건축물 방어막은 건립 때 한 번 깔리고
    다시 차지 않습니다. ⚠️ 방어막이 전부 먹으면 `dealt`가 0이라 로그가 "아무 일도
    없었다"로 읽힙니다 — `shielded`를 꼬리말에 찍으세요(규칙 30).

331. **건축물의 `skill`(damage 등)은 *건립 시 한 번*입니다 — 매 턴이 아닙니다.**
    `playCardFor`가 소환수와 같은 `castSkill(… '전투의 함성')`을 지납니다. 매 턴 도는 것은
    `passiveEffect`의 **네 개뿐**입니다: `manaPerTurn`(턴 시작) · `endTurnShield` ·
    `endTurnAoeShield` · `endTurnAoeHeal`(턴 종료). 그래서 **"매 턴 적에게 N 피해"
    건축물은 지금 만들 수 없습니다** — `PER_TURN_PASSIVE_KEYS`에 피해 축이 없습니다.
    ⚠️ 그런데 `damage`가 달린 건축물은 뱃지에 `💥 적 1체에 6 피해`가 뜨고 설명문
    (`describeStructurePassive`)은 **패시브만** 말합니다 — 카드가 언제 터지는지 말하지
    않습니다. 새 축을 열거나 설명문에 "건립 시"를 박으세요(규칙 24·82).

332. **건축물의 즉발 효과에는 "건립 시"를 붙이세요** (DECISIONS #246).
    소환수·주문은 시점을 안 적어도 읽히지만(내면 사라지거나 한 번 때린다) **건축물은
    전장에 계속 남으므로** 시점이 없으면 지속 효과로 읽힙니다 — 유저가 실제로 그렇게
    읽었습니다(규칙 24·82). `describeSkillFromData`가 패시브 분기 **직전의
    `parts.length`**를 경계로 갈라 줍니다. 뱃지도 같은 말을 해야 합니다(규칙 71) —
    판정은 `hasOneShotEffect(skill)`이고 `listActiveEffects`에서 **유도**합니다
    (지속인 `passiveEffect`·`aura`·`trapTrigger`만 뺀다 — 규칙 26·270).

333. **보스 덱은 자기 속성의 카드군 하나로 짭니다** (`buildBossTacticalDeck` · DECISIONS #250).
    보스 6종은 이미 속성이 전부 달라서 **속성이 곧 구별 축**입니다 — 새 구분자를 만들지
    마세요. 🐛 옛 코드는 `legendary || epic`을 속성과 무관하게 통과시켜 **센 카드를
    편애**했고, `shuffle().slice(0,6)`이라 6장이 6개 카드군에서 하나씩 나와 **보스의 연계가
    영영 안 터졌습니다**(플레이어 스타터 덱과 같은 병 — #248).
    ⚠️ 후보는 **보관함에 `BOSS_DECK_MIN_THEME_CARDS`장 이상 있는** 카드군뿐입니다 —
    1~2장이면 전장에 같은 카드군이 둘 이상 깔릴 수 없어 연계가 안 터집니다.
    못 채우면 카드군을 포기하되 **빈손으로 두지 마세요**(규칙 301).
    ⚠️ 가중 추첨은 `pickArchetypeForElement` **한 곳**입니다 — `from`으로 후보만 좁히세요.
    호출부에서 직접 고르면 #171의 `1/허용속성수` 가중이 빠집니다(규칙 26).
    ⚠️ `BOSS_POWER_CARDS`는 **모자랄 때만** 보충합니다 — 예전엔 항상 4장이 얹혀 덱의 절반이
    엔진 카드였고 "보스가 내 카드를 쓴다"가 절반만 성립했습니다.

334. **하네스 픽스처는 *리셔플 원본*도 선언해야 합니다** (규칙 277의 재발).
    🐛 얇은 덱을 주는 픽스처가 `state.bossDeckSource`를 안 적어서, 덱이 비면
    **앞선 `initBattle`이 남긴 덱**에서 다시 채워졌습니다 — 그 검사는 자기가 안 적은
    카드를 봇에게 쥐여 주고 있었고, `buildBossTacticalDeck`이 바뀌자(#250) 그제야
    드러났습니다(php 90 → 76). 값을 읽는 코드가 있으면 **픽스처가 그 값을 적으세요.**

335. **보스는 콤보를 돌리지 않습니다 — 힘은 덱에서 옵니다** (DECISIONS #250·#251).
    콤보 스텝은 **마나를 안 쓰는 스크립트 공세**라, 카드는 마나를 쓰고 콤보는 안 쓰는
    두 규칙이 한 판에 있었습니다 — 그러면 PvE가 "로컬 봇과의 PvP"가 아닙니다(#94).
    실측으로 **플레이어를 죽이던 것이 그것**이었습니다(6판 패 6 → 콤보 제거 후 패 2).
    ⚠️ `executeStep`·`applyFoeAction({kind:'comboStep'})`는 **남겨 두세요** — 하네스와
    PvP 거절 경로가 그 파이프를 씁니다. 죽은 것은 **봇이 매 턴 스스로 부르던 것**입니다.
    ⚠️ 격노(2페이즈)는 이제 콤보 배수가 아니라 **카드 한도**로만 일합니다.

336. **봇이 "행동했다"를 콤보 피해로 재지 마세요.** 🐛 `턴 사이클`의 "본체 기절은 상대 턴을
    건너뛰지 않는다"가 콤보 피해로 그걸 재고 있어서, #251이 콤보를 빼자 **검사가 함께
    죽었습니다.** 봇의 존재를 특정 기능으로 재면 그 기능을 뺄 때 검사도 무너집니다 —
    소환수 평타처럼 **오래 남을 신호**로 재세요.

337. **밸런스 픽스처의 카드는 실제 카드에서 가져오세요.** 🐛 보스의 카드군 덱을 재려고
    합성 카드를 만들었는데 **전부 레전더리**여서, 내가 방금 만든 등급 상한(#250)이 6장 중
    5장을 걸러냈습니다 — "카드군 덱"을 잰다면서 카드군 카드 1장짜리 덱을 쟀습니다.
    스탯을 지어내면 예산 밖 카드가 되어 **다른 것을 재게 됩니다**(규칙 101).

338. **정의를 지워도 *유저 저장소의 사본*은 남습니다** (DECISIONS #252).
    `data.js`에서 보스의 `comboPatterns`를 지웠는데 저장된 보스 6종은 전부 그걸 들고
    있었습니다 — 엔진이 무시해도 다음에 읽는 사람은 "있다"고 읽습니다(규칙 92).
    불러오는 **모든 경로**에서 터세요 — `loadBosses`는 IndexedDB와 localStorage 백업
    **두 갈래**라, 한쪽만 털면 IndexedDB가 비었을 때 되살아납니다.
    ⚠️ 유저가 고른 값이 아니라 **엔진이 넣었던 값**일 때만 이렇게 지웁니다(규칙 297의 반대편).

339. **삭제 커밋은 fail-first가 성립하지 않습니다 — 대신 셋을 확인하세요.**
    지운 것이 안 쓰이던 것이면 검사가 빨개질 일이 없습니다. ① 하네스 2회 초록
    ② 지운 export가 정말 `undefined`인가 ③ **실기**(규칙 154) — 삭제는 부팅·저장소
    경로를 조용히 깨뜨리는데 그 둘은 하네스 밖입니다.
    그리고 기능이 사라지면 그 기능을 단언하던 조항이 **늘 참인 헛조항**이 됩니다 —
    함께 정리하세요(규칙 175).

340. **연계는 "어디에 걸렸나"를 *결과로* 읽어서 말하세요** (DECISIONS #253 — 규칙 173의 완성).
    어디에 걸지는 관문이 정하지만, `applyStatus`는 대상의 **살아 있는 기록**(`statuses[type]`)을
    돌려주므로 그 기록을 가진 소환수를 찾으면 사실이 나옵니다. 🐛 "`{보스 이름}` 쪽에"라고 적었더니
    관문이 소환수에 건 줄 **바로 뒤에서** 보스 이름을 말해, 유저는 보스에 걸렸다고 읽었습니다.
    **마지막으로 읽히는 줄이 이깁니다** — 모호한 진영 표현에 사람 이름을 넣지 마세요.

341. **한쪽 진영에만 있는 표시는 버그입니다.** 🐛 상태 아이콘 띠가 내 소환수 칸에만 있고 적
    칸에는 없어서, 내가 적에게 건 디버프가 **화면 어디에도 안 보였습니다.** 본체 뱃지도 상태이상만
    그리고 무적·가시 같은 버프는 안 그렸습니다. 표시를 만들면 **양 진영·해로운 것/이로운 것**을
    함께 세세요 — 카드 상세(`fieldStateHtml`)는 양쪽 공용 한 벌입니다(규칙 71·191).

342. **전장에 새로 서는 몸은 입구가 어디든 등장 효과를 냅니다** (`announceEntry` · DECISIONS #254).
    🐛 손에서 낼 때(`playCardFor`)만 함성이 돌고 진화·융합은 몸만 바꿔 끼워서, 유저 보관함
    진화 짝 10쌍 중 9쌍의 등장 효과가 사라지고 있었습니다(규칙 120·250과 같은 "입구 셋 중 하나만").
    ⚠️ 새 소환 입구를 만들면 `announceEntry`를 지나게 하세요.
    ⚠️ `castSkill`을 쓰지 마세요 — 카드를 낸 게 아닌데 `doubleCast`를 먹습니다.
    ⚠️ 연쇄는 한 단계만(`_entryDepth`) — 진화형 함성이 진화를 부르면 덱이 통째로 빠집니다.
    ⚠️ 대상을 물을 수 없으니 `defaultEntryTargets`(적 소환수 → 본체 → 건축물)를 씁니다 —
    `picked: null`로 두면 "적 1체"가 적 소환수를 두고 **본체로** 갑니다.

343. **로그를 찍는 곳과 효과를 태우는 곳이 다르면 순서가 뒤집힙니다.** 🐛 진화 로그를 호출부
    셋이 각자 찍던 채로 `evolveMinion` 안에서 등장 효과를 태우면, 함성 줄이 "진화!" 줄보다
    먼저 나옵니다. 사건을 일으키는 함수가 **그 사건의 로그도** 찍게 하고, 호출부는 `source`만
    넘기게 하세요.

344. **카드군 설명 화면은 `describeThemeCombos`로 연계를 *전부* 말합니다** (DECISIONS #255).
    🐛 모달이 `theme.comboAction`만 읽어 2연계 카드군의 둘째가 안 보였고, `comboStatus`를 액션과
    무관하게 찍어 **상태이상을 안 쓰는 연계에 "[⚡ 감전]"을 약속**했습니다(실측 0회). 상태이상은
    그 액션이 `usesStatus`일 때만 말하세요. ⚠️ 모든 카드군에 똑같이 박히는 상투문을 두지
    마세요 — 한 카드군에만 맞는 말은 나머지 전부에게 거짓말입니다.
    ⚠️ `describeCombo`의 조건 라벨 9개는 이미 "…때"로 끝납니다 — "일 때"를 또 붙이지 마세요.

345. **카드군의 상태이상은 `readThemeStatuses()`로만 읽으세요** (`comboStatus` 대표 + `comboStatuses` 목록 ·
    DECISIONS #256). `theme.comboStatus`를 직접 읽으면 둘째를 못 봅니다(규칙 116·206·321).
    ⚠️ 목록을 거는 연계는 **상태이상×턴 총량을 보존**하세요 — 2종×2턴이면 1종 카드군의 상위호환입니다(규칙 212).
    세는 연계는 소환수를 **한 번씩** 세세요. ⚠️ `readThemeStatuses`는 빈 입력에 **기본값을 채웁니다** —
    "상태이상을 쓰지 않는 연계"를 설명할 때 부르면 기본값을 약속합니다(#255의 재발).

346. **연계가 거는 상태이상은 `comboStatusesOf(theme, combo, usesStatus)`로만 읽으세요** (DECISIONS #258).
    연계 항목의 `statuses`가 카드군 목록을 이깁니다. ⚠️ 상태이상을 안 쓰던 액션(방출)이 카드군 목록을
    **몰래** 읽게 하지 마세요 — 기본값 감전을 든 카드군 전부가 바뀝니다. ⚠️ 연계 항목을 새로 만드는 곳
    (`readThemeCombos`·`demoteChargeAxes`·등록·`setThemeCombos`·`slimTheme`)에 필드를 더하면 **다섯 곳 모두**
    싣으세요 — 한 곳이라도 `{action, trigger, scaling}`만 복사하면 그 경로에서 조용히 사라집니다.
    ⚠️ 여러 개를 거는 값은 `statusPackage` 한 곳입니다 — 개수 × 턴 × 세기가 1종×2턴과 같습니다.

347. **기동 효과는 `activateAbility(side, slot)` 한 곳입니다** (DECISIONS #260). 버튼·봇·원격이 모두 지나고, 판정은
    `canActivate`(버튼 표시와 해결 지점이 같은 판정 — 규칙 49). ⚠️ 한 턴 상한(`ACTIVATED_RULES.maxUses`)은
    **비용을 내도 못 넘게** 두세요 — 비용을 횟수로 바꾸는 순간 무한 콤보입니다. ⚠️ 몸을 늘리거나 덱을 빼는 효과를
    기동에 담지 마세요(`ACTIVATED_BANNED`) — 다음 턴의 기동 수가 늘어 결국 무한이 됩니다. ⚠️ 횟수는 저장하지 말고
    `activatedUsesPerTurn`으로 유도하세요. ⚠️ 비용 가능 여부는 **횟수를 쓰기 전에** 보세요 — 못 치른 시도가 횟수를
    먹으면 안 됩니다.

348. **README는 기능 커밋마다 최신화하세요** (유저 요청, 2026-09-23). 9/1 첫 커밋 뒤 3주간 방치돼 "보스는 마나 없이
    스크립트로 싸운다" 같은 **거짓**이 남아 있었습니다. 쓰기 전에 코드로 사실을 확인하세요 — 서버가 LAN에서
    무엇을 거부하는지 추측으로 적었다가 틀렸습니다(`DENY_PREFIXES`는 두 개뿐입니다). README 커밋은 기능 커밋과 나누세요.

349. **브라우저에서 판을 자동으로 돌리면 `alert()`과 뒤 탭 타이머를 조심하세요** (DECISIONS #264). 결판이 나면
    `checkBattleStatus`가 `alert()`을 띄워 **페이지가 멈춥니다** — 무한 루프처럼 보입니다(내장 브라우저는 자동으로 닫아
    안 드러납니다). 그리고 크롬은 뒤에 있는 탭의 `setTimeout`을 분 단위로 늦춥니다 — 양보는 `MessageChannel`로 하세요.
    `_verify/stalemate-sim.js`의 `withSilentAlerts`가 앞의 것을 막습니다.
