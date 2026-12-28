using System;

namespace NovelDuelist.Core
{
    /// <summary>건축물의 지속 효과. 건축물은 공격하지 않으므로 이것이 카드의 전부다.</summary>
    public static class StructurePassives
    {
        /// <summary>턴마다 쌓이는 효과는 여기부터 쓸 수 있다.</summary>
        private const string PerTurnMinRarity = "epic";

        /// <summary>AI가 준 지속 효과를 등급 범위로 맞춘다. 쓸 것이 없으면 null이다.</summary>
        public static PassiveEffect Normalize(PassiveEffect raw, string rarity, int cost)
        {
            if (raw == null) return null;
            var rules = RarityRules.Get(rarity);
            var result = new PassiveEffect();
            if (AllowsPerTurn(rarity))
            {
                result.ManaPerTurn = ClampIfAny(raw.ManaPerTurn, 1, 2);
                result.EndTurnShield = ClampIfAny(raw.EndTurnShield, 2, rules.Shield.Max);
                result.EndTurnAoeShield = ClampIfAny(raw.EndTurnAoeShield, 2, rules.Shield.Max);
                result.EndTurnAoeHeal = ClampIfAny(raw.EndTurnAoeHeal, 2, rules.Heal.Max);
            }
            if (raw.Aura != null) result.Aura = NormalizeAura(raw.Aura, rarity, cost);
            return result.HasPerTurn || result.Aura != null ? result : null;
        }

        /// <summary>
        /// 전장에 있는 동안 아군에게 더해 주는 공격력의 상한.
        /// 🐛 수정: 마나를 보지 않아서 5마나 커먼 건축물도 +2가 끝이었고, 예산의 절반 이상이 쓰이지 않고 남았다.
        /// </summary>
        internal static int AttackCap(string rarity, int cost, string scope = "all") =>
            Math.Max(BaseCap(rarity, scope), RarityRules.Get(rarity).Buff.Max + cost - 1);

        /// <summary>닿는 범위가 좁을수록 더 큰 값을 허락한다.</summary>
        private static int BaseCap(string rarity, string scope)
        {
            double narrowness = scope == "archetype" ? 0.6 : scope == "element" || scope == "cardType" ? 0.7 : 1;
            return Math.Max(1, ArchetypeRules.Round(RarityRules.Get(rarity).Buff.Max * (1 / narrowness)));
        }

        /// <summary>
        /// 지속 효과를 한 걸음 키운다. 더 키울 것이 없으면 false다.
        /// 지키는 효과는 키우지 않는다. 방어력, 경감, 턴마다 차는 방어막까지 키웠더니 40턴 안에 끝나지 않는 판이 두 배로 늘었다.
        /// </summary>
        internal static bool Grow(PassiveEffect passive, string rarity, int cost)
        {
            var aura = passive.Aura;
            if (aura == null || aura.AttackBonus <= 0 || aura.AttackBonus >= AttackCap(rarity, cost, aura.Scope)) return false;
            aura.AttackBonus++;
            return true;
        }

        private static Aura NormalizeAura(Aura raw, string rarity, int cost)
        {
            bool isNarrow = raw.Scope == "archetype" || raw.Scope == "element" || raw.Scope == "cardType";
            string scope = isNarrow ? raw.Scope : "all";
            var aura = new Aura
            {
                Scope = scope,
                ScopeValue = isNarrow ? raw.ScopeValue : null,
                AttackBonus = ClampIfAny(raw.AttackBonus, 1, AttackCap(rarity, cost, scope)),
                DefenseBonus = ClampIfAny(raw.DefenseBonus, 1, BaseCap(rarity, scope)),
                DamageReduction = ClampIfAny(raw.DamageReduction, 5, 40),
            };
            return aura.AttackBonus > 0 || aura.DefenseBonus > 0 || aura.DamageReduction > 0 ? aura : null;
        }

        /// <summary>AI가 지속 효과를 주지 않았을 때 덱의 성격에 맞는 것을 준다.</summary>
        public static PassiveEffect Default(DeckStyle style, string rarity)
        {
            var rules = RarityRules.Get(rarity);
            bool perTurn = AllowsPerTurn(rarity);
            int shield = rules.Shield.Min;
            int smallShield = Math.Max(2, shield / 2);
            int bonus = rules.Buff.Min;
            switch (style.Key)
            {
                case "turtle": return perTurn ? new PassiveEffect { EndTurnAoeShield = shield } : AuraOnly("all", reduction: 15);
                case "swarm": return perTurn ? new PassiveEffect { ManaPerTurn = 1 } : AuraOnly("all", attack: bonus);
                case "ace": return perTurn ? new PassiveEffect { EndTurnShield = shield } : AuraOnly("cardType", CardTypes.Unit, defense: bonus);
                case "burn": return perTurn ? new PassiveEffect { EndTurnShield = smallShield } : AuraOnly("all", attack: bonus);
                case "toolbox": return perTurn ? new PassiveEffect { EndTurnAoeHeal = rules.Heal.Min } : AuraOnly("all", defense: bonus);
                default:
                    return perTurn
                        ? new PassiveEffect { ManaPerTurn = 1, EndTurnShield = smallShield }
                        : AuraOnly("element", attack: bonus);
            }
        }

        private static bool AllowsPerTurn(string rarity) => RarityRules.Rank(rarity) >= RarityRules.Rank(PerTurnMinRarity);

        private static int ClampIfAny(int value, int min, int max) => value > 0 ? Math.Min(max, Math.Max(min, value)) : 0;

        private static PassiveEffect AuraOnly(string scope, string scopeValue = null, int attack = 0, int defense = 0, int reduction = 0) =>
            new PassiveEffect
            {
                Aura = new Aura { Scope = scope, ScopeValue = scopeValue, AttackBonus = attack, DefenseBonus = defense, DamageReduction = reduction },
            };
    }
}
