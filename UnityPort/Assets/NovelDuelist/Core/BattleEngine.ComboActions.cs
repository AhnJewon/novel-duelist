using System;
using System.Collections.Generic;
using System.Linq;

namespace NovelDuelist.Core
{
    // 카드군 연계가 하는 일. 함수 하나가 ComboAction 표의 한 줄이고, 할 일이 없으면 null을 돌려준다.
    public sealed partial class BattleEngine
    {
        private const int ComboStatusTurns = 2;
        private const double EchoPower = 0.6;
        private const int PactMana = 2;
        private const int PactTurns = 2;

        // ── 피해와 방어막 ────────────────────────────────────────

        internal string ComboChainDamage(ComboContext c) => ComboHit(c, 6);

        internal string ComboShield(ComboContext c)
        {
            int shield = c.Scale(10);
            c.Side.AddShieldUncapped(shield);
            return $"방어막 +{shield}";
        }

        internal string ComboShieldBreak(ComboContext c)
        {
            if (c.Foe.Shield <= 0) return null;
            int broken = Math.Min(c.Foe.Shield, c.Scale(12));
            c.Foe.AddShieldUncapped(-broken);
            return $"{c.Foe.Name}의 방어막 {broken} 파괴 (남은 방어막 {c.Foe.Shield})";
        }

        internal string ComboShieldToBlade(ComboContext c)
        {
            var members = c.Members.ToList();
            if (c.Side.Shield <= 0 || members.Count == 0) return null;
            int spent = Math.Max(1, c.Side.Shield / 2);
            c.Side.AddShieldUncapped(-spent);
            int bonus = c.Scale(AtLeastOne(spent / 4.0));
            foreach (var member in members) member.Attack += bonus;
            return $"방어막 {spent} 소모, {members.Count}체의 공격력 +{bonus}";
        }

        internal string ComboSacrificeStrike(ComboContext c)
        {
            var fodder = c.Members.FirstOrDefault(e => !IsSameCard(e, c.Card));
            if (fodder == null) return null;
            int damage = c.Scale(14) + fodder.Attack;
            c.Side.Board.Remove(fodder);
            return $"[{fodder.Name}] 제물. {ComboDamage(c, damage)}";
        }

        private string ComboHit(ComboContext c, int power) => ComboDamage(c, c.Scale(power));

        private string ComboDamage(ComboContext c, int damage)
        {
            int dealt = DealFaceDamage(c.Foe, damage, $"{c.Archetype.Name} 연계", c.Side);
            return dealt > 0 ? $"{c.Foe.Name}에게 {dealt} 피해" : $"{c.Foe.Name}의 방어가 모두 받아냈습니다.";
        }

        /// <summary>방금 낸 카드 자신은 제물이나 융합 재료가 될 수 없다.</summary>
        private static bool IsSameCard(Entity entity, Card card) =>
            (entity.InstanceId ?? entity.Id ?? entity.Name) == (card.InstanceId ?? card.Id ?? card.Name);

        // ── 충전 ─────────────────────────────────────────────────

        internal string ComboStockpile(ComboContext c)
        {
            int charge = c.Side.Buffs.ChargeOf(c.Archetype.Id);
            if (charge >= BattleRules.ChargeCap) return null;
            c.Side.Buffs.Charges[c.Archetype.Id] = ++charge;
            return $"충전 {charge}/{BattleRules.ChargeCap}";
        }

        internal string ComboOverload(ComboContext c)
        {
            int charge = c.Side.Buffs.ChargeOf(c.Archetype.Id) + 1;
            if (charge < BattleRules.ChargedThreshold)
            {
                c.Side.Buffs.Charges[c.Archetype.Id] = charge;
                return $"충전 {charge}/{BattleRules.ChargedThreshold}";
            }
            c.Side.Buffs.Charges[c.Archetype.Id] = 0;
            return "완충 방출. " + ComboHit(c, 30);
        }

        internal string ComboDischarge(ComboContext c)
        {
            int charge = c.Side.Buffs.ChargeOf(c.Archetype.Id);
            if (charge <= 0) return null;
            c.Side.Buffs.Charges[c.Archetype.Id] = 0;
            var statuses = c.Statuses;
            int power = AtLeastOne(charge * BattleRules.DischargePerCharge * ArchetypeRules.DischargeMultiplier(statuses.Count));
            string result = $"충전 {charge} 소모. {ComboHit(c, power)}";
            string inflicted = InflictAll(c, statuses);
            return inflicted == null ? result : $"{result}, {inflicted}";
        }

        // ── 손패와 덱 ────────────────────────────────────────────

        internal string ComboSearch(ComboContext c)
        {
            if (c.Side.Hand.Count >= BattleRules.HandCap) return null;
            int index = c.Side.Deck.FindIndex(card => ArchetypeRules.Matches(c.Archetype, card));
            if (index < 0) return null;
            var found = c.Side.Deck[index];
            c.Side.Deck.RemoveAt(index);
            c.Side.Hand.Add(found);
            return HiddenCard(c.Side, found, "손패로 가져왔습니다.");
        }

        internal string ComboDraw(ComboContext c)
        {
            if (c.Side.Hand.Count >= BattleRules.HandCap) return null;
            DrawByEffect(c.Side, 1);
            return "카드 1장 드로우";
        }

        internal string ComboHandDisrupt(ComboContext c)
        {
            var gone = DiscardRandom(c.Foe);
            return gone == null ? null : $"{c.Foe.Name}의 손패 [{gone.Name}] 파기";
        }

        internal string ComboPlunder(ComboContext c)
        {
            if (c.Side.Hand.Count >= BattleRules.HandCap || c.Foe.Deck.Count == 0) return null;
            var stolen = TakeTop(c.Foe);
            c.Side.Hand.Add(stolen);
            return HiddenCard(c.Side, stolen, $"{c.Foe.Name}의 덱에서 가로챘습니다.");
        }

        internal string ComboStackDeck(ComboContext c)
        {
            var deck = c.Side.Deck;
            if (deck.Count < 2 || ArchetypeRules.Matches(c.Archetype, deck[deck.Count - 1])) return null;
            int index = deck.FindIndex(card => ArchetypeRules.Matches(c.Archetype, card));
            if (index < 0) return null;
            var picked = deck[index];
            deck.RemoveAt(index);
            deck.Add(picked);
            return HiddenCard(c.Side, picked, "덱 맨 위로 올렸습니다.");
        }

        internal string ComboBury(ComboContext c)
        {
            if (c.Foe.Deck.Count < 2) return null;
            c.Foe.Deck.Insert(0, TakeTop(c.Foe));
            return $"{c.Foe.Name}의 덱 맨 위 카드를 맨 아래로 보냈습니다.";
        }

        internal string ComboRecycle(ComboContext c)
        {
            var hurt = c.Members.Where(e => e.IsAlive).OrderBy(e => e.CurrentHp / (double)Math.Max(1, e.MaxHp)).FirstOrDefault();
            if (hurt == null) return null;
            c.Side.Board.Remove(hurt);
            c.Side.Deck.Add(hurt.ToCard());
            return $"[{hurt.Name}] 온전한 몸으로 덱 맨 위에 돌아갔습니다.";
        }

        internal string ComboDeckCast(ComboContext c)
        {
            // 시전된 카드도 자기 연계를 터뜨린다. 그것이 또 덱 시전이면 덱이 통째로 나가므로 한 번에 한 장만 낸다.
            if (_castingFromDeck || c.Side.Deck.Count == 0) return null;
            _castingFromDeck = true;
            var top = TakeTop(c.Side);
            bool played = PlayCardFor(c.Side, top, null, null, free: true);
            if (!played) c.Side.Deck.Add(top);
            _castingFromDeck = false;
            return played ? $"덱 맨 위 [{top.Name}] 시전 (마나 0)" : null;
        }

        private static Card TakeTop(BattleSide side)
        {
            int top = side.Deck.Count - 1;
            var card = side.Deck[top];
            side.Deck.RemoveAt(top);
            return card;
        }

        /// <summary>상대 손패와 덱의 내용은 숨은 정보라서 이름을 적지 않는다.</summary>
        private static string HiddenCard(BattleSide side, Card card, string what) =>
            side.Key == SideKey.Player ? $"[{card.Name}] {what}" : $"카드 1장을 {what}";

        // ── 마나와 버프 ──────────────────────────────────────────

        internal string ComboManaCharge(ComboContext c)
        {
            if (c.Side.Mana >= c.Side.MaxMana) return null;
            c.Side.Mana++;
            return "마나 +1";
        }

        internal string ComboPact(ComboContext c)
        {
            int gain = Math.Min(PactMana, c.Side.MaxMana - c.Side.Mana);
            if (gain <= 0) return null;
            c.Side.Mana += gain;
            ApplyStatusToSide(c.Side, StatusCatalog.Get("vulnerable"), PactTurns, 0);
            return $"마나 +{gain}, 대가로 취약 {PactTurns}턴";
        }

        internal string ComboDoubleCast(ComboContext c)
        {
            c.Side.Buffs.DoubleCast = true;
            return "다음 효과가 두 번 발동합니다.";
        }

        /// <summary>엔진이 전투 중에 읽는 키워드만 부여할 수 있다. 나머지는 붙여도 아무 일이 없다.</summary>
        internal string ComboEmpower(ComboContext c)
        {
            var given = new List<string>();
            foreach (string keyword in c.Archetype.ConceptKeywords)
            {
                if (keyword == "pierceShield")
                {
                    c.Side.Buffs.PierceShield = true;
                    given.Add("다음 본체 타격이 방어막을 무시합니다.");
                }
                else if (keyword == "directAttack")
                {
                    var target = c.Members.FirstOrDefault(e => e.IsAlive && !e.DirectAttackGranted);
                    if (target == null) continue;
                    target.DirectAttackGranted = true;
                    target.DirectAttack = true;
                    given.Add($"[{target.Name}] 직접 공격 부여");
                }
            }
            return given.Count > 0 ? string.Join(" ", given) : null;
        }

        // ── 전장 ─────────────────────────────────────────────────

        internal string ComboSpecialSummon(ComboContext c)
        {
            var side = c.Side;
            if (side.UnitCount >= BattleRules.SlotCap) return null;
            string id = $"token-{c.Archetype.Id}-{TurnCount}-{side.Board.Count}";
            var token = new Entity
            {
                Id = id,
                InstanceId = id,
                Name = $"{c.Archetype.Name}의 정령",
                Element = string.IsNullOrEmpty(c.Card.Element) ? "nature" : c.Card.Element,
                ThemeId = c.Archetype.Id,
                ThemeName = c.Archetype.Name,
                ThemeKeyword = c.Archetype.Keyword,
                ImageUrl = c.Card.ImageUrl,
                Attack = 5,
                Defense = 3,
                MaxHp = 14,
                CurrentHp = 14,
                SummonedTurn = TurnCount,
                IsToken = true,
            };
            side.Board.Add(token);
            return $"[{token.Name}] 소환 (5/3/14)";
        }

        internal string ComboRally(ComboContext c)
        {
            var members = c.Members.ToList();
            if (members.Count == 0) return null;
            int bonus = c.Scale(2);
            foreach (var member in members) member.Attack += bonus;
            return $"{members.Count}체의 공격력 +{bonus}";
        }

        internal string ComboGuard(ComboContext c)
        {
            var members = c.Members.ToList();
            if (members.Count == 0) return null;
            int bonus = c.Scale(4);
            foreach (var member in members) member.Defense += bonus;
            return $"{members.Count}체의 방어력 +{bonus}";
        }

        internal string ComboVanguard(ComboContext c)
        {
            var board = c.Side.Board;
            if (board.Count < 2) return null;
            var front = board[board.Count - 1];
            board.RemoveAt(board.Count - 1);
            board.Insert(0, front);
            return $"[{front.Name}] 선봉에 섰습니다.";
        }

        internal string ComboFusion(ComboContext c)
        {
            var pair = c.Members.Where(e => e.IsAlive && !IsSameCard(e, c.Card)).Take(2).ToList();
            if (pair.Count < 2) return null;
            Entity body = pair[0], absorbed = pair[1];
            body.Attack += absorbed.Attack;
            body.Defense += absorbed.Defense;
            body.MaxHp += absorbed.MaxHp;
            body.CurrentHp += absorbed.CurrentHp;
            c.Side.Board.Remove(absorbed);
            return $"[{absorbed.Name}] → [{body.Name}] 융합 ({body.Attack}/{body.Defense}/{body.CurrentHp})";
        }

        /// <summary>이번 턴에 나와 아직 못 움직이는 몸만 고른다. 이미 움직일 수 있는 몸에 걸면 사라지는 손해만 남는다.</summary>
        internal string ComboEphemeral(ComboContext c)
        {
            var fresh = c.Members.Where(e => e.IsAlive && e.SummonedTurn >= TurnCount).ToList();
            if (fresh.Count == 0) return null;
            foreach (var entity in fresh)
            {
                entity.SummonedTurn = Entity.ReadySinceStart;
                entity.CanAttack = entity.BlockedBy == null;
                entity.Ephemeral = true;
            }
            return $"{Names(fresh)} 바로 공격할 수 있습니다. 턴이 끝나면 사라집니다.";
        }

        internal string ComboEvolve(ComboContext c)
        {
            var evolved = c.Members.Where(e => e.IsAlive && !e.IsStructure).OrderBy(e => e.Cost).ToList()
                .FirstOrDefault(e => Evolve(c.Side, e, null, $"[{c.Archetype.Name}]"));
            return evolved == null ? null : $"[{evolved.Name}] 진화";
        }

        internal string ComboTransform(ComboContext c)
        {
            var target = c.Foe.AttackableUnits.OrderByDescending(e => e.Attack).FirstOrDefault();
            return target != null && Transform(c.Foe, target) ? $"{c.Foe.Name}의 [{target.Name}] 약화" : null;
        }

        // ── 상태이상 ─────────────────────────────────────────────

        internal string ComboFreeze(ComboContext c)
        {
            var freeze = StatusCatalog.Get("freeze");
            return ApplyStatusToSide(c.Foe, freeze, ComboStatusTurns, 0) ? $"{freeze.Name} {ComboStatusTurns}턴" : null;
        }

        internal string ComboInflict(ComboContext c) => InflictAll(c, c.Statuses);

        private string InflictAll(ComboContext c, List<StatusSpec> statuses)
        {
            if (statuses.Count == 0) return null;
            int turns = ArchetypeRules.StatusTurns(statuses.Count);
            double strength = ArchetypeRules.StatusValueMultiplier(statuses.Count);
            var applied = new List<string>();
            foreach (var spec in statuses)
            {
                int value = strength < 1 && spec.DefaultValue > 0 ? AtLeastOne(spec.DefaultValue * strength) : 0;
                if (ApplyStatusToSide(HomeOf(c, spec), spec, turns, value)) applied.Add($"{spec.Name} {turns}턴");
            }
            return applied.Count > 0 ? string.Join(", ", applied) : null;
        }

        internal string ComboSpread(ComboContext c)
        {
            var spread = new List<string>();
            foreach (var spec in c.Statuses)
            {
                var board = HomeOf(c, spec).Board;
                var carrier = board.FirstOrDefault(e => e.Statuses.Find(spec.Type) != null);
                if (carrier == null) continue;
                var seed = carrier.Statuses.Find(spec.Type);
                var infected = board.Where(e => e.IsAlive && e.Statuses.Find(spec.Type) == null
                    && (!StatusCycle.IsCycle(spec.Type) || LivingBody.CanHostCycle(e))).ToList();
                foreach (var entity in infected) entity.Statuses.Apply(spec.Type, seed.Turns, seed.Value);
                if (infected.Count > 0) spread.Add($"[{carrier.Name}]의 {spec.Name} → {infected.Count}체");
            }
            return spread.Count > 0 ? string.Join(", ", spread) : null;
        }

        /// <summary>여러 상태이상에 걸린 몸도 한 번만 센다. 종류마다 세면 목록이 긴 카드군이 그냥 더 세진다.</summary>
        internal string ComboHarvest(ComboContext c)
        {
            int afflicted = c.Statuses.SelectMany(s => HomeOf(c, s).Board.Where(e => e.Statuses.Find(s.Type) != null)).Distinct().Count();
            return afflicted == 0 ? null : $"{afflicted}체 수확. {ComboHit(c, 5 * afflicted)}";
        }

        internal string ComboCleanse(ComboContext c)
        {
            var removed = c.Side.Statuses.RemoveHarmful();
            foreach (var entity in c.Side.Board) removed.AddRange(entity.Statuses.RemoveHarmful());
            if (removed.Count == 0) return null;
            int shield = c.Scale(3 * removed.Count);
            c.Side.AddShieldUncapped(shield);
            return $"{string.Join(", ", removed.Select(s => s.Name).Distinct())} 해제, 방어막 +{shield}";
        }

        /// <summary>이로운 상태이상은 내 쪽에, 나머지는 상대 쪽에 건다.</summary>
        private static BattleSide HomeOf(ComboContext c, StatusSpec spec) => spec.Beneficial ? c.Side : c.Foe;

        // ── 반향 ─────────────────────────────────────────────────

        internal string ComboEcho(ComboContext c)
        {
            if (_echoing || !c.Side.Buffs.LastCombo.TryGetValue(c.Archetype.Id, out string key)) return null;
            var previous = ComboAction.Get(key);
            _echoing = true;
            string result = previous.Run(this, c.With(previous,
                power => ScalePower(c, previous, c.Archetype.ComboScaling, power, EchoPower)));
            _echoing = false;
            return result == null ? null : $"[{previous.Label}] 되풀이. {result}";
        }
    }
}
