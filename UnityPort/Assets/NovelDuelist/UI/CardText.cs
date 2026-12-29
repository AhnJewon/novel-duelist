using System.Collections.Generic;
using System.Linq;
using NovelDuelist.Core;
using NovelDuelist.Data;

namespace NovelDuelist.UI
{
    /// <summary>카드와 전장의 몸을 화면에 적을 글로 바꾼다.</summary>
    internal static class CardText
    {
        private static readonly (string Type, string Name)[] Types =
        {
            (CardTypes.Unit, "소환수"), (CardTypes.Spell, "주문"), (CardTypes.Structure, "건축물"), (CardTypes.Trap, "함정"),
        };

        private static readonly (string Rarity, string Name)[] Rarities =
        {
            ("common", "커먼"), ("rare", "레어"), ("epic", "에픽"), ("legendary", "레전더리"),
        };

        /// <summary>화면에 적는 글은 모두 이 팩을 지난다.</summary>
        public static FlavorPack Flavor { get; set; } = FlavorPack.None;

        public static IReadOnlyList<(string Type, string Name)> TypeNames =>
            Types.Select(t => (t.Type, Flavor.CardTypeName(t.Type, t.Name))).ToList();

        public static IReadOnlyList<(string Rarity, string Name)> RarityNames =>
            Rarities.Select(r => (r.Rarity, Flavor.RarityName(r.Rarity, r.Name))).ToList();

        public static IReadOnlyList<(string Element, string Name)> ElementNames =>
            Elements.All.Select(e => (e, Flavor.ElementName(e))).ToList();

        public static string Kind(Card card) =>
            $"{Flavor.ElementName(card.Element)} · {TypeNames.First(t => t.Type == card.CardType).Name}";

        public static string RarityName(string rarity) =>
            RarityNames.Where(r => r.Rarity == rarity).Select(r => r.Name).FirstOrDefault() ?? RarityNames[0].Name;

        public static string Rules(Card card) => Rules(card, ForgeLinks.DescribeFusion(card), Evolution(card));

        /// <summary>카드 앞면에 적는 글. 자리가 좁아 합체와 진화는 줄여 적고, 자세한 것은 설명 칸에 맡긴다.</summary>
        public static string Face(Card card)
        {
            string fusion = ForgeLinks.ListFusion(card), evolution = Evolution(card);
            return Rules(card, fusion, fusion.Length > 0 && evolution.Length > 0 ? $"진화: [{card.EvolvesTo}]" : evolution);
        }

        private static string Rules(Card card, string fusion, string evolution)
        {
            var lines = new List<string>();
            if (card.Skill != null)
            {
                if (!string.IsNullOrEmpty(card.Skill.Description)) lines.Add(card.Skill.Description);
                else if (card.CardType == CardTypes.Trap) lines.Add(TrapRules.Describe(card));
                if (card.Skill.Activated != null)
                    lines.Add($"기동: {card.Skill.Activated.Description ?? card.Skill.Activated.Name}");
            }
            lines.AddRange(new[] { fusion, evolution }.Where(line => line.Length > 0));
            return lines.Count > 0 ? Flavor.Text(string.Join("\n", lines)) : "효과 없음";
        }

        /// <summary>진화 조건과 진화형 이름. 자동 진화는 턴 시작에 일어나므로 always는 턴 시작으로 적는다.</summary>
        public static string Evolution(Card card) => ForgeLinks.DescribeEvolution(card);

        /// <summary>카드를 낼 때 함께 터지는 카드군 연계. 함정은 세트할 때도 발동할 때도 연계가 없다.</summary>
        public static string Combos(Card card, Archetype archetype)
        {
            if (archetype == null || card.CardType == CardTypes.Trap) return "";
            var combos = ComboText.Describe(archetype).ToList();
            return combos.Count == 0
                ? ""
                : $"{archetype.Name} 연계 (연계 대상: {ComboText.Scope(archetype)})\n{Flavor.Text(string.Join("\n", combos))}";
        }

        /// <summary>키워드 설명 창에 적을 글. 카드나 전장의 몸 하나에 나오는 말을 모두 모은다.</summary>
        /// <param name="owned">보관함의 카드. 카드군 설명에 가진 카드를 적을 때 쓴다.</param>
        public static IReadOnlyList<(string Key, string Name, string Kind, string Text)> Keywords(Card card, Archetype archetype, IEnumerable<Card> owned) =>
            KeywordGuide.Of(card, archetype, owned).Select(n => Show(n, n.Key == archetype?.Id)).ToList();

        /// <summary>한 진영의 본체에 걸린 상태이상과 효과의 설명.</summary>
        public static IReadOnlyList<(string Key, string Name, string Kind, string Text)> Keywords(BattleSide side) =>
            KeywordGuide.Of(side).Select(n => Show(n, isOwnName: false)).ToList();

        /// <summary>카드군의 이름은 사람이나 AI가 지은 것이라 팩이 바꾸지 않는다.</summary>
        private static (string, string, string, string) Show(KeywordNote note, bool isOwnName)
        {
            string type = TypeNames.Where(t => t.Type == note.Key).Select(t => t.Name).FirstOrDefault();
            return (note.Key, type ?? (isOwnName ? note.Name : Flavor.Text(note.Name)), note.Kind, Flavor.Text(note.Text));
        }

        public static string Stats(Card card)
        {
            if (card.IsUnit) return $"공 {card.Attack}  방 {card.Defense}  체 {card.Hp}";
            return card.IsStructure ? Flavor.Text($"방어막 {card.Defense}  내구 {card.Hp}") : "";
        }

        public static string State(Entity entity, int turn)
        {
            var parts = entity.Statuses.Items.Select(s => $"{s.Spec.Name} {s.Turns}턴").ToList();
            if (entity.BlockedBy != null) parts.Insert(0, $"{StatusCatalog.Get(entity.BlockedBy).Name}: 행동 불가");
            if (entity.Silenced) parts.Add("효과 무효");
            if (entity.Disabled) parts.Add("필드 정지");
            if (entity.IsUnit && entity.SummonedTurn >= turn) parts.Add("다음 턴부터 공격");
            if (entity.DirectAttackGranted) parts.Add("직접 공격");
            if (entity.Ephemeral) parts.Add("턴이 끝나면 사라짐");
            return Flavor.Text(string.Join(" · ", parts));
        }

        public static IEnumerable<string> Tags(BattleEngine battle, BattleSide side) =>
            BuffTags(side).Select(Flavor.Text).Concat(battle.Archetypes
                .Where(a => side.Buffs.ChargeOf(a.Id) > 0).Select(a => $"{a.Name} 충전 {side.Buffs.ChargeOf(a.Id)}"));

        private static IEnumerable<string> BuffTags(BattleSide side)
        {
            foreach (var status in side.Statuses.Items) yield return $"{status.Spec.Name} {status.Turns}턴";
            var buffs = side.Buffs;
            if (buffs.Invulnerable > 0) yield return $"무적 {buffs.Invulnerable}턴";
            if (buffs.DamageReductionTurns > 0) yield return $"피해 {buffs.DamageReduction}% 감소 {buffs.DamageReductionTurns}턴";
            if (buffs.ThornsTurns > 0) yield return $"가시 {buffs.Thorns * 100:0}% {buffs.ThornsTurns}턴";
            if (buffs.PierceShield) yield return "다음 타격 방어막 관통";
            if (buffs.DoubleCast) yield return "다음 카드 두 번 발동";
        }
    }
}
