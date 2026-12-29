using System;
using System.IO;
using System.Runtime.CompilerServices;

namespace NovelDuelist.Tests
{
    internal static class TestPaths
    {
        /// <summary>웹 원본이 기록한 판. 유니티와 dotnet이 같은 파일을 읽도록 이 소스 파일의 위치에서 찾는다.</summary>
        public static string Games =>
            Environment.GetEnvironmentVariable("PARITY_GAMES") ?? Path.Combine(SourceFolder(), "..", "..", "..", "..", "Tools", "parity", "games");

        public static string Settlements =>
            Environment.GetEnvironmentVariable("PARITY_SETTLEMENTS") ?? Path.Combine(SourceFolder(), "..", "..", "..", "..", "Tools", "parity", "settlements.json");

        public static string StarterLibrary =>
            Path.Combine(SourceFolder(), "..", "..", "Data", "card-library.json");

        /// <summary>웹판이 쌓은 미구현 효과 장부.</summary>
        public static string WebEffectRequests =>
            Path.GetFullPath(Path.Combine(SourceFolder(), "..", "..", "..", "..", "..", "_verify", "effect-requests.json"));

        private static string SourceFolder([CallerFilePath] string path = null) => Path.GetDirectoryName(Path.GetFullPath(path));
    }
}
