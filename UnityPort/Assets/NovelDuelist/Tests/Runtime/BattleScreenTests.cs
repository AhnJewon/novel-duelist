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

        private static IEnumerator WaitUntil(Func<bool> done)
        {
            float deadline = Time.realtimeSinceStartup + TimeoutSeconds;
            while (!done())
            {
                Assert.Less(Time.realtimeSinceStartup, deadline, "기다리던 일이 일어나지 않았습니다.");
                yield return null;
            }
        }

        private void Click(string buttonName)
        {
            var button = _root.Q<Button>(buttonName);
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

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancel)
        {
            LastRequest = request.Content == null ? "" : await request.Content.ReadAsStringAsync();
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent("{\"message\":{\"content\":\"" + Card + "\"},\"done_reason\":\"stop\"}"),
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
}
