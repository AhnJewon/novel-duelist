using System;
using System.Collections.Generic;
using System.Linq;

namespace NovelDuelist.Core
{
    public enum SideKey { Player, Boss }

    public sealed class SideBuffs
    {
        public bool DoubleCast;
        public bool PierceShield;
        public int Invulnerable;
        public int DamageReduction;
        public int DamageReductionTurns;
        public double Thorns;
        public int ThornsTurns;

        // 카드군마다 따로 센다. 한 칸을 나눠 쓰면 다른 카드군의 충전과 기억을 써 버린다.
        public readonly Dictionary<string, int> Charges = new Dictionary<string, int>();
        public readonly Dictionary<string, string> LastCombo = new Dictionary<string, string>();

        public int ChargeOf(string archetypeId) => Charges.TryGetValue(archetypeId, out int charge) ? charge : 0;
    }

    /// <summary>
    /// 한 진영의 전투 상태 (원본 combat-side.js). 플레이어와 보스가 같은 클래스를 쓴다.
    /// 규칙 함수는 진영을 인자로 받으며, "보스라서 다른 규칙"은 두지 않는다.
    /// </summary>
    public sealed class BattleSide
    {
        public readonly SideKey Key;
        public string Name;
        public int Hp;
        public int MaxHp;
        public int Mana;
        public int MaxMana;

        /// <summary>덱의 끝이 맨 위다.</summary>
        public readonly List<Card> Deck = new List<Card>();
        public readonly List<Card> Hand = new List<Card>();

        /// <summary>소환수와 건축물이 함께 선다. 순서가 곧 전열이고, 칸 제한은 종류별로 따로 센다.</summary>
        public readonly List<Entity> Board = new List<Entity>();
        public readonly List<Card> Traps = new List<Card>();
        public readonly StatusSet Statuses = new StatusSet();
        public readonly SideBuffs Buffs = new SideBuffs();
        public Card LastCastCard;

        /// <summary>덱이 비었을 때 다시 섞을 원본.</summary>
        public List<Card> DeckSource = new List<Card>();
        public int ReshuffleCount;

        public BattleSide(SideKey key)
        {
            Key = key;
        }

        public int Shield { get; private set; }

        /// <summary>방어막을 정한다. 상한(최대 체력의 절반)을 넘으면 잘린다.</summary>
        public void SetShield(int value)
        {
            int cap = (int)Math.Floor(MaxHp * BattleRules.ShieldCapRatio);
            Shield = Math.Max(0, cap > 0 ? Math.Min(value, cap) : value);
        }

        /// <summary>
        /// 카드 효과의 방어막은 상한을 잠시 넘을 수 있고, 다음에 깎이거나 풍화될 때 상한으로 돌아온다.
        /// 웹 원본의 실제 동작이다(카드 효과가 상한을 거는 세터를 지나지 않는다).
        /// </summary>
        public void AddShieldUncapped(int amount) => Shield += amount;

        public int UnitCount => Board.Count(e => !e.IsStructure);
        public int StructureCount => Board.Count(e => e.IsStructure);

        /// <summary>공격으로 칠 수 있는 몸. 건축물은 카드 효과로만 처리한다.</summary>
        public IEnumerable<Entity> AttackableUnits => Board.Where(e => e.IsAlive && !e.IsStructure);

        public bool ZoneFull(string cardType)
        {
            if (cardType == CardTypes.Structure) return StructureCount >= BattleRules.StructureCap;
            return cardType == CardTypes.Unit && UnitCount >= BattleRules.SlotCap;
        }

        public void RemoveDead() => Board.RemoveAll(e => !e.IsAlive);
    }
}
