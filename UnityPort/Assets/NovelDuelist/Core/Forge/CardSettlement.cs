using System;
using System.Collections.Generic;
using System.Linq;

namespace NovelDuelist.Core
{
    /// <summary>
    /// AI가 준 카드를 규칙 안으로 맞춘다 (원본 config.js의 sanitizeAndClampCardData, enforcePowerBudget).
    /// 한 번만 돌린다. 화면에서 확인한 카드를 그대로 저장해야 둘이 달라지지 않는다.
    /// </summary>
    public static class CardSettlement
    {
        private const int MaxFlavorLength = 40;
        internal const string BodyNote = "능력치를 등급과 마나에 맞췄습니다";

        internal static readonly IntRange StructureDefense = new IntRange(4, 18);
        internal static readonly IntRange StructureHp = new IntRange(16, 42);

        private static readonly string[] UnitFlavors =
        {
            "이름 없는 자들이 전장을 채운다.", "말은 없다. 그저 앞으로 나아갈 뿐.", "기교는 없다. 그래서 무너지지 않는다.",
        };
        private static readonly string[] StructureFlavors =
        {
            "오래 서 있는 것에는 그만한 이유가 있다.", "무너지지 않는 것이 곧 승리다.",
        };
        private static readonly string[] SpellFlavors = { "짧은 주문. 확실한 결과." };
        private static readonly string[] TrapFlavors = { "기다림도 하나의 전술이다." };

        /// <param name="costLocked">마나를 움직이지 않고 내용을 깎아 맞춘다. 마나를 먼저 정한 카드가 이렇다.</param>
        /// <param name="notes">무엇을 바꿨는지 적는다. 필요 없으면 null.</param>
        /// <param name="overBudget">예산을 넘긴 만큼 깎지 않고 PowerDebt에 적는다.</param>
        public static Card Settle(Card plan, bool costLocked, List<string> notes = null, bool overBudget = false)
        {
            var card = plan.Clone();
            var rules = RarityRules.Get(card.Rarity);
            card.Rarity = rules.Key;
            card.Skill = card.Skill?.Clone() ?? new Skill();
            card.Cost = rules.ClampCost(card.Cost);
            ClampStats(card, rules);
            ClampSkill(card, rules);

            new BudgetFitter(card, rules, notes).Fit(costLocked, overBudget);
            if (notes != null) NoteNumbers(plan, card, notes);

            var skill = card.Skill;
            // 🐛 수정: 원본은 효과가 남아 있어도 바닐라 표시를 믿어서, 카드에 효과가 적히지 않았다.
            if (skill.Activated != null || EffectCatalog.AbilitiesIn(skill).Any()) skill.IsVanilla = false;
            FixTargetSide(skill);
            if (skill.Damage <= 0)
            {
                if (skill.MultiHit > 1) skill.MultiHit = 1;
                skill.DamageTarget = null;
            }
            else skill.DamageTarget = skill.DamageTarget ?? "any";
            SettleLinks(card);
            card.PowerDebt = overBudget ? PowerBudget.Debt(card) : 0;
            WriteTexts(card);
            return card;
        }

        /// <summary>줄이거나 늘린 수치를 적는다. 적지 않으면 화면이 AI의 기획을 그대로 썼다고 말한다.</summary>
        private static void NoteNumbers(Card plan, Card card, List<string> notes)
        {
            if (plan.Cost != card.Cost) notes.Add($"마나를 맞췄습니다: {plan.Cost} → {card.Cost}");
            string plannedBody = Body(plan), body = Body(card);
            if (plannedBody != body) notes.Add($"{BodyNote}: {plannedBody} → {body}");
            if (plan.Skill == null) return;

            foreach (var effect in EffectCatalog.AbilitiesIn(card.Skill).Where(e => e.Read != null && e.IsOn(plan.Skill)))
            {
                double was = effect.Read(plan.Skill), now = effect.Read(card.Skill);
                if (Math.Abs(was - now) > 0.001)
                    notes.Add($"{effect.Label} 수치를 등급과 마나에 맞췄습니다: {Amount(effect, was)} → {Amount(effect, now)}");
            }
            if (plan.Skill.PassiveEffect != null && card.Skill.PassiveEffect != null)
            {
                string planned = SkillText.Passive(plan.Skill.PassiveEffect), settled = SkillText.Passive(card.Skill.PassiveEffect);
                if (planned != settled) notes.Add($"지속 효과를 등급과 마나에 맞췄습니다: {planned} → {settled}");
            }
            if (!plan.Skill.HasStatus || !card.Skill.HasStatus) return;
            string plannedStatus = Status(plan.Skill.StatusEffect), status = Status(card.Skill.StatusEffect);
            if (plannedStatus != status) notes.Add($"상태이상을 등급과 마나에 맞췄습니다: {plannedStatus} → {status}");
        }

        private static string Body(Card card) =>
            card.IsUnit ? $"공격 {card.Attack}, 방어 {card.Defense}, 체력 {card.Hp}"
            : card.IsStructure ? $"방어 {card.Defense}, 내구 {card.Hp}" : "";

        private static string Amount(EffectSpec effect, double value) => effect.IsRatio ? $"{Math.Round(value * 100)}%" : $"{value}";

        private static string Status(SkillStatus status) => $"세기 {status.Value}, {status.Duration}턴";

        private static void ClampStats(Card card, RarityRules rules)
        {
            bool hasBody = card.IsUnit || card.IsStructure;
            card.Attack = card.IsUnit ? rules.Attack.Clamp(card.Attack) : 0;
            card.Defense = hasBody ? rules.Defense.Clamp(card.Defense) : 0;
            card.Hp = hasBody ? rules.Hp.Clamp(card.Hp) : 0;
            if (!card.IsStructure) return;
            card.Defense = StructureDefense.Clamp(card.Defense);
            card.Hp = StructureHp.Clamp(card.Hp);
        }

        private static void ClampSkill(Card card, RarityRules rules)
        {
            var s = card.Skill;
            s.Damage = ClampIfAny(s.Damage, rules.Damage.Min - 2, rules.Damage.Max);
            s.Shield = ClampIfAny(s.Shield, rules.Shield.Min - 2, rules.Shield.Max);
            s.Heal = ClampIfAny(s.Heal, rules.Heal.Min - 2, rules.Heal.Max);
            s.MultiHit = ClampIfAny(s.MultiHit, 1, 3);
            s.DamageReduction = ClampIfAny(s.DamageReduction, 10, 60);
            s.AttackDown = ClampIfAny(s.AttackDown, 1, rules.Buff.Max * 3);
            s.Destroy = ClampIfAny(s.Destroy, 1, 3);
            s.Evolve = ClampIfAny(s.Evolve, 1, 2);
            s.Transform = ClampIfAny(s.Transform, 1, 2);
            s.ElementShift = ClampIfAny(s.ElementShift, 1, BattleRules.SlotCap);
            s.DestroyStructure = ClampIfAny(s.DestroyStructure, 1, BattleRules.StructureCap);
            s.DisableStructure = ClampIfAny(s.DisableStructure, 1, BattleRules.StructureCap);
            s.SearchDeck = ClampIfAny(s.SearchDeck, 1, 3);
            s.SummonToken = ClampIfAny(s.SummonToken, 1, 3);
            // 턴 수에는 값을 매기지 않으므로, 막지 않으면 싼 값에 영영 피해를 줄이는 카드가 된다.
            if (s.DamageReduction > 0) s.ReductionTurns = new IntRange(1, 3).Clamp(SkillInfo.ReductionTurns(s));
            s.ThornsPercent = s.ThornsPercent > 0 ? Math.Min(0.5, Math.Round(s.ThornsPercent, 2)) : 0;

            // 조건 없는 함정은 영영 발동하지 않는다. 반대로 함정이 아닌 카드의 조건은 아무도 읽지 않는다.
            if (card.CardType != CardTypes.Trap)
            {
                s.TrapTrigger = null;
                s.Condition = null;
            }
            else if (!TrapRules.IsKnown(s.TrapTrigger)) s.TrapTrigger = TrapRules.DefaultTrigger;

            s.EvolveInto = s.Evolve > 0 ? CardNaming.Clip(s.EvolveInto) : null;
            if (s.ElementShift == 0 || !Elements.IsKnown(s.ElementShiftTo)) s.ElementShiftTo = null;
            if (!card.IsUnit && !card.IsStructure || s.HpTarget != "minion") s.HpTarget = "body";

            var target = TargetSpec.Read(s);
            s.TargetSide = target.Side.ToString().ToLowerInvariant();
            s.TargetScope = target.Scope.ToString().ToLowerInvariant();
            s.TargetCount = target.Count;
            s.DamageTarget = s.Damage > 0 ? target.DamageTarget.ToString().ToLowerInvariant() : null;
            FixTargetSide(s);
            s.IsAoeSpell = target.Scope == TargetScope.All;
        }

        /// <summary>
        /// 해로운 효과는 적에게, 이로운 효과는 내 편에 건다. 스킬 하나에 대상 진영은 하나뿐이라,
        /// 둘이 섞이면 이로운 상태이상을 뗀다. 적에게 걸리면 상대가 이득을 본다.
        /// </summary>
        private static void FixTargetSide(Skill s)
        {
            var status = s.HasStatus ? StatusCatalog.Get(s.StatusEffect.Type) : null;
            bool goodStatus = status != null && status.Beneficial;
            bool harmful = s.Damage > 0 || s.AttackDown > 0 || s.Destroy > 0 || s.DestroyStructure > 0 || s.DisableStructure > 0
                || s.Transform > 0 || s.Silence || (status != null && !goodStatus);
            bool helpful = s.Heal > 0 || s.Shield > 0 || s.Evolve > 0 || s.ElementShift > 0 || s.ThornsPercent > 0 || goodStatus;

            if (harmful && goodStatus) s.StatusEffect = null;
            else if (harmful && (s.TargetSide == "self" || s.TargetSide == "ally")) s.TargetSide = "foe";
            else if (!harmful && helpful && s.TargetSide == "foe") s.TargetSide = "ally";
        }

        private static void SettleLinks(Card card)
        {
            // 카드 이름은 자르지 않으므로 여기서도 자르지 않는다. 웹에서 가져온 긴 이름을 자르면 짝을 영영 찾지 못한다.
            card.EvolvesTo = string.IsNullOrWhiteSpace(card.EvolvesTo) ? null : card.EvolvesTo.Trim();
            card.EvolveCondition = card.EvolvesTo == null ? null : ComboText.IsTrigger(card.EvolveCondition) ? card.EvolveCondition : "always";
            if (card.Skill.Evolve > 0 && card.EvolvesTo != null) card.Skill.EvolveInto = card.EvolvesTo;
            if (!card.IsUnit) card.FusionMaterials = null;
            if (card.IsStructure) card.Races = null;
        }

        private static void WriteTexts(Card card)
        {
            var skill = card.Skill;
            string flavor = skill.FlavorText?.Trim();
            if (skill.IsVanilla)
            {
                skill.Description = string.IsNullOrEmpty(flavor) ? DefaultFlavor(card) : flavor;
                return;
            }
            // 숫자가 든 문장은 효과로 읽힌다.
            skill.FlavorText = string.IsNullOrEmpty(flavor) || flavor.Length > MaxFlavorLength || flavor.Any(char.IsDigit) ? null : flavor;
            skill.Description = SkillText.Describe(card);
            if (skill.Activated != null)
                skill.Activated.Description = SkillText.Describe(new Card { Skill = skill.Activated });
        }

        /// <summary>같은 이름은 늘 같은 글을 받는다.</summary>
        private static string DefaultFlavor(Card card)
        {
            var pool = card.IsUnit ? UnitFlavors : card.IsStructure ? StructureFlavors : card.CardType == CardTypes.Spell ? SpellFlavors : TrapFlavors;
            int hash = (card.Name ?? "").Aggregate(0, (h, c) => (h * 31 + c) % 9973);
            return pool[hash % pool.Length];
        }

        private static int ClampIfAny(int value, int min, int max) => value > 0 ? Math.Min(max, Math.Max(min, value)) : 0;
    }
}
