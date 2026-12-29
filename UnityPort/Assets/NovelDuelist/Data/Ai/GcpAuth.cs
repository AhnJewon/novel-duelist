using System;
using System.Collections.Generic;
using System.IO;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace NovelDuelist.Data
{
    /// <summary>
    /// Vertex에 쓸 액세스 토큰을 얻는다 (원본 gcp-auth.js). 서비스 계정 JSON은 토큰이 아니라 서명 재료라서,
    /// 서명한 요청을 구글에 보내 한 시간짜리 토큰으로 바꾼다. 토큰은 메모리에만 둔다.
    /// </summary>
    internal sealed class GcpAuth
    {
        private const string Label = "구글 인증";
        private const string Scope = "https://www.googleapis.com/auth/cloud-platform";
        private const string DefaultTokenUrl = "https://oauth2.googleapis.com/token";
        private const string ProjectSlot = "/projects/PROJECT/";
        private const int LifetimeSeconds = 3600;

        /// <summary>요청하는 도중에 토큰이 끝나지 않게 미리 바꾼다.</summary>
        private const int RefreshMarginSeconds = 120;

        private readonly HttpClient _http;
        private readonly Func<DateTimeOffset> _now;
        private readonly Dictionary<string, (string Token, DateTimeOffset Until)> _tokens = new Dictionary<string, (string, DateTimeOffset)>();

        public GcpAuth(HttpClient http, Func<DateTimeOffset> now = null)
        {
            _http = http;
            _now = now ?? (() => DateTimeOffset.UtcNow);
        }

        /// <summary>적어 둔 키를 토큰으로, 주소의 PROJECT 자리를 계정의 프로젝트로 바꾼 것.</summary>
        public async Task<LlmTarget> Resolve(LlmTarget target, CancellationToken cancel)
        {
            string url = target.Url, token = target.ApiKey;
            var account = ReadAccount(target.ApiKey);
            if (account != null)
            {
                string project = (string)account["project_id"];
                if (!string.IsNullOrEmpty(project)) url = url.Replace(ProjectSlot, $"/projects/{project}/");
            }
            // 채우지 않고 보내면 404만 돌아와 주소가 문제라는 것을 알 수 없다.
            if (url.Contains(ProjectSlot))
                throw new AiException("AI 설정의 주소에서 PROJECT를 구글 클라우드 프로젝트 ID로 바꿔 주세요.");
            if (account != null) token = await TokenFor(account, cancel);
            return new LlmTarget { Provider = target.Provider, Model = target.Model, Url = url, ApiKey = token };
        }

        /// <summary>키 칸에는 JSON 파일의 경로, JSON 내용, 액세스 토큰을 적을 수 있다. 토큰이면 null이다.</summary>
        private static JObject ReadAccount(string key)
        {
            string text = key.Trim().Trim('"');
            if (text.EndsWith(".json", StringComparison.OrdinalIgnoreCase))
            {
                try
                {
                    text = File.ReadAllText(text);
                }
                catch (Exception e) when (e is IOException || e is UnauthorizedAccessException || e is ArgumentException || e is NotSupportedException)
                {
                    throw new AiException("서비스 계정 JSON 파일을 열지 못했습니다. AI 설정에 적은 경로를 확인하세요.", 0, e);
                }
            }
            else if (!key.TrimStart().StartsWith("{", StringComparison.Ordinal)) return null;
            else text = key;

            JObject account;
            try
            {
                account = JObject.Parse(text);
            }
            catch (JsonException)
            {
                // 안쪽 예외에는 개인키의 일부가 들어 있을 수 있어 넘기지 않는다.
                throw new AiException("서비스 계정 JSON을 읽지 못했습니다. 내려받은 파일을 그대로 쓰고 있는지 확인하세요.");
            }
            if (account["client_email"]?.Type != JTokenType.String || account["private_key"]?.Type != JTokenType.String)
                throw new AiException("서비스 계정 키가 아닌 JSON입니다. 구글 클라우드 콘솔의 서비스 계정에서 JSON 키를 만들어 주세요.");
            return account;
        }

        private async Task<string> TokenFor(JObject account, CancellationToken cancel)
        {
            string privateKey = (string)account["private_key"];
            var now = _now();
            if (_tokens.TryGetValue(privateKey, out var known) && known.Until > now) return known.Token;

            string tokenUrl = (string)account["token_uri"] ?? DefaultTokenUrl;
            var request = new HttpRequestMessage(HttpMethod.Post, AiTransport.Address(tokenUrl))
            {
                Content = new FormUrlEncodedContent(new Dictionary<string, string>
                {
                    ["grant_type"] = "urn:ietf:params:oauth:grant-type:jwt-bearer",
                    ["assertion"] = Sign((string)account["client_email"], tokenUrl, privateKey, now),
                }),
            };
            var json = await AiTransport.SendForJson(_http, request, Label, cancel);
            string token = (string)json["access_token"];
            if (string.IsNullOrEmpty(token)) throw new AiException($"{Label}: 답에 토큰이 없습니다.");
            _tokens[privateKey] = (token, now.AddSeconds(((int?)json["expires_in"] ?? LifetimeSeconds) - RefreshMarginSeconds));
            return token;
        }

        private static string Sign(string email, string audience, string privateKey, DateTimeOffset now)
        {
            long issued = now.ToUnixTimeSeconds();
            string head = Encode(new JObject { ["alg"] = "RS256", ["typ"] = "JWT" });
            string claims = Encode(new JObject
            {
                ["iss"] = email, ["scope"] = Scope, ["aud"] = audience, ["iat"] = issued, ["exp"] = issued + LifetimeSeconds,
            });
            string unsigned = $"{head}.{claims}";
            try
            {
                using (var rsa = RSA.Create())
                {
                    rsa.ImportParameters(PrivateKeyReader.Read(privateKey));
                    return $"{unsigned}.{Base64Url(rsa.SignData(Encoding.ASCII.GetBytes(unsigned), HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1))}";
                }
            }
            catch (Exception e) when (e is FormatException || e is CryptographicException)
            {
                throw new AiException("서비스 계정 JSON의 개인키를 읽지 못했습니다. 키를 새로 만들어 보세요.");
            }
        }

        private static string Encode(JObject json) => Base64Url(Encoding.UTF8.GetBytes(json.ToString(Formatting.None)));

        private static string Base64Url(byte[] bytes) => Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');

        /// <summary>PEM(PKCS#8)에서 RSA 키를 꺼낸다. 유니티의 Mono에는 ImportPkcs8PrivateKey가 구현되어 있지 않다.</summary>
        private sealed class PrivateKeyReader
        {
            private const byte Integer = 0x02, OctetString = 0x04, Sequence = 0x30;
            private readonly byte[] _der;
            private int _at;

            private PrivateKeyReader(byte[] der)
            {
                _der = der;
            }

            /// <exception cref="FormatException">RSA 개인키가 아니다.</exception>
            public static RSAParameters Read(string pem)
            {
                var body = new StringBuilder();
                foreach (string line in pem.Split('\n'))
                    if (!line.StartsWith("-----", StringComparison.Ordinal)) body.Append(line.Trim());

                var outer = new PrivateKeyReader(new PrivateKeyReader(Convert.FromBase64String(body.ToString())).Next(Sequence));
                outer.Next(Integer);
                outer.Next(Sequence);
                var key = new PrivateKeyReader(new PrivateKeyReader(outer.Next(OctetString)).Next(Sequence));
                key.Next(Integer);
                byte[] modulus = key.Number(0);
                int size = modulus.Length, half = (size + 1) / 2;
                return new RSAParameters
                {
                    Modulus = modulus, Exponent = key.Number(0), D = key.Number(size),
                    P = key.Number(half), Q = key.Number(half), DP = key.Number(half), DQ = key.Number(half), InverseQ = key.Number(half),
                };
            }

            /// <summary>앞의 0을 떼고, RSAParameters가 바라는 길이까지 0을 채운다.</summary>
            private byte[] Number(int length)
            {
                byte[] value = Next(Integer);
                int start = 0;
                while (start < value.Length - 1 && value[start] == 0) start++;
                int used = value.Length - start;
                var number = new byte[Math.Max(length, used)];
                Array.Copy(value, start, number, number.Length - used, used);
                return number;
            }

            private byte[] Next(byte tag)
            {
                if (Byte() != tag) throw new FormatException();
                int length = Byte();
                if (length >= 0x80)
                {
                    int count = length & 0x7f;
                    if (count == 0 || count > 3) throw new FormatException();
                    for (length = 0; count > 0; count--) length = (length << 8) | Byte();
                }
                if (length > _der.Length - _at) throw new FormatException();
                var value = new byte[length];
                Array.Copy(_der, _at, value, 0, length);
                _at += length;
                return value;
            }

            private byte Byte() => _at < _der.Length ? _der[_at++] : throw new FormatException();
        }
    }
}
