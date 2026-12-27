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
        private const int MinRuleTextLength = 9;

        private static readonly (string Pattern, string Why)[] ReactiveWordings =
        {
            (@"(적|상대)[^.。]{0,20}(소환|발동|사용|공격|낼|내면|플레이)[^.。]{0,15}(때|하면|되면|때마다)", "상대 행동에 반응하는 효과"),
            (@"체력이[^.。]{0,15}(이하|미만)[^.。]{0,10}(될\s*때|되면|일\s*때)", "체력을 지켜보는 조건"),
            (@"다음\s*턴에", "다음 턴에 일어나는 효과"),
        };

        private static readonly (string Pattern, string Field)[] RequestWords =
        {
            ("피해|데미지|타격|공격해", "damage"),
            // 🐛 수정: "방어막을 관통"을 방어막을 달라는 말로 읽어, AI에게 한 번 더 묻고 원하지 않은 방어막까지 붙었다.
            (@"(?:방어막|실드|보호막)(?!\s*[을를]?\s*(?:모두|전부)?\s*(?:관통|무시|뚫|부수|부숴|파괴|제거|없애))", "shield"),
            ("회복|치유|힐", "heal"), ("드로우|뽑", "drawCards"),
            ("마나", "manaGain"), (@"연타|연속\s*(?:타격|공격)|번\s*공격", "multiHit"), ("서치|찾아", "searchDeck"), ("파괴|제거", "destroy"),
            (@"토큰|특수\s*소환", "summonToken"), (@"관통|(?:방어막|실드|보호막)\s*[을를]?\s*(?:무시|뚫)", "pierceShield"),
            ("무적", "invulnerableTurns"), ("흡혈", "lifestealPercent"),
        };

        private static readonly (string Pattern, string Status)[] RequestStatuses =
        {
            ("화상", "burn"), ("빙결|동결|얼려", "freeze"), ("기절|스턴", "stun"), ("맹독|중독|독을", "poison"), ("감전", "shock"),
            ("취약", "vulnerable"), ("부식", "corrosion"), ("매혹", "charm"), ("기생", "parasite"), ("공생", "symbiosis"),
        };

        public static List<string> FindProblems(CardPlan plan, DesignBrief brief)
        {
            var problems = new List<string>();
            var skill = plan.Card.Skill;
            string text = skill.Description ?? "";
            if (string.IsNullOrWhiteSpace(plan.Card.Name)) problems.Add("\"name\"이 비어 있다. 카드 이름을 지어라.");
            if (brief.CardType != CardTypes.Trap)
            {
                var wording = ReactiveWordings.FirstOrDefault(w => Regex.IsMatch(text, w.Pattern));
                if (wording.Why != null)
                    problems.Add($"설명문에 {wording.Why}가 있다. 이 카드는 낼 때 바로 일어나는 일만 할 수 있다.");
                if (!string.IsNullOrEmpty(skill.TrapTrigger)) problems.Add("\"trapTrigger\"는 함정 카드에만 쓴다. 빼라.");
            }
            if (brief.Role != EffectRole.Vanilla && !skill.IsVanilla && text.Length >= MinRuleTextLength
                && skill.PassiveEffect == null && skill.Activated == null && !EffectCatalog.AbilitiesIn(skill).Any())
                problems.Add("설명문은 있는데 효과 수치가 하나도 없다. damage, shield, heal 같은 칸에 수치를 넣어라.");
            problems.AddRange(MismatchedNumbers(text, skill));
            problems.AddRange(MissingRequests(brief.Request, skill));
            return problems;
        }

        private static IEnumerable<string> MismatchedNumbers(string text, Skill skill)
        {
            var checks = new[]
            {
                ("damage", skill.Damage * Math.Max(1, skill.MultiHit), skill.Damage, "피해|데미지"),
                ("shield", skill.Shield, skill.Shield, "방어막|실드"),
                ("heal", skill.Heal, skill.Heal, "회복|치유"),
            };
            foreach (var (field, total, each, words) in checks)
            {
                var match = Regex.Match(text, $@"(\d+)\s*(?:의|을|를)?\s*(?:{words})");
                if (total > 0 && match.Success && match.Groups[1].Value != total.ToString() && match.Groups[1].Value != each.ToString())
                    yield return $"설명문의 {match.Groups[1].Value}이 {field} 값 {each}과 다르다. 수치를 정한 뒤 설명문에 그대로 옮겨라.";
            }
        }

        private static IEnumerable<string> MissingRequests(ForgeRequest order, Skill skill)
        {
            string request = order.EffectRequest;
            if (string.IsNullOrWhiteSpace(request)) yield break;
            var active = new HashSet<string>(EffectCatalog.ActiveIn(skill).Select(e => e.Key));
            if (skill.Activated != null) active.UnionWith(EffectCatalog.ActiveIn(skill.Activated).Select(e => e.Key));
            var missing = FieldsIn(request).Where(field => !active.Contains(field))
                .Concat(StatusesIn(request, order.Flavor).Where(status => !Inflicts(skill, status)).Select(status => $"statusEffect.type = {status}"))
                .ToList();
            if (missing.Count > 0) yield return $"요청한 효과가 빠졌다: {string.Join(", ", missing)}. 설명문에만 적지 말고 그 칸에 수치를 넣어라.";
        }

        /// <summary>글에 구체적인 효과가 적혀 있는가.</summary>
        internal static bool NamesEffect(string text, ForgeFlavor flavor) =>
            !string.IsNullOrWhiteSpace(text) && (FieldsIn(text).Any() || StatusesIn(text, flavor).Any());

        private static IEnumerable<string> FieldsIn(string text) =>
            RequestWords.Where(w => Regex.IsMatch(text, w.Pattern)).Select(w => w.Field);

        /// <summary>플레이버 팩을 켠 사람은 화면에 보이는 새 이름으로 적는다.</summary>
        private static IEnumerable<string> StatusesIn(string text, ForgeFlavor flavor) =>
            RequestStatuses.Where(w => Regex.IsMatch(text, w.Pattern)).Select(w => w.Status)
                .Union(StatusCatalog.Castable.Where(s => text.Contains(flavor.NameOf(s))).Select(s => s.Type));

        private static bool Inflicts(Skill skill, string status) =>
            skill.StatusEffect?.Type == status || skill.Activated?.StatusEffect?.Type == status;
    }
}
