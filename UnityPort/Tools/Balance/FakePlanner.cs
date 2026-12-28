using System;
using System.Collections.Generic;
using System.Linq;
using NovelDuelist.Core;

namespace NovelDuelist.Balance
{
    /// <summary>
    /// 기획 AI 대신 카드를 기획한다. 지시문이 권하는 효과와 수치 안에서 고르므로, 추첨과 정산은 실제 게임과 같은 길을 지난다.
    /// 진짜 모델의 취향(어떤 효과를 자주 고르는가)은 흉내 내지 않는다.
    /// </summary>
    internal static class FakePlanner
    {
        public static ForgedCard Forge(ForgeRequest request, string id, Random random)
        {
            var brief = DesignBrief.Roll(request, largeModel: true, random);
            var card = CardForge.Assemble(Plan(brief, random), brief, Array.Empty<Archetype>(), id, random);
            card.Card.Name = id;
            return card;
        }

        private static CardPlan Plan(DesignBrief brief, Random random)
        {
            var body = brief.Body;
            var skill = new Skill { Name = "효과" };
            var usable = ForgePrompt.UsableEffects(brief).ToList();
            if (brief.CardType == CardTypes.Structure) skill.PassiveEffect = Passive(RarityRules.Get(brief.Rarity), random);
            int wanted = brief.Role == EffectRole.Vanilla ? 0 : brief.CardType == CardTypes.Structure ? random.Next(2) : random.Next(1, brief.MaxEffects + 1);
            for (int i = 0; i < wanted && usable.Count > 0; i++)
            {
                // 진짜 모델도 공격하는 카드에는 피해를 가장 먼저 적는다.
                var damage = usable.FirstOrDefault(e => e.Key == "damage");
                var effect = i == 0 && brief.Role == EffectRole.Offensive && damage != null && random.NextDouble() < 0.7 ? damage : usable[random.Next(usable.Count)];
                usable.Remove(effect);
                if (NeedsDamage.Contains(effect.Key) && skill.Damage == 0) Write(skill, "damage", brief, random);
                Write(skill, effect.Key, brief, random);
            }
            if (brief.HasActivated)
            {
                skill.Activated = new Skill { Name = "기동" };
                var light = ForgePrompt.UsableEffects(brief).Where(e => !BudgetFitter.NotActivatable.Contains(e.Key) && !NeedsDamage.Contains(e.Key)).ToList();
                if (light.Count > 0) Write(skill.Activated, light[random.Next(light.Count)].Key, brief, random);
            }
            if (skill.Damage > 0 && random.NextDouble() < 0.3) skill.DamageTarget = random.Next(2) == 0 ? "body" : "field";
            return new CardPlan
            {
                Card = new Card
                {
                    Name = "카드", Element = brief.Request.Element, Attack = In(body.Attack, random), Defense = In(body.Defense, random), Hp = In(body.Hp, random),
                    Skill = skill,
                },
            };
        }

        private static readonly HashSet<string> NeedsDamage = new HashSet<string>(BudgetFitter.NeedsDamage) { "pierceShield", "isAoeSpell" };

        private static int In(IntRange range, Random random) => random.Next(range.Min, range.Max + 1);

        private static int Amount(IntRange range, double most, Random random) =>
            In(new IntRange(range.Min, range.Clamp((int)Math.Min(range.Max, most))), random);

        private static double Ratio(double min, double max, Random random) => Math.Round(min + random.NextDouble() * (max - min), 2);

        private static void Write(Skill s, string key, DesignBrief brief, Random random)
        {
            var rules = RarityRules.Get(brief.Rarity);
            double power = brief.PowerForEffect;
            switch (key)
            {
                case "damage": s.Damage = Amount(rules.Damage, power * 10, random); break;
                case "shield": s.Shield = Amount(rules.Shield, power * 8, random); break;
                case "heal": s.Heal = Amount(rules.Heal, power * 8, random); break;
                case "statusEffect":
                    var castable = StatusCatalog.Castable.Where(x => brief.CardType == CardTypes.Unit || !x.Beneficial).ToList();
                    s.StatusEffect = new SkillStatus { Type = castable[random.Next(castable.Count)].Type, Duration = random.Next(1, 4), Value = random.Next(3, 9) };
                    break;
                case "drawCards": s.DrawCards = random.Next(1, power < 2.7 ? 2 : 3); break;
                case "manaGain": s.ManaGain = random.Next(1, power < 2.7 ? 2 : 3); break;
                case "multiHit": s.MultiHit = random.Next(2, 4); break;
                case "critChance": s.CritChance = Ratio(0.2, 0.4, random); break;
                case "directAttack": s.DirectAttack = true; break;
                case "isAoeSpell": s.TargetScope = "all"; break;
                case "lifestealPercent": s.LifestealPercent = Ratio(0.2, 0.5, random); break;
                case "pierceShield": s.PierceShield = true; break;
                case "executeThreshold": s.ExecuteThreshold = Ratio(0.2, 0.3, random); break;
                case "doubleCastNext": s.DoubleCastNext = true; break;
                case "destroy": s.Destroy = 1; break;
                case "destroyStructure": s.DestroyStructure = 1; break;
                case "disableStructure": s.DisableStructure = 1; break;
                case "transform": s.Transform = 1; break;
                case "elementShift": s.ElementShift = 1; s.ElementShiftTo = "fire"; break;
                case "searchDeck": s.SearchDeck = 1; break;
                case "discardCard": s.DiscardCard = true; break;
                case "summonToken": s.SummonToken = random.Next(1, power < 6 ? 2 : 3); break;
                case "damageReduction": s.DamageReduction = random.Next(10, 41); s.ReductionTurns = random.Next(1, 4); break;
                case "thornsPercent": s.ThornsPercent = Ratio(0.1, 0.3, random); break;
                case "maxHpGain": s.MaxHpGain = random.Next(3, 11); break;
                case "attackDown": s.AttackDown = random.Next(1, rules.Buff.Max * 3 + 1); break;
                case "silence": s.Silence = true; break;
                case "invulnerableTurns": s.InvulnerableTurns = 1; break;
                default: throw new ArgumentException($"수치를 정하지 않은 효과입니다: {key}");
            }
        }

        private static PassiveEffect Passive(RarityRules rules, Random random)
        {
            bool perTurn = RarityRules.Rank(rules.Key) >= RarityRules.Rank("epic");
            switch (random.Next(perTurn ? 6 : 3))
            {
                case 0: return new PassiveEffect { Aura = new Aura { Scope = "all", AttackBonus = In(new IntRange(1, rules.Buff.Max), random) } };
                case 1: return new PassiveEffect { Aura = new Aura { Scope = "all", DefenseBonus = In(new IntRange(1, rules.Buff.Max), random) } };
                case 2: return new PassiveEffect { Aura = new Aura { Scope = "all", DamageReduction = random.Next(5, 41) } };
                case 3: return new PassiveEffect { ManaPerTurn = 1 };
                case 4: return new PassiveEffect { EndTurnShield = In(rules.Shield, random) };
                default: return new PassiveEffect { EndTurnAoeHeal = In(rules.Heal, random) };
            }
        }
    }
}
