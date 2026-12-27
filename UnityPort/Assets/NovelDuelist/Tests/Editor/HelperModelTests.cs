using System;
using System.Collections.Generic;
using System.Linq;
using System.Net.Http;
using System.Threading;
using NovelDuelist.Core;
using NovelDuelist.Data;
using NUnit.Framework;

namespace NovelDuelist.Tests
{
    public class HelperModelTests
    {
        private const string Models = "{\"data\":[{\"id\":\"gemma\"},{\"id\":\"tipo\"},{\"id\":\"bge-m3\"}]}";
        private FakeAiServer _server;

        [SetUp]
        public void SetUp() => _server = new FakeAiServer();

        private static string Text(string text) => "{\"choices\":[{\"text\":\"" + text + "\"}]}";

        private ArtPlanner.Draft Write(AiSettings settings, ForgeFlavor flavor = null)
        {
            var forged = new ForgedCard
            {
                Card = new Card { CardType = CardTypes.Unit, Element = "fire", Sex = BodySex.Male }, ArtSeeds = "old knight", ArtPlace = "lighthouse", Subjects = 1,
            };
            return new ArtPlanner(new HttpClient(_server), new Random(1))
                .Write(forged, "등대지기", settings, flavor ?? ForgeFlavor.None, CancellationToken.None).GetAwaiter().GetResult();
        }

        [Test]
        public void Tipo_adds_tags_and_one_artist()
        {
            _server.Answer(Models).Answer(Text("lantern, 1girl, sketch")).Answer(Text(" 12")).Answer(Text(" some artist"));
            var draft = Write(new AiSettings());
            Assert.IsNull(draft.Problem);
            StringAssert.StartsWith("artist:some artist, 1boy, solo, old knight, lighthouse, ", draft.Prompt);
            StringAssert.Contains(", lantern, ", draft.Prompt);
            StringAssert.DoesNotContain("1girl", draft.Prompt);
            StringAssert.EndsWith(", sketch", draft.Negative);
            Assert.AreEqual("http://127.0.0.1:8080/v1/completions", _server.LastRequest.RequestUri.ToString());
            Assert.AreEqual("tipo", (string)_server.LastBody["model"]);
            StringAssert.EndsWith("lantern\nartist:", (string)_server.LastBody["prompt"]);
            StringAssert.Contains("rating: safe\n", (string)_server.LastBody["prompt"]);
        }

        [Test]
        public void A_chosen_style_does_not_ask_for_an_artist()
        {
            _server.Answer(Models).Answer(Text("lantern"));
            StringAssert.StartsWith("oil painting, ", Write(new AiSettings { ArtStyle = "oil" }).Prompt);
            Assert.AreEqual(2, _server.Requests.Count);
        }

        [TestCase("{\"data\":[{\"id\":\"gemma\"}]}")]
        [TestCase(null)]
        public void Without_tipo_the_fixed_tags_still_make_a_picture(string models)
        {
            if (models != null) _server.Answer(models);
            var draft = Write(new AiSettings { HelperUrl = "http://127.0.0.1:9000/v1/" });
            Assert.IsNotEmpty(draft.Problem);
            StringAssert.Contains("lighthouse", draft.Prompt);
            StringAssert.DoesNotContain("artist:", draft.Prompt);
            // 다른 모델에게 대신 묻지 않는다.
            Assert.AreEqual("http://127.0.0.1:9000/v1/models", _server.Requests.Single().RequestUri.ToString());
        }

        [TestCase("deep", "shark", "deep")]
        [TestCase("deep", null, "safe")]
        public void Rating_is_raised_only_for_a_pack_that_can_filter(string rating, string filtered, string sent)
        {
            _server.Answer(Models).Answer(Text("lantern"));
            var flavor = new ForgeFlavor { Rating = rating, UnsafePositive = filtered == null ? null : new List<string> { filtered } };
            Write(new AiSettings { ArtStyle = "oil" }, flavor);
            StringAssert.Contains($"rating: {sent}\n", (string)_server.LastBody["prompt"]);
        }

        // ── 비슷한 카드군 ────────────────────────────────────────

        private static Archetype Group(string id, string name, string element) =>
            new Archetype { Id = id, Name = name, Keyword = name.Split(' ')[0], Element = element, Elements = new List<string> { element } };

        private Archetype FindSimilar(params Archetype[] archetypes) => new HelperModels(new HttpClient(_server))
            .FindSimilar(null, Group(null, "한파의 마도회", "water"), "water", archetypes, CancellationToken.None).GetAwaiter().GetResult();

        // 두 번째 벡터가 첫 벡터와 이루는 코사인이 곧 유사도다.
        [TestCase(0.75, "frost")]
        [TestCase(0.70, null)]
        public void Similar_archetypes_of_the_same_element_are_one(double similarity, string expected)
        {
            string near = FormattableString.Invariant($"[{similarity},{Math.Sqrt(1 - similarity * similarity)}]");
            _server.Answer(Models).Answer("{\"data\":[{\"index\":2,\"embedding\":" + near + "},{\"index\":0,\"embedding\":[1,0]},{\"index\":1,\"embedding\":[0,1]}]}");
            var found = FindSimilar(Group("fire", "화염 마도회", "fire"), Group("sea", "심해의 수호자", "water"), Group("frost", "서리 마법결사", "water"));
            Assert.AreEqual(expected, found?.Id);
            Assert.AreEqual(3, _server.LastBody["input"].Count());
            StringAssert.DoesNotContain("화염", _server.Bodies.Last());
        }

        [Test]
        public void Nothing_is_asked_when_no_archetype_shares_the_element()
        {
            Assert.IsNull(FindSimilar(Group("fire", "화염 마도회", "fire")));
            Assert.IsEmpty(_server.Requests);
        }

        [Test]
        public void Planner_itself_can_name_the_archetype_that_is_the_same()
        {
            _server.AnswerAsOllama("{\"name\":\"한파의 마도사\",\"element\":\"water\",\"attack\":5,\"hp\":9,\"skill\":{\"damage\":5},"
                + "\"archetype\":{\"name\":\"한파의 마도회\",\"keyword\":\"한파\"},\"sameAs\":\"frost\"}");
            var settings = new AiSettings();
            settings.Account.Model = "gemma4:31b";
            var forged = new CardPlanner(new HttpClient(_server), new Random(1))
                .Forge(new ForgeRequest { Affiliation = Affiliation.New, CardType = CardTypes.Unit, Element = "water" }, settings,
                    new[] { Group("frost", "서리 마법결사", "water"), Group("fire", "화염 마도회", "fire") }, _ => { }, CancellationToken.None).GetAwaiter().GetResult();
            Assert.AreEqual("frost", forged.Archetype.Id);
            StringAssert.Contains("frost: 서리 마법결사", _server.Bodies[0]);
            StringAssert.DoesNotContain("화염 마도회", _server.Bodies[0]);
        }

        [Test]
        public void New_archetype_joins_the_similar_one_and_says_so()
        {
            _server.AnswerAsOllama("{\"name\":\"한파의 마도사\",\"element\":\"water\",\"attack\":5,\"hp\":9,\"skill\":{\"damage\":5},"
                    + "\"archetype\":{\"name\":\"한파의 마도회\",\"keyword\":\"한파\"}}")
                .Answer(Models).Answer("{\"data\":[{\"index\":0,\"embedding\":[1,0]},{\"index\":1,\"embedding\":[1,0.1]}]}");
            var request = new ForgeRequest { Affiliation = Affiliation.New, CardType = CardTypes.Unit, Element = "water" };
            var forged = new CardPlanner(new HttpClient(_server), new Random(1))
                .Forge(request, new AiSettings(), new[] { Group("frost", "서리 마법결사", "water") }, _ => { }, CancellationToken.None).GetAwaiter().GetResult();
            Assert.AreEqual("frost", forged.Archetype.Id, string.Join(" ", forged.Notes));
            Assert.IsFalse(forged.IsNewArchetype);
            Assert.AreEqual("frost", forged.Card.ThemeId);
            Assert.IsTrue(forged.Notes.Any(n => n.Contains("한파의 마도회") && n.Contains("서리 마법결사")));
        }
    }
}
