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

        internal static string ModelOf(AiSettings settings) =>
            string.IsNullOrWhiteSpace(settings.NovelAiModel) ? DefaultModel : settings.NovelAiModel.Trim();

        /// <param name="reference">따라 그릴 그림. 넣으면 ArtReference.Anlas만큼 크레딧이 더 든다.</param>
        /// <returns>PNG 파일.</returns>
        public async Task<byte[]> Draw(AiSettings settings, string prompt, string negative, int seed, CancellationToken cancel, ArtReference reference = null)
        {
            if (string.IsNullOrWhiteSpace(settings.NovelAiKey)) throw new AiException("NovelAI 키가 없습니다. 설정에서 넣어 주세요.");
            if (reference != null && ArtReference.ProblemWith(settings) is string problem) throw new AiException(problem);
            if (reference != null && ArtReference.KindsFor(settings).All(kind => kind.Key != reference.Kind))
                throw new AiException("고른 레퍼런스 종류는 지금 모델에서 쓸 수 없습니다.");
            var size = ArtSizes.Get(settings.ArtSize);
            var body = new JObject
            {
                ["input"] = prompt,
                ["model"] = ModelOf(settings),
                ["action"] = "generate",
                ["parameters"] = new JObject
                {
                    // 5의 웹 화면은 4를 보낸다.
                    ["params_version"] = ArtReference.Is5(settings) ? 4 : 3,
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
            };
            if (reference != null) AddReference((JObject)body["parameters"], settings, reference);
            var request = AiTransport.Post(Endpoint, body);
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", settings.NovelAiKey.Trim());
            return FirstFile(await AiTransport.Send(_http, request, Label, cancel));
        }

        /// <summary>다섯 배열은 같은 자리끼리 그림 한 장을 이룬다.</summary>
        private static void AddReference(JObject parameters, AiSettings settings, ArtReference reference)
        {
            double Within(float value, float max) => Math.Round(Math.Max(0, Math.Min(max, (double)value)), 2);
            parameters["director_reference_images"] = new JArray(Convert.ToBase64String(reference.Image));
            parameters["director_reference_descriptions"] = new JArray(new JObject { ["caption"] = Caption(reference.CaptionFor(settings)), ["legacy_uc"] = false });
            parameters["director_reference_strength_values"] = new JArray(Within(reference.Strength, ArtReference.MaxStrength(settings)));
            // NovelAI는 엄격함을 거꾸로 받는다. 웹 화면의 1이 여기서는 0이다. 엄격함이 없는 5에는 늘 0을 보낸다.
            double fidelity = ArtReference.HasFidelity(settings) ? Within(reference.Fidelity, 1) : 1;
            parameters["director_reference_secondary_strength_values"] = new JArray(Math.Round(1 - fidelity, 2));
            parameters["director_reference_information_extracted"] = new JArray(1);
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
