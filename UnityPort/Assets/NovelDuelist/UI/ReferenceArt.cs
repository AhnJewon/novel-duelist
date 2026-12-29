using System.Linq;
using NovelDuelist.Data;
using UnityEngine;

namespace NovelDuelist.UI
{
    /// <summary>카드 그림을 NovelAI가 레퍼런스로 받는 크기로 바꾼다.</summary>
    internal static class ReferenceArt
    {
        /// <summary>
        /// 비율을 지켜 가운데에 넣은 PNG. 모델에 따라 남는 곳을 검게 채우거나 넘치는 곳을 자른다.
        /// 읽을 수 없는 파일이면 null이다.
        /// </summary>
        public static byte[] Frame(byte[] file, AiSettings settings)
        {
            var source = CardArt.Load(file);
            if (source == null) return null;
            // 기본값(Repeat)이면 늘릴 때 맨 위 가장자리에 맨 아래 색이 섞인다.
            source.wrapMode = TextureWrapMode.Clamp;
            var size = ArtReference.CanvasFor(settings, source.width, source.height);
            float across = size.Width / (float)source.width, down = size.Height / (float)source.height;
            float scale = size.Fill ? Mathf.Max(across, down) : Mathf.Min(across, down);
            // 원본에서 쓸 부분의 비율. 자르지 않으면 1이다.
            var part = new Vector2(Mathf.Min(1, across / scale), Mathf.Min(1, down / scale));
            int width = Mathf.Min(size.Width, Mathf.RoundToInt(source.width * scale));
            int height = Mathf.Min(size.Height, Mathf.RoundToInt(source.height * scale));

            var canvas = RenderTexture.GetTemporary(width, height, 0, RenderTextureFormat.ARGB32, RenderTextureReadWrite.sRGB);
            var previous = RenderTexture.active;
            var framed = new Texture2D(size.Width, size.Height, TextureFormat.RGB24, false);
            try
            {
                framed.SetPixels32(Enumerable.Repeat(new Color32(0, 0, 0, 255), size.Width * size.Height).ToArray());
                Graphics.Blit(source, canvas, part, (Vector2.one - part) / 2);
                RenderTexture.active = canvas;
                framed.ReadPixels(new Rect(0, 0, width, height), (size.Width - width) / 2, (size.Height - height) / 2);
                return framed.EncodeToPNG();
            }
            finally
            {
                RenderTexture.active = previous;
                RenderTexture.ReleaseTemporary(canvas);
                Object.Destroy(source);
                Object.Destroy(framed);
            }
        }
    }
}
