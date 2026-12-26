using System;
using System.Collections.Generic;
using System.Linq;

namespace NovelDuelist.Core
{
    /// <summary>
    /// 판 전체를 글자로 옮긴다. 형식은 Tools/parity/record-games.mjs의 snapshot()과 한 쌍이다.
    /// 웹과 대조할 때도, 대전 중 두 화면이 같은 판인지 확인할 때도 이 글을 쓴다.
    /// </summary>
    public static class BattleState
    {
        public static string Describe(BattleEngine e) =>
            $"turn {e.TurnCount} rng {e.Rng.Calls}\n{Describe(e.Player)}\n{Describe(e.Boss)}";

        /// <summary>판의 지문 (FNV-1a). 두 화면의 값이 다르면 판이 갈라진 것이다.</summary>
        public static string Digest(BattleEngine e) => Hash($"{e.ActiveSide}\n{Describe(e)}");

        /// <summary>실행할 때마다, 컴퓨터마다 같은 값이 나온다 (string.GetHashCode는 그렇지 않다).</summary>
        public static string Hash(string text)
        {
            ulong hash = 14695981039346656037UL;
            foreach (char c in text) hash = unchecked((hash ^ c) * 1099511628211UL);
            return hash.ToString("x16");
        }

        private static string Describe(BattleSide s)
        {
            var b = s.Buffs;
            return string.Join("\n",
                $"hp {s.Hp}/{s.MaxHp} shield {s.Shield} mana {s.Mana}/{s.MaxMana}",
                "deck " + Ids(s.Deck),
                "hand " + Ids(s.Hand),
                "traps " + Ids(s.Traps),
                "board " + string.Join(" ; ", s.Board.Select(Describe)),
                "status " + string.Join(",", s.Statuses.Items.Select(st => $"{st.Type}:{st.Turns}:{st.Value}")),
                $"buffs {Flag(b.DoubleCast)} {Flag(b.PierceShield)} {b.Invulnerable} {b.DamageReduction} "
                    + $"{b.DamageReductionTurns} {Math.Round(b.Thorns * 100)} {b.ThornsTurns}",
                "charges " + Pairs(b.Charges),
                "combo " + Pairs(b.LastCombo));
        }

        private static string Describe(Entity e) => string.Join("|",
            e.InstanceId, e.Name, e.Element, $"{e.Attack}/{e.Defense}/{e.CurrentHp}/{e.MaxHp}", $"sh{e.Shield}",
            $"can{Flag(e.CanAttack)}", $"turn{e.SummonedTurn}", $"used{e.ActivatedUsed}", $"off{Flag(e.Disabled)}",
            $"mute{Flag(e.Silenced)}", $"direct{Flag(e.DirectAttack)}", $"brief{Flag(e.Ephemeral)}", $"block{e.BlockedBy}",
            string.Join(",", e.Statuses.Items.Select(st => $"{st.Type}:{st.Turns}:{st.Value}:{st.SourceId}")));

        private static string Ids(IEnumerable<Card> cards) => string.Join(" ", cards.Select(c => c.InstanceId));

        private static string Pairs<T>(Dictionary<string, T> map) =>
            string.Join(" ", map.Select(p => $"{p.Key}:{p.Value}").OrderBy(text => text, StringComparer.Ordinal));

        private static int Flag(bool value) => value ? 1 : 0;
    }
}
