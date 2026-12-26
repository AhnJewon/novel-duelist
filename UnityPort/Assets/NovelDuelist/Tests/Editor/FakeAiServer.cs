using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;

namespace NovelDuelist.Tests
{
    /// <summary>정해 둔 답을 차례로 돌려주는 서버. 테스트가 진짜 AI를 부르면 요금이 든다.</summary>
    internal sealed class FakeAiServer : HttpMessageHandler
    {
        private readonly Queue<(HttpStatusCode Status, byte[] Body)> _answers = new Queue<(HttpStatusCode, byte[])>();

        public readonly List<HttpRequestMessage> Requests = new List<HttpRequestMessage>();
        public readonly List<string> Bodies = new List<string>();

        public JObject LastBody => JObject.Parse(Bodies[Bodies.Count - 1]);
        public HttpRequestMessage LastRequest => Requests[Requests.Count - 1];

        public FakeAiServer Answer(string body, int status = 200) => Answer(Encoding.UTF8.GetBytes(body), status);

        public FakeAiServer Answer(byte[] body, int status = 200)
        {
            _answers.Enqueue(((HttpStatusCode)status, body));
            return this;
        }

        public FakeAiServer AnswerAsOllama(string content, string reason = "stop") =>
            Answer(new JObject { ["message"] = new JObject { ["content"] = content }, ["done_reason"] = reason }.ToString());

        public static byte[] Zip(byte[] file)
        {
            using (var memory = new MemoryStream())
            {
                using (var archive = new ZipArchive(memory, ZipArchiveMode.Create, true))
                using (var entry = archive.CreateEntry("image_0.png").Open())
                    entry.Write(file, 0, file.Length);
                return memory.ToArray();
            }
        }

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancel)
        {
            Requests.Add(request);
            Bodies.Add(request.Content == null ? "" : await request.Content.ReadAsStringAsync());
            if (_answers.Count == 0) throw new HttpRequestException("연결 거부");
            var (status, body) = _answers.Dequeue();
            return new HttpResponseMessage(status) { Content = new ByteArrayContent(body) };
        }
    }
}
