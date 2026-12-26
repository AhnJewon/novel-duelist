using System.Collections.Generic;
using System.Linq;

namespace NovelDuelist.Core
{
    // 진화, 합체, 변신처럼 카드를 내지 않고 전장의 몸이 바뀌는 규칙.
    public sealed partial class BattleEngine
    {
        private const int MaxFusionMaterials = 3;
        private const int DeckLow = 5;
        private const int LateGameTurn = 5;
        private const int EarlyGameTurn = 3;
        private const double RichHandRatio = 0.7;

        /// <summary>
        /// 덱에서 진화형을 찾아 그 자리에 세운다. 찾는 순서: 카드가 지정한 이름, 소환수에 적힌 진화형,
        /// 같은 카드군에서 한 단계 비싼 소환수. 덱에 없으면 불발이며 그것이 정상이다.
        /// </summary>
        private bool Evolve(BattleSide side, Entity entity, string wantedName, string source)
        {
            int slot = side.Board.IndexOf(entity);
            if (slot < 0 || entity.IsStructure || !entity.IsAlive) return false;

            var form = FindUnitInDeck(side, wantedName) ?? FindUnitInDeck(side, entity.EvolvesTo);
            if (form == null && !string.IsNullOrEmpty(entity.ThemeId))
                form = side.Deck.Where(c => c.IsUnit && c.ThemeId == entity.ThemeId && c.Cost > entity.Cost)
                    .OrderBy(c => c.Cost).FirstOrDefault();
            if (form == null) return false;

            side.Deck.Remove(form);
            var evolved = new Entity(form, TurnCount);
            side.Board[slot] = evolved;
            Write(LogKind.Buff, $"{source} [{entity.Name}] → [{evolved.Name}] 진화! (이번 턴에는 공격하지 못합니다)");
            AnnounceEntry(side, evolved, "진화 등장");
            return true;
        }

        private static Card FindUnitInDeck(BattleSide side, string name)
        {
            string wanted = name?.Trim();
            return string.IsNullOrEmpty(wanted) ? null : side.Deck.FirstOrDefault(c => c.IsUnit && c.Name?.Trim() == wanted);
        }

        /// <summary>조건을 채운 소환수를 턴 시작에 한 기만 진화시킨다. 한꺼번에 크면 상대가 대응할 수 없다.</summary>
        private void TryAutoEvolve(BattleSide side)
        {
            foreach (var entity in side.Board.ToList())
            {
                if (!entity.IsAlive || entity.IsStructure || string.IsNullOrEmpty(entity.EvolvesTo)) continue;
                if (EvolveConditionMet(side, entity.EvolveCondition) && Evolve(side, entity, null, "조건 달성:")) return;
            }
        }

        // 카드군을 읽는 조건(같은 카드군 2장, 키워드 종류, 충전)은 진화에서 늘 거짓이다.
        // 원본도 진화를 판정할 때 카드군을 넘기지 않는다.
        private bool EvolveConditionMet(BattleSide side, string condition)
        {
            var foe = OpponentOf(side);
            switch (condition)
            {
                case "always": return true;
                case "lowHp": return side.Hp <= side.MaxHp * 0.5;
                case "bossShielded": return foe.Shield > 0;
                case "handRich": return side.Hand.Count >= BattleRules.HandCap * RichHandRatio;
                case "lateGame": return TurnCount >= LateGameTurn;
                case "earlyGame": return TurnCount <= EarlyGameTurn;
                case "foeBoardFull": return foe.UnitCount >= BattleRules.SlotCap;
                case "deckLow": return side.Deck.Count <= DeckLow;
                case "statusOnBoard": return foe.Board.Any(e => e.Statuses.Items.Count > 0);
                case "elementVariety":
                    return side.Board.Where(e => !string.IsNullOrEmpty(e.Element)).Select(e => e.Element).Distinct().Count() >= 2;
                default: return false;
            }
        }

        private static List<string> ReadMaterials(IEnumerable<string> materials) =>
            (materials ?? Enumerable.Empty<string>())
                .Select(m => m?.Trim())
                .Where(m => !string.IsNullOrEmpty(m))
                .Distinct()
                .Take(MaxFusionMaterials)
                .ToList();

        private static List<string> MissingMaterials(IEnumerable<Card> pool, IEnumerable<string> materials)
        {
            var names = pool.Where(c => c.IsUnit && (!(c is Entity e) || e.IsAlive)).Select(c => c.Name?.Trim()).ToList();
            return ReadMaterials(materials).Where(m => !names.Contains(m)).ToList();
        }

        private List<string> ConsumeMaterials(BattleSide side, Card card)
        {
            var used = new List<string>();
            foreach (string material in ReadMaterials(card.FusionMaterials))
            {
                int index = side.Board.FindIndex(e => e.IsUnit && e.IsAlive && e.Name?.Trim() == material);
                if (index < 0) continue;
                used.Add(material);
                side.Board.RemoveAt(index);
            }
            if (used.Count > 0) Write(LogKind.Buff, $"[{string.Join(" + ", used)}] → [{card.Name}] 합체!");
            return used;
        }

        /// <summary>손패의 합체 카드를 융합 주문으로 부른다. 재료는 전장과 손패 어디에 있어도 된다.</summary>
        private bool FuseFromHand(BattleSide side)
        {
            foreach (var card in side.Hand.ToList())
            {
                var materials = ReadMaterials(card.FusionMaterials);
                if (materials.Count == 0 || side.UnitCount >= BattleRules.SlotCap) continue;
                if (MissingMaterials(side.Board.Concat(side.Hand.Where(c => c != card)), materials).Count > 0) continue;

                var used = ConsumeMaterials(side, card);
                foreach (string material in materials.Except(used).ToList())
                {
                    int index = side.Hand.FindIndex(c => c != card && c.Name?.Trim() == material);
                    if (index >= 0) side.Hand.RemoveAt(index);
                }
                side.Hand.Remove(card);
                var entity = new Entity(card, TurnCount);
                side.Board.Add(entity);
                Write(LogKind.Play, $"융합 소환 [{card.Name}] (이번 턴에는 공격하지 못합니다)");
                AnnounceEntry(side, entity, "합체 등장");
                return true;
            }
            return false;
        }

        /// <summary>몸을 약한 것으로 바꾼다. 치우는 것이 아니라서 본체를 막는 벽은 그대로 남는다.</summary>
        private bool Transform(BattleSide owner, Entity target)
        {
            int slot = owner.Board.IndexOf(target);
            if (slot < 0 || target.IsStructure || !target.IsAlive) return false;
            string id = $"polymorph-{TurnCount}-{slot}";
            owner.Board[slot] = new Entity(new Card
            {
                Id = id,
                InstanceId = $"{id}#{owner.Key.ToString().ToLowerInvariant()}{owner.Board.Count}",
                Name = "양",
                Element = string.IsNullOrEmpty(target.Element) ? "nature" : target.Element,
                Attack = 1,
                Defense = 0,
                Hp = 5,
            }, TurnCount);
            Write(LogKind.Status, $"[{target.Name}] → [양] 변신! (자리는 그대로 남습니다)");
            return true;
        }

        /// <summary>
        /// 손에서 내지 않고 전장에 선 몸의 등장 효과. 진화형의 효과가 또 진화를 부르면
        /// 덱이 한 턴에 빠져나가므로 한 단계에서 끊는다.
        /// </summary>
        private void AnnounceEntry(BattleSide side, Entity entity, string label)
        {
            if (entity.Skill == null || entity.Skill.IsVanilla) return;
            if (_entryDepth > 0)
            {
                Write(LogKind.Muted, $"[{entity.Name}] 등장 효과는 한 단계만 이어집니다.");
                return;
            }
            _entryDepth++;
            ApplySkill(new SkillCast(entity, entity.Skill, side, OpponentOf(side))
            {
                Label = label,
                Picked = DefaultEntryTargets(side, entity.Skill),
            });
            _entryDepth--;
        }

        /// <summary>물어볼 수 없는 자리에서 쓰는 기본 대상: 적 소환수, 적 본체, 적 건축물 순서.</summary>
        private List<string> DefaultEntryTargets(BattleSide side, Skill skill)
        {
            if (!TargetSpec.NeedsPick(skill)) return null;
            var foe = OpponentOf(side);
            var spec = TargetSpec.Read(skill);
            var keys = spec.CollectKeys(side, foe);
            if (keys.Count == 0) return null;
            if (spec.Side != TargetSide.Foe) return keys.Take(spec.Count).ToList();
            return keys.OrderBy(key =>
            {
                if (key == TargetSpec.Face) return 1;
                return TargetSpec.Resolve(key, side, foe).IsStructure ? 2 : 0;
            }).Take(spec.Count).ToList();
        }
    }
}
