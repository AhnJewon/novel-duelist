using System;
using System.Collections.Generic;
using System.Linq;

namespace NovelDuelist.Core
{
    /// <summary>
    /// 그림체를 무엇으로 정할지 고르는 칸 하나 (원본 tag-slm.js의 화풍 표와 작가 정책).
    /// 작가와 화풍을 따로 고르게 하면 둘이 함께 들어가 싸우므로 한 목록에 둔다.
    /// </summary>
    public static class ArtStyle
    {
        /// <summary>태그 모델이 카드에 어울리는 작가를 고른다.</summary>
        public const string ByTagModel = "tagModel";
        public const string AnyStyle = "random";

        /// <summary>사람이 적은 작가 가운데 한 명을 고른다.</summary>
        public const string ByName = "artists";

        // 흑백 계열은 넣지 않는다. 카드의 색이 죽는다.
        private static readonly (string Key, string Label, string Tags)[] Fixed =
        {
            ("oil", "유화", "oil painting, painterly, visible brushstrokes"),
            ("watercolor", "수채화", "watercolor, soft edges, bleeding colors"),
            ("cel", "셀 채색", "cel shading, thick outlines, bold colors"),
            ("digital", "디지털 채색", "digital painting, detailed rendering, subsurface scattering"),
            ("chiaroscuro", "강한 명암", "chiaroscuro, dramatic shadows, high contrast"),
            ("rimLight", "역광", "rim lighting, backlighting, glowing edges"),
            ("muted", "차분한 색", "muted colors, desaturated, gritty texture"),
            ("vibrant", "선명한 색", "vibrant colors, saturated, glossy highlights"),
            ("retro", "복고풍", "retro artstyle, film grain, warm tint"),
            ("ethereal", "몽환적", "ethereal, soft focus background, bloom"),
            ("ink", "수묵화", "ink wash painting, flowing lines, splashed ink"),
            ("concept", "컨셉 아트", "concept art, cinematic lighting, epic scale"),
        };

        public static readonly IReadOnlyList<(string Key, string Label)> Choices =
            new[] { (ByTagModel, "TIPO가 고른 작가"), (AnyStyle, "화풍 무작위"), (ByName, "작가 직접 적기") }
                .Concat(Fixed.Select(s => (s.Key, "화풍: " + s.Label))).ToList();

        /// <param name="artists">쉼표로 나눈 작가 이름. 한 장에 한 명만 쓴다. 여럿을 섞으면 그림체가 뭉개진다.</param>
        /// <param name="suggested">태그 모델이 고른 작가. 없으면 null.</param>
        /// <param name="prefixed">작가 이름 앞에 artist:를 붙이는 그림 모델인가.</param>
        public static IReadOnlyList<string> TagsFor(string choice, string artists, string suggested, bool prefixed, Random random)
        {
            string Prefix(string name) => !prefixed || name.StartsWith("artist:", StringComparison.OrdinalIgnoreCase) ? name : "artist:" + name;

            var chosen = Fixed.FirstOrDefault(s => s.Key == choice);
            if (chosen.Key != null) return ArtPrompt.Tags(chosen.Tags);
            if (choice != AnyStyle)
            {
                if (choice != ByName && suggested != null) return new[] { Prefix(suggested) };
                var named = (artists ?? "").Split(',', '\n').Select(a => a.Trim()).Where(a => a.Length > 0).ToList();
                if (named.Count > 0) return new[] { Prefix(named[random.Next(named.Count)]) };
            }
            return ArtPrompt.Tags(Fixed[random.Next(Fixed.Length)].Tags);
        }
    }
}
