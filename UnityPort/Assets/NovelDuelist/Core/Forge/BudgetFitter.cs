using System;
using System.Collections.Generic;
using System.Linq;

namespace NovelDuelist.Core
{
    /// <summary>
    /// 카드의 힘을 등급과 마나의 예산에 맞춘다. 넘치면 마나, 대상 범위, 수치, 몸, 효과 개수 순서로 양보한다.
    /// 효과가 카드의 정체성이라 가장 나중에 뗀다.
    /// </summary>
    internal sealed class BudgetFitter
    {
        private const int MaxTrims = 200;

        /// <summary>전장에 남는 카드가 되풀이해 쓰면 판이 무너지는 효과. 기동에는 담지 못한다.</summary>
        internal static readonly HashSet<string> NotActivatable = new HashSet<string>
        {
            "passiveEffect", "aura", "trapTrigger", "directAttack", "isAoeSpell", "fuseSummon", "evolve", "summonToken",
            "searchDeck", "doubleCastNext", "invulnerableTurns",
        };

        /// <summary>피해를 거드는 효과. 피해가 없으면 아무 일도 하지 않는다.</summary>
        internal static readonly HashSet<string> NeedsDamage =
            new HashSet<string> { "multiHit", "critChance", "executeThreshold", "lifestealPercent" };

        private readonly Card _card;
        private readonly RarityRules _rules;
        private readonly List<string> _notes;
        private readonly Dictionary<string, double> _floors;
        private readonly (int Attack, int Hp, int Defense) _body;

        private Skill Skill => _card.Skill;

        public BudgetFitter(Card card, RarityRules rules, List<string> notes)
        {
            _card = card;
            _rules = rules;
            _notes = notes;
            _body = (card.Attack, card.Hp, card.Defense);
            _floors = new Dictionary<string, double>
            {
                ["damage"] = rules.Damage.Min, ["shield"] = rules.Shield.Min, ["heal"] = rules.Heal.Min, ["attackDown"] = rules.Buff.Min,
                ["drawCards"] = 1, ["manaGain"] = 1, ["damageReduction"] = 10, ["invulnerableTurns"] = 1,
                ["critChance"] = 0.15, ["lifestealPercent"] = 0.2, ["executeThreshold"] = 0.2, ["thornsPercent"] = 0.15,
            };
        }

        /// <param name="overBudget">마나를 올려도 넘치는 것은 깎지 않고 둔다. 규칙에 어긋난 것은 그래도 뺀다.</param>
        public void Fit(bool costLocked, bool overBudget = false)
        {
            NormalizeStatus();
            NormalizeActivated();
            RemoveAboveRarity();
            if (overBudget)
            {
                FillEmptyCard();
                if (!costLocked) RaiseCost();
                return;
            }
            if (!costLocked) MoveCost();

            var target = Skill.TargetScope;
            int count = Skill.TargetCount ?? 0;
            while (OverBudget() && NarrowTargets())
            {
            }
            if (target != Skill.TargetScope || count != Skill.TargetCount) Note($"예산에 맞춰 대상을 {SkillText.Target(Skill)}로 줄였습니다.");

            for (int i = 0; i < MaxTrims && OverBudget() && TrimOnce(); i++)
            {
            }
            if (_card.IsUnit || _card.IsStructure)
            {
                ShaveStats(_rules.Attack.Min, _rules.Hp.Min, _rules.Defense.Min);
                if (!Skill.IsVanilla) ShaveStats(1, 4, 0);
            }
            if (DropEffects()) RestoreBody();
            else if (_card.IsUnit || _card.IsStructure) ShaveStats(1, 4, 0);
            FillEmptyCard();
            RaiseCost();
        }

        private bool OverBudget() => PowerBudget.Used(_card) > PowerBudget.Allowed(_card.Rarity, _card.Cost, _card.CardType);

        private void Note(string text) => _notes?.Add(text);

        // ── 규칙에 어긋난 것부터 ─────────────────────────────────

        private void NormalizeStatus()
        {
            if (!Skill.HasStatus) return;
            var spec = StatusCatalog.Get(Skill.StatusEffect.Type);
            // 이로운 순환은 자기 몸에 품어야 하므로 산 몸이 있어야 한다.
            if (spec == null || (StatusCycle.IsCycle(spec.Type) && spec.Beneficial && !LivingBody.CanHostCycle(_card)))
            {
                Skill.StatusEffect = null;
                Note(spec == null ? "모르는 상태이상이라 뺐습니다." : $"이 카드의 몸은 품을 수 없는 상태이상이라 뺐습니다: {spec.Name}");
                return;
            }
            if (EffectCatalog.IsBlockedOnBody(spec)) Skill.BodyStatus = false;
            if (spec.DefaultValue > 0 && Skill.StatusEffect.Value <= 0) Skill.StatusEffect.Value = spec.DefaultValue;
        }

        private void NormalizeActivated()
        {
            var activated = Skill.Activated;
            if (activated == null) return;
            activated.Activated = null;
            foreach (var effect in EffectCatalog.ActiveIn(activated).Where(e => NotActivatable.Contains(e.Key)).ToList())
            {
                effect.Clear(activated);
                Note($"{effect.Label} 효과는 기동으로 되풀이할 수 없어 뺐습니다.");
            }
            ClearIdle(activated);
            if ((!_card.IsUnit && !_card.IsStructure) || !EffectCatalog.ActiveIn(activated).Any())
            {
                Skill.Activated = null;
                Note(_card.IsUnit || _card.IsStructure ? "기동 효과에 쓸 수 있는 수치가 없어 뺐습니다." : "기동 효과는 소환수와 건축물만 가질 수 있어 뺐습니다.");
                return;
            }
            // 🐛 수정: 원본은 체력을 낸 만큼만 돌려받는 회복이나 방어막을 그대로 두어서, 눌러도 얻는 것이 없는 기동이 나왔다.
            int gained = Math.Max(activated.Heal, activated.Shield);
            if (ActivationCost.Read(activated) == ActivationCostKind.PayHp && gained > 0 && gained <= BattleRules.PayHpCost
                && EffectCatalog.AbilitiesIn(activated).Count() == 1)
            {
                activated.ActivationCost = null;
                Note("체력을 내고 그만큼만 돌려받는 기동이라 비용을 없앴습니다.");
            }
            if (PowerBudget.EffectPower(activated) > PowerBudget.FreeActivationLimit
                && ActivationCost.Read(activated) == ActivationCostKind.None)
            {
                activated.ActivationCost = "payHp";
                Note($"공짜로 쓰기에는 강한 기동이라 비용을 붙였습니다: 내 체력 {BattleRules.PayHpCost}");
            }
            if (string.IsNullOrEmpty(activated.Name)) activated.Name = "기동";
        }

        private void RemoveAboveRarity()
        {
            int rank = RarityRules.Rank(_card.Rarity);
            foreach (var effect in EffectCatalog.ActiveIn(Skill).Where(e => RarityRules.Rank(e.MinRarity) > rank).ToList())
            {
                effect.Clear(Skill);
                Note($"{effect.Label} 효과는 이 등급에서 쓸 수 없어 뺐습니다.");
            }
        }

        // ── 마나 ─────────────────────────────────────────────────

        private void MoveCost()
        {
            RaiseCost();
            while (_card.Cost > 1 && PowerBudget.Used(_card) <= PowerBudget.Allowed(_card.Rarity, _card.Cost - 1, _card.CardType)) _card.Cost--;
        }

        private void RaiseCost()
        {
            while (OverBudget() && _card.Cost < _rules.MaxCost) _card.Cost++;
        }

        // ── 깎기 ─────────────────────────────────────────────────

        private bool NarrowTargets()
        {
            var spec = TargetSpec.Read(Skill);
            if (spec.Scope == TargetScope.All)
            {
                Skill.TargetScope = "multi";
                Skill.TargetCount = TargetSpec.MaxCount;
                Skill.IsAoeSpell = false;
                return true;
            }
            if (spec.Scope != TargetScope.Multi || spec.Count <= 1) return false;
            Skill.TargetCount = spec.Count - 1;
            if (Skill.TargetCount <= 1) Skill.TargetScope = "single";
            return true;
        }

        /// <summary>가장 비싼 효과의 수치를 한 걸음 줄인다. 더 줄일 것이 없으면 false다.</summary>
        private bool TrimOnce()
        {
            var effect = EffectCatalog.ActiveIn(Skill)
                .Where(e => _floors.ContainsKey(e.Key) && e.Read(Skill) > _floors[e.Key])
                .OrderByDescending(e => e.CostIn(Skill)).FirstOrDefault();
            if (effect != null)
            {
                double value = effect.Read(Skill);
                double step = effect.IsRatio ? 0.05 : Math.Max(1, ArchetypeRules.Round(value * 0.1));
                effect.Write(Skill, Math.Max(_floors[effect.Key], Math.Round(value - step, 2)));
                return true;
            }
            return TrimStatus() || TrimPassive(Skill.PassiveEffect);
        }

        private bool TrimStatus()
        {
            if (!Skill.HasStatus) return false;
            var status = Skill.StatusEffect;
            if (status.Duration > 1)
            {
                status.Duration--;
                return true;
            }
            if (status.Value <= _rules.Buff.Min) return false;
            status.Value = Math.Max(_rules.Buff.Min, status.Value - 2);
            return true;
        }

        private static bool TrimPassive(PassiveEffect passive)
        {
            if (passive == null) return false;
            if (Shrink(ref passive.EndTurnAoeShield, 2, 2) || Shrink(ref passive.EndTurnShield, 2, 2)
                || Shrink(ref passive.EndTurnAoeHeal, 2, 2)) return true;
            var aura = passive.Aura;
            return aura != null && (Shrink(ref aura.AttackBonus, 1, 1) || Shrink(ref aura.DefenseBonus, 1, 1)
                || Shrink(ref aura.DamageReduction, 5, 5));
        }

        private static bool Shrink(ref int value, int step, int floor)
        {
            if (value <= floor) return false;
            value = Math.Max(floor, value - step);
            return true;
        }

        private void ShaveStats(int minAttack, int minHp, int minDefense)
        {
            for (int i = 0; i < 80 && OverBudget(); i++)
            {
                if (_card.Attack > minAttack && _card.Attack >= _card.Hp / 2.0) _card.Attack--;
                else if (_card.Hp > minHp) _card.Hp -= 2;
                else if (_card.Defense > minDefense) _card.Defense--;
                else if (_card.Attack > minAttack) _card.Attack--;
                else return;
            }
        }

        /// <returns>하나라도 뺐으면 true.</returns>
        private bool DropEffects()
        {
            bool dropped = false;
            foreach (var effect in EffectCatalog.ActiveIn(Skill).OrderByDescending(e => e.CostIn(Skill)).ToList())
            {
                if (!OverBudget() || (!Skill.IsVanilla && EffectCatalog.AbilitiesIn(Skill).Count() <= 1)) break;
                effect.Clear(Skill);
                Note($"예산이 모자라 {effect.Label} 효과를 뺐습니다.");
                dropped = true;
            }
            return dropped;
        }

        /// <summary>
        /// 효과에 내주려고 깎은 몸을, 그 효과가 빠진 자리만큼 되돌린다.
        /// 🐛 수정: 원본은 효과를 뺀 뒤에도 몸을 1/0/4로 두어서, 예산이 남는데 약한 카드가 나왔다.
        /// </summary>
        private void RestoreBody()
        {
            if (!_card.IsUnit && !_card.IsStructure) return;
            ClearIdle(Skill);
            (_card.Attack, _card.Hp, _card.Defense) = _body;
            ShaveStats(_rules.Attack.Min, _rules.Hp.Min, _rules.Defense.Min);
            ShaveStats(1, 4, 0);
        }

        private void ClearIdle(Skill skill)
        {
            if (skill.Damage > 0) return;
            foreach (var effect in EffectCatalog.ActiveIn(skill).Where(e => NeedsDamage.Contains(e.Key)).ToList())
            {
                effect.Clear(skill);
                Note($"피해가 없으면 할 일이 없는 {effect.Label} 효과를 뺐습니다.");
            }
        }

        /// <summary>
        /// 효과가 하나도 남지 않은 소환수는 몸으로 싸우면 되지만, 나머지는 백지 카드가 된다.
        /// 🐛 수정: 원본은 피해가 빠지고 연타나 치명타만 남은 카드를 효과가 있는 것으로 쳤다.
        /// </summary>
        private void FillEmptyCard()
        {
            ClearIdle(Skill);
            if (Skill.Activated != null || EffectCatalog.AbilitiesIn(Skill).Any(e => e.Key != "isAoeSpell")) return;

            Skill.IsAoeSpell = false;
            if (_card.IsStructure) Skill.PassiveEffect = StructurePassives.Default(DeckStyle.Of(null), _card.Rarity);
            else if (!_card.IsUnit)
            {
                Skill.Damage = _rules.Damage.Min;
                Note($"남은 효과가 없어 대신 넣었습니다: 피해 {Skill.Damage}");
            }
            else if (!Skill.IsVanilla)
            {
                Skill.IsVanilla = true;
                RestoreBody();
            }
        }
    }
}
