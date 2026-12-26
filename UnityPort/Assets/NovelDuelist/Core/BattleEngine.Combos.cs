using System;
using System.Collections.Generic;
using System.Linq;

namespace NovelDuelist.Core
{
    // 카드군 연계: 언제 터지고 얼마나 센가 (원본 archetype-combos.js의 runArchetypeCombo).
    public sealed partial class BattleEngine
    {
        private bool _echoing;
        private bool _castingFromDeck;

        // 대전에서는 두 사람의 카드군 이름이 같을 수 있다. 이름으로 찾으면 상대의 연계가 터진다.
        public Archetype ArchetypeOf(Card card) =>
            IsDuel ? Archetypes.FirstOrDefault(a => a.Id == card.ThemeId) : ArchetypeRules.Find(Archetypes, card);

        /// <summary>카드를 낸 직후, 카드 자신의 효과보다 먼저 카드군 연계가 터진다. 조건이 맞는 연계는 전부 터진다.</summary>
        private void RunArchetypeCombos(BattleSide side, Card card)
        {
            var archetype = ArchetypeOf(card);
            if (archetype == null) return;
            var combos = archetype.Combos.Where(c => ComboAction.Get(c.Action) != null).ToList();
            if (combos.Count == 0) return;

            string self = card.InstanceId ?? card.Id;
            int allies = side.Board.Count(e => (e.InstanceId ?? e.Id) != self && ArchetypeRules.Matches(archetype, e));
            double countMult = ArchetypeRules.ComboCountMultiplier(combos.Count);
            string owner = side == Me ? archetype.Name : $"{side.Name} {archetype.Name}";
            bool fired = false;
            var waiting = new List<string>();

            foreach (var combo in combos)
            {
                if (!ConditionMet(combo.Trigger, side, archetype, allies))
                {
                    waiting.Add(ComboText.Condition(combo.Trigger));
                    continue;
                }
                var action = ComboAction.Get(combo.Action);
                var context = new ComboContext
                {
                    Archetype = archetype, Combo = combo, Action = action, Card = card,
                    Side = side, Foe = OpponentOf(side), Allies = allies,
                };
                context.Scale = power => ScalePower(context, action, combo.Scaling, power, countMult);

                string result = action.Run(this, context);
                if (result == null) continue;
                fired = true;
                Write(LogKind.Combo, $"[{owner}] {action.Label}: {result}");
                // 반향은 기억하지 않는다. 남기면 반향이 반향을 되풀이한다.
                if (action.Key != "echo") side.Buffs.LastCombo[archetype.Id] = action.Key;
            }

            if (!fired && waiting.Count > 0)
                Write(LogKind.Muted, $"[{owner}] 연계 대기: {string.Join(" / ", waiting)}");
        }

        private int ScalePower(ComboContext c, ComboAction action, string scaling, int power, double multiplier)
        {
            int tiered = AtLeastOne(power * ArchetypeRules.TierMultiplier(action.Tier));
            int scoped = AtLeastOne(tiered * ArchetypeRules.ScopeMultiplier(c.Archetype.ComboScope));
            return AtLeastOne(AtLeastOne(ApplyScaling(c, scaling, scoped)) * multiplier);
        }

        private static int AtLeastOne(double value) => Math.Max(1, ArchetypeRules.Round(value));

        private int ApplyScaling(ComboContext c, string scaling, int power)
        {
            int Step(int minimum, double rate) => Math.Max(minimum, ArchetypeRules.Round(power * rate));
            switch (scaling)
            {
                case "perAlly": return power + c.Allies * Step(2, 0.4);
                case "perTurn": return power + Math.Min(12, TurnCount * 2);
                case "perHand": return power + c.Side.Hand.Count;
                case "perFoeMinion": return power + c.Foe.Board.Count * Step(2, 0.3);
                case "perStatus": return power + ArchetypeRules.StatusCount(c.Foe) * Step(2, 0.35);
                case "perKeywordKind": return power + ArchetypeRules.KeywordKinds(c.Archetype, c.Side) * Step(3, 0.5);
                case "perElementKind": return power + ArchetypeRules.ElementKinds(c.Side) * Step(3, 0.5);
                case "perThemeKeyword": return power + ArchetypeRules.ConceptHolders(c.Archetype, c.Side) * Step(2, 0.35);
                case "perCharge": return power + c.Side.Buffs.ChargeOf(c.Archetype.Id) * Step(3, 0.5);
                default: return power;
            }
        }

        /// <summary>카드군 연계의 발동 조건이자 자동 진화의 조건. 카드군이 없으면 카드군을 읽는 조건은 거짓이다.</summary>
        private bool ConditionMet(string condition, BattleSide side, Archetype archetype = null, int allies = 0)
        {
            var foe = OpponentOf(side);
            switch (condition)
            {
                case "always": return true;
                case "archetypePair": return allies >= 1;
                case "lowHp": return side.Hp <= side.MaxHp * 0.5;
                case "bossShielded": return foe.Shield > 0;
                case "handRich": return side.Hand.Count >= BattleRules.HandCap * BattleRules.RichHandRatio;
                case "lateGame": return TurnCount >= BattleRules.LateGameTurn;
                case "earlyGame": return TurnCount <= BattleRules.EarlyGameTurn;
                case "foeBoardFull": return foe.UnitCount >= BattleRules.SlotCap;
                case "deckLow": return side.Deck.Count <= BattleRules.DeckLow;
                case "statusOnBoard": return ArchetypeRules.StatusCount(foe) > 0;
                case "boardEmpty": return side.Board.Count == 0;
                case "elementVariety": return ArchetypeRules.ElementKinds(side) >= 2;
                case "keywordVariety": return archetype != null && ArchetypeRules.KeywordKinds(archetype, side) >= 2;
                case "keywordSynergy": return archetype != null && ArchetypeRules.ConceptHolders(archetype, side) >= 1;
                case "charged": return archetype != null && side.Buffs.ChargeOf(archetype.Id) >= BattleRules.ChargedThreshold;
                default: return false;
            }
        }

        /// <summary>찰나 전개로 먼저 움직인 몸은 자기 턴이 끝날 때 사라진다.</summary>
        private void SweepEphemeral(BattleSide side)
        {
            var gone = side.Board.Where(e => e.Ephemeral).ToList();
            if (gone.Count == 0) return;
            side.Board.RemoveAll(e => e.Ephemeral);
            Write(LogKind.Muted, $"{Names(gone)} 찰나가 끝나 사라집니다.");
        }

        private static string Names(IEnumerable<Entity> entities) => string.Join(" ", entities.Select(e => $"[{e.Name}]"));
    }
}
