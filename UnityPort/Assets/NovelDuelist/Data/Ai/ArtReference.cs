using System;
using System.Collections.Generic;
using System.Linq;

namespace NovelDuelist.Data
{
    /// <summary>
    /// 새 그림이 따를 그림 한 장 (NovelAI Precise Reference). 구도와 자세는 프롬프트가 정하고, 인물이나 그림체만 따른다.
    /// 그릴 때마다 크레딧이 들어 저장하지 않는다. 화면은 늘 꺼진 채로 시작한다.
    /// 4.5와 5는 고를 수 있는 것과 받는 그림의 크기가 다르다.
    /// </summary>
    public sealed class ArtReference
    {
        /// <summary>구독과 상관없이 그림 한 장마다 더 드는 크레딧.</summary>
        public const int Anlas = 5;

        public const string Character = "character";
        public const string CharacterAndStyle = "character&style";
        public const string Style = "style";
        /// <summary>5에만 있다.</summary>
        public const string Outfit = "costume";

        private static readonly (string Key, string Label)[] AllKinds =
        {
            (Character, "인물"), (CharacterAndStyle, "인물과 그림체"), (Style, "그림체"), (Outfit, "의상"),
        };

        /// <summary>5가 레퍼런스로 받는 크기. 64의 배수이고 넓이가 1024×1024를 넘지 않는다.</summary>
        private static readonly (int Width, int Height)[] CanvasesOf5 = Enumerable.Range(4, 61).Select(n => n * 64)
            .Select(side => (Width: side, Height: 1024 * 1024 / side / 64 * 64))
            .SelectMany(size => new[] { size, (Width: size.Height, Height: size.Width) })
            .Distinct().ToArray();

        /// <summary>CanvasFor의 크기에 맞춘 PNG나 JPEG.</summary>
        public byte[] Image;

        public string Kind = Character;

        /// <summary>얼마나 닮게 할지. 0에서 MaxStrength까지다. 기본값은 NovelAI 화면과 같다.</summary>
        public float Strength = 1f;

        /// <summary>얼마나 엄격하게 지킬지. 0에서 1까지다. 높으면 프롬프트로 자세나 옷을 바꾸기 어렵다. 5에는 없다.</summary>
        public float Fidelity = 1f;

        /// <summary>5에서 인물의 옷까지 따를지. AsksOutfit인 종류에서만 쓴다.</summary>
        public bool SameOutfit;

        public static bool Is5(AiSettings settings) =>
            NovelAiClient.ModelOf(settings).StartsWith("nai-diffusion-5", StringComparison.Ordinal);

        public static IReadOnlyList<(string Key, string Label)> KindsFor(AiSettings settings) =>
            AllKinds.Where(kind => kind.Key != Outfit || Is5(settings)).ToList();

        public static float MaxStrength(AiSettings settings) => Is5(settings) ? 5f : 1f;

        public static bool HasFidelity(AiSettings settings) => !Is5(settings);

        public static bool AsksOutfit(AiSettings settings, string kind) =>
            Is5(settings) && (kind == Character || kind == CharacterAndStyle);

        /// <summary>종류를 고를 때의 처음 값. NovelAI 화면과 같다.</summary>
        public static bool SameOutfitByDefault(string kind) => kind == CharacterAndStyle;

        /// <summary>NovelAI에 보낼 종류의 이름. 5는 옷을 따를지를 이름에 담아 받는다.</summary>
        internal string CaptionFor(AiSettings settings)
        {
            if (!AsksOutfit(settings, Kind)) return Kind;
            if (Kind == Character) return SameOutfit ? "character_mainoutfit" : Character;
            return SameOutfit ? CharacterAndStyle : "character&style_anyoutfit";
        }

        /// <summary>
        /// NovelAI가 레퍼런스로 받는 크기 가운데 비율이 가장 가까운 것.
        /// Fill이면 가득 채우고 넘치는 곳을 자르고, 아니면 다 보이게 넣고 남는 곳을 검게 채운다.
        /// </summary>
        public static (int Width, int Height, bool Fill) CanvasFor(AiSettings settings, int width, int height)
        {
            double ratio = Math.Log((double)width / height);
            bool fill = Is5(settings);
            var (w, h) = (fill ? CanvasesOf5 : new[] { (1472, 1472), (1024, 1536), (1536, 1024) })
                .OrderBy(size => Math.Abs(Math.Log((double)size.Item1 / size.Item2) - ratio)).First();
            return (w, h, fill);
        }

        /// <summary>쓸 수 없는 모델이면 화면에 보일 까닭, 쓸 수 있으면 null이다.</summary>
        public static string ProblemWith(AiSettings settings)
        {
            string model = NovelAiClient.ModelOf(settings);
            if (model.StartsWith("nai-diffusion-5-full-medium", StringComparison.Ordinal))
                return "NovelAI 5 Full Medium은 레퍼런스 그림을 받지 않습니다. AI 설정에서 nai-diffusion-5-full로 바꿔 주세요.";
            return Is5(settings) || model.StartsWith("nai-diffusion-4-5", StringComparison.Ordinal)
                ? null
                : "레퍼런스 그림은 NovelAI 4.5와 5 모델에서만 쓸 수 있습니다. AI 설정에서 모델을 바꿔 주세요.";
        }
    }
}
