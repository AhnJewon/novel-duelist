using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;

namespace NovelDuelist.Core
{
    /// <summary>
    /// 기획을 그대로 쓸 수 없는 이유를 찾는다 (원본 card-validator.js). 있으면 AI에게 한 번 고쳐 달라고 한다.
    /// 넘치는 수치는 정산이 깎으므로 여기서 묻지 않는다.
    /// </summary>
    public static class PlanReview
    {
        private static readonly (string Pattern, string Field)[] RequestWords =
        {
            ("피해|데미지|타격|공격해", "damage"),
            // 🐛 수정: "방어막을 관통"을 방어막을 달라는 말로 읽어, AI에게 한 번 더 묻고 원하지 않은 방어막까지 붙었다.
            (@"(?:방어막|실드|보호막)(?!\s*[을를]?\s*(?:모두|전부)?\s*(?:관통|무시|뚫|부수|부숴|파괴|제거|없애))", "shield"),
            ("회복|치유|힐", "heal"), ("드로우|뽑", "drawCards"),
            ("마나", "manaGain"), (@"연타|연속\s*(?:타격|공격)|번\s*공격", "multiHit"), ("서치|찾아", "searchDeck"), ("파괴|제거", "destroy"),
            (@"토큰|특수\s*소환", "summonToken"), (@"관통|(?:방어막|실드|보호막)\s*[을를]?\s*(?:무시|뚫)", "pierceShield"),
            ("무적", "invulnerableTurns"), ("흡혈", "lifestealPercent"),
            (@"광역|(?:적|상대)[^.。]{0,6}(?:전체|모두|전부)|모든\s*(?:적|상대)", "isAoeSpell"),
        };

        /// <summary>짝이 될 카드가 있어야 하는 효과. 컨셉의 "진화하는 벌레" 같은 말과 헷갈려서 효과 칸에 적었을 때만 읽는다.</summary>
        private static readonly (string Pattern, string Field)[] LinkWords = { (@"진화\s*시[키켜킨킬]", "evolve"), (@"(?:융합|합체)\s*소환", "fuseSummon") };

        private static readonly (string Pattern, string Status)[] RequestStatuses =
        {
            ("화상", "burn"), ("빙결|동결|얼려", "freeze"), ("기절|스턴", "stun"), ("맹독|중독|독을", "poison"), ("감전", "shock"),
            ("취약", "vulnerable"), ("부식", "corrosion"), ("매혹", "charm"), ("기생", "parasite"), ("공생", "symbiosis"),
        };

        public static List<string> FindProblems(CardPlan plan, DesignBrief brief)
        {
            var problems = new List<string>();
            var skill = plan.Card.Skill;
            if (string.IsNullOrWhiteSpace(plan.Card.Name)) problems.Add("\"name\"이 비어 있다. 카드 이름을 지어라.");
            if (brief.FoundsRace && (plan.NewRace?.Name == null && string.IsNullOrWhiteSpace(brief.Request.NewRace) || plan.NewRace?.ArtTags.Length > 0 != true))
                problems.Add("\"newRace\"의 name과 tags를 채워라. tags는 영어 단부루 태그다.");
            var missing = MissingRequests(brief.Request, skill).ToList();
            if (missing.Count > 0) problems.Add($"요청한 효과가 빠졌다: {string.Join(", ", missing)}. 그 칸에 수치를 넣어라.");
            else if (brief.Role != EffectRole.Vanilla && skill.PassiveEffect == null && skill.Activated == null && !EffectCatalog.AbilitiesIn(skill).Any())
                problems.Add("skill에 효과가 하나도 없다. 위의 목록에서 골라 그 칸에 수치를 넣어라.");
            return problems;
        }

        private static IEnumerable<string> MissingRequests(ForgeRequest order, Skill skill)
        {
            string request = order.EffectRequest;
            if (string.IsNullOrWhiteSpace(request)) return Enumerable.Empty<string>();
            var active = new HashSet<string>(EffectCatalog.ActiveIn(skill).Select(e => e.Key));
            if (skill.Activated != null) active.UnionWith(EffectCatalog.ActiveIn(skill.Activated).Select(e => e.Key));
            return FieldsIn(request).Concat(LinksIn(request)).Where(field => !active.Contains(field))
                .Concat(StatusesIn(request, order.Flavor).Where(status => !Inflicts(skill, status)).Select(status => $"statusEffect.type = {status}"));
        }

        /// <summary>글에 구체적인 효과가 적혀 있는가.</summary>
        internal static bool NamesEffect(string text, ForgeFlavor flavor) =>
            !string.IsNullOrWhiteSpace(text) && (FieldsIn(text).Any() || StatusesIn(text, flavor).Any());

        internal static IReadOnlyCollection<string> EffectsNamedIn(ForgeRequest request) =>
            EffectsNamedIn(request.Concept, request.Flavor).Union(EffectsNamedIn(request.EffectRequest, request.Flavor, links: true)).ToList();

        internal static IEnumerable<string> EffectsNamedIn(string text, ForgeFlavor flavor, bool links = false) => string.IsNullOrWhiteSpace(text)
            ? Enumerable.Empty<string>()
            : FieldsIn(text).Concat(links ? LinksIn(text) : new string[0]).Concat(StatusesIn(text, flavor).Any() ? new[] { "statusEffect" } : new string[0]);

        /// <summary>"두 장 뽑는다"처럼 장수까지 적었는가.</summary>
        internal static bool NamesDrawCount(ForgeRequest request) =>
            Regex.IsMatch($"{request.Concept} {request.EffectRequest}", @"(?:두|세|[23])\s*장");

        private static IEnumerable<string> FieldsIn(string text) =>
            RequestWords.Where(w => Regex.IsMatch(text, w.Pattern)).Select(w => w.Field);

        private static IEnumerable<string> LinksIn(string text) =>
            LinkWords.Where(w => Regex.IsMatch(text, w.Pattern)).Select(w => w.Field);

        /// <summary>플레이버 팩을 켠 사람은 화면에 보이는 새 이름으로 적는다.</summary>
        private static IEnumerable<string> StatusesIn(string text, ForgeFlavor flavor) =>
            RequestStatuses.Where(w => Regex.IsMatch(text, w.Pattern)).Select(w => w.Status)
                .Union(StatusCatalog.Castable.Where(s => text.Contains(flavor.NameOf(s))).Select(s => s.Type));

        private static bool Inflicts(Skill skill, string status) =>
            skill.StatusEffect?.Type == status || skill.Activated?.StatusEffect?.Type == status;
    }
}
