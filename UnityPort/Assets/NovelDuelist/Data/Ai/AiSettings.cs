using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json;

namespace NovelDuelist.Data
{
    /// <summary>카드를 기획할 AI를 부르는 방식 하나.</summary>
    public sealed class LlmProvider
    {
        public const string Ollama = "ollama";
        public const string LlamaCpp = "llamacpp";
        public const string LmStudio = "lmstudio";
        public const string OpenAi = "openai";
        public const string Gemini = "gemini";
        public const string Vertex = "vertex";
        public const string Anthropic = "anthropic";
        public const string Gateway = "gateway";

        public string Key;
        public string Label;
        public string Url;
        public string Model;
        /// <summary>키 칸에 붙일 말. 키를 쓰지 않는 곳은 null이다.</summary>
        public string KeyHint;

        /// <summary>쓰기 전에 그쪽 프로그램에서 해 둘 일. 없으면 null이다.</summary>
        public string Setup;

        /// <summary>내 컴퓨터에서 돌아 키 없이도 되고 요금도 없는가.</summary>
        public bool IsLocal => Key == Ollama || Key == LlamaCpp || Key == LmStudio;

        public static readonly IReadOnlyList<LlmProvider> All = new[]
        {
            new LlmProvider { Key = Ollama, Label = "Ollama (내 컴퓨터)", Url = "http://127.0.0.1:11434", Model = "hf.co/bartowski/Qwen_Qwen3.5-4B-GGUF:Q4_K_M" },
            // 아래 둘은 기본 모델이 없다. 무엇을 내려받아 두었는지는 사람마다 다르다.
            new LlmProvider
            {
                Key = LlamaCpp, Label = "llama.cpp (내 컴퓨터)", Url = "http://127.0.0.1:8080/v1", Model = "", KeyHint = "--api-key를 썼을 때만",
                Setup = "llama-server --models-dir 모델폴더 --port 8080 -c 16384 -np 1 로 서버를 켜 주세요. 그다음 모델을 불러와 고르세요.",
            },
            new LlmProvider
            {
                Key = LmStudio, Label = "LM Studio (내 컴퓨터)", Url = "http://127.0.0.1:1234/v1", Model = "", KeyHint = "서버 인증을 켰을 때만",
                Setup = "LM Studio에서 로컬 서버를 켜고, 모델의 컨텍스트 길이를 16384 이상으로 올려 주세요. 그다음 모델을 불러와 고르세요.",
            },
            new LlmProvider { Key = Anthropic, Label = "Anthropic", Url = "https://api.anthropic.com/v1", Model = "claude-opus-5-6", KeyHint = "sk-ant-로 시작하는 키" },
            new LlmProvider { Key = OpenAi, Label = "OpenAI", Url = "https://api.openai.com/v1", Model = "gpt-6-luna", KeyHint = "sk-로 시작하는 키" },
            new LlmProvider { Key = Gemini, Label = "Google Gemini", Url = "https://generativelanguage.googleapis.com/v1beta", Model = "gemini-flash-latest", KeyHint = "AI Studio 키" },
            new LlmProvider
            {
                Key = Vertex, Label = "Google Vertex AI", Url = "https://aiplatform.googleapis.com/v1/projects/PROJECT/locations/global/publishers/google",
                Model = "gemini-3.8-flash", KeyHint = "서비스 계정 JSON 파일의 경로",
                Setup = "구글 클라우드에서 Vertex AI를 켜고, Vertex AI 사용자 역할만 가진 서비스 계정의 JSON 키를 내려받아 그 파일의 경로를 적어 주세요. "
                    + "주소의 PROJECT는 파일에 적힌 프로젝트로 채웁니다. JSON에는 개인키가 들어 있으니 남에게 주지 마세요. "
                    + "한 시간짜리 액세스 토큰을 적어도 되고, 그때는 PROJECT를 직접 바꿔야 합니다.",
            },
            new LlmProvider { Key = Gateway, Label = "Vercel AI Gateway", Url = "https://ai-gateway.vercel.sh/v1", Model = "openai/gpt-6-luna", KeyHint = "AI Gateway 키" },
        };

        public static LlmProvider Get(string key) => All.FirstOrDefault(p => p.Key == key) ?? All[0];
    }

    /// <summary>한 제공자에 대해 사람이 적은 것. 빈 칸은 기본값을 쓴다. 제공자를 바꿔도 적어 둔 것이 남는다.</summary>
    public sealed class LlmAccount
    {
        public string Url;
        public string Model;
        public string ApiKey;
    }

    public sealed class AiSettings
    {
        public string Provider = LlmProvider.Ollama;
        public Dictionary<string, LlmAccount> Accounts = new Dictionary<string, LlmAccount>();
        public string NovelAiKey;
        public string NovelAiModel = NovelAiClient.DefaultModel;
        public string ArtSize = ArtSizes.Default;

        /// <summary>그림체를 정하는 방법. ArtStyle.Choices의 키다.</summary>
        public string ArtStyle = Core.ArtStyle.ByTagModel;

        /// <summary>직접 적은 작가. 쉼표로 나눈다.</summary>
        public string Artists;

        /// <summary>TIPO가 있는 서버. 비어 있으면 기본 주소를 쓴다.</summary>
        public string TipoUrl;

        /// <summary>카드팩에서 그림을 그릴 등급. null이면 모두 그린다. 그림은 한 장씩 시간이 든다.</summary>
        public List<string> PackArtRarities;

        public bool DrawsInPack(string rarity) => PackArtRarities == null || PackArtRarities.Contains(rarity);

        [JsonIgnore]
        public LlmAccount Account
        {
            get
            {
                if (!Accounts.TryGetValue(Provider, out var account)) Accounts[Provider] = account = new LlmAccount();
                return account;
            }
        }

        /// <summary>지금 고른 제공자에 빈 칸을 기본값으로 채운 것.</summary>
        public LlmTarget Target()
        {
            var provider = LlmProvider.Get(Provider);
            return new LlmTarget
            {
                Provider = provider,
                Url = (string.IsNullOrWhiteSpace(Account.Url) ? provider.Url : Account.Url.Trim()).TrimEnd('/'),
                Model = string.IsNullOrWhiteSpace(Account.Model) ? provider.Model : Account.Model.Trim(),
                ApiKey = Account.ApiKey?.Trim(),
            };
        }

        public AiSettings Clone() => JsonConvert.DeserializeObject<AiSettings>(JsonConvert.SerializeObject(this));
    }

    /// <summary>
    /// 설정 파일. 카드 저장 파일과 따로 둔다. 카드 파일은 남에게 줄 수 있지만 여기에는 API 키가 평문으로 들어 있다.
    /// </summary>
    public sealed class AiSettingsStore
    {
        private readonly string _file;

        public AiSettingsStore(string folder)
        {
            _file = Path.Combine(folder, "ai-settings.json");
        }

        public AiSettings Load()
        {
            if (!File.Exists(_file)) return new AiSettings();
            try
            {
                return JsonConvert.DeserializeObject<AiSettings>(File.ReadAllText(_file)) ?? new AiSettings();
            }
            catch (JsonException)
            {
                return new AiSettings();
            }
        }

        public void Save(AiSettings settings)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(_file));
            string draft = _file + ".tmp";
            File.WriteAllText(draft, JsonConvert.SerializeObject(settings, Formatting.Indented));
            if (File.Exists(_file)) File.Replace(draft, _file, null);
            else File.Move(draft, _file);
        }
    }

    /// <summary>
    /// 고를 수 있는 그림 크기. 구독자가 크레딧 없이 만들 수 있는 넓이(1024×1024)를 넘는 것은 두지 않는다.
    /// </summary>
    public static class ArtSizes
    {
        public const string Default = "square-normal";

        public static readonly IReadOnlyList<(string Key, string Label, int Width, int Height)> All = new[]
        {
            (Default, "정사각 640×640", 640, 640),
            ("square-small", "정사각 512×512", 512, 512),
            ("portrait-small", "세로 512×768", 512, 768),
            ("portrait-normal", "세로 832×1216", 832, 1216),
        };

        public static (string Key, string Label, int Width, int Height) Get(string key) =>
            All.Any(s => s.Key == key) ? All.First(s => s.Key == key) : All[0];
    }
}
