using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;
using NovelDuelist.Core;
using NovelDuelist.Data;
using NUnit.Framework;

namespace NovelDuelist.Tests
{
    /// <summary>
    /// 웹 원본이 기록한 판을 같은 시드와 같은 수로 다시 두고, 수마다 판 전체가 같은지 본다.
    /// 기록은 Tools/parity/record-games.mjs가 만든다. PARITY_GAMES로 다른 폴더를 지정할 수 있다.
    /// </summary>
    public class WebParityTests
    {
        private static IEnumerable<string> Games() =>
            Directory.GetFiles(TestPaths.Games, "game-*.json").OrderBy(p => p, StringComparer.Ordinal).Select(Path.GetFileName);

        [TearDown]
        public void DropPackRules() => StatusCatalog.Use(null);

        [TestCaseSource(nameof(Games))]
        public void ReplayMatchesWebVersion(string file)
        {
            var game = JObject.Parse(File.ReadAllText(Path.Combine(TestPaths.Games, file)));
            StatusCatalog.Use(CardJson.Parse<StatusRules>(game["rules"]?.ToString() ?? "{}"));
            var library = CardJson.ParseLibrary(game["library"].ToString());
            var byId = library.Cards.ToDictionary(c => c.Id);
            var engine = new BattleEngine(library, library.StarterDeck.Select(id => byId[id]), library.Bosses[0], (uint)game["seed"]);

            int step = 0;
            foreach (var recorded in game["steps"])
            {
                Perform(engine, recorded);
                string context = $"{file} {step}번째 수 {Summary(recorded)}\n{string.Join("\n", engine.Log.Skip(Math.Max(0, engine.Log.Count - 15)).Select(l => l.Text))}\n";
                Assert.AreEqual((string)recorded["state"], BattleState.Describe(engine), context);
                step++;
            }
        }

        private static void Perform(BattleEngine engine, JToken step)
        {
            switch ((string)step["do"])
            {
                case "play":
                    engine.PlayCard((int)step["index"], (int?)step["slot"], step["picked"].ToObject<List<string>>());
                    break;
                case "attack":
                    engine.Attack((int)step["slot"], (string)step["target"]);
                    break;
                case "activate":
                    engine.ActivateAbility((int)step["slot"]);
                    break;
                case "end":
                    foreach (var _ in engine.EndPlayerTurn()) { }
                    break;
            }
        }

        private static string Summary(JToken step) =>
            string.Join(" ", step.Children<JProperty>().Where(p => p.Name != "state").Select(p => p.ToString(Newtonsoft.Json.Formatting.None)));
    }
}
