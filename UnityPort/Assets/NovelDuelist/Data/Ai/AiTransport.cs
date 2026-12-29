using System;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace NovelDuelist.Data
{
    /// <summary>AI 요청이 실패했다. 메시지는 화면에 그대로 보일 수 있는 글이고 키는 들어가지 않는다.</summary>
    public sealed class AiException : Exception
    {
        /// <summary>서버가 답한 상태 코드. 서버까지 닿지 못했으면 0이다.</summary>
        public int Status { get; }

        public AiException(string message, int status = 0, Exception inner = null) : base(message, inner)
        {
            Status = status;
        }
    }

    /// <summary>요청 하나를 보내고 실패를 사람이 읽을 말로 바꾼다.</summary>
    internal static class AiTransport
    {
        private const int MaxErrorLength = 160;

        public static HttpRequestMessage Post(string url, JObject body) => new HttpRequestMessage(HttpMethod.Post, Address(url))
        {
            Content = new StringContent(body.ToString(Formatting.None), Encoding.UTF8, "application/json"),
        };

        public static HttpRequestMessage Get(string url) => new HttpRequestMessage(HttpMethod.Get, Address(url));

        public static async Task<byte[]> Send(HttpClient http, HttpRequestMessage request, string who, CancellationToken cancel)
        {
            try
            {
                using (request)
                using (var response = await http.SendAsync(request, cancel))
                {
                    var body = await response.Content.ReadAsByteArrayAsync();
                    if (response.IsSuccessStatusCode) return body;
                    throw new AiException($"{who}: {Explain(response.StatusCode)}{Detail(body)}", (int)response.StatusCode);
                }
            }
            catch (HttpRequestException e)
            {
                throw new AiException($"{who}에 연결하지 못했습니다. 주소와 네트워크를 확인하세요.", 0, e);
            }
            catch (OperationCanceledException e) when (!cancel.IsCancellationRequested)
            {
                throw new AiException($"{who}가 제때 답하지 않았습니다.", 0, e);
            }
        }

        public static async Task<JObject> SendForJson(HttpClient http, HttpRequestMessage request, string who, CancellationToken cancel)
        {
            var body = await Send(http, request, who, cancel);
            try
            {
                return JObject.Parse(Encoding.UTF8.GetString(body));
            }
            catch (JsonException e)
            {
                throw new AiException($"{who}의 답을 읽지 못했습니다. 주소가 맞는지 확인하세요.", 0, e);
            }
        }

        public static Uri Address(string url) =>
            Uri.TryCreate(url, UriKind.Absolute, out var address) && (address.Scheme == "http" || address.Scheme == "https")
                ? address
                : throw new AiException($"주소가 올바르지 않습니다: {url}");

        private static string Explain(HttpStatusCode status)
        {
            switch ((int)status)
            {
                case 400: return "요청을 받아들이지 않았습니다.";
                case 401:
                case 403: return "키가 맞지 않거나 권한이 없습니다.";
                case 402: return "구독이나 크레딧이 부족합니다.";
                case 404: return "모델이나 주소를 찾지 못했습니다.";
                case 429: return "요청이 너무 잦거나 한도를 넘었습니다. 잠시 뒤에 다시 해 보세요.";
                default: return (int)status >= 500 ? "서버에 문제가 있습니다." : $"요청이 실패했습니다. ({(int)status})";
            }
        }

        private static string Detail(byte[] body)
        {
            string message;
            try
            {
                var json = JObject.Parse(Encoding.UTF8.GetString(body));
                message = (json["error"] is JObject error ? error["message"] : json["error_description"] ?? json["error"] ?? json["message"])?.ToString();
            }
            catch (JsonException)
            {
                return "";
            }
            if (string.IsNullOrWhiteSpace(message)) return "";
            return " " + (message.Length <= MaxErrorLength ? message : message.Substring(0, MaxErrorLength) + "…");
        }
    }
}
