using System;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Threading;
using NovelDuelist.Core;
using NovelDuelist.Data;
using NUnit.Framework;

namespace NovelDuelist.Tests
{
    public class AiClientTests
    {
        private const string Key = "test-key";
        private FakeAiServer _server;

        [SetUp]
        public void SetUp() => _server = new FakeAiServer();

        private static LlmTarget Target(string provider, string model = null)
        {
            var settings = new AiSettings { Provider = provider };
            settings.Account.ApiKey = Key;
            settings.Account.Model = model;
            return settings.Target();
        }

        private LlmAnswer Ask(LlmTarget target) =>
            new LlmClient(new HttpClient(_server)).Ask(target, "규칙", "질문", CancellationToken.None).GetAwaiter().GetResult();

        private AiException AskFails(LlmTarget target) => Assert.Throws<AiException>(() => Ask(target));

        [Test]
        public void Ollama_asks_for_json_and_reports_a_cut_answer()
        {
            _server.AnswerAsOllama("{\"name\":", "length");
            var answer = Ask(Target(LlmProvider.Ollama));
            Assert.IsTrue(answer.Truncated);
            Assert.AreEqual("http://127.0.0.1:11434/api/chat", _server.LastRequest.RequestUri.ToString());
            Assert.AreEqual("json", (string)_server.LastBody["format"]);
            Assert.AreEqual(false, (bool)_server.LastBody["think"]);
        }

        [Test]
        public void Ollama_retries_without_the_format_when_the_server_breaks()
        {
            _server.Answer("{\"error\":\"grammar\"}", 500).AnswerAsOllama("{}");
            Assert.AreEqual("{}", Ask(Target(LlmProvider.Ollama, "llama3:8b")).Text);
            Assert.IsNull(_server.LastBody["format"]);
            Assert.IsNull(_server.LastBody["think"]);
        }

        [Test]
        public void OpenAi_style_answers_are_read()
        {
            _server.Answer("{\"choices\":[{\"finish_reason\":\"stop\",\"message\":{\"content\":\"{}\"}}]}");
            Assert.AreEqual("{}", Ask(Target(LlmProvider.OpenAi)).Text);
            Assert.AreEqual("Bearer " + Key, _server.LastRequest.Headers.Authorization.ToString());
        }

        [Test]
        public void LmStudio_needs_a_chosen_model_but_no_key()
        {
            var settings = new AiSettings { Provider = LlmProvider.LmStudio };
            StringAssert.Contains("골라 주세요", AskFails(settings.Target()).Message);
            Assert.IsEmpty(_server.Requests);

            settings.Account.Model = "qwen/qwen3.5-4b";
            _server.Answer("{\"choices\":[{\"finish_reason\":\"stop\",\"message\":{\"content\":\"{}\",\"reasoning_content\":\"음\"}}]}");
            Assert.AreEqual("{}", Ask(settings.Target()).Text);
            Assert.AreEqual("http://127.0.0.1:1234/v1/chat/completions", _server.LastRequest.RequestUri.ToString());
            Assert.IsNull(_server.LastRequest.Headers.Authorization);
            Assert.IsNull(_server.LastBody["response_format"]);

            _server.Answer("{\"choices\":[{\"finish_reason\":\"length\",\"message\":{\"content\":\"\"}}]}");
            StringAssert.Contains("컨텍스트", AskFails(Target(LlmProvider.LmStudio, "m")).Message);
            Assert.AreEqual("Bearer " + Key, _server.LastRequest.Headers.Authorization.ToString());
        }

        [Test]
        public void LlamaCpp_asks_for_json_without_thinking()
        {
            _server.Answer("{\"choices\":[{\"finish_reason\":\"stop\",\"message\":{\"content\":\"{}\"}}]}");
            var settings = new AiSettings { Provider = LlmProvider.LlamaCpp };
            settings.Account.Model = "gemma-4-31B-it-Q4_K_M.gguf";
            Assert.IsTrue(settings.Target().IsLarge);
            Assert.AreEqual("{}", Ask(settings.Target()).Text);
            Assert.AreEqual("http://127.0.0.1:8080/v1/chat/completions", _server.LastRequest.RequestUri.ToString());
            Assert.IsNull(_server.LastRequest.Headers.Authorization);
            Assert.AreEqual("json_object", (string)_server.LastBody.SelectToken("response_format.type"));
            Assert.AreEqual(false, (bool)_server.LastBody.SelectToken("chat_template_kwargs.enable_thinking"));
        }

        [Test]
        public void Gemini_answers_leave_out_the_thoughts()
        {
            _server.Answer("{\"candidates\":[{\"finishReason\":\"STOP\",\"content\":{\"parts\":[{\"text\":\"음\",\"thought\":true},{\"text\":\"{}\"}]}}]}");
            Assert.AreEqual("{}", Ask(Target(LlmProvider.Gemini)).Text);
            Assert.AreEqual(Key, _server.LastRequest.Headers.GetValues("x-goog-api-key").Single());
        }

        [Test]
        public void Anthropic_answers_leave_out_the_thoughts_and_send_no_sampling_options()
        {
            _server.Answer("{\"stop_reason\":\"end_turn\",\"content\":[{\"type\":\"thinking\",\"thinking\":\"음\"},{\"type\":\"text\",\"text\":\"{}\"}]}");
            Assert.AreEqual("{}", Ask(Target(LlmProvider.Anthropic)).Text);
            Assert.AreEqual(Key, _server.LastRequest.Headers.GetValues("x-api-key").Single());
            Assert.IsNull(_server.LastBody["temperature"]);
        }

        [Test]
        public void A_refusal_is_told_apart_from_an_empty_answer()
        {
            _server.Answer("{\"stop_reason\":\"refusal\",\"content\":[]}");
            StringAssert.Contains("답하지 않기로", AskFails(Target(LlmProvider.Anthropic)).Message);
            _server.Answer("{\"stop_reason\":\"end_turn\",\"content\":[]}");
            StringAssert.Contains("빈 답", AskFails(Target(LlmProvider.Anthropic)).Message);
        }

        [Test]
        public void Failures_are_explained_and_never_show_the_key()
        {
            _server.Answer("{\"error\":{\"message\":\"no such model\"}}", 404);
            var missing = AskFails(Target(LlmProvider.OpenAi));
            StringAssert.Contains("no such model", missing.Message);
            Assert.AreEqual(404, missing.Status);
            StringAssert.Contains("네트워크를 확인", AskFails(Target(LlmProvider.OpenAi)).Message);
            StringAssert.Contains("켜져 있는지", AskFails(Target(LlmProvider.Ollama)).Message);
            StringAssert.Contains("켜져 있는지", AskFails(Target(LlmProvider.LmStudio, "m")).Message);
            foreach (var provider in LlmProvider.All)
            {
                _server.Answer("{}", 401);
                StringAssert.DoesNotContain(Key, AskFails(Target(provider.Key, "m")).ToString());
                StringAssert.DoesNotContain(Key, _server.LastRequest.RequestUri.ToString());
            }
        }

        [Test]
        public void A_cloud_provider_without_a_key_is_never_called()
        {
            var target = new AiSettings { Provider = LlmProvider.OpenAi }.Target();
            StringAssert.Contains("키가 없습니다", AskFails(target).Message);
            Assert.IsEmpty(_server.Requests);
        }

        [Test]
        public void Model_lists_drop_the_provider_prefix()
        {
            _server.Answer("{\"models\":[{\"name\":\"models/b\"},{\"name\":\"models/a\"}]}");
            var models = new LlmClient(new HttpClient(_server)).ListModels(Target(LlmProvider.Gemini), CancellationToken.None).GetAwaiter().GetResult();
            CollectionAssert.AreEqual(new[] { "a", "b" }, models);
        }

        [Test]
        public void Model_lists_leave_out_models_that_cannot_plan()
        {
            _server.Answer("{\"data\":[{\"id\":\"bge-m3\"},{\"id\":\"text-embedding-nomic\"},{\"id\":\"tipo\"},{\"id\":\"qwen/qwen3.5-4b\"}]}");
            var models = new LlmClient(new HttpClient(_server)).ListModels(Target(LlmProvider.LmStudio), CancellationToken.None).GetAwaiter().GetResult();
            CollectionAssert.AreEqual(new[] { "qwen/qwen3.5-4b" }, models);
        }

        [TestCase(LlmProvider.Ollama, "qwen3.5:4b", false)]
        [TestCase(LlmProvider.Ollama, "gemma4:31b", true)]
        [TestCase(LlmProvider.OpenAi, "gpt-6-luna", true)]
        public void Model_size_is_read_from_the_name(string provider, string model, bool large) =>
            Assert.AreEqual(large, Target(provider, model).IsLarge);

        [Test]
        public void NovelAi_pictures_come_out_of_the_zip_and_stay_within_the_free_size()
        {
            var picture = new byte[] { 1, 2, 3 };
            foreach (var size in ArtSizes.All)
            {
                _server.Answer(FakeAiServer.Zip(picture));
                var settings = new AiSettings { NovelAiKey = Key, ArtSize = size.Key };
                var drawn = new NovelAiClient(new HttpClient(_server)).Draw(settings, "1girl", ArtPrompt.Negative, 7, CancellationToken.None);
                CollectionAssert.AreEqual(picture, drawn.GetAwaiter().GetResult());
                var parameters = _server.LastBody["parameters"];
                Assert.LessOrEqual((int)parameters["width"] * (int)parameters["height"], 1024 * 1024);
                Assert.LessOrEqual((int)parameters["steps"], 28);
                Assert.AreEqual(1, (int)parameters["n_samples"]);
                Assert.AreEqual("1girl", (string)parameters.SelectToken("v4_prompt.caption.base_caption"));
            }
        }

        [Test]
        public void Settings_survive_a_restart_and_keep_each_providers_values()
        {
            string folder = Path.Combine(Path.GetTempPath(), "nd-settings-" + Guid.NewGuid());
            try
            {
                var store = new AiSettingsStore(folder);
                Assert.AreEqual(LlmProvider.Ollama, store.Load().Provider);
                var settings = new AiSettings { Provider = LlmProvider.OpenAi };
                settings.Account.Model = "mine";
                settings.Provider = LlmProvider.Gemini;
                store.Save(settings);
                store.Save(settings);
                var loaded = store.Load();
                Assert.AreEqual(LlmProvider.Gemini, loaded.Provider);
                loaded.Provider = LlmProvider.OpenAi;
                Assert.AreEqual("mine", loaded.Target().Model);
                File.WriteAllText(Path.Combine(folder, "ai-settings.json"), "{ 깨짐");
                Assert.AreEqual(LlmProvider.Ollama, store.Load().Provider);
            }
            finally
            {
                Directory.Delete(folder, true);
            }
        }
    }
}
