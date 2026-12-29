using System;
using System.Collections.Generic;
using System.Linq;

namespace NovelDuelist.Core
{
    public enum Affiliation
    {
        /// <summary>있는 카드군 가운데 어울리는 것이 있으면 AI가 고른다.</summary>
        Auto,
        None,
        Existing,
        New,
    }

    /// <summary>연성소에서 사람이 고른 것. null이나 빈 칸은 AI와 추첨이 정한다.</summary>
    public sealed class ForgeRequest
    {
        public string Concept;
        public string CardType = CardTypes.Unit;
        public string Element;
        public string Rarity;
        public int? Cost;
        public Affiliation Affiliation;

        /// <summary>Affiliation이 Existing일 때의 카드군.</summary>
        public Archetype Archetype;
        public string Name;
        public string EffectRequest;
        public ForgeFlavor Flavor = ForgeFlavor.None;

        /// <summary>이 카드가 자라서 될 카드. 보관함에 있는 소환수다(ForgeLinks.EvolveTargets). 소환수를 만들 때만 읽는다.</summary>
        public Card EvolvesTo;

        /// <summary>진화하는 조건(ForgeLinks.Conditions). null이면 추첨한다.</summary>
        public string EvolveCondition;

        /// <summary>합체 재료가 될 카드. 셋까지 쓴다(ForgeLinks.MaterialChoices). 소환수를 만들 때만 읽는다.</summary>
        public IReadOnlyList<Card> FusionMaterials;

        /// <summary>새로 만들 종족의 이름. 비우면 가끔 추첨으로만 새 종족이 나온다. 소환수를 만들 때만 읽는다.</summary>
        public string NewRace;

        /// <summary>지금까지 만든 종족(CardCollection.CustomRaces). 이것을 주어야 AI가 그 종족을 다시 쓴다.</summary>
        public IReadOnlyList<RaceSpec> CustomRaces = new RaceSpec[0];

        /// <summary>적은 것을 예산에 맞춰 깎지 않는다. 마나를 올려도 넘치는 만큼은 저장할 때 가루로 낸다(Dust.PriceOf).</summary>
        public bool AllowOverBudget;

        internal bool IsFusion => FusionMaterials != null && FusionMaterials.Count > 0;

        // ── 카드팩이 정하는 것 ───────────────────────────────────

        /// <summary>참고만 하는 소재. 사람이 적은 컨셉이 아니라서 성향과 종족은 그대로 추첨한다.</summary>
        public string Inspiration;

        /// <summary>새 카드군이 어떤 카드군이어야 하는지 사람이 적은 글.</summary>
        public string ArchetypeConcept;

        /// <summary>어느 덱에나 넣는 카드인가. 카드군이 없을 때만 읽는다.</summary>
        public bool IsStaple;

        /// <summary>다음 카드로 진화할, 아직 덜 자란 카드인가.</summary>
        public bool GrowsLater;

        /// <summary>이 카드로 진화하는 앞 단계의 카드.</summary>
        public ForgedCard EvolvesFrom;

        /// <summary>게임에 없는 효과를 하나 제안하게 할 카드인가. 큰 모델만 따른다.</summary>
        public bool AsksForIdea;

        internal RaceSpec FindRace(string key) => Races.Find(key, CustomRaces);

        internal ForgeRequest Clone() => (ForgeRequest)MemberwiseClone();
    }

    /// <summary>게임에 없는 효과를 AI가 적을 수 있는가.</summary>
    public enum IdeaAsk { No, Welcome, Required }

    public enum EffectRole { Free, Vanilla, Defensive, Utility, Offensive }

    /// <summary>
    /// 카드 한 장의 주문서. 빈 칸 가운데 AI에게 맡기면 늘 같은 답이 나오는 것은 여기서 뽑아 사실로 알려 준다
    /// (원본 card-design-roll.js). "다양하게 하라"는 말은 작은 모델에 통하지 않는다.
    /// </summary>
    public sealed class DesignBrief
    {
        public ForgeRequest Request { get; private set; }
        public string Rarity { get; private set; }
        public int Cost { get; private set; }
        public EffectRole Role { get; private set; }
        public string TrapTrigger { get; private set; }
        public TrapCondition TrapCondition { get; private set; }

        /// <summary>뽑힌 종족. null이면 종족이 없거나, RaceIsOpen일 때는 AI가 고른다.</summary>
        public string Race { get; private set; }
        public bool RaceIsOpen { get; private set; }

        /// <summary>이 카드와 함께 새 종족을 만든다.</summary>
        public bool FoundsRace { get; private set; }

        /// <summary>작은 모델은 쓸 줄 모르는 칸이 늘면 다른 칸까지 틀려서 묻지 않는다.</summary>
        public IdeaAsk Idea { get; private set; }

        /// <summary>그림에 나오는 인물의 수.</summary>
        public int Subjects { get; private set; }

        /// <summary>컨셉이 있으면 몇 명을 그릴지도 AI가 컨셉을 보고 정한다.</summary>
        public bool SubjectsAreOpen { get; private set; }

        /// <summary>두 번째 효과로 기동을 갖는가. 작은 모델은 이 칸을 다루지 못해 큰 모델에만 준다.</summary>
        public bool HasActivated { get; private set; }

        /// <summary>진화형을 골랐을 때의 진화 조건.</summary>
        public string EvolveCondition { get; private set; }

        /// <summary>이 카드의 몸이 이보다 작으면 안 되는 카드. 진화하기 전의 카드이거나, 가장 튼튼한 합체 재료다.</summary>
        internal Card Floor { get; private set; }
        public (string Shape, string Example) NameShape { get; private set; }

        /// <summary>카드군의 이름 키워드를 카드 이름에 담는가.</summary>
        public bool KeywordInName { get; private set; }

        /// <summary>새 카드군이 갖는 이름 키워드와 속성의 수.</summary>
        public int NewKeywordCount { get; private set; }
        public int NewElementCount { get; private set; }

        public string CardType => Request.CardType;

        /// <summary>사람이 컨셉이나 효과 칸에 직접 적은 효과. 예산이 모자라도 이것은 남긴다.</summary>
        internal IReadOnlyCollection<string> Wanted { get; private set; }

        /// <summary>이 등급과 마나에서 효과를 몇 개까지 담을 수 있는가.</summary>
        internal int MaxEffects => Math.Max(1, Math.Min(3, (int)(EffectRoom / PowerPerEffect)));

        /// <summary>효과 하나에 쓸 수 있는 힘.</summary>
        internal double PowerForEffect => EffectRoom / MaxEffects;

        /// <summary>몸을 가장 작게 잡았을 때 효과에 쓸 수 있는 힘.</summary>
        internal double EffectRoom => Request.AllowOverBudget ? RoomWithoutBudget : Math.Max(0, Allowance - PowerBudget.StatPower(BodyUpto(0)));

        /// <summary>
        /// 이 마나로 담을 수 있는 몸의 범위.
        /// 🐛 수정: 등급의 범위만 알려 주어서, AI가 1마나 카드에도 큰 수치를 적고 정산이 거의 모든 카드를 고쳤다.
        /// </summary>
        internal (IntRange Attack, IntRange Defense, IntRange Hp) Body
        {
            get
            {
                double share = BodyShare;
                var (attack, defense, hp) = FullBody;
                return (attack.Upto(share), defense.Upto(share), hp.Upto(share));
            }
        }

        /// <summary>
        /// 마나가 낮아 고를 폭이 거의 없으면 몸은 게임이 정한다.
        /// 🐛 수정: 등급의 가장 작은 몸도 담기지 않는 마나에서 그 수치를 권해 놓고, 지킨 AI의 카드를 다시 깎았다.
        /// </summary>
        internal bool BodyIsSet => CardType == CardTypes.Unit && BodyShare < 0.5;

        private double BodyShare
        {
            get
            {
                if (Request.AllowOverBudget) return 1;
                double left = Allowance - (Role == EffectRole.Vanilla ? 0 : MaxEffects * PowerPerEffect);
                double share = 1;
                while (share > 0 && PowerBudget.StatPower(BodyUpto(share)) > left) share -= 0.1;
                return Math.Max(0, share);
            }
        }

        private const double PowerPerEffect = 2.5;

        /// <summary>예산을 넘겨도 되는 카드가 효과에 쓰는 힘. 등급이 허락하는 어떤 효과보다 크다.</summary>
        private const double RoomWithoutBudget = 100;

        private const double NewRaceChance = 0.15;

        private double Allowance => PowerBudget.Allowed(Rarity, Cost, CardType) / PowerBudget.FusionDiscount(Request.FusionMaterials?.Count ?? 0);

        private (IntRange Attack, IntRange Defense, IntRange Hp) FullBody
        {
            get
            {
                var rules = RarityRules.Get(Rarity);
                return CardType == CardTypes.Unit
                    ? (Between(rules.Attack, c => c.Attack), Between(rules.Defense, c => c.Defense), Between(rules.Hp, c => c.Hp))
                    : CardType == CardTypes.Structure ? (default, CardSettlement.StructureDefense, CardSettlement.StructureHp) : default;
            }
        }

        /// <summary>
        /// 진화형의 몸은 진화하기 전의 몸에서 시작한다.
        /// 🐛 수정: 등급과 마나만 높이면 자라는 줄 알았는데, 효과에 몸을 내주어서 열에 셋은 진화하면 약해졌다.
        /// 자라서 될 카드를 골랐으면 거꾸로 그 몸을 넘지 않는다.
        /// </summary>
        private IntRange Between(IntRange range, Func<Card, int> stat) => new IntRange(Bound(range.Min, stat), Bound(range.Max, stat));

        internal int Bound(int value, Func<Card, int> stat)
        {
            if (Request.EvolvesTo != null) value = Math.Min(value, stat(Request.EvolvesTo));
            return Floor == null ? value : Math.Max(value, stat(Floor));
        }

        private Card BodyUpto(double share)
        {
            var (attack, defense, hp) = FullBody;
            return new Card { CardType = CardType, Attack = attack.Upto(share).Max, Defense = defense.Upto(share).Max, Hp = hp.Upto(share).Max };
        }

        /// <summary>종족 추첨에서 "새로 만든다"가 뽑혔다는 표시.</summary>
        private const string NewRaceRoll = "+";

        private static readonly double[] CostWeights = { 18, 22, 20, 15, 12, 8 };

        private static readonly Dictionary<string, (EffectRole, double)[]> RoleWeights = new Dictionary<string, (EffectRole, double)[]>
        {
            [CardTypes.Unit] = new[] { (EffectRole.Vanilla, 25.0), (EffectRole.Defensive, 25), (EffectRole.Utility, 20), (EffectRole.Offensive, 30) },
            [CardTypes.Spell] = new[] { (EffectRole.Defensive, 25.0), (EffectRole.Utility, 30), (EffectRole.Offensive, 45) },
            [CardTypes.Trap] = new[] { (EffectRole.Defensive, 35.0), (EffectRole.Utility, 25), (EffectRole.Offensive, 40) },
            // 건축물은 지속 효과가 정체성이라 성향을 뽑지 않는다.
            [CardTypes.Structure] = new[] { (EffectRole.Free, 1.0) },
        };

        private static readonly Dictionary<EffectRole, string[]> RoleEffects = new Dictionary<EffectRole, string[]>
        {
            [EffectRole.Vanilla] = new string[0],
            [EffectRole.Defensive] = new[] { "shield", "heal", "damageReduction", "invulnerableTurns", "maxHpGain" },
            [EffectRole.Utility] = new[] { "drawCards", "manaGain", "searchDeck", "summonToken", "doubleCastNext", "shield" },
        };

        private static readonly (string, double)[] TrapWeights =
        {
            ("foePlaysUnit", 18), ("foePlaysSpell", 14), ("foePlaysStructure", 3), ("foeTrapActivates", 3), ("foePlaysElement", 12),
            ("foePlaysKeyword", 8), ("foeAttacks", 15), ("selfLowHp", 8), ("foeShielded", 5),
        };

        /// <summary>
        /// 🐛 수정: 원본은 관통, 더블캐스트, 연타처럼 드문 효과를 기다리게 해서, 함정이 한 판 내내 터지지 않고 자리만 차지했다.
        /// </summary>
        private static readonly string[] TrapKeywords = { "damage", "shield", "heal", "statusEffect" };

        public static DesignBrief Roll(ForgeRequest request, bool largeModel, Random random)
        {
            var brief = new DesignBrief
            {
                Request = request,
                Floor = request.EvolvesFrom?.Card ?? request.FusionMaterials?.OrderByDescending(PowerBudget.StatPower).FirstOrDefault(),
            };
            bool hasConcept = !string.IsNullOrWhiteSpace(request.Concept);
            // 🐛 수정: 컨셉에 효과를 적어도 "효과 없는 소환수"가 뽑혀 통째로 무시되곤 했다.
            bool hasEffectRequest = !string.IsNullOrWhiteSpace(request.EffectRequest) || PlanReview.NamesEffect(request.Concept, request.Flavor);
            brief.Wanted = PlanReview.EffectsNamedIn(request);

            brief.Rarity = request.Rarity ?? RarityFor(request, FitRarity(request, RollRarity(random, rareOrBetter: false)));
            brief.Cost = RarityRules.Get(brief.Rarity).ClampCost(request.Cost ?? FitCost(request, RollCost(brief.Rarity, request.Archetype, random)));
            if (request.EvolvesTo != null) brief.EvolveCondition = request.EvolveCondition ?? Pick(random, ForgeLinks.ConditionWeights);
            // 🐛 수정: 컨셉이 있어도 성향을 뽑아서, 갑옷을 고쳐 주는 대장장이가 적을 때리고 인형을 고치는 장인은 효과가 없었다.
            // 큰 모델은 컨셉에 맞는 효과를 스스로 고른다. 작은 모델은 맡기면 늘 피해만 골라서 성향을 뽑아 준다.
            var role = Pick(random, RoleWeights[request.CardType].Where(r => !hasConcept || r.Item1 != EffectRole.Vanilla).ToArray());
            // 예산을 넘겨도 된다고 한 카드에서 성향에 맞지 않는다고 효과를 빼면, 깎지 않는다는 약속이 거짓이 된다.
            brief.Role = hasEffectRequest || (hasConcept && largeModel) || request.AllowOverBudget ? EffectRole.Free : role;
            if (request.CardType == CardTypes.Trap) brief.RollTrap(random);
            if (request.CardType == CardTypes.Unit) brief.RollRace(hasConcept, random);
            // 🐛 수정: 컨셉이 "첫 제자" 한 명인데 두 명이 뽑혀 그대로 그려졌다.
            brief.SubjectsAreOpen = request.CardType != CardTypes.Structure && (hasConcept || (largeModel && request.CardType == CardTypes.Unit));
            brief.Subjects = brief.SubjectsAreOpen && request.CardType == CardTypes.Unit ? 1 : RollSubjects(request.CardType, random);
            // 컨셉에 적은 효과나 진화하기 전의 몸을 담기도 빠듯하면 기동은 정산에서 빠진다. 지킬 수 없는 것을 시키지 않는다.
            brief.HasActivated = (brief.Wanted.Count == 0 && brief.Floor == null || brief.MaxEffects > 1) && largeModel && brief.Role != EffectRole.Vanilla && random.NextDouble() < 0.3
                && (request.CardType == CardTypes.Unit || request.CardType == CardTypes.Structure);
            var shapes = CardNaming.For(request.CardType).Samples;
            brief.NameShape = shapes[random.Next(shapes.Length)];
            // 새 카드군의 첫 카드는 뒤따를 카드의 본보기라 늘 담는다.
            brief.KeywordInName = request.Affiliation == Affiliation.New || random.NextDouble() < 0.7;
            brief.NewKeywordCount = Pick(random, (1, 72), (2, 21), (3, 7));
            brief.Idea = !largeModel ? IdeaAsk.No : request.AsksForIdea ? IdeaAsk.Required
                : hasConcept || !string.IsNullOrWhiteSpace(request.EffectRequest) ? IdeaAsk.Welcome : IdeaAsk.No;
            brief.NewElementCount = Pick(random, (1, 60), (2, 30), (Elements.All.Length, 10));
            return brief;
        }

        /// <summary>뽑힌 성향에 맞는 효과인가.</summary>
        internal bool Allows(EffectSpec effect) =>
            effect.Key == EffectCatalog.TrapTrigger || !RoleEffects.TryGetValue(Role, out var allowed) || allowed.Contains(effect.Key);

        /// <summary>
        /// 적은 효과를 쓸 수 있는 등급까지 올린다. 커먼에서는 관통이나 드로우를 아예 쓸 수 없다.
        /// 컨셉의 "무적함대" 같은 말이 전설을 부르지 않게, 컨셉만 보고는 레어까지만 올린다.
        /// </summary>
        private static string RarityFor(ForgeRequest request, string rolled)
        {
            int Needed(string text, bool links = false) => PlanReview.EffectsNamedIn(text, request.Flavor, links)
                .Select(key => RarityRules.Rank(EffectCatalog.All.First(e => e.Key == key).MinRarity)).DefaultIfEmpty(0).Max();
            int needed = Math.Max(Needed(request.EffectRequest, links: true), Math.Min(RarityRules.Rank("rare"), Needed(request.Concept)));
            return RarityRules.All[Math.Max(needed, RarityRules.Rank(rolled))].Key;
        }

        /// <summary>덜 자란 카드는 진화형보다 귀하지 않고, 합체한 카드는 재료보다 한 등급 위다. 능력치의 상한이 등급에서 나와, 등급이 같으면 합체해도 재료와 비슷하다.</summary>
        private static string FitRarity(ForgeRequest request, string rolled)
        {
            int rank = RarityRules.Rank(rolled);
            if (request.EvolvesTo != null) rank = Math.Min(rank, RarityRules.Rank(request.EvolvesTo.Rarity));
            if (request.IsFusion) rank = Math.Min(RarityRules.All.Length - 1, Math.Max(rank, request.FusionMaterials.Max(c => RarityRules.Rank(c.Rarity)) + 1));
            return RarityRules.All[rank].Key;
        }

        /// <summary>덜 자란 카드는 진화형보다 먼저 낼 수 있고, 합체한 카드는 재료보다 싸지 않다.</summary>
        private static int FitCost(ForgeRequest request, int rolled)
        {
            int cost = rolled;
            if (request.EvolvesTo != null) cost = Math.Min(cost, Math.Max(1, request.EvolvesTo.Cost - 1));
            return request.IsFusion ? Math.Max(cost, request.FusionMaterials.Max(c => c.Cost)) : cost;
        }

        internal static string RollRarity(Random random, bool rareOrBetter) => rareOrBetter
            ? Pick(random, ("rare", 62), ("epic", 30), ("legendary", 8))
            : Pick(random, ("common", 60), ("rare", 25), ("epic", 12), ("legendary", 3));

        internal static int RollCost(string rarity, Archetype archetype, Random random)
        {
            var tilt = archetype == null ? null : DeckStyle.Of(archetype).CostTilt;
            return Pick(random, CostWeights.Take(RarityRules.Get(rarity).MaxCost)
                .Select((weight, i) => (i + 1, weight * (tilt?[i] ?? 1))).ToArray());
        }

        private void RollTrap(Random random)
        {
            TrapTrigger = Pick(random, TrapWeights);
            if (TrapTrigger == "foePlaysElement")
            {
                var others = Elements.All.Where(e => e != Request.Element).ToList();
                TrapCondition = new TrapCondition { Element = others[random.Next(others.Count)] };
            }
            else if (TrapTrigger == "foePlaysKeyword")
                TrapCondition = new TrapCondition { Keyword = TrapKeywords[random.Next(TrapKeywords.Length)] };
        }

        private void RollRace(bool hasConcept, Random random)
        {
            if (!string.IsNullOrWhiteSpace(Request.NewRace))
            {
                FoundsRace = true;
                return;
            }
            var same = Request.EvolvesFrom?.Card ?? Request.EvolvesTo;
            if (same != null)
            {
                // 자라도 같은 존재다.
                Race = same.Races?.FirstOrDefault(r => Request.FindRace(r) != null);
                return;
            }
            var own = Request.Archetype?.Races.Where(r => Request.FindRace(r) != null).ToList();
            if (own != null && own.Count > 0) Race = own[random.Next(own.Count)];
            // 컨셉에 "드래곤"이라고 적었는데 다른 종족이 뽑히면 안 된다.
            else if (hasConcept || !string.IsNullOrWhiteSpace(Request.ArchetypeConcept)) RaceIsOpen = true;
            else
            {
                var known = Races.AllWith(Request.CustomRaces).Select(r => (r.Key, (double)r.Weight)).Append((null, 6)).ToList();
                double newRace = known.Count > Races.MaxKinds ? 0 : known.Sum(r => r.Item2) * NewRaceChance / (1 - NewRaceChance);
                Race = Pick(random, known.Append((NewRaceRoll, newRace)).ToArray());
                FoundsRace = Race == NewRaceRoll;
                if (FoundsRace) Race = null;
            }
        }

        private static int RollSubjects(string cardType, Random random)
        {
            switch (cardType)
            {
                case CardTypes.Unit: return Pick(random, (1, 78), (2, 17), (3, 5));
                case CardTypes.Spell: return Pick(random, (0, 20), (1, 30), (2, 35), (3, 15));
                case CardTypes.Trap: return Pick(random, (0, 15), (1, 30), (2, 40), (3, 15));
                default: return 0;
            }
        }

        internal static T Pick<T>(Random random, params (T Value, double Weight)[] options)
        {
            double roll = random.NextDouble() * options.Sum(o => o.Weight);
            foreach (var (value, weight) in options)
                if ((roll -= weight) < 0) return value;
            return options[options.Length - 1].Value;
        }
    }
}
