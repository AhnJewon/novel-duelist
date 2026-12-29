using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;

namespace NovelDuelist.Core
{
    /// <summary>
    /// AI가 제안한 카드군을 규칙에 맞춘다 (원본 archetype-service.js의 registerNewArchetype).
    /// 모르는 값은 버리고, 영영 터지지 않는 연계는 터지는 모양으로 옮긴다.
    /// </summary>
    public static class ArchetypeFactory
    {
        public const int MaxCombos = 3;
        private const int MaxKeywords = 3;
        private const int MaxSubKeywords = 6;
        private const int MaxStatuses = 3;
        private const int MinConceptLength = 10;
        private const int MaxConceptLength = 400;
        private const string FallbackAction = "archetypeRally";

        private static readonly Dictionary<string, string> Opposites = new Dictionary<string, string>
        {
            ["fire"] = "water", ["water"] = "fire", ["lightning"] = "nature", ["nature"] = "lightning", ["holy"] = "dark", ["dark"] = "holy",
        };

        /// <summary>같은 이름이나 같은 대표 키워드의 카드군. 비슷한 카드군이 불어나면 연계할 카드가 모이지 않는다.</summary>
        public static Archetype FindSame(Archetype draft, IEnumerable<Archetype> existing)
        {
            string name = CardNaming.StripDecorations(draft.Name);
            string keyword = CleanKeyword(draft.Keyword ?? draft.Keywords.FirstOrDefault());
            return existing.FirstOrDefault(a => a.Name == name || (keyword != null && (a.Keyword == keyword || a.Keywords.Contains(keyword))));
        }

        /// <param name="element">첫 카드의 속성. 카드군이 반드시 품는다.</param>
        /// <param name="elementCount">카드군이 품을 속성의 수.</param>
        /// <param name="customRaces">새로 만든 종족. 기본 종족 말고도 카드군이 고를 수 있는 것이다.</param>
        /// <returns>이름이나 키워드를 쓸 수 없으면 null.</returns>
        public static Archetype Create(Archetype draft, string id, string element, int elementCount, List<string> notes,
            IReadOnlyList<RaceSpec> customRaces = null)
        {
            string name = CardNaming.Clip(CardNaming.StripDecorations(draft.Name));
            var keywords = new[] { draft.Keyword }.Concat(draft.Keywords).Select(CleanKeyword).Where(k => k != null)
                .Distinct().Take(MaxKeywords).ToList();
            if (string.IsNullOrEmpty(name) || keywords.Count == 0) return null;

            var archetype = new Archetype
            {
                Id = id,
                Name = name,
                Keyword = keywords[0],
                Keywords = keywords,
                SubKeywords = draft.SubKeywords.Select(CleanKeyword).Where(k => k != null && !keywords.Contains(k))
                    .Distinct().Take(MaxSubKeywords).ToList(),
                Element = element,
                Elements = PickElements(draft.Elements, element, elementCount),
                Description = draft.Description?.Trim(),
                Concept = CleanConcept(draft.Concept),
                ConceptKeywords = draft.ConceptKeywords.Where(ArchetypeRules.KnownConceptKeywords.Contains).Distinct().ToList(),
                Races = draft.Races.Where(r => Races.Find(r, customRaces) != null).Distinct().ToList(),
                ComboStatuses = KnownStatuses(draft.ComboStatuses),
            };
            SettleScope(archetype, draft);
            SettleCombos(archetype, draft, notes);
            archetype.ComboScaling = archetype.Combos[0].Scaling;
            return archetype;
        }

        private static void SettleScope(Archetype archetype, Archetype draft)
        {
            switch (draft.ComboScope)
            {
                case "element":
                case "any":
                    archetype.ComboScope = draft.ComboScope;
                    break;
                case "race":
                    // 종족을 적지 않으면 아무 종족이나 세어, 카드군이라는 말이 뜻을 잃는다.
                    if (archetype.Races.Count > 0) archetype.ComboScope = draft.ComboScope;
                    break;
                case "cardType":
                    if (!CardNaming.IsCardType(draft.ComboScopeValue)) break;
                    archetype.ComboScope = draft.ComboScope;
                    archetype.ComboScopeValue = draft.ComboScopeValue;
                    break;
            }
        }

        private static void SettleCombos(Archetype archetype, Archetype draft, List<string> notes)
        {
            foreach (var raw in draft.Combos)
            {
                var action = ComboAction.Get(raw.Action);
                if (action == null)
                {
                    notes?.Add($"없는 연계를 뺐습니다: {raw.Action}");
                    continue;
                }
                if (archetype.Combos.Count >= MaxCombos || archetype.Combos.Any(c => c.Action == raw.Action)) continue;
                archetype.Combos.Add(new ArchetypeCombo
                {
                    Action = raw.Action,
                    Trigger = ComboText.IsTrigger(raw.Trigger) ? raw.Trigger : "always",
                    Scaling = action.HasPower && ComboText.IsScaling(raw.Scaling) ? raw.Scaling : "flat",
                    Statuses = raw.Statuses != null && KnownStatuses(raw.Statuses) is var own && own.Count > 0 ? own : null,
                });
            }
            if (archetype.Combos.Count == 0) archetype.Combos.Add(new ArchetypeCombo { Action = FallbackAction });

            bool needsStatus = archetype.Combos.Any(c => c.Statuses == null && ComboAction.Get(c.Action).UsesStatus);
            if (needsStatus && archetype.ComboStatuses.Count == 0) archetype.ComboStatuses.Add(StatusFor(archetype.Element));
            // 되풀이할 다른 연계가 없는 반향은 늘 불발이다.
            if (archetype.Combos.All(c => c.Action == "echo")) archetype.Combos.Insert(0, new ArchetypeCombo { Action = FallbackAction });
            SupplyCharges(archetype, notes);
            ReviveVariety(archetype, notes);
            ReviveConceptKeywords(archetype);
        }

        /// <summary>충전을 쓰기만 하면 잔고가 없어 늘 불발이다. 쌓는 연계를 짝으로 붙인다. 쌓기만 하는 카드군에는 터뜨리는 연계를 붙인다.</summary>
        private static void SupplyCharges(Archetype archetype, List<string> notes)
        {
            var combos = archetype.Combos;
            bool Produces(ArchetypeCombo c) => c.Action == "stockpile" || c.Action == "overload";
            bool Spends(ArchetypeCombo c) => c.Action == "discharge" || c.Action == "overload" || (c.Action != "stockpile" && c.Trigger == "charged") || c.Scaling == "perCharge";

            var discharge = combos.Find(c => c.Action == "discharge");
            if (discharge != null && !combos.Any(Produces))
            {
                if (combos.Count < MaxCombos) combos.Insert(0, new ArchetypeCombo { Action = "stockpile" });
                else discharge.Action = "overload";
                notes?.Add("충전을 쌓을 방법이 없어 쌓는 연계를 더했습니다.");
            }
            // 🐛 수정: 쌓기만 하는 카드군은 충전이 가득 차도 아무 일이 없었다.
            var stockpile = combos.Find(c => c.Action == "stockpile");
            if (stockpile != null && !combos.Any(Spends))
            {
                if (combos.Count < MaxCombos) combos.Add(new ArchetypeCombo { Action = "discharge", Trigger = "charged" });
                else stockpile.Action = "overload";
                notes?.Add("쌓은 충전을 쓸 곳이 없어 터뜨리는 연계를 더했습니다.");
            }
            bool hasCharges = combos.Any(Produces);
            foreach (var combo in combos)
            {
                // 쌓는 연계가 충전을 기다리면 영영 시작하지 못한다.
                if (combo.Trigger == "charged" && (!hasCharges || Produces(combo))) combo.Trigger = "always";
                if (combo.Scaling == "perCharge" && !hasCharges) combo.Scaling = "flat";
            }
        }

        /// <summary>키워드가 한 종류뿐이면 "두 종류 이상"은 이루어지지 않는다. 속성이 여럿이면 속성을 센다.</summary>
        private static void ReviveVariety(Archetype archetype, List<string> notes)
        {
            bool manyKeywords = Math.Max(archetype.Keywords.Count, archetype.SubKeywords.Count) >= 2;
            bool manyElements = archetype.Elements.Count >= 2;
            foreach (var combo in archetype.Combos)
            {
                string before = combo.Trigger + combo.Scaling;
                if (combo.Trigger == "keywordVariety" && !manyKeywords) combo.Trigger = "elementVariety";
                if (combo.Scaling == "perKeywordKind" && !manyKeywords) combo.Scaling = "perElementKind";
                if (combo.Trigger == "elementVariety" && !manyElements) combo.Trigger = "always";
                if (combo.Scaling == "perElementKind" && !manyElements) combo.Scaling = "flat";
                if (before != combo.Trigger + combo.Scaling) notes?.Add("이룰 수 없는 연계 조건을 바꿨습니다.");
            }
        }

        private static void ReviveConceptKeywords(Archetype archetype)
        {
            if (archetype.ConceptKeywords.Count > 0)
            {
                bool grantable = archetype.ConceptKeywords.Contains("directAttack") || archetype.ConceptKeywords.Contains("pierceShield");
                if (!grantable && archetype.Combos.Any(c => c.Action == "empower")) archetype.ConceptKeywords.Add("pierceShield");
                return;
            }
            if (archetype.Combos.Any(c => c.Action == "empower" || c.Trigger == "keywordSynergy" || c.Scaling == "perThemeKeyword"))
                archetype.ConceptKeywords.Add("pierceShield");
        }

        private static List<string> PickElements(List<string> wanted, string element, int count)
        {
            var picked = new List<string> { element };
            foreach (string next in (wanted ?? new List<string>()).Concat(Elements.All))
            {
                if (picked.Count >= count) break;
                // 두 속성 카드군은 서로 맞서는 속성을 품지 않는다.
                if (!Elements.IsKnown(next) || picked.Contains(next) || (count == 2 && Opposites[element] == next)) continue;
                picked.Add(next);
            }
            return picked;
        }

        private static List<string> KnownStatuses(IEnumerable<string> types) =>
            types.Where(t => StatusCatalog.Get(t) is var s && s != null && !s.BlocksTurn && !s.Beneficial && t != "gestation")
                .Distinct().Take(MaxStatuses).ToList();

        private static string StatusFor(string element)
        {
            switch (element)
            {
                case "fire": return "burn";
                case "water": return "freeze";
                case "lightning": return "shock";
                case "holy": return "vulnerable";
                case "dark": return "corrosion";
                default: return "poison";
            }
        }

        /// <summary>이름에서 찾을 짧은 낱말. "심연의"처럼 조사가 붙어 오면 뗀다.</summary>
        private static string CleanKeyword(string raw)
        {
            string word = Regex.Replace(raw ?? "", @"[^\p{L}\p{N}]", "");
            if (word.Length >= 3) word = Regex.Replace(word, "의$", "");
            return word.Length >= 2 && word.Length <= 5 ? word : null;
        }

        private static string CleanConcept(string raw)
        {
            string text = Regex.Replace(raw ?? "", @"\s+", " ").Trim();
            if (text.Length < MinConceptLength) return null;
            return text.Length <= MaxConceptLength ? text : text.Substring(0, MaxConceptLength);
        }
    }
}
