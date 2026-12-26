using System;
using System.Collections.Generic;
using System.Linq;

namespace NovelDuelist.Core
{
    /// <summary>보스가 방금 한 일. 화면이 행동 사이에 멈출 자리를 알려 준다.</summary>
    public enum BossStep { TurnStarted, PlayedCard, Activated, Attacked }

    /// <summary>
    /// 보스 AI의 판단 (원본 boss-ai.js). 무엇을 할지만 고르고, 실행은 플레이어와 같은 엔진 함수에 맡긴다.
    /// </summary>
    internal sealed class BossBot
    {
        private const double EnrageHpRatio = 0.4;
        private const double AggressiveHpRatio = 0.5;
        private const double DefensiveHpRatio = 0.6;
        private const double PayHpFloorRatio = 0.4;
        private const int DiscardHandFloor = 3;
        private const int MaxActivationsPerTurn = 12;

        private readonly BattleEngine _engine;

        public bool Enraged { get; private set; }

        public BossBot(BattleEngine engine)
        {
            _engine = engine;
        }

        private BattleSide Me => _engine.Boss;
        private BattleSide Foe => _engine.Player;

        public void OnDamaged(BattleSide boss)
        {
            if (Enraged || boss.Hp > boss.MaxHp * EnrageHpRatio) return;
            Enraged = true;
            _engine.Write(LogKind.System, $"{boss.Name} 격노! 한 턴에 더 많은 카드를 씁니다.");
        }

        public IEnumerable<BossStep> TakeTurn()
        {
            _engine.Write(LogKind.System, $"{Me.Name}의 턴");
            if (!_engine.StartTurn(Me)) yield break;
            yield return BossStep.TurnStarted;

            int limit = CardLimit();
            for (int i = 0; i < limit && !_engine.IsOver && Me.Hand.Count > 0; i++)
            {
                var card = ChooseCard();
                if (card == null)
                {
                    _engine.Write(LogKind.Muted, $"{Me.Name}: 낼 수 있는 카드가 없습니다. (마나 {Me.Mana})");
                    break;
                }
                if (!_engine.PlayCardFor(Me, card, null, ChooseTargets(card))) break;
                yield return BossStep.PlayedCard;
            }

            for (int i = 0; i < MaxActivationsPerTurn && !_engine.IsOver; i++)
            {
                int slot = Me.Board.FindIndex(ShouldActivate);
                if (slot < 0 || !_engine.Activate(Me, slot)) break;
                yield return BossStep.Activated;
            }

            foreach (var entity in Me.Board.ToList())
            {
                if (_engine.IsOver) break;
                int slot = Me.Board.IndexOf(entity);
                if (slot < 0 || !entity.CanAttack) continue;
                string target = BattleEngine.CanAttackFace(Foe, entity) ? TargetSpec.Face : null;
                if (_engine.ResolveAttack(Me, slot, target)) yield return BossStep.Attacked;
            }
            _engine.EndTurn(Me);
        }

        // 첫 두 턴은 전개를 묶는다. 플레이어가 대응할 카드를 뽑기 전에 판이 차는 것을 막는다.
        private int CardLimit()
        {
            if (_engine.TurnCount <= 2) return 1;
            return Enraged || Me.Hp <= Me.MaxHp * AggressiveHpRatio ? 3 : 2;
        }

        private int BoardLimit() => Math.Min(BattleRules.SlotCap, _engine.TurnCount <= 2 ? _engine.TurnCount : BattleRules.SlotCap);

        private Card ChooseCard()
        {
            int boardLimit = BoardLimit();
            bool Fields(Card c) => c.IsUnit || c.IsStructure;
            // 원본 동작: 함정 구역이 찬 것을 판단에 넣지 않는다. 함정을 고르면 세트에 실패하고 카드 사용을 멈춘다.
            bool Playable(Card c) => c.CardType == CardTypes.Trap ? c.Cost <= Me.Mana : _engine.CanPlay(Me, c).Ok;
            var playable = Me.Hand.Where(c => Playable(c) && !(Fields(c) && Me.Board.Count >= boardLimit)).ToList();

            Card preferred;
            if (Me.Hp <= Me.MaxHp * DefensiveHpRatio)
                preferred = playable.FirstOrDefault(c => c.Skill != null && (c.Skill.Heal > 0 || c.Skill.Shield > 0));
            else if (Me.Board.Count < boardLimit)
                preferred = playable.FirstOrDefault(Fields);
            else
                preferred = playable.FirstOrDefault(c => c.CardType == CardTypes.Spell);
            return preferred ?? playable.OrderByDescending(c => c.Cost).FirstOrDefault();
        }

        private List<string> ChooseTargets(Card card)
        {
            if (card.Skill == null) return null;
            var spec = TargetSpec.Read(card.Skill);
            if (spec.Scope == TargetScope.All || spec.Scope == TargetScope.Random) return null;
            var keys = spec.CollectKeys(Me, Foe);
            return keys.Count > 0 ? keys.Take(spec.Count).ToList() : null;
        }

        private bool ShouldActivate(Entity entity)
        {
            if (!_engine.CanActivate(Me, entity).Ok) return false;
            var ability = entity.Skill.Activated;
            switch (ActivationCost.Read(ability))
            {
                case ActivationCostKind.SacrificeMinion:
                case ActivationCostKind.SacrificeStructure:
                    return false;
                case ActivationCostKind.PayHp when Me.Hp <= Me.MaxHp * PayHpFloorRatio:
                    return false;
                case ActivationCostKind.DiscardHand when Me.Hand.Count < DiscardHandFloor:
                    return false;
            }
            bool onlyHeals = ability.Heal > 0 && ability.Damage <= 0 && ability.Shield <= 0;
            return !onlyHeals || Me.Hp < Me.MaxHp || Me.Board.Any(e => e.CurrentHp < e.MaxHp);
        }
    }
}
