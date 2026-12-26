using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using NovelDuelist.Core;
using NovelDuelist.Data;
using UnityEngine;
using UnityEngine.UIElements;

namespace NovelDuelist.UI
{
    /// <summary>방을 열거나 찾아가서 상대와 만나는 창. 덱까지 주고받으면 대전을 넘겨준다.</summary>
    internal sealed class DuelLobby
    {
        private const string NameKey = "duelist-name";

        private readonly VisualElement _root;
        private readonly CardCollection _collection;
        private readonly Action<DuelMatch> _onStart;
        private readonly TextField _name;
        private readonly TextField _address;
        private readonly Button _hostButton;
        private readonly Button _joinButton;
        private readonly Label _status;
        private CancellationTokenSource _work;

        public DuelLobby(VisualElement root, CardCollection collection, Action<DuelMatch> onStart)
        {
            _root = root;
            _collection = collection;
            _onStart = onStart;
            _name = root.Q<TextField>("duelName");
            _address = root.Q<TextField>("duelAddress");
            _hostButton = root.Q<Button>("hostDuelButton");
            _joinButton = root.Q<Button>("joinDuelButton");
            _status = root.Q<Label>("duelStatus");

            _name.maxLength = Duelist.MaxNameLength;
            _name.value = PlayerPrefs.GetString(NameKey, "");
            _hostButton.clicked += () => Meet(isHost: true);
            _joinButton.clicked += () => Meet(isHost: false);
            root.Q<Button>("closeDuelButton").clicked += Close;
        }

        public void Open()
        {
            _status.text = _collection.Deck.Count < Duelist.MinDeckSize
                ? $"대전에는 {Duelist.MinDeckSize}장 이상의 덱이 필요합니다. 먼저 덱을 편성하세요."
                : "";
            SetBusy(false);
            _root.RemoveFromClassList("hidden");
        }

        /// <summary>기다리던 방도 함께 닫는다.</summary>
        public void Close()
        {
            _work?.Cancel();
            _root.AddToClassList("hidden");
        }

        private void SetBusy(bool busy)
        {
            bool ready = !busy && _collection.Deck.Count >= Duelist.MinDeckSize;
            _hostButton.SetEnabled(ready);
            _joinButton.SetEnabled(ready);
            _name.SetEnabled(!busy);
            _address.SetEnabled(!busy);
        }

        private async void Meet(bool isHost)
        {
            if (_work != null) return;
            PlayerPrefs.SetString(NameKey, _name.value);
            var work = _work = new CancellationTokenSource();
            SetBusy(true);
            string failure = "";
            DuelMatch match = null;
            try
            {
                match = await Connect(isHost, work.Token);
                if (match.Problem != null) failure = match.Problem;
            }
            catch (OperationCanceledException)
            {
                // 창을 닫은 것이라 알릴 것이 없다.
            }
            catch (DuelException e)
            {
                failure = e.Message;
            }
            catch (Exception e)
            {
                // async void에서 새어 나간 예외는 화면에 아무 흔적도 남기지 않는다.
                Debug.LogException(e);
                failure = "예상하지 못한 문제가 생겼습니다. 다시 해 보세요.";
            }
            finally
            {
                _work = null;
                work.Dispose();
                SetBusy(false);
                _status.text = failure;
            }
            if (match != null && match.Problem == null) _onStart(match);
        }

        private async Task<DuelMatch> Connect(bool isHost, CancellationToken cancel)
        {
            if (isHost) _status.text = $"상대를 기다리고 있습니다. 상대에게 이 주소를 알려 주세요.\n{string.Join("  또는  ", DuelLink.LocalAddresses())}";
            else _status.text = "방에 들어가는 중입니다…";
            var link = isHost
                ? await DuelLink.Host(DuelLink.DefaultPort, cancel)
                : await DuelLink.Join(_address.value, cancel);

            _status.text = "덱을 주고받는 중입니다…";
            var me = new Duelist
            {
                Name = _name.value,
                Deck = _collection.DeckCards(),
                // 덱에 없는 카드군까지 상대에게 보낼 이유가 없다.
                Archetypes = _collection.DeckCards().Select(_collection.ArchetypeOf).Where(a => a != null).Distinct().ToList(),
            };
            var match = new DuelMatch(link, isHost, me, unchecked((uint)Environment.TickCount));
            while (match.Battle == null && match.Problem == null)
            {
                if (cancel.IsCancellationRequested)
                {
                    match.Dispose();
                    throw new OperationCanceledException(cancel);
                }
                match.Update();
                await Task.Yield();
            }
            return match;
        }
    }
}
