using System.Collections;
using System.IO;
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
}
