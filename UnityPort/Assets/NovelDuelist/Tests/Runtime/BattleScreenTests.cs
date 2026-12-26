using System.Collections;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using NovelDuelist.Core;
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
            _screen = Object.FindFirstObjectByType<BattleScreen>();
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
            StringAssert.Contains("frost knight", _root.Q<TextField>("artPrompt").value);
            Click("saveForgedButton");

            yield return OpenScene();
            Click("collectionButton");
            Assert.AreEqual(19, _root.Q<ScrollView>("cardGrid").contentContainer.childCount);
            Assert.AreEqual("눈보라 검성", _root.Q("cardGrid").Q<Label>(className: "card__name").text);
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

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancel) =>
            Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent("{\"message\":{\"content\":\"" + Card + "\"},\"done_reason\":\"stop\"}"),
            });
    }
}
