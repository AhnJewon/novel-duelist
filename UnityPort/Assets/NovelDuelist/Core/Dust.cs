using System;

namespace NovelDuelist.Core
{
    /// <summary>
    /// 가루 (원본 card-copies.js). 더 가질 수 없는 카드가 나오면 가루가 되고, 예산을 넘긴 카드를 저장할 때 쓴다.
    /// </summary>
    public static class Dust
    {
        private const double PerExcessPower = 4;

        /// <summary>이미 가질 수 있는 만큼 가진 카드가 또 나왔을 때 받는 가루.</summary>
        public static int ValueOf(string rarity)
        {
            switch (RarityRules.Get(rarity).Key)
            {
                case "legendary": return 100;
                case "epic": return 40;
                case "rare": return 15;
                default: return 5;
            }
        }

        /// <summary>카드를 보관함에 넣을 때 드는 가루. 예산 안의 카드는 0이다.</summary>
        public static int PriceOf(Card card) => (int)Math.Ceiling(card.PowerDebt * PerExcessPower);
    }
}
