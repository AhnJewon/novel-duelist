using System;
using System.Linq;
using NovelDuelist.Core;

namespace NovelDuelist.Data
{
    /// <summary>
    /// 대전 한 판. 덱을 바꿔 보고 같은 시드로 판을 만든 뒤, 서로의 행동만 주고받는다 (원본 pvp-session.js).
    /// 두 게임이 똑같은 판을 돌리므로, 행동마다 판의 지문을 함께 보내 갈라지지 않았는지 확인한다.
    /// </summary>
    public sealed class DuelMatch : IDisposable
    {
        private sealed class Message
        {
            /// <summary>대전을 시작할 때 한 번 보내는 내 이름과 덱.</summary>
            public Duelist Duelist;

            /// <summary>방을 연 쪽이 정한 시드.</summary>
            public uint Seed;

            /// <summary>플레이버 팩까지 반영한 상태이상 규칙의 지문. 팩의 내용은 상대에게 보내지 않는다.</summary>
            public string Rules;

            public BattleAction Action;

            /// <summary>그 행동을 한 뒤의 지문.</summary>
            public string Digest;
        }

        private readonly DuelLink _link;
        private readonly SideKey _seat;
        private readonly string _myIntroduction;

        /// <summary>상대의 덱이 오기 전에는 null이다.</summary>
        public BattleEngine Battle { get; private set; }

        /// <summary>대전을 이어 갈 수 없는 이유. 문제가 없으면 null이다.</summary>
        public string Problem { get; private set; }

        /// <param name="seed">방을 연 쪽의 값만 쓴다.</param>
        public DuelMatch(DuelLink link, bool isHost, Duelist me, uint seed)
        {
            _link = link;
            _seat = isHost ? SideKey.Player : SideKey.Boss;
            _myIntroduction = CardJson.Write(new Message { Duelist = me, Seed = seed, Rules = RulesDigest() });
            link.Send(_myIntroduction);
        }

        internal static string RulesDigest() => BattleState.Hash(
            CardJson.Write(StatusCatalog.All.OrderBy(s => s.Type, StringComparer.Ordinal))
            + CardJson.Write(StatusCycle.All.OrderBy(c => c.Key, StringComparer.Ordinal)));

        /// <summary>내 행동을 판에 적용하고 상대에게 알린다. 규칙에 어긋나면 false이고 아무것도 보내지 않는다.</summary>
        public bool Do(BattleAction action)
        {
            if (Battle == null || Problem != null || !Battle.Apply(_seat, action)) return false;
            _link.Send(CardJson.Write(new Message { Action = action, Digest = BattleState.Digest(Battle) }));
            return true;
        }

        /// <summary>도착한 것을 하나 처리한다. 화면을 다시 그려야 하면 true다.</summary>
        public bool Update()
        {
            if (Problem != null) return false;
            if (!_link.TryReceive(out string text))
            {
                if (!_link.IsClosed || (Battle != null && Battle.IsOver)) return false;
                return Fail("상대와 연결이 끊겼습니다.");
            }
            try
            {
                var message = CardJson.Parse<Message>(text);
                if (message?.Duelist != null && Battle == null) Start(message);
                else if (message?.Action != null && Battle != null) Replay(message);
                else return Fail("상대가 알 수 없는 말을 보냈습니다.");
                return true;
            }
            catch (FormatException e)
            {
                return Fail($"대전을 시작할 수 없습니다. {e.Message}");
            }
            catch (Exception e)
            {
                // 고친 게임이 보낸 덱은 어떤 모양이든 될 수 있다. 내 게임까지 멈추게 두지 않는다.
                return Fail($"상대가 보낸 내용을 처리하지 못했습니다. ({e.Message})");
            }
        }

        private void Start(Message theirs)
        {
            // 내 덱도 보낸 글에서 다시 읽는다. 두 게임이 똑같은 글에서 출발해야 똑같은 판이 된다.
            var mine = CardJson.Parse<Message>(_myIntroduction);
            if (mine.Rules != theirs.Rules)
            {
                Fail("두 사람의 플레이버 팩이 달라 대전할 수 없습니다. 같은 팩을 함께 켜거나 둘 다 꺼 주세요.");
                return;
            }
            var (host, guest) = _seat == SideKey.Player ? (mine, theirs) : (theirs, mine);
            Battle = new BattleEngine(host.Duelist.Admit("host"), guest.Duelist.Admit("guest"), host.Seed, _seat);
        }

        private void Replay(Message message)
        {
            // 항복은 상대 차례에도 할 수 있어서, 내 마지막 행동과 엇갈려 도착할 수 있다.
            if (Battle.IsOver) return;
            var actor = _seat == SideKey.Player ? SideKey.Boss : SideKey.Player;
            bool applied = Battle.Apply(actor, message.Action);
            if (!applied || (message.Action.Kind != ActionKind.Surrender && message.Digest != BattleState.Digest(Battle)))
                Fail("두 게임의 판이 서로 달라져 대전을 멈췄습니다. 같은 버전인지 확인해 주세요.");
        }

        private bool Fail(string problem)
        {
            Problem = problem;
            _link.Dispose();
            return true;
        }

        public void Dispose() => _link.Dispose();
    }
}
