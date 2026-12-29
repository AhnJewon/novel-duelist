using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using NovelDuelist.Core;
using NovelDuelist.Data;
using UnityEngine;
using UnityEngine.UIElements;

namespace NovelDuelist.UI
{
    /// <summary>
    /// 카드팩 개봉 화면. 추첨과 생성 순서, 저장은 PackSession에 맡기고
    /// 여기서는 팩 선택, 진행 표시, 등급별 공개 연출, 슬롯 기준 고르기만 다룬다.
    /// </summary>
    internal sealed class PackView : IDisposable
    {
        private const string Hint = "카드팩을 골라 열면 다섯 장을 한 장씩 만듭니다. 카드는 고르기 전까지 보관함에 들어가지 않습니다. 열린 카드를 우클릭하면 용어 설명이 열립니다.";

        /// <summary>내 컴퓨터의 큰 모델은 한 장에도 몇 분이 걸릴 수 있다.</summary>
        private static readonly TimeSpan Timeout = TimeSpan.FromMinutes(10);

        private readonly VisualElement _root;
        private readonly CardCollection _collection;
        private readonly CollectionStore _store;
        private readonly AiSettingsPanel _settingsPanel;
        private readonly HttpClient _http;
        private readonly Action<Card, Archetype> _onKeywords;
        private readonly CardDetail _detail;
        private readonly Label _status;
        private readonly Label _dustLabel;
        private readonly VisualElement _themeRow;
        private readonly VisualElement _focusRow;
        private readonly VisualElement _focusControls;
        private readonly Label _focusNote;
        private readonly VisualElement _rarityRow;
        private readonly VisualElement _progressBar;
        private readonly VisualElement _pips;
        private readonly Label _progressText;
        private readonly Label _elapsedLabel;
        private readonly VisualElement _slotRow;
        private readonly Label _notes;
        private readonly Label _cost;
        private readonly Button _openButton;
        private readonly Button _stopButton;
        private readonly Button _pickAllButton;
        private readonly Button _clearPickButton;
        private readonly Toggle _toDeck;
        private readonly Button _keepButton;
        private readonly Button _newPackButton;

        private readonly Dictionary<string, Button> _themeButtons = new Dictionary<string, Button>();
        private readonly List<SlotView> _slots = new List<SlotView>();
        private readonly HashSet<int> _selectedSlots = new HashSet<int>();
        private readonly Dictionary<int, (int Owned, int Dust)> _ownedOnOpen = new Dictionary<int, (int, int)>();
        private readonly Dictionary<int, Texture2D> _textures = new Dictionary<int, Texture2D>();
        private readonly List<VisualElement> _pipViews = new List<VisualElement>();

        private PackTheme _selectedTheme = PackTheme.Get(null);
        private PackFocus _selectedFocus = PackFocus.Existing;
        private Archetype _selectedArchetype;
        private Choice<PackFocus> _focusChoice;
        private Choice<Archetype> _archetypeChoice;
        private TextField _conceptField;
        private PackSession _session;
        private CancellationTokenSource _work;
        private IVisualElementScheduledItem _timer;
        private DateTime _openStartedUtc;
        private TimeSpan _elapsedBeforeRun;
        private bool _timerRunning;
        private int? _inspectedSlot;
        private bool _discardArmed;

        public PackView(VisualElement root, CardCollection collection, CollectionStore store,
            AiSettingsPanel settingsPanel, HttpMessageHandler handler, Action onClose, Action<Card, Archetype> onKeywords = null)
        {
            _root = root;
            _collection = collection;
            _store = store;
            _settingsPanel = settingsPanel;
            _http = handler == null ? new HttpClient() : new HttpClient(handler, disposeHandler: false);
            _http.Timeout = Timeout;
            _onKeywords = onKeywords;

            _detail = new CardDetail(root.Q("boosterDetail"), onKeywords);
            _status = root.Q<Label>("boosterStatus");
            _dustLabel = root.Q<Label>("boosterDust");
            _themeRow = root.Q("boosterThemes");
            _focusRow = root.Q("boosterFocusRow");
            _focusControls = root.Q("boosterFocusControls");
            _focusNote = root.Q<Label>("boosterFocusNote");
            _rarityRow = root.Q("boosterArtRarities");
            _progressBar = root.Q("boosterProgress");
            _pips = root.Q("boosterPips");
            _progressText = root.Q<Label>("boosterProgressText");
            _elapsedLabel = root.Q<Label>("boosterElapsed");
            _slotRow = root.Q("boosterSlots");
            _notes = root.Q<Label>("boosterNotes");
            _cost = root.Q<Label>("boosterCost");
            _openButton = root.Q<Button>("boosterOpenButton");
            _stopButton = root.Q<Button>("boosterStopButton");
            _pickAllButton = root.Q<Button>("boosterPickAllButton");
            _clearPickButton = root.Q<Button>("boosterClearPickButton");
            _toDeck = root.Q<Toggle>("boosterToDeck");
            _keepButton = root.Q<Button>("boosterKeepButton");
            _newPackButton = root.Q<Button>("boosterNewPackButton");

            _openButton.clicked += OpenOrResume;
            _stopButton.clicked += Stop;
            _pickAllButton.clicked += () => SetAllSelected(true);
            _clearPickButton.clicked += () => SetAllSelected(false);
            _keepButton.clicked += Keep;
            _newPackButton.clicked += RequestReset;
            _newPackButton.RegisterCallback<PointerLeaveEvent>(_ => DisarmReset());
            root.Q<Button>("openBoosterSettingsButton").clicked += _settingsPanel.Open;
            root.Q<Button>("closeBoosterButton").clicked += () =>
            {
                Stop();
                onClose();
            };

            BuildThemes();
            BuildPips();
            BuildEmptySlots();
        }

        public void Open()
        {
            BuildThemes();
            BuildFocusControls();
            BuildRarityToggles();
            ShowCosts();
            if (_session == null)
            {
                _status.text = "";
                _notes.text = "";
                _detail.Show(Hint);
            }
            else if (_inspectedSlot.HasValue)
            {
                Inspect(_inspectedSlot.Value);
            }
            RefreshControls();
        }

        public void Dispose()
        {
            Stop();
            StopTimer();
            _http.Dispose();
            DropTextures();
        }

        // ── 팩 선택과 옵션 ───────────────────────────────────────

        private void BuildThemes()
        {
            _themeButtons.Clear();
            _themeRow.Clear();
            foreach (var theme in PackTheme.All)
            {
                var button = new Button(() => SelectTheme(theme)) { name = $"theme_{theme.Key}" }.With("pack-theme");
                var head = new VisualElement().With("pack-theme__head");
                var dots = new VisualElement().With("pack-theme__dots");
                foreach (string element in theme.Elements)
                    dots.Add(new VisualElement().With("pack-theme__dot", element));
                head.Add(new Label(theme.Name).With("pack-theme__name"));
                head.Add(dots);
                button.Add(head);
                button.Add(new Label(CardText.Flavor.Text(theme.Description)).With("pack-theme__desc"));
                _themeButtons[theme.Key] = button;
                _themeRow.Add(button);
            }
            MarkTheme();
        }

        private void SelectTheme(PackTheme theme)
        {
            if (_session != null) return;
            _selectedTheme = theme;
            MarkTheme();
            BuildFocusControls();
            RefreshControls();
        }

        private void MarkTheme()
        {
            foreach (var pair in _themeButtons)
                pair.Value.EnableInClassList("is-chosen", pair.Key == _selectedTheme.Key);
        }

        private void BuildFocusControls()
        {
            _focusRow.EnableInClassList("hidden", !_selectedTheme.PicksArchetype);
            if (!_selectedTheme.PicksArchetype) return;

            string previousConcept = _conceptField?.value ?? "";
            _focusControls.Clear();
            _focusChoice = new Choice<PackFocus>("방식", new[]
            {
                (PackFocus.Existing, "기존 카드군 집중"),
                (PackFocus.New, "새 카드군 창설"),
                (PackFocus.None, "카드군 없는 카드만"),
            })
            { name = "boosterFocus" }.With("filter", "filter--archetype");
            _focusChoice.Select(_selectedFocus);
            _focusChoice.RegisterValueChangedCallback(_ =>
            {
                _selectedFocus = _focusChoice.Selected;
                UpdateFocusVisibility();
            });
            _focusControls.Add(_focusChoice);

            var archetypes = _collection.Archetypes;
            if (_selectedArchetype == null || !archetypes.Any(a => a.Id == _selectedArchetype.Id))
                _selectedArchetype = CardPack.FavoriteArchetype(_collection);

            _archetypeChoice = null;
            if (archetypes.Count > 0)
            {
                _archetypeChoice = new Choice<Archetype>("카드군", archetypes.Select(a => (a, a.Name)).ToList())
                { name = "boosterArchetype" }.With("filter", "filter--archetype");
                _archetypeChoice.Select(_selectedArchetype);
                _archetypeChoice.RegisterValueChangedCallback(_ => _selectedArchetype = _archetypeChoice.Selected);
                _focusControls.Add(_archetypeChoice);
            }

            if (_conceptField != null) _conceptField.RemoveFromHierarchy();
            _conceptField = new TextField("새 카드군 컨셉 (비우면 AI가 정합니다)")
            {
                name = "boosterConcept",
                value = previousConcept,
                maxLength = PackOrder.MaxConceptLength,
                multiline = true,
                verticalScrollerVisibility = ScrollerVisibility.Auto,
            }.With("field", "booster-concept");
            // flex-wrap 줄 안에 두면 긴 글에서 칸이 줄바꿈되며 높이가 눌린다. 따로 한 줄에 두어 높이를 지킨다.
            _focusRow.Insert(1, _conceptField);
            UpdateFocusVisibility();
        }

        private void UpdateFocusVisibility()
        {
            if (_archetypeChoice != null)
                _archetypeChoice.EnableInClassList("hidden", _selectedFocus != PackFocus.Existing);
            if (_conceptField != null)
                _conceptField.EnableInClassList("hidden", _selectedFocus != PackFocus.New);

            if (_selectedFocus == PackFocus.Existing && _collection.Archetypes.Count == 0)
                _focusNote.text = "보유한 카드군이 없어 소속 없음 카드로 열립니다.";
            else if (_selectedFocus == PackFocus.New)
                _focusNote.text = "첫 칸에서 새 카드군을 만들고, 뒤 칸에서는 그 카드군과 범용 카드가 나옵니다.";
            else if (_selectedFocus == PackFocus.None)
                _focusNote.text = "어느 덱에나 넣을 수 있는 카드군 없는 카드만 나옵니다.";
            else
                _focusNote.text = "고른 카드군과 어느 덱에나 넣는 카드가 함께 나옵니다.";
        }

        private void BuildRarityToggles()
        {
            _rarityRow.Clear();
            _rarityRow.Add(new Label("그림 그릴 등급").With("booster-rarities__label"));
            foreach (var (key, label) in CardText.RarityNames)
            {
                // 생성자에 label을 넘기면 왼쪽 필드 이름표 폭 때문에 체크 상자가 다음 등급 쪽으로 밀린다.
                var toggle = new Toggle
                {
                    name = $"boosterArt_{key}",
                    text = label,
                    value = _settingsPanel.Current.DrawsInPack(key),
                }.With("booster-rarities__toggle");
                toggle.RegisterValueChangedCallback(_ => SaveRaritySelection());
                _rarityRow.Add(toggle);
            }
        }

        private void SaveRaritySelection()
        {
            var picked = new List<string>();
            foreach (var (key, _) in CardText.RarityNames)
            {
                var toggle = _rarityRow.Q<Toggle>($"boosterArt_{key}");
                if (toggle != null && toggle.value) picked.Add(key);
            }
            string error = _settingsPanel.SavePackArtRarities(picked);
            if (error != null)
                _status.text = $"그림 등급 설정을 파일로 저장하지 못해 이번에 켜 둔 동안만 씁니다: {error}";
        }

        internal void ShowCosts()
        {
            var settings = _settingsPanel.Current;
            var target = settings.Target();
            string llm = target.Model.Length == 0
                ? $"{target.Provider.Label}에서 쓸 모델을 AI 설정에서 골라 주세요."
                : target.Provider.IsLocal
                ? $"{target.Provider.Label}의 {target.Model} 모델 (무료)"
                : $"{target.Provider.Label}의 {target.Model} 모델 (호출마다 요금 청구)";

            string art;
            if (string.IsNullOrWhiteSpace(settings.NovelAiKey))
            {
                art = "NovelAI 키가 없어 그림 없이 만듭니다.";
            }
            else
            {
                var rarities = CardText.RarityNames.Where(r => settings.DrawsInPack(r.Rarity)).Select(r => r.Name).ToList();
                art = rarities.Count == 0
                    ? "선택한 등급이 없어 그림 없이 만듭니다."
                    : $"{ArtSizes.Get(settings.ArtSize).Label} · 그림 대상: {string.Join(", ", rarities)}";
            }
            _cost.text = $"{llm}  |  {art}";
        }

        private PackOrder BuildOrder() => new PackOrder
        {
            Theme = _selectedTheme,
            Focus = _selectedTheme.PicksArchetype ? _selectedFocus : PackFocus.None,
            Archetype = _selectedTheme.PicksArchetype && _selectedFocus == PackFocus.Existing ? _selectedArchetype : null,
            NewConcept = _selectedTheme.PicksArchetype && _selectedFocus == PackFocus.New ? _conceptField?.value : null,
            Flavor = CardText.Flavor.ActiveForge,
        };

        // ── 진행 표시와 타이머 ───────────────────────────────────

        private void BuildPips()
        {
            _pipViews.Clear();
            _pips.Clear();
            for (int i = 0; i < CardPack.Size; i++)
            {
                var pip = new VisualElement().With("pack-pip");
                _pipViews.Add(pip);
                _pips.Add(pip);
            }
        }

        private void UpdatePips()
        {
            int opened = _session?.Cards.Count ?? 0;
            bool busy = _work != null;
            for (int i = 0; i < _pipViews.Count; i++)
            {
                var pip = _pipViews[i];
                var card = _session != null && i < opened ? _session.Cards[i] : null;
                pip.EnableInClassList("is-done", card != null && !card.IsDuplicate && card.ArtProblem == null);
                pip.EnableInClassList("is-dup", card != null && card.IsDuplicate);
                pip.EnableInClassList("is-warn", card != null && card.ArtProblem != null);
                pip.EnableInClassList("is-active", busy && i == opened);
            }
        }

        private void StartTimer()
        {
            _openStartedUtc = DateTime.UtcNow;
            _timerRunning = true;
            UpdateElapsed();
            _timer?.Pause();
            _timer = _root.schedule.Execute(UpdateElapsed).Every(1000);
        }

        private void StopTimer()
        {
            if (_timer != null)
            {
                _timer.Pause();
                _timer = null;
            }
            if (_timerRunning)
            {
                _elapsedBeforeRun += DateTime.UtcNow - _openStartedUtc;
                _timerRunning = false;
            }
        }

        private void UpdateElapsed()
        {
            var total = _elapsedBeforeRun + (_timerRunning ? DateTime.UtcNow - _openStartedUtc : TimeSpan.Zero);
            _elapsedLabel.text = $"{(int)total.TotalMinutes:00}:{total.Seconds:00}";
        }

        // ── 카드 슬롯과 공개 연출 ────────────────────────────────

        private void BuildEmptySlots()
        {
            _slots.Clear();
            _slotRow.Clear();
            for (int i = 0; i < CardPack.Size; i++)
            {
                int slotIndex = i;
                var view = new SlotView(slotIndex,
                    onInspect: () => Inspect(slotIndex),
                    onTogglePick: () => TogglePick(slotIndex),
                    onKeywords: () =>
                    {
                        var pulled = FindPulled(slotIndex);
                        if (pulled != null && _onKeywords != null) _onKeywords(pulled.Card, pulled.Archetype);
                    });
                _slots.Add(view);
                _slotRow.Add(view);
            }
        }

        private void OnCardOpened(PulledCard pulled)
        {
            _store.RecordIdeas(pulled.Ideas, pulled.Card.Name);
            if (pulled.Art != null)
            {
                ReplaceTexture(pulled.Slot, CardArt.Load(pulled.Art));
            }
            else if (pulled.IsDuplicate)
            {
                byte[] stored = _store.LoadArt(pulled.Card.Id);
                if (stored != null) ReplaceTexture(pulled.Slot, CardArt.Load(stored));
            }

            // 이미 3장 찬 카드도 고르면 가루가 되므로 처음부터 모두 골라 둔다.
            _selectedSlots.Add(pulled.Slot);
            var openInfo = OwnedBeforeOpen(pulled);
            _ownedOnOpen[pulled.Slot] = openInfo;
            int dustValue = openInfo.Owned >= CardCollection.MaxCopies ? openInfo.Dust : 0;

            bool hasPartner = pulled.EvolvedFrom != null;
            _slots[pulled.Slot].Reveal(pulled, isEvolved: hasPartner, isEvolveBase: false, isPicked: _selectedSlots.Contains(pulled.Slot), dustValue: dustValue);
            if (hasPartner)
            {
                int baseSlot = pulled.EvolvedFrom.Slot;
                int baseDust = _ownedOnOpen.TryGetValue(baseSlot, out var baseInfo) && baseInfo.Owned >= CardCollection.MaxCopies ? baseInfo.Dust : 0;
                // 뒤 카드가 나오면서 앞 카드의 EvolvesTo와 EvolveCondition이 채워지므로 다시 그린다.
                _slots[baseSlot].Redraw(pulled.EvolvedFrom, isEvolved: false, isEvolveBase: true, isPicked: _selectedSlots.Contains(baseSlot), dustValue: baseDust);
                if (_inspectedSlot == baseSlot) Inspect(baseSlot);
            }

            Inspect(pulled.Slot);
            UpdatePips();
            RefreshControls();
        }

        private (int Owned, int Dust) OwnedBeforeOpen(PulledCard pulled)
        {
            if (pulled.IsDuplicate) return (CardCollection.Owned(pulled.Card), Dust.ValueOf(pulled.Card.Rarity));
            string theme = pulled.Card.ThemeId ?? "";
            var existing = _collection.Find(pulled.Card.Id)
                ?? _collection.Cards.FirstOrDefault(c => c.Name == pulled.Card.Name && (c.ThemeId ?? "") == theme);
            return existing == null ? (0, 0) : (CardCollection.Owned(existing), Dust.ValueOf(existing.Rarity));
        }

        private void Inspect(int slotIndex)
        {
            var pulled = FindPulled(slotIndex);
            if (pulled == null) return;
            _inspectedSlot = slotIndex;
            foreach (var s in _slots) s.SetInspected(s.Index == slotIndex);
            _textures.TryGetValue(slotIndex, out var art);
            _detail.Show(pulled.Card, pulled.Archetype, art);
            _ownedOnOpen.TryGetValue(slotIndex, out var openInfo);
            _notes.text = DescribePulled(pulled, openInfo.Owned, openInfo.Dust);
        }

        private static string DescribePulled(PulledCard pulled, int ownedBefore, int dustValue)
        {
            var lines = new List<string>();
            if (pulled.IsNewArchetype && pulled.Archetype != null)
                lines.Add($"새 카드군 [{pulled.Archetype.Name}]\n{pulled.Archetype.Concept}");
            if (pulled.NewRace != null) lines.Add($"새 종족 [{pulled.NewRace.Name}]");
            if (ownedBefore >= CardCollection.MaxCopies)
                lines.Add($"이미 {CardCollection.MaxCopies}장을 모두 가지고 있어, 고르면 가루 {dustValue}개로 바뀝니다. (현재 {ownedBefore}/{CardCollection.MaxCopies}장 보유)");
            else if (pulled.IsDuplicate)
                lines.Add($"이미 가진 카드입니다. (현재 {ownedBefore}/{CardCollection.MaxCopies}장 보유)");
            if (pulled.EvolvedFrom != null)
                lines.Add($"[{pulled.EvolvedFrom.Card.Name}]의 진화형입니다. 두 카드를 함께 저장해야 진화 연결이 남습니다.");
            if (!string.IsNullOrEmpty(pulled.Card.EvolvesTo))
                lines.Add(CardText.Flavor.Text(CardText.Evolution(pulled.Card)) + " (진화형과 함께 저장할 때만 유지됩니다)");
            if (!string.IsNullOrEmpty(pulled.ArtProblem))
                lines.Add($"그림을 그리지 못했습니다: {pulled.ArtProblem}");
            if (pulled.Notes != null && pulled.Notes.Count > 0)
                lines.Add("규칙에 맞추며 바꾼 것\n" + string.Join("\n", pulled.Notes.Distinct().Select(n => "· " + CardText.Flavor.Text(n))));
            return lines.Count > 0 ? string.Join("\n\n", lines) : "AI의 기획을 그대로 썼습니다.";
        }

        private void TogglePick(int slotIndex)
        {
            if (_work != null || _session == null || _session.IsKept) return;
            var pulled = FindPulled(slotIndex);
            if (pulled == null) return;
            if (!_selectedSlots.Remove(slotIndex)) _selectedSlots.Add(slotIndex);
            _slots[slotIndex].SetPicked(_selectedSlots.Contains(slotIndex));
            Inspect(slotIndex);
            RefreshControls();
        }

        private void SetAllSelected(bool selected)
        {
            if (_work != null || _session == null || _session.IsKept) return;
            foreach (var pulled in _session.Cards)
            {
                if (selected) _selectedSlots.Add(pulled.Slot);
                else _selectedSlots.Remove(pulled.Slot);
                _slots[pulled.Slot].SetPicked(selected);
            }
            RefreshControls();
        }

        private PulledCard FindPulled(int slotIndex) =>
            _session?.Cards.FirstOrDefault(c => c.Slot == slotIndex);

        private void ReplaceTexture(int slotIndex, Texture2D texture)
        {
            if (_textures.TryGetValue(slotIndex, out var previous) && previous != null)
                UnityEngine.Object.Destroy(previous);
            if (texture != null) _textures[slotIndex] = texture;
            else _textures.Remove(slotIndex);
        }

        private void DropTextures()
        {
            foreach (var texture in _textures.Values)
                if (texture != null) UnityEngine.Object.Destroy(texture);
            _textures.Clear();
        }

        // ── 열기, 멈추기, 저장, 새 팩 ────────────────────────────

        private async void OpenOrResume()
        {
            if (_work != null || (_session != null && (_session.IsComplete || _session.IsKept))) return;
            if (_session == null)
            {
                _session = new PackSession(_http, BuildOrder(), _collection, CardArt.Shrink);
                _elapsedBeforeRun = TimeSpan.Zero;
            }
            _discardArmed = false;
            var work = _work = new CancellationTokenSource();
            StartTimer();
            _status.text = "카드팩을 열고 있습니다… 한 장에 1분쯤 걸릴 수 있습니다.";
            _progressText.text = $"{_session.Cards.Count + 1}/{CardPack.Size} 준비 중…";
            RefreshControls();
            try
            {
                await _session.Open(_settingsPanel.Current,
                    text =>
                    {
                        _progressText.text = text;
                        _status.text = text;
                    },
                    OnCardOpened,
                    work.Token);
                _status.text = "다섯 장이 모두 열렸습니다. 남길 카드를 골라 저장하세요.";
                _progressText.text = "개봉 완료";
            }
            catch (OperationCanceledException)
            {
                _status.text = _session.Cards.Count > 0
                    ? $"멈췄습니다. {_session.Cards.Count}장까지 열렸고, 이어 열기를 누르면 남은 칸부터 계속 엽니다."
                    : "멈췄습니다. 이어 열기를 누르면 다시 엽니다.";
                _progressText.text = "일시 정지";
            }
            catch (AiException e)
            {
                _status.text = e.Message;
                _progressText.text = "오류로 중단됨 (이어 열기 가능)";
            }
            catch (Exception e)
            {
                // async void에서 새어 나간 예외는 화면에 아무 흔적도 남기지 않는다.
                Debug.LogException(e);
                _status.text = "예상하지 못한 문제가 생겼습니다. 이어 열기로 다시 해 보세요.";
                _progressText.text = "예기치 않은 오류";
            }
            finally
            {
                StopTimer();
                _work = null;
                work.Dispose();
                UpdateElapsed();
                UpdatePips();
                RefreshControls();
            }
        }

        private void Stop() => _work?.Cancel();

        private void Keep()
        {
            if (_work != null || _session == null || _session.IsKept) return;
            var picked = _session.Cards.Where(c => _selectedSlots.Contains(c.Slot)).ToList();
            if (picked.Count == 0) return;

            var hadNewArchetypes = picked.Where(p => p.IsNewArchetype && p.Archetype != null).Select(p => p.Archetype).ToList();
            var droppedEvolves = picked
                .Where(p => !string.IsNullOrEmpty(p.Card.EvolvesTo)
                    && picked.All(other => other.Card.Name != p.Card.EvolvesTo)
                    && _collection.Cards.All(other => other.Name != p.Card.EvolvesTo))
                .Select(p => p.Card.Name)
                .ToList();

            KeepResult result = null;
            try
            {
                result = _session.Keep(picked, _collection, _store, _toDeck.value);
                _status.text = SummarizeKeep(result, hadNewArchetypes, droppedEvolves);
            }
            catch (Exception e) when (e is IOException || e is UnauthorizedAccessException)
            {
                _status.text = $"보관함에는 넣었지만 파일로 저장하지 못했습니다: {e.Message}";
            }
            _discardArmed = false;
            BuildFocusControls();
            RefreshControls();
        }

        private static string SummarizeKeep(KeepResult result, List<Archetype> newArchetypes, List<string> droppedEvolves)
        {
            var parts = new List<string>();
            if (result.Added.Count > 0) parts.Add($"새 카드 {result.Added.Count}장");
            if (result.Copied.Count > 0) parts.Add($"보유 수 +1 {result.Copied.Count}장");
            if (result.Full.Count > 0) parts.Add($"이미 3장이라 가루 {result.Dust}개로 바뀐 카드 {result.Full.Count}장");
            string summary = parts.Count > 0 ? $"보관함에 반영했습니다: {string.Join(", ", parts)}." : "바뀐 카드가 없습니다.";
            if (result.InDeck > 0) summary += $" 출전 덱에도 {result.InDeck}장 넣었습니다.";
            var keptArchetypes = newArchetypes.Where(a => result.Added.Any(c => c.ThemeId == a.Id)).Select(a => a.Name).ToList();
            if (keptArchetypes.Count > 0) summary += $" 새 카드군 [{string.Join(", ", keptArchetypes)}] 추가.";
            if (droppedEvolves.Count > 0) summary += $" 진화형을 고르지 않아 [{string.Join(", ", droppedEvolves)}]의 진화 연결을 비웠습니다.";
            return summary;
        }

        private void RequestReset()
        {
            if (_work != null) return;
            if (_session != null && _session.Cards.Count > 0 && !_session.IsKept && !_discardArmed)
            {
                _discardArmed = true;
                RefreshControls();
                return;
            }
            ResetPack();
        }

        private void DisarmReset()
        {
            if (!_discardArmed) return;
            _discardArmed = false;
            RefreshControls();
        }

        private void ResetPack()
        {
            StopTimer();
            _session = null;
            _selectedSlots.Clear();
            _ownedOnOpen.Clear();
            _inspectedSlot = null;
            _discardArmed = false;
            _elapsedBeforeRun = TimeSpan.Zero;
            DropTextures();
            BuildEmptySlots();
            BuildFocusControls();
            UpdatePips();
            _elapsedLabel.text = "00:00";
            _progressText.text = "";
            _notes.text = "";
            _status.text = "";
            _detail.Show(Hint);
            RefreshControls();
        }

        private void RefreshControls()
        {
            bool busy = _work != null;
            bool hasSession = _session != null;
            bool complete = _session?.IsComplete ?? false;
            bool kept = _session?.IsKept ?? false;
            int opened = _session?.Cards.Count ?? 0;

            _themeRow.SetEnabled(!hasSession);
            _focusControls.SetEnabled(!hasSession);
            _conceptField?.SetEnabled(!hasSession);
            _rarityRow.SetEnabled(!busy);

            _progressBar.EnableInClassList("hidden", !busy && !hasSession);
            _stopButton.EnableInClassList("hidden", !busy);

            bool canOpen = !busy && !kept && !complete;
            _openButton.SetEnabled(canOpen);
            _openButton.text = !hasSession
                ? "팩 열기"
                : complete
                ? "개봉 완료"
                : $"이어 열기 ({CardPack.Size - opened}장 남음)";

            bool canPick = !busy && hasSession && opened > 0 && !kept;
            _pickAllButton.EnableInClassList("hidden", !canPick);
            _clearPickButton.EnableInClassList("hidden", !canPick);
            _toDeck.SetEnabled(canPick);

            _keepButton.SetEnabled(canPick && _selectedSlots.Count > 0);
            _keepButton.text = kept
                ? "저장 완료"
                : $"고른 {_selectedSlots.Count}장 보관함에 저장";

            _newPackButton.EnableInClassList("hidden", !hasSession || busy);
            _newPackButton.text = _discardArmed ? "저장 안 하고 새로 준비?" : "새 팩 준비";
            _dustLabel.text = $"보유 가루 {_collection.Dust}";

            for (int i = 0; i < _slots.Count; i++)
            {
                _slots[i].SetGenerating(busy && i == opened);
                _slots[i].SetPickEnabled(canPick);
            }
            UpdatePips();
        }

        // ── 한 칸 뷰 ─────────────────────────────────────────────

        private sealed class SlotView : VisualElement
        {
            private readonly VisualElement _bannerHost = new VisualElement().With("pack-slot__banner-host");
            private readonly Label _banner = new Label().With("pack-slot__banner", "hidden");
            private readonly VisualElement _badges = new VisualElement().With("pack-slot__badges");
            private readonly VisualElement _stage = new VisualElement().With("pack-slot__stage");
            private readonly VisualElement _back = new VisualElement().With("pack-slot__back");
            private readonly VisualElement _face = new VisualElement().With("pack-slot__face", "hidden");
            private readonly Button _pickButton;
            private readonly Action _onInspect;
            private readonly Action _onTogglePick;
            private bool _revealed;
            private bool _pickEnabled;
            private string _rarityClass;

            public int Index { get; }

            public SlotView(int index, Action onInspect, Action onTogglePick, Action onKeywords)
            {
                Index = index;
                _onInspect = onInspect;
                _onTogglePick = onTogglePick;
                name = $"packSlot_{index}";
                this.With("pack-slot");

                _back.Add(new Label("◆").With("pack-card-back__crest"));
                _back.Add(new Label((index + 1).ToString()).With("pack-card-back__index"));
                if (index == CardPack.Size - 1)
                    _back.Add(new Label("레어 이상").With("pack-card-back__guarantee"));

                _stage.Add(_back);
                _stage.Add(_face);
                _stage.RegisterCallback<PointerEnterEvent>(_ => { if (_revealed) _onInspect(); });
                _stage.RegisterCallback<ClickEvent>(_ =>
                {
                    if (!_revealed) return;
                    _onInspect();
                    if (_pickEnabled) _onTogglePick();
                });
                KeywordWindow.BindRightClick(_stage, () =>
                {
                    if (_revealed) onKeywords?.Invoke();
                });

                _pickButton = new Button(() => _onTogglePick())
                {
                    name = $"packPick_{index}",
                    text = "대기 중",
                }.With("button", "pack-slot__pick");
                _pickButton.SetEnabled(false);

                _bannerHost.Add(_banner);
                Add(_bannerHost);
                Add(_badges);
                Add(_stage);
                Add(_pickButton);
            }

            public void SetGenerating(bool generating) =>
                EnableInClassList("is-generating", generating && !_revealed);

            public void SetInspected(bool inspected) =>
                EnableInClassList("is-inspected", inspected);

            public void SetPickEnabled(bool enabled)
            {
                _pickEnabled = enabled;
                _pickButton.SetEnabled(enabled && _revealed);
            }

            public void SetPicked(bool picked)
            {
                EnableInClassList("is-picked-slot", picked);
                _pickButton.EnableInClassList("is-selected-pick", picked);
                if (_revealed) _pickButton.text = picked ? "선택됨" : "제외";
            }

            public void Reveal(PulledCard pulled, bool isEvolved, bool isEvolveBase, bool isPicked, int dustValue)
            {
                _revealed = true;
                EnableInClassList("is-generating", false);
                _back.AddToClassList("hidden");
                _face.RemoveFromClassList("hidden");

                string rarity = RarityRules.Get(pulled.Card.Rarity).Key;
                ApplyRarityStyle(rarity);
                Fill(pulled, isEvolved, isEvolveBase, dustValue);
                SetPicked(isPicked);

                // 등급마다 뒤집히는 속도와 튀어 오르는 크기를 달리한다.
                _face.AddToClassList("pack-slot--flip-start");
                _stage.AddToClassList("pack-slot--flash");
                int settleMs = rarity == "legendary" ? 760 : rarity == "epic" ? 560 : rarity == "rare" ? 420 : 280;
                _face.schedule.Execute(() =>
                {
                    _face.RemoveFromClassList("pack-slot--flip-start");
                    if (rarity != "common") _stage.AddToClassList("pack-slot--pop");
                }).StartingIn(40);
                _face.schedule.Execute(() =>
                {
                    _stage.RemoveFromClassList("pack-slot--pop");
                    _stage.RemoveFromClassList("pack-slot--flash");
                }).StartingIn(settleMs);

                if (rarity == "legendary" || rarity == "epic")
                {
                    _banner.text = CardText.RarityName(rarity) + "!";
                    _banner.RemoveFromClassList("hidden");
                    _banner.schedule.Execute(() => _banner.AddToClassList("hidden")).StartingIn(settleMs + 900);
                }
            }

            public void Redraw(PulledCard pulled, bool isEvolved, bool isEvolveBase, bool isPicked, int dustValue)
            {
                Fill(pulled, isEvolved, isEvolveBase, dustValue);
                SetPicked(isPicked);
            }

            private void Fill(PulledCard pulled, bool isEvolved, bool isEvolveBase, int dustValue)
            {
                _face.Clear();
                _face.Add(new CardView(pulled.Card, pulled.Archetype));

                _badges.Clear();
                string rarity = RarityRules.Get(pulled.Card.Rarity).Key;
                _badges.Add(new Label(CardText.RarityName(rarity)).With("pack-badge", $"pack-badge--{rarity}"));
                if (pulled.IsNewArchetype) _badges.Add(new Label("새 카드군").With("pack-badge", "pack-badge--new"));
                if (pulled.IsDuplicate) _badges.Add(new Label("중복").With("pack-badge", "pack-badge--dup"));
                if (dustValue > 0) _badges.Add(new Label($"가루 +{dustValue}").With("pack-badge", "pack-badge--dust"));
                if (isEvolveBase) _badges.Add(new Label("진화 전").With("pack-badge", "pack-badge--evolve"));
                if (isEvolved) _badges.Add(new Label("진화형").With("pack-badge", "pack-badge--evolve"));
                if (!string.IsNullOrEmpty(pulled.ArtProblem)) _badges.Add(new Label("그림 실패").With("pack-badge", "pack-badge--warn"));
                EnableInClassList("is-evolve-pair", isEvolveBase || isEvolved);
            }

            private void ApplyRarityStyle(string rarity)
            {
                if (!string.IsNullOrEmpty(_rarityClass)) RemoveFromClassList(_rarityClass);
                _rarityClass = $"rarity--{rarity}";
                AddToClassList(_rarityClass);
            }
        }
    }
}
