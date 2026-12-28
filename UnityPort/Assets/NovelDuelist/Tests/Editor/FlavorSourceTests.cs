using System;
using System.IO;
using NovelDuelist.Core;
using NovelDuelist.Data;
using NUnit.Framework;

namespace NovelDuelist.Tests
{
    public class FlavorSourceTests
    {
        private const string PackFile = @"// 바다 팩: export default { 은 아래에 있다
/* 전투 규칙은 건드리지 않는다. */
export default {
  id: 'sea', label: '바다 팩', requiresSetting: ""seaFlavor"",
  statusNames: { burn: '햇볕', 'poison': ""해파리 독"" },   // 쉼표, 괄호 } 가 든 주석
  statusEffects: {
    tide: { name: '밀물', defaultValue: 5, bonusOnHit: true, damageTakenMultiplier: 1.3,
      badge: { tone: 'blue', label: () => '밀물, }' } }
  },
  cycles: { gestation: { payoff: { tokenName: '새끼 거북', hp: -9 } } },
  effectLabels: { damage: '물살' },
  terms: [['방어막', '조개껍데기'], ['피해', '물\'살'],],
  races: { human: { name: '선원', icon: '⚓', tags: ['sailor'], cycleRole: 'none' } },
  image: {
    rating: 'deep',
    positive: [], negative: ['desert'],
    filterPrompt(prompt) {
      const bad = this.unsafePositive.map(t => new RegExp(`(^|[^a-z])${t.replace(/[.*+?^${}()|[\]\\'""]/g, '\\$&')}`, 'i'));
      return { prompt: prompt.split(',').filter(t => { if (/['}\]]/.test(t)) return false; return !bad.some(b => b.test(t)); }), removed: [4 / 2] };
    },
    unsafePositive: ['rusty_anchor', 'shark']
  },
  llm: { conceptDirective:
      '바다 이야기로 ' +
      ""짓는다.\n"" + '\u{1F30A}' }
};
";

        private string _folder;

        [SetUp]
        public void MakeFolder()
        {
            _folder = Path.Combine(Path.GetTempPath(), Path.GetRandomFileName());
            Directory.CreateDirectory(Path.Combine(_folder, "js"));
            Directory.CreateDirectory(Path.Combine(_folder, "sea-pack"));
        }

        [TearDown]
        public void DeleteFolder()
        {
            StatusCatalog.Use(null);
            Directory.Delete(_folder, true);
        }

        private string Write(string name, string text)
        {
            string path = Path.Combine(_folder, name);
            File.WriteAllText(path, text);
            return path;
        }

        private FlavorPack Read(string text) => FlavorSource.Read(Write("pack.js", text));

        [Test]
        public void Pack_file_is_read_without_the_web()
        {
            var pack = Read(PackFile);
            Assert.AreEqual("바다 팩", pack.Label);
            Assert.AreEqual("햇볕", pack.StatusNames["burn"]);
            Assert.AreEqual("해파리 독", pack.StatusNames["poison"]);
            Assert.AreEqual("물'살", pack.Terms[1][1]);
            Assert.AreEqual(1.3, pack.Rules.StatusEffects["tide"].DamageTakenMultiplier);
            Assert.AreEqual(-9, pack.Rules.Cycles["gestation"].Payoff.Hp);
            Assert.AreEqual("바다 이야기로 짓는다.\n\U0001F30A", pack.Forge.Directive);
            Assert.AreEqual("선원", pack.Forge.Races["human"].Name);
            Assert.AreEqual("sea", pack.Forge.Filter("sea, rusty anchor, shark", out var removed));
            CollectionAssert.AreEqual(new[] { "rusty anchor", "shark" }, removed);
        }

        [Test]
        public void Loader_file_leads_to_the_pack_and_is_found_from_inside_the_repository()
        {
            Write(Path.Combine("sea-pack", "pack.js"), PackFile);
            string loader = Write(Path.Combine("js", "flavor.local.js"), "export { default } from '../sea-pack/pack.js';\n");
            string game = Path.Combine(_folder, "Builds", "Windows");
            Directory.CreateDirectory(game);

            Assert.AreEqual(loader, FlavorSource.Find(game));
            Assert.AreEqual("바다 팩", FlavorSource.Read(loader).Label);
            Assert.AreEqual("바다 팩", FlavorSource.Read(Path.Combine(_folder, "sea-pack")).Label);
        }

        [TestCase("{ \"cards\": [] }", "플레이버 팩 파일이 아닙니다")]
        [TestCase("// export default {}", "플레이버 팩 파일이 아닙니다")]
        [TestCase("export const pack = {};", "플레이버 팩 파일이 아닙니다")]
        [TestCase("export default {\n  image: { unsafePositive: [...WORDS, 'shark'] }\n};", "2번째 줄")]
        [TestCase("export default {\n\n  label: NAME };", "3번째 줄")]
        [TestCase("export default { label: 'a", "따옴표")]
        [TestCase("export default { label: 'a' ", "쉼표")]
        [TestCase("export default { image: { filter() { return '}'; ", "괄호")]
        [TestCase("export default { statusNames: ['a'] };", "statusNames")]
        public void Unreadable_pack_says_where(string text, string reason) =>
            StringAssert.Contains(reason, Assert.Throws<FormatException>(() => Read(text)).Message);

        [Test]
        public void Changed_pack_is_read_again_and_stays_off_if_it_was_off()
        {
            var store = new FlavorStore(Path.Combine(_folder, "save"));
            var pack = Read(PackFile);
            pack.Disabled = true;
            store.Save(pack);

            Write("pack.js", PackFile.Replace("'바다 팩'", "'깊은 바다 팩'"));
            var loaded = store.Load(out string warning);
            Assert.IsNull(warning);
            Assert.AreEqual("깊은 바다 팩", loaded.Label);
            Assert.IsTrue(loaded.Disabled);

            File.Delete(pack.Source);
            Assert.AreEqual("깊은 바다 팩", store.Load(out warning).Label);
            StringAssert.Contains("전에 읽은 내용", warning);
        }
    }
}
