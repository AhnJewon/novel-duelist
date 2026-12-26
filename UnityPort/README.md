# Novel Duelist: Unity 포팅

웹 버전의 전투를 Unity 6.3으로 옮기는 프로젝트다. 규칙은 웹 버전의 `js/`가 기준이고, 여기의 코어는 그것과 수 단위로 대조한다.

## 실행

Unity Hub에서 이 폴더(`UnityPort`)를 열고 `Assets/NovelDuelist/Scenes/Battle.unity`를 재생한다.
윈도우 실행 파일은 메뉴 `Novel Duelist > 윈도우 빌드`로 만들며 `Builds/Windows/`에 나온다.

## 구조

| 폴더 | 하는 일 |
|---|---|
| `Assets/NovelDuelist/Core` | 전투 규칙 전체. 순수 C#이라 Unity 없이도 컴파일된다 |
| `Assets/NovelDuelist/Data` | 웹에서 내보낸 카드·보스 JSON과 그 읽기 |
| `Assets/NovelDuelist/UI` | UI Toolkit 전투 화면. 규칙 판단은 하지 않고 코어에 묻는다 |
| `Assets/NovelDuelist/Tests` | 코어 테스트(EditMode)와 화면 테스트(PlayMode) |
| `Tools/CoreTests` | Unity 없이 `dotnet test`로 코어 테스트를 돌리는 프로젝트 |
| `Tools/parity` | 웹 엔진을 node에서 돌려 카드 데이터와 대조용 판을 만드는 스크립트 |

플레이어와 보스는 같은 규칙 함수를 쓴다. 전투 무작위는 모두 `SeededRng`를 지난다. 웹의 `CLAUDE.md`에 적힌 금지 사항은 여기서도 그대로다.

## 웹 버전과 대조하기

```bash
cd UnityPort
# 웹의 카드나 보스를 고쳤으면 데이터를 다시 내보낸다
node --experimental-default-type=module Tools/parity/export-data.mjs

# 새 판 1,500개를 기록하고 같은 결과가 나오는지 본다
node --experimental-default-type=module Tools/parity/record-games.mjs /tmp/games 1500
PARITY_GAMES=/tmp/games dotnet test Tools/CoreTests
```

`PARITY_GAMES` 없이 돌리면 저장소에 있는 `Tools/parity/games`의 판만 확인한다. 웹 규칙을 바꾸면 이 판들도 다시 기록해야 한다.

## 포팅 순서

1. **전투** (지금 여기): 규칙 코어, 보스 AI, 전투 화면
2. 카드군 연계 (`archetype-combos.js`)
3. 보관함, 덱 편성, 저장, 웹에서 만든 카드 가져오기
4. AI 카드 기획과 그림 생성
5. PvP와 플레이버 팩

1단계에서 아직 옮기지 않은 것: 카드군 연계, 카드 그림, 소리, 소환 위치 지정.

## 웹 버전과 일부러 다르게 둔 것

함정은 카드에 적힌 조건에 따라 발동한다. 웹 버전은 조건을 `skill` 안에 저장하고 카드 최상위에서 읽어서, 모든 함정이 "상대가 소환수를 낼 때" 발동한다. 대조할 때는 기록 스크립트가 조건을 최상위로 올려 준다.

## 글꼴

나눔고딕(`UI/Fonts`)은 SIL Open Font License 1.1을 따른다. 전문은 같은 폴더의 `OFL.txt`에 있다.
