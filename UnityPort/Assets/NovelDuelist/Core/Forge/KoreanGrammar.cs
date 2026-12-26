using System.Text.RegularExpressions;

namespace NovelDuelist.Core
{
    /// <summary>받침에 맞지 않는 조사를 고친다 (원본 korean-grammar.js). 낱말을 갈아 끼우면 받침이 바뀐다.</summary>
    public static class KoreanGrammar
    {
        private const int NoFinal = 0;
        private const int Rieul = 8;

        private static readonly (string WithFinal, string WithoutFinal)[] Pairs =
        {
            ("을", "를"), ("이", "가"), ("은", "는"), ("과", "와"), ("으로", "로"),
        };

        public static string FixParticles(string text)
        {
            foreach (var (with, without) in Pairs)
                text = Regex.Replace(text, $@"([가-힣])({with}|{without})(?=[\s.,)]|$)", match =>
                {
                    int final = (match.Groups[1].Value[0] - '가') % 28;
                    // ㄹ 받침 뒤에는 "으로"가 아니라 "로"가 온다.
                    bool plain = final == NoFinal || (with == "으로" && final == Rieul);
                    return match.Groups[1].Value + (plain ? without : with);
                });
            return text;
        }
    }
}
