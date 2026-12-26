using System;
using System.Collections.Generic;
using System.Linq;

namespace NovelDuelist.Core
{
    public enum BattleResult { InProgress, Victory, Defeat }

    /// <summary>카드를 낼 수 있는지와 그 이유.</summary>
    public readonly struct PlayCheck
    {
        public readonly bool Ok;
        public readonly string Reason;

        private PlayCheck(bool ok, string reason)
        {
            Ok = ok;
            Reason = reason;
        }

        public static readonly PlayCheck Allowed = new PlayCheck(true, null);

        public static PlayCheck Denied(string reason) => new PlayCheck(false, reason);
    }

    /// <summary>
    /// 전투 규칙 (원본 battle-engine.js). Unity에 의존하지 않으므로 화면 없이도 한 판을 돌릴 수 있다.
    /// 카드 사용은 PlayCardFor, 공격은 ResolveAttack, 기동은 Activate, 턴 경계는 StartTurn/EndTurn을 지난다.
    /// 플레이어 버튼도 보스 AI도 같은 함수를 부른다.
    /// </summary>
    public sealed partial class BattleEngine
    {
        private readonly BossBot _bot;
        private int _entryDepth;
        private bool _trapChainGuard;

        public BattleSide Player { get; } = new BattleSide(SideKey.Player) { Name = "플레이어" };
        public BattleSide Boss { get; } = new BattleSide(SideKey.Boss);
        public BossDefinition BossInfo { get; }
        public IReadOnlyList<Archetype> Archetypes { get; }
        public SeededRng Rng { get; }
        public int TurnCount { get; private set; } = 1;
        public SideKey ActiveSide { get; private set; } = SideKey.Player;
        public bool BossEnraged => _bot.Enraged;
        public List<LogEntry> Log { get; } = new List<LogEntry>();

        public event Action<LogEntry> Logged;

        public BattleResult Result
        {
            get
            {
                if (Boss.Hp <= 0) return BattleResult.Victory;
                return Player.Hp <= 0 ? BattleResult.Defeat : BattleResult.InProgress;
            }
        }

        public bool IsOver => Result != BattleResult.InProgress;

        public BattleEngine(CardLibrary library, IEnumerable<Card> playerDeck, BossDefinition boss, uint seed)
        {
            BossInfo = boss;
            Archetypes = library.Archetypes;
            Rng = new SeededRng(seed);
            _bot = new BossBot(this);

            Player.Hp = Player.MaxHp = BattleRules.PlayerBaseHp;
            Player.Mana = Player.MaxMana = 1;
            Boss.Name = boss.Name;
            Boss.Hp = Boss.MaxHp = boss.MaxHp;
            Boss.Mana = Boss.MaxMana = 1;
            Boss.AddShieldUncapped(boss.Shield);

            // 난수를 쓰는 순서도 규칙이다. 바꾸면 같은 시드가 다른 판이 된다.
            Player.DeckSource = playerDeck.ToList();
            Boss.DeckSource = BossDeckBuilder.Build(library, boss, Rng);
            FillDeck(Player);
            FillDeck(Boss);
            Draw(Player, BattleRules.OpeningHand);
            Draw(Boss, BattleRules.OpeningHand);

            Write(LogKind.System, $"[{boss.Name}] 결전 시작! (시드 {Rng.Seed})");
        }

        public BattleSide SideOf(SideKey key) => key == SideKey.Player ? Player : Boss;

        public BattleSide OpponentOf(BattleSide side) => side.Key == SideKey.Player ? Boss : Player;

        internal void Write(LogKind kind, string text)
        {
            var entry = new LogEntry(kind, text);
            Log.Add(entry);
            Logged?.Invoke(entry);
        }

        // ── 플레이어 조작 ────────────────────────────────────────

        /// <summary>이 카드를 내려면 골라야 하는 대상 키. 고를 것이 없으면 빈 목록이다.</summary>
        public List<string> PickableTargets(Card card, out int need)
        {
            need = 0;
            if (card.CardType == CardTypes.Trap || card.Skill == null || !TargetSpec.NeedsPick(card.Skill))
                return new List<string>();
            var spec = TargetSpec.Read(card.Skill);
            var keys = spec.CollectKeys(Player, Boss);
            need = Math.Min(keys.Count, spec.Scope == TargetScope.Multi ? spec.Count : 1);
            return keys;
        }

        public bool PlayCard(int handIndex, int? slot = null, IReadOnlyList<string> picked = null)
        {
            if (!PlayerCanAct || handIndex < 0 || handIndex >= Player.Hand.Count) return false;
            return PlayCardFor(Player, Player.Hand[handIndex], slot, picked);
        }

        /// <summary>이 소환수로 칠 수 있는 대상 키. 매혹에 걸렸으면 강제된 대상 하나만 나온다.</summary>
        public List<string> AttackTargets(int slot)
        {
            var keys = new List<string>();
            if (!PlayerCanAct || slot < 0 || slot >= Player.Board.Count) return keys;
            var entity = Player.Board[slot];
            if (entity.IsStructure || !entity.CanAttack || entity.Attack <= 0) return keys;

            string forced = ForcedTargetKey(Player, entity);
            if (forced != null)
            {
                keys.Add(forced);
                return keys;
            }
            foreach (var target in Boss.AttackableUnits) keys.Add(TargetSpec.FoeKey(Boss.Board.IndexOf(target)));
            if (CanAttackFace(Boss, entity)) keys.Add(TargetSpec.Face);
            return keys;
        }

        public bool Attack(int slot, string targetKey) =>
            PlayerCanAct && ResolveAttack(Player, slot, targetKey);

        public bool ActivateAbility(int slot) => PlayerCanAct && Activate(Player, slot);

        /// <summary>
        /// 플레이어 턴을 끝내고 보스 턴을 진행한다. 보스의 행동 하나마다 한 번씩 멈추므로
        /// 화면은 그 사이에 다시 그리고, 테스트는 끝까지 그냥 돌리면 된다.
        /// </summary>
        public IEnumerable<BossStep> EndPlayerTurn()
        {
            if (!PlayerCanAct) yield break;
            ActiveSide = SideKey.Boss;
            EndTurn(Player);
            foreach (var step in _bot.TakeTurn()) yield return step;
            if (!IsOver && StartTurn(Player))
                Write(LogKind.System, $"[턴 {TurnCount}] 플레이어 턴 시작. 마나 {Player.Mana}");
        }

        private bool PlayerCanAct => ActiveSide == SideKey.Player && !IsOver;

        // ── 턴 경계 ──────────────────────────────────────────────

        internal bool StartTurn(BattleSide side)
        {
            ActiveSide = side.Key;
            if (side.Key == SideKey.Player) TurnCount++;
            TickBuffs(side);

            foreach (var dot in side.Statuses.DamageOverTime())
                LoseHp(side, dot.Value, dot.Spec.Name, attacker: null, reflected: true);
            foreach (var expired in side.Statuses.Decay())
                Write(LogKind.Muted, $"{side.Name}의 {expired.Name} 효과가 풀렸습니다.");
            if (side.Hp <= 0) return false;

            if (side.Shield > 0)
            {
                int decay = (int)Math.Ceiling(side.Shield * BattleRules.ShieldDecayPct);
                side.SetShield(side.Shield - decay);
                Write(LogKind.Muted, $"{side.Name}의 방어막이 {decay} 풍화되었습니다. (남은 방어막 {side.Shield})");
            }

            side.MaxMana = Math.Min(BattleRules.MaxMana, TurnCount);
            side.Mana = side.MaxMana;

            TickBoardStatuses(side);
            foreach (var entity in side.Board)
            {
                entity.CanAttack = entity.BlockedBy == null && entity.SummonedTurn < TurnCount;
                entity.ActivatedUsed = 0;
            }
            foreach (var structure in ActiveStructures(side))
            {
                int mana = structure.Skill.PassiveEffect.ManaPerTurn;
                if (mana <= 0) continue;
                side.Mana = Math.Min(BattleRules.MaxMana, side.Mana + mana);
                Write(LogKind.Buff, $"[{structure.Name}] {side.Name} 마나 +{mana}");
            }
            TryAutoEvolve(side);

            DrawWithReshuffle(side, 1);
            int missing = BattleRules.DryHandFloor - side.Hand.Count;
            if (missing > 0) DrawWithReshuffle(side, missing);
            return true;
        }

        internal void EndTurn(BattleSide side)
        {
            foreach (var structure in ActiveStructures(side))
            {
                var passive = structure.Skill.PassiveEffect;
                if (passive.EndTurnShield > 0)
                {
                    side.SetShield(side.Shield + passive.EndTurnShield);
                    Write(LogKind.Shield, $"[{structure.Name}] {side.Name} 방어막 +{passive.EndTurnShield}");
                }
                if (passive.EndTurnAoeShield > 0)
                {
                    side.SetShield(side.Shield + passive.EndTurnAoeShield);
                    int repair = passive.EndTurnAoeHeal > 0 ? passive.EndTurnAoeHeal : 5;
                    structure.CurrentHp = Math.Min(structure.MaxHp, structure.CurrentHp + repair);
                    Write(LogKind.Shield, $"[{structure.Name}] {side.Name} 방어막 +{passive.EndTurnAoeShield}, 내구도 수리");
                }
                if (passive.EndTurnAoeHeal > 0)
                {
                    side.Hp = Math.Min(side.MaxHp, side.Hp + passive.EndTurnAoeHeal);
                    Write(LogKind.Heal, $"[{structure.Name}] {side.Name} 체력 +{passive.EndTurnAoeHeal}");
                }
            }
            SweepEphemeral(side);
            Write(LogKind.System, $"{side.Name} 턴 종료");
        }

        private static List<Entity> ActiveStructures(BattleSide side) =>
            side.Board.Where(e => e.IsStructure && !e.Disabled && e.Skill?.PassiveEffect != null).ToList();

        private void TickBuffs(BattleSide side)
        {
            var buffs = side.Buffs;
            if (buffs.Invulnerable > 0) buffs.Invulnerable--;
            if (buffs.DamageReductionTurns > 0 && --buffs.DamageReductionTurns == 0)
            {
                buffs.DamageReduction = 0;
                Write(LogKind.Muted, $"{side.Name}의 피해 경감이 사라졌습니다.");
            }
            if (buffs.ThornsTurns > 0 && --buffs.ThornsTurns == 0)
            {
                buffs.Thorns = 0;
                Write(LogKind.Muted, $"{side.Name}의 가시 결계가 사라졌습니다.");
            }
        }

        // ── 덱과 손패 ────────────────────────────────────────────

        private void FillDeck(BattleSide side)
        {
            string seat = side.Key == SideKey.Player ? "A" : "B";
            var shuffled = Rng.Shuffle(side.DeckSource);
            side.Deck.Clear();
            for (int i = 0; i < shuffled.Count; i++)
            {
                var card = shuffled[i].Clone();
                card.InstanceId = $"{seat}:{card.Id}#{side.ReshuffleCount}.{i}";
                side.Deck.Add(card);
            }
        }

        private static int Draw(BattleSide side, int count)
        {
            int drawn = 0;
            while (drawn < count && side.Hand.Count < BattleRules.HandCap && side.Deck.Count > 0)
            {
                int top = side.Deck.Count - 1;
                side.Hand.Add(side.Deck[top]);
                side.Deck.RemoveAt(top);
                drawn++;
            }
            return drawn;
        }

        internal int DrawWithReshuffle(BattleSide side, int count)
        {
            if (side.Hand.Count >= BattleRules.HandCap)
            {
                Write(LogKind.Muted, $"{side.Name}의 손패가 가득 찼습니다. (최대 {BattleRules.HandCap}장)");
                return 0;
            }
            int drawn = Draw(side, count);
            while (drawn < count && side.Hand.Count < BattleRules.HandCap && side.DeckSource.Count > 0)
            {
                side.ReshuffleCount++;
                FillDeck(side);
                Write(LogKind.System, $"{side.Name}의 덱을 다시 섞었습니다. ({side.Deck.Count}장)");
                drawn += Draw(side, count - drawn);
            }
            return drawn;
        }

        /// <summary>카드 효과와 연계의 드로우. 원본에서 보스는 이때 덱을 다시 섞지 않고, 턴 시작 드로우에서만 섞는다.</summary>
        private int DrawByEffect(BattleSide side, int count) =>
            side.Key == SideKey.Player ? DrawWithReshuffle(side, count) : Draw(side, count);

        private Card DiscardRandom(BattleSide side)
        {
            if (side.Hand.Count == 0) return null;
            int index = Rng.Index(side.Hand.Count);
            var card = side.Hand[index];
            side.Hand.RemoveAt(index);
            return card;
        }

        // ── 카드 사용 ────────────────────────────────────────────

        public PlayCheck CanPlay(BattleSide side, Card card)
        {
            if (card.Cost > side.Mana) return PlayCheck.Denied($"마나가 부족합니다. (필요 {card.Cost}, 보유 {side.Mana})");
            var room = HasRoom(side, card);
            if (!room.Ok) return room;
            var missing = MissingMaterials(side.Board, card.FusionMaterials);
            return missing.Count > 0
                ? PlayCheck.Denied($"합체 재료가 전장에 없습니다: {string.Join(", ", missing)}")
                : PlayCheck.Allowed;
        }

        private static PlayCheck HasRoom(BattleSide side, Card card)
        {
            if (side.ZoneFull(card.CardType))
                return PlayCheck.Denied(card.IsStructure
                    ? $"필드가 가득 찼습니다. (최대 {BattleRules.StructureCap})"
                    : $"전장이 가득 찼습니다. (최대 {BattleRules.SlotCap})");
            return card.CardType == CardTypes.Trap && side.Traps.Count >= BattleRules.TrapZoneSize
                ? PlayCheck.Denied($"함정 구역이 가득 찼습니다. (최대 {BattleRules.TrapZoneSize})")
                : PlayCheck.Allowed;
        }

        /// <param name="free">덱에서 바로 시전할 때. 마나와 합체 재료를 묻지 않지만 자리는 있어야 한다.</param>
        internal bool PlayCardFor(BattleSide side, Card card, int? slot, IReadOnlyList<string> picked, bool free = false)
        {
            if (IsOver) return false;
            var check = free ? HasRoom(side, card) : CanPlay(side, card);
            if (!check.Ok)
            {
                Write(LogKind.Muted, $"[{card.Name}] {check.Reason}");
                return false;
            }

            if (!free) side.Mana -= card.Cost;
            side.Hand.Remove(card);
            side.LastCastCard = card;

            if (card.CardType == CardTypes.Trap)
            {
                side.Traps.Add(card);
                Write(LogKind.Trap, $"{side.Name} 함정 세트 ({side.Traps.Count}/{BattleRules.TrapZoneSize})");
                return true;
            }

            // 상대 함정은 카드가 효과를 내기 전에 반응한다.
            TriggerTraps(side, TrapEvent.PlayCard, card);
            if (IsOver) return true;

            if (card.CardType == CardTypes.Spell)
            {
                Write(LogKind.Play, $"{side.Name} 주문 [{card.Name}]");
                RunArchetypeCombos(side, card);
                CastSkill(side, card, picked, "주문", allowAoe: true);
                return true;
            }

            ConsumeMaterials(side, card);
            var entity = new Entity(card, TurnCount);
            side.Board.Insert(Math.Max(0, Math.Min(side.Board.Count, slot ?? side.Board.Count)), entity);
            Write(LogKind.Play, card.IsStructure
                ? $"{side.Name} 건축물 [{card.Name}] (내구 {entity.MaxHp}, 방어막 {entity.MaxShield})"
                : $"{side.Name} 소환 [{card.Name}] ({entity.Attack}/{entity.Defense}/{entity.MaxHp})");
            RunArchetypeCombos(side, card);
            CastSkill(side, card, picked, "전투의 함성", allowAoe: false);
            return true;
        }

        private void CastSkill(BattleSide side, Card card, IReadOnlyList<string> picked, string label, bool allowAoe)
        {
            if (card.Skill == null) return;
            var cast = new SkillCast(card, card.Skill, side, OpponentOf(side)) { Picked = picked, Label = label, AllowAoe = allowAoe };
            ApplySkill(cast);
            if (!side.Buffs.DoubleCast) return;
            side.Buffs.DoubleCast = false;
            Write(LogKind.Buff, $"더블캐스트! [{card.Name}] 한 번 더 발동합니다.");
            ApplySkill(cast);
        }

        // ── 기동 ─────────────────────────────────────────────────

        public PlayCheck CanActivate(BattleSide side, Entity entity)
        {
            var ability = entity.Skill?.Activated;
            if (ability == null) return PlayCheck.Denied("기동 효과가 없습니다.");
            if (!entity.IsAlive) return PlayCheck.Denied("쓰러졌습니다.");
            if (entity.SummonedTurn >= TurnCount) return PlayCheck.Denied("이번 턴에 나와서 아직 쓸 수 없습니다.");
            if (entity.BlockedBy != null) return PlayCheck.Denied($"{StatusCatalog.Get(entity.BlockedBy).Name} 상태입니다.");
            if (entity.Disabled) return PlayCheck.Denied("무효화된 필드입니다.");
            if (entity.ActivatedUsed >= SkillInfo.ActivatedUsesPerTurn(ability)) return PlayCheck.Denied("이번 턴 기동을 다 썼습니다.");
            return CanPay(new SkillCast(entity, ability, side, OpponentOf(side)))
                ? PlayCheck.Allowed
                : PlayCheck.Denied($"{ActivationCost.Describe(ability)} 치를 것이 없습니다.");
        }

        internal bool Activate(BattleSide side, int slot)
        {
            if (IsOver || slot < 0 || slot >= side.Board.Count) return false;
            var entity = side.Board[slot];
            var check = CanActivate(side, entity);
            if (!check.Ok)
            {
                Write(LogKind.Muted, $"[{entity.Name}] 기동 불가: {check.Reason}");
                return false;
            }
            var ability = entity.Skill.Activated;
            entity.ActivatedUsed++;
            Write(LogKind.Play, $"[{entity.Name}] 기동: {ability.Name}");
            ApplySkill(new SkillCast(entity, ability, side, OpponentOf(side)) { Label = "기동", Picked = DefaultEntryTargets(side, ability) });
            side.RemoveDead();
            OpponentOf(side).RemoveDead();
            return true;
        }
    }
}
