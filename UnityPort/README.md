# Novel Duelist: Unity 포팅

웹 버전의 전투를 Unity 6.3으로 옮기는 프로젝트다. 규칙은 웹 버전의 `js/`가 기준이고, 여기의 코어는 그것과 수 단위로 대조한다.

## 실행

Unity Hub에서 이 폴더(`UnityPort`)를 열고 `Assets/NovelDuelist/Scenes/Battle.unity`를 재생한다.
윈도우 실행 파일은 메뉴 `Novel Duelist > 윈도우 빌드`로 만들며 `Builds/Windows/`에 나온다.

## 구조

| 폴더 | 하는 일 |
|---|---|
| `Assets/NovelDuelist/Core` | 전투 규칙 전체. 순수 C#이라 Unity 없이도 컴파일된다 |
| `Assets/NovelDuelist/Core/Forge` | 카드 연성 규칙. 추첨, 지시문, 예산 정산, 이름 교정, 새 카드군 |
| `Assets/NovelDuelist/Data` | 웹에서 내보낸 카드·보스 JSON, 보관함 저장과 가져오기 |
| `Assets/NovelDuelist/Data/Ai` | LLM과 NovelAI에 요청을 보내고 답을 읽는 부분 |
| `Assets/NovelDuelist/UI` | UI Toolkit 화면. 규칙 판단은 하지 않고 코어에 묻는다 |
| `Assets/NovelDuelist/Tests` | 코어 테스트(EditMode)와 화면 테스트(PlayMode) |
| `Tools/CoreTests` | Unity 없이 `dotnet test`로 코어 테스트를 돌리는 프로젝트 |
| `Tools/parity` | 웹 엔진을 node에서 돌려 카드 데이터와 대조용 판을 만드는 스크립트 |

플레이어와 보스는 같은 규칙 함수를 쓴다. 전투 무작위는 모두 `SeededRng`를 지난다. 웹의 `CLAUDE.md`에 적힌 금지 사항은 여기서도 그대로다.

## 웹 카드 가져오기

1. 웹 게임의 보관함에서 `유니티로 내보내기`를 누른다. 보관함, 출전 덱, 카드군, 그림이 든 파일이 다운로드 폴더에 생긴다.
2. 유니티판의 `보관함과 덱 편성 > 웹 카드 가져오기`에서 가져온다. 다운로드 폴더의 가장 최근 파일을 스스로 찾는다.

웹 버튼은 `js/unity-export.js`에 있고, 아래의 데이터 내보내기와 같은 함수를 쓴다. 웹의 `덱 JSON 백업` 파일은 카드군이 들어 있지 않아 읽지 않는다.
같은 카드를 다시 가져오면 새것으로 바뀐다. 덱은 유니티판에서 아직 손대지 않았을 때만 웹의 덱으로 바뀐다.
플레이버 팩의 그림은 보내지 않고, 팩이 새로 만든 상태이상은 가져올 때 뗀다.

저장 위치는 윈도우에서 `%USERPROFILE%\AppData\LocalLow\Novel Duelist\Novel Duelist`이다. `collection.json`에는 가져온 카드와 덱만 적고 기본 카드는 적지 않는다. 그래야 기본 카드를 고쳤을 때 저장된 옛 값이 이기지 않는다.

## 카드 연성

첫 화면의 `카드 연성`에서 만들고 싶은 카드를 적고 기획하게 한 뒤, 그림을 그려 보관함에 넣는다.

- 기획은 Ollama(기본, 내 컴퓨터에서 무료), Anthropic, OpenAI, Gemini, Vercel AI Gateway 중에서 고른다. 그림은 NovelAI를 쓴다. 둘 다 연성 화면의 `AI 설정`에서 바꾼다.
- 요금이 드는 요청은 버튼을 눌렀을 때만 나간다. 기획은 답이 규칙에 어긋나면 한 번 더 묻는다.
- 키는 저장 폴더의 `ai-settings.json`에 암호 없이 저장된다. 이 파일을 남에게 주거나 저장소에 올리지 않는다.
- AI가 쓴 효과 설명은 쓰지 않는다. 규칙 텍스트는 실제 수치에서 `SkillText`가 만든다.

순서는 `DesignBrief`(추첨) → `ForgePrompt`(지시문) → `LlmClient` → `PlanReader` → `PlanReview`(검토) → `CardForge`(조립과 정산)이고, `CardPlanner`가 이것을 잇는다.
테스트는 가짜 서버(`FakeAiServer`)만 부른다.

웹의 연성소에 있지만 여기 없는 것: 카드팩, 보스 연성, Vertex 인증, 태그 SLM과 자연어 태그 사전, 레퍼런스 그림, 가루로 예산 넘기기, 두 단계 추론, 새 종족, 진화와 합체 연결, 미구현 효과 장부.

## 웹 버전과 대조하기

```bash
cd UnityPort
# 웹의 카드나 보스를 고쳤으면 데이터를 다시 내보낸다
node --experimental-default-type=module Tools/parity/export-data.mjs

# 새 판 1,500개를 기록하고 같은 결과가 나오는지 본다
node --experimental-default-type=module Tools/parity/record-games.mjs /tmp/games 1500
PARITY_GAMES=/tmp/games dotnet test Tools/CoreTests
```

카드 정산(예산, 설명문)은 규칙을 벗어난 무작위 카드로 따로 대조한다. 기록은 `Tools/parity/settlements.json`이고, 웹의 예산이나 설명문을 바꾸면 다시 만든다.

```bash
node --experimental-default-type=module Tools/parity/record-settlements.mjs 200 1 Tools/parity/settlements.json
```

`PARITY_GAMES` 없이 돌리면 저장소에 있는 `Tools/parity/games`의 판만 확인한다. 웹 규칙을 바꾸면 이 판들도 다시 기록해야 한다.

## 포팅 순서

1. 전투: 규칙 코어, 보스 AI, 전투 화면
2. 카드군 연계: 액션 35종, 발동 조건 15종, 증가 방식 10종
3. 보관함: 덱 편성, 저장, 웹에서 만든 카드 가져오기
4. **AI 카드 기획과 그림 생성** (지금 여기)
5. PvP와 플레이버 팩

아직 옮기지 않은 것: 소리, 소환 위치 지정, 보관함의 종족·효과·함정 조건 필터. 카드 그림은 보관함과 연성 화면의 설명 칸에만 나온다.

연계는 `Core/ComboAction.cs`의 표가 시작점이다. 새 연계는 표에 한 줄, `BattleEngine.ComboActions.cs`에 함수 하나를 더한다.
화면의 연계 설명은 카드군 소개글이 아니라 `ComboText`가 만든다. 소개글은 실제 규칙보다 많은 것을 약속하는 경우가 있다.

## 웹 버전과 일부러 다르게 둔 것

기록 스크립트는 웹 엔진을 돌릴 때 앞의 셋을 유니티 쪽 규칙에 맞춘다. 웹 코드는 고치지 않는다.

- **함정 조건**: 카드에 적힌 조건에 따라 발동한다. 웹은 조건을 `skill`에 저장하고 카드 최상위에서 읽어서 모든 함정이 "상대가 소환수를 낼 때" 발동한다.
- **회수 순환**: 덱으로 돌아간 몸은 전장 표시(필드 정지, 침묵, 찰나)를 버리고 전장에서의 최대 체력을 유지한다. 웹은 표시를 덱까지 가져가고, 토큰이 체력 30으로 돌아온다.
- **침묵**: 효과 키워드도 함께 사라진다. 웹의 보스 전용 카드는 효과를 두 곳에 들고 있어서 침묵당해도 카드군의 효과 키워드로 세어진다.
- **함정 연쇄**: 함정 한 장은 한 번만 발동한다. 웹은 함정끼리 연쇄할 때 이미 발동한 함정이 한 번 더 발동하는 드문 경우가 있다. 이것은 맞출 방법이 없어 무작위 판 수천 개에 하나꼴로 대조가 어긋난다.
- **카드 정산**: 효과가 있는데 바닐라 표시가 붙은 카드도 효과를 적는다. 피해가 빠지고 연타나 치명타만 남은 카드는 효과가 없는 것으로 본다. 웹은 둘 다 반대로 해서 카드의 글과 실제가 어긋난다.

## 글꼴

나눔고딕(`UI/Fonts`)은 SIL Open Font License 1.1을 따른다. 전문은 같은 폴더의 `OFL.txt`에 있다.
