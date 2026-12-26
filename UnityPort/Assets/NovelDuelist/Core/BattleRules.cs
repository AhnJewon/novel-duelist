namespace NovelDuelist.Core
{
    /// <summary>양 진영이 함께 쓰는 전투 상수 (원본 battle-rules.js, config.js).</summary>
    public static class BattleRules
    {
        public const int SlotCap = 4;
        public const int StructureCap = 2;
        public const int HandCap = 7;
        public const int TrapZoneSize = 3;
        public const int MaxMana = 10;
        public const int OpeningHand = 4;
        public const int PlayerBaseHp = 100;

        /// <summary>턴 시작 드로우 뒤에도 손패가 이보다 적으면 여기까지 채운다.</summary>
        public const int DryHandFloor = 3;

        /// <summary>자기 턴 시작에 남은 본체 방어막이 이 비율만큼 사라진다.</summary>
        public const double ShieldDecayPct = 0.34;

        /// <summary>본체 방어막 상한 (최대 체력 대비).</summary>
        public const double ShieldCapRatio = 0.5;

        public const int ThornsTurns = 2;
        public const int ExecuteMult = 2;
        public const int PayHpCost = 6;
        public const int MaxDamageReductionPct = 75;

        /// <summary>카드군 충전: 이만큼 모이면 "충전됨"이고 과부하가 터진다.</summary>
        public const int ChargedThreshold = 3;
        public const int ChargeCap = 5;
        public const int DischargePerCharge = 6;

        public const int DeckLow = 5;
        public const int LateGameTurn = 5;
        public const int EarlyGameTurn = 3;
        public const double RichHandRatio = 0.7;

        public const int BossDeckSize = 8;
        public const int BossDeckMinThemeCards = 3;

        /// <summary>보스 덱에 넣을 수 있는 등급별 장수. 제한이 없으면 int.MaxValue.</summary>
        public static int BossDeckRarityCap(string rarity)
        {
            switch (rarity)
            {
                case "legendary": return 1;
                case "epic": return 2;
                default: return int.MaxValue;
            }
        }
    }
}
