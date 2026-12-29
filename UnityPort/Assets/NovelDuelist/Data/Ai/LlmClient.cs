using System;
using System.Collections.Generic;
using System.Linq;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;

namespace NovelDuelist.Data
{
    public sealed class LlmTarget
    {
        private const double LargeFromBillions = 20;

        public LlmProvider Provider;
        public string Url;
        public string Model;
        public string ApiKey;

        /// <summary>
        /// 큰 모델인가. 큰 모델에는 칸을 더 주고 재량을 준다. 이름에 적힌 크기를 읽고, 없으면 클라우드를 큰 것으로 본다.
        /// </summary>
        public bool IsLarge
        {
            get
            {
                var size = Regex.Match(Model ?? "", @"(\d+(?:\.\d+)?)b(?![a-z])", RegexOptions.IgnoreCase);
                return size.Success
                    ? double.Parse(size.Groups[1].Value, System.Globalization.CultureInfo.InvariantCulture) >= LargeFromBillions
                    : !Provider.IsLocal;
            }
        }
    }

    public sealed class LlmAnswer
    {
        public string Text;

        /// <summary>길이 제한에 걸려 도중에 끊겼는가.</summary>
        public bool Truncated;
    }

    /// <summary>카드 기획을 AI에게 묻는다 (원본 llm-providers.js, ai-service.js). 키는 헤더로만 보낸다. 주소는 기록에 남는다.</summary>
    public sealed class LlmClient
    {
        private const int AnthropicMaxTokens = 16000;
        private const int OllamaMaxTokens = 4096;
        private const int OllamaContext = 16384;

        private readonly HttpClient _http;
        private readonly GcpAuth _gcp;

        public LlmClient(HttpClient http)
        {
            _http = http;
            _gcp = new GcpAuth(http);
        }

        public async Task<LlmAnswer> Ask(LlmTarget target, string system, string user, CancellationToken cancel)
        {
            RequireKey(target);
            if (string.IsNullOrEmpty(target.Model)) throw new AiException($"{target.Provider.Label}에서 쓸 모델을 AI 설정에서 골라 주세요.");
            if (target.Provider.Key == LlmProvider.Vertex) target = await _gcp.Resolve(target, cancel);
            LlmAnswer answer;
            switch (target.Provider.Key)
            {
                case LlmProvider.Ollama: answer = await AskOllama(target, system, user, cancel); break;
                case LlmProvider.Anthropic: answer = await AskAnthropic(target, system, user, cancel); break;
                case LlmProvider.Vertex:
                case LlmProvider.Gemini: answer = await AskGemini(target, system, user, cancel); break;
                default: answer = await AskOpenAi(target, system, user, cancel); break;
            }
            if (string.IsNullOrWhiteSpace(answer.Text))
                throw new AiException($"{target.Provider.Label}가 빈 답을 보냈습니다."
                    + (answer.Truncated ? " 답을 쓰기 전에 길이가 다 찼습니다. 컨텍스트 길이를 늘리거나 생각을 끈 모델을 써 보세요." : ""));
            return answer;
        }

        /// <summary>쓸 수 있는 모델 이름. 요금은 들지 않는다.</summary>
        public async Task<List<string>> ListModels(LlmTarget target, CancellationToken cancel)
        {
            RequireKey(target);
            if (target.Provider.Key == LlmProvider.Vertex) return await ListVertexModels(await _gcp.Resolve(target, cancel), cancel);
            bool ollama = target.Provider.Key == LlmProvider.Ollama;
            var json = await Send(target, AiTransport.Get(target.Url + (ollama ? "/api/tags" : "/models")), cancel);
            var items = (json["models"] ?? json["data"]) as JArray ?? new JArray();
            return items.Select(m => (string)m["id"] ?? (string)m["name"]).Where(n => !string.IsNullOrEmpty(n))
                .Select(n => n.StartsWith("models/", StringComparison.Ordinal) ? n.Substring("models/".Length) : n)
                // LM Studio는 글을 쓰지 못하는 임베딩 모델도 함께 알려 준다.
                .Where(n => !n.StartsWith("text-embedding-", StringComparison.Ordinal) && !TipoClient.IsHelper(n))
                .OrderBy(n => n, StringComparer.Ordinal).ToList();
        }

        /// <summary>구글이 공개한 모든 모델이 나온다. 프로젝트나 지역에 따라 쓰지 못하는 것도 섞여 있다.</summary>
        private async Task<List<string>> ListVertexModels(LlmTarget target, CancellationToken cancel)
        {
            const int maxPages = 20;
            string url = new Uri(target.Url).GetLeftPart(UriPartial.Authority) + "/v1beta1/publishers/google/models";
            var names = new List<string>();
            string page = null;
            for (int i = 0; i < maxPages; i++)
            {
                var json = await Send(target, AiTransport.Get(page == null ? url : $"{url}?pageToken={Uri.EscapeDataString(page)}"), cancel);
                names.AddRange((json["publisherModels"] as JArray ?? new JArray()).Select(m => ((string)m["name"] ?? "").Split('/').Last()));
                page = (string)json["nextPageToken"];
                if (string.IsNullOrEmpty(page)) break;
            }
            // 그림이나 번역 모델도 함께 온다. 카드를 기획할 수 있는 것은 Gemini다.
            return names.Where(n => n.StartsWith("gemini-", StringComparison.Ordinal)).Distinct().OrderBy(n => n, StringComparer.Ordinal).ToList();
        }

        private static void RequireKey(LlmTarget target)
        {
            if (!target.Provider.IsLocal && string.IsNullOrEmpty(target.ApiKey))
                throw new AiException($"{target.Provider.Label} 키가 없습니다. 설정에서 넣어 주세요.");
        }

        private async Task<JObject> Send(LlmTarget target, HttpRequestMessage request, CancellationToken cancel)
        {
            switch (target.Provider.Key)
            {
                case LlmProvider.Ollama: break;
                case LlmProvider.Gemini:
                    request.Headers.TryAddWithoutValidation("x-goog-api-key", target.ApiKey);
                    break;
                case LlmProvider.Anthropic:
                    request.Headers.TryAddWithoutValidation("x-api-key", target.ApiKey);
                    request.Headers.Add("anthropic-version", "2026-10-21");
                    break;
                case string _ when target.Provider.IsLocal && string.IsNullOrEmpty(target.ApiKey): break;
                default:
                    request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", target.ApiKey);
                    break;
            }
            try
            {
                return await AiTransport.SendForJson(_http, request, target.Provider.Label, cancel);
            }
            catch (AiException e) when (target.Provider.IsLocal && e.InnerException is HttpRequestException)
            {
                // 🐛 수정: 내 컴퓨터에서 도는 AI인데 네트워크를 확인하라고만 해서, 설치하지 않았거나 꺼져 있다는 것을 알 수 없었다.
                throw new AiException($"{target.Provider.Label}에 연결하지 못했습니다. 프로그램이 설치되어 켜져 있는지 확인하거나, "
                    + $"AI 설정에서 다른 제공자를 고르세요. 주소: {target.Url}", 0, e);
            }
        }

        private static JArray Chat(string system, string user) => new JArray(
            new JObject { ["role"] = "system", ["content"] = system }, new JObject { ["role"] = "user", ["content"] = user });

        private async Task<LlmAnswer> AskOllama(LlmTarget target, string system, string user, CancellationToken cancel)
        {
            var body = new JObject
            {
                ["model"] = target.Model,
                ["messages"] = Chat(system, user),
                ["stream"] = false,
                ["format"] = "json",
                ["options"] = new JObject
                {
                    ["temperature"] = 0.8, ["top_p"] = 0.9, ["top_k"] = 50, ["repeat_penalty"] = 1.05,
                    ["num_ctx"] = OllamaContext, ["num_predict"] = OllamaMaxTokens,
                },
            };
            // 이 모델들은 생각을 켜 둔 채 JSON을 시키면 생각에 길이를 다 써서 빈 답을 보낸다. 모르는 모델에 보내면 거절당한다.
            if (Regex.IsMatch(target.Model, "qwen-?_?3|qwq|deepseek-r1", RegexOptions.IgnoreCase)) body["think"] = false;

            JObject json;
            try
            {
                json = await Send(target, AiTransport.Post(target.Url + "/api/chat", body), cancel);
            }
            catch (AiException e) when (e.Status >= 500)
            {
                // 형식 강제를 지원하지 않는 모델은 여기서 죽는다. 지시문이 JSON을 요구하므로 강제 없이도 대개 읽힌다.
                body.Remove("format");
                json = await Send(target, AiTransport.Post(target.Url + "/api/chat", body), cancel);
            }
            return new LlmAnswer { Text = (string)json.SelectToken("message.content"), Truncated = (string)json["done_reason"] == "length" };
        }

        /// <summary>OpenAI와 같은 형식을 쓰는 곳은 모두 이것을 쓴다.</summary>
        private async Task<LlmAnswer> AskOpenAi(LlmTarget target, string system, string user, CancellationToken cancel)
        {
            var body = new JObject
            {
                ["model"] = target.Model,
                ["messages"] = Chat(system, user),
            };
            // LM Studio 문서에는 json_schema만 있고 json_object가 없다. 지시문이 JSON을 요구하므로 형식을 강제하지 않는다.
            if (target.Provider.Key != LlmProvider.LmStudio) body["response_format"] = new JObject { ["type"] = "json_object" };
            // Ollama에서처럼 생각을 끈다. 내 컴퓨터에서는 생각이 카드보다 길어지면 그만큼 기다려야 한다.
            if (target.Provider.Key == LlmProvider.LlamaCpp) body["chat_template_kwargs"] = new JObject { ["enable_thinking"] = false };
            var json = await Send(target, AiTransport.Post(target.Url + "/chat/completions", body), cancel);
            RefuseIf(!string.IsNullOrEmpty((string)json.SelectToken("choices[0].message.refusal")), target);
            string reason = (string)json.SelectToken("choices[0].finish_reason");
            RefuseIf(reason == "content_filter", target);
            return new LlmAnswer { Text = (string)json.SelectToken("choices[0].message.content"), Truncated = reason == "length" };
        }

        private async Task<LlmAnswer> AskGemini(LlmTarget target, string system, string user, CancellationToken cancel)
        {
            JObject Content(string text) => new JObject { ["parts"] = new JArray(new JObject { ["text"] = text }) };
            var question = Content(user);
            question["role"] = "user";
            var body = new JObject
            {
                ["systemInstruction"] = Content(system),
                ["contents"] = new JArray(question),
                ["generationConfig"] = new JObject { ["responseMimeType"] = "application/json" },
            };
            string url = $"{target.Url}/models/{target.Model}:generateContent";
            JObject json;
            try
            {
                json = await Send(target, AiTransport.Post(url, body), cancel);
            }
            catch (AiException e) when (e.Status == 404 && target.Provider.Key == LlmProvider.Vertex && url.Contains("/v1/"))
            {
                // Vertex의 새 모델은 한동안 v1beta1에만 있다.
                json = await Send(target, AiTransport.Post(url.Replace("/v1/", "/v1beta1/"), body), cancel);
            }
            string reason = (string)json.SelectToken("candidates[0].finishReason");
            RefuseIf(json.SelectToken("promptFeedback.blockReason") != null || reason == "SAFETY" || reason == "PROHIBITED_CONTENT", target);
            var parts = json.SelectToken("candidates[0].content.parts") as JArray ?? new JArray();
            return new LlmAnswer
            {
                Text = string.Concat(parts.Where(p => (bool?)p["thought"] != true).Select(p => (string)p["text"])),
                Truncated = reason == "MAX_TOKENS",
            };
        }

        private async Task<LlmAnswer> AskAnthropic(LlmTarget target, string system, string user, CancellationToken cancel)
        {
            var body = new JObject
            {
                ["model"] = target.Model,
                ["max_tokens"] = AnthropicMaxTokens,
                ["system"] = system,
                ["messages"] = new JArray(new JObject { ["role"] = "user", ["content"] = user }),
                ["output_config"] = new JObject { ["effort"] = "medium" },
            };
            var json = await Send(target, AiTransport.Post(target.Url + "/messages", body), cancel);
            string reason = (string)json["stop_reason"];
            RefuseIf(reason == "refusal", target);
            var blocks = json["content"] as JArray ?? new JArray();
            return new LlmAnswer
            {
                Text = string.Concat(blocks.Where(b => (string)b["type"] == "text").Select(b => (string)b["text"])),
                Truncated = reason == "max_tokens",
            };
        }

        private static void RefuseIf(bool refused, LlmTarget target)
        {
            if (refused) throw new AiException($"{target.Provider.Label}가 이 요청에 답하지 않기로 했습니다. 컨셉을 바꿔 보세요.");
        }
    }
}
