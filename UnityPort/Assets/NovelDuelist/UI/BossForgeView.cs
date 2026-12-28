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
    /// 보스 연성 화면. AI 또는 기본값으로 보스를 만들고, 이름·체력·대사와 그림을 다듬어 저장하거나 바로 싸운다.
    /// 요금이 들 수 있는 일은 모두 버튼을 눌러야만 일어난다.
    /// </summary>
    internal sealed class BossForgeView : IDisposable
    {
        private const string Hint = "어떤 보스를 만들고 싶은지 적고 만들기를 누르세요. AI 없이 바로 만들 수도 있습니다.";

        /// <summary>내 컴퓨터의 큰 모델은 몇 분이 걸리기도 한다.</summary>
        private static readonly TimeSpan Timeout = TimeSpan.FromMinutes(10);

        private readonly CardCollection _collection;
        private readonly CollectionStore _store;
        private readonly HttpClient _http;
        private readonly BossPlanner _planner;
        private readonly ArtPlanner _artPlanner;
        private readonly NovelAiClient _novelAi;
        private readonly AiSettingsPanel _settingsPanel;
        private readonly System.Random _random = new System.Random();
        private readonly Action _onBossesChanged;
        private readonly Action<BossDefinition> _onFight;
        private readonly BossDetail _detail;

        private readonly TextField _concept;
        private readonly VisualElement _styleRow;
        private readonly Label _styleDesc;
        private readonly VisualElement _options;
        private readonly TextField _name;
        private readonly Button _planButton;
        private readonly Button _withoutAiButton;
        private readonly Button _stopButton;
        private readonly Label _planCost;
        private readonly Label _status;
        private readonly VisualElement _result;
        private readonly VisualElement _previewSlot;
        private readonly Label _notes;
        private readonly TextField _editName;
        private readonly IntegerField _editHp;
        private readonly Label _editHpNote;
        private readonly TextField _editDialogueStart;
        private readonly TextField _editDialogueLowHp;
        private readonly TextField _artPrompt;
        private readonly Button _rewriteButton;
        private readonly Button _drawButton;
        private readonly Label _drawCost;
        private readonly Button _remakeButton;
        private readonly Button _saveButton;
        private readonly Button _saveAndFightButton;

        private Choice<BossStyle> _styleChoice;
        private Choice<string> _elementChoice;
        private Choice<Archetype> _archetypeChoice;

        private ForgedBoss _forged;
        private string _forgedConcept;
        private bool _madeWithoutAi;
        private string _artNegative;
        private byte[] _art;
        private Texture2D _artTexture;
        private CancellationTokenSource _work;

        public BossForgeView(VisualElement root, CardCollection collection, CollectionStore store, AiSettingsPanel settingsPanel,
            HttpMessageHandler handler, Action onBossesChanged, Action<BossDefinition> onFight, Action onClose)
        {
            _collection = collection;
            _store = store;
            _http = handler == null ? new HttpClient() : new HttpClient(handler, disposeHandler: false);
            _http.Timeout = Timeout;
            _planner = new BossPlanner(_http, _random);
            _artPlanner = new ArtPlanner(_http, _random);
            _novelAi = new NovelAiClient(_http);
            _settingsPanel = settingsPanel;
            _onBossesChanged = onBossesChanged;
            _onFight = onFight;

            _detail = new BossDetail(root.Q("bossForgeDetail"));
            _concept = root.Q<TextField>("bossConcept");
            _styleRow = root.Q("bossStyleRow");
            _styleDesc = root.Q<Label>("bossStyleDesc");
            _options = root.Q("bossOptions");
            _name = root.Q<TextField>("bossName");
            _planButton = root.Q<Button>("bossPlanButton");
            _withoutAiButton = root.Q<Button>("bossWithoutAiButton");
            _stopButton = root.Q<Button>("bossStopButton");
            _planCost = root.Q<Label>("bossForgeCost");
            _status = root.Q<Label>("bossForgeStatus");
            _result = root.Q("bossForgeResult");
            _previewSlot = root.Q("bossCardPreview");
            _notes = root.Q<Label>("bossForgeNotes");
            _editName = root.Q<TextField>("bossEditName");
            _editHp = root.Q<IntegerField>("bossEditHp");
            _editHpNote = root.Q<Label>("bossEditHpNote");
            _editDialogueStart = root.Q<TextField>("bossEditDialogueStart");
            _editDialogueLowHp = root.Q<TextField>("bossEditDialogueLowHp");
            _artPrompt = root.Q<TextField>("bossArtPrompt");
            _rewriteButton = root.Q<Button>("bossRewriteArtButton");
            _drawButton = root.Q<Button>("bossDrawButton");
            _drawCost = root.Q<Label>("bossDrawCost");
            _remakeButton = root.Q<Button>("bossRemakeButton");
            _saveButton = root.Q<Button>("bossSaveButton");
            _saveAndFightButton = root.Q<Button>("bossSaveAndFightButton");

            _name.maxLength = CardNaming.MaxLength;
            _editName.maxLength = CardNaming.MaxLength;
            _editDialogueStart.maxLength = BossForge.MaxDialogueLength;
            _editDialogueLowHp.maxLength = BossForge.MaxDialogueLength;

            _editName.RegisterValueChangedCallback(_ => RefreshPreview());
            _editHp.RegisterValueChangedCallback(_ => RefreshPreview());
            _editDialogueStart.RegisterValueChangedCallback(_ => RefreshPreview());
            _editDialogueLowHp.RegisterValueChangedCallback(_ => RefreshPreview());

            _planButton.clicked += () => Run(Plan);
            _withoutAiButton.clicked += MakeWithoutAi;
            _remakeButton.clicked += Remake;
            _rewriteButton.clicked += () => Run(WriteArtPrompt);
            _drawButton.clicked += () => Run(Draw);
            _stopButton.clicked += Stop;
            _saveButton.clicked += () => Save(fight: false);
            _saveAndFightButton.clicked += () => Save(fight: true);
            root.Q<Button>("openBossSettingsButton").clicked += _settingsPanel.Open;
            root.Q<Button>("closeBossForgeButton").clicked += () =>
            {
                Stop();
                onClose();
            };
        }

        public void Open()
        {
            _status.text = "";
            _settingsPanel.Close();
            BuildOptions();
            ShowCosts();
            RefreshSaveButtons();
            if (_forged == null) _detail.Show(Hint);
            else RefreshPreview();
        }

        public void Dispose()
        {
            Stop();
            _http.Dispose();
            DropArt();
        }

        // ── 주문 ─────────────────────────────────────────────────

        /// <summary>카드군과 팩 용어는 바뀔 수 있으므로 열 때마다 새로 만든다.</summary>
        private void BuildOptions()
        {
            _styleRow.Clear();
            _styleChoice = new Choice<BossStyle>("성향", new[] { ((BossStyle)null, "무작위 (추첨)") }
                .Concat(BossStyle.All.Select(s => (s, s.Name))).ToList())
            { name = "bossStyleChoice" }.With("filter", "filter--archetype");
            _styleChoice.RegisterValueChangedCallback(_ => UpdateStyleDescription());
            _styleRow.Add(_styleChoice);
            UpdateStyleDescription();

            _options.Clear();
            _elementChoice = AddOption(new Choice<string>("속성", new[] { ((string)null, "카드군 / AI가 정함") }
                .Concat(CardText.ElementNames).ToList())
            { name = "bossElementChoice" });
            _archetypeChoice = AddOption(new Choice<Archetype>("카드군", new[] { ((Archetype)null, "속성에 맞는 카드군") }
                .Concat(_collection.Archetypes.Select(a => (a, a.Name))).ToList())
            { name = "bossArchetypeChoice" }.With("filter--archetype"));
        }

        private T AddOption<T>(T choice) where T : VisualElement
        {
            _options.Add(choice.With("filter"));
            return choice;
        }

        private void UpdateStyleDescription()
        {
            var style = _styleChoice?.Selected;
            _styleDesc.text = style == null
                ? CardText.Flavor.Text("다섯 가지 성향 가운데 하나를 무작위로 뽑습니다.")
                : CardText.Flavor.Text($"{style.Description} (체력 {style.Hp.Min}~{style.Hp.Max} · 방어막 {style.Shield})");
        }

        private BossRequest ReadRequest() => new BossRequest
        {
            Concept = _concept.value,
            Style = _styleChoice.Selected,
            Element = _elementChoice.Selected,
            Name = _name.value,
            Archetype = _archetypeChoice.Selected,
            Flavor = CardText.Flavor.ActiveForge,
        };

        internal void ShowCosts()
        {
            var target = _settingsPanel.Current.Target();
            _planCost.text = target.Model.Length == 0
                ? $"{target.Provider.Label}에서 쓸 모델을 AI 설정에서 골라 주세요. AI 없이도 만들 수 있습니다."
                : target.Provider.IsLocal
                ? $"{target.Provider.Label}의 {target.Model} 모델을 씁니다. 요금은 들지 않습니다."
                : $"{target.Provider.Label}의 {target.Model} 모델을 씁니다. 누를 때마다 그 계정에 요금이 청구되고, 어긋난 답이 오면 한 번 더 묻습니다.";
            _drawCost.text = string.IsNullOrWhiteSpace(_settingsPanel.Current.NovelAiKey)
                ? "그림을 그리려면 AI 설정에 NovelAI 키를 넣어 주세요. 그림 없이도 저장할 수 있습니다."
                : $"{ArtSizes.Get(_settingsPanel.Current.ArtSize).Label}. Opus 구독이면 크레딧이 들지 않는 크기이고, 다른 구독은 누를 때마다 크레딧이 듭니다.";
        }

        // ── 만들기와 그림 ────────────────────────────────────────

        /// <summary>한 번에 하나만 시킨다. 끝나거나 멈추면 버튼을 되돌린다.</summary>
        private async void Run(Func<CancellationToken, Task> job)
        {
            if (_work != null) return;
            var work = _work = new CancellationTokenSource();
            SetBusy(true);
            try
            {
                await job(work.Token);
            }
            catch (OperationCanceledException)
            {
                _status.text = "멈췄습니다.";
            }
            catch (AiException e)
            {
                _status.text = e.Message;
            }
            catch (Exception e)
            {
                // async void에서 새어 나간 예외는 화면에 아무 흔적도 남기지 않는다.
                Debug.LogException(e);
                _status.text = "예상하지 못한 문제가 생겼습니다. 다시 해 보세요.";
            }
            finally
            {
                _work = null;
                work.Dispose();
                SetBusy(false);
            }
        }

        private void Stop() => _work?.Cancel();

        private void SetBusy(bool busy)
        {
            _planButton.SetEnabled(!busy);
            _withoutAiButton.SetEnabled(!busy);
            _remakeButton.SetEnabled(!busy);
            _rewriteButton.SetEnabled(!busy);
            _drawButton.SetEnabled(!busy);
            _stopButton.EnableInClassList("hidden", !busy);
            if (busy)
            {
                _saveButton.SetEnabled(false);
                _saveAndFightButton.SetEnabled(false);
            }
            else
            {
                RefreshSaveButtons();
            }
        }

        private void RefreshSaveButtons()
        {
            bool canSave = _work == null && _forged != null;
            _saveButton.SetEnabled(canSave);
            _saveAndFightButton.SetEnabled(canSave && _collection.Deck.Count > 0);
        }

        private void Remake()
        {
            if (_madeWithoutAi) MakeWithoutAi();
            else Run(Plan);
        }

        private async Task Plan(CancellationToken cancel)
        {
            string concept = _concept.value;
            var forged = await _planner.Forge(ReadRequest(), _settingsPanel.Current, text => _status.text = text, cancel);
            cancel.ThrowIfCancellationRequested();
            AcceptForged(forged, concept, withoutAi: false);
            await WriteArtPrompt(cancel);
            _status.text = "보스 기획이 끝났습니다. 다듬어 저장하거나 다시 만드세요. " + _status.text;
        }

        private void MakeWithoutAi()
        {
            if (_work != null) return;
            string concept = _concept.value;
            var forged = _planner.WithoutAi(ReadRequest());
            AcceptForged(forged, concept, withoutAi: true);
            WriteLocalArtPrompt();
            _status.text = "AI 없이 보스를 만들었습니다. 이름, 체력, 대사를 고쳐 저장하거나 바로 싸울 수 있습니다.";
        }

        private void AcceptForged(ForgedBoss forged, string concept, bool withoutAi)
        {
            DropArt();
            _forged = forged;
            _forgedConcept = concept;
            _madeWithoutAi = withoutAi;
            _artPrompt.value = "";
            _artNegative = null;
            _drawButton.text = "그림 그리기";

            _editName.SetValueWithoutNotify(forged.Boss.Name ?? "");
            _editHp.SetValueWithoutNotify(forged.Boss.MaxHp);
            _editDialogueStart.SetValueWithoutNotify(forged.Boss.DialogueOnStart ?? "");
            _editDialogueLowHp.SetValueWithoutNotify(forged.Boss.DialogueLowHp ?? "");

            _notes.text = Describe(forged, withoutAi);
            _result.RemoveFromClassList("hidden");
            RefreshPreview();
            RefreshSaveButtons();
        }

        private void WriteLocalArtPrompt()
        {
            var flavor = CardText.Flavor.ActiveForge;
            var settings = _settingsPanel.Current;
            var scenery = ArtPrompt.Scenery(_forged.ArtSubject, flavor, _random);
            var style = ArtStyle.TagsFor(settings.ArtStyle, settings.Artists, null, NovelAiClient.PrefixesArtists(settings), _random);
            _artPrompt.value = ArtPrompt.Compose(style, scenery, new List<string>(), flavor);
            _artNegative = ArtPrompt.NegativeWith(flavor);
        }

        private async Task WriteArtPrompt(CancellationToken cancel)
        {
            if (_forged == null) return;
            _status.text = "그림 프롬프트를 만들고 있습니다…";
            var draft = await _artPlanner.Write(_forged.ArtSubject, _forgedConcept, _settingsPanel.Current, CardText.Flavor.ActiveForge, cancel);
            cancel.ThrowIfCancellationRequested();
            _artPrompt.value = draft.Prompt;
            _artNegative = draft.Negative;
            _status.text = draft.Problem == null
                ? "TIPO가 그림 태그를 더했습니다."
                : $"TIPO 없이 정해 둔 태그로 그림 프롬프트를 만들었습니다. ({draft.Problem})";
        }

        private async Task Draw(CancellationToken cancel)
        {
            if (_forged == null) return;
            var flavor = CardText.Flavor.ActiveForge;
            string prompt = ArtPlanner.Allow(_artPrompt.value, flavor, out var removed);
            // 칸에는 늘 실제로 보낸 글이 남는다.
            _artPrompt.value = prompt;
            _status.text = "NovelAI가 보스 그림을 그리고 있습니다…";
            byte[] png = await _novelAi.Draw(_settingsPanel.Current, prompt, _artNegative ?? ArtPrompt.NegativeWith(flavor), _random.Next(), cancel);
            cancel.ThrowIfCancellationRequested();
            byte[] jpeg = CardArt.Shrink(png) ?? throw new AiException("NovelAI가 보낸 그림을 읽지 못했습니다.");
            DropArt();
            _art = jpeg;
            _artTexture = CardArt.Load(jpeg);
            _drawButton.text = "그림만 다시";
            _status.text = "그림을 붙였습니다. 다시 누르면 그림만 새로 그립니다."
                + (removed.Count > 0 ? $" 팩이 걸러 낸 태그: {string.Join(", ", removed)}" : "");
            RefreshPreview();
        }

        private static string Describe(ForgedBoss forged, bool withoutAi)
        {
            var lines = new List<string> { $"성향: {forged.Style.Name} — {CardText.Flavor.Text(forged.Style.Description)}" };
            if (!string.IsNullOrEmpty(forged.Boss.ThemeName))
                lines.Add($"카드군: {forged.Boss.ThemeName}");
            if (withoutAi)
                lines.Add("AI 없이 기본값으로 만들었습니다.");
            else if (forged.Notes.Count > 0)
                lines.Add("규칙에 맞추며 바꾼 것\n" + string.Join("\n", forged.Notes.Distinct().Select(n => "· " + CardText.Flavor.Text(n))));
            else
                lines.Add("AI의 기획을 그대로 썼습니다.");
            return string.Join("\n\n", lines);
        }

        private void RefreshPreview()
        {
            if (_forged == null) return;
            var boss = _forged.Boss;
            string name = string.IsNullOrWhiteSpace(_editName.value) ? "(이름 없음)" : _editName.value.Trim();
            int rawHp = _editHp.value;
            int clampedHp = Math.Max(BossForge.MinHp, Math.Min(BossForge.MaxHp, rawHp));
            bool outOfRange = rawHp != clampedHp;
            _editHpNote.text = outOfRange
                ? $"저장할 때 {BossForge.MinHp}~{BossForge.MaxHp} 범위({clampedHp})로 맞춰집니다."
                : "";
            _editHpNote.EnableInClassList("hidden", !outOfRange);

            string startLine = _editDialogueStart.value ?? "";
            string lowHpLine = _editDialogueLowHp.value ?? "";
            string theme = string.IsNullOrEmpty(boss.ThemeName) ? "" : $" · {boss.ThemeName}";
            string stats = CardText.Flavor.ElementName(boss.Element)
                + CardText.Flavor.Text($" · 체력 {clampedHp} · 방어막 {boss.Shield}") + theme;

            _previewSlot.Clear();
            var card = new VisualElement().With("boss-card", "boss-card--preview");
            card.Add(new Label(name).With("boss-card__name", boss.Element));
            card.Add(new Label(stats).With("boss-card__stats"));
            card.Add(new Label(startLine).With("boss-card__quote"));
            _previewSlot.Add(card);

            _detail.Show(name, boss.Title, $"{_forged.Style.Name} · {stats}", startLine, lowHpLine, _artTexture);
        }

        /// <summary>텍스처는 가비지 컬렉션이 치우지 않는다.</summary>
        private void DropArt()
        {
            _art = null;
            if (_artTexture != null) UnityEngine.Object.Destroy(_artTexture);
            _artTexture = null;
        }

        // ── 저장 ─────────────────────────────────────────────────

        private void Save(bool fight)
        {
            if (_work != null || _forged == null) return;
            var boss = _forged.Boss;
            boss.Name = _editName.value;
            boss.MaxHp = _editHp.value;
            boss.DialogueOnStart = _editDialogueStart.value;
            boss.DialogueLowHp = _editDialogueLowHp.value;
            if (!_collection.AddBoss(boss))
            {
                _status.text = "보스 이름을 적어 주세요.";
                return;
            }

            try
            {
                if (_art != null) _store.SaveArt(boss.Id, _art);
                _store.Save(_collection.ToSave());
                _status.text = $"[{boss.Name}] 저장했습니다.";
            }
            catch (Exception e) when (e is IOException || e is UnauthorizedAccessException)
            {
                _status.text = $"보스 목록에는 넣었지만 파일로 저장하지 못했습니다: {e.Message}";
            }

            _forged = null;
            DropArt();
            _drawButton.text = "그림 그리기";
            _result.AddToClassList("hidden");
            _detail.Show(Hint);
            RefreshSaveButtons();
            _onBossesChanged?.Invoke();

            if (fight)
            {
                if (_collection.Deck.Count > 0) _onFight?.Invoke(boss);
                else _status.text = $"[{boss.Name}] 저장했지만 출전 덱이 비어 있어 바로 싸울 수 없습니다.";
            }
        }
    }

    /// <summary>오른쪽 칸에 보스 그림과 대사를 보인다.</summary>
    internal sealed class BossDetail
    {
        private readonly VisualElement _art = new VisualElement().With("detail__art");
        private readonly Label _name = new Label().With("detail__name");
        private readonly Label _kind = new Label().With("detail__kind");
        private readonly Label _text = new Label().With("detail__text");
        private readonly Label _combo = new Label().With("detail__combo");

        public BossDetail(VisualElement root)
        {
            root.Clear();
            root.Add(_art);
            root.Add(_name);
            root.Add(_kind);
            root.Add(_text);
            root.Add(_combo);
        }

        public void Show(string hint) => Set("보스 설명", "", hint, "", null);

        public void Show(string name, string title, string stats, string startLine, string lowHpLine, Texture2D art)
        {
            string head = string.IsNullOrWhiteSpace(title) ? stats : $"{title}\n{stats}";
            string dialogue = $"시작: {startLine}";
            string lowHp = $"격노: {lowHpLine}";
            Set(name, head, dialogue, lowHp, art);
        }

        private void Set(string name, string kind, string text, string combo, Texture2D art)
        {
            _name.text = name;
            _kind.text = kind;
            _text.text = text;
            _combo.text = combo;
            _art.style.backgroundImage = art;
            _art.EnableInClassList("hidden", art == null);
        }
    }
}
