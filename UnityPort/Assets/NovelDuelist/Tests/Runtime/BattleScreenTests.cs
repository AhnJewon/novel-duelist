using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using NovelDuelist.Core;
using NovelDuelist.Data;
using NovelDuelist.UI;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.SceneManagement;
using UnityEngine.TestTools;
using UnityEngine.UIElements;

namespace NovelDuelist.Tests
{
    /// <summary>실제 씬을 열어 화면이 엔진 상태를 따라오는지 본다.</summary>
    public class BattleScreenTests
    {
        private const float TimeoutSeconds = 60f;

        private BattleScreen _screen;
        private VisualElement _root;
        private string _saveFolder;

        [UnitySetUp]
        public IEnumerator OpenBattleScene()
        {
            _saveFolder = Path.Combine(Application.temporaryCachePath, "ui-test-save");
            if (Directory.Exists(_saveFolder)) Directory.Delete(_saveFolder, true);
            BattleScreen.SaveFolder = _saveFolder;
            BattleScreen.AiHandler = new FakeOllama();
            yield return OpenScene();
        }

        private IEnumerator OpenScene()
        {
            yield return SceneManager.LoadSceneAsync("Battle");
            _screen = UnityEngine.Object.FindFirstObjectByType<BattleScreen>();
            _root = _screen.GetComponent<UIDocument>().rootVisualElement;
        }

        [TearDown]
        public void Restore()
        {
            Time.timeScale = 1f;
            BattleScreen.SaveFolder = null;
            BattleScreen.AiHandler = null;
            FilePicker.Restore();
        }

        [Test]
        public void StartsOnBossSelection()
        {
            Assert.IsNull(_screen.Battle);
            Assert.AreEqual(6, _root.Q("bossList").childCount);
            Assert.IsFalse(_root.Q("bossSelect").ClassListContains("hidden"));
        }

        [UnityTest]
        public IEnumerator HandShowsDrawnCards()
        {
            _screen.StartBattle(0, 7);
            yield return null;
            Assert.AreEqual(BattleRules.OpeningHand, _root.Q("hand").childCount);
            Assert.AreEqual("130 / 130", _root.Q("bossPanel").Q<Label>(className: "side-panel__hp-text").text);
        }

        [UnityTest]
        public IEnumerator EndingTurnsReachesTheResultScreen()
        {
            Time.timeScale = 50f;
            _screen.StartBattle(0, 7);
            float deadline = Time.realtimeSinceStartup + TimeoutSeconds;
            while (!_screen.Battle.IsOver || _screen.IsBossActing)
            {
                Assert.Less(Time.realtimeSinceStartup, deadline, "결과 화면까지 가지 못했습니다.");
                _screen.EndTurn();
                yield return null;
                Assert.AreEqual(_screen.Battle.Boss.Board.Count, _root.Q("bossBoard").childCount);
            }
            Assert.IsFalse(_root.Q("result").ClassListContains("hidden"));
        }

        [UnityTest]
        public IEnumerator DeckEditedInTheCollectionIsSavedAndUsed()
        {
            Click("collectionButton");
            Assert.AreEqual(18, _root.Q<ScrollView>("cardGrid").contentContainer.childCount);
            Click("clearDeckButton");
            for (int i = 0; i < 4; i++) Click("addButton");
            Assert.AreEqual("출전 덱 3 / 20장", _root.Q<Label>("deckTitle").text);

            yield return OpenScene();
            StringAssert.Contains("3장", _root.Q<Label>("bossSelectHint").text);
            _screen.StartBattle(0, 7);
            Assert.AreEqual(3, _screen.Battle.Player.Hand.Count + _screen.Battle.Player.Deck.Count);
        }

        [Test]
        public void EmptyDeckCannotStartABattle()
        {
            Click("collectionButton");
            Click("clearDeckButton");
            Click("closeCollectionButton");
            Assert.IsFalse(_root.Q("bossList").enabledSelf);
        }

        [UnityTest]
        public IEnumerator ForgedCardIsSavedToTheCollection()
        {
            Click("forgeButton");
            _root.Q<TextField>("forgeName").value = "눈보라 검성";
            Click("planButton");
            float deadline = Time.realtimeSinceStartup + TimeoutSeconds;
            while (_root.Q("forgeResult").ClassListContains("hidden"))
            {
                Assert.Less(Time.realtimeSinceStartup, deadline, _root.Q<Label>("forgeStatus").text);
                yield return null;
            }
            yield return WaitUntil(() => _root.Q("saveForgedButton").enabledSelf);
            StringAssert.Contains("frost knight", _root.Q<TextField>("artPrompt").value);
            StringAssert.Contains("TIPO 없이", _root.Q<Label>("forgeStatus").text);
            Click("saveForgedButton");

            yield return OpenScene();
            Click("collectionButton");
            Assert.AreEqual(19, _root.Q<ScrollView>("cardGrid").contentContainer.childCount);
            Assert.AreEqual("눈보라 검성", _root.Q("cardGrid").Q<Label>(className: "card__name").text);
        }

        [UnityTest]
        public IEnumerator PackFiltersThePromptEvenAfterItIsEdited()
        {
            new FlavorStore(_saveFolder).Save(new FlavorPack
            {
                Label = "바다 팩",
                Forge = new ForgeFlavor { Rating = "deep", UnsafePositive = new List<string> { "shark" }, Negative = new List<string> { "desert" } },
            });
            yield return OpenScene();
            Click("forgeButton");
            Click("openSettingsButton");
            _root.Q<TextField>("novelAiKey").value = "test-key";
            Click("saveSettingsButton");
            Click("planButton");
            yield return WaitUntil(() => !_root.Q("forgeResult").ClassListContains("hidden") && _root.Q("drawButton").enabledSelf);

            _root.Q<TextField>("artPrompt").value = "sea, big shark";
            Click("drawButton");
            yield return WaitUntil(() => _root.Q("drawButton").enabledSelf);
            Assert.AreEqual("sea", _root.Q<TextField>("artPrompt").value);
            StringAssert.DoesNotContain("shark", FakeOllama.LastRequest);
            StringAssert.Contains("desert", FakeOllama.LastRequest);
        }

        [Test]
        public void ApiKeyIsKeptAndHidden()
        {
            Click("forgeButton");
            Click("openSettingsButton");
            var key = _root.Q<TextField>("novelAiKey");
            Assert.IsTrue(key.isPasswordField);
            key.value = "test-key";
            Click("saveSettingsButton");
            Assert.IsTrue(_root.Q("settingsPanel").ClassListContains("hidden"));
            Click("openSettingsButton");
            Assert.AreEqual("test-key", _root.Q<TextField>("novelAiKey").value);
        }

        [UnityTest]
        public IEnumerator DuelRunsTheSameGameOnBothSides()
        {
            Click("duelButton");
            _root.Q<TextField>("duelName").value = "방장";
            Click("hostDuelButton");
            var joining = DuelLink.Join("127.0.0.1", CancellationToken.None);
            yield return WaitUntil(() => joining.IsCompleted);
            var library = CardJson.ParseLibrary(File.ReadAllText(Path.Combine(Application.dataPath, "NovelDuelist/Data/card-library.json")));
            using (var guest = new DuelMatch(joining.Result, false,
                new Duelist { Name = "손님", Deck = library.Cards.Take(8).ToList(), Archetypes = library.Archetypes }, 0))
            {
                yield return WaitUntil(() => guest.Update() || guest.Battle != null && _screen.Battle != null);
                yield return WaitUntil(() => _screen.Battle != null);
                Assert.AreEqual("손님", _root.Q("bossPanel").Q<Label>(className: "side-panel__name").text);
                StringAssert.Contains("내 차례", _root.Q<Label>("turnLabel").text);

                Click("endTurnButton");
                yield return WaitUntil(() => guest.Update());
                Assert.IsNull(guest.Problem);
                Assert.AreEqual(BattleState.Digest(guest.Battle), BattleState.Digest(_screen.Battle));
                Assert.IsFalse(_root.Q("endTurnButton").enabledSelf);
                StringAssert.Contains("손님 차례", _root.Q<Label>("turnLabel").text);

                Assert.IsTrue(guest.Do(new BattleAction { Kind = ActionKind.EndTurn }));
                yield return WaitUntil(() => _root.Q("endTurnButton").enabledSelf);
                Assert.IsTrue(guest.Do(new BattleAction { Kind = ActionKind.Surrender }));
                yield return WaitUntil(() => !_root.Q("result").ClassListContains("hidden"));
                Assert.AreEqual("승리", _root.Q<Label>("resultTitle").text);
                Assert.IsTrue(_root.Q("retryButton").ClassListContains("hidden"));
            }
        }

        [UnityTest]
        public IEnumerator FlavorPackRenamesTheScreenUntilSwitchedOff()
        {
            new FlavorStore(_saveFolder).Save(new FlavorPack
            {
                Label = "바다 팩",
                Terms = new List<string[]> { new[] { "보스", "문어" } },
                CardTypes = new Dictionary<string, FlavorPack.Names> { [CardTypes.Unit] = new FlavorPack.Names { Name = "물고기" } },
            });
            yield return OpenScene();
            Assert.AreEqual("문어 선택으로", _root.Q<Button>("closeCollectionButton").text);
            Click("collectionButton");
            StringAssert.Contains("물고기", _root.Q<Label>("deckStats").text);

            Click("flavorButton");
            Assert.AreEqual("바다 팩: 꺼짐", _root.Q<Button>("flavorButton").text);
            Assert.AreEqual("보스 선택으로", _root.Q<Button>("closeCollectionButton").text);
            StringAssert.Contains("소환수", _root.Q<Label>("deckStats").text);
        }

        [UnityTest]
        public IEnumerator PackFileIsImportedWithoutTheWeb()
        {
            yield return OpenScene();
            Click("collectionButton");
            Click("openPackButton");
            Assert.IsFalse(_root.Q("packPanel").ClassListContains("hidden"));

            string file = Path.Combine(_saveFolder, "sea.js");
            Directory.CreateDirectory(_saveFolder);
            File.WriteAllText(file, "export default { label: NAME };");
            _root.Q<TextField>("packPath").value = file;
            Click("packButton");
            StringAssert.Contains("1번째 줄", _root.Q<Label>("packError").text);

            File.WriteAllText(file, "export default { label: '바다 팩', cardTypes: { unit: { name: '물고기' } } };");
            Click("packButton");
            Assert.IsTrue(_root.Q("packPanel").ClassListContains("hidden"));
            Assert.AreEqual("바다 팩: 켜짐", _root.Q<Button>("flavorButton").text);
            StringAssert.Contains("물고기", _root.Q<Label>("deckStats").text);
        }

        [UnityTest]
        public IEnumerator PickedFilesFillThePathFields()
        {
            yield return OpenScene();
            Directory.CreateDirectory(_saveFolder);
            string pack = Path.Combine(_saveFolder, "sea.js");
            File.WriteAllText(pack, "export default { label: '바다 팩' };");
            string answer = null, folder = null;
            FilePicker.Show = (_, start) =>
            {
                folder = start;
                return answer;
            };

            Click("collectionButton");
            Click("openPackButton");
            var packPath = _root.Q<TextField>("packPath");
            packPath.value = Path.Combine(_saveFolder, "old.js");
            Click("browsePackButton");
            Assert.AreEqual(Path.GetFullPath(_saveFolder), folder, "적혀 있던 파일의 폴더에서 열어야 한다");
            StringAssert.EndsWith("old.js", packPath.value, "취소하면 적혀 있던 경로가 남아야 한다");

            answer = pack;
            Click("browsePackButton");
            Assert.AreEqual(pack, packPath.value);
            Assert.IsFalse(_root.Q("packPanel").ClassListContains("hidden"), "고르기만 해서는 가져오지 않는다");
            Click("packButton");
            Assert.AreEqual("바다 팩: 켜짐", _root.Q<Button>("flavorButton").text);
            Assert.AreEqual(Path.GetFullPath(pack), new FlavorStore(_saveFolder).Load().Source, "다음에 켤 때 읽을 경로가 남아야 한다");

            Click("openImportButton");
            FilePicker.Show = (_, start) => throw new IOException("창을 열지 못했습니다.");
            Click("browseImportButton");
            Assert.AreEqual("창을 열지 못했습니다.", _root.Q<Label>("importError").text);
            FilePicker.Show = (_, start) => pack;
            Click("browseImportButton");
            Assert.AreEqual(pack, _root.Q<TextField>("importPath").value);
            Assert.AreEqual("", _root.Q<Label>("importError").text);
        }

        [UnityTest]
        public IEnumerator ServiceAccountFileIsPickedOnlyForVertex()
        {
            new AiSettingsStore(_saveFolder).Save(new AiSettings { Provider = LlmProvider.Vertex });
            yield return OpenScene();
            string key = Path.Combine(_saveFolder, "account.json");
            FilePicker.Show = (_, start) => key;

            Click("forgeButton");
            Click("openSettingsButton");
            Assert.IsFalse(_root.Q("browseKeyButton").ClassListContains("hidden"));
            Click("browseKeyButton");
            StringAssert.Contains("account.json", _root.Q<Label>("settingsMessage").text);
            Click("saveSettingsButton");
            Assert.AreEqual(key, new AiSettingsStore(_saveFolder).Load().Target().ApiKey);

            new AiSettingsStore(_saveFolder).Save(new AiSettings { Provider = LlmProvider.OpenAi });
            yield return OpenScene();
            Click("forgeButton");
            Click("openSettingsButton");
            Assert.IsTrue(_root.Q("browseKeyButton").ClassListContains("hidden"));
        }

        [UnityTest]
        public IEnumerator PickedPictureBecomesTheReference()
        {
            var server = new FakeReferenceServer();
            BattleScreen.AiHandler = server;
            new AiSettingsStore(_saveFolder).Save(new AiSettings { NovelAiKey = "test-key", NovelAiModel = "nai-diffusion-4-5-full" });
            yield return OpenScene();
            string picture = Path.Combine(_saveFolder, "내 그림.png"), broken = Path.Combine(_saveFolder, "broken.png");
            File.WriteAllBytes(picture, MakeSplitPng(40, 60, Color.red, Color.blue));
            File.WriteAllBytes(broken, new byte[] { 1, 2, 3 });

            Click("forgeButton");
            Click("planButton");
            yield return WaitUntil(() => !_root.Q("forgeResult").ClassListContains("hidden") && _root.Q("drawButton").enabledSelf);
            var toggle = _root.Q<Toggle>("forgeRefToggle");
            Assert.IsFalse(toggle.enabledSelf, "따라 그릴 그림이 아직 없다");

            FilePicker.Show = (_, start) => broken;
            Click("forgeRefBrowseButton");
            StringAssert.Contains("PNG나 JPEG", _root.Q<Label>("forgeStatus").text);
            Assert.IsFalse(toggle.value);

            FilePicker.Show = (_, start) => picture;
            Click("forgeRefBrowseButton");
            Assert.IsTrue(toggle.value);
            Assert.IsTrue(_root.Q("forgeRefWarning").ClassListContains("hidden"));
            var source = _root.Q<DropdownField>("forgeRefSourceChoice");
            StringAssert.Contains("내 그림.png", source.choices[source.index]);
            StringAssert.Contains($"{ArtReference.Anlas} Anlas", _root.Q<Label>("drawCost").text);
            Assert.AreEqual(0, server.ArtCalls, "고르기만 해서는 그리지 않는다");

            Click("drawButton");
            yield return WaitUntil(() => _root.Q("drawButton").enabledSelf);
            Assert.AreEqual(1, server.ArtCalls);
            string sent = Convert.ToBase64String(ReferenceArt.Frame(File.ReadAllBytes(picture), new AiSettings { NovelAiModel = "nai-diffusion-4-5-full" }));
            StringAssert.Contains(sent, server.LastArtBody);
        }

        [UnityTest]
        public IEnumerator OwnPictureIsSavedAsTheCardArt()
        {
            var server = new FakeReferenceServer();
            BattleScreen.AiHandler = server;
            yield return OpenScene();
            Directory.CreateDirectory(_saveFolder);
            string picture = Path.Combine(_saveFolder, "mine.png"), broken = Path.Combine(_saveFolder, "broken.png");
            File.WriteAllBytes(picture, MakeSplitPng(1200, 600, Color.red, Color.blue));
            File.WriteAllBytes(broken, new byte[] { 1, 2, 3 });

            Click("forgeButton");
            Click("planButton");
            yield return WaitUntil(() => !_root.Q("forgeResult").ClassListContains("hidden") && _root.Q("ownArtButton").enabledSelf);
            FilePicker.Show = (_, start) => picture;
            Click("ownArtButton");
            StringAssert.Contains("mine.png", _root.Q<Label>("forgeStatus").text);
            FilePicker.Show = (_, start) => broken;
            Click("ownArtButton");
            StringAssert.Contains("PNG나 JPEG", _root.Q<Label>("forgeStatus").text);

            Click("saveForgedButton");
            var store = new CollectionStore(_saveFolder);
            byte[] saved = store.LoadArt(store.Load(out _).Cards.Single(c => c.Name == "서리 기사").Id);
            Assert.IsNotNull(saved, "잘못된 파일을 골라도 앞서 붙인 그림은 남아야 한다");
            var texture = new Texture2D(2, 2);
            Assert.IsTrue(texture.LoadImage(saved));
            Assert.AreEqual((640, 320), (texture.width, texture.height));
            Assert.Greater(texture.GetPixel(320, 300).r, 0.8f, "위아래가 뒤집히지 않아야 한다");
            UnityEngine.Object.DestroyImmediate(texture);
            Assert.AreEqual(0, server.ArtCalls);
        }

        [UnityTest]
        public IEnumerator BoosterPackRevealsFiveCardsAndKeepsOnlyPicked()
        {
            var server = new FakePackServer();
            BattleScreen.AiHandler = server;
            new AiSettingsStore(_saveFolder).Save(new AiSettings { NovelAiKey = "test-key" });
            yield return OpenScene();

            Click("boosterButton");
            Assert.IsFalse(_root.Q("booster").ClassListContains("hidden"));
            Assert.AreEqual(5, _root.Q("boosterThemes").childCount);
            Assert.IsTrue(_root.Q("boosterFocusRow").ClassListContains("hidden"));

            Click("theme_archetype_focus");
            Assert.IsFalse(_root.Q("boosterFocusRow").ClassListContains("hidden"));
            Click("theme_fire_dark");
            Assert.IsTrue(_root.Q("boosterFocusRow").ClassListContains("hidden"));

            Click("boosterOpenButton");
            yield return WaitUntil(() => _root.Q<Button>("boosterOpenButton").text == "개봉 완료");

            for (int i = 0; i < CardPack.Size; i++)
            {
                var slot = _root.Q($"packSlot_{i}");
                Assert.IsTrue(slot.Q(className: "pack-slot__back").ClassListContains("hidden"));
                Assert.IsFalse(slot.Q(className: "pack-slot__face").ClassListContains("hidden"));
            }
            Assert.AreEqual("개봉 완료", _root.Q<Label>("boosterProgressText").text);
            Assert.AreEqual("고른 5장 보관함에 저장", _root.Q<Button>("boosterKeepButton").text);
            Assert.Greater(server.ArtCalls, 0);

            int pickIndex = Enumerable.Range(0, CardPack.Size)
                .First(i => _root.Q($"packSlot_{i}").Q(className: "pack-badge--dup") == null);
            for (int i = 0; i < CardPack.Size; i++)
                if (i != pickIndex) Click($"packPick_{i}");
            Assert.AreEqual("고른 1장 보관함에 저장", _root.Q<Button>("boosterKeepButton").text);
            Click("boosterKeepButton");
            StringAssert.Contains("새 카드 1장", _root.Q<Label>("boosterStatus").text);
            Assert.AreEqual("저장 완료", _root.Q<Button>("boosterKeepButton").text);

            yield return OpenScene();
            Click("collectionButton");
            Assert.AreEqual(19, _root.Q<ScrollView>("cardGrid").contentContainer.childCount);
        }

        [UnityTest]
        public IEnumerator BoosterPackStopAndResumeKeepsOpenedCards()
        {
            var server = new FakePackServer { PlanDelayMs = 250 };
            BattleScreen.AiHandler = server;
            yield return OpenScene();

            Click("boosterButton");
            Click("boosterOpenButton");
            yield return WaitUntil(() => _root.Q("packSlot_0").Q(className: "pack-slot__back").ClassListContains("hidden"));

            Click("boosterStopButton");
            yield return WaitUntil(() => _root.Q<Button>("boosterOpenButton").enabledSelf);
            StringAssert.Contains("이어 열기", _root.Q<Button>("boosterOpenButton").text);
            Assert.IsFalse(_root.Q("packSlot_0").Q(className: "pack-slot__face").ClassListContains("hidden"));
            Assert.IsTrue(_root.Q("packSlot_4").Q(className: "pack-slot__face").ClassListContains("hidden"));

            server.PlanDelayMs = 0;
            Click("boosterOpenButton");
            yield return WaitUntil(() => _root.Q<Button>("boosterOpenButton").text == "개봉 완료");
            for (int i = 0; i < CardPack.Size; i++)
                Assert.IsFalse(_root.Q($"packSlot_{i}").Q(className: "pack-slot__face").ClassListContains("hidden"));
        }

        [UnityTest]
        public IEnumerator BoosterArtRarityFilterPersistsInSettings()
        {
            yield return OpenScene();
            Click("boosterButton");
            var commonToggle = _root.Q<Toggle>("boosterArt_common");
            Assert.IsTrue(commonToggle.value);
            // 배치가 끝나야 폭이 정해진다.
            yield return null;
            Assert.Greater(commonToggle.Q(className: "unity-toggle__input").resolvedStyle.width, 30f, "체크 상자와 등급 이름이 보여야 한다");
            commonToggle.value = false;

            var saved = new AiSettingsStore(_saveFolder).Load();
            CollectionAssert.DoesNotContain(saved.PackArtRarities, "common");
            CollectionAssert.Contains(saved.PackArtRarities, "rare");
            CollectionAssert.Contains(saved.PackArtRarities, "legendary");

            Click("openBoosterSettingsButton");
            Assert.IsFalse(_root.Q("settingsPanel").ClassListContains("hidden"));
            Click("saveSettingsButton");
            var afterSettingsSave = new AiSettingsStore(_saveFolder).Load();
            CollectionAssert.DoesNotContain(afterSettingsSave.PackArtRarities, "common");
        }

        [UnityTest]
        public IEnumerator EvolutionTextShowsConditionAndTargetName()
        {
            var store = new CollectionStore(_saveFolder);
            store.Save(new CollectionSave
            {
                Cards = new List<Card>
                {
                    new Card
                    {
                        Id = "evo-late", Name = "어린 불씨", CardType = CardTypes.Unit, Element = "fire", Rarity = "common",
                        Cost = 2, Attack = 5, Hp = 12, Copies = 1, EvolvesTo = "큰 기사", EvolveCondition = "lateGame",
                        Skill = new Skill { Description = "테스트 효과" },
                    },
                    new Card
                    {
                        Id = "evo-always", Name = "작은 파도", CardType = CardTypes.Unit, Element = "water", Rarity = "common",
                        Cost = 1, Attack = 4, Hp = 10, Copies = 1, EvolvesTo = "거센 해일", EvolveCondition = "always",
                        Skill = new Skill(),
                    },
                    new Card
                    {
                        Id = "evo-cons", Name = "철의 병사", CardType = CardTypes.Unit, Element = "holy", Rarity = "common",
                        Cost = 2, Attack = 4, Hp = 14, Copies = 1, EvolvesTo = "강철 거인", EvolveCondition = "lowHp",
                        Skill = new Skill(),
                    },
                },
            });
            yield return OpenScene();
            Click("collectionButton");
            var texts = _root.Q("cardGrid").Query<Label>(className: "card__text").ToList().Select(l => l.text).ToList();
            Assert.IsTrue(texts.Any(t => t.Contains($"{BattleRules.LateGameTurn}턴부터") && t.Contains("[큰 기사]로 진화")));
            Assert.IsTrue(texts.Any(t => t.Contains("턴이 시작될 때") && t.Contains("[거센 해일]로 진화")));
            Assert.IsTrue(texts.Any(t => t.Contains("절반 이하") && t.Contains("[강철 거인]으로 진화")));
        }

        [UnityTest]
        public IEnumerator ForgedBossIsEditedSavedShownFirstWithArtAndDeleted()
        {
            var server = new FakeBossServer();
            BattleScreen.AiHandler = server;
            new AiSettingsStore(_saveFolder).Save(new AiSettings { NovelAiKey = "test-key" });
            yield return OpenScene();

            Click("bossForgeButton");
            Assert.IsFalse(_root.Q("bossForge").ClassListContains("hidden"));

            var styleChoice = _root.Q<DropdownField>("bossStyleChoice");
            styleChoice.index = 2;
            StringAssert.Contains(BossStyle.All[1].Description, _root.Q<Label>("bossStyleDesc").text);

            _root.Q<TextField>("bossConcept").value = "어두운 동굴의 골렘";
            Click("bossPlanButton");
            yield return WaitUntil(() => !_root.Q("bossForgeResult").ClassListContains("hidden") && _root.Q("bossSaveButton").enabledSelf);

            Assert.AreEqual(1, server.PlanCalls);
            Assert.AreEqual("심연의 수호자", _root.Q<TextField>("bossEditName").value);
            Assert.AreEqual("여기까지 잘 왔다.", _root.Q<TextField>("bossEditDialogueStart").value);
            Assert.AreEqual("더 이상 봐주지 않겠다!", _root.Q<TextField>("bossEditDialogueLowHp").value);
            StringAssert.Contains("shadow golem", _root.Q<TextField>("bossArtPrompt").value);
            StringAssert.Contains("TIPO 없이", _root.Q<Label>("bossForgeStatus").text);

            _root.Q<TextField>("bossEditName").value = "수정된 보스";
            _root.Q<IntegerField>("bossEditHp").value = 999;
            _root.Q<TextField>("bossEditDialogueStart").value = "새로운 시작 대사";
            _root.Q<TextField>("bossEditDialogueLowHp").value = "새로운 격노 대사";
            StringAssert.Contains("400", _root.Q<Label>("bossEditHpNote").text);

            Click("bossDrawButton");
            yield return WaitUntil(() => _root.Q("bossDrawButton").enabledSelf);
            Assert.AreEqual(1, server.ArtCalls);
            Assert.AreEqual("수정된 보스", _root.Q<TextField>("bossEditName").value);
            Assert.AreEqual(999, _root.Q<IntegerField>("bossEditHp").value);
            Assert.AreEqual("새로운 시작 대사", _root.Q<TextField>("bossEditDialogueStart").value);
            Assert.AreEqual("새로운 격노 대사", _root.Q<TextField>("bossEditDialogueLowHp").value);
            Assert.AreEqual("그림만 다시", _root.Q<Button>("bossDrawButton").text);
            Assert.IsNotNull(_root.Q("bossForgeDetail").Q(className: "detail__art").style.backgroundImage.value.texture);

            Click("bossSaveButton");
            yield return OpenScene();

            var bossList = _root.Q("bossList");
            Assert.AreEqual(7, bossList.childCount);
            var first = bossList[0];
            Assert.AreEqual("수정된 보스", first.Q<Label>(className: "boss-card__name").text);
            StringAssert.Contains("체력 400", first.Q<Label>(className: "boss-card__stats").text);
            Assert.AreEqual("새로운 시작 대사", first.Q<Label>(className: "boss-card__quote").text);
            Assert.IsNotNull(first.Q(className: "boss-card__art")?.style.backgroundImage.value.texture);
            Assert.IsNotNull(first.Q<Button>(className: "boss-card__delete"));
            Assert.IsNull(bossList[1].Q<Button>(className: "boss-card__delete"));

            // StartBattle(int, seed)는 계속 기본 보스 번호를 쓴다.
            _screen.StartBattle(0, 7);
            Assert.AreNotEqual("수정된 보스", _screen.Battle.Boss.Name);
            Click("leaveButton");

            var savedBoss = new CardCollection(
                CardJson.ParseLibrary(File.ReadAllText(Path.Combine(Application.dataPath, "NovelDuelist/Data/card-library.json"))),
                new CollectionStore(_saveFolder).Load(out _)).ForgedBosses.Single();
            Click($"boss_{savedBoss.Id}");
            yield return null;
            Assert.AreEqual("수정된 보스", _root.Q("bossPanel").Q<Label>(className: "side-panel__name").text);
            Assert.AreEqual("400 / 400", _root.Q("bossPanel").Q<Label>(className: "side-panel__hp-text").text);
            Assert.IsNotNull(_root.Q("bossPanel").Q(className: "side-panel__art")?.style.backgroundImage.value.texture);
            Click("leaveButton");

            // 지우기 전에 한 번 더 묻는다.
            string deleteName = $"deleteBoss_{savedBoss.Id}";
            Click(deleteName);
            Assert.AreEqual("한 번 더 누르면 삭제", _root.Q<Button>(deleteName).text);
            Assert.AreEqual(7, _root.Q("bossList").childCount);
            Click(deleteName);
            Assert.AreEqual(6, _root.Q("bossList").childCount);
            Assert.IsNull(new CollectionStore(_saveFolder).LoadArt(savedBoss.Id));

            yield return OpenScene();
            Assert.AreEqual(6, _root.Q("bossList").childCount);
        }

        [UnityTest]
        public IEnumerator ForgedBossWithoutAiStopRemakeAndFightWork()
        {
            var server = new FakeBossServer { PlanDelayMs = 1500 };
            BattleScreen.AiHandler = server;
            yield return OpenScene();

            Click("bossForgeButton");
            Click("bossPlanButton");
            yield return WaitUntil(() => !_root.Q("bossStopButton").ClassListContains("hidden"));
            Click("bossStopButton");
            yield return WaitUntil(() => _root.Q("bossPlanButton").enabledSelf);
            StringAssert.Contains("멈췄습니다", _root.Q<Label>("bossForgeStatus").text);

            int planCallsAfterStop = server.PlanCalls;
            Click("bossWithoutAiButton");
            Assert.IsFalse(_root.Q("bossForgeResult").ClassListContains("hidden"));
            Assert.AreEqual(planCallsAfterStop, server.PlanCalls);
            Assert.IsNotEmpty(_root.Q<TextField>("bossArtPrompt").value);

            _root.Q<TextField>("bossEditName").value = "   ";
            Click("bossSaveButton");
            Assert.IsFalse(_root.Q("bossForgeResult").ClassListContains("hidden"));
            StringAssert.Contains("이름", _root.Q<Label>("bossForgeStatus").text);

            _root.Q<TextField>("bossEditName").value = "연습 보스";
            Click("bossRemakeButton");
            Assert.AreEqual(planCallsAfterStop, server.PlanCalls);
            Assert.IsNotEmpty(_root.Q<TextField>("bossEditName").value);

            _root.Q<TextField>("bossEditName").value = "연습 보스";
            Click("bossSaveAndFightButton");
            yield return null;
            Assert.IsNotNull(_screen.Battle);
            Assert.AreEqual("연습 보스", _screen.Battle.Boss.Name);
            Assert.IsNull(_root.Q("bossPanel").Q(className: "side-panel__art"));
        }

        [UnityTest]
        public IEnumerator FlavorPackSkipsForgedBossRenameAndBlocksUnfilteredBossArt()
        {
            var server = new FakeBossServer();
            BattleScreen.AiHandler = server;
            var library = CardJson.ParseLibrary(File.ReadAllText(Path.Combine(Application.dataPath, "NovelDuelist/Data/card-library.json")));
            string baseBossId = library.Bosses[0].Id;
            new CollectionStore(_saveFolder).Save(new CollectionSave
            {
                Bosses = new List<BossDefinition>
                {
                    new BossDefinition
                    {
                        Id = "custom-boss-flavor-test", Name = "내 커스텀 보스", Element = "fire", MaxHp = 150, Shield = 20,
                        DialogueOnStart = "내 대사", DialogueLowHp = "내 격노",
                    },
                },
            });
            new FlavorStore(_saveFolder).Save(new FlavorPack
            {
                Label = "시험 팩",
                Bosses = new Dictionary<string, FlavorPack.Names>
                {
                    [baseBossId] = new FlavorPack.Names { Name = "바뀐 기본 보스" },
                    ["custom-boss-flavor-test"] = new FlavorPack.Names { Name = "바뀌면 안 되는 보스" },
                },
                Forge = new ForgeFlavor { Rating = "deep" },
            });
            new AiSettingsStore(_saveFolder).Save(new AiSettings { NovelAiKey = "test-key" });
            yield return OpenScene();

            var bossList = _root.Q("bossList");
            Assert.AreEqual("내 커스텀 보스", bossList[0].Q<Label>(className: "boss-card__name").text);
            Assert.AreEqual("내 대사", bossList[0].Q<Label>(className: "boss-card__quote").text);
            Assert.AreEqual("바뀐 기본 보스", bossList[1].Q<Label>(className: "boss-card__name").text);

            Click("bossForgeButton");
            Click("bossWithoutAiButton");
            Click("bossDrawButton");
            yield return WaitUntil(() => _root.Q("bossDrawButton").enabledSelf);
            StringAssert.Contains("걸러 낼 낱말 목록", _root.Q<Label>("bossForgeStatus").text);
            Assert.AreEqual(0, server.ArtCalls);
        }

        [UnityTest]
        public IEnumerator ForgedUnitLinksEvolutionConditionAndWarnsWhenMissingFromDeck()
        {
            new CollectionStore(_saveFolder).Save(new CollectionSave
            {
                Cards = new List<Card>
                {
                    TestUnit("evo-target", "푸른 늑대왕", "rare", 4, 14, 5, 26),
                    TestUnit("old-fusion", "옛 키메라", "epic", 5, 16, 6, 30, materials: new List<string> { "푸른 늑대왕" }),
                },
                Deck = new List<string>(),
            });
            yield return OpenScene();

            Click("forgeButton");
            Assert.IsFalse(_root.Q("forgeLinks").ClassListContains("hidden"));
            Assert.IsTrue(_root.Q("evolveConditionRow").ClassListContains("hidden"));
            Assert.IsNull(_root.Q("evolveOption_old-fusion"), "합체 카드는 진화형 목록에서 빠져야 한다");
            Assert.IsNotNull(_root.Q("materialOption_old-fusion"), "합체 카드는 재료 목록에 남아야 한다");

            StringAssert.Contains("레어 · 마나 4", _root.Q("evolveOption_evo-target").Q<Label>(className: "forge-link__option-meta").text);
            _root.Q<TextField>("evolveSearch").value = "없는카드";
            Assert.IsNull(_root.Q("evolveOption_evo-target"));
            _root.Q<TextField>("evolveSearch").value = "늑대";
            Assert.IsNotNull(_root.Q("evolveOption_evo-target"));

            Click("evolveOption_evo-target");
            Assert.IsFalse(_root.Q("evolveConditionRow").ClassListContains("hidden"));
            var conditionChoice = _root.Q<DropdownField>("evolveConditionChoice");
            int lowHpIndex = ForgeLinks.Conditions.ToList().FindIndex(c => c.Key == "lowHp") + 1;
            Assert.Greater(lowHpIndex, 0);
            conditionChoice.index = lowHpIndex;

            _root.Q<TextField>("forgeName").value = "어린 늑대";
            Click("planButton");
            yield return WaitUntil(() => !_root.Q("forgeResult").ClassListContains("hidden") && _root.Q("saveForgedButton").enabledSelf);
            StringAssert.Contains("푸른 늑대왕", FakeOllama.LastChatRequest);
            string previewRules = _root.Q("forgeCard").Q<Label>(className: "card__text").text;
            StringAssert.Contains("절반 이하", previewRules);
            StringAssert.Contains("[푸른 늑대왕]으로 진화", previewRules);

            Click("saveForgedButton");
            StringAssert.Contains("[푸른 늑대왕]", _root.Q<Label>("forgeStatus").text);
            StringAssert.Contains("진화하지 못합니다", _root.Q<Label>("forgeStatus").text);

            Click("collectionButton");
            var youngTile = _root.Q("cardGrid").Query(className: "tile").ToList()
                .First(t => t.Q<Label>(className: "card__name").text == "어린 늑대");
            Hover(youngTile);
            var warning = _root.Q<Label>("cardMissingPartners");
            Assert.IsFalse(warning.ClassListContains("hidden"));
            StringAssert.Contains("[푸른 늑대왕]", warning.text);
            StringAssert.Contains("진화하지 못합니다", warning.text);

            var targetTile = _root.Q("cardGrid").Query(className: "tile").ToList()
                .First(t => t.Q<Label>(className: "card__name").text == "푸른 늑대왕");
            Click(targetTile.Q<Button>("addButton"));
            Assert.IsTrue(warning.ClassListContains("hidden"));
        }

        [UnityTest]
        public IEnumerator ForgedUnitLinksTwoFusionMaterialsAndClearsWhenTypeChangesToSpell()
        {
            new CollectionStore(_saveFolder).Save(new CollectionSave
            {
                Cards = new List<Card>
                {
                    TestUnit("mat-lion", "불꽃 사자", "rare", 3, 10, 3, 20),
                    TestUnit("mat-snake", "강철 독사", "common", 2, 7, 2, 14),
                    TestUnit("mat-hawk", "폭풍 매", "common", 1, 5, 1, 10),
                    TestUnit("mat-turtle", "바위 거북", "common", 2, 4, 4, 18),
                },
                Deck = new List<string>(),
            });
            yield return OpenScene();

            Click("forgeButton");
            string fusionHint = _root.Q<Label>("forgeFusionHint").text;
            StringAssert.Contains("1~2장", fusionHint);
            StringAssert.Contains("한 등급 위", fusionHint);
            StringAssert.Contains("싸게", fusionHint);
            StringAssert.Contains("레어 · 마나 3", _root.Q("materialOption_mat-lion").Q<Label>(className: "forge-link__option-meta").text);

            Click("evolveOption_mat-turtle");
            Assert.IsFalse(_root.Q("evolveConditionRow").ClassListContains("hidden"));
            Click("materialOption_mat-lion");
            Click("materialOption_mat-snake");
            Click("materialOption_mat-hawk");
            Assert.IsFalse(_root.Q("materialOption_mat-turtle").enabledSelf, "재료를 3장 고르면 더 고를 수 없어야 한다");
            Click("removeMaterial_mat-hawk");
            Assert.IsTrue(_root.Q("materialOption_mat-turtle").enabledSelf);

            var typeChoice = _root.Q("forgeOptions").Q<DropdownField>();
            typeChoice.index = typeChoice.choices.IndexOf("주문");
            Assert.IsTrue(_root.Q("forgeLinks").ClassListContains("hidden"));
            Assert.IsTrue(_root.Q("evolveConditionRow").ClassListContains("hidden"));

            typeChoice.index = typeChoice.choices.IndexOf("소환수");
            Assert.IsFalse(_root.Q("forgeLinks").ClassListContains("hidden"));
            Assert.IsTrue(_root.Q("evolveConditionRow").ClassListContains("hidden"));
            Assert.IsNull(_root.Q("clearEvolveButton"), "종류를 바꾸면 진화형 선택이 비워져야 한다");
            Assert.IsNull(_root.Q("removeMaterial_mat-lion"), "종류를 바꾸면 합체 재료 선택이 비워져야 한다");
            Assert.IsNull(_root.Q("removeMaterial_mat-snake"), "종류를 바꾸면 합체 재료 선택이 비워져야 한다");

            _root.Q<TextField>("materialSearch").value = "사자";
            Assert.IsNotNull(_root.Q("materialOption_mat-lion"));
            Assert.IsNull(_root.Q("materialOption_mat-snake"));
            Click("materialOption_mat-lion");
            _root.Q<TextField>("materialSearch").value = "독사";
            Click("materialOption_mat-snake");

            _root.Q<TextField>("forgeName").value = "쌍두 키메라";
            Click("planButton");
            yield return WaitUntil(() => !_root.Q("forgeResult").ClassListContains("hidden") && _root.Q("saveForgedButton").enabledSelf);
            StringAssert.Contains("불꽃 사자", FakeOllama.LastChatRequest);
            StringAssert.Contains("강철 독사", FakeOllama.LastChatRequest);
            StringAssert.Contains("[불꽃 사자] + [강철 독사]", _root.Q("forgeCard").Q<Label>(className: "card__text").text);

            Click("saveForgedButton");
            string status = _root.Q<Label>("forgeStatus").text;
            StringAssert.Contains("[불꽃 사자]", status);
            StringAssert.Contains("[강철 독사]", status);
            StringAssert.Contains("낼 수 없습니다", status);

            Click("collectionButton");
            var tiles = _root.Q("cardGrid").Query(className: "tile").ToList();
            var fusedTile = tiles.First(t => t.Q<Label>(className: "card__name").text == "쌍두 키메라");
            Hover(fusedTile);
            var warning = _root.Q<Label>("cardMissingPartners");
            Assert.IsFalse(warning.ClassListContains("hidden"));
            StringAssert.Contains("[불꽃 사자]", warning.text);
            StringAssert.Contains("[강철 독사]", warning.text);
            StringAssert.Contains("낼 수 없습니다", warning.text);

            var lionTile = tiles.First(t => t.Q<Label>(className: "card__name").text == "불꽃 사자");
            Click(lionTile.Q<Button>("addButton"));
            StringAssert.DoesNotContain("[불꽃 사자]", warning.text);
            StringAssert.Contains("[강철 독사]", warning.text);

            var snakeTile = tiles.First(t => t.Q<Label>(className: "card__name").text == "강철 독사");
            Click(snakeTile.Q<Button>("addButton"));
            Assert.IsTrue(warning.ClassListContains("hidden"));

            yield return OpenScene();
            Click("collectionButton");
            var savedTile = _root.Q("cardGrid").Query(className: "tile").ToList()
                .First(t => t.Q<Label>(className: "card__name").text == "쌍두 키메라");
            StringAssert.Contains("[불꽃 사자] + [강철 독사]", savedTile.Q<Label>(className: "card__text").text);
        }

        [Test]
        public void ReferenceArtFrameMatchesCanvasAndPreservesOrientation()
        {
            byte[] landscape = MakeSplitPng(40, 20, new Color32(255, 0, 0, 255), new Color32(0, 0, 255, 255));
            byte[] framedLandscape = ReferenceArt.Frame(landscape, new AiSettings());
            Assert.IsNotNull(framedLandscape);
            var tex = new Texture2D(2, 2);
            try
            {
                Assert.IsTrue(tex.LoadImage(framedLandscape));
                Assert.AreEqual(1536, tex.width);
                Assert.AreEqual(1024, tex.height);
                // 40:20 → 1536:768을 가운데에 두므로 위아래 128px은 검은 여백이다.
                Color bottomMargin = tex.GetPixel(768, 20);
                Color topMargin = tex.GetPixel(768, 1004);
                Assert.Less(bottomMargin.r + bottomMargin.g + bottomMargin.b, 0.05f, "아래 여백은 검어야 한다");
                Assert.Less(topMargin.r + topMargin.g + topMargin.b, 0.05f, "위 여백은 검어야 한다");
                // Unity의 y=0은 아래쪽이다. 원본의 위쪽(빨강)이 위, 아래쪽(파랑)이 아래에 남아야 한다.
                Color upper = tex.GetPixel(768, 700);
                Color lower = tex.GetPixel(768, 320);
                Assert.Greater(upper.r, 0.8f, $"위쪽은 빨강이어야 한다: {upper}");
                Assert.Less(upper.b, 0.2f, $"위쪽에 파랑이 섞이면 뒤집힌 것이다: {upper}");
                Assert.Greater(lower.b, 0.8f, $"아래쪽은 파랑이어야 한다: {lower}");
                Assert.Less(lower.r, 0.2f, $"아래쪽에 빨강이 섞이면 뒤집힌 것이다: {lower}");
            }
            finally
            {
                UnityEngine.Object.DestroyImmediate(tex);
            }

            foreach (var sample in new[] { (20, 40, 1024, 1536), (32, 32, 1472, 1472) })
            {
                byte[] framed = ReferenceArt.Frame(MakeSplitPng(sample.Item1, sample.Item2, Color.red, Color.blue), new AiSettings());
                Assert.IsNotNull(framed);
                var sizeTex = new Texture2D(2, 2);
                try
                {
                    Assert.IsTrue(sizeTex.LoadImage(framed));
                    Assert.AreEqual(sample.Item3, sizeTex.width);
                    Assert.AreEqual(sample.Item4, sizeTex.height);
                }
                finally
                {
                    UnityEngine.Object.DestroyImmediate(sizeTex);
                }
            }

            Assert.IsNull(ReferenceArt.Frame(new byte[] { 1, 2, 3 }, new AiSettings()));
        }

        [UnityTest]
        public IEnumerator ForgeReferenceUiSendsSelectedArtWithSlidersAndResets()
        {
            var server = new FakeReferenceServer();
            BattleScreen.AiHandler = server;
            var store = new CollectionStore(_saveFolder);
            store.Save(new CollectionSave
            {
                Cards = new List<Card>
                {
                    TestUnit("other-art", "다른 카드", "common", 2, 6, 1, 12),
                    TestUnit("evo-art", "푸른 늑대왕", "rare", 4, 14, 5, 26),
                },
                Deck = new List<string>(),
            });
            store.SaveArt("other-art", MakeSplitPng(32, 32, Color.green, Color.yellow));
            store.SaveArt("evo-art", MakeSplitPng(40, 20, Color.red, Color.blue));
            new AiSettingsStore(_saveFolder).Save(new AiSettings { NovelAiKey = "test-key", NovelAiModel = NovelAiClient.DefaultModel });
            yield return OpenScene();

            Click("forgeButton");
            var refToggle = _root.Q<Toggle>("forgeRefToggle");
            Assert.IsFalse(refToggle.value);
            Assert.IsTrue(_root.Q("forgeRefBody").ClassListContains("hidden"));

            Click("evolveOption_evo-art");
            Click("planButton");
            yield return WaitUntil(() => !_root.Q("forgeResult").ClassListContains("hidden") && _root.Q("drawButton").enabledSelf);

            Assert.IsFalse(refToggle.value);
            Assert.IsTrue(refToggle.enabledSelf);
            var sourceChoice = _root.Q<DropdownField>("forgeRefSourceChoice");
            StringAssert.Contains("푸른 늑대왕", sourceChoice.choices[0]);
            var kindChoice = _root.Q<DropdownField>("forgeRefKindChoice");
            CollectionAssert.AreEqual(ArtReference.KindsFor(new AiSettings()).Select(k => k.Label).ToList(), kindChoice.choices);
            Assert.AreEqual("인물", kindChoice.choices[kindChoice.index]);
            var strength = _root.Q<Slider>("forgeRefStrength");
            var fidelity = _root.Q<Slider>("forgeRefFidelity");
            Assert.AreEqual(1f, strength.value, 0.001f);
            Assert.AreEqual(1f, fidelity.value, 0.001f);
            StringAssert.DoesNotContain("Anlas", _root.Q<Label>("drawCost").text);

            refToggle.value = true;
            Assert.IsFalse(_root.Q("forgeRefBody").ClassListContains("hidden"));
            string costText = _root.Q<Label>("drawCost").text;
            StringAssert.Contains($"{ArtReference.Anlas} Anlas", costText);
            StringAssert.Contains("Opus", costText);

            kindChoice.index = ArtReference.KindsFor(new AiSettings()).ToList().FindIndex(k => k.Key == "style");
            strength.value = 0.75f;
            fidelity.value = 0.8f;
            Click("drawButton");
            yield return WaitUntil(() => _root.Q("drawButton").enabledSelf);

            Assert.AreEqual(1, server.ArtCalls);
            StringAssert.Contains("\"director_reference_images\"", server.LastArtBody);
            StringAssert.Contains("\"base_caption\":\"style\"", server.LastArtBody);
            StringAssert.Contains("\"director_reference_strength_values\":[0.75]", server.LastArtBody);
            StringAssert.Contains("\"director_reference_secondary_strength_values\":[0.2]", server.LastArtBody);
            Assert.IsTrue(_root.Q<DropdownField>("forgeRefSourceChoice").choices.Contains("방금 그린 그림"));

            int plansBefore = server.PlanCalls;
            Click("planButton");
            yield return WaitUntil(() => server.PlanCalls > plansBefore && _root.Q("drawButton").enabledSelf);
            Assert.IsFalse(refToggle.value, "다시 기획하면 레퍼런스가 꺼져야 한다");
            Assert.IsTrue(_root.Q("forgeRefBody").ClassListContains("hidden"));
            Assert.AreEqual(1f, strength.value, 0.001f);
            Assert.AreEqual(1f, fidelity.value, 0.001f);
            StringAssert.DoesNotContain("Anlas", _root.Q<Label>("drawCost").text);

            refToggle.value = true;
            Click("saveForgedButton");
            Assert.IsFalse(refToggle.value, "저장하면 레퍼런스가 꺼져야 한다");
            StringAssert.DoesNotContain("Anlas", _root.Q<Label>("drawCost").text);
        }

        [Test]
        public void ReferenceArtFillsTheCanvasOfFiveAndCutsTheMiddle()
        {
            // 40:10은 2048×512에 딱 맞고, 30:29는 정사각형을 채우며 옆이 조금 잘린다.
            foreach (var sample in new[] { (40, 10, 2048, 512), (30, 29, 1024, 1024) })
            {
                byte[] framed = ReferenceArt.Frame(MakeSplitPng(sample.Item1, sample.Item2, Color.red, Color.blue),
                    new AiSettings { NovelAiModel = "nai-diffusion-5-full" });
                var tex = new Texture2D(2, 2);
                try
                {
                    Assert.IsTrue(tex.LoadImage(framed));
                    Assert.AreEqual((sample.Item3, sample.Item4), (tex.width, tex.height));
                    foreach (int x in new[] { 2, tex.width - 3 })
                    {
                        Assert.Greater(tex.GetPixel(x, tex.height - 3).r, 0.8f, "검은 여백 없이 위쪽이 빨강이어야 한다");
                        Assert.Greater(tex.GetPixel(x, 2).b, 0.8f, "검은 여백 없이 아래쪽이 파랑이어야 한다");
                    }
                }
                finally
                {
                    UnityEngine.Object.DestroyImmediate(tex);
                }
            }
        }

        [UnityTest]
        public IEnumerator ForgeReferenceControlsFollowTheModel()
        {
            var server = new FakeReferenceServer();
            BattleScreen.AiHandler = server;
            var store = new CollectionStore(_saveFolder);
            store.Save(new CollectionSave
            {
                Cards = new List<Card> { TestUnit("ref-art", "따를 카드", "common", 2, 6, 1, 12) },
                Deck = new List<string>(),
            });
            store.SaveArt("ref-art", MakeSplitPng(32, 32, Color.green, Color.yellow));
            new AiSettingsStore(_saveFolder).Save(new AiSettings { NovelAiKey = "test-key", NovelAiModel = "nai-diffusion-5-full" });
            yield return OpenScene();

            Click("forgeButton");
            Click("planButton");
            yield return WaitUntil(() => !_root.Q("forgeResult").ClassListContains("hidden") && _root.Q("drawButton").enabledSelf);

            var refToggle = _root.Q<Toggle>("forgeRefToggle");
            var strength = _root.Q<Slider>("forgeRefStrength");
            var outfit = _root.Q<Toggle>("forgeRefOutfit");
            var fidelityRow = _root.Q("forgeRefFidelityRow");
            refToggle.value = true;
            var kind = _root.Q<DropdownField>("forgeRefKindChoice");
            CollectionAssert.Contains(kind.choices, "의상");
            Assert.AreEqual(5f, strength.highValue, 0.001f);
            Assert.IsTrue(fidelityRow.ClassListContains("hidden"), "5에는 엄격함이 없다");
            Assert.IsFalse(outfit.ClassListContains("hidden"));
            Assert.IsFalse(outfit.value);

            kind.value = "인물과 그림체";
            yield return null;
            Assert.IsTrue(outfit.value, "인물과 그림체는 같은 옷이 켜진 채로 시작한다");
            kind.value = "의상";
            yield return null;
            Assert.IsTrue(outfit.ClassListContains("hidden"));
            kind.value = "인물";
            yield return null;
            Assert.IsFalse(outfit.value);
            outfit.value = true;
            strength.value = 2.5f;
            Click("drawButton");
            yield return WaitUntil(() => _root.Q("drawButton").enabledSelf);
            Assert.AreEqual(1, server.ArtCalls);
            StringAssert.Contains("\"base_caption\":\"character_mainoutfit\"", server.LastArtBody);
            StringAssert.Contains("\"director_reference_strength_values\":[2.5]", server.LastArtBody);
            StringAssert.Contains("\"director_reference_secondary_strength_values\":[0.0]", server.LastArtBody);

            // 4.5로 바꾸면 5에만 있는 것이 사라진다.
            kind.value = "의상";
            yield return null;
            Click("openSettingsButton");
            _root.Q<TextField>("novelAiModel").value = "nai-diffusion-4-5-full";
            Click("saveSettingsButton");
            yield return null;
            kind = _root.Q<DropdownField>("forgeRefKindChoice");
            CollectionAssert.DoesNotContain(kind.choices, "의상");
            Assert.AreEqual("인물", kind.value);
            Assert.AreEqual(1f, strength.highValue, 0.001f);
            Assert.AreEqual(1f, strength.value, 0.001f);
            Assert.IsFalse(fidelityRow.ClassListContains("hidden"));
            Assert.IsTrue(outfit.ClassListContains("hidden"));
        }

        [UnityTest]
        public IEnumerator ForgeReferenceBlocksUnsupportedModelAndBrokenImage()
        {
            var server = new FakeReferenceServer();
            BattleScreen.AiHandler = server;
            var store = new CollectionStore(_saveFolder);
            store.Save(new CollectionSave
            {
                Cards = new List<Card> { TestUnit("bad-art", "깨진 카드", "common", 2, 6, 1, 12) },
                Deck = new List<string>(),
            });
            store.SaveArt("bad-art", new byte[] { 1, 2, 3 });
            new AiSettingsStore(_saveFolder).Save(new AiSettings { NovelAiKey = "test-key", NovelAiModel = "nai-diffusion-4-full" });
            yield return OpenScene();

            Click("forgeButton");
            Click("planButton");
            yield return WaitUntil(() => !_root.Q("forgeResult").ClassListContains("hidden") && _root.Q("drawButton").enabledSelf);

            var refToggle = _root.Q<Toggle>("forgeRefToggle");
            var warning = _root.Q<Label>("forgeRefWarning");
            Assert.IsFalse(refToggle.enabledSelf);
            Assert.IsFalse(warning.ClassListContains("hidden"));
            StringAssert.Contains("4.5", warning.text);

            Click("openSettingsButton");
            _root.Q<TextField>("novelAiModel").value = "nai-diffusion-4-5-full";
            Click("saveSettingsButton");

            Assert.IsTrue(warning.ClassListContains("hidden"));
            Assert.IsTrue(refToggle.enabledSelf);
            refToggle.value = true;
            Click("drawButton");
            yield return WaitUntil(() => _root.Q("drawButton").enabledSelf);

            Assert.AreEqual(0, server.ArtCalls);
            StringAssert.Contains("읽지 못했습니다", _root.Q<Label>("forgeStatus").text);
        }

        private static byte[] MakeSplitPng(int width, int height, Color32 top, Color32 bottom)
        {
            var texture = new Texture2D(width, height, TextureFormat.RGBA32, false);
            try
            {
                var pixels = new Color32[width * height];
                int split = height / 2;
                for (int y = 0; y < height; y++)
                    for (int x = 0; x < width; x++)
                        pixels[y * width + x] = y >= split ? top : bottom;
                texture.SetPixels32(pixels);
                texture.Apply();
                return texture.EncodeToPNG();
            }
            finally
            {
                UnityEngine.Object.DestroyImmediate(texture);
            }
        }

        [UnityTest]
        public IEnumerator NewRaceFieldOnlyShowsForUnitsAndPersistsCreatedRace()
        {
            const string lavaJson = "{\"name\":\"용암 투사\",\"element\":\"fire\",\"visualSeeds\":\"molten brute\",\"place\":\"volcano\",\"pose\":\"full body\","
                + "\"attack\":12,\"defense\":5,\"hp\":24,\"newRace\":{\"key\":\"magma_kin\",\"name\":\"용암족\",\"tags\":[\"molten skin\",\"lava cracks\"]},"
                + "\"skill\":{\"name\":\"분출\",\"damage\":14}}";
            var server = new FakeCustomServer(lavaJson);
            BattleScreen.AiHandler = server;
            yield return OpenScene();

            Click("forgeButton");
            var newRace = _root.Q<TextField>("forgeNewRace");
            Assert.IsFalse(newRace.ClassListContains("hidden"));
            Assert.AreEqual(Races.MaxNameLength, newRace.maxLength);

            var typeChoice = _root.Q("forgeOptions").Q<DropdownField>();
            foreach (string nonUnit in new[] { "주문", "함정", "건축물" })
            {
                typeChoice.index = typeChoice.choices.IndexOf(nonUnit);
                Assert.IsTrue(newRace.ClassListContains("hidden"), $"{nonUnit}에서는 새 종족 칸이 숨겨져야 한다");
            }
            typeChoice.index = typeChoice.choices.IndexOf("소환수");
            Assert.IsFalse(newRace.ClassListContains("hidden"));

            newRace.value = "용암족";
            Click("planButton");
            yield return WaitUntil(() => !_root.Q("forgeResult").ClassListContains("hidden") && _root.Q("saveForgedButton").enabledSelf);
            StringAssert.Contains("newRace", server.LastChatRequest);
            StringAssert.Contains("용암족", server.LastChatRequest);
            StringAssert.Contains("새 종족 [용암족]", _root.Q<Label>("forgeNotes").text);

            Click("saveForgedButton");
            Assert.AreEqual("", newRace.value, "저장 뒤에는 새 종족 칸이 비워져야 한다");

            var saved = new CollectionStore(_saveFolder).Load(out _);
            Assert.AreEqual("용암족", saved.Races.Single().Name);
            CollectionAssert.AreEqual(new[] { "molten skin", "lava cracks" }, saved.Races.Single().ArtTags);
        }

        [UnityTest]
        public IEnumerator OverBudgetCardShowsDustCostBlocksSaveWhenShortAndSpendsDustWhenAffordable()
        {
            const string greedyJson = "{\"name\":\"탐욕의 창\",\"element\":\"fire\",\"visualSeeds\":\"spear\","
                + "\"skill\":{\"name\":\"꿰뚫기\",\"damage\":22,\"targetScope\":\"all\",\"drawCards\":2,\"shield\":14,\"pierceShield\":true}}";
            BattleScreen.AiHandler = new FakeCustomServer(greedyJson);
            yield return OpenScene();

            Click("forgeButton");
            var toggle = _root.Q<Toggle>("forgeOverBudget");
            Assert.IsFalse(toggle.value, "예산 넘기기는 꺼진 채로 시작해야 한다");
            StringAssert.Contains("대전에서는 예산에 맞춰 줄어듭니다", _root.Q<Label>("forgeOverBudgetNote").text);
            Assert.AreEqual("보유 가루 0", _root.Q<Label>("forgeDust").text);

            var filters = _root.Q("forgeOptions").Query<DropdownField>().ToList();
            filters[0].index = filters[0].choices.IndexOf("주문");
            filters[2].index = filters[2].choices.IndexOf("에픽");
            filters[3].index = filters[3].choices.IndexOf("1");
            toggle.value = true;

            Click("planButton");
            yield return WaitUntil(() => !_root.Q("forgeResult").ClassListContains("hidden") && _root.Q("planButton").enabledSelf);

            var drawDust = _root.Q<Label>("forgeDrawDust");
            var saveDust = _root.Q<Label>("forgeSaveDust");
            Assert.IsFalse(drawDust.ClassListContains("hidden"));
            Assert.IsFalse(saveDust.ClassListContains("hidden"));
            Assert.IsTrue(drawDust.ClassListContains("is-short"));
            Assert.IsTrue(saveDust.ClassListContains("is-short"));
            StringAssert.Contains("가루가 모자랍니다", drawDust.text);
            StringAssert.Contains("가루가 모자랍니다", saveDust.text);
            StringAssert.Contains("크레딧", drawDust.text);
            Assert.IsFalse(_root.Q<Button>("saveForgedButton").enabledSelf, "가루가 모자라면 저장 버튼을 막아야 한다");

            // 비활성 버튼이라 클릭이 무시되고, 카드와 부족 안내는 화면에 그대로 남는다.
            Click("saveForgedButton");
            Assert.IsFalse(_root.Q("forgeResult").ClassListContains("hidden"), "가루가 모자라면 카드가 화면에 남아야 한다");
            StringAssert.Contains("가루가 모자랍니다", saveDust.text);
            Assert.IsNull(new CollectionStore(_saveFolder).Load(out _), "가루가 모자라면 저장 파일이 생기지 않아야 한다");

            // 가루가 넉넉하면 저장되며 가루가 줄고 값이 표시된다.
            const int startDust = 500;
            new CollectionStore(_saveFolder).Save(new CollectionSave { Dust = startDust });
            yield return OpenScene();

            Click("forgeButton");
            Assert.AreEqual($"보유 가루 {startDust}", _root.Q<Label>("forgeDust").text);
            filters = _root.Q("forgeOptions").Query<DropdownField>().ToList();
            filters[0].index = filters[0].choices.IndexOf("주문");
            filters[2].index = filters[2].choices.IndexOf("에픽");
            filters[3].index = filters[3].choices.IndexOf("1");
            _root.Q<Toggle>("forgeOverBudget").value = true;

            Click("planButton");
            yield return WaitUntil(() => !_root.Q("forgeResult").ClassListContains("hidden") && _root.Q("planButton").enabledSelf);
            Assert.IsTrue(_root.Q<Button>("saveForgedButton").enabledSelf);
            Assert.IsFalse(_root.Q<Label>("forgeSaveDust").ClassListContains("is-short"));
            StringAssert.Contains(startDust.ToString(), _root.Q<Label>("forgeDrawDust").text);

            yield return null;
            AssertFitsViewport(_root.Q("forgeResult"));

            Click("saveForgedButton");
            Assert.IsFalse(_root.Q<Toggle>("forgeOverBudget").value, "저장 뒤에는 예산 넘기기가 다시 꺼져야 한다");
            var after = new CollectionStore(_saveFolder).Load(out _);
            var savedCard = after.Cards.Single(c => c.Name == "탐욕의 창");
            int price = Dust.PriceOf(savedCard);
            Assert.Greater(price, 0);
            Assert.AreEqual(startDust - price, after.Dust);
            StringAssert.Contains($"가루 {price}개를 냈습니다", _root.Q<Label>("forgeStatus").text);
            Assert.AreEqual($"보유 가루 {startDust - price}", _root.Q<Label>("forgeDust").text);

            Click("closeForgeButton");
            Click("collectionButton");
            Assert.AreEqual($"보유 가루 {startDust - price}", _root.Q<Label>("collectionDust").text);
        }

        [UnityTest]
        public IEnumerator BoosterPackPreselectsMaxOwnedCardAndTurnsItIntoDust()
        {
            // 어느 종류와 속성으로 뽑혀도 이름이 바뀌지 않고, 카드군 없는 카드만 뽑아 100% 같은 이름으로 맞춘다.
            const string cardName = "별빛의 기록";
            var maxed = TestUnit("max-owned-dust", cardName, "rare", 2, 6, 2, 14);
            maxed.Copies = CardCollection.MaxCopies;
            new CollectionStore(_saveFolder).Save(new CollectionSave { Cards = new List<Card> { maxed } });

            string sameNameJson = "{\"name\":\"" + cardName + "\",\"element\":\"fire\",\"visualSeeds\":\"hero\","
                + "\"attack\":8,\"hp\":16,\"skill\":{\"damage\":8}}";
            BattleScreen.AiHandler = new FakeCustomServer(sameNameJson);
            yield return OpenScene();

            Click("boosterButton");
            Assert.AreEqual("보유 가루 0", _root.Q<Label>("boosterDust").text);
            Click("theme_archetype_focus");
            var focusChoice = _root.Q("boosterFocus").Q<DropdownField>();
            focusChoice.index = focusChoice.choices.IndexOf("카드군 없는 카드만");

            Click("boosterOpenButton");
            yield return WaitUntil(() => _root.Q<Button>("boosterOpenButton").text == "개봉 완료");

            int dustSlot = Enumerable.Range(0, CardPack.Size)
                .First(i => _root.Q($"packSlot_{i}").Q(className: "pack-badge--dust") != null);
            Assert.IsTrue(_root.Q($"packSlot_{dustSlot}").ClassListContains("is-picked-slot"), "이미 3장 가진 카드도 처음부터 골라 둬야 한다");

            // 그 카드가 보이게 눌러 상세 설명의 가루 안내를 확인한다 (토글되므로 두 번 누른다).
            Click(_root.Q($"packSlot_{dustSlot}").Q<Button>($"packPick_{dustSlot}"));
            Click(_root.Q($"packSlot_{dustSlot}").Q<Button>($"packPick_{dustSlot}"));
            int expectedDust = Dust.ValueOf(maxed.Rarity);
            StringAssert.Contains($"가루 {expectedDust}", _root.Q<Label>("boosterNotes").text);

            for (int i = 0; i < CardPack.Size; i++)
                if (i != dustSlot) Click($"packPick_{i}");
            Assert.AreEqual("고른 1장 보관함에 저장", _root.Q<Button>("boosterKeepButton").text);
            Click("boosterKeepButton");

            StringAssert.Contains($"가루 {expectedDust}", _root.Q<Label>("boosterStatus").text);
            Assert.AreEqual($"보유 가루 {expectedDust}", _root.Q<Label>("boosterDust").text);
            Assert.AreEqual(expectedDust, new CollectionStore(_saveFolder).Load(out _).Dust);
        }

        [UnityTest]
        public IEnumerator LedgerModalShowsSortedEntriesWithoutRichTextRemovesEntryAndFitsViewport()
        {
            var store = new CollectionStore(_saveFolder);
            var ledger = new EffectLedger();
            var now = new DateTime(2026, 12, 29, 6, 0, 0, DateTimeKind.Utc);
            ledger.Record(new EffectIdea { Name = "rareIdea", Note = "적은 요청", Source = EffectIdea.Proposed }, "카드A", now);
            ledger.Record(new EffectIdea { Name = "<color=red><b>steal</b></color>", Note = "<i>상대 카드 훔치기</i>", Source = EffectIdea.Proposed }, "<b>도둑</b>", now);
            ledger.Record(new EffectIdea { Name = "<color=red><b>steal</b></color>", Note = "두 번째", Source = EffectIdea.UnknownField, Value = "2" }, "카드B", now.AddMinutes(1));
            store.SaveLedger(ledger);
            yield return OpenScene();

            Click("forgeButton");
            Click("openLedgerButton");
            var panel = _root.Q("ledgerPanel");
            Assert.IsFalse(panel.ClassListContains("hidden"));
            Assert.AreEqual("총 2건", _root.Q<Label>("ledgerSummary").text);

            var rows = _root.Q("ledgerList").Query(className: "ledger-row").ToList();
            Assert.AreEqual(2, rows.Count);
            var topName = rows[0].Q<Label>(className: "ledger-row__name");
            Assert.AreEqual("<color=red><b>steal</b></color>", topName.text);
            Assert.IsFalse(topName.enableRichText, "AI가 쓴 이름은 리치 텍스트를 꺼야 한다");
            Assert.AreEqual("2회", rows[0].Q<Label>(className: "ledger-row__count").text);
            var firstSample = rows[0].Q<Label>(className: "ledger-row__sample");
            StringAssert.Contains("<b>도둑</b>", firstSample.text);
            StringAssert.Contains("<i>상대 카드 훔치기</i>", firstSample.text);
            Assert.IsFalse(firstSample.enableRichText, "AI가 쓴 설명은 리치 텍스트를 꺼야 한다");
            Assert.AreEqual("rareIdea", rows[1].Q<Label>(className: "ledger-row__name").text);

            yield return null;
            AssertFitsViewport(panel.Q(className: "ledger__panel"));
            AssertFitsViewport(_root.Q("forgeForm"));

            Click(rows[0].Q<Button>(className: "ledger-row__remove"));
            Assert.AreEqual("총 1건", _root.Q<Label>("ledgerSummary").text);
            Assert.AreEqual("rareidea", store.LoadLedger().Entries.Single().Key);

            Click("closeLedgerButton");
            Assert.IsTrue(panel.ClassListContains("hidden"));
        }

        private void AssertFitsViewport(VisualElement element)
        {
            var view = _root.worldBound;
            var box = element.worldBound;
            Assert.Greater(box.width, 100f, $"{element.name} 폭이 너무 작다");
            Assert.Greater(box.height, 100f, $"{element.name} 높이가 너무 작다");
            Assert.GreaterOrEqual(box.xMin, view.xMin - 1f, $"{element.name} 왼쪽이 화면 밖이다 ({box} / {view})");
            Assert.GreaterOrEqual(box.yMin, view.yMin - 1f, $"{element.name} 위쪽이 화면 밖이다 ({box} / {view})");
            Assert.LessOrEqual(box.xMax, view.xMax + 1f, $"{element.name} 오른쪽이 화면 밖이다 ({box} / {view})");
            Assert.LessOrEqual(box.yMax, view.yMax + 1f, $"{element.name} 아래쪽이 화면 밖이다 ({box} / {view})");
        }

        [UnityTest]
        public IEnumerator KeywordWindowOpensAcrossScreensAndSwitchesKeywords()
        {
            var server = new FakePackServer();
            BattleScreen.AiHandler = server;
            yield return OpenScene();

            var panel = _root.Q("keywordPanel");
            Assert.IsTrue(panel.ClassListContains("hidden"));

            // 전투: 카드 우클릭, 항목 전환, 닫기 버튼, 설명 칸 버튼, Esc, 바탕 클릭
            _screen.StartBattle(0, 7);
            yield return null;
            Assert.AreEqual(0, CardText.Keywords(_screen.Battle.Me).Count);
            RightClick(_root.Q("playerPanel"));
            Assert.IsTrue(panel.ClassListContains("hidden"), "표시할 키워드가 없으면 본체 창이 열리지 않아야 한다");

            _screen.Battle.Me.SetShield(12);
            RightClick(_root.Q("playerPanel"));
            Assert.IsFalse(panel.ClassListContains("hidden"));
            StringAssert.Contains("방어막", _root.Q<Label>("keywordName").text);
            Click("closeKeywordButton");
            Assert.IsTrue(panel.ClassListContains("hidden"));

            var firstHandCard = _root.Q("hand")[0];
            RightClick(firstHandCard);
            Assert.IsFalse(panel.ClassListContains("hidden"));
            var items = _root.Q("keywordList").Query<Button>().ToList();
            Assert.GreaterOrEqual(items.Count, 2);
            Assert.IsTrue(items[0].ClassListContains("is-chosen"));
            string firstName = _root.Q<Label>("keywordName").text;
            Click(items[1]);
            Assert.IsFalse(items[0].ClassListContains("is-chosen"));
            Assert.IsTrue(items[1].ClassListContains("is-chosen"));
            Assert.AreNotEqual(firstName, _root.Q<Label>("keywordName").text);
            Assert.AreSame(_root.Q("screen"), _root.focusController.focusedElement, "포커스가 화면에 있어야 Esc가 온다");

            // Esc 닫기
            SendEscape(_root.Q("screen"));
            Assert.IsTrue(panel.ClassListContains("hidden"));

            // 설명 칸 버튼으로 열기 + 창 밖 클릭으로 닫기
            Hover(firstHandCard);
            Click(_root.Q("detail").Q<Button>("detailKeywordButton"));
            Assert.IsFalse(panel.ClassListContains("hidden"));
            using (var click = ClickEvent.GetPooled())
            {
                click.target = panel;
                panel.SendEvent(click);
            }
            Assert.IsTrue(panel.ClassListContains("hidden"));

            // 보관함: 타일 우클릭과 설명 칸 버튼
            Click("leaveButton");
            Click("collectionButton");
            var firstTile = _root.Q("cardGrid").Q(className: "tile");
            RightClick(firstTile);
            Assert.IsFalse(panel.ClassListContains("hidden"));
            Click("closeKeywordButton");
            Hover(firstTile);
            Click(_root.Q("cardDetail").Q<Button>("detailKeywordButton"));
            Assert.IsFalse(panel.ClassListContains("hidden"));
            Click("closeKeywordButton");

            // 카드 연성: 미리보기 카드 우클릭
            Click("closeCollectionButton");
            Click("forgeButton");
            Click("planButton");
            yield return WaitUntil(() => !_root.Q("forgeResult").ClassListContains("hidden") && _root.Q("saveForgedButton").enabledSelf);
            RightClick(_root.Q("forgeCard")[0]);
            Assert.IsFalse(panel.ClassListContains("hidden"));
            Click("closeKeywordButton");

            // 카드팩: 엎어진 칸에서는 안 열리고, 열린 뒤에는 열린다.
            Click("closeForgeButton");
            Click("boosterButton");
            RightClick(_root.Q("packSlot_0").Q(className: "pack-slot__stage"));
            Assert.IsTrue(panel.ClassListContains("hidden"), "아직 열리지 않은 팩 카드에서는 열리지 않아야 한다");
            Click("boosterOpenButton");
            yield return WaitUntil(() => _root.Q<Button>("boosterOpenButton").text == "개봉 완료");
            RightClick(_root.Q("packSlot_0").Q(className: "pack-slot__stage"));
            Assert.IsFalse(panel.ClassListContains("hidden"));
            Click("closeKeywordButton");
        }

        [UnityTest]
        public IEnumerator KeywordWindowPreservesSelectionBlocksHiddenInfoAndFitsScreen()
        {
            var longArchetype = new Archetype
            {
                Id = "arch-long", Name = "긴 설명 카드군", Concept = "테스트용",
                Combos = new List<ArchetypeCombo>
                {
                    new ArchetypeCombo { Trigger = "always", Action = "damage", Scaling = "flat" },
                    new ArchetypeCombo { Trigger = "always", Action = "shield", Scaling = "flat" },
                    new ArchetypeCombo { Trigger = "always", Action = "heal", Scaling = "flat" },
                    new ArchetypeCombo { Trigger = "always", Action = "draw", Scaling = "flat" },
                },
            };
            var spell = new Card
            {
                Id = "target-spell", Name = "조준 화살", CardType = CardTypes.Spell, Element = "fire", Rarity = "common",
                Cost = 1, Copies = 3, ThemeId = longArchetype.Id,
                Skill = new Skill { Damage = 10, DamageTarget = "any", TargetSide = "foe", TargetScope = "single" },
            };
            var foeTrap = new Card
            {
                Id = "hidden-trap", Name = "비밀 덫", CardType = CardTypes.Trap, Element = "dark", Rarity = "rare",
                Cost = 2, Copies = 1, Skill = new Skill { TrapTrigger = "foePlaysUnit", Damage = 12 },
            };
            new CollectionStore(_saveFolder).Save(new CollectionSave
            {
                Archetypes = new List<Archetype> { longArchetype },
                Cards = new List<Card> { spell },
                Deck = new List<string> { spell.Id, spell.Id, spell.Id, spell.Id },
            });
            yield return OpenScene();

            _screen.StartBattle(0, 7);
            yield return null;

            // 숨은 정보(상대 손패, 엎어 둔 함정)에서는 열리지 않는다.
            var panel = _root.Q("keywordPanel");
            _screen.Battle.Foe.Traps.Add(foeTrap);
            _screen.OpenCardKeywords(foeTrap, null);
            Assert.IsTrue(panel.ClassListContains("hidden"), "상대의 엎어 둔 함정에서는 열리지 않아야 한다");
            _screen.OpenCardKeywords(_screen.Battle.Foe.Hand[0], null);
            Assert.IsTrue(panel.ClassListContains("hidden"), "상대 손패에서는 열리지 않아야 한다");
            _screen.Battle.Foe.SetShield(0);
            Assert.AreEqual(0, CardText.Keywords(_screen.Battle.Foe).Count);
            RightClick(_root.Q("bossPanel"));
            Assert.IsTrue(panel.ClassListContains("hidden"), "본체에 표시된 상태가 없으면 함정이 있어도 열리지 않아야 한다");

            // 대상 선택 중에 열고 닫아도 선택이 풀리지 않는다.
            var handCard = _root.Q("hand")[0];
            using (var click = ClickEvent.GetPooled())
            {
                click.target = handCard;
                handCard.SendEvent(click);
            }
            Assert.IsFalse(_root.Q("cancelButton").ClassListContains("hidden"), "대상 선택 모드가 켜져야 한다");
            string promptBefore = _root.Q<Label>("promptLabel").text;

            RightClick(handCard);
            Assert.IsFalse(panel.ClassListContains("hidden"));
            Assert.IsFalse(_root.Q("cancelButton").ClassListContains("hidden"), "키워드 창을 열 때 선택이 풀리면 안 된다");
            Assert.AreEqual(promptBefore, _root.Q<Label>("promptLabel").text);

            // 카드군 항목(긴 설명) 선택 후 창이 화면 밖으로 넘치지 않는지 확인
            var archButton = _root.Q("keywordList").Query<Button>().ToList().First(b => b.text == longArchetype.Name);
            Click(archButton);
            yield return null;
            var screenBound = _root.Q("screen").worldBound;
            var dialogBound = _root.Q("keywordDialog").worldBound;
            Assert.GreaterOrEqual(dialogBound.xMin, screenBound.xMin - 1f);
            Assert.LessOrEqual(dialogBound.xMax, screenBound.xMax + 1f);
            Assert.GreaterOrEqual(dialogBound.yMin, screenBound.yMin - 1f);
            Assert.LessOrEqual(dialogBound.yMax, screenBound.yMax + 1f);

            SendEscape(_root.Q("screen"));
            Assert.IsTrue(panel.ClassListContains("hidden"));
            Assert.IsFalse(_root.Q("cancelButton").ClassListContains("hidden"), "Esc로 키워드 창을 닫을 때 대상 선택이 풀리면 안 된다");
            Assert.AreEqual(promptBefore, _root.Q<Label>("promptLabel").text);

            RightClick(handCard);
            using (var click = ClickEvent.GetPooled())
            {
                click.target = panel;
                panel.SendEvent(click);
            }
            Assert.IsTrue(panel.ClassListContains("hidden"));
            Assert.IsFalse(_root.Q("cancelButton").ClassListContains("hidden"), "창 밖을 눌러 닫아도 대상 선택이 풀리면 안 된다");
        }

        private static void RightClick(VisualElement element)
        {
            var evt = new Event { type = EventType.MouseDown, button = 1 };
            using (var down = PointerDownEvent.GetPooled(evt))
            {
                down.target = element;
                element.SendEvent(down);
            }
        }

        private static void SendEscape(VisualElement target)
        {
            using (var key = KeyDownEvent.GetPooled('\0', KeyCode.Escape, EventModifiers.None))
            {
                key.target = target;
                target.SendEvent(key);
            }
        }

        private static Card TestUnit(string id, string name, string rarity, int cost, int attack, int defense, int hp,
            List<string> materials = null) => new Card
        {
            Id = id, Name = name, CardType = CardTypes.Unit, Element = "fire", Rarity = rarity, Cost = cost,
            Attack = attack, Defense = defense, Hp = hp, Copies = 1, FusionMaterials = materials,
            Skill = new Skill { IsVanilla = true },
        };

        private static void Hover(VisualElement element)
        {
            using (var enter = PointerEnterEvent.GetPooled())
            {
                enter.target = element;
                element.SendEvent(enter);
            }
        }

        private static IEnumerator WaitUntil(Func<bool> done)
        {
            float deadline = Time.realtimeSinceStartup + TimeoutSeconds;
            while (!done())
            {
                Assert.Less(Time.realtimeSinceStartup, deadline, "기다리던 일이 일어나지 않았습니다.");
                yield return null;
            }
        }

        private void Click(string buttonName) => Click(_root.Q<Button>(buttonName));

        private static void Click(Button button)
        {
            using (var submit = NavigationSubmitEvent.GetPooled())
            {
                submit.target = button;
                button.SendEvent(submit);
            }
        }
    }

    /// <summary>늘 같은 카드를 답하는 서버. 진짜 AI를 부르지 않는다.</summary>
    internal sealed class FakeOllama : HttpMessageHandler
    {
        private const string Card = "{\\\"name\\\":\\\"서리 기사\\\",\\\"element\\\":\\\"water\\\",\\\"visualSeeds\\\":\\\"frost knight\\\","
            + "\\\"attack\\\":10,\\\"hp\\\":20,\\\"skill\\\":{\\\"damage\\\":10}}";

        public static string LastRequest { get; private set; }
        public static string LastChatRequest { get; private set; }

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancel)
        {
            LastRequest = request.Content == null ? "" : await request.Content.ReadAsStringAsync();
            if (request.RequestUri.AbsolutePath.Contains("chat")) LastChatRequest = LastRequest;
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent("{\"message\":{\"content\":\"" + Card + "\"},\"done_reason\":\"stop\"}"),
            };
        }
    }

    /// <summary>원하는 카드 JSON을 돌려주고 보낸 요청을 기록하는 가짜 서버.</summary>
    internal sealed class FakeCustomServer : HttpMessageHandler
    {
        private readonly string _escapedJson;

        public string LastChatRequest { get; private set; }

        public FakeCustomServer(string cardJson) =>
            _escapedJson = cardJson.Replace("\\", "\\\\").Replace("\"", "\\\"");

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancel)
        {
            string body = request.Content == null ? "" : await request.Content.ReadAsStringAsync();
            if (request.RequestUri.AbsolutePath.Contains("chat")) LastChatRequest = body;
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent("{\"message\":{\"content\":\"" + _escapedJson + "\"},\"done_reason\":\"stop\"}", Encoding.UTF8, "application/json"),
            };
        }
    }

    /// <summary>기획과 그림 요청을 주소로 가려 서로 다른 카드를 돌려주는 가짜 서버.</summary>
    internal sealed class FakePackServer : HttpMessageHandler
    {
        private static readonly string[] Names = { "잿빛 검사", "유성의 심판", "흑요석 제단", "불씨의 덫", "화염 용기사", "밤안개 술사", "재의 성소" };
        private int _planIndex;
        private readonly byte[] _artZip;

        public int PlanDelayMs { get; set; }
        public int ArtCalls { get; private set; }

        public FakePackServer()
        {
            var texture = new Texture2D(2, 2);
            byte[] png = texture.EncodeToPNG();
            UnityEngine.Object.DestroyImmediate(texture);
            using (var memory = new MemoryStream())
            {
                using (var archive = new ZipArchive(memory, ZipArchiveMode.Create, true))
                using (var entry = archive.CreateEntry("image_0.png").Open())
                    entry.Write(png, 0, png.Length);
                _artZip = memory.ToArray();
            }
        }

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancel)
        {
            string url = request.RequestUri.ToString();
            if (url.Contains("novelai"))
            {
                ArtCalls++;
                return new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent(_artZip) };
            }
            if (!url.Contains("11434"))
                throw new HttpRequestException("연결 거부");

            int delay = PlanDelayMs;
            if (delay > 0) await Task.Delay(delay, cancel);
            int call = Interlocked.Increment(ref _planIndex);
            string name = Names[(call - 1) % Names.Length];
            string card = "{\\\"name\\\":\\\"" + name + "\\\",\\\"element\\\":\\\"fire\\\",\\\"visualSeeds\\\":\\\"crimson knight\\\","
                + "\\\"attack\\\":8,\\\"hp\\\":18,\\\"skill\\\":{\\\"damage\\\":8}}";
            string response = "{\"message\":{\"content\":\"" + card + "\"},\"done_reason\":\"stop\"}";
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(response, Encoding.UTF8, "application/json"),
            };
        }
    }

    /// <summary>보스 기획과 그림 요청에만 답하는 가짜 서버. TIPO는 거절해 정해 둔 태그로 바로 넘어가게 한다.</summary>
    internal sealed class FakeBossServer : HttpMessageHandler
    {
        private const string Boss = "{\\\"name\\\":\\\"심연의 수호자\\\",\\\"title\\\":\\\"Abyssal Guardian\\\",\\\"element\\\":\\\"dark\\\",\\\"sex\\\":\\\"none\\\","
            + "\\\"dialogueOnStart\\\":\\\"여기까지 잘 왔다.\\\",\\\"dialogueLowHp\\\":\\\"더 이상 봐주지 않겠다!\\\","
            + "\\\"visualSeeds\\\":[\\\"giant shadow golem\\\",\\\"glowing purple eyes\\\"],\\\"place\\\":\\\"dark cavern\\\",\\\"pose\\\":\\\"from below\\\"}";

        private readonly byte[] _artZip;

        public int PlanDelayMs { get; set; }
        public int PlanCalls { get; private set; }
        public int ArtCalls { get; private set; }

        public FakeBossServer()
        {
            var texture = new Texture2D(2, 2);
            byte[] png = texture.EncodeToPNG();
            UnityEngine.Object.DestroyImmediate(texture);
            using (var memory = new MemoryStream())
            {
                using (var archive = new ZipArchive(memory, ZipArchiveMode.Create, true))
                using (var entry = archive.CreateEntry("image_0.png").Open())
                    entry.Write(png, 0, png.Length);
                _artZip = memory.ToArray();
            }
        }

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancel)
        {
            string url = request.RequestUri.ToString();
            if (url.Contains("novelai"))
            {
                ArtCalls++;
                return new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent(_artZip) };
            }
            if (!url.Contains("11434"))
                throw new HttpRequestException("연결 거부");

            PlanCalls++;
            int delay = PlanDelayMs;
            if (delay > 0) await Task.Delay(delay, cancel);
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent("{\"message\":{\"content\":\"" + Boss + "\"},\"done_reason\":\"stop\"}", Encoding.UTF8, "application/json"),
            };
        }
    }

    /// <summary>레퍼런스 그림 요청 본문을 기록하는 가짜 서버. 진짜 NovelAI를 부르지 않는다.</summary>
    internal sealed class FakeReferenceServer : HttpMessageHandler
    {
        private const string Card = "{\\\"name\\\":\\\"서리 기사\\\",\\\"element\\\":\\\"water\\\",\\\"visualSeeds\\\":\\\"frost knight\\\","
            + "\\\"attack\\\":10,\\\"hp\\\":20,\\\"skill\\\":{\\\"damage\\\":10}}";

        private readonly byte[] _artZip;

        public int PlanCalls { get; private set; }
        public int ArtCalls { get; private set; }
        public string LastArtBody { get; private set; }

        public FakeReferenceServer()
        {
            var texture = new Texture2D(2, 2);
            byte[] png = texture.EncodeToPNG();
            UnityEngine.Object.DestroyImmediate(texture);
            using (var memory = new MemoryStream())
            {
                using (var archive = new ZipArchive(memory, ZipArchiveMode.Create, true))
                using (var entry = archive.CreateEntry("image_0.png").Open())
                    entry.Write(png, 0, png.Length);
                _artZip = memory.ToArray();
            }
        }

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancel)
        {
            string url = request.RequestUri.ToString();
            if (url.Contains("novelai"))
            {
                ArtCalls++;
                LastArtBody = request.Content == null ? "" : await request.Content.ReadAsStringAsync();
                return new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent(_artZip) };
            }
            if (!url.Contains("11434"))
                throw new HttpRequestException("연결 거부");
            if (request.RequestUri.AbsolutePath.Contains("chat")) PlanCalls++;
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent("{\"message\":{\"content\":\"" + Card + "\"},\"done_reason\":\"stop\"}", Encoding.UTF8, "application/json"),
            };
        }
    }
}
