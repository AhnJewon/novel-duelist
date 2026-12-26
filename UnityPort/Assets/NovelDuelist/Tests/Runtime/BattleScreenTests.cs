using System.Collections;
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

        [UnitySetUp]
        public IEnumerator OpenBattleScene()
        {
            yield return SceneManager.LoadSceneAsync("Battle");
            _screen = Object.FindFirstObjectByType<BattleScreen>();
            _root = _screen.GetComponent<UIDocument>().rootVisualElement;
        }

        [TearDown]
        public void RestoreTime() => Time.timeScale = 1f;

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
    }
}
