using System;
using System.Collections.Generic;
using System.Linq;

namespace NovelDuelist.Data
{
    /// <summary>
    /// 새 그림이 따를 그림 한 장 (NovelAI Precise Reference). 구도와 자세는 프롬프트가 정하고, 인물이나 그림체만 따른다.
    /// 그릴 때마다 크레딧이 들어 저장하지 않는다. 화면은 늘 꺼진 채로 시작한다.
    /// </summary>
    public sealed class ArtReference
    {
        /// <summary>구독과 상관없이 그림 한 장마다 더 드는 크레딧.</summary>
        public const int Anlas = 5;

        public const string Character = "character";

        public static readonly IReadOnlyList<(string Key, string Label)> Kinds = new[]
        {
            (Character, "인물"), ("style", "그림체"), ("character&style", "인물과 그림체"),
        };

        /// <summary>CanvasFor의 크기에 비율을 지켜 넣고 남는 곳을 검게 채운 PNG나 JPEG.</summary>
        public byte[] Image;

        public string Kind = Character;

        /// <summary>얼마나 닮게 할지. 0에서 1까지다.</summary>
        public float Strength = 0.6f;

        /// <summary>얼마나 엄격하게 지킬지. 0에서 1까지다. 높으면 프롬프트로 자세나 옷을 바꾸기 어렵다.</summary>
        public float Fidelity = 0.5f;

        /// <summary>NovelAI가 레퍼런스로 받는 세 크기 가운데 비율이 가장 가까운 것.</summary>
        public static (int Width, int Height) CanvasFor(int width, int height)
        {
            double ratio = Math.Log((double)width / height);
            return new[] { (1472, 1472), (1024, 1536), (1536, 1024) }
                .OrderBy(size => Math.Abs(Math.Log((double)size.Item1 / size.Item2) - ratio)).First();
        }

        /// <summary>쓸 수 없는 모델이면 화면에 보일 까닭, 쓸 수 있으면 null이다. V5도 이 기능이 있지만 요청의 모양이 달라 옮기지 않았다.</summary>
        public static string ProblemWith(AiSettings settings) =>
            NovelAiClient.ModelOf(settings).StartsWith("nai-diffusion-4-5", StringComparison.Ordinal)
                ? null
                : "레퍼런스 그림은 NovelAI 4.5 모델에서만 쓸 수 있습니다. AI 설정에서 모델을 바꿔 주세요.";
    }
}
