using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net.Http;
using NovelDuelist.Core;
using NovelDuelist.Data;
using UnityEngine;
using UnityEngine.UIElements;

namespace NovelDuelist.UI
{
    /// <summary>
    /// 전투 화면과 다른 화면으로 가는 길. 규칙은 모두 BattleEngine에 있고,
    /// 여기서는 입력을 엔진 호출로 바꾸고 엔진 상태를 다시 그리기만 한다.
    /// </summary>
    [RequireComponent(typeof(UIDocument))]
    public sealed class BattleScreen : MonoBehaviour
    {
        private const int MaxLogLines = 200;
        private const string DetailHint = "카드나 소환수에 마우스를 올리면 여기에 설명이 나옵니다. 내 소환수를 누르면 공격할 대상을 고릅니다. 우클릭하면 용어 설명이 열립니다.";

        [SerializeField] private TextAsset cardLibrary;
        [SerializeField, Min(0f)] private float bossStepSeconds = 0.6f;

        private const int ListQuoteLength = 40;

        private readonly List<(TextElement Element, string Text)> _fixedTexts = new List<(TextElement, string)>();
        private readonly List<Texture2D> _bossListArts = new List<Texture2D>();
        private List<BossDefinition> _bosses;
        private CollectionStore _store;
        private CardCollection _collection;
        private CollectionView _collectionView;
        private ForgeView _forgeView;
        private BossForgeView _bossForgeView;
        private PackView _packView;
        private Texture2D _bossBattleArt;
        private HttpClient _aiHttp;
        private AiSettingsPanel _settingsPanel;
        private DuelLobby _lobby;
        private DuelMatch _match;
        private bool _surrenderAsked;
        private CardDetail _detail;
        private KeywordWindow _keywordWindow;
        private BossDefinition _boss;
        private BoardView _myBoard;
        private BoardView _foeBoard;
        private SidePanel _myPanel;
        private SidePanel _foePanel;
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
        private VisualElement _bossForgeRoot;
        private VisualElement _boosterRoot;
        private VisualElement _resultView;
        private VisualElement _handView;
        private ScrollView _logView;
        private Label _turnLabel;
        private Label _promptLabel;
        private Button _cancelButton;
        private Button _endTurnButton;
        private Button _leaveButton;

        /// <summary>저장 폴더. 비워 두면 유니티가 정한 자리를 쓴다. 테스트가 플레이어의 저장을 건드리지 않도록 바꿀 수 있다.</summary>
        public static string SaveFolder { get; set; }

        /// <summary>AI 요청을 보내는 통로. 비워 두면 인터넷으로 보낸다. 테스트가 요금이 드는 진짜 서버를 부르지 않도록 바꿀 수 있다.</summary>
        public static HttpMessageHandler AiHandler { get; set; }

        /// <summary>지금 진행 중인 판. 보스 선택 화면에서는 null이다.</summary>
        public BattleEngine Battle { get; private set; }

        public bool IsBossActing => _bossTurn != null;

        private bool PlayerCanAct => Battle != null && !Battle.IsOver && !IsBossActing && Battle.ActiveSide == Battle.Viewer && _match?.Problem == null;

        private void OnEnable()
        {
            var root = GetComponent<UIDocument>().rootVisualElement;
            // 화면을 채우기 전이라 여기 있는 글은 모두 UXML에 적힌 것이다.
            _fixedTexts.Clear();
            root.Query<TextElement>().Where(e => !string.IsNullOrEmpty(e.text)).ForEach(e => _fixedTexts.Add((e, e.text)));
            _screen = root.Q("screen");
            _battleView = root.Q("battle");
            _bossSelectView = root.Q("bossSelect");
            _resultView = root.Q("result");
            _bossList = root.Q("bossList");
            _bossSelectHint = root.Q<Label>("bossSelectHint");
            _collectionRoot = root.Q("collection");
            _forgeRoot = root.Q("forge");
            _bossForgeRoot = root.Q("bossForge");
            _boosterRoot = root.Q("booster");
            _detail = new CardDetail(root.Q("detail"), OpenCardKeywords);
            _keywordWindow = new KeywordWindow(root.Q("keywordPanel"));
            _handView = root.Q("hand");
            _logView = root.Q<ScrollView>("log");
            _turnLabel = root.Q<Label>("turnLabel");
            _promptLabel = root.Q<Label>("promptLabel");
            _cancelButton = root.Q<Button>("cancelButton");
            _endTurnButton = root.Q<Button>("endTurnButton");

            _cancelButton.clicked += CancelSelection;
            _endTurnButton.clicked += EndTurn;
            _leaveButton = root.Q<Button>("leaveButton");
            _leaveButton.clicked += Leave;
            root.Q<Button>("selectButton").clicked += ShowBossSelect;
            root.Q<Button>("retryButton").clicked += () => StartBattle(_boss, NewSeed());
            root.Q("bossPanel").RegisterCallback<ClickEvent>(_ => Pick(TargetSpec.Face));
            root.Q("playerPanel").RegisterCallback<ClickEvent>(_ => Pick(TargetSpec.SelfFace));
            KeywordWindow.BindRightClick(root.Q("bossPanel"), () => _keywordWindow.OpenSide(Battle?.Foe));
            KeywordWindow.BindRightClick(root.Q("playerPanel"), () => _keywordWindow.OpenSide(Battle?.Me));
            _screen.RegisterCallback<KeyDownEvent>(OnKeyDown, TrickleDown.TrickleDown);
            // 🐛 수정: 줄을 더한 직후에 내리면 새 줄의 높이가 정해지기 전이라 마지막 줄이 잘렸다. 배치가 끝날 때마다 내린다.
            _logView.contentContainer.RegisterCallback<GeometryChangedEvent>(_ => ScrollLogToEnd());

            string folder = SaveFolder ?? Application.persistentDataPath;
            _store = new CollectionStore(folder);
            var flavors = new FlavorStore(folder);
            _collection = new CardCollection(CardJson.ParseLibrary(cardLibrary.text), _store.Load(out string warning));
            _collectionView = new CollectionView(_collectionRoot, _collection, _store, flavors, UseFlavor, ShowBossSelect, OpenCardKeywords);
            root.Q<Button>("collectionButton").clicked += ShowCollection;
            _aiHttp = AiHandler == null ? new HttpClient() : new HttpClient(AiHandler, disposeHandler: false);
            _aiHttp.Timeout = TimeSpan.FromMinutes(10);
            _settingsPanel = new AiSettingsPanel(root.Q("settingsPanel"), new AiSettingsStore(folder), new LlmClient(_aiHttp), OnAiSettingsSaved);
            _forgeView = new ForgeView(_forgeRoot, _collection, _store, _settingsPanel, AiHandler, ShowBossSelect, OpenCardKeywords);
            root.Q<Button>("forgeButton").clicked += ShowForge;
            _bossForgeView = new BossForgeView(_bossForgeRoot, _collection, _store, _settingsPanel, AiHandler,
                BuildBossList, boss => StartBattle(boss, NewSeed()), ShowBossSelect);
            root.Q<Button>("bossForgeButton").clicked += ShowBossForge;
            _packView = new PackView(_boosterRoot, _collection, _store, _settingsPanel, AiHandler, ShowBossSelect, OpenCardKeywords);
            root.Q<Button>("boosterButton").clicked += ShowBooster;
            _lobby = new DuelLobby(root.Q("duelPanel"), _collection, StartDuel);
            root.Q<Button>("duelButton").clicked += _lobby.Open;

            UseFlavor(flavors.Load(out string flavorWarning) ?? FlavorPack.None);
            ShowBossSelect();
            var warnings = new[] { warning, flavorWarning }.Where(w => w != null).ToList();
            if (warnings.Count > 0) _bossSelectHint.text = string.Join("\n", warnings);
        }

        private void OnDisable()
        {
            _forgeView?.Dispose();
            _bossForgeView?.Dispose();
            _packView?.Dispose();
            DropBossListArts();
            DropBossBattleArt();
            _aiHttp?.Dispose();
            _aiHttp = null;
            _lobby?.Close();
            EndDuel();
            // 다음에 뜨는 화면이 팩 없이 시작할 수도 있다.
            StatusCatalog.Use(null);
        }

        private void OnAiSettingsSaved()
        {
            _forgeView?.ShowCosts();
            _bossForgeView?.ShowCosts();
            _packView?.ShowCosts();
        }

        private void Update()
        {
            if (_match == null || !_match.Update()) return;
            // 내 차례에 오는 소식은 상대의 항복이나 끊김뿐이다. 고르던 대상은 쓸 데가 없다.
            ClearSelection();
            _notice = null;
            Refresh();
        }

        private static uint NewSeed() => unchecked((uint)Environment.TickCount);

        /// <summary>팩을 켜거나 끄면 이미 적힌 글을 원래 글에서 다시 만든다.</summary>
        private void UseFlavor(FlavorPack flavor)
        {
            CardText.Flavor = flavor;
            StatusCatalog.Use(flavor.ActiveRules);
            foreach (var (element, text) in _fixedTexts) element.text = flavor.Text(text);
            _bosses = CardJson.ParseLibrary(cardLibrary.text).Bosses;
            flavor.Rename(_bosses);
            BuildBossList();
        }

        // ── 화면 전환 ────────────────────────────────────────────

        private void BuildBossList()
        {
            DropBossListArts();
            _bossList.Clear();
            // 연성한 보스를 기본 보스보다 앞에 둔다. Rename은 기본 보스에만 쓰인다.
            foreach (var boss in _collection.ForgedBosses) _bossList.Add(BuildBossEntry(boss, forged: true));
            foreach (var boss in _bosses) _bossList.Add(BuildBossEntry(boss, forged: false));
        }

        private VisualElement BuildBossEntry(BossDefinition boss, bool forged)
        {
            var art = LoadBossArt(boss.Id);
            if (art != null) _bossListArts.Add(art);

            var button = new Button(() => StartBattle(boss, NewSeed())) { name = $"boss_{boss.Id}" }.With("boss-card");
            if (forged) button.AddToClassList("boss-card--forged");

            var head = new VisualElement().With("boss-card__head", boss.Element);
            head.Add(new Label(boss.Name).With("boss-card__name"));
            if (forged) button.Add(new Label("연성").With("boss-card__badge"));
            button.Add(head);

            var body = new VisualElement().With("boss-card__body");
            if (art != null)
            {
                var portrait = new VisualElement().With("boss-card__art");
                portrait.style.backgroundImage = art;
                body.Add(portrait);
            }
            var info = new VisualElement().With("boss-card__info");
            string theme = forged && !string.IsNullOrEmpty(boss.ThemeName) ? $" · {boss.ThemeName}" : "";
            info.Add(new Label(CardText.Flavor.ElementName(boss.Element) + CardText.Flavor.Text($" · 체력 {boss.MaxHp} · 방어막 {boss.Shield}") + theme).With("boss-card__stats"));
            info.Add(new Label(Shorten(boss.DialogueOnStart)).With("boss-card__quote"));
            body.Add(info);
            button.Add(body);

            if (!forged) return button;

            var wrap = new VisualElement().With("boss-card-wrap");
            wrap.Add(button);
            wrap.Add(DeleteBossButton(boss));
            return wrap;
        }

        /// <summary>목록의 칸은 세 줄까지만 들어간다. 대사 전체는 싸움을 시작할 때 나온다.</summary>
        private static string Shorten(string line) =>
            line == null || line.Length <= ListQuoteLength ? line : line.Substring(0, ListQuoteLength - 1).TrimEnd() + "…";

        /// <summary>지운 보스는 되돌릴 수 없어 한 번 더 눌러야 지운다.</summary>
        private Button DeleteBossButton(BossDefinition boss)
        {
            const string label = "삭제";
            bool armed = false;
            var button = new Button { name = $"deleteBoss_{boss.Id}", text = label }.With("boss-card__delete");
            button.clicked += () =>
            {
                if (armed)
                {
                    DeleteBoss(boss);
                    return;
                }
                armed = true;
                button.text = "한 번 더 누르면 삭제";
                button.AddToClassList("is-armed");
            };
            button.RegisterCallback<PointerLeaveEvent>(_ =>
            {
                armed = false;
                button.text = label;
                button.RemoveFromClassList("is-armed");
            });
            return button;
        }

        private void DeleteBoss(BossDefinition boss)
        {
            _collection.DeleteBoss(boss);
            string message = $"[{boss.Name}] 삭제했습니다.";
            try
            {
                _store.Save(_collection.ToSave());
                _store.DeleteArt(boss.Id);
            }
            catch (Exception e) when (e is IOException || e is UnauthorizedAccessException)
            {
                message = $"목록에서는 지웠지만 파일에서 지우지 못했습니다: {e.Message}";
            }
            BuildBossList();
            _bossSelectHint.text = message;
        }

        private Texture2D LoadBossArt(string bossId)
        {
            if (_store == null || string.IsNullOrEmpty(bossId)) return null;
            byte[] jpeg = _store.LoadArt(bossId);
            return jpeg != null ? CardArt.Load(jpeg) : null;
        }

        private void DropBossListArts()
        {
            foreach (var art in _bossListArts)
                if (art != null) UnityEngine.Object.Destroy(art);
            _bossListArts.Clear();
        }

        private void DropBossBattleArt()
        {
            if (_bossBattleArt != null) UnityEngine.Object.Destroy(_bossBattleArt);
            _bossBattleArt = null;
        }

        private void ShowBossSelect()
        {
            StopBossTurn();
            EndDuel();
            DropBossBattleArt();
            Battle = null;
            BuildBossList();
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

        private void ShowBossForge()
        {
            ShowOnly(_bossForgeRoot);
            _bossForgeView.Open();
        }

        private void ShowBooster()
        {
            ShowOnly(_boosterRoot);
            _packView.Open();
        }

        private void ShowOnly(VisualElement view)
        {
            _keywordWindow?.Close();
            _lobby.Close();
            _settingsPanel.Close();
            _bossSelectView.EnableInClassList("hidden", view != _bossSelectView);
            _battleView.EnableInClassList("hidden", view != _battleView);
            _collectionRoot.EnableInClassList("hidden", view != _collectionRoot);
            _forgeRoot.EnableInClassList("hidden", view != _forgeRoot);
            _bossForgeRoot.EnableInClassList("hidden", view != _bossForgeRoot);
            _boosterRoot.EnableInClassList("hidden", view != _boosterRoot);
            _resultView.AddToClassList("hidden");
        }

        public void StartBattle(BossDefinition boss, uint seed)
        {
            StopBossTurn();
            _boss = boss;
            EndDuel();
            DropBossBattleArt();
            _bossBattleArt = LoadBossArt(boss.Id);
            Battle = new BattleEngine(_collection.ToBattleLibrary(), _collection.DeckCards(), boss, seed);
            ShowBattle(boss.DialogueOnStart);
        }

        public void StartBattle(int bossIndex, uint seed) => StartBattle(_bosses[bossIndex], seed);

        private void StartDuel(DuelMatch match)
        {
            DropBossBattleArt();
            _match = match;
            Battle = match.Battle;
            ShowBattle($"상대는 {Battle.Foe.Name}입니다.");
        }

        private void EndDuel()
        {
            _match?.Dispose();
            _match = null;
        }

        /// <summary>대전에서 그냥 나가면 상대가 끝난 줄 모르고 기다린다. 항복을 알리고, 잘못 누른 것일 수 있어 한 번 더 묻는다.</summary>
        private void Leave()
        {
            if (Battle.IsDuel && !_surrenderAsked)
            {
                _surrenderAsked = true;
                _leaveButton.text = "정말 항복할까요?";
                return;
            }
            Act(new BattleAction { Kind = ActionKind.Surrender });
            ShowBossSelect();
        }

        private void ShowBattle(string notice)
        {
            var root = _screen;
            _foePanel = new SidePanel(root.Q("bossPanel"), Battle, Battle.Foe, _bossBattleArt);
            _myPanel = new SidePanel(root.Q("playerPanel"), Battle, Battle.Me);
            _foeBoard = new BoardView(root.Q("bossBoard"), Battle, Battle.Foe, WatchEntity, _ => { });
            _myBoard = new BoardView(root.Q("playerBoard"), Battle, Battle.Me, WatchEntity, Activate);
            _logView.Clear();
            _shownLogs = 0;
            _selection = null;
            _notice = notice;
            ShowOnly(_battleView);
            _detail.Show(DetailHint);
            _screen.Focus();
            Refresh();
        }

        // ── 입력 ─────────────────────────────────────────────────

        private void Act(BattleAction action)
        {
            if (_match != null) _match.Do(action);
            else Battle.Apply(Battle.Viewer, action);
        }

        private void WatchEntity(Entity entity, EntityView view)
        {
            view.RegisterCallback<ClickEvent>(_ => OnEntityClicked(entity));
            view.RegisterCallback<PointerEnterEvent>(_ => ShowDetail(entity));
            KeywordWindow.BindRightClick(view, () => OpenCardKeywords(entity, Battle.ArchetypeOf(entity)));
        }

        internal void OpenCardKeywords(Card card, Archetype archetype)
        {
            // 상대 손패와 엎어 둔 함정은 숨은 정보다.
            if (Battle != null && (Battle.Foe.Hand.Contains(card) || Battle.Foe.Traps.Contains(card))) return;
            _keywordWindow.OpenCard(card, archetype, _collection.Cards);
        }

        private void OnEntityClicked(Entity entity)
        {
            if (!PlayerCanAct) return;
            bool mine = Battle.Me.Board.Contains(entity);
            if (_selection != null)
            {
                Pick(mine
                    ? TargetSpec.AllyKey(Battle.Me.Board.IndexOf(entity))
                    : TargetSpec.FoeKey(Battle.Foe.Board.IndexOf(entity)));
                return;
            }
            if (mine) BeginAttack(entity);
        }

        private void BeginAttack(Entity entity)
        {
            int slot = Battle.Me.Board.IndexOf(entity);
            var targets = Battle.AttackTargets(slot);
            if (targets.Count == 0)
            {
                Notify($"{Josa.Eun(entity.Name)} 지금 공격할 수 없습니다.");
                return;
            }
            Select(_myBoard[entity], new TargetSelection($"[{entity.Name}] 공격", targets, 1,
                picked => Act(new BattleAction { Kind = ActionKind.Attack, Slot = slot, Targets = picked.ToList() })));
        }

        private void OnCardClicked(int handIndex, VisualElement view)
        {
            if (!PlayerCanAct || _selection != null) return;
            var card = Battle.Me.Hand[handIndex];
            var check = Battle.CanPlay(Battle.Me, card);
            if (!check.Ok)
            {
                Notify(CardText.Flavor.Text(check.Reason));
                return;
            }
            var targets = Battle.PickableTargets(card, out int need);
            if (need == 0)
            {
                _notice = null;
                Act(new BattleAction { Kind = ActionKind.Play, Card = card.InstanceId });
                Refresh();
                return;
            }
            Select(view, new TargetSelection($"[{card.Name}]", targets, need, 
                picked => Act(new BattleAction { Kind = ActionKind.Play, Card = card.InstanceId, Targets = picked.ToList() })));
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
            Act(new BattleAction { Kind = ActionKind.Activate, Slot = Battle.Me.Board.IndexOf(entity) });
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
            if (evt.keyCode != KeyCode.Escape) return;
            if (_keywordWindow != null && _keywordWindow.IsOpen)
            {
                _keywordWindow.Close();
                evt.StopPropagation();
                return;
            }
            if (_selection != null) CancelSelection();
        }

        // ── 보스 턴 ──────────────────────────────────────────────

        public void EndTurn()
        {
            if (!PlayerCanAct) return;
            ClearSelection();
            _notice = null;
            if (Battle.IsDuel)
            {
                Act(new BattleAction { Kind = ActionKind.EndTurn });
                Refresh();
                return;
            }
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
            _foePanel.Refresh();
            _myPanel.Refresh();
            _foeBoard.Refresh(PlayerCanAct);
            _myBoard.Refresh(PlayerCanAct);
            RefreshHand();
            RefreshLog();
            _turnLabel.text = $"{Battle.TurnCount}턴 · {(IsBossActing || Battle.ActiveSide != Battle.Viewer ? $"{Battle.Foe.Name} 차례" : "내 차례")}";
            _endTurnButton.SetEnabled(PlayerCanAct);
            _surrenderAsked = false;
            _leaveButton.text = Battle.IsDuel ? "항복하고 나가기" : "보스 선택으로";
            RefreshSelection();
            if ((Battle.IsOver || _match?.Problem != null) && !IsBossActing) ShowResult();
        }

        private void RefreshHand()
        {
            _handView.Clear();
            for (int i = 0; i < Battle.Me.Hand.Count; i++)
            {
                int index = i;
                var card = Battle.Me.Hand[i];
                var view = new CardView(card, Battle.ArchetypeOf(card));
                view.EnableInClassList("is-playable", PlayerCanAct && Battle.CanPlay(Battle.Me, card).Ok);
                view.RegisterCallback<ClickEvent>(_ => OnCardClicked(index, view));
                view.RegisterCallback<PointerEnterEvent>(_ => ShowDetail(card));
                KeywordWindow.BindRightClick(view, () => OpenCardKeywords(card, Battle.ArchetypeOf(card)));
                _handView.Add(view);
            }
        }

        private void RefreshLog()
        {
            for (; _shownLogs < Battle.Log.Count; _shownLogs++)
            {
                var entry = Battle.Log[_shownLogs];
                _logView.Add(new Label(CardText.Flavor.Text(entry.Text)).With("log__line", $"log__line--{entry.Kind.ToString().ToLowerInvariant()}"));
            }
            while (_logView.childCount > MaxLogLines) _logView.RemoveAt(0);
        }

        // 🐛 수정: 기록이 칸보다 짧으면 highValue가 음수라 그대로 넣으면 줄들이 칸 바닥으로 밀려 내려갔다.
        private void ScrollLogToEnd() =>
            _logView.verticalScroller.value = Mathf.Max(0f, _logView.verticalScroller.highValue);

        private void RefreshSelection()
        {
            Mark(_foePanel.Root, TargetSpec.Face);
            Mark(_myPanel.Root, TargetSpec.SelfFace);
            for (int i = 0; i < Battle.Foe.Board.Count; i++) Mark(_foeBoard[Battle.Foe.Board[i]], TargetSpec.FoeKey(i));
            for (int i = 0; i < Battle.Me.Board.Count; i++)
            {
                var view = _myBoard[Battle.Me.Board[i]];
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
            string problem = _match?.Problem;
            _screen.Q<Label>("resultTitle").text = problem != null ? "대전 중단" : won ? "승리" : "패배";
            _screen.Q<Label>("resultText").text = problem ?? (won
                ? $"{Battle.TurnCount}턴 만에 {Battle.Foe.Name}에게 이겼습니다."
                : $"{Battle.Foe.Name}에게 {Battle.TurnCount}턴에 졌습니다.");
            _screen.Q("retryButton").EnableInClassList("hidden", Battle.IsDuel);
            _resultView.RemoveFromClassList("hidden");
        }
    }
}
