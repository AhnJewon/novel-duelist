using System.Linq;
using NovelDuelist.Data;
using UnityEngine;

namespace NovelDuelist.UI
{
    /// <summary>카드 그림을 NovelAI가 레퍼런스로 받는 크기로 바꾼다.</summary>
    internal static class ReferenceArt
    {
        /// <summary>비율을 지켜 가운데에 넣고 남는 곳을 검게 채운 PNG. 읽을 수 없는 파일이면 null이다.</summary>
        public static byte[] Frame(byte[] file)
        {
            var source = CardArt.Load(file);
            if (source == null) return null;
            var size = ArtReference.CanvasFor(source.width, source.height);
            float scale = Mathf.Min(size.Width / (float)source.width, size.Height / (float)source.height);
            int width = Mathf.Min(size.Width, Mathf.RoundToInt(source.width * scale));
            int height = Mathf.Min(size.Height, Mathf.RoundToInt(source.height * scale));

            var canvas = RenderTexture.GetTemporary(width, height, 0, RenderTextureFormat.ARGB32, RenderTextureReadWrite.sRGB);
            var previous = RenderTexture.active;
            var framed = new Texture2D(size.Width, size.Height, TextureFormat.RGB24, false);
            try
            {
                framed.SetPixels32(Enumerable.Repeat(new Color32(0, 0, 0, 255), size.Width * size.Height).ToArray());
                Graphics.Blit(source, canvas);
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
