using System;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;

namespace NovelDuelist.Data
{
    /// <summary>NovelAI에 그림을 부탁한다 (원본 ai-service.js의 generateNovelAIImage).</summary>
    public sealed class NovelAiClient
    {
        public const string DefaultModel = "nai-diffusion-4-5-full";

        /// <summary>구독자가 크레딧 없이 만들 수 있는 상한.</summary>
        private const int Steps = 28;
        private const string Endpoint = "https://image.novelai.net/ai/generate-image";
        private const string Label = "NovelAI";

        private readonly HttpClient _http;

        public NovelAiClient(HttpClient http)
        {
            _http = http;
        }

        /// <summary>4 이후의 모델은 작가 이름 앞에 artist:를 붙인 태그로 배웠다.</summary>
        public static bool PrefixesArtists(AiSettings settings) => !ModelOf(settings).StartsWith("nai-diffusion-3", StringComparison.Ordinal);

        private static string ModelOf(AiSettings settings) =>
            string.IsNullOrWhiteSpace(settings.NovelAiModel) ? DefaultModel : settings.NovelAiModel.Trim();

        /// <returns>PNG 파일.</returns>
        public async Task<byte[]> Draw(AiSettings settings, string prompt, string negative, int seed, CancellationToken cancel)
        {
            if (string.IsNullOrWhiteSpace(settings.NovelAiKey)) throw new AiException("NovelAI 키가 없습니다. 설정에서 넣어 주세요.");
            var size = ArtSizes.Get(settings.ArtSize);
            var request = AiTransport.Post(Endpoint, new JObject
            {
                ["input"] = prompt,
                ["model"] = ModelOf(settings),
                ["action"] = "generate",
                ["parameters"] = new JObject
                {
                    ["params_version"] = 3,
                    ["width"] = size.Width,
                    ["height"] = size.Height,
                    ["scale"] = 5.0,
                    ["sampler"] = "k_euler",
                    ["steps"] = Steps,
                    ["seed"] = seed,
                    ["n_samples"] = 1,
                    ["ucPreset"] = 0,
                    ["qualityToggle"] = true,
                    ["dynamic_thresholding"] = false,
                    ["noise_schedule"] = "karras",
                    ["cfg_rescale"] = 0,
                    ["negative_prompt"] = negative,
                    ["uc"] = negative,
                    ["v4_prompt"] = new JObject { ["caption"] = Caption(prompt), ["use_coords"] = false, ["use_order"] = true },
                    ["v4_negative_prompt"] = new JObject { ["caption"] = Caption(negative), ["legacy_uc"] = false },
                },
            });
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", settings.NovelAiKey.Trim());
            return FirstFile(await AiTransport.Send(_http, request, Label, cancel));
        }

        private static JObject Caption(string text) => new JObject { ["base_caption"] = text, ["char_captions"] = new JArray() };

        /// <summary>그림은 압축 파일에 담겨 온다.</summary>
        private static byte[] FirstFile(byte[] zip)
        {
            try
            {
                using (var archive = new ZipArchive(new MemoryStream(zip), ZipArchiveMode.Read))
                {
                    var entry = archive.Entries.FirstOrDefault(e => e.Length > 0) ?? throw new AiException("NovelAI가 그림 없는 답을 보냈습니다.");
                    using (var stream = entry.Open())
                    using (var file = new MemoryStream())
                    {
                        stream.CopyTo(file);
                        return file.ToArray();
                    }
                }
            }
            catch (InvalidDataException e)
            {
                throw new AiException("NovelAI의 답을 읽지 못했습니다.", 0, e);
            }
        }
    }
}
