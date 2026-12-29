using System;
using System.Collections.Generic;

namespace NovelDuelist.Core
{
    /// <summary>
    /// 카드가 쓰는 힘과 등급·마나가 허락하는 힘 (원본 config.js의 evaluateCardPower).
    /// 카드 종류의 차이는 예산 배수 하나로만 준다. 종류별 예외를 따로 만들지 않는다.
    /// </summary>
    public static class PowerBudget
    {
        /// <summary>대가 없는 기동이 이보다 세면 비용이 붙는다.</summary>
        internal const double FreeActivationLimit = 1.5;

        private static readonly HashSet<string> ScaledByTargets =
            new HashSet<string> { "damage", "heal", "statusEffect", "multiHit", "lifestealPercent" };

        public static double Allowed(string rarity, int cost, string cardType)
        {
            var rules = RarityRules.Get(rarity);
            return (rules.BaseBudget + Math.Max(0, Math.Min(rules.MaxCost, cost)) * rules.BudgetPerMana) * TypeMultiplier(cardType);
        }

        public static double Used(Card card) =>
            (EffectPower(card.Skill) * ActivationCost.Discount(card.Skill) + ActivatedPower(card.Skill.Activated, card.CardType)
                + StatPower(card)) * FusionDiscount(card);

        /// <summary>예산을 넘긴 만큼. 넘기지 않았으면 0이다.</summary>
        internal static double Debt(Card card) => Math.Round(Math.Max(0, Used(card) - Allowed(card.Rarity, card.Cost, card.CardType)), 2);

        /// <summary>
        /// 합체 카드는 재료 한 장마다 카드 한 장과 전장 한 자리를 낸다. 몸이 그 보상이라 능력치에도 곱한다.
        /// 🐛 수정: 원본은 이 할인을 상세 화면의 숫자에만 곱하고 정산에는 빠뜨려서, 재료를 바치고도 같은 마나의 보통 카드만큼만 셌다.
        /// </summary>
        internal static double FusionDiscount(Card card) =>
            card.IsUnit ? FusionDiscount(ForgeLinks.MaterialsOf(card).Count) : 1;

        internal static double FusionDiscount(int materials) => Math.Max(0.5, 1 - 0.2 * materials);

        /// <summary>대가 할인을 빼고 본 효과의 힘.</summary>
        internal static double EffectPower(Skill skill)
        {
            double targets = TargetMultiplier(skill);
            double sum = 0;
            foreach (var effect in EffectCatalog.ActiveIn(skill))
            {
                double cost = effect.CostIn(skill);
                if (ScaledByTargets.Contains(effect.Key)) cost *= targets;
                if (effect.Key == "heal" && skill.HpTarget == "minion") cost *= 0.6;
                if (effect.Key == "damage" || effect.Key == "multiHit") cost *= DamageTargetMultiplier(skill);
                sum += cost;
            }
            return sum;
        }

        /// <summary>기동은 전장에 있는 동안 되풀이되므로 예상 턴 수만큼 값을 친다.</summary>
        private static double ActivatedPower(Skill activated, string cardType)
        {
            if (activated == null) return 0;
            double turns = cardType == CardTypes.Structure ? 2.5 : 1.5;
            return EffectPower(activated) * ActivationCost.Discount(activated) * SkillInfo.ActivatedUsesPerTurn(activated) * turns;
        }

        /// <summary>공격력은 높을수록 더 비싸지고(문턱을 넘는다), 체력은 쌓을수록 싸진다.</summary>
        internal static double StatPower(Card card)
        {
            switch (card.CardType)
            {
                case CardTypes.Spell:
                case CardTypes.Trap: return 0;
                case CardTypes.Structure: return Stats(card, 20, 14);
                default: return Stats(card, 10, 8);
            }
        }

        private static double Stats(Card card, double hpPerPoint, double defensePerPoint) =>
            Curve(card.Attack, 5, 1.35, 14) + Curve(card.Hp, hpPerPoint, 0.85, 24) + Curve(card.Defense, defensePerPoint, 1.15, 7);

        private static double Curve(int value, double perPoint, double exponent, double pivot) =>
            value <= 0 ? 0 : Math.Pow(value / pivot, exponent) * (pivot / perPoint);

        private static double TypeMultiplier(string cardType)
        {
            switch (cardType)
            {
                case CardTypes.Structure: return 0.9;
                case CardTypes.Spell: return 0.7;
                case CardTypes.Trap: return 0.85;
                default: return 1;
            }
        }

        private static double TargetMultiplier(Skill skill)
        {
            var spec = TargetSpec.Read(skill);
            switch (spec.Scope)
            {
                case TargetScope.Multi: return 1 + 0.5 * (spec.Count - 1);
                case TargetScope.All: return 2.2;
                case TargetScope.Random: return 0.8;
                default: return 1;
            }
        }

        /// <summary>본체 직격은 전장이라는 벽을 건너뛰므로 비싸다.</summary>
        private static double DamageTargetMultiplier(Skill skill)
        {
            if (skill.Damage <= 0) return 1;
            switch (TargetSpec.ReadDamageTarget(skill))
            {
                case DamageTarget.Body: return 1.5;
                case DamageTarget.Field: return 0.7;
                default: return 1;
            }
        }
    }
}
