using System;
using System.Collections;
using System.Linq;
using System.Net.Http;
using NovelDuelist.Core;
using NovelDuelist.Data;
using UnityEngine;
using UnityEngine.UIElements;

namespace NovelDuelist.UI
{
    /// <summary>
    /// 보스 선택부터 결과까지의 화면과 보관함으로 가는 길. 규칙은 모두 BattleEngine에 있고,
    /// 여기서는 입력을 엔진 호출로 바꾸고 엔진 상태를 다시 그리기만 한다.
    /// </summary>
    [RequireComponent(typeof(UIDocument))]
    public sealed class BattleScreen : MonoBehaviour
    {
        private const int MaxLogLines = 200;
        private const string DetailHint = "카드나 소환수에 마우스를 올리면 여기에 설명이 나옵니다. 내 소환수를 누르면 공격할 대상을 고릅니다.";

        [SerializeField] private TextAsset cardLibrary;
        [SerializeField, Min(0f)] private float bossStepSeconds = 0.6f;

        private CardLibrary _library;
        private CardCollection _collection;
        private CollectionView _collectionView;
        private ForgeView _forgeView;
        private CardDetail _detail;
        private BossDefinition _boss;
        private BoardView _playerBoard;
        private BoardView _bossBoard;
        private SidePanel _playerPanel;
        private SidePanel _bossPanel;
        private TargetSelection _selection;
        private VisualElement _selectedView;
        private Coroutine _bossTurn;
        private int _shownLogs;
        private string _notice;

        private VisualElement _screen;
        private VisualElement _battleView;
        private VisualElement _bossSelectView;
        private VisualElement _bossList;
        private Label _bossSelectHint;
        private VisualElement _collectionRoot;
        private VisualElement _forgeRoot;
        private VisualElement _resultView;
        private VisualElement _handView;
        private ScrollView _logView;
        private Label _turnLabel;
        private Label _promptLabel;
        private Button _cancelButton;
        private Button _endTurnButton;

        /// <summary>저장 폴더. 비워 두면 유니티가 정한 자리를 쓴다. 테스트가 플레이어의 저장을 건드리지 않도록 바꿀 수 있다.</summary>
        public static string SaveFolder { get; set; }

        /// <summary>AI 요청을 보내는 통로. 비워 두면 인터넷으로 보낸다. 테스트가 요금이 드는 진짜 서버를 부르지 않도록 바꿀 수 있다.</summary>
        public static HttpMessageHandler AiHandler { get; set; }

        /// <summary>지금 진행 중인 판. 보스 선택 화면에서는 null이다.</summary>
        public BattleEngine Battle { get; private set; }

        public bool IsBossActing => _bossTurn != null;

        private bool PlayerCanAct => Battle != null && !Battle.IsOver && !IsBossActing;

        private void OnEnable()
        {
            _library = CardJson.ParseLibrary(cardLibrary.text);
            var root = GetComponent<UIDocument>().rootVisualElement;
            _screen = root.Q("screen");
            _battleView = root.Q("battle");
            _bossSelectView = root.Q("bossSelect");
            _resultView = root.Q("result");
            _bossList = root.Q("bossList");
            _bossSelectHint = root.Q<Label>("bossSelectHint");
            _collectionRoot = root.Q("collection");
            _forgeRoot = root.Q("forge");
            _detail = new CardDetail(root.Q("detail"));
            _handView = root.Q("hand");
            _logView = root.Q<ScrollView>("log");
            _turnLabel = root.Q<Label>("turnLabel");
            _promptLabel = root.Q<Label>("promptLabel");
            _cancelButton = root.Q<Button>("cancelButton");
            _endTurnButton = root.Q<Button>("endTurnButton");

            _cancelButton.clicked += CancelSelection;
            _endTurnButton.clicked += EndTurn;
            root.Q<Button>("leaveButton").clicked += ShowBossSelect;
            root.Q<Button>("selectButton").clicked += ShowBossSelect;
            root.Q<Button>("retryButton").clicked += () => StartBattle(_boss, NewSeed());
            root.Q("bossPanel").RegisterCallback<ClickEvent>(_ => Pick(TargetSpec.Face));
            root.Q("playerPanel").RegisterCallback<ClickEvent>(_ => Pick(TargetSpec.SelfFace));
            _screen.RegisterCallback<KeyDownEvent>(OnKeyDown);
            // 🐛 수정: 줄을 더한 직후에 내리면 새 줄의 높이가 정해지기 전이라 마지막 줄이 잘렸다. 배치가 끝날 때마다 내린다.
            _logView.contentContainer.RegisterCallback<GeometryChangedEvent>(_ => ScrollLogToEnd());

            string folder = SaveFolder ?? Application.persistentDataPath;
            var store = new CollectionStore(folder);
            _collection = new CardCollection(_library, store.Load(out string warning));
            _collectionView = new CollectionView(_collectionRoot, _collection, store, ShowBossSelect);
            root.Q<Button>("collectionButton").clicked += ShowCollection;
            _forgeView = new ForgeView(_forgeRoot, _collection, store, new AiSettingsStore(folder), AiHandler, ShowBossSelect);
            root.Q<Button>("forgeButton").clicked += ShowForge;

            BuildBossList();
            ShowBossSelect();
            if (warning != null) _bossSelectHint.text = warning;
        }

        private void OnDisable() => _forgeView?.Dispose();

        private static uint NewSeed() => unchecked((uint)Environment.TickCount);

        // ── 화면 전환 ────────────────────────────────────────────

        private void BuildBossList()
        {
            _bossList.Clear();
            foreach (var boss in _library.Bosses)
            {
                var button = new Button(() => StartBattle(boss, NewSeed())).With("boss-card");
                button.Add(new Label(boss.Name).With("boss-card__name", boss.Element));
                button.Add(new Label($"{Elements.NameOf(boss.Element)} · 체력 {boss.MaxHp} · 방어막 {boss.Shield}").With("boss-card__stats"));
                button.Add(new Label(boss.DialogueOnStart).With("boss-card__quote"));
                _bossList.Add(button);
            }
        }

        private void ShowBossSelect()
        {
            StopBossTurn();
            Battle = null;
            int deckSize = _collection.Deck.Count;
            _bossList.SetEnabled(deckSize > 0);
            _bossSelectHint.text = deckSize > 0
                ? $"상대할 보스를 고르세요. 출전 덱은 {deckSize}장입니다."
                : "출전 덱이 비어 있습니다. 먼저 덱을 편성하세요.";
            ShowOnly(_bossSelectView);
        }

        private void ShowCollection()
        {
            ShowOnly(_collectionRoot);
            _collectionView.Open();
        }

        private void ShowForge()
        {
            ShowOnly(_forgeRoot);
            _forgeView.Open();
        }

        private void ShowOnly(VisualElement view)
        {
            _bossSelectView.EnableInClassList("hidden", view != _bossSelectView);
            _battleView.EnableInClassList("hidden", view != _battleView);
            _collectionRoot.EnableInClassList("hidden", view != _collectionRoot);
            _forgeRoot.EnableInClassList("hidden", view != _forgeRoot);
            _resultView.AddToClassList("hidden");
        }

        public void StartBattle(BossDefinition boss, uint seed)
        {
            StopBossTurn();
            _boss = boss;
            Battle = new BattleEngine(_collection.ToBattleLibrary(), _collection.DeckCards(), boss, seed);

            var root = _screen;
            _bossPanel = new SidePanel(root.Q("bossPanel"), Battle, Battle.Boss);
            _playerPanel = new SidePanel(root.Q("playerPanel"), Battle, Battle.Player);
            _bossBoard = new BoardView(root.Q("bossBoard"), Battle, Battle.Boss, WatchEntity, _ => { });
            _playerBoard = new BoardView(root.Q("playerBoard"), Battle, Battle.Player, WatchEntity, Activate);
            _logView.Clear();
            _shownLogs = 0;
            _selection = null;
            _notice = boss.DialogueOnStart;
            ShowOnly(_battleView);
            _detail.Show(DetailHint);
            _screen.Focus();
            Refresh();
        }

        public void StartBattle(int bossIndex, uint seed) => StartBattle(_library.Bosses[bossIndex], seed);

        // ── 입력 ─────────────────────────────────────────────────

        private void WatchEntity(Entity entity, EntityView view)
        {
            view.RegisterCallback<ClickEvent>(_ => OnEntityClicked(entity));
            view.RegisterCallback<PointerEnterEvent>(_ => ShowDetail(entity));
        }

        private void OnEntityClicked(Entity entity)
        {
            if (!PlayerCanAct) return;
            bool mine = Battle.Player.Board.Contains(entity);
            if (_selection != null)
            {
                Pick(mine
                    ? TargetSpec.AllyKey(Battle.Player.Board.IndexOf(entity))
                    : TargetSpec.FoeKey(Battle.Boss.Board.IndexOf(entity)));
                return;
            }
            if (mine) BeginAttack(entity);
        }

        private void BeginAttack(Entity entity)
        {
            int slot = Battle.Player.Board.IndexOf(entity);
            var targets = Battle.AttackTargets(slot);
            if (targets.Count == 0)
            {
                Notify($"{Josa.Eun(entity.Name)} 지금 공격할 수 없습니다.");
                return;
            }
            Select(_playerBoard[entity], new TargetSelection($"[{entity.Name}] 공격", targets, 1,
                picked => Battle.Attack(slot, picked[0])));
        }

        private void OnCardClicked(int handIndex, VisualElement view)
        {
            if (!PlayerCanAct || _selection != null) return;
            var card = Battle.Player.Hand[handIndex];
            var check = Battle.CanPlay(Battle.Player, card);
            if (!check.Ok)
            {
                Notify(check.Reason);
                return;
            }
            var targets = Battle.PickableTargets(card, out int need);
            if (need == 0)
            {
                _notice = null;
                Battle.PlayCard(handIndex);
                Refresh();
                return;
            }
            Select(view, new TargetSelection($"[{card.Name}]", targets, need, picked => Battle.PlayCard(handIndex, null, picked)));
        }

        private void Activate(Entity entity)
        {
            if (!PlayerCanAct) return;
            if (_selection != null)
            {
                OnEntityClicked(entity);
                return;
            }
            _notice = null;
            Battle.ActivateAbility(Battle.Player.Board.IndexOf(entity));
            Refresh();
        }

        private void Select(VisualElement view, TargetSelection selection)
        {
            _notice = null;
            _selection = selection;
            _selectedView = view;
            view.AddToClassList("is-selected");
            RefreshSelection();
        }

        private void Pick(string key)
        {
            if (_selection == null || !PlayerCanAct) return;
            if (_selection.Toggle(key))
            {
                ClearSelection();
                Refresh();
            }
            else
            {
                RefreshSelection();
            }
        }

        private void CancelSelection()
        {
            ClearSelection();
            RefreshSelection();
        }

        private void ClearSelection()
        {
            _selectedView?.RemoveFromClassList("is-selected");
            _selectedView = null;
            _selection = null;
        }

        private void OnKeyDown(KeyDownEvent evt)
        {
            if (evt.keyCode == KeyCode.Escape && _selection != null) CancelSelection();
        }

        // ── 보스 턴 ──────────────────────────────────────────────

        public void EndTurn()
        {
            if (!PlayerCanAct) return;
            ClearSelection();
            _notice = null;
            _bossTurn = StartCoroutine(PlayBossTurn());
        }

        private IEnumerator PlayBossTurn()
        {
            // 첫 단계를 그리기 전에 _bossTurn이 채워지도록 한 프레임 쉰다.
            yield return null;
            bool wasEnraged = Battle.BossEnraged;
            foreach (var _ in Battle.EndPlayerTurn())
            {
                Refresh();
                yield return new WaitForSeconds(bossStepSeconds);
            }
            _bossTurn = null;
            if (!wasEnraged && Battle.BossEnraged) _notice = _boss.DialogueLowHp;
            Refresh();
        }

        private void StopBossTurn()
        {
            if (_bossTurn != null) StopCoroutine(_bossTurn);
            _bossTurn = null;
            _selection = null;
        }

        // ── 그리기 ───────────────────────────────────────────────

        private void Refresh()
        {
            _bossPanel.Refresh();
            _playerPanel.Refresh();
            _bossBoard.Refresh(PlayerCanAct);
            _playerBoard.Refresh(PlayerCanAct);
            RefreshHand();
            RefreshLog();
            _turnLabel.text = $"{Battle.TurnCount}턴 · {(IsBossActing ? "보스 차례" : "내 차례")}";
            _endTurnButton.SetEnabled(PlayerCanAct);
            RefreshSelection();
            if (Battle.IsOver && !IsBossActing) ShowResult();
        }

        private void RefreshHand()
        {
            _handView.Clear();
            for (int i = 0; i < Battle.Player.Hand.Count; i++)
            {
                int index = i;
                var card = Battle.Player.Hand[i];
                var view = new CardView(card, Battle.ArchetypeOf(card));
                view.EnableInClassList("is-playable", PlayerCanAct && Battle.CanPlay(Battle.Player, card).Ok);
                view.RegisterCallback<ClickEvent>(_ => OnCardClicked(index, view));
                view.RegisterCallback<PointerEnterEvent>(_ => ShowDetail(card));
                _handView.Add(view);
            }
        }

        private void RefreshLog()
        {
            for (; _shownLogs < Battle.Log.Count; _shownLogs++)
            {
                var entry = Battle.Log[_shownLogs];
                _logView.Add(new Label(entry.Text).With("log__line", $"log__line--{entry.Kind.ToString().ToLowerInvariant()}"));
            }
            while (_logView.childCount > MaxLogLines) _logView.RemoveAt(0);
        }

        // 🐛 수정: 기록이 칸보다 짧으면 highValue가 음수라 그대로 넣으면 줄들이 칸 바닥으로 밀려 내려갔다.
        private void ScrollLogToEnd() =>
            _logView.verticalScroller.value = Mathf.Max(0f, _logView.verticalScroller.highValue);

        private void RefreshSelection()
        {
            Mark(_bossPanel.Root, TargetSpec.Face);
            Mark(_playerPanel.Root, TargetSpec.SelfFace);
            for (int i = 0; i < Battle.Boss.Board.Count; i++) Mark(_bossBoard[Battle.Boss.Board[i]], TargetSpec.FoeKey(i));
            for (int i = 0; i < Battle.Player.Board.Count; i++)
            {
                var view = _playerBoard[Battle.Player.Board[i]];
                Mark(view, TargetSpec.AllyKey(i));
                view.EnableInClassList("is-ready", PlayerCanAct && _selection == null && Battle.AttackTargets(i).Count > 0);
            }
            _cancelButton.EnableInClassList("hidden", _selection == null);
            _promptLabel.text = _selection?.Prompt ?? _notice ?? "";
        }

        private void Mark(VisualElement view, string key)
        {
            view.EnableInClassList("is-targetable", _selection != null && _selection.Keys.Contains(key));
            view.EnableInClassList("is-picked", _selection != null && _selection.Picked.Contains(key));
        }

        private void Notify(string text)
        {
            _notice = text;
            RefreshSelection();
        }

        private void ShowDetail(Card card) => _detail.Show(card, Battle.ArchetypeOf(card));

        private void ShowResult()
        {
            bool won = Battle.Result == BattleResult.Victory;
            _screen.Q<Label>("resultTitle").text = won ? "승리" : "패배";
            _screen.Q<Label>("resultText").text = won
                ? $"{Battle.TurnCount}턴 만에 {_boss.Name} 격파"
                : $"{_boss.Name}에게 {Battle.TurnCount}턴에 쓰러졌습니다.";
            _resultView.RemoveFromClassList("hidden");
        }
    }
}
