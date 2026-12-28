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

        /// <summary>요청이 겹쳐 오는 테스트에서 주소를 보고 답을 고른다. null을 돌려주면 연결이 끊긴 것으로 친다.</summary>
        public Func<string, string, CancellationToken, Task<byte[]>> Route;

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
            string sent = request.Content == null ? "" : await request.Content.ReadAsStringAsync();
            lock (Requests)
            {
                Requests.Add(request);
                Bodies.Add(sent);
            }
            if (Route != null)
            {
                byte[] routed = await Route(request.RequestUri.ToString(), sent, cancel) ?? throw new HttpRequestException("연결 거부");
                return new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent(routed) };
            }
            if (_answers.Count == 0) throw new HttpRequestException("연결 거부");
            var (status, body) = _answers.Dequeue();
            return new HttpResponseMessage(status) { Content = new ByteArrayContent(body) };
        }
    }
}
