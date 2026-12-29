using System;
using System.Collections.Generic;
using System.Linq;
using NovelDuelist.Core;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace NovelDuelist.Data
{
    /// <summary>AI의 답을 카드 기획으로 옮긴다 (원본 card-forge.js의 normalizeIncomingCardData).</summary>
    public static class PlanReader
    {
        /// <summary>작은 모델이 skill 안에 넣어야 할 것을 밖에 적는 일이 잦다. 이 칸들은 밖에 있어도 받는다.</summary>
        private static readonly string[] OftenMisplaced =
        {
            "damage", "shield", "heal", "multiHit", "drawCards", "manaGain", "statusEffect", "passiveEffect", "destroy", "transform",
            "elementShift", "elementShiftTo", "thornsPercent", "destroyStructure", "disableStructure", "searchDeck", "summonToken",
            "pierceShield", "doubleCastNext", "evolve", "fuseSummon", "flavorText", "isVanilla", "activated",
        };

        /// <summary>카드군 연계의 이름을 효과 칸에 적는 일이 있다. 뜻이 같으므로 제 칸으로 옮긴다.</summary>
        private static readonly (string Wrong, string Right)[] ComboNames = { ("draw", "drawCards"), ("manaCharge", "manaGain") };

        /// <summary>
        /// 효과가 아니라서 장부에 적지 않는 칸. 카드의 다른 칸을 skill 안에 적은 것, 효과를 꾸미는 말, 지시문의 자리표시다.
        /// </summary>
        private static readonly HashSet<string> NotIdeas = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "effect", "effects", "effectType", "type", "value", "target", "power", "buff", "duration", "scope", "keywords", "keyword", "amount", "turns",
            "trigger", "scaling", "action", "id", "icon", "title", "text", "cost", "rarity", "cardType", "element", "elements", "races", "race", "newRace",
            "sex", "attack", "defense", "hp", "visualSeeds", "place", "pose", "subjects", "themeId", "archetype", "sameAs", "evolvesTo",
            "evolveCondition", "fusionMaterials", "proposedEffects", "aura", "효과 칸",
        };

        private const int MaxProposals = 3;

        private static readonly string[] PassiveFields = { "aura", "manaPerTurn", "endTurnShield", "endTurnAoeShield", "endTurnAoeHeal" };

        /// <returns>카드를 읽을 수 없으면 null.</returns>
        public static CardPlan Read(string answer)
        {
            var json = LenientJson.Find(answer);
            if (json == null) return null;
            var skill = SkillOf(json);
            var ideas = new List<EffectIdea>();
            json.Remove("skill");
            var plan = new CardPlan
            {
                Card = LenientJson.Fill(new Card(), json),
                ArtSeeds = Joined(json["visualSeeds"]),
                ArtPlace = Joined(json["place"]),
                ArtPose = Joined(json["pose"]),
                Subjects = json["subjects"]?.Type == JTokenType.Integer ? (int?)Math.Max(0, Math.Min(9, (long)json["subjects"])) : null,
                SameAs = json["sameAs"]?.Type == JTokenType.String ? (string)json["sameAs"] : null,
                NewRace = json["newRace"] is JObject race ? ReadRace(race) : null,
                Ideas = ideas,
                NewArchetype = json["archetype"] is JObject theme ? ReadArchetype(theme) : null,
            };
            foreach (var proposals in new[] { json["proposedEffects"], skill["proposedEffects"] }) ReadProposals(proposals, ideas);
            plan.Card.Skill = ReadSkill(skill, ideas);
            return plan;
        }

        private static JObject SkillOf(JObject json)
        {
            var raw = json["skill"] ?? (json["skills"] as JArray)?.FirstOrDefault() ?? json["ability"];
            var skill = raw as JObject ?? new JObject();
            if (raw is JValue && raw.Type == JTokenType.String) skill["description"] = raw;
            foreach (string key in OftenMisplaced)
                if (skill[key] == null && json[key] != null) skill[key] = json[key];
            return skill;
        }

        private static Skill ReadSkill(JObject json, List<EffectIdea> ideas)
        {
            // 효과를 "effect"나 "effects" 안에 한 겹 더 감싸 적는 일이 있다. 제자리에 적은 것이 이긴다.
            foreach (string wrapper in new[] { "effect", "effects" })
                foreach (var inner in (json[wrapper] is JArray list ? list.OfType<JObject>() : new[] { json[wrapper] as JObject }).ToList())
                    foreach (var field in inner?.Properties().ToList() ?? new List<JProperty>())
                        if (json[field.Name] == null) json[field.Name] = field.Value;
            foreach (var (wrong, right) in ComboNames)
                if (json[right] == null && json[wrong] != null) json[right] = json[wrong];
            // 🐛 수정: 지속 효과 둘 가운데 하나를 passiveEffect 밖에 적으면, 아무 말 없이 사라졌다.
            foreach (string key in PassiveFields.Where(key => json[key] != null))
            {
                var passive = json["passiveEffect"] as JObject;
                if (passive == null) json["passiveEffect"] = passive = new JObject();
                if (passive[key] == null) passive[key] = json[key];
            }
            // 🐛 수정: 상태이상을 "stun": { "duration": 1 }처럼 제 이름의 칸에 적으면 효과가 없는 카드로 읽혀 처음부터 다시 물었다.
            var named = StatusCatalog.All.FirstOrDefault(s => json[s.Type] is JObject);
            if (named != null && json["statusEffect"] == null)
            {
                json["statusEffect"] = json[named.Type];
                json["statusEffect"]["type"] = named.Type;
            }
            if (json["statusEffect"] is JValue name && name.Type == JTokenType.String) json["statusEffect"] = new JObject { ["type"] = name };
            var activated = json["activated"] as JObject;
            json.Remove("activated");
            NoteUnknown(json, typeof(Skill), ideas);
            if (json["passiveEffect"] is JObject lasting) NoteUnknown(lasting, typeof(PassiveEffect), ideas);
            var skill = LenientJson.Fill(new Skill(), json);
            skill.CritChance = Ratio(skill.CritChance);
            skill.LifestealPercent = Ratio(skill.LifestealPercent);
            skill.ExecuteThreshold = Ratio(skill.ExecuteThreshold);
            skill.ThornsPercent = Ratio(skill.ThornsPercent);
            if (activated != null) skill.Activated = ReadSkill(activated, ideas);
            return skill;
        }

        /// <summary>모르는 칸은 카드에 넣을 수 없지만, AI가 무엇을 만들고 싶어 했는지는 남긴다.</summary>
        private static void NoteUnknown(JObject json, Type known, List<EffectIdea> ideas)
        {
            foreach (var field in json.Properties().Where(f => HasValue(f.Value) && !IsKnown(f.Name, known)))
                ideas.Add(new EffectIdea { Name = field.Name, Value = field.Value.ToString(Formatting.None), Source = EffectIdea.UnknownField });
        }

        private static bool IsKnown(string name, Type owner) =>
            NotIdeas.Contains(name) || PassiveFields.Contains(name) || StatusCatalog.Get(name) != null || ComboNames.Any(c => c.Wrong == name)
            || owner.GetFields().Any(f => f.Name.Equals(name, StringComparison.OrdinalIgnoreCase));

        /// <summary>"이 효과는 쓰지 않는다"는 뜻으로 0이나 false를 적는 일이 많다.</summary>
        private static bool HasValue(JToken value)
        {
            switch (value.Type)
            {
                case JTokenType.Null: return false;
                case JTokenType.Boolean: return (bool)value;
                case JTokenType.Integer:
                case JTokenType.Float: return (double)value != 0;
                case JTokenType.String: return !new[] { "", "none", "null", "없음" }.Contains(((string)value).Trim().ToLowerInvariant());
                default: return value.HasValues;
            }
        }

        private static void ReadProposals(JToken token, List<EffectIdea> ideas)
        {
            if (token == null) return;
            foreach (var item in (token as JArray ?? new JArray(token)).Take(MaxProposals))
            {
                var spec = item as JObject;
                string name = spec == null ? item.Type == JTokenType.String ? (string)item : null : Text(spec["name"] ?? spec["effect"] ?? spec["key"]);
                if (string.IsNullOrWhiteSpace(name) || IsKnown(name.Trim(), typeof(Skill))) continue;
                ideas.Add(new EffectIdea { Name = name.Trim(), Note = Text(spec?["description"] ?? spec?["desc"] ?? spec?["why"]) ?? "", Source = EffectIdea.Proposed });
            }
        }

        private static RaceSpec ReadRace(JObject json) => new RaceSpec
        {
            Key = Text(json["key"]), Name = Text(json["name"]), ArtTags = Strings(json["tags"]).ToArray(),
        };

        private static string Text(JToken token) => token?.Type == JTokenType.String ? (string)token : null;

        /// <summary>30이라고 적은 비율도 0.3으로 읽는다.</summary>
        private static double Ratio(double value) => Math.Round(value > 1 ? Math.Min(1, value / 100) : Math.Max(0, value), 2);

        private static Archetype ReadArchetype(JObject json)
        {
            var archetype = LenientJson.Fill(new Archetype(), json);
            archetype.ComboStatuses = Strings(json["statuses"]);
            return archetype;
        }

        private static List<string> Strings(JToken token) =>
            token is JArray array ? array.Where(t => t.Type == JTokenType.String).Select(t => t.ToString()).ToList()
            : token?.Type == JTokenType.String ? new List<string> { token.ToString() } : new List<string>();

        internal static string Joined(JToken token) => string.Join(", ", Strings(token));
    }
}
