using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text;

namespace NovelDuelist.Core
{
    /// <summary>
    /// AI에게 보낼 카드 기획 지시문 (원본 card-forge.js). 선택지는 모두 엔진의 표에서 만든다. 손으로 적으면 표와 갈라진다.
    /// 이 카드에 해당하는 규칙만 싣는다. 다른 종류의 규칙까지 보내면 작은 모델이 섞어 쓴다.
    /// </summary>
    public static class ForgePrompt
    {
        private const int MaxListedArchetypes = 20;

        private static readonly Dictionary<string, string> TypeRules = new Dictionary<string, string>
        {
            [CardTypes.Unit] = "소환수다. 전장에 남아 매 턴 공격한다. 효과는 낼 때 한 번 일어난다.",
            [CardTypes.Spell] = "주문이다. 낼 때 한 번 발동하고 사라진다. 효과 한두 개에 힘을 모은다.",
            [CardTypes.Trap] = "함정이다. 뒷면으로 세트해 두면 조건이 맞을 때 저절로 발동한다. 조건이 있는 만큼 효과를 두세 개 담을 수 있다.",
            [CardTypes.Structure] = "건축물이다. 판에 깔리는 장소이고 공격하지 않는다. 가치는 전장에 있는 동안 이어지는 passiveEffect에서 나온다.",
        };

        /// <summary>그림의 세 칸에 무엇을 적는가. 예시가 곧 모양이라 종류마다 다르게 보여 준다.</summary>
        private static readonly Dictionary<string, (string Seeds, string Place, string Pose)> ArtRules = new Dictionary<string, (string, string, string)>
        {
            [CardTypes.Unit] = ("이 개체의 생김새, 옷, 무기. 예: crimson knight, flaming katana, scarred face",
                "이 개체가 있는 곳과 그 배경, 날씨, 시간. 예: burning fortress gate, night sky, drifting embers",
                "단부루 구도(upper body, cowboy shot, full body, wide shot 중 하나)와 동작 하나. 예: cowboy shot, resting sword on shoulder"),
            [CardTypes.Spell] = ("누가 무엇을 하고 무슨 일이 벌어지는가. 예: priestess raises a glowing sigil, demon recoiling, shockwave",
                "그 일이 벌어지는 곳. 예: ruined hall, broken pillars",
                "단부루 구도(wide shot, from below, from above, dutch angle 등)와 움직임. 예: wide shot, dynamic angle, outstretched arm"),
            [CardTypes.Trap] = ("함정이 발동하는 순간. 걸려드는 쪽과 걸어 둔 쪽이 함께 나온다. 예: knight caught in chains, assassin watching from shadow",
                "함정이 놓인 곳. 예: narrow stone corridor, torchlight",
                "단부루 구도(dutch angle, from below, wide shot 등)와 움직임. 예: dutch angle, lunging forward, falling"),
            [CardTypes.Structure] = ("건물이나 지형의 모양, 규모, 재질. 예: obsidian spire, cracked stone steps, glowing windows",
                "둘레의 땅과 하늘, 날씨. 예: storm clouds, barren wasteland, distant mountains",
                "보는 자리. 예: wide shot, from below"),
        };

        /// <summary>효과마다 AI가 채울 칸. 진화와 융합은 짝이 될 카드가 있어야 해서, 사람이 적었을 때만 권한다. 수치는 효과 하나에 쓸 수 있는 힘 안에서 권한다.</summary>
        private static readonly Dictionary<string, Func<RarityRules, double, string>> EffectFields = new Dictionary<string, Func<RarityRules, double, string>>
        {
            ["damage"] = (r, power) => $"\"damage\": {Within(r.Damage, power * 10)}  적에게 주는 피해",
            ["shield"] = (r, power) => $"\"shield\": {Within(r.Shield, power * 8)}  내 방어막",
            ["heal"] = (r, power) => $"\"heal\": {Within(r.Heal, power * 8)}  내 체력 회복",
            ["statusEffect"] = (r, power) => "\"statusEffect\": {\"type\": 상태이상, \"duration\": 1~3, \"value\": 3~8}  적에게 거는 상태이상. 목록에 \"세기 없음\"이면 value를 뺀다",
            ["drawCards"] = (r, power) => $"\"drawCards\": {(power < 2.7 ? "1" : "1~2")}  카드를 뽑는다",
            ["manaGain"] = (r, power) => $"\"manaGain\": {(power < 2.7 ? "1" : "1~2")}  마나를 얻는다",
            ["multiHit"] = (r, power) => "\"multiHit\": 2~3  피해를 여러 번 나눠 준다 (damage와 함께)",
            ["critChance"] = (r, power) => "\"critChance\": 0.2~0.4  치명타 확률 (damage와 함께)",
            ["directAttack"] = (r, power) => "\"directAttack\": true  전장을 무시하고 본체를 공격할 수 있다",
            ["isAoeSpell"] = (r, power) => "\"targetScope\": \"all\"  효과가 전체에 닿는다",
            ["lifestealPercent"] = (r, power) => "\"lifestealPercent\": 0.2~0.5  준 피해만큼 회복한다 (damage와 함께)",
            ["pierceShield"] = (r, power) => "\"pierceShield\": true  방어막을 뚫는다 (damage와 함께)",
            ["executeThreshold"] = (r, power) => "\"executeThreshold\": 0.2~0.3  체력이 이 비율 아래인 적에게 피해가 두 배 (damage와 함께)",
            ["doubleCastNext"] = (r, power) => "\"doubleCastNext\": true  다음 카드의 효과가 두 번 발동한다",
            ["destroy"] = (r, power) => "\"destroy\": 1  적 소환수를 파괴한다",
            ["destroyStructure"] = (r, power) => "\"destroyStructure\": 1  적 건축물을 파괴한다",
            ["disableStructure"] = (r, power) => "\"disableStructure\": 1  적 건축물을 멈춘다",
            ["transform"] = (r, power) => "\"transform\": 1  적 소환수를 양으로 바꾼다",
            ["elementShift"] = (r, power) => "\"elementShift\": 1, \"elementShiftTo\": 속성  내 카드의 속성을 바꾼다",
            ["searchDeck"] = (r, power) => "\"searchDeck\": 1  덱에서 카드를 가져온다",
            ["discardCard"] = (r, power) => "\"discardCard\": true  상대 손패를 버리게 한다",
            ["summonToken"] = (r, power) => $"\"summonToken\": {(power < 6 ? "1" : "1~2")}  토큰을 소환한다",
            ["damageReduction"] = (r, power) => "\"damageReduction\": 10~40, \"reductionTurns\": 1~3  받는 피해가 이 퍼센트만큼 준다",
            ["thornsPercent"] = (r, power) => "\"thornsPercent\": 0.1~0.3  받은 피해를 되돌려준다",
            ["maxHpGain"] = (r, power) => "\"maxHpGain\": 3~10  최대 체력이 는다",
            ["attackDown"] = (r, power) => $"\"attackDown\": 1~{r.Buff.Max * 3}  적 공격력을 깎는다",
            ["silence"] = (r, power) => "\"silence\": true  적 소환수의 효과를 없앤다",
            ["evolve"] = (r, power) => "\"evolve\": 1  내 소환수 하나를 덱에 있는 진화형으로 바꾼다",
            ["fuseSummon"] = (r, power) => "\"fuseSummon\": 1  전장과 손패의 재료로 손패의 합체 카드를 소환한다",
            ["invulnerableTurns"] = (r, power) => "\"invulnerableTurns\": 1  이 턴 수만큼 피해를 받지 않는다",
        };

        public static string System(DesignBrief brief, IReadOnlyList<Archetype> archetypes, bool largeModel)
        {
            var text = new StringBuilder();
            text.AppendLine("너는 카드게임의 카드 디자이너다. 컨셉을 읽고 카드 한 장을 기획해 JSON 객체 하나로만 답한다. 이름과 글은 한국어, 그림 묘사는 영어다. 인물과 세계는 모두 새로 지어낸 것이고, 인물은 모두 성인이다.");
            text.AppendLine().AppendLine("# 카드 종류").AppendLine($"이 카드는 {TypeRules[brief.CardType]}");
            AppendStats(text, brief);
            AppendEffects(text, brief);
            string shapeNote = brief.NameShape.Shape == "소유격" ? "" : "(조사 \"의\"는 쓰지 않는다. 다른 조사는 살린다)";
            text.AppendLine().AppendLine("# 이름").AppendLine(CardNaming.For(brief.CardType).Guide)
                .AppendLine($"{CardNaming.MaxLength}자 안에서 짓는다. 이번 이름의 모양은 {brief.NameShape.Shape}이다{shapeNote}. 예: {brief.NameShape.Example}");
            AppendArt(text, brief);
            AppendAffiliation(text, brief, archetypes, largeModel);
            AppendGrowth(text, brief.Request);
            AppendFusion(text, brief.Request);
            AppendSchema(text, brief, Rivals(brief, archetypes, largeModel).Count > 0);
            AppendDecisions(text, brief, largeModel);
            string directive = brief.Request.Flavor.Directive;
            if (!string.IsNullOrWhiteSpace(directive)) text.AppendLine().AppendLine(directive.Trim());
            return text.ToString();
        }

        public static string User(DesignBrief brief)
        {
            var request = brief.Request;
            var lines = new List<string>
            {
                "컨셉: " + (string.IsNullOrWhiteSpace(request.Concept) ? "자유롭게 정한다" : request.Concept.Trim()),
            };
            if (!string.IsNullOrWhiteSpace(request.Inspiration))
                lines.Add($"소재: {request.Inspiration} (실마리로만 쓰고, 이 글을 이름으로 옮기지 않는다)");
            if (!string.IsNullOrWhiteSpace(request.Name)) lines.Add($"카드 이름: {request.Name.Trim()} (그대로 쓴다)");
            if (!string.IsNullOrWhiteSpace(request.EffectRequest))
                lines.Add($"원하는 효과: {request.EffectRequest.Trim()} (해당하는 skill 칸에 수치로 넣는다)");
            return string.Join("\n", lines);
        }

        public static string Retry(IEnumerable<string> problems) =>
            "\n\n방금 만든 카드에 문제가 있다. 같은 컨셉을 지키면서 아래만 고쳐 JSON을 다시 출력하라.\n"
            + string.Join("\n", problems.Select((p, i) => $"{i + 1}. {p}"));

        private static IntRange Within(IntRange range, double most) => new IntRange(range.Min, range.Clamp((int)Math.Min(range.Max, most)));

        /// <summary>AI가 능력치를 고르는 카드인가. 주문과 함정은 몸이 없고, 낮은 마나의 몸은 게임이 정한다.</summary>
        private static bool HasStats(DesignBrief brief) =>
            brief.CardType == CardTypes.Structure || (brief.CardType == CardTypes.Unit && !brief.BodyIsSet);

        private static void AppendStats(StringBuilder text, DesignBrief brief)
        {
            var (attack, defense, hp) = brief.Body;
            if (!HasStats(brief)) return;
            text.AppendLine().AppendLine("# 능력치");
            if (brief.CardType == CardTypes.Unit) text.AppendLine($"attack {attack}, defense {defense}, hp {hp}");
            else text.AppendLine($"attack 0, defense {defense}, hp {hp}");
        }

        private static void AppendEffects(StringBuilder text, DesignBrief brief)
        {
            if (brief.Role == EffectRole.Vanilla) return;
            var rules = RarityRules.Get(brief.Rarity);
            int rank = RarityRules.Rank(brief.Rarity);
            bool isStructure = brief.CardType == CardTypes.Structure;
            var usable = UsableEffects(brief).ToList();

            text.AppendLine().AppendLine("# skill에 쓸 수 있는 효과");
            if (isStructure) AppendPassives(text, brief, rules, rank);
            text.AppendLine(isStructure ? "아래는 건립할 때 한 번 일어나는 효과다. 없어도 된다." : "컨셉에 맞는 것만 골라 쓰고, 나머지 칸은 적지 않는다.");
            foreach (var effect in usable)
                text.AppendLine("- " + EffectFields[effect.Key](rules, brief.Wanted.Contains(effect.Key) ? double.MaxValue : brief.PowerForEffect));
            if (usable.Any(e => e.Key == "multiHit"))
                text.AppendLine($"damage와 multiHit를 곱한 값은 {CardForge.BurstCap(brief.Rarity, brief.Cost)}을 넘지 않는다.");
            if (usable.Any(e => e.Key == "statusEffect"))
            {
                var castable = StatusCatalog.Castable
                    // 이로운 순환은 산 몸이 품어야 해서 소환수만 쓴다.
                    .Where(s => brief.CardType == CardTypes.Unit || !s.Beneficial || !StatusCycle.IsCycle(s.Type))
                    .ToList();
                text.AppendLine("상태이상: " + string.Join(", ", castable
                    .Select(s => $"{s.Type}({brief.Request.Flavor.NameOf(s)}{(s.DefaultValue == 0 ? ", 세기 없음" : "")}"
                        + $"{(s.Beneficial ? ", 아군에게. 적을 해치는 효과와 함께 쓰지 못한다" : "")})")));
                string packNotes = DescribePackStatuses(castable, brief.Request.Flavor);
                if (packNotes.Length > 0) text.AppendLine("추가/변경 상태이상 효과: " + packNotes);
            }
        }

        private static string DescribePackStatuses(IEnumerable<StatusSpec> castable, ForgeFlavor flavor)
        {
            var items = new List<string>();
            foreach (var s in castable)
            {
                var baseSpec = StatusCatalog.BaseOf(s.Type);
                var parts = new List<string>();
                if (baseSpec == null)
                {
                    if (s.BlocksTurn) parts.Add("행동 불가");
                    if (s.Dot) parts.Add("지속 피해");
                    if (s.WeakensAttack) parts.Add("공격력 약화");
                    if (s.WeakensDefense) parts.Add("방어력 약화");
                    if (s.BonusOnHit) parts.Add("피격 추가 피해");
                    if (s.Chains) parts.Add("진영 연쇄");
                    if (s.DamageTakenMultiplier > 1)
                        parts.Add($"받는 피해 {s.DamageTakenMultiplier.ToString(CultureInfo.InvariantCulture)}배");
                    if (s.ForcedTarget != null) parts.Add(DescribeForcedTarget(s.ForcedTarget));
                    if (s.OnHitGain?.Type != null) parts.Add(DescribeOnHitGain(s.OnHitGain, flavor));
                }
                else
                {
                    if (s.ForcedTarget != baseSpec.ForcedTarget && s.ForcedTarget != null)
                        parts.Add(DescribeForcedTarget(s.ForcedTarget));
                    if (s.OnHitGain?.Type != baseSpec.OnHitGain?.Type && s.OnHitGain?.Type != null)
                        parts.Add(DescribeOnHitGain(s.OnHitGain, flavor));
                }
                if (parts.Count > 0) items.Add($"{s.Type}({flavor.NameOf(s)})={string.Join("·", parts)}");
            }
            return string.Join(", ", items);
        }

        private static string DescribeForcedTarget(string forcedTarget)
        {
            switch (forcedTarget)
            {
                case StatusSpec.ToOtherSex: return "이성 대상 공격 강제";
                case StatusSpec.ToSource: return "시전자 대상 공격 강제";
                default: return forcedTarget;
            }
        }

        private static string DescribeOnHitGain(OnHitGain gain, ForgeFlavor flavor)
        {
            var spec = StatusCatalog.Get(gain.Type);
            string name = spec != null ? flavor.NameOf(spec) : gain.Type;
            return $"{((gain.ToSelf ?? true) ? "공격 시 " : "피격 시 ")}{name} 부여";
        }

        /// <summary>🐛 수정: 장소와 자세를 묻지 않아, 컨셉에 적은 배경이 그림에 나오지 않았다.</summary>
        private static void AppendArt(StringBuilder text, DesignBrief brief)
        {
            var (seeds, place, pose) = ArtRules[brief.CardType];
            text.AppendLine().AppendLine("# 그림").AppendLine("컨셉에 적힌 사물과 장소가 그림에 모두 보이게 한다. 단부루 태그처럼 짧은 영어 구절을 쉼표로 나눠 적는다. "
                + "컨셉에 나온 건물이나 지형은 place의 맨 앞에 lighthouse처럼 낱말 하나로 적고, pose에는 full body shot 대신 upper body·cowboy shot·full body·wide shot 같은 단부루 구도 태그를 쓴다.");
            text.AppendLine("- visualSeeds: " + seeds);
            text.AppendLine("- place: " + place);
            text.AppendLine("- pose: " + pose);
        }

        internal static IEnumerable<EffectSpec> UsableEffects(DesignBrief brief) =>
            EffectCatalog.All.Where(e => brief.Allows(e) && RarityRules.Rank(e.MinRarity) <= RarityRules.Rank(brief.Rarity)
                && EffectFields.ContainsKey(e.Key) && (e.Key != "directAttack" || brief.CardType == CardTypes.Unit)
                && (brief.Wanted.Contains(e.Key) || (e.Key != "evolve" && e.Key != "fuseSummon" && IsAffordable(e, brief.EffectRoom))));

        /// <summary>담을 수 없는 효과를 권하면 AI가 그것을 중심으로 카드를 짜고, 정산이 빼 버린다.</summary>
        private static bool IsAffordable(EffectSpec effect, double room) =>
            effect.BaseCost + (BudgetFitter.NeedsDamage.Contains(effect.Key) || effect.Key == "pierceShield" || effect.Key == "isAoeSpell" ? 1 : 0)
            <= Math.Max(2, room);

        private static void AppendPassives(StringBuilder text, DesignBrief brief, RarityRules rules, int rank)
        {
            text.AppendLine("passiveEffect를 반드시 하나 넣는다.");
            text.AppendLine($"- {{\"aura\": {{\"scope\": \"all|archetype|element|cardType\", \"attackBonus\": 1~{StructurePassives.AttackCap(brief.Rarity, brief.Cost)}}}}}  "
                + $"전장에 있는 동안 아군이 강해진다. attackBonus 대신 defenseBonus(1~{rules.Buff.Max})나 damageReduction(5~40)도 된다. 범위가 좁으면 더 크게 줄 수 있다.");
            if (rank < RarityRules.Rank("epic")) return;
            text.AppendLine("- {\"manaPerTurn\": 1}  턴마다 마나를 더 얻는다");
            text.AppendLine($"- {{\"endTurnShield\": {rules.Shield}}}  턴이 끝날 때 본체 방어막");
            text.AppendLine($"- {{\"endTurnAoeHeal\": {rules.Heal}}}  턴이 끝날 때 본체 회복");
        }

        private static void AppendAffiliation(StringBuilder text, DesignBrief brief, IReadOnlyList<Archetype> archetypes, bool largeModel)
        {
            text.AppendLine().AppendLine("# 카드군");
            switch (brief.Request.Affiliation)
            {
                case Affiliation.None:
                    text.AppendLine(brief.Request.IsStaple
                        ? "어느 덱에나 들어가는 카드다. 한 가지 쓰임이 분명하고, 이름과 소재는 도구, 현상, 계약, 떠돌이처럼 어느 세계에나 있을 만한 것으로 정한다."
                        : "어느 카드군에도 속하지 않는 카드다. 홀로 읽히는 카드로 만든다.");
                    break;
                case Affiliation.Existing:
                    AppendMembership(text, brief);
                    break;
                case Affiliation.New:
                    AppendFounding(text, brief, archetypes, largeModel);
                    break;
                default:
                    text.AppendLine("컨셉과 잘 맞는 카드군이 있으면 themeId에 그 id를 적는다. 없으면 null이다.");
                    foreach (var a in archetypes.Take(MaxListedArchetypes))
                        text.AppendLine(ListLine(a));
                    break;
            }
        }

        private static string ListLine(Archetype a) =>
            $"  {a.Id}: {a.Name} [{string.Join("·", ArchetypeRules.ElementsOf(a).Select(Elements.NameOf))}] {Shorten(a.Concept ?? a.Description, 60)}";

        private static void AppendMembership(StringBuilder text, DesignBrief brief)
        {
            var a = brief.Request.Archetype;
            text.AppendLine($"[{a.Name}] 카드군의 카드다. 같은 카드군의 다른 카드와 함께 쓰일 것을 생각하며 만든다.");
            text.AppendLine($"정체성: {a.Concept ?? a.Description ?? a.Name}");
            text.AppendLine($"속성: {string.Join(", ", ArchetypeRules.ElementsOf(a))}. element는 이 가운데 하나다.");
            foreach (string combo in ComboText.Describe(a)) text.AppendLine("연계: " + combo);
            var style = DeckStyle.Of(a);
            text.AppendLine($"덱의 모양: {style.Label}. {style.Summary}");
            if (brief.KeywordInName && a.Keywords.Count > 0)
                text.AppendLine($"다음 낱말 가운데 하나를 이름에 담는다. 자리는 자유다: {string.Join(", ", a.Keywords)}");
        }

        /// <summary>진화는 같은 존재가 자라는 것이다. 앞뒤 카드의 이름과 생김새가 이어지게 한다.</summary>
        private static void AppendGrowth(StringBuilder text, ForgeRequest request)
        {
            if (!request.GrowsLater && request.EvolvesFrom == null && request.EvolvesTo == null) return;
            text.AppendLine().AppendLine("# 진화");
            if (request.EvolvesTo != null)
            {
                text.AppendLine($"이 카드는 이미 있는 [{request.EvolvesTo.Name}] 카드로 진화한다. 같은 존재가 아직 덜 자란 모습이라 이름의 소재, 생김새, 세계가 이어져야 한다. 이름은 다르게 짓는다. 유충, 묘목, 견습, 알처럼 작고 어린 모습으로 만든다.");
                text.AppendLine("자란 뒤의 카드: " + Portrait(request.EvolvesTo, request));
                return;
            }
            if (request.GrowsLater)
            {
                text.AppendLine("이 카드는 나중에 더 강한 카드로 진화한다. 유충, 묘목, 견습, 알처럼 아직 덜 자란 모습으로 만들고, 무엇으로 자랄지 짐작할 실마리를 생김새에 남긴다. 효과는 하나 이하로 한다.");
                return;
            }
            var before = request.EvolvesFrom;
            text.AppendLine($"이 카드는 [{before.Card.Name}] 카드의 다음 단계다. 같은 존재가 다 자란 모습이라 이름의 소재, 생김새, 세계가 이어져야 한다. 이름은 다르게 짓는다. 크고 완성된 모습으로 만든다.");
            if (!string.IsNullOrWhiteSpace(before.ArtSeeds)) text.AppendLine($"앞 단계의 생김새: {before.ArtSeeds}");
            string flavor = before.Card.Skill?.FlavorText;
            if (!string.IsNullOrWhiteSpace(flavor)) text.AppendLine($"앞 단계의 이야기: {flavor}");
        }

        private static void AppendFusion(StringBuilder text, ForgeRequest request)
        {
            if (!request.IsFusion) return;
            text.AppendLine().AppendLine("# 합체");
            text.AppendLine("이 카드는 아래의 카드가 합쳐져 태어난 하나의 존재다. 재료마다 생김새나 힘을 하나씩 물려받고, 재료보다 크고 강한 모습이다. 이름은 재료의 이름을 이어 붙이지 않고 새로 짓는다. 그림에는 합쳐진 뒤의 모습만 나온다.");
            foreach (var material in request.FusionMaterials) text.AppendLine("- 재료: " + Portrait(material, request));
        }

        /// <summary>보관함의 카드를 AI에게 소개한다. 그림 묘사는 저장하지 않으므로 이름과 글로 짐작하게 한다.</summary>
        private static string Portrait(Card card, ForgeRequest request)
        {
            var parts = new List<string> { Elements.NameOf(card.Element) };
            parts.AddRange((card.Races ?? new List<string>()).Select(request.FindRace).Where(r => r != null).Select(request.Flavor.NameOf));
            string text = $"[{card.Name}] {string.Join(", ", parts)}";
            // 효과 없는 카드는 이야기가 설명 칸에 적혀 있다.
            foreach (string line in new[] { card.Skill?.FlavorText, card.Skill?.Description }.Where(l => !string.IsNullOrWhiteSpace(l)).Distinct())
                text += ". " + Shorten(line.Trim().Replace("\n", " "), 80);
            return text;
        }

        private static void AppendFounding(StringBuilder text, DesignBrief brief, IReadOnlyList<Archetype> archetypes, bool largeModel)
        {
            text.AppendLine("새 카드군을 만들고, 이 카드를 그 첫 장으로 만든다. archetype 칸을 채운다.");
            if (!string.IsNullOrWhiteSpace(brief.Request.ArchetypeConcept))
                text.AppendLine($"- 이 카드군은 사람이 정했다. 뜻을 줄이거나 바꾸지 않고, concept, 연계, 그림을 모두 여기에 맞춘다: {brief.Request.ArchetypeConcept}");
            // 🐛 수정: 이름을 따로 말하지 않던 때는 사람이 적은 컨셉의 첫 문장이 그대로 이름이 되고 길이에서 잘렸다.
            text.AppendLine("- name(카드군 이름): 이 무리를 부르는 짧은 이름을 두세 낱말, 열 글자 안팎으로 새로 짓는다. 사람이 이름을 적어 두었으면 그 이름을 쓴다.");
            text.AppendLine($"- keywords: 카드 이름에 들어갈 2~4글자 낱말 {brief.NewKeywordCount}개. 이 카드의 이름에도 그 가운데 하나를 담는다.");
            text.AppendLine($"- elements: 속성 {brief.NewElementCount}개");
            text.AppendLine("- concept: 2~4문장. 누구인지, 덱이 어떻게 이기는지, 카드끼리 어떻게 맞물리는지, 그림의 공통된 인상");
            text.AppendLine(largeModel
                ? "- combos: 연계 1~2개. 두 개라고 더 세지지 않는다. 쌓고 터뜨리는 것처럼 박자가 있을 때만 둘을 쓴다."
                : "- combos: 연계 1개");
            text.AppendLine("  action: " + string.Join(", ", ComboAction.All.Select(a => $"{a.Key}({a.Effect})")));
            text.AppendLine("  trigger: " + string.Join(", ", ComboText.Triggers.Select(t => $"{t}({ComboText.Condition(t)})")));
            text.AppendLine("  scaling: flat(고정), " + string.Join(", ", ComboText.ScalingKeys));
            text.AppendLine("- statuses: 상태이상을 쓰는 연계일 때만 " + string.Join(", ", StatusCatalog.Castable
                .Where(s => !s.BlocksTurn && !s.Beneficial).Select(s => $"{s.Type}({brief.Request.Flavor.NameOf(s)})")));
            var rivals = Rivals(brief, archetypes, largeModel);
            if (rivals.Count == 0) return;
            text.AppendLine("- sameAs: 네가 지은 카드군이 아래 가운데 하나와 이름만 다르고 같은 무리일 때만 그 id를 적는다. "
                + "속성이나 직업 하나가 겹치는 정도면 다른 카드군이니 null이다. sameAs를 적어도 archetype은 채운다.");
            foreach (var a in rivals) text.AppendLine(ListLine(a));
        }

        /// <summary>작은 모델에는 묻지 않는다. 있는 것을 고를 수 있으면 늘 그것을 골라, 새 카드군이 나오지 않는다.</summary>
        private static IReadOnlyList<Archetype> Rivals(DesignBrief brief, IReadOnlyList<Archetype> archetypes, bool largeModel) =>
            brief.Request.Affiliation != Affiliation.New || !largeModel ? new Archetype[0]
                : archetypes.Where(a => brief.Request.Element == null || ArchetypeRules.ElementsOf(a).Contains(brief.Request.Element)).Take(MaxListedArchetypes).ToArray();

        private static void AppendSchema(StringBuilder text, DesignBrief brief, bool asksSame)
        {
            text.AppendLine().AppendLine("# 출력 형식").AppendLine("줄바꿈과 들여쓰기 없이 한 줄로 쓴다.").AppendLine("{");
            text.AppendLine("  \"name\": \"카드 이름\",");
            text.AppendLine($"  \"element\": \"{string.Join("|", Elements.All)}\",");
            if (brief.CardType == CardTypes.Unit)
            {
                text.AppendLine(brief.FoundsRace
                    ? "  \"newRace\": {\"key\": \"영어 소문자 낱말\", \"name\": \"한국어 이름 2~5자\", \"tags\": [\"단부루 태그 3~5개\"]},"
                    : $"  \"races\": [\"{string.Join("|", Races.AllWith(brief.Request.CustomRaces).Select(r => r.Key))}\"],");
                text.AppendLine($"  \"sex\": \"{BodySex.Female}|{BodySex.Male}|{BodySex.None}\",");
            }
            text.AppendLine("  \"visualSeeds\": \"영어 구절 3~6개\", \"place\": \"영어 구절 2~4개\", \"pose\": \"영어 구절 2~3개\","
                + (brief.SubjectsAreOpen ? " \"subjects\": 1," : ""));
            if (brief.Request.Affiliation == Affiliation.Auto) text.AppendLine("  \"themeId\": \"카드군 id 또는 null\",");
            if (brief.Request.Affiliation == Affiliation.New)
                text.AppendLine("  \"archetype\": {\"name\": \"카드군 이름\", \"keywords\": [], \"elements\": [], \"concept\": \"\", "
                    + "\"combos\": [{\"action\": \"\", \"trigger\": \"\", \"scaling\": \"\"}], \"statuses\": []},"
                    + (asksSame ? " \"sameAs\": \"카드군 id 또는 null\"," : ""));
            if (HasStats(brief)) text.AppendLine("  \"attack\": 0, \"defense\": 0, \"hp\": 0,");
            string activated = brief.HasActivated
                ? ", \"activated\": {\"name\": \"기동 효과 이름\", \"activationCost\": \"none|discardHand|sacrificeMinion|payHp\", \"효과 칸\": 수치}" : "";
            text.AppendLine(brief.Role == EffectRole.Vanilla
                ? "  \"skill\": {\"isVanilla\": true, \"flavorText\": \"세계관 한 줄, 40자 이내\"}"
                : $"  \"skill\": {{\"name\": \"효과 이름\", 고른 효과의 칸과 수치, \"flavorText\": \"세계관 한 줄, 40자 이내\"{activated}}}");
            if (brief.Idea != IdeaAsk.No) text.AppendLine("  , \"proposedEffects\": [{\"name\": \"영어 이름\", \"description\": \"무엇을 하는 효과인가\"}]");
            text.AppendLine("}");
            if (!brief.HasActivated) return;
            // 🐛 수정: "가벼운 효과 하나"라고만 해서, 모델이 "effect" 같은 칸을 지어내 그 안에 적었다.
            var fields = UsableEffects(brief).Where(e => !BudgetFitter.NotActivatable.Contains(e.Key)).Select(e => e.Key);
            text.AppendLine("activated는 전장에 있는 동안 플레이어가 턴마다 눌러 쓰는 가벼운 효과 하나다. 효과 칸은 skill과 똑같이 적고, 다른 칸으로 감싸지 않는다.");
            text.AppendLine($"activationCost는 쓸 때마다 치르는 대가다. payHp는 내 체력 {BattleRules.PayHpCost}, discardHand는 손패 1장, sacrificeMinion은 내 소환수 1체다. 대가보다 얻는 것이 커야 하고, 작은 효과면 none으로 둔다.");
            text.AppendLine("activated에 쓸 수 있는 칸: " + string.Join(", ", fields));
        }

        /// <summary>정해진 것은 맨 끝에 둔다. 작은 모델은 마지막에 읽은 것을 가장 잘 지킨다.</summary>
        private static void AppendDecisions(StringBuilder text, DesignBrief brief, bool largeModel)
        {
            text.AppendLine().AppendLine("# 이 카드에서 이미 정해진 것");
            text.AppendLine($"- 등급 {brief.Rarity}, 마나 {brief.Cost}");
            if (brief.Role != EffectRole.Vanilla)
                text.AppendLine($"- 효과는 {brief.MaxEffects}개까지 담을 수 있다{(brief.CardType == CardTypes.Structure ? " (passiveEffect 포함)" : "")}. "
                    + (brief.Request.AllowOverBudget
                        ? "예산을 넘겨도 되는 카드다. 컨셉과 원하는 효과에 적힌 것을 줄이지 말고 모두 담는다. 적히지 않은 것으로 키우지는 않는다."
                        : "컨셉에 적힌 효과를 먼저 넣는다. 더 넣으면 게임이 빼 버린다."));
            if (brief.Request.Element != null) text.AppendLine($"- 속성: {brief.Request.Element}");
            if (brief.FoundsRace) AppendRaceFounding(text, brief.Request);
            else if (brief.CardType == CardTypes.Unit && !brief.RaceIsOpen)
                text.AppendLine(brief.Race == null ? "- 종족: 없음. races는 빈 배열이다." : $"- 종족: {brief.Race} ({brief.Request.Flavor.NameOf(brief.Request.FindRace(brief.Race))})");
            else if (brief.CardType == CardTypes.Unit && brief.RaceIsOpen)
            {
                // 새로 만든 종족은 영어 키만 보아서는 무엇인지 알 수 없다.
                var renamed = Races.AllWith(brief.Request.CustomRaces)
                    .Where(r => Races.Get(r.Key) == null || brief.Request.Flavor.NameOf(r) != r.Name)
                    .Select(r => $"{r.Key}({brief.Request.Flavor.NameOf(r)})")
                    .ToList();
                if (renamed.Count > 0) text.AppendLine("- 종족 이름: " + string.Join(", ", renamed));
            }
            if (brief.SubjectsAreOpen) text.AppendLine("- subjects는 그림에 나오는 인물이나 괴물의 수다. 컨셉에 나오는 만큼 적는다. 현상만 그리면 0이다.");
            else if (brief.CardType != CardTypes.Structure) text.AppendLine($"- 그림에 나오는 인물이나 괴물: {(brief.Subjects == 0 ? "없음. 현상만 그린다" : brief.Subjects + "명")}");
            if (brief.TrapTrigger != null)
                text.AppendLine("- 발동조건: " + TrapRules.Describe(new Card
                {
                    CardType = CardTypes.Trap, Skill = new Skill { TrapTrigger = brief.TrapTrigger, Condition = brief.TrapCondition },
                }));
            switch (brief.Role)
            {
                case EffectRole.Vanilla:
                    text.AppendLine("- 효과가 없는 소환수다. 능력치를 범위의 위쪽으로 잡는다. 이름, 그림 묘사, 세계관 한 줄이 이 카드의 전부이니 공들여 채운다.");
                    break;
                case EffectRole.Free when !string.IsNullOrWhiteSpace(brief.Request.Concept):
                    text.AppendLine("- 효과는 컨셉의 인물이나 사건이 하는 일을 그대로 옮긴 것이어야 한다. 고쳐 주는 이는 회복이나 방어막, 가두는 덫은 행동을 막는 상태이상처럼 뜻이 통하는 것을 고른다.");
                    break;
                case EffectRole.Defensive: text.AppendLine("- 지키는 카드다. 방어막, 회복, 피해 경감 쪽으로 만든다."); break;
                case EffectRole.Utility: text.AppendLine("- 돕는 카드다. 드로우, 마나, 서치, 토큰 쪽으로 만든다."); break;
                case EffectRole.Offensive: text.AppendLine("- 공격하는 카드다. 피해만 주기보다 상태이상이나 연타처럼 컨셉이 드러나는 효과를 함께 쓴다."); break;
            }
            if (brief.Idea == IdeaAsk.Required)
                text.AppendLine("- proposedEffects에 지금 효과 목록으로는 나타낼 수 없는 효과를 하나 적는다. 이 카드의 컨셉에서 나온 것이어야 한다. "
                    + "다음에 만들 후보로 모아 두는 것이라 이 카드에는 쓰이지 않는다. skill은 목록에 있는 효과로 완성한다.");
            else if (brief.Idea == IdeaAsk.Welcome)
                text.AppendLine("- 컨셉이나 원하는 효과 가운데 효과 목록으로 나타낼 수 없는 것이 있으면 proposedEffects에 적고, skill은 목록에 있는 가장 가까운 효과로 완성한다. 없으면 빈 배열이다.");
            if (largeModel) text.AppendLine("인물 수는 권장이다. 컨셉에 더 맞는 것이 있으면 바꿔도 된다.");
        }

        private static void AppendRaceFounding(StringBuilder text, ForgeRequest request)
        {
            text.AppendLine(string.IsNullOrWhiteSpace(request.NewRace)
                ? "- 종족: 새로 만든다. 컨셉에 어울리는 종족을 하나 지어 newRace를 채운다."
                : $"- 종족: {request.NewRace.Trim()}. 새로 만드는 종족이다. 이 이름 그대로 newRace를 채운다.");
            text.AppendLine("  newRace의 tags는 이 종족이면 누구나 가진 몸의 생김새다. 옷, 무기, 성별은 적지 않는다. 카드의 이름과 그림도 이 종족답게 짓는다.");
            text.AppendLine("  이미 있는 종족과 생김새가 달라야 한다: "
                + string.Join(", ", Races.AllWith(request.CustomRaces).Select(r => $"{request.Flavor.NameOf(r)}({string.Join("·", r.ArtTags)})")));
        }

        private static string Shorten(string text, int length) =>
            text == null || text.Length <= length ? text : text.Substring(0, length) + "…";
    }
}
