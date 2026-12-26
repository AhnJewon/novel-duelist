using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace NovelDuelist.Data
{
    /// <summary>대전을 시작하거나 이어 갈 수 없다. 메시지는 화면에 그대로 보인다.</summary>
    public sealed class DuelException : Exception
    {
        public DuelException(string message, Exception inner = null) : base(message, inner)
        {
        }
    }

    /// <summary>
    /// 두 게임을 잇는 TCP 연결. 사이에 서버가 없어서 한쪽이 방을 열고 다른 쪽이 그 주소로 들어온다.
    /// 받은 글은 쌓아 두고 화면이 프레임마다 꺼내 간다.
    /// </summary>
    public sealed class DuelLink : IDisposable
    {
        public const int DefaultPort = 5174;

        /// <summary>카드나 규칙이 바뀌어 두 게임의 계산이 달라질 때마다 올린다.</summary>
        private const string Greeting = "novel-duelist 1";

        private const int MaxFrameBytes = 1024 * 1024;
        private const int HeaderBytes = 4;
        private static readonly TimeSpan GreetingLimit = TimeSpan.FromSeconds(5);
        private static readonly TimeSpan JoinLimit = TimeSpan.FromSeconds(10);
        private static readonly TimeSpan PulseEvery = TimeSpan.FromSeconds(5);
        private static readonly TimeSpan SilenceLimit = TimeSpan.FromSeconds(20);

        private readonly TcpClient _client;
        private readonly NetworkStream _stream;
        private readonly ConcurrentQueue<string> _received = new ConcurrentQueue<string>();
        private readonly object _sendLock = new object();
        private Task _sending = Task.CompletedTask;
        private Timer _pulse;
        private volatile bool _closed;

        private DuelLink(TcpClient client)
        {
            _client = client;
            _client.NoDelay = true;
            _stream = client.GetStream();
        }

        /// <summary>끊겼고, 남은 글도 다 읽었다.</summary>
        public bool IsClosed => _closed && _received.IsEmpty;

        // ── 연결 ─────────────────────────────────────────────────

        /// <summary>방을 열고 상대가 들어올 때까지 기다린다.</summary>
        public static async Task<DuelLink> Host(int port, CancellationToken cancel)
        {
            var listener = new TcpListener(IPAddress.Any, port);
            try
            {
                listener.Start(1);
            }
            catch (SocketException e)
            {
                throw new DuelException($"방을 열지 못했습니다. 다른 프로그램이 {port}번 포트를 쓰고 있을 수 있습니다.", e);
            }
            // 이 런타임의 Accept에는 취소가 없어서, 듣기를 멈춰서 깨운다.
            using (cancel.Register(listener.Stop))
            {
                try
                {
                    while (true)
                    {
                        var link = new DuelLink(await listener.AcceptTcpClientAsync().ConfigureAwait(false));
                        // 게임이 아닌 것이 문을 두드려도 방은 계속 열려 있어야 한다.
                        if (await link.Greet().ConfigureAwait(false) == Greeting) return link.Open();
                        link.Dispose();
                    }
                }
                catch (Exception) when (cancel.IsCancellationRequested)
                {
                    throw new OperationCanceledException(cancel);
                }
                catch (Exception e) when (IsNetworkFailure(e))
                {
                    throw new DuelException("방이 닫혔습니다. 네트워크를 확인하고 다시 열어 주세요.", e);
                }
                finally
                {
                    listener.Stop();
                }
            }
        }

        /// <param name="address">상대가 알려 준 주소. 포트를 적지 않으면 기본 포트를 쓴다.</param>
        public static async Task<DuelLink> Join(string address, CancellationToken cancel)
        {
            var (host, port) = ParseAddress(address);
            var client = new TcpClient();
            using (var limit = CancellationTokenSource.CreateLinkedTokenSource(cancel))
            {
                limit.CancelAfter(JoinLimit);
                using (limit.Token.Register(client.Dispose))
                {
                    try
                    {
                        await client.ConnectAsync(host, port).ConfigureAwait(false);
                        var link = new DuelLink(client);
                        string greeting = await link.Greet().ConfigureAwait(false);
                        limit.Token.ThrowIfCancellationRequested();
                        if (greeting == Greeting) return link.Open();
                        throw new DuelException(greeting == null
                            ? "그 주소는 이 게임의 방이 아니거나 이미 다른 사람이 들어갔습니다."
                            : "두 게임의 버전이 다릅니다. 같은 버전으로 맞춰 주세요.");
                    }
                    catch (DuelException)
                    {
                        client.Dispose();
                        throw;
                    }
                    catch (Exception e)
                    {
                        client.Dispose();
                        cancel.ThrowIfCancellationRequested();
                        throw new DuelException("방에 연결하지 못했습니다. 주소와 방화벽을 확인하고, 상대가 방을 열어 두었는지 물어보세요.", e);
                    }
                }
            }
        }

        private static (string Host, int Port) ParseAddress(string address)
        {
            string text = (address ?? "").Trim();
            int colon = text.LastIndexOf(':');
            string host = colon < 0 ? text : text.Substring(0, colon);
            int port = DefaultPort;
            bool readable = colon < 0 || int.TryParse(text.Substring(colon + 1), NumberStyles.None, CultureInfo.InvariantCulture, out port);
            if (host.Length == 0 || !readable || port < 1 || port > ushort.MaxValue)
                throw new DuelException("주소를 192.168.0.5 같은 모양으로 적어 주세요.");
            return (host, port);
        }

        /// <summary>상대에게 알려 줄 이 컴퓨터의 주소. 공유기에 이어진 것을 앞에 둔다.</summary>
        public static List<string> LocalAddresses() => NetworkInterface.GetAllNetworkInterfaces()
            .Where(n => n.OperationalStatus == OperationalStatus.Up && n.NetworkInterfaceType != NetworkInterfaceType.Loopback)
            .Select(n => n.GetIPProperties())
            .OrderByDescending(p => p.GatewayAddresses.Count > 0)
            .SelectMany(p => p.UnicastAddresses)
            .Where(a => a.Address.AddressFamily == AddressFamily.InterNetwork)
            .Select(a => a.Address.ToString()).Distinct().ToList();

        /// <summary>서로 이름표를 보인다. 상대가 제때 읽을 수 있는 말을 하지 않으면 null이다.</summary>
        private async Task<string> Greet()
        {
            using (var limit = new CancellationTokenSource(GreetingLimit))
            using (limit.Token.Register(_client.Dispose))
            {
                try
                {
                    Send(Greeting);
                    return await ReadFrame(Greeting.Length * 2).ConfigureAwait(false);
                }
                catch (Exception e) when (IsNetworkFailure(e))
                {
                    return null;
                }
            }
        }

        private DuelLink Open()
        {
            _ = Listen();
            _pulse = new Timer(_ => Send(""), null, PulseEvery, PulseEvery);
            return this;
        }

        // ── 주고받기 ─────────────────────────────────────────────

        public bool TryReceive(out string text) => _received.TryDequeue(out text);

        /// <summary>순서를 지켜 보낸다. 화면이 멈추지 않도록 끝나기를 기다리지 않는다. 빈 글은 살아 있다는 신호다.</summary>
        public void Send(string text)
        {
            byte[] body = Encoding.UTF8.GetBytes(text);
            byte[] frame = new byte[HeaderBytes + body.Length];
            for (int i = 0; i < HeaderBytes; i++) frame[i] = (byte)(body.Length >> (8 * i));
            body.CopyTo(frame, HeaderBytes);
            lock (_sendLock) _sending = SendAfter(_sending, frame);
        }

        private async Task SendAfter(Task previous, byte[] frame)
        {
            await previous.ConfigureAwait(false);
            if (_closed) return;
            try
            {
                await _stream.WriteAsync(frame, 0, frame.Length).ConfigureAwait(false);
            }
            catch (Exception e) when (IsNetworkFailure(e))
            {
                _closed = true;
            }
        }

        private async Task Listen()
        {
            // 랜선이 뽑히면 끊겼다는 소식조차 오지 않는다. 신호가 한동안 없으면 직접 끊는다.
            using (var silence = new Timer(_ => _client.Dispose()))
            {
                try
                {
                    while (true)
                    {
                        silence.Change(SilenceLimit, Timeout.InfiniteTimeSpan);
                        string text = await ReadFrame(MaxFrameBytes).ConfigureAwait(false);
                        if (text == null) break;
                        if (text.Length > 0) _received.Enqueue(text);
                    }
                }
                catch (Exception e) when (IsNetworkFailure(e))
                {
                }
                _closed = true;
            }
        }

        /// <summary>상대가 연결을 닫았거나 터무니없는 길이를 말하면 null이다.</summary>
        private async Task<string> ReadFrame(int maxBytes)
        {
            var header = await ReadBytes(HeaderBytes).ConfigureAwait(false);
            if (header == null) return null;
            int length = header[0] | header[1] << 8 | header[2] << 16 | header[3] << 24;
            if (length < 0 || length > maxBytes) return null;
            var body = await ReadBytes(length).ConfigureAwait(false);
            return body == null ? null : Encoding.UTF8.GetString(body);
        }

        private async Task<byte[]> ReadBytes(int count)
        {
            var bytes = new byte[count];
            for (int read = 0; read < count;)
            {
                int got = await _stream.ReadAsync(bytes, read, count - read).ConfigureAwait(false);
                if (got == 0) return null;
                read += got;
            }
            return bytes;
        }

        private static bool IsNetworkFailure(Exception e) =>
            e is IOException || e is SocketException || e is ObjectDisposedException || e is InvalidOperationException;

        /// <summary>마지막으로 보낸 글(항복 등)이 나갈 틈을 주고 닫는다.</summary>
        public void Dispose()
        {
            _pulse?.Dispose();
            Task sending;
            lock (_sendLock) sending = _sending;
            Task.WhenAny(sending, Task.Delay(1000)).ContinueWith(_ =>
            {
                _closed = true;
                _client.Dispose();
            }, TaskScheduler.Default);
        }
    }
}
