using System.Collections.Generic;
using System.IO;
using NovelDuelist.Core;
using NovelDuelist.Data;
using NUnit.Framework;

namespace NovelDuelist.Tests
{
    public class FlavorTests
    {
        private static FlavorPack Pack() => new FlavorPack
        {
            Label = "바다 팩",
            StatusNames = new Dictionary<string, string> { ["burn"] = "햇볕" },
            Terms = new List<string[]> { new[] { "방어막", "조개껍데기" }, new[] { "방어막 관통", "조개 까기" }, new[] { "피해", "물살" } },
            Elements = new Dictionary<string, FlavorPack.Names> { ["water"] = new FlavorPack.Names { Name = "바다" } },
            Bosses = new Dictionary<string, FlavorPack.Names> { ["boss-1"] = new FlavorPack.Names { Name = "문어 대왕" } },
        };

        [TestCase("적 1체에 10 피해를 주고 방어막을 얻는다.", "적 1체에 10 물살을 주고 조개껍데기를 얻는다.")]
        [TestCase("방어막 관통", "조개 까기")]
        [TestCase("화상 3턴", "햇볕 3턴")]
        [TestCase("물 속성으로 변경, 결정타는 물론", "바다 속성으로 변경, 결정타는 물론")]
        [TestCase("[피해를 삼킨 자]에게 3 피해", "[피해를 삼킨 자]에게 3 물살")]
        [TestCase("드래곤이 방어막", "드래곤이 조개껍데기")]
        public void WordsAreSwappedWithTheRightParticle(string before, string after) => Assert.AreEqual(after, Pack().Text(before));

        [Test]
        public void DisabledOrEmptyPackChangesNothing()
        {
            var pack = Pack();
            pack.Disabled = true;
            Assert.AreEqual("방어막", pack.Text("방어막"));
            Assert.AreEqual("물", pack.ElementName("water"));
            Assert.AreEqual("방어막", FlavorPack.None.Text("방어막"));
        }

        [Test]
        public void BossIsRenamedButKeepsWhatThePackDoesNotSay()
        {
            var bosses = CardJson.ParseLibrary(File.ReadAllText(TestPaths.StarterLibrary)).Bosses;
            string line = bosses[0].DialogueOnStart;
            Pack().Rename(bosses);
            Assert.AreEqual("문어 대왕", bosses[0].Name);
            Assert.AreEqual(line, bosses[0].DialogueOnStart);
        }

        [Test]
        public void SwitchedOffPackStaysOffAfterSaving()
        {
            string folder = Path.Combine(Path.GetTempPath(), Path.GetRandomFileName());
            try
            {
                var store = new FlavorStore(folder);
                Assert.IsNull(store.Load());
                var pack = Pack();
                pack.Disabled = true;
                store.Save(pack);
                var loaded = store.Load();
                Assert.IsTrue(loaded.Disabled);
                loaded.Disabled = false;
                Assert.AreEqual("조개껍데기", loaded.Text("방어막"));
            }
            finally
            {
                Directory.Delete(folder, true);
            }
        }

        /// <summary>팩은 사람이 손으로 적는 파일이다. 빈칸이나 엉뚱한 모양이 섞여도 나머지는 써야 한다.</summary>
        [Test]
        public void MalformedEntriesAreSkipped()
        {
            var pack = CardJson.Parse<FlavorPack>(
                "{\"terms\":[[\"피해\"],null,[\"\",\"빈칸\"],[\"마나\",\"물방울\"]],\"statusNames\":{\"없는것\":\"무엇\"},\"elements\":{\"water\":null}}");
            Assert.AreEqual("피해 물방울", pack.Text("피해 마나"));
            Assert.AreEqual("물", pack.ElementName("water"));
        }

        [Test]
        public void ExportCarriesThePack()
        {
            var file = WebExport.Parse("{\"format\":\"novel-duelist-unity\",\"version\":1,\"flavor\":{\"label\":\"바다 팩\",\"terms\":[[\"마나\",\"물방울\"]]}}");
            Assert.AreEqual("물방울 3", file.Flavor.Text("마나 3"));
        }
    }
}
