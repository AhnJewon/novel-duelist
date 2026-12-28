using System.Linq;

namespace NovelDuelist.Core
{
    public enum TrapEvent { PlayCard, Attack, Damaged, Shielded, TrapFired }

    /// <summary>
    /// 함정 발동 조건 (원본 trap-system.js). 함정은 상대의 행동에만 반응한다.
    /// 🐛 수정: 원본은 조건을 skill 안에 저장하고 카드 최상위에서 읽어서, 모든 함정이
    ///    "상대가 소환수를 낼 때"로 동작했다. 여기서는 저장된 자리(skill)에서 읽는다.
    /// </summary>
    public static class TrapRules
    {
        public const string DefaultTrigger = "foePlaysUnit";

        public static readonly string[] Triggers =
        {
            DefaultTrigger, "foePlaysSpell", "foePlaysStructure", "foeTrapActivates", "foePlaysElement", "foePlaysArchetype",
            "foePlaysKeyword", "foeAttacks", "selfLowHp", "foeShielded",
        };

        public static bool IsKnown(string trigger) => System.Array.IndexOf(Triggers, trigger) >= 0;

        public static bool Matches(Card trap, TrapEvent ev, Card cause, BattleSide owner, BattleSide actor)
        {
            var condition = trap.Skill?.Condition;
            bool played = ev == TrapEvent.PlayCard && cause != null;
            switch (trap.Skill?.TrapTrigger)
            {
                case "foePlaysSpell": return played && cause.CardType == CardTypes.Spell;
                case "foePlaysStructure": return played && cause.IsStructure;
                case "foeTrapActivates": return ev == TrapEvent.TrapFired;
                case "foePlaysElement": return played && condition != null && cause.Element == condition.Element;
                case "foePlaysArchetype": return played && IsFromArchetype(cause, condition?.Archetype);
                case "foePlaysKeyword": return played && SkillInfo.HasField(cause.Skill, condition?.Keyword);
                case "foeAttacks": return ev == TrapEvent.Attack;
                case "selfLowHp": return ev == TrapEvent.Damaged && owner.Hp <= owner.MaxHp * 0.5;
                case "foeShielded": return ev == TrapEvent.Shielded && actor.Shield > 0;
                default: return played && cause.IsUnit;
            }
        }

        public static string Describe(Card trap)
        {
            var condition = trap.Skill?.Condition;
            switch (trap.Skill?.TrapTrigger)
            {
                case "foePlaysSpell": return "상대가 주문을 쓸 때";
                case "foePlaysStructure": return "상대가 건축물을 세울 때";
                case "foeTrapActivates": return "상대의 함정이 발동할 때";
                case "foePlaysElement": return $"상대가 {Elements.NameOf(condition?.Element)} 속성 카드를 낼 때";
                case "foePlaysArchetype": return $"상대가 [{condition?.Archetype}] 카드를 낼 때";
                case "foePlaysKeyword": return $"상대가 {KeywordName(condition?.Keyword)} 효과를 가진 카드를 낼 때";
                case "foeAttacks": return "상대가 공격할 때";
                case "selfLowHp": return "내 체력이 절반 이하가 될 때";
                case "foeShielded": return "상대가 방어막을 두를 때";
                default: return "상대가 소환수를 낼 때";
            }
        }

        /// <summary>🐛 수정: "특정 키워드"라고만 적어서, 무엇에 반응하는 함정인지 플레이어도 AI도 알 수 없었다.</summary>
        private static string KeywordName(string keyword) => EffectCatalog.All.FirstOrDefault(e => e.Key == keyword)?.Label ?? "특정";

        private static bool IsFromArchetype(Card card, string wanted) =>
            !string.IsNullOrEmpty(wanted)
            && (card.ThemeName == wanted || card.ThemeKeyword == wanted || (card.Name != null && card.Name.Contains(wanted)));
    }

    public sealed partial class BattleEngine
    {
        /// <summary>actor가 한 일에 상대편 함정이 반응하는지 확인한다.</summary>
        private void TriggerTraps(BattleSide actor, TrapEvent ev, Card cause)
        {
            var owner = OpponentOf(actor);
            foreach (var trap in owner.Traps.ToArray())
            {
                if (!owner.Traps.Contains(trap) || !TrapRules.Matches(trap, ev, cause, owner, actor)) continue;
                owner.Traps.Remove(trap);
                Write(LogKind.Trap, $"{owner.Name} 함정 발동 [{trap.Name}]: {TrapRules.Describe(trap)}");

                // 함정이 함정을 부르는 연쇄는 한 단계만 허용한다. 끝없이 이어지면 판이 멈춘다.
                if (!_trapChainGuard)
                {
                    _trapChainGuard = true;
                    TriggerTraps(owner, TrapEvent.TrapFired, trap);
                    _trapChainGuard = false;
                }
                if (trap.Skill != null)
                    ApplySkill(new SkillCast(trap, trap.Skill, owner, actor) { Label = "함정", AllowAoe = true });
            }
        }
    }
}
