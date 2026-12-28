using System;
using System.Collections.Generic;
using System.Linq;
using NovelDuelist.Core;

namespace NovelDuelist.Balance
{
    /// <summary>
    /// 양쪽이 똑같은 단순한 규칙으로 두는 판. 비싼 카드부터 내고, 효과와 공격은 처치할 수 있는 가장 센 소환수를 노린다.
    /// 사람만큼 잘 두지는 않으므로, 결과는 카드끼리 견주는 데에만 쓴다.
    /// </summary>
    internal static class Duels
    {
        private const int MaxTurns = 40;

        public sealed class Outcome
        {
            /// <summary>먼저 시작한 쪽의 점수. 이기면 1, 지면 0, 끝나지 않으면 0.5.</summary>
            public double Score;
            public int Turns;
            public BattleEngine Engine;
        }

        public static Outcome Play(List<Card> first, List<Card> second, uint seed)
        {
            var engine = new BattleEngine(new Duelist { Name = "가", Deck = first }, new Duelist { Name = "나", Deck = second }, seed, SideKey.Player);
            while (!engine.IsOver && engine.TurnCount <= MaxTurns)
            {
                TakeTurn(engine, engine.ActiveSide);
                if (!engine.IsOver) engine.Apply(engine.ActiveSide, new BattleAction { Kind = ActionKind.EndTurn });
            }
            return new Outcome { Engine = engine, Turns = engine.TurnCount, Score = !engine.IsOver ? 0.5 : engine.Result == BattleResult.Victory ? 1 : 0 };
        }

        /// <summary>보스전. 보스는 게임의 판단을 그대로 쓴다.</summary>
        public static Outcome PlayBoss(CardLibrary library, List<Card> deck, BossDefinition boss, uint seed)
        {
            var engine = new BattleEngine(library, deck, boss, seed);
            while (!engine.IsOver && engine.TurnCount <= MaxTurns)
            {
                TakeTurn(engine, SideKey.Player);
                foreach (var _ in engine.EndPlayerTurn()) { }
            }
            return new Outcome { Engine = engine, Turns = engine.TurnCount, Score = !engine.IsOver ? 0.5 : engine.Result == BattleResult.Victory ? 1 : 0 };
        }

        private static void TakeTurn(BattleEngine engine, SideKey key)
        {
            var side = engine.SideOf(key);
            var foe = engine.OpponentOf(side);
            for (int i = 0; i < 12 && !engine.IsOver; i++)
            {
                var card = side.Hand.Where(c => engine.CanPlay(side, c).Ok).OrderByDescending(c => c.Cost).FirstOrDefault();
                if (card == null) break;
                if (!engine.Apply(key, new BattleAction { Kind = ActionKind.Play, Card = card.InstanceId, Targets = Targets(side, foe, card) })) break;
            }
            for (int slot = 0; slot < side.Board.Count && !engine.IsOver; slot++)
            {
                var ability = side.Board[slot].Skill?.Activated;
                if (ability == null || ActivationCost.Read(ability) == ActivationCostKind.SacrificeMinion) continue;
                if (engine.CanActivate(side, side.Board[slot]).Ok) engine.Apply(key, new BattleAction { Kind = ActionKind.Activate, Slot = slot });
            }
            foreach (var attacker in side.Board.ToList())
            {
                int slot = side.Board.IndexOf(attacker);
                if (engine.IsOver) return;
                if (slot < 0 || !attacker.CanAttack || attacker.IsStructure || attacker.Attack <= 0) continue;
                string target = BattleEngine.CanAttackFace(foe, attacker) ? TargetSpec.Face : BestTrade(engine, side, foe, attacker);
                if (target == null) continue;
                if (!engine.Apply(key, new BattleAction { Kind = ActionKind.Attack, Slot = slot, Targets = new List<string> { target } })) attacker.CanAttack = false;
            }
        }

        private static string BestTrade(BattleEngine engine, BattleSide side, BattleSide foe, Entity attacker)
        {
            double Value(Entity target)
            {
                int hit = Math.Max(1, engine.EffectiveAttack(attacker, side) - engine.EffectiveDefense(target, foe));
                int back = Math.Max(1, engine.EffectiveAttack(target, foe) - engine.EffectiveDefense(attacker, side));
                double gained = Math.Min(1, hit / (double)target.CurrentHp) * target.Attack + (hit >= target.CurrentHp ? target.Attack : 0);
                double lost = Math.Min(1, back / (double)attacker.CurrentHp) * attacker.Attack + (back >= attacker.CurrentHp ? attacker.Attack : 0);
                return gained - lost * 0.6;
            }
            var best = foe.AttackableUnits.OrderByDescending(Value).FirstOrDefault();
            return best == null ? null : TargetSpec.FoeKey(foe.Board.IndexOf(best));
        }

        /// <summary>엔진이 요구하는 만큼 고른다.</summary>
        private static List<string> Targets(BattleSide side, BattleSide foe, Card card)
        {
            if (card.CardType == CardTypes.Trap || card.Skill == null || !TargetSpec.NeedsPick(card.Skill)) return null;
            var spec = TargetSpec.Read(card.Skill);
            var keys = spec.CollectKeys(side, foe);
            int need = Math.Min(keys.Count, spec.Scope == TargetScope.Multi ? spec.Count : 1);
            int damage = card.Skill.Damage * Math.Max(1, card.Skill.MultiHit);
            bool helps = spec.Side == TargetSide.Ally || spec.Side == TargetSide.Self;
            double Value(string key)
            {
                if (key == TargetSpec.SelfFace) return card.Skill.HpTarget == "minion" ? 0 : 10;
                if (key == TargetSpec.Face) return damage >= foe.Hp + foe.Shield ? 1000 : damage * 0.6;
                var body = TargetSpec.Resolve(key, side, foe);
                if (helps) return body.IsStructure ? -1 : body.Attack;
                if (body.IsStructure) return 1;
                if (damage <= 0) return 5 + body.Attack;
                int dealt = Math.Max(1, damage - (card.Skill.PierceShield ? 0 : body.Defense));
                return dealt >= body.CurrentHp ? 15 + body.Attack * 2 : dealt * 0.7;
            }
            return keys.OrderByDescending(Value).Take(need).ToList();
        }
    }
}
