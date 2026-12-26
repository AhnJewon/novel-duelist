namespace NovelDuelist.Core
{
    public enum LogKind { System, Play, Damage, Heal, Shield, Status, Trap, Buff, Combo, Muted }

    public readonly struct LogEntry
    {
        public readonly LogKind Kind;
        public readonly string Text;

        public LogEntry(LogKind kind, string text)
        {
            Kind = kind;
            Text = text;
        }
    }

    /// <summary>받침에 맞는 조사를 붙인다. 카드 이름이 무엇이든 올 수 있어서 문장에 조사를 박아 둘 수 없다.</summary>
    public static class Josa
    {
        public static string Eul(string word) => Attach(word, "을", "를");
        public static string I(string word) => Attach(word, "이", "가");
        public static string Eun(string word) => Attach(word, "은", "는");

        /// <summary>ㄹ 받침 뒤에는 "으로"가 아니라 "로"가 온다.</summary>
        public static string Ro(string word)
        {
            int final = FinalConsonant(word);
            const int rieul = 8;
            return "[" + word + "]" + (final > 0 && final != rieul ? "으로" : "로");
        }

        private static string Attach(string word, string withFinal, string withoutFinal) =>
            "[" + word + "]" + (FinalConsonant(word) > 0 ? withFinal : withoutFinal);

        private static int FinalConsonant(string word)
        {
            if (string.IsNullOrEmpty(word)) return 0;
            char last = word[word.Length - 1];
            return last >= '가' && last <= '힣' ? (last - '가') % 28 : 0;
        }
    }
}
