using System;
using System.Collections.Generic;
using System.Linq;

namespace NovelDuelist.Core
{
    public sealed partial class BattleEngine
    {
        private struct HitResult
        {
            public int Dealt;
            public int Blocked;
            public int Shielded;
            public int Amplified;
            public int ShockBonus;
            public List<string> Chained;
            public bool Died;

            /// <summary>적힌 피해와 실제 피해가 왜 다른지 로그에 남긴다.</summary>
            public string Notes
            {
                get
                {
                    var notes = new List<string>();
                    if (Blocked > 0) notes.Add($"방어 {Blocked}");
                    if (Shielded > 0) notes.Add($"방어막 {Shielded}");
                    if (Amplified > 0) notes.Add($"취약 +{Amplified}");
                    if (ShockBonus > 0) notes.Add($"감전 +{ShockBonus}");
                    if (Chained != null) notes.Add("연쇄 " + string.Join(", ", Chained));
                    return notes.Count > 0 ? $" ({string.Join(", ", notes)})" : "";
                }
            }
        }

        /// <summary>전장에 소환수가 있으면 본체를 칠 수 없다. 직접 공격 카드만 예외다. 건축물은 막지 못한다.</summary>
        public static bool CanAttackFace(BattleSide defender, Card attacker) =>
            !defender.AttackableUnits.Any() || attacker.CanAttackDirectly;

        public int EffectiveAttack(Entity entity, BattleSide owner) =>
            Math.Max(0, entity.Attack + AuraSum(entity, owner, a => a.AttackBonus) - entity.Statuses.AttackPenalty);

        public int EffectiveDefense(Entity entity, BattleSide owner) =>
            Math.Max(0, entity.Defense - entity.Statuses.DefensePenalty) + AuraDefense(entity, owner);

        internal bool ResolveAttack(BattleSide side, int slot, string targetKey)
        {
            if (IsOver || slot < 0 || slot >= side.Board.Count) return false;
            var foe = OpponentOf(side);
            var entity = side.Board[slot];
            if (entity.IsStructure || entity.Attack <= 0 || entity.BlockedBy != null || !entity.CanAttack) return false;

            targetKey = LegalAttackTarget(side, foe, entity, targetKey);
            entity.CanAttack = false;
            TriggerTraps(side, TrapEvent.Attack, entity);
            if (IsOver) return true;
            if (!entity.IsAlive)
            {
                Write(LogKind.Muted, $"[{entity.Name}] 공격 전에 쓰러졌습니다.");
                return true;
            }

            int attack = EffectiveAttack(entity, side);
            var owner = targetKey.StartsWith("ally:", StringComparison.Ordinal) ? side : foe;
            var target = targetKey == TargetSpec.Face
                ? null
                : TargetSpec.Resolve(targetKey, side, foe) ?? (owner == foe ? foe.AttackableUnits.FirstOrDefault() : null);
            if (target == null)
            {
                DealFaceDamage(foe, attack, entity.Name, side);
                if (targetKey == TargetSpec.Face) GainOnHit(entity, null);
                return true;
            }

            // 소환수끼리는 서로 때린다. 반격 피해는 맞기 전의 공격력으로 정해진다.
            int counter = !target.IsStructure && target.Attack > 0 ? EffectiveAttack(target, owner) : 0;
            var hit = DamageEntity(target, attack, owner, defenseBonus: AuraDefense(target, owner));
            Write(LogKind.Damage, $"[{entity.Name}] → [{target.Name}] {hit.Dealt} 피해{hit.Notes}");
            bool attackerDied = false;
            if (counter > 0)
            {
                var back = DamageEntity(entity, counter, side, defenseBonus: AuraDefense(entity, side));
                attackerDied = back.Died;
                Write(LogKind.Damage, $"[{target.Name}] 반격 {back.Dealt} 피해{back.Notes}");
            }
            if (hit.Died)
            {
                Write(LogKind.Damage, $"[{target.Name}] 처치!");
                owner.RemoveDead();
            }
            if (attackerDied)
            {
                Write(LogKind.Damage, $"[{entity.Name}] 반격에 쓰러졌습니다.");
                side.RemoveDead();
            }
            GainOnHit(entity, target);
            return true;
        }

        /// <summary>공격에 성공한 뒤, 공격한 소환수에게 걸린 상태이상이 확률로 새 상태이상을 낳는다.</summary>
        /// <param name="target">본체를 쳤으면 null이다. 그때 맞은 쪽이 얻는 것은 걸 몸이 없다.</param>
        private void GainOnHit(Entity attacker, Entity target)
        {
            foreach (var source in attacker.Statuses.Items.Select(s => s.Spec).Where(s => s.OnHitGain?.Type != null).ToList())
            {
                var gain = source.OnHitGain;
                double chance = gain.Chance ?? 1;
                if (chance < 1 && !Rng.Chance(chance)) continue;
                var (receiver, other) = gain.ToSelf ?? true ? (attacker, target) : (target, attacker);
                var spec = StatusCatalog.Get(gain.Type);
                if (receiver == null || !receiver.IsAlive || spec == null) continue;
                if (StatusCycle.IsCycle(spec.Type) && !LivingBody.CanHostCycle(receiver)) continue;
                receiver.Statuses.Apply(spec.Type, gain.Turns > 0 ? gain.Turns : 2, gain.Value, other?.InstanceId ?? other?.Id);
                Write(LogKind.Status, $"[{receiver.Name}] {source.Name} 때문에 {spec.Name}");
            }
        }

        /// <summary>
        /// 요청받은 대상을 규칙에 맞게 고친다. 화면에서만 막으면 다른 경로가 규칙을 뚫으므로 해결 지점에서 강제한다.
        /// </summary>
        private string LegalAttackTarget(BattleSide side, BattleSide foe, Entity entity, string requested)
        {
            string forced = ForcedTargetKey(side, entity);
            if (forced != null) return forced;

            bool faceOpen = CanAttackFace(foe, entity);
            string front = foe.AttackableUnits.Select(e => TargetSpec.FoeKey(foe.Board.IndexOf(e))).FirstOrDefault();
            if (requested == TargetSpec.Face) return faceOpen ? TargetSpec.Face : front;

            var picked = TargetSpec.Resolve(requested, side, foe);
            bool legalPick = picked != null && picked.IsAlive && !picked.IsStructure && foe.Board.Contains(picked);
            if (legalPick) return requested;
            return faceOpen ? TargetSpec.Face : front;
        }

        /// <summary>
        /// 매혹에 걸린 소환수는 매혹을 건 소환수만 칠 수 있다. 그 소환수가 죽었으면 강제도 풀린다.
        /// 플레이버 팩은 성별이 다른 소환수를 노리도록 바꿀 수 있다.
        /// </summary>
        private string ForcedTargetKey(BattleSide side, Entity entity)
        {
            var rule = entity.Statuses.Items.FirstOrDefault(s => s.Spec.ForcedTarget != null);
            if (rule == null) return null;
            var foe = OpponentOf(side);
            string sex = BodySex.Read(entity);
            bool IsForced(Entity e) => e.IsAlive && !e.IsStructure && (rule.Spec.ForcedTarget == StatusSpec.ToOtherSex
                ? e != entity && BodySex.Read(e) != sex
                : rule.SourceId != null && (e.InstanceId ?? e.Id) == rule.SourceId);

            int index = foe.Board.FindIndex(IsForced);
            if (index >= 0) return TargetSpec.FoeKey(index);
            index = side.Board.FindIndex(IsForced);
            return index >= 0 ? TargetSpec.AllyKey(index) : null;
        }

        /// <summary>전장의 몸이 받는 피해는 전부 여기를 지난다. 순서: 방어력 → 취약 → 감전 → 방어막 → 체력.</summary>
        private HitResult DamageEntity(Entity entity, int damage, BattleSide owner, bool pierce = false, int defenseBonus = 0)
        {
            int raw = Math.Max(0, damage);
            int defense = pierce ? 0 : Math.Max(0, entity.Defense - entity.Statuses.DefensePenalty) + defenseBonus;
            int afterDefense = Math.Max(raw > 0 ? 1 : 0, raw - defense);
            var result = new HitResult
            {
                Blocked = raw - afterDefense,
                Amplified = (int)Math.Floor(afterDefense * entity.Statuses.DamageTakenMultiplier) - afterDefense,
                ShockBonus = afterDefense > 0 ? entity.Statuses.OnHitBonus : 0,
            };

            int total = afterDefense + result.Amplified + result.ShockBonus;
            if (!pierce && entity.Shield > 0 && total > 0)
            {
                result.Shielded = Math.Min(entity.Shield, total);
                entity.Shield -= result.Shielded;
                total -= result.Shielded;
            }
            entity.CurrentHp -= total;
            result.Dealt = total;

            if (afterDefense > 0 && entity.Statuses.HasChain) result.Chained = ChainShock(owner, entity);
            result.Died = !entity.IsAlive;
            return result;
        }

        /// <summary>감전된 대상이 맞으면 같은 전장의 감전된 나머지도 각자 자기 위력만큼 맞는다. 방어력을 무시한다.</summary>
        private static List<string> ChainShock(BattleSide owner, Entity origin)
        {
            List<string> chained = null;
            foreach (var other in owner.Board.Where(e => e != origin && e.IsAlive && e.Statuses.HasChain).ToList())
            {
                int damage = other.Statuses.ChainDamage;
                other.CurrentHp -= damage;
                (chained ?? (chained = new List<string>())).Add($"[{other.Name}] {damage}");
            }
            return chained;
        }

        /// <summary>본체가 받는 피해. 실제로 줄어든 체력을 돌려준다(흡혈이 이 값을 쓴다).</summary>
        internal int DealFaceDamage(BattleSide target, int damage, string source, BattleSide attacker, bool reflected = false)
        {
            if (target.Buffs.Invulnerable > 0)
            {
                Write(LogKind.Shield, $"{target.Name}의 무적 결계가 피해를 막았습니다.");
                return 0;
            }

            int remaining = Math.Max(0, damage);
            int cutPct = Math.Min(BattleRules.MaxDamageReductionPct, FaceDamageReduction(target));
            if (cutPct > 0)
            {
                int cut = (int)Math.Floor(remaining * (cutPct / 100.0));
                remaining -= cut;
                if (cut > 0) Write(LogKind.Shield, $"{target.Name} 피해 {cutPct}% 경감 (-{cut})");
            }

            double mult = target.Statuses.DamageTakenMultiplier;
            if (mult != 1) remaining = (int)Math.Floor(remaining * mult);
            remaining += target.Statuses.OnHitBonus;
            if (target.Statuses.HasChain)
            {
                var chained = ChainShock(target, null);
                if (chained != null) Write(LogKind.Damage, "감전 연쇄 " + string.Join(", ", chained));
                target.RemoveDead();
            }

            bool pierce = attacker != null && attacker.Buffs.PierceShield;
            if (pierce)
            {
                attacker.Buffs.PierceShield = false;
                Write(LogKind.Buff, $"실드 관통! {target.Name}의 방어막을 무시합니다.");
            }
            else if (target.Shield > 0)
            {
                int absorbed = Math.Min(target.Shield, remaining);
                target.SetShield(target.Shield - absorbed);
                remaining -= absorbed;
                if (absorbed > 0) Write(LogKind.Shield, $"{target.Name}의 방어막이 {absorbed} 흡수 (남은 방어막 {target.Shield})");
            }
            return LoseHp(target, remaining, source, attacker, reflected);
        }

        /// <summary>본체 체력이 줄어드는 마지막 구간. 공격, 지속 피해, 체력 비용이 모두 여기를 지난다.</summary>
        private int LoseHp(BattleSide target, int amount, string source, BattleSide attacker, bool reflected)
        {
            if (amount <= 0) return 0;
            bool wasAboveHalf = target.Hp > target.MaxHp * 0.5;
            target.Hp -= amount;
            Write(LogKind.Damage, $"[{source}] {target.Name}에게 {amount} 피해");

            if (wasAboveHalf && target.Hp <= target.MaxHp * 0.5 && target.Hp > 0)
                TriggerTraps(OpponentOf(target), TrapEvent.Damaged, null);

            if (target.Buffs.Thorns > 0 && attacker != null && !reflected)
            {
                int back = Math.Max(1, (int)Math.Floor(amount * target.Buffs.Thorns));
                DealFaceDamage(attacker, back, "가시 반사", null, reflected: true);
            }
            if (target.Key == SideKey.Boss) _bot?.OnDamaged(target);
            return amount;
        }

        // ── 오라 ─────────────────────────────────────────────────
        // 오라도 약화처럼 저장하지 않고 읽을 때 계산한다. 건축물이 부서지면 바로 사라져야 하기 때문이다.

        private static int AuraSum(Entity entity, BattleSide owner, Func<Aura, int> read) =>
            ActiveAuras(owner).Where(a => AuraApplies(a.Key, a.Value, entity)).Sum(a => Math.Max(0, read(a.Value)));

        private static int AuraDefense(Entity entity, BattleSide owner) => AuraSum(entity, owner, a => a.DefenseBonus);

        private static int FaceDamageReduction(BattleSide side)
        {
            int aura = ActiveAuras(side).Sum(a => Math.Max(0, a.Value.DamageReduction));
            int buff = side.Buffs.DamageReductionTurns > 0 ? side.Buffs.DamageReduction : 0;
            return Math.Min(BattleRules.MaxDamageReductionPct, aura) + buff;
        }

        private static IEnumerable<KeyValuePair<Entity, Aura>> ActiveAuras(BattleSide side) =>
            side.Board.Where(e => e.IsStructure && e.IsAlive && !e.Disabled && e.Skill?.PassiveEffect?.Aura != null)
                .Select(e => new KeyValuePair<Entity, Aura>(e, e.Skill.PassiveEffect.Aura));

        private static bool AuraApplies(Entity source, Aura aura, Entity entity)
        {
            switch (aura.Scope)
            {
                case "archetype": return !string.IsNullOrEmpty(entity.ThemeId) && entity.ThemeId == source.ThemeId;
                case "element": return entity.Element == (string.IsNullOrEmpty(aura.ScopeValue) ? source.Element : aura.ScopeValue);
                case "cardType": return entity.CardType == (string.IsNullOrEmpty(aura.ScopeValue) ? CardTypes.Unit : aura.ScopeValue);
                default: return true;
            }
        }

        // ── 상태이상 ─────────────────────────────────────────────

        private void TickBoardStatuses(BattleSide side)
        {
            for (int i = side.Board.Count - 1; i >= 0; i--)
            {
                var entity = side.Board[i];
                entity.BlockedBy = null;
                foreach (var dot in entity.Statuses.DamageOverTime())
                {
                    entity.CurrentHp -= dot.Value;
                    Write(LogKind.Status, $"[{entity.Name}] {dot.Spec.Name} 피해 {dot.Value}");
                }
                if (entity.IsAlive)
                {
                    var blocked = entity.Statuses.ConsumeBlocking();
                    if (blocked != null)
                    {
                        // 기절한 턴에는 다른 상태이상도 줄지 않는다.
                        entity.BlockedBy = blocked.Type;
                        Write(LogKind.Status, $"[{entity.Name}] {blocked.Name} 상태라 이번 턴 행동하지 못합니다.");
                        continue;
                    }
                    foreach (var expired in entity.Statuses.Decay()) AdvanceCycle(expired, entity, side);
                }
                if (entity.IsAlive) continue;
                Write(LogKind.Status, $"[{entity.Name}] 상태이상으로 쓰러졌습니다.");
                side.Board.RemoveAt(i);
            }
        }

        private void AdvanceCycle(StatusSpec expired, Entity host, BattleSide hostSide)
        {
            var cycle = StatusCycle.Get(expired.Type);
            if (cycle == null) return;
            if (cycle.Next != null)
            {
                host.Statuses.Apply(cycle.Next, cycle.NextTurns, 0);
                Write(LogKind.Status, $"[{host.Name}] {expired.Name} → {StatusCatalog.Get(cycle.Next).Name}");
                return;
            }

            var board = cycle.ToHostSide ? hostSide : OpponentOf(hostSide);
            if (board.UnitCount >= BattleRules.SlotCap)
            {
                if (++host.CycleHold <= StatusCycle.HoldTurns)
                {
                    host.Statuses.Apply(expired.Type, 1, 0);
                    Write(LogKind.Status, $"[{host.Name}] 자리가 없어 {expired.Name} 단계가 한 턴 미뤄집니다.");
                    return;
                }
                host.CycleHold = 0;
                host.CurrentHp -= cycle.BurstDamage;
                Write(LogKind.Status, $"[{host.Name}] 나올 자리가 없어 안에서 터졌습니다. {cycle.BurstDamage} 피해");
                return;
            }

            host.CycleHold = 0;
            string id = $"cycle-{expired.Type}-{TurnCount}-{board.Board.Count}-{host.InstanceId ?? host.Id}";
            board.Board.Add(new Entity
            {
                Id = id,
                InstanceId = id,
                Name = cycle.TokenName,
                Element = cycle.Element,
                Attack = cycle.Attack,
                Defense = cycle.Defense,
                MaxHp = cycle.Hp,
                CurrentHp = cycle.Hp,
                SummonedTurn = TurnCount,
                HostImmune = true,
                IsToken = true,
                Skill = new Skill { IsVanilla = true },
            });
            host.CurrentHp -= cycle.HostDamage;
            Write(LogKind.Status, $"[{host.Name}]에게서 [{cycle.TokenName}] 탄생! ({cycle.Attack}/{cycle.Defense}/{cycle.Hp})");
        }

        private static bool CanGoOnBody(StatusSpec spec, bool allowBody) =>
            !spec.EntityOnly || (allowBody && !spec.BlocksTurn && !spec.MeaninglessOnBody && !StatusCycle.IsCycle(spec.Type));

        /// <summary>
        /// 대상을 고르지 않은 상태이상이 어디에 걸릴지 정한다: 본체, 최전방, 또는 숙주가 될 수 있는 몸.
        /// 걸리지 않았으면 false다.
        /// </summary>
        private bool ApplyStatusToSide(BattleSide side, StatusSpec spec, int duration, int value, bool allowBody = false, string sourceId = null)
        {
            int turns = Math.Max(1, duration);
            Entity target;
            if (CanGoOnBody(spec, allowBody))
            {
                target = spec.PrefersEntity && !allowBody ? side.AttackableUnits.FirstOrDefault() : null;
                if (target == null)
                {
                    side.Statuses.Apply(spec.Type, turns, value, sourceId);
                    Write(LogKind.Status, $"{side.Name} 본체에 {spec.Name} {turns}턴");
                    return true;
                }
            }
            else
            {
                bool cycle = StatusCycle.IsCycle(spec.Type);
                target = side.Board.FirstOrDefault(e => e.IsAlive && (!cycle || LivingBody.CanHostCycle(e)));
            }

            if (target == null)
            {
                Write(LogKind.Muted, $"{spec.Name} 불발: {side.Name} 전장에 걸 대상이 없습니다.");
                return false;
            }
            target.Statuses.Apply(spec.Type, turns, value, sourceId);
            Write(LogKind.Status, $"[{target.Name}] {spec.Name} {turns}턴");
            return true;
        }
    }
}
