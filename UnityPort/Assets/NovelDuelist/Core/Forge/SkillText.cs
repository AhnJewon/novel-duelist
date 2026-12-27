using System.Collections.Generic;
using System.Globalization;

namespace NovelDuelist.Core
{
    /// <summary>
    /// 효과 수치에서 규칙 글을 만든다 (원본 config.js의 describeSkillFromData).
    /// AI가 쓴 문장은 규칙으로 쓰지 않는다. 엔진이 하지 않는 일을 약속하기 때문이다.
    /// 기동 효과의 글은 Activated.Description에 따로 적는다. 화면이 둘을 나눠 보인다.
    /// </summary>
    public static class SkillText
    {
        /// <summary>효과가 없으면 빈 글이다.</summary>
        public static string Describe(Card card)
        {
            var skill = card.Skill;
            var now = new List<string>(Immediate(skill));
            var lasting = new List<string>(Lasting(skill));
            if (now.Count + lasting.Count == 0) return "";

            string when = "";
            if (card.CardType == CardTypes.Trap) when = TrapRules.Describe(card) + ": ";
            // 건축물은 판에 남으므로 시점을 적지 않으면 매 턴 일어나는 일로 읽힌다.
            else if (card.IsStructure && now.Count > 0) when = "건립 시 ";
            now.AddRange(lasting);

            string cost = ActivationCost.Describe(skill);
            string body = string.Join(" · ", now) + ".";
            if (cost.Length > 0) body = card.IsStructure ? $"{cost} {when}{body}" : $"{when}{cost} {body}";
            else body = when + body;
            return body;
        }

        private static IEnumerable<string> Immediate(Skill s)
        {
            string target = Target(s);
            if (s.Damage > 0)
                yield return s.MultiHit > 1
                    ? $"{target}에게 {s.Damage}씩 {s.MultiHit}연타(총 {s.Damage * s.MultiHit}) 피해"
                    : $"{target}에게 {s.Damage} 피해";
            // 🐛 수정: 원본은 피해가 없는 카드에도 "방어막 관통"이라고만 적어서, 무엇이 관통하는지 알 수 없었다.
            if (s.PierceShield) yield return s.Damage > 0 ? "방어막 관통" : "다음 본체 타격이 방어막을 무시";
            if (s.CritChance > 0) yield return $"{Percent(s.CritChance)}% 확률로 치명타 {Multiplier(s.CritMultiplier)}배";
            if (s.LifestealPercent > 0) yield return $"가한 피해의 {Percent(s.LifestealPercent)}%를 본체 체력으로 흡혈";
            if (s.ThornsPercent > 0) yield return $"{BattleRules.ThornsTurns}턴간 받은 피해의 {Percent(s.ThornsPercent)}%를 공격자에게 반사";
            if (s.ExecuteThreshold > 0)
                yield return $"상대 체력 {Percent(s.ExecuteThreshold)}% 이하면 처형({BattleRules.ExecuteMult}배)";
            if (s.Shield > 0) yield return $"본체 방어막 +{s.Shield}";
            if (s.Heal > 0) yield return $"{HealTarget(s, target)} {s.Heal} 회복";
            // 🐛 수정: 원본은 턴 수를 적지 않아 계속 줄어드는 것으로 읽혔다.
            if (s.DamageReduction > 0) yield return $"{SkillInfo.ReductionTurns(s)}턴간 받는 피해 {s.DamageReduction}% 감소";
            if (s.AttackDown > 0) yield return $"{target}의 공격력 -{s.AttackDown}";
            if (s.Silence) yield return $"{target}의 효과 무효화";
            if (s.MaxHpGain > 0) yield return $"본체 최대 체력 +{s.MaxHpGain}";
            if (s.ManaGain > 0) yield return $"마나 +{s.ManaGain}";
            if (s.DrawCards > 0) yield return $"카드 {s.DrawCards}장 드로우";
            if (s.DiscardCard) yield return "상대 손패 1장 파기";
            if (s.Destroy > 0) yield return $"{target} 파괴";
            if (s.Evolve > 0)
                yield return string.IsNullOrEmpty(s.EvolveInto)
                    ? $"내 소환수 {s.Evolve}체 진화 (덱의 상위 카드로)"
                    : $"내 소환수 {s.Evolve}체를 {Josa.Ro(s.EvolveInto)} 진화";
            if (s.Transform > 0) yield return $"상대 소환수 {s.Transform}체를 약한 몸으로 변신";
            if (s.ElementShift > 0)
                yield return Elements.IsKnown(s.ElementShiftTo)
                    ? $"내 소환수 {s.ElementShift}체의 속성을 {Elements.NameOf(s.ElementShiftTo)} 속성으로 변경"
                    : $"내 소환수 {s.ElementShift}체의 속성을 이 카드의 속성으로 변경";
            if (s.DestroyStructure > 0) yield return $"상대 필드 {s.DestroyStructure}개 파괴";
            if (s.DisableStructure > 0) yield return $"상대 필드 {s.DisableStructure}개 무효화 (자리는 남는다)";
            if (s.SearchDeck > 0) yield return $"덱에서 카드 {s.SearchDeck}장 서치";
            if (s.SummonToken > 0) yield return $"토큰 {s.SummonToken}체 소환 (4/2/10)";
            // 🐛 수정: 원본은 융합 주문의 규칙 글을 비워 두었다.
            if (s.FuseSummon > 0) yield return "전장과 손패의 재료로 융합 소환";
            if (s.DoubleCastNext) yield return "다음 카드 2연속 발동";
            if (s.InvulnerableTurns > 0) yield return $"{s.InvulnerableTurns}턴간 무적";
            var status = s.HasStatus ? StatusCatalog.Get(s.StatusEffect.Type) : null;
            if (status != null)
            {
                string amount = s.StatusEffect.Value > 0 ? $" {s.StatusEffect.Value}" : "";
                int turns = s.StatusEffect.Duration > 0 ? s.StatusEffect.Duration : 1;
                yield return $"{target}에게 {status.Name}{amount} ({turns}턴)";
            }
        }

        internal static string Passive(PassiveEffect passive) => string.Join(" · ", Lasting(new Skill { PassiveEffect = passive }));

        private static IEnumerable<string> Lasting(Skill s)
        {
            var p = s.PassiveEffect;
            if (p != null)
            {
                if (p.ManaPerTurn > 0) yield return $"매 턴 마나 +{p.ManaPerTurn}";
                if (p.EndTurnShield > 0) yield return $"턴 종료 시 본체 방어막 +{p.EndTurnShield}";
                if (p.EndTurnAoeShield > 0) yield return $"턴 종료 시 본체 방어막 +{p.EndTurnAoeShield} & 자기 내구도 수리";
                if (p.EndTurnAoeHeal > 0) yield return $"턴 종료 시 본체 체력 +{p.EndTurnAoeHeal}";
                if (p.Aura != null)
                {
                    var bonus = new List<string>();
                    if (p.Aura.AttackBonus > 0) bonus.Add($"공격력 +{p.Aura.AttackBonus}");
                    if (p.Aura.DefenseBonus > 0) bonus.Add($"방어력 +{p.Aura.DefenseBonus}");
                    if (p.Aura.DamageReduction > 0) bonus.Add($"받는 피해 {p.Aura.DamageReduction}% 감소");
                    if (bonus.Count > 0) yield return $"이 카드가 전장에 있는 동안 {AuraScope(p.Aura)} {string.Join(", ", bonus)}";
                }
            }
            if (s.DirectAttack) yield return "직접 공격 — 상대 전장을 무시하고 본체를 친다";
        }

        internal static string Target(Skill skill)
        {
            var spec = TargetSpec.Read(skill);
            if (spec.Side == TargetSide.Self) return "자신";
            string side = spec.Side == TargetSide.Ally ? "아군" : spec.Side == TargetSide.Any ? "아무나" : "적";
            if (skill.Damage > 0)
            {
                if (spec.DamageTarget == DamageTarget.Body) return "상대 본체";
                if (spec.DamageTarget == DamageTarget.Field) side += " 전장의 기물";
            }
            switch (spec.Scope)
            {
                case TargetScope.All: return side + " 전체";
                case TargetScope.Random: return "무작위 " + side;
                default: return $"{side} {spec.Count}체";
            }
        }

        private static string HealTarget(Skill skill, string target)
        {
            var spec = TargetSpec.Read(skill);
            if (spec.Side == TargetSide.Ally && (spec.Scope == TargetScope.Single || spec.Scope == TargetScope.Multi))
                return $"{target}의 체력";
            return skill.HpTarget == "minion" ? "이 소환수의 체력" : "본체 체력";
        }

        private static string AuraScope(Aura aura)
        {
            switch (aura.Scope)
            {
                case "archetype": return "같은 카드군 아군의";
                case "element": return Elements.IsKnown(aura.ScopeValue) ? $"{Elements.NameOf(aura.ScopeValue)} 아군의" : "같은 속성 아군의";
                case "cardType":
                    switch (aura.ScopeValue)
                    {
                        case CardTypes.Unit: return "아군 소환수의";
                        case CardTypes.Spell: return "아군 마법의";
                        case CardTypes.Structure: return "아군 건축물의";
                        case CardTypes.Trap: return "아군 함정의";
                        default: return "아군 카드의";
                    }
                default: return "모든 아군의";
            }
        }

        private static int Percent(double ratio) => ArchetypeRules.Round(ratio * 100);

        private static string Multiplier(double value) => (value > 0 ? value : 1.8).ToString(CultureInfo.InvariantCulture);
    }
}
