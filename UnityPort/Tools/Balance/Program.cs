using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using NovelDuelist.Core;
using NovelDuelist.Data;

namespace NovelDuelist.Balance
{
    internal static class Program
    {
        private const int DeckSize = 20;
        private const int TestCopies = 3;

        private static readonly (string, double)[] Types = { (CardTypes.Unit, 55), (CardTypes.Spell, 22), (CardTypes.Structure, 13), (CardTypes.Trap, 10) };

        private static List<Card> _pool;

        private static void Main(string[] args)
        {
            int cards = args.Length > 1 ? int.Parse(args[1]) : 1500, games = args.Length > 2 ? int.Parse(args[2]) : 300;
            _pool = MakePool(3000, 1);
            switch (args.Length > 0 ? args[0] : "cards")
            {
                case "cards": Cards(cards, games, args.Length > 3 ? args[3] : null); break;
                case "pairs": Pairs(cards); break;
                case "fusion": Fusions(cards, games); break;
                case "boss": Bosses(args.Length > 3 ? args[3] : "Assets/NovelDuelist/Data/card-library.json", games); break;
                case "styles": Styles(args.Length > 3 ? args[3] : "Assets/NovelDuelist/Data/card-library.json", games); break;
                default: Console.WriteLine("cards [장수] [판수] [종류] | pairs [짝수] | fusion [장수] [판수] | boss 0 [판수] [카드 자료] | styles 0 [판수] [카드 자료]"); break;
            }
        }

        private static List<Card> MakePool(int count, int seed, string only = null)
        {
            var random = new Random(seed);
            return Enumerable.Range(0, count).Select(i => FakePlanner.Forge(new ForgeRequest
            {
                CardType = only ?? DesignBrief.Pick(random, Types), Element = Elements.All[random.Next(Elements.All.Length)],
                Rarity = DesignBrief.RollRarity(random, rareOrBetter: i % CardPack.Size == CardPack.Size - 1),
            }, $"card-{seed}-{i}", random).Card).ToList();
        }

        private static List<Card> Deck(Random random, Card test = null)
        {
            var deck = Enumerable.Range(0, test == null ? DeckSize : DeckSize - TestCopies).Select(_ => _pool[random.Next(_pool.Count)]).ToList();
            for (int i = 0; test != null && i < TestCopies; i++) deck.Add(test);
            return deck;
        }

        /// <summary>이 카드 세 장을 넣은 무작위 덱이 무작위 덱을 이기는 비율.</summary>
        internal static double WinRate(Card card, int games, int seed)
        {
            double score = 0;
            for (int i = 0; i < games; i++)
            {
                var random = new Random(seed * 7919 + i);
                List<Card> mine = Deck(random, card), other = Deck(random);
                double first = Duels.Play(i % 2 == 0 ? mine : other, i % 2 == 0 ? other : mine, (uint)(seed * 31 + i)).Score;
                score += i % 2 == 0 ? first : 1 - first;
            }
            return score / games;
        }

        private static void Cards(int count, int games, string only)
        {
            var sample = MakePool(count, 2, only);
            var rates = new double[count];
            var turns = new ConcurrentBag<int>();
            Parallel.For(0, count, i =>
            {
                rates[i] = WinRate(sample[i], games, i + 1);
                var random = new Random(i);
                turns.Add(Duels.Play(Deck(random), Deck(random), (uint)i + 1).Turns);
            });
            Console.WriteLine($"카드 {count}장, 장당 {games}판. 한 판 평균 {turns.Average():0.0}턴, 40턴 넘김 {turns.Count(t => t > 40) * 100.0 / count:0.0}%");
            var all = sample.Select((card, i) => (Card: card, Rate: rates[i] * 100)).ToList();
            Console.WriteLine($"평균 승률 {all.Average(a => a.Rate):0.0}%, 표준편차 {Deviation(all.Select(a => a.Rate)):0.0} (운으로 생기는 편차 {50 / Math.Sqrt(games):0.0})");
            Table("종류", all, c => new[] { c.CardType });
            Table("등급", all, c => new[] { c.Rarity });
            Table("마나", all, c => new[] { $"{c.Cost}" });
            Table("종류와 마나", all, c => new[] { $"{c.CardType} {c.Cost}" });
            Table("효과", all, c => EffectCatalog.AbilitiesIn(c.Skill).Select(e => e.Key)
                .Concat(c.Skill.HasStatus ? new[] { "상태:" + c.Skill.StatusEffect.Type } : new string[0])
                .Concat(c.Skill.Activated != null ? new[] { "기동" } : new string[0])
                .Concat(c.Skill.IsVanilla ? new[] { "바닐라" } : new string[0]));
            Table("함정 조건", all, c => c.CardType == CardTypes.Trap ? new[] { c.Skill.TrapTrigger } : new string[0]);
            Table("예산을 쓴 비율", all, c => new[] { $"{c.CardType} {Math.Min(9, (int)(PowerBudget.Used(c) / PowerBudget.Allowed(c.Rarity, c.Cost, c.CardType) * 10)) * 10}%" });
            Table("한 번에 주는 피해", all, c => c.Skill.Damage <= 0 ? new string[0]
                : new[] { $"{c.CardType} {Math.Min(60, c.Skill.Damage * Math.Max(1, c.Skill.MultiHit) / 10 * 10),2}+" });
            var hits = all.Where(a => a.Card.Skill.Damage > 0).Select(a => a.Card.Skill.Damage * Math.Max(1, a.Card.Skill.MultiHit)).ToList();
            if (hits.Count > 0) Console.WriteLine($"\n한 대상에게 주는 가장 큰 피해 {hits.Max()}, 40을 넘는 카드 {hits.Count(h => h > 40) * 100.0 / count:0.00}%");
            Console.WriteLine("\n가장 센 20장");
            foreach (var a in all.OrderByDescending(a => a.Rate).Take(20)) Console.WriteLine($"  {a.Rate:0.0}% {Describe(a.Card)}");
            Console.WriteLine("\n가장 약한 20장");
            foreach (var a in all.OrderBy(a => a.Rate).Take(20)) Console.WriteLine($"  {a.Rate:0.0}% {Describe(a.Card)}");
        }

        private static void Table(string title, List<(Card Card, double Rate)> all, Func<Card, IEnumerable<string>> keys)
        {
            Console.WriteLine($"\n{title}");
            foreach (var group in all.SelectMany(a => keys(a.Card).Distinct().Select(k => (Key: k, a.Rate))).GroupBy(a => a.Key).Where(g => g.Count() >= 5)
                         .OrderByDescending(g => g.Average(a => a.Rate)))
                Console.WriteLine($"  {group.Key,-22} {group.Average(a => a.Rate):0.0}% ±{Deviation(group.Select(a => a.Rate)) / Math.Sqrt(group.Count()):0.0}  ({group.Count()}장)");
        }

        private static double Deviation(IEnumerable<double> values)
        {
            var list = values.ToList();
            double mean = list.Average();
            return Math.Sqrt(list.Sum(v => (v - mean) * (v - mean)) / Math.Max(1, list.Count - 1));
        }

        internal static string Describe(Card c) =>
            $"[{c.Rarity} {c.CardType} {c.Cost}마나 {(c.IsUnit || c.IsStructure ? $"{c.Attack}/{c.Defense}/{c.Hp}" : "")}] {(c.Skill.IsVanilla ? "효과 없음" : c.Skill.Description)}"
            + (c.Skill.Activated == null ? "" : $" | 기동 {c.Skill.Activated.Description}")
            + $" (힘 {PowerBudget.Used(c):0.0}/{PowerBudget.Allowed(c.Rarity, c.Cost, c.CardType):0.0})";

        /// <summary>팩에서 나오는 진화 짝. 진화형이 밑보다 약한 일이 얼마나 되는가.</summary>
        private static void Pairs(int count)
        {
            var collection = new CardCollection(new CardLibrary());
            var pairs = new List<(Card Before, Card After)>();
            for (int seed = 0; pairs.Count < count; seed++)
            {
                var random = new Random(seed);
                var pack = new CardPack(new PackOrder(), collection, random);
                Card before = null;
                while (!pack.IsDone)
                {
                    var slot = pack.Current;
                    var forged = FakePlanner.Forge(slot.Request, $"card-{seed}-{slot.Index}", random);
                    pack.Accept(forged);
                    if (slot.EvolvesFrom != null) pairs.Add((before, forged.Card));
                    before = forged.Card;
                }
            }
            double Share(Func<Card, Card, bool> test) => pairs.Count(p => test(p.Before, p.After)) * 100.0 / count;
            Console.WriteLine($"진화 짝 {count}쌍");
            Console.WriteLine($"  공격력이 준다 {Share((a, b) => b.Attack < a.Attack):0.0}%");
            Console.WriteLine($"  체력이 준다 {Share((a, b) => b.Hp < a.Hp):0.0}%");
            Console.WriteLine($"  셋 가운데 하나라도 준다 {Share((a, b) => b.Attack < a.Attack || b.Hp < a.Hp || b.Defense < a.Defense):0.0}%");
            Console.WriteLine($"  공격력과 체력이 모두 준다 {Share((a, b) => b.Attack < a.Attack && b.Hp < a.Hp):0.0}%");
            Console.WriteLine($"  몸의 값이 준다 {Share((a, b) => PowerBudget.StatPower(b) < PowerBudget.StatPower(a)):0.0}%");
            Console.WriteLine($"  평균 {pairs.Average(p => p.Before.Cost):0.0}마나 {Mean(pairs.Select(p => p.Before))} → {pairs.Average(p => p.After.Cost):0.0}마나 {Mean(pairs.Select(p => p.After))}");
            foreach (var p in pairs.Where(p => p.After.Attack < p.Before.Attack && p.After.Hp < p.Before.Hp).Take(6))
                Console.WriteLine($"  {Describe(p.Before)}\n    → {Describe(p.After)}");
        }

        /// <summary>
        /// 합체 카드 세 장과 재료 세 장씩을 넣은 덱이 무작위 덱을 이기는 비율.
        /// 합체 카드 자리에 같은 등급과 마나의 보통 소환수를 넣은 덱과 견준다. 재료의 세기는 두 덱에서 같다.
        /// </summary>
        private static void Fusions(int count, int games)
        {
            var units = _pool.Where(c => c.IsUnit && c.Cost <= 3).ToList();
            foreach (int size in Enumerable.Range(1, ForgeLinks.MaxMaterials))
            {
                var results = new (double Fused, double Plain, bool Shrinks, Card Card)[count];
                Parallel.For(0, count, i =>
                {
                    var random = new Random(i);
                    var materials = Enumerable.Range(0, size).Select(_ => units[random.Next(units.Count)]).Distinct().ToList();
                    var fused = FakePlanner.Forge(new ForgeRequest { Element = "fire", FusionMaterials = materials }, $"fused-{i}", random).Card;
                    var plain = FakePlanner.Forge(new ForgeRequest { Element = "fire", Rarity = fused.Rarity, Cost = fused.Cost }, $"plain-{i}", random).Card;
                    double Rate(Card card) => Enumerable.Range(0, games).Average(g =>
                    {
                        var deal = new Random(i * 7919 + g);
                        var mine = materials.Append(card).SelectMany(c => Enumerable.Repeat(c, TestCopies)).ToList();
                        while (mine.Count < DeckSize) mine.Add(_pool[deal.Next(_pool.Count)]);
                        var other = Deck(deal);
                        double first = Duels.Play(g % 2 == 0 ? mine : other, g % 2 == 0 ? other : mine, (uint)(i * 31 + g + 1)).Score;
                        return g % 2 == 0 ? first : 1 - first;
                    });
                    results[i] = (Rate(fused), Rate(plain), materials.Any(m => m.Attack > fused.Attack && m.Hp > fused.Hp), fused);
                });
                var cards = results.Select(r => r.Card).ToList();
                Console.WriteLine($"재료 {size}장: 합체 카드 {results.Average(r => r.Fused) * 100:0.0}%, 같은 마나의 보통 카드 {results.Average(r => r.Plain) * 100:0.0}%, "
                    + $"평균 {cards.Average(c => c.Cost):0.0}마나 {Mean(cards)}, 재료보다 약한 것 {results.Count(r => r.Shrinks) * 100.0 / count:0.0}%, "
                    + $"예산을 쓴 비율 {cards.Average(c => PowerBudget.Used(c) / PowerBudget.Allowed(c.Rarity, c.Cost, c.CardType)) * 100:0}%");
                foreach (var card in cards.Take(3)) Console.WriteLine("  " + Describe(card));
            }
        }

        private static string Mean(IEnumerable<Card> cards) => $"{cards.Average(c => c.Attack):0.0}/{cards.Average(c => c.Defense):0.0}/{cards.Average(c => c.Hp):0.0}";

        private static void Bosses(string file, int games)
        {
            var library = CardJson.ParseLibrary(File.ReadAllText(file));
            foreach (var boss in library.Bosses) Versus(library, boss.Name, games, _ => boss);
        }

        /// <summary>연성한 보스의 성향별 난이도. 체력의 아래 끝과 위 끝을 따로 잰다.</summary>
        private static void Styles(string file, int games)
        {
            var library = CardJson.ParseLibrary(File.ReadAllText(file));
            foreach (var style in BossStyle.All)
                foreach (int hp in new[] { style.Hp.Min, style.Hp.Max })
                    Versus(library, style.Name, games, i =>
                        new BossDefinition { Id = "boss", Name = style.Name, Element = Elements.All[i % Elements.All.Length], MaxHp = hp, Shield = style.Shield });
        }

        private static void Versus(CardLibrary library, string name, int games, Func<int, BossDefinition> boss)
        {
            var starter = library.StarterDeck.Select(id => library.Cards.First(c => c.Id == id)).ToList();
            (double Rate, double Turns) Run(Func<Random, List<Card>> deck)
            {
                var results = new Duels.Outcome[games];
                Parallel.For(0, games, i => results[i] = Duels.PlayBoss(library, deck(new Random(i)), boss(i), (uint)i + 1));
                return (results.Average(r => r.Score) * 100, results.Average(r => r.Turns));
            }
            var (own, ownTurns) = Run(_ => starter);
            var (packs, packTurns) = Run(random => Deck(random));
            Console.WriteLine($"{name} (체력 {boss(0).MaxHp}): 시작 덱 {own:0.0}% {ownTurns:0.0}턴, 팩 카드 덱 {packs:0.0}% {packTurns:0.0}턴");
        }
    }
}
