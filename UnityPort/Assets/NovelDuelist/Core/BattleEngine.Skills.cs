using System;
using System.Collections.Generic;
using System.Linq;

namespace NovelDuelist.Core
{
    // 카드 효과 해석기 (원본 skill-effects.js). 주문, 전투의 함성, 함정, 기동이 모두 ApplySkill 하나를 지난다.
    public sealed partial class BattleEngine
    {
        private const double DefaultCritMultiplier = 1.8;

        /// <summary>효과 한 번의 실행 정보. 시전자가 누구든 Side가 시전자 진영이다.</summary>
        private sealed class SkillCast
        {
            public readonly Card Card;
            public readonly Skill Skill;
            public readonly BattleSide Side;
            public readonly BattleSide Foe;
            public IReadOnlyList<string> Picked;
            public string Label = "효과";
            /// <summary>"전체" 대상이 정말 전체에 닿는가. 턴마다 쓰는 기동만 false다.</summary>
            public bool AllowAoe;

            public SkillCast(Card card, Skill skill, BattleSide side, BattleSide foe)
            {
                Card = card;
                Skill = skill;
                Side = side;
                Foe = foe;
            }
        }

        /// <summary>효과의 순서는 원본과 같다. 피해로 자리가 빈 다음에 토큰이 서는 식으로 순서가 결과를 바꾼다.</summary>
        private void ApplySkill(SkillCast cast)
        {
            var skill = cast.Skill;
            if (!PayActivationCost(cast)) return;
            if (skill.Damage > 0) ApplyDamage(cast);
            if (skill.Shield > 0) ApplyShield(cast);
            if (skill.Heal > 0) ApplyHeal(cast);
            ApplyResources(cast);
            ApplyBuffs(cast);
            if (skill.AttackDown > 0) ApplyAttackDown(cast);
            if (skill.Silence) ApplySilence(cast);
            if (skill.Destroy > 0) ApplyDestroy(cast);
            if (skill.FuseSummon > 0) ApplyFusion(cast);
            if (skill.Evolve > 0) ApplyEvolve(cast);
            if (skill.ElementShift > 0) ApplyElementShift(cast);
            if (skill.Transform > 0) ApplyTransform(cast);
            if (skill.DestroyStructure > 0) DestroyStructures(cast);
            if (skill.DisableStructure > 0) DisableStructures(cast);
            if (skill.SearchDeck > 0) ApplySearch(cast);
            if (skill.SummonToken > 0) ApplyTokens(cast);
            if (skill.HasStatus) ApplySkillStatus(cast);
        }

        /// <summary>
        /// 이 효과가 닿는 대상. 효과마다 따로 해석하면 "적 전체"가 어떤 효과에서만 전체가 되므로 전부 여기를 쓴다.
        /// </summary>
        private ResolvedTargets ResolveTargets(SkillCast cast)
        {
            var result = new ResolvedTargets();
            if (cast.Picked != null && cast.Picked.Count > 0)
            {
                result.Explicit = true;
                foreach (string key in cast.Picked)
                {
                    if (key == TargetSpec.Face) result.FoeFace = true;
                    else if (key == TargetSpec.SelfFace) result.SelfFace = true;
                    else if (TargetSpec.Resolve(key, cast.Side, cast.Foe) is Entity entity) result.Entities.Add(entity);
                }
                return result;
            }

            var spec = TargetSpec.Read(cast.Skill);
            bool all = spec.Scope == TargetScope.All && cast.AllowAoe;
            bool random = spec.Scope == TargetScope.Random;
            if (!all && !random) return result;

            result.Explicit = true;
            bool hitsAllies = spec.Side == TargetSide.Ally || spec.Side == TargetSide.Any;
            bool hitsFoes = spec.Side != TargetSide.Ally;
            var pool = new List<Entity>();
            if (hitsFoes) pool.AddRange(cast.Foe.Board.Where(e => e.IsAlive));
            if (hitsAllies) pool.AddRange(cast.Side.Board.Where(e => e.IsAlive));

            if (random && pool.Count > 0)
            {
                result.Entities.Add(Rng.Pick(pool));
                return result;
            }
            if (all) result.Entities.AddRange(pool);
            result.FoeFace = hitsFoes;
            result.SelfFace = hitsAllies && (all || !hitsFoes);
            return result;
        }

        /// <summary>대상을 골랐으면 그것, 아니면 적 최전방 하나.</summary>
        private List<Entity> TargetsOrFront(SkillCast cast)
        {
            var targets = ResolveTargets(cast);
            return targets.Explicit && targets.Entities.Count > 0 ? targets.Entities : cast.Foe.Board.Take(1).ToList();
        }

        /// <summary>후보 가운데 고른 것이 있으면 그것, 없으면 후보 순서대로 limit개.</summary>
        private List<Entity> ChosenAmong(SkillCast cast, List<Entity> candidates, int limit)
        {
            var chosen = ResolveTargets(cast).Entities.Where(candidates.Contains).ToList();
            return (chosen.Count > 0 ? chosen : candidates).Take(limit).ToList();
        }

        private void RemoveDeadOnBothSides()
        {
            Player.RemoveDead();
            Boss.RemoveDead();
        }

        // ── 비용 ─────────────────────────────────────────────────

        private static IEnumerable<Entity> Sacrificeable(SkillCast cast, bool structure) =>
            cast.Side.Board.Where(e => e.IsAlive && e.IsStructure == structure && e != cast.Card
                && (cast.Card.InstanceId == null || e.InstanceId != cast.Card.InstanceId));

        private static bool CanPay(SkillCast cast)
        {
            switch (ActivationCost.Read(cast.Skill))
            {
                case ActivationCostKind.DiscardHand: return cast.Side.Hand.Count > 0;
                case ActivationCostKind.SacrificeMinion: return Sacrificeable(cast, structure: false).Any();
                case ActivationCostKind.SacrificeStructure: return Sacrificeable(cast, structure: true).Any();
                case ActivationCostKind.PayHp: return cast.Side.Hp > BattleRules.PayHpCost;
                default: return true;
            }
        }

        private bool PayActivationCost(SkillCast cast)
        {
            var kind = ActivationCost.Read(cast.Skill);
            if (kind == ActivationCostKind.None) return true;
            if (!CanPay(cast))
            {
                Write(LogKind.Muted, $"[{cast.Card.Name}] {ActivationCost.Describe(cast.Skill)} 치를 것이 없어 불발했습니다.");
                return false;
            }

            string paid;
            switch (kind)
            {
                case ActivationCostKind.DiscardHand:
                    paid = $"손패 [{DiscardRandom(cast.Side).Name}]";
                    break;
                case ActivationCostKind.PayHp:
                    LoseHp(cast.Side, BattleRules.PayHpCost, "체력 희생", attacker: null, reflected: true);
                    paid = $"체력 {BattleRules.PayHpCost}";
                    break;
                default:
                    bool structure = kind == ActivationCostKind.SacrificeStructure;
                    var victim = Sacrificeable(cast, structure).OrderBy(e => structure ? e.Cost : e.Attack + e.CurrentHp).First();
                    cast.Side.Board.Remove(victim);
                    paid = $"[{victim.Name}]";
                    break;
            }
            Write(LogKind.Buff, $"[{cast.Card.Name}] 비용 지불: {paid}");
            return true;
        }

        // ── 피해 ─────────────────────────────────────────────────

        private void ApplyDamage(SkillCast cast)
        {
            var skill = cast.Skill;
            int damage = RollDamage(cast);
            var spec = TargetSpec.Read(skill);
            var kind = TargetSpec.ReadDamageTarget(skill);
            var targets = ResolveTargets(cast);

            int dealt = 0;
            if (kind == DamageTarget.Body)
            {
                int hits = spec.Scope == TargetScope.Multi && spec.Side != TargetSide.Ally ? Math.Max(1, spec.Count) : 1;
                for (int i = 0; i < hits; i++) dealt += HitFace(cast, damage);
            }
            else if (targets.Explicit)
            {
                dealt += HitEntities(cast, targets.Entities, damage);
                int faceHits = targets.FoeFace && kind != DamageTarget.Field ? 1 : 0;
                // 대상이 모자라 남은 타수는 버리지 않고 본체로 보낸다.
                if (spec.Scope == TargetScope.Multi && spec.Side != TargetSide.Ally && kind != DamageTarget.Field)
                    faceHits = Math.Max(faceHits, spec.Count - targets.Entities.Count);
                for (int i = 0; i < faceHits; i++) dealt += HitFace(cast, damage);
            }
            else if (cast.AllowAoe && skill.IsAoeSpell)
            {
                dealt += HitEntities(cast, cast.Foe.Board.ToList(), damage);
                dealt += HitFace(cast, damage);
            }
            else if (kind == DamageTarget.Field)
            {
                var front = cast.Foe.Board.Where(e => e.IsAlive).Take(1).ToList();
                if (front.Count == 0) Write(LogKind.Muted, "전장에 때릴 대상이 없어 불발했습니다.");
                dealt += HitEntities(cast, front, damage);
            }
            else
            {
                dealt += HitFace(cast, damage);
            }

            int healed = (int)Math.Floor(dealt * skill.LifestealPercent);
            if (healed <= 0) return;
            HealBody(cast.Side, healed);
            Write(LogKind.Heal, $"흡혈로 {cast.Side.Name} 체력 +{healed}");
        }

        private int RollDamage(SkillCast cast)
        {
            var skill = cast.Skill;
            int damage = skill.Damage * Math.Max(1, skill.MultiHit);
            if (skill.CritChance > 0 && Rng.Chance(skill.CritChance))
            {
                damage = (int)Math.Floor(damage * (skill.CritMultiplier > 0 ? skill.CritMultiplier : DefaultCritMultiplier));
                Write(LogKind.Buff, $"치명타! 피해가 {damage}로 늘었습니다.");
            }
            if (skill.ExecuteThreshold > 0 && cast.Foe.Hp <= cast.Foe.MaxHp * skill.ExecuteThreshold)
            {
                damage *= BattleRules.ExecuteMult;
                Write(LogKind.Buff, $"처형! 피해가 {damage}로 늘었습니다.");
            }
            return damage;
        }

        private int HitFace(SkillCast cast, int damage) =>
            DealFaceDamage(cast.Foe, damage, $"{cast.Card.Name} {cast.Label}", cast.Side);

        private int HitEntities(SkillCast cast, List<Entity> entities, int damage)
        {
            int dealt = 0;
            foreach (var entity in entities)
            {
                var owner = cast.Foe.Board.Contains(entity) ? cast.Foe : cast.Side;
                var hit = DamageEntity(entity, damage, owner, cast.Skill.PierceShield);
                dealt += hit.Dealt;
                Write(LogKind.Damage, $"[{cast.Card.Name}] → [{entity.Name}] {hit.Dealt} 피해{hit.Notes}");
            }
            RemoveDeadOnBothSides();
            return dealt;
        }

        // ── 방어막, 회복, 자원, 버프 ─────────────────────────────

        private void ApplyShield(SkillCast cast)
        {
            cast.Side.AddShieldUncapped(cast.Skill.Shield);
            Write(LogKind.Shield, $"[{cast.Card.Name}] {cast.Side.Name} 방어막 +{cast.Skill.Shield}");
            TriggerTraps(cast.Side, TrapEvent.Shielded, null);
        }

        private static void HealBody(BattleSide side, int amount) => side.Hp = Math.Min(side.MaxHp, side.Hp + amount);

        private void ApplyHeal(SkillCast cast)
        {
            int amount = cast.Skill.Heal;
            var targets = ResolveTargets(cast);
            var allies = targets.Entities.Where(cast.Side.Board.Contains).ToList();
            bool body = targets.SelfFace;

            if (allies.Count == 0 && !body)
            {
                body = cast.Skill.HpTarget != "minion";
                if (!body)
                {
                    var self = cast.Side.Board.FirstOrDefault(e => e.InstanceId == cast.Card.InstanceId || e.Name == cast.Card.Name);
                    if (self == null) Write(LogKind.Muted, "회복할 소환수가 전장에 없습니다.");
                    else allies.Add(self);
                }
            }

            foreach (var ally in allies)
            {
                int before = ally.CurrentHp;
                ally.CurrentHp = Math.Min(ally.MaxHp, before + amount);
                Write(LogKind.Heal, $"[{ally.Name}] 체력 {before} → {ally.CurrentHp}");
            }
            if (!body) return;
            HealBody(cast.Side, amount);
            Write(LogKind.Heal, $"[{cast.Card.Name}] {cast.Side.Name} 체력 +{amount}");
        }

        private void ApplyResources(SkillCast cast)
        {
            var skill = cast.Skill;
            var side = cast.Side;
            if (skill.MaxHpGain > 0)
            {
                side.MaxHp += skill.MaxHpGain;
                side.Hp += skill.MaxHpGain;
                Write(LogKind.Heal, $"{side.Name} 최대 체력 +{skill.MaxHpGain} ({side.Hp}/{side.MaxHp})");
            }
            if (skill.ManaGain > 0)
            {
                side.Mana = Math.Min(BattleRules.MaxMana, side.Mana + skill.ManaGain);
                Write(LogKind.Buff, $"{side.Name} 마나 +{skill.ManaGain}");
            }
            if (skill.DrawCards > 0)
            {
                int drawn = DrawByEffect(side, skill.DrawCards);
                if (drawn > 0) Write(LogKind.Buff, $"{side.Name} 카드 {drawn}장 드로우");
            }
            if (skill.DiscardCard)
            {
                var gone = DiscardRandom(cast.Foe);
                Write(gone != null ? LogKind.Status : LogKind.Muted, gone != null
                    ? $"{cast.Foe.Name}의 손패 [{gone.Name}] 파기!"
                    : "파기할 손패가 없습니다.");
            }
        }

        private void ApplyBuffs(SkillCast cast)
        {
            var skill = cast.Skill;
            var buffs = cast.Side.Buffs;
            string who = cast.Side.Name;
            if (skill.DoubleCastNext)
            {
                buffs.DoubleCast = true;
                Write(LogKind.Buff, $"{who}의 다음 카드가 두 번 발동합니다.");
            }
            if (skill.InvulnerableTurns > 0)
            {
                buffs.Invulnerable = skill.InvulnerableTurns;
                Write(LogKind.Buff, $"{who} {skill.InvulnerableTurns}턴 동안 무적!");
            }
            if (skill.PierceShield)
            {
                buffs.PierceShield = true;
                Write(LogKind.Buff, $"{who}의 다음 본체 타격이 방어막을 무시합니다.");
            }
            if (skill.DamageReduction > 0)
            {
                buffs.DamageReduction = skill.DamageReduction;
                buffs.DamageReductionTurns = SkillInfo.ReductionTurns(skill);
                Write(LogKind.Buff, $"{who} {buffs.DamageReductionTurns}턴간 받는 피해 {skill.DamageReduction}% 감소");
            }
            if (skill.ThornsPercent > 0)
            {
                // 약한 결계가 강한 결계를 덮으면 카드를 낸 순서 때문에 손해를 본다. 센 쪽을 남긴다.
                buffs.Thorns = Math.Max(buffs.Thorns, skill.ThornsPercent);
                buffs.ThornsTurns = Math.Max(buffs.ThornsTurns, BattleRules.ThornsTurns);
                Write(LogKind.Buff, $"{who} 받은 피해의 {Math.Round(buffs.Thorns * 100)}%를 반사합니다.");
            }
        }

        // ── 소환수에게 거는 효과 ─────────────────────────────────

        private void ApplyAttackDown(SkillCast cast)
        {
            foreach (var entity in TargetsOrFront(cast))
            {
                int before = entity.Attack;
                entity.Attack = Math.Max(0, before - cast.Skill.AttackDown);
                Write(LogKind.Status, $"[{entity.Name}] 공격력 {before} → {entity.Attack}");
            }
        }

        private void ApplySilence(SkillCast cast)
        {
            foreach (var entity in TargetsOrFront(cast))
            {
                entity.Skill = null;
                entity.Silenced = true;
                Write(LogKind.Status, $"[{entity.Name}]의 효과가 무효화되었습니다.");
            }
        }

        private void ApplyDestroy(SkillCast cast)
        {
            var targets = TargetsOrFront(cast).Take(cast.Skill.Destroy).ToList();
            if (targets.Count == 0) Write(LogKind.Muted, "파괴할 대상이 없습니다.");
            DestroyAll(cast, targets);
        }

        private void DestroyAll(SkillCast cast, List<Entity> targets)
        {
            foreach (var entity in targets)
            {
                entity.CurrentHp = 0;
                Write(LogKind.Damage, $"[{cast.Card.Name}] → [{entity.Name}] 파괴!");
            }
            RemoveDeadOnBothSides();
        }

        private void ApplyFusion(SkillCast cast)
        {
            int made = 0;
            while (made < cast.Skill.FuseSummon && FuseFromHand(cast.Side)) made++;
            if (made == 0) Write(LogKind.Muted, "융합할 수 있는 카드가 없습니다. 손패의 합체 카드와 재료가 필요합니다.");
        }

        private void ApplyEvolve(SkillCast cast)
        {
            var candidates = cast.Side.AttackableUnits.OrderBy(e => e.Cost).ToList();
            int evolved = ChosenAmong(cast, candidates, cast.Skill.Evolve)
                .Count(e => Evolve(cast.Side, e, cast.Skill.EvolveInto, $"[{cast.Card.Name}]"));
            if (evolved == 0) Write(LogKind.Muted, "진화할 대상이 없습니다. 덱에 진화형이 있어야 합니다.");
        }

        private void ApplyElementShift(SkillCast cast)
        {
            string goal = Elements.IsKnown(cast.Skill.ElementShiftTo) ? cast.Skill.ElementShiftTo : cast.Card.Element ?? "nature";
            var candidates = cast.Side.AttackableUnits.Where(e => e.Element != goal).ToList();
            var targets = ChosenAmong(cast, candidates, cast.Skill.ElementShift);
            if (targets.Count == 0) Write(LogKind.Muted, "속성을 바꿀 소환수가 없습니다.");
            foreach (var entity in targets)
            {
                entity.Element = goal;
                Write(LogKind.Buff, $"[{entity.Name}] {Elements.NameOf(goal)} 속성으로 변경");
            }
        }

        private void ApplyTransform(SkillCast cast)
        {
            var candidates = cast.Foe.AttackableUnits.OrderByDescending(e => e.Attack).ToList();
            var targets = ChosenAmong(cast, candidates, cast.Skill.Transform);
            if (targets.Count == 0) Write(LogKind.Muted, "변신시킬 대상이 없습니다.");
            foreach (var entity in targets) Transform(cast.Foe, entity);
        }

        private List<Entity> StructureTargets(SkillCast cast, int limit)
        {
            var chosen = ResolveTargets(cast).Entities.Where(e => e.IsStructure).ToList();
            return (chosen.Count > 0 ? chosen : cast.Foe.Board.Where(e => e.IsStructure)).Take(limit).ToList();
        }

        private void DestroyStructures(SkillCast cast)
        {
            var targets = StructureTargets(cast, cast.Skill.DestroyStructure);
            if (targets.Count > 0) DestroyAll(cast, targets);
        }

        private void DisableStructures(SkillCast cast)
        {
            foreach (var entity in StructureTargets(cast, cast.Skill.DisableStructure))
            {
                entity.Disabled = true;
                Write(LogKind.Status, $"필드 [{entity.Name}]의 효과가 멎었습니다.");
            }
        }

        // ── 덱과 토큰 ────────────────────────────────────────────

        private void ApplySearch(SkillCast cast)
        {
            var side = cast.Side;
            var card = cast.Card;
            bool themed = !string.IsNullOrEmpty(card.ThemeId) || !string.IsNullOrEmpty(card.ThemeName);
            for (int i = 0; i < cast.Skill.SearchDeck; i++)
            {
                if (side.Hand.Count >= BattleRules.HandCap || side.Deck.Count == 0)
                {
                    Write(LogKind.Muted, side.Deck.Count == 0 ? "덱이 비어 서치할 수 없습니다." : "손패가 가득 차 더 가져올 수 없습니다.");
                    return;
                }
                int index = themed ? side.Deck.FindIndex(c => c.ThemeId == card.ThemeId || c.ThemeName == card.ThemeName) : -1;
                if (index < 0) index = side.Deck.Count - 1;
                var found = side.Deck[index];
                side.Deck.RemoveAt(index);
                side.Hand.Add(found);
                Write(LogKind.Buff, side == Me
                    ? $"덱에서 {Josa.Eul(found.Name)} 가져왔습니다."
                    : $"{side.Name}: 덱에서 카드 1장을 가져갔습니다.");
            }
        }

        private void ApplyTokens(SkillCast cast)
        {
            var side = cast.Side;
            var card = cast.Card;
            int made = 0;
            while (made < cast.Skill.SummonToken && side.UnitCount < BattleRules.SlotCap)
            {
                string id = $"token-{card.Id}-{TurnCount}-{side.Board.Count}";
                side.Board.Add(new Entity
                {
                    Id = id,
                    InstanceId = id,
                    Name = $"{card.Name}의 그림자",
                    Element = string.IsNullOrEmpty(card.Element) ? "dark" : card.Element,
                    ThemeId = card.ThemeId,
                    ThemeName = card.ThemeName,
                    ThemeKeyword = card.ThemeKeyword,
                    ImageUrl = card.ImageUrl,
                    Attack = 4,
                    Defense = 2,
                    MaxHp = 10,
                    CurrentHp = 10,
                    SummonedTurn = TurnCount,
                    IsToken = true,
                    Skill = new Skill { IsVanilla = true },
                });
                made++;
            }
            Write(made > 0 ? LogKind.Play : LogKind.Muted,
                made > 0 ? $"[{card.Name}] 토큰 {made}체 소환 (4/2/10)" : "전장이 가득 차 토큰을 소환할 수 없습니다.");
        }

        // ── 상태이상 ─────────────────────────────────────────────

        private void ApplySkillStatus(SkillCast cast)
        {
            var status = cast.Skill.StatusEffect;
            var spec = StatusCatalog.Get(status.Type);
            if (spec == null) return;
            string sourceId = cast.Card.InstanceId ?? cast.Card.Id;
            var targets = ResolveTargets(cast);

            if (targets.Entities.Count == 0 && !targets.FoeFace && !targets.SelfFace)
            {
                var side = TargetSpec.Read(cast.Skill).Side;
                bool own = side == TargetSide.Ally || side == TargetSide.Self;
                ApplyStatusToSide(own ? cast.Side : cast.Foe, spec, status.Duration, status.Value, cast.Skill.BodyStatus, sourceId);
                return;
            }

            int turns = Math.Max(1, status.Duration);
            if (targets.FoeFace) ApplyStatusToBody(cast, cast.Foe, spec, turns, sourceId, targets.Entities.Count == 0);
            if (targets.SelfFace) ApplyStatusToBody(cast, cast.Side, spec, turns, sourceId, targets.Entities.Count == 0);
            foreach (var entity in targets.Entities)
            {
                if (StatusCycle.IsCycle(spec.Type) && !LivingBody.CanHostCycle(entity))
                {
                    Write(LogKind.Muted, $"[{entity.Name}] {spec.Name} 불발: 숙주가 될 수 없는 몸입니다.");
                    continue;
                }
                entity.Statuses.Apply(spec.Type, turns, status.Value, sourceId);
                Write(LogKind.Status, $"[{entity.Name}] {spec.Name} {turns}턴");
            }
        }

        private void ApplyStatusToBody(SkillCast cast, BattleSide side, StatusSpec spec, int turns, string sourceId, bool reportFizzle)
        {
            if (CanGoOnBody(spec, cast.Skill.BodyStatus))
            {
                side.Statuses.Apply(spec.Type, turns, cast.Skill.StatusEffect.Value, sourceId);
                Write(LogKind.Status, $"{side.Name} 본체에 {spec.Name} {turns}턴");
            }
            else if (reportFizzle)
            {
                Write(LogKind.Muted, $"{spec.Name} 불발: 본체에는 걸 수 없습니다. 소환수를 고르면 걸립니다.");
            }
        }
    }
}
