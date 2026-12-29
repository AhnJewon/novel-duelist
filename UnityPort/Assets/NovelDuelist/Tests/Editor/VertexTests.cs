using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using NovelDuelist.Core;
using NovelDuelist.Data;
using Newtonsoft.Json.Linq;
using NUnit.Framework;

namespace NovelDuelist.Tests
{
    public class VertexTests
    {
        private const string Token = "{\"access_token\":\"short-lived\",\"expires_in\":3600}";
        private const string Card = "{\"candidates\":[{\"finishReason\":\"STOP\",\"content\":{\"parts\":[{\"text\":\"{}\"}]}}]}";
        private FakeAiServer _server;
        private RSA _rsa;
        private string _account;

        [OneTimeSetUp]
        public void MakeKey()
        {
            _rsa = RSA.Create();
            _rsa.KeySize = 2048;
            _account = new JObject
            {
                ["project_id"] = "my-project", ["client_email"] = "bot@my-project.iam.gserviceaccount.com",
                ["private_key"] = Pem(_rsa.ExportParameters(true)), ["token_uri"] = "https://oauth2.googleapis.com/token",
            }.ToString();
        }

        [OneTimeTearDown]
        public void DropKey() => _rsa.Dispose();

        [SetUp]
        public void SetUp() => _server = new FakeAiServer();

        private static LlmTarget Target(string key, string url = null)
        {
            var settings = new AiSettings { Provider = LlmProvider.Vertex };
            settings.Account.ApiKey = key;
            settings.Account.Url = url;
            return settings.Target();
        }

        private LlmClient Client() => new LlmClient(new HttpClient(_server));

        private static LlmAnswer Ask(LlmClient client, LlmTarget target) =>
            client.Ask(target, "규칙", "질문", CancellationToken.None).GetAwaiter().GetResult();

        [Test]
        public void A_service_account_is_traded_for_a_token_that_is_used_again()
        {
            _server.Answer(Token).Answer(Card).Answer(Card);
            var client = Client();
            Assert.AreEqual("{}", Ask(client, Target(_account)).Text);
            Ask(client, Target(_account));

            Assert.AreEqual(3, _server.Requests.Count);
            Assert.AreEqual("https://oauth2.googleapis.com/token", _server.Requests[0].RequestUri.ToString());
            Assert.AreEqual("https://aiplatform.googleapis.com/v1/projects/my-project/locations/global/publishers/google/models/gemini-3.8-flash:generateContent",
                _server.LastRequest.RequestUri.ToString());
            Assert.AreEqual("Bearer short-lived", _server.LastRequest.Headers.Authorization.ToString());

            string jwt = Uri.UnescapeDataString(_server.Bodies[0].Split('&').Single(p => p.StartsWith("assertion=")).Substring("assertion=".Length));
            var parts = jwt.Split('.');
            Assert.IsTrue(_rsa.VerifyData(Encoding.ASCII.GetBytes(parts[0] + "." + parts[1]), Decode(parts[2]), HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1));
            var claims = JObject.Parse(Encoding.UTF8.GetString(Decode(parts[1])));
            Assert.AreEqual("bot@my-project.iam.gserviceaccount.com", (string)claims["iss"]);
            Assert.AreEqual("https://oauth2.googleapis.com/token", (string)claims["aud"]);
            Assert.AreEqual(3600, (long)claims["exp"] - (long)claims["iat"]);
        }

        [Test]
        public void An_old_token_is_replaced_before_it_ends()
        {
            var now = DateTimeOffset.UtcNow;
            var auth = new GcpAuth(new HttpClient(_server), () => now);
            string Resolve() => auth.Resolve(Target(_account), CancellationToken.None).GetAwaiter().GetResult().ApiKey;
            _server.Answer(Token).Answer(Token.Replace("short-lived", "next"));
            Assert.AreEqual("short-lived", Resolve());
            now = now.AddMinutes(57);
            Assert.AreEqual("short-lived", Resolve());
            now = now.AddMinutes(2);
            Assert.AreEqual("next", Resolve());
        }

        [Test]
        public void The_key_can_be_the_path_of_the_file()
        {
            string file = Path.Combine(Path.GetTempPath(), "nd-account-" + Guid.NewGuid() + ".json");
            try
            {
                File.WriteAllText(file, _account);
                _server.Answer(Token).Answer(Card);
                // 윈도우의 "경로로 복사"는 따옴표를 붙인다.
                Ask(Client(), Target($"\"{file}\""));
                StringAssert.Contains("/projects/my-project/", _server.LastRequest.RequestUri.ToString());
            }
            finally
            {
                File.Delete(file);
            }
            StringAssert.Contains("열지 못했습니다", Assert.Throws<AiException>(() => Ask(Client(), Target(file))).Message);
        }

        [Test]
        public void An_access_token_needs_the_project_in_the_address()
        {
            StringAssert.Contains("PROJECT", Assert.Throws<AiException>(() => Ask(Client(), Target("ya29.token"))).Message);
            Assert.IsEmpty(_server.Requests);
            _server.Answer(Card);
            Ask(Client(), Target("ya29.token", "https://aiplatform.googleapis.com/v1/projects/mine/locations/global/publishers/google"));
            Assert.AreEqual("Bearer ya29.token", _server.LastRequest.Headers.Authorization.ToString());
        }

        [Test]
        public void New_models_are_tried_once_more_on_the_beta_address()
        {
            _server.Answer(Token).Answer("{}", 404).Answer(Card);
            Assert.AreEqual("{}", Ask(Client(), Target(_account)).Text);
            StringAssert.Contains("/v1beta1/projects/my-project/", _server.LastRequest.RequestUri.ToString());
        }

        [Test]
        public void Models_come_from_every_page_of_the_public_list()
        {
            _server.Answer(Token)
                .Answer("{\"publisherModels\":[{\"name\":\"publishers/google/models/gemini-b\"},{\"name\":\"publishers/google/models/imagen\"}],\"nextPageToken\":\"a/b\"}")
                .Answer("{\"publisherModels\":[{\"name\":\"publishers/google/models/gemini-a\"}]}");
            var models = Client().ListModels(Target(_account), CancellationToken.None).GetAwaiter().GetResult();
            CollectionAssert.AreEqual(new[] { "gemini-a", "gemini-b" }, models);
            Assert.AreEqual("https://aiplatform.googleapis.com/v1beta1/publishers/google/models?pageToken=a%2Fb", _server.LastRequest.RequestUri.AbsoluteUri);
        }

        [Test]
        public void Broken_accounts_are_explained_without_showing_the_key()
        {
            foreach (string account in new[]
            {
                "{ \"private_key\": \"비밀", "{ \"client_email\": \"a\" }", "{ \"project_id\": \"p\", \"client_email\": \"a\", \"private_key\": \"비밀\" }",
                "{ \"project_id\": \"p\", \"client_email\": \"a\", \"private_key\": \"MAA=\" }",
            })
                StringAssert.DoesNotContain("비밀", Assert.Throws<AiException>(() => Ask(Client(), Target(account))).ToString());
            Assert.IsEmpty(_server.Requests);

            _server.Answer("{\"error\":\"invalid_grant\",\"error_description\":\"Invalid JWT Signature.\"}", 400);
            StringAssert.Contains("Invalid JWT Signature.", Assert.Throws<AiException>(() => Ask(Client(), Target(_account))).Message);
        }

        // ── 레퍼런스 그림 ────────────────────────────────────────

        private JToken Draw(ArtReference reference, string model = null)
        {
            _server.Answer(FakeAiServer.Zip(new byte[] { 1 }));
            var settings = new AiSettings { NovelAiKey = "key", NovelAiModel = model };
            new NovelAiClient(new HttpClient(_server)).Draw(settings, "1girl", ArtPrompt.Negative, 7, CancellationToken.None, reference).GetAwaiter().GetResult();
            return _server.LastBody["parameters"];
        }

        [Test]
        public void A_reference_is_sent_only_when_it_is_given()
        {
            StringAssert.DoesNotContain("director_reference", Draw(null).ToString());

            var parameters = Draw(new ArtReference { Image = new byte[] { 1, 2, 3 }, Kind = "style", Strength = 0.7f, Fidelity = 0.9f });
            Assert.AreEqual("AQID", (string)parameters.SelectToken("director_reference_images[0]"));
            Assert.AreEqual("style", (string)parameters.SelectToken("director_reference_descriptions[0].caption.base_caption"));
            Assert.AreEqual(0.7, (double)parameters.SelectToken("director_reference_strength_values[0]"), 1e-9);
            Assert.AreEqual(0.1, (double)parameters.SelectToken("director_reference_secondary_strength_values[0]"), 1e-9);
            Assert.AreEqual(1, (int)parameters.SelectToken("director_reference_information_extracted[0]"));
        }

        [Test]
        public void A_model_without_references_is_refused_before_it_costs_anything()
        {
            foreach (string model in new[] { "nai-diffusion-4-full", "nai-diffusion-5-full-medium" })
                StringAssert.Contains("레퍼런스", Assert.Throws<AiException>(() => Draw(new ArtReference { Image = new byte[1] }, model)).Message);
            Assert.Throws<AiException>(() => Draw(new ArtReference { Image = new byte[1], Kind = ArtReference.Outfit }));
            Assert.IsEmpty(_server.Requests);
        }

        private const string Five = "nai-diffusion-5-full";

        [TestCase(ArtReference.Character, false, "character")]
        [TestCase(ArtReference.Character, true, "character_mainoutfit")]
        [TestCase(ArtReference.CharacterAndStyle, true, "character&style")]
        [TestCase(ArtReference.CharacterAndStyle, false, "character&style_anyoutfit")]
        [TestCase(ArtReference.Style, true, "style")]
        [TestCase(ArtReference.Outfit, false, "costume")]
        public void Five_puts_the_outfit_in_the_name_and_has_no_fidelity(string kind, bool sameOutfit, string sent)
        {
            var parameters = Draw(new ArtReference { Image = new byte[1], Kind = kind, SameOutfit = sameOutfit, Strength = 3.5f, Fidelity = 0.2f }, Five);
            Assert.AreEqual(sent, (string)parameters.SelectToken("director_reference_descriptions[0].caption.base_caption"));
            Assert.AreEqual(3.5, (double)parameters.SelectToken("director_reference_strength_values[0]"), 1e-9);
            Assert.AreEqual(0, (double)parameters.SelectToken("director_reference_secondary_strength_values[0]"), 1e-9);
            Assert.AreEqual(4, (int)parameters["params_version"]);
        }

        [Test]
        public void What_only_five_has_does_not_reach_four_and_a_half()
        {
            var parameters = Draw(new ArtReference { Image = new byte[1], SameOutfit = true, Strength = 3.5f });
            Assert.AreEqual("character", (string)parameters.SelectToken("director_reference_descriptions[0].caption.base_caption"));
            Assert.AreEqual(1, (double)parameters.SelectToken("director_reference_strength_values[0]"), 1e-9);
            Assert.AreEqual(3, (int)parameters["params_version"]);
        }

        [TestCase(null, 640, 640, 1472, 1472)]
        [TestCase(null, 512, 768, 1024, 1536)]
        [TestCase(null, 1216, 832, 1536, 1024)]
        [TestCase(Five, 640, 640, 1024, 1024)]
        [TestCase(Five, 832, 1216, 832, 1216)]
        [TestCase(Five, 100, 5000, 256, 4096)]
        public void The_canvas_follows_the_model_and_the_shape_of_the_picture(string model, int width, int height, int canvasWidth, int canvasHeight) =>
            Assert.AreEqual((canvasWidth, canvasHeight, model == Five), ArtReference.CanvasFor(new AiSettings { NovelAiModel = model }, width, height));

        // ── 시험용 키 ────────────────────────────────────────────

        private static byte[] Decode(string text) =>
            Convert.FromBase64String(text.Replace('-', '+').Replace('_', '/') + new string('=', (4 - text.Length % 4) % 4));

        /// <summary>구글이 주는 것과 같은 모양의 개인키. 유니티에는 ExportPkcs8PrivateKey가 없다.</summary>
        private static string Pem(RSAParameters key)
        {
            byte[] Part(byte tag, params byte[][] inside)
            {
                byte[] body = inside.SelectMany(b => b).ToArray();
                var bytes = new List<byte> { tag };
                if (body.Length < 0x80) bytes.Add((byte)body.Length);
                else if (body.Length < 0x100) bytes.AddRange(new byte[] { 0x81, (byte)body.Length });
                else bytes.AddRange(new byte[] { 0x82, (byte)(body.Length >> 8), (byte)body.Length });
                bytes.AddRange(body);
                return bytes.ToArray();
            }
            byte[] Number(byte[] value)
            {
                byte[] digits = value.SkipWhile(b => b == 0).ToArray();
                return Part(0x02, digits.Length == 0 || digits[0] >= 0x80 ? new byte[] { 0 } : new byte[0], digits);
            }
            byte[] rsa = Part(0x30, Number(new byte[] { 0 }), Number(key.Modulus), Number(key.Exponent), Number(key.D),
                Number(key.P), Number(key.Q), Number(key.DP), Number(key.DQ), Number(key.InverseQ));
            byte[] algorithm = Part(0x30, new byte[] { 0x06, 0x09, 0x2A, 0x86, 0x48, 0x86, 0xF7, 0x0D, 0x01, 0x01, 0x01, 0x05, 0x00 });
            string text = Convert.ToBase64String(Part(0x30, Number(new byte[] { 0 }), algorithm, Part(0x04, rsa)), Base64FormattingOptions.InsertLineBreaks);
            return $"-----BEGIN PRIVATE KEY-----\n{text.Replace("\r", "")}\n-----END PRIVATE KEY-----\n";
        }
    }
}
