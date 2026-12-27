using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using Newtonsoft.Json.Linq;
using NovelDuelist.Core;
using NovelDuelist.Data;
using NUnit.Framework;

namespace NovelDuelist.Tests
{
    /// <summary>
    /// 규칙을 벗어난 카드를 웹과 유니티가 똑같이 정산하는지 본다.
    /// 기록은 Tools/parity/record-settlements.mjs가 만든다. PARITY_SETTLEMENTS로 다른 파일을 지정할 수 있다.
    /// </summary>
    public class SettlementParityTests
    {
        private static readonly EffectSpec[] IdleWithoutDamage = EffectCatalog.All
            .Where(e => new[] { "multiHit", "critChance", "executeThreshold", "lifestealPercent" }.Contains(e.Key)).ToArray();

        /// <summary>
        /// 웹과 다르게 고친 경우만 빼고 모두 같아야 한다.
        /// 🐛 웹은 할 일이 없는 효과(피해 없는 연타나 치명타, 대상만 "전체"인 스킬)에도 값을 매기고 카드에 남긴다.
        /// 🐛 웹은 예산이 모자라 효과를 뺀 뒤에도 그 효과에 내준 능력치를 돌려주지 않는다.
        /// </summary>
        [Test]
        public void SettlesLikeWebVersion()
        {
            int compared = 0, skipped = 0;
            foreach (var recorded in JArray.Parse(File.ReadAllText(TestPaths.Settlements)))
            {
                var plan = CardJson.Parse<Card>(recorded["plan"].ToString());
                var web = CardJson.Parse<Card>(recorded["settled"].ToString());
                if (HasIdleEffect(plan.Skill, web.Skill.Damage) || HasIdleEffect(plan.Skill.Activated, plan.Skill.Activated?.Damage ?? 0)
                    || web.Skill.IsAoeSpell && EffectCatalog.AbilitiesIn(web.Skill).Count() == 1)
                {
                    skipped++;
                    continue;
                }
                compared++;
                var notes = new List<string>();
                var card = CardSettlement.Settle(plan, (bool)recorded["costLocked"], notes);

                string context = recorded.ToString(Newtonsoft.Json.Formatting.None);
                if (LostEffectToBudget(plan, web, notes))
                {
                    Assert.GreaterOrEqual(card.Attack + card.Defense + card.Hp, web.Attack + web.Defense + web.Hp, context);
                    (web.Attack, web.Defense, web.Hp) = (card.Attack, card.Defense, card.Hp);
                }
                Assert.AreEqual(Numbers(web), Numbers(card), context);
                if (!MislabelsVanilla(web)) Assert.AreEqual(WebText(web), Plain(card.Skill.Description), context);
            }
            Assert.Greater(compared, skipped);
        }

        private static string Numbers(Card c) => string.Join(" ", c.Rarity, c.Cost, c.Attack, c.Defense, c.Hp,
            c.EvolvesTo, c.EvolveCondition, Numbers(c.Skill), "기동:", c.Skill.Activated == null ? "없음" : Numbers(c.Skill.Activated));

        private static string Numbers(Skill s)
        {
            var effects = EffectCatalog.ActiveIn(s).Select(e => $"{e.Key}={(e.Read ?? e.Units)?.Invoke(s):0.####}");
            string status = s.HasStatus ? $"{s.StatusEffect.Type}/{s.StatusEffect.Duration}/{s.StatusEffect.Value}/{s.BodyStatus}" : "";
            var p = s.PassiveEffect;
            string passive = p == null ? "" : $"{p.ManaPerTurn}/{p.EndTurnShield}/{p.EndTurnAoeShield}/{p.EndTurnAoeHeal}/{p.Aura?.Scope}/"
                + $"{p.Aura?.AttackBonus}/{p.Aura?.DefenseBonus}/{p.Aura?.DamageReduction}";
            return string.Join(" ", string.Join(",", effects), status, passive, s.TargetSide, s.TargetScope, s.TargetCount ?? 0, s.DamageTarget,
                s.HpTarget, ActivationCost.Read(s), s.TrapTrigger, s.EvolveInto, s.ElementShiftTo, Math.Max(1, s.MultiHit));
        }


        /// <summary>유니티는 기동 글을 따로 적고, 그림 글자를 쓰지 않고, 조사를 받침에 맞춘다. 함정의 조건은 더 자세히 적는다.</summary>
        private static string WebText(Card card)
        {
            string text = card.Skill.Description.Split(new[] { " ⚡ 기동(" }, StringSplitOptions.None)[0];
            foreach (string icon in new[] { "🔥 ", "💧 ", "⚡ ", "✨ ", "🌑 ", "🌿 " }) text = text.Replace(icon, "");
            // 🐛 웹은 피해 경감의 턴 수를 적지 않고, 피해가 없는 관통도 "방어막 관통"이라고만 적는다.
            if (card.Skill.DamageReduction > 0)
                text = text.Replace($"받는 피해 {card.Skill.DamageReduction}% 감소", $"{SkillInfo.ReductionTurns(card.Skill)}턴간 받는 피해 {card.Skill.DamageReduction}% 감소");
            if (card.Skill.PierceShield && card.Skill.Damage <= 0) text = text.Replace("방어막 관통", "다음 본체 타격이 방어막을 무시");
            return Plain(text);
        }

        private static string Plain(string text) => Regex.Replace(text, @"\](\(으\)로|으로|로) ", "]로 ");

        private static bool LostEffectToBudget(Card plan, Card web, List<string> notes) =>
            notes.Any(n => n.StartsWith("예산이 모자라")) && EffectCatalog.AbilitiesIn(web.Skill).Count() < EffectCatalog.AbilitiesIn(plan.Skill).Count();

        private static bool HasIdleEffect(Skill skill, int damage) =>
            skill != null && damage <= 0 && IdleWithoutDamage.Any(e => e.IsOn(skill));

        /// <summary>🐛 웹은 효과가 있는데도 효과 없는 카드의 문장을 적을 때가 있다. 바닐라 표시가 남았거나 기동만 있을 때다.</summary>
        private static bool MislabelsVanilla(Card card) =>
            card.Skill.Activated != null && !EffectCatalog.AbilitiesIn(card.Skill).Any()
            || card.Skill.IsVanilla && EffectCatalog.AbilitiesIn(card.Skill).Any();
    }
}
