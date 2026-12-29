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
    /// 카드 연성 화면. AI에게 카드를 기획하게 하고, 그림을 붙여 보관함에 넣는다.
    /// 요금이 들 수 있는 일은 모두 버튼을 눌러야만 일어난다.
    /// </summary>
    internal sealed class ForgeView : IDisposable
    {
        private const string Hint = "어떤 카드를 만들고 싶은지 적고 기획하기를 누르세요. 고르지 않은 것은 AI와 추첨이 정합니다.";
        private const string CurrentArtKey = "__current__";
        private const string PickedArtKey = "__picked__";
        private const string UnreadablePicture = "읽을 수 없는 그림입니다. PNG나 JPEG 파일을 골라 주세요.";

        /// <summary>내 컴퓨터의 큰 모델은 몇 분이 걸리기도 한다.</summary>
        private static readonly TimeSpan Timeout = TimeSpan.FromMinutes(10);

        private readonly CardCollection _collection;
        private readonly CollectionStore _store;
        private readonly HttpClient _http;
        private readonly CardPlanner _planner;
        private readonly ArtPlanner _artPlanner;
        private readonly NovelAiClient _novelAi;
        private readonly AiSettingsPanel _settingsPanel;
        private readonly System.Random _random = new System.Random();
        private readonly Action<Card, Archetype> _onKeywords;
        private readonly CardDetail _detail;

        private readonly TextField _concept;
        private readonly VisualElement _options;
        private readonly VisualElement _linkSection;
        private readonly VisualElement _evolveSelected;
        private readonly TextField _evolveSearch;
        private readonly ScrollView _evolveList;
        private readonly VisualElement _evolveConditionRow;
        private readonly VisualElement _materialChips;
        private readonly TextField _materialSearch;
        private readonly ScrollView _materialList;
        private readonly TextField _newRace;
        private readonly TextField _name;
        private readonly TextField _effect;
        private readonly Toggle _overBudget;
        private readonly Button _planButton;
        private readonly Button _stopButton;
        private readonly Label _planCost;
        private readonly Label _dustLabel;
        private readonly Label _status;
        private readonly VisualElement _result;
        private readonly VisualElement _cardSlot;
        private readonly Label _notes;
        private readonly TextField _artPrompt;
        private readonly Toggle _refToggle;
        private readonly Label _refWarning;
        private readonly VisualElement _refBody;
        private readonly VisualElement _refSourceRow;
        private readonly VisualElement _refKindRow;
        private readonly Slider _refStrength;
        private readonly Label _refStrengthValue;
        private readonly Slider _refFidelity;
        private readonly Label _refFidelityValue;
        private readonly VisualElement _refFidelityRow;
        private readonly Toggle _refOutfit;
        private readonly Button _refBrowse;
        private readonly Button _ownArtButton;
        private readonly Label _drawDust;
        private readonly Button _rewriteButton;
        private readonly Button _drawButton;
        private readonly Label _drawCost;
        private readonly Label _saveDust;
        private readonly Toggle _toDeck;
        private readonly Button _saveButton;
        private readonly VisualElement _ledgerPanel;
        private readonly Label _ledgerSummary;
        private readonly ScrollView _ledgerList;
        private readonly Label _ledgerError;

        private Choice<string> _type;
        private Choice<string> _element;
        private Choice<string> _rarity;
        private Choice<int?> _cost;
        private Choice<(Affiliation Kind, Archetype Archetype)> _affiliation;
        private Choice<string> _evolveCondition;
        private Choice<string> _refSource;
        private Choice<string> _refKind;
        private readonly List<(string Key, string Label)> _refSources = new List<(string Key, string Label)>();

        private List<Card> _evolveChoices = new List<Card>();
        private List<Card> _materialChoices = new List<Card>();
        private Card _evolvesTo;
        private readonly List<Card> _materials = new List<Card>();

        private ForgedCard _forged;
        private string _forgedConcept;
        private string _artNegative;
        private byte[] _art;

        /// <summary>내 컴퓨터에서 고른 레퍼런스 그림. 게임을 끄면 잊는다.</summary>
        private (string Name, byte[] File)? _pickedArt;
        private Texture2D _artTexture;
        private CancellationTokenSource _work;

        public ForgeView(VisualElement root, CardCollection collection, CollectionStore store, AiSettingsPanel settingsPanel,
            HttpMessageHandler handler, Action onClose, Action<Card, Archetype> onKeywords = null)
        {
            _collection = collection;
            _store = store;
            _http = handler == null ? new HttpClient() : new HttpClient(handler, disposeHandler: false);
            _http.Timeout = Timeout;
            _planner = new CardPlanner(_http, _random);
            _artPlanner = new ArtPlanner(_http, _random);
            _novelAi = new NovelAiClient(_http);
            _settingsPanel = settingsPanel;
            _onKeywords = onKeywords;
            _detail = new CardDetail(root.Q("forgeDetail"), onKeywords);
            _concept = root.Q<TextField>("forgeConcept");
            _options = root.Q("forgeOptions");
            _linkSection = root.Q("forgeLinks");
            _evolveSelected = root.Q("forgeEvolveSelected");
            _evolveSearch = root.Q<TextField>("evolveSearch");
            _evolveList = root.Q<ScrollView>("evolveList");
            _evolveConditionRow = root.Q("evolveConditionRow");
            _materialChips = root.Q("forgeMaterialChips");
            _materialSearch = root.Q<TextField>("materialSearch");
            _materialList = root.Q<ScrollView>("materialList");
            _newRace = root.Q<TextField>("forgeNewRace");
            _name = root.Q<TextField>("forgeName");
            _effect = root.Q<TextField>("forgeEffect");
            _overBudget = root.Q<Toggle>("forgeOverBudget");
            _planButton = root.Q<Button>("planButton");
            _stopButton = root.Q<Button>("stopButton");
            _planCost = root.Q<Label>("forgeCost");
            _dustLabel = root.Q<Label>("forgeDust");
            _status = root.Q<Label>("forgeStatus");
            _result = root.Q("forgeResult");
            _cardSlot = root.Q("forgeCard");
            _notes = root.Q<Label>("forgeNotes");
            _artPrompt = root.Q<TextField>("artPrompt");
            _refToggle = root.Q<Toggle>("forgeRefToggle");
            _refWarning = root.Q<Label>("forgeRefWarning");
            _refBody = root.Q("forgeRefBody");
            _refSourceRow = root.Q("forgeRefSourceRow");
            _refKindRow = root.Q("forgeRefKindRow");
            _refStrength = root.Q<Slider>("forgeRefStrength");
            _refStrengthValue = root.Q<Label>("forgeRefStrengthValue");
            _refFidelity = root.Q<Slider>("forgeRefFidelity");
            _refFidelityValue = root.Q<Label>("forgeRefFidelityValue");
            _refFidelityRow = root.Q("forgeRefFidelityRow");
            _refOutfit = root.Q<Toggle>("forgeRefOutfit");
            _refBrowse = root.Q<Button>("forgeRefBrowseButton");
            _ownArtButton = root.Q<Button>("ownArtButton");
            _drawDust = root.Q<Label>("forgeDrawDust");
            _rewriteButton = root.Q<Button>("rewriteArtButton");
            _drawButton = root.Q<Button>("drawButton");
            _drawCost = root.Q<Label>("drawCost");
            _saveDust = root.Q<Label>("forgeSaveDust");
            _toDeck = root.Q<Toggle>("forgeToDeck");
            _saveButton = root.Q<Button>("saveForgedButton");
            _ledgerPanel = root.Q("ledgerPanel");
            _ledgerSummary = root.Q<Label>("ledgerSummary");
            _ledgerList = root.Q<ScrollView>("ledgerList");
            _ledgerError = root.Q<Label>("ledgerError");

            _newRace.maxLength = Races.MaxNameLength;
            _name.maxLength = CardNaming.MaxLength;
            _evolveSearch.RegisterValueChangedCallback(_ => RenderEvolveList());
            _materialSearch.RegisterValueChangedCallback(_ => RenderMaterialList());
            _refToggle.RegisterValueChangedCallback(evt =>
            {
                if (evt.newValue && (ArtReference.ProblemWith(_settingsPanel.Current) != null || _refSources.Count == 0))
                {
                    _refToggle.SetValueWithoutNotify(false);
                    _refBody.AddToClassList("hidden");
                    UpdateDrawCost();
                    return;
                }
                _refBody.EnableInClassList("hidden", !evt.newValue);
                UpdateDrawCost();
            });
            _refStrength.RegisterValueChangedCallback(_ => UpdateReferenceSliderLabels());
            _refFidelity.RegisterValueChangedCallback(_ => UpdateReferenceSliderLabels());
            FilePicker.Bind(_refBrowse, new FilePicker.Kind("따라 그릴 그림 고르기", "그림", "*.png;*.jpg;*.jpeg"),
                () => null, UseReferenceFile, error => _status.text = error);
            FilePicker.Bind(_ownArtButton, new FilePicker.Kind("카드 그림 고르기", "그림", "*.png;*.jpg;*.jpeg"),
                () => null, UseArtFile, error => _status.text = error);
            ResetReference();
            _planButton.clicked += () => Run(Plan);
            _rewriteButton.clicked += () => Run(WriteArtPrompt);
            _drawButton.clicked += () => Run(Draw);
            _stopButton.clicked += Stop;
            _saveButton.clicked += Save;
            root.Q<Button>("openLedgerButton").clicked += OpenLedger;
            root.Q<Button>("closeLedgerButton").clicked += CloseLedger;
            _ledgerPanel.RegisterCallback<ClickEvent>(evt =>
            {
                if (evt.target == _ledgerPanel) CloseLedger();
            });
            root.Q<Button>("openSettingsButton").clicked += _settingsPanel.Open;
            root.Q<Button>("closeForgeButton").clicked += () =>
            {
                Stop();
                onClose();
            };
        }

        public void Open()
        {
            _status.text = "";
            _settingsPanel.Close();
            CloseLedger();
            BuildOptions();
            ShowCosts();
            RefreshDust();
            if (_forged == null) _detail.Show(Hint);
        }

        public void Dispose()
        {
            Stop();
            _http.Dispose();
            DropArt();
        }

        // ── 주문 ─────────────────────────────────────────────────

        /// <summary>카드군은 연성하거나 가져올 때마다 늘어나므로 새로 만든다.</summary>
        private void BuildOptions()
        {
            _options.Clear();
            _type = Add(new Choice<string>("종류", CardText.TypeNames));
            _type.RegisterValueChangedCallback(_ => OnTypeChanged());
            _element = Add(new Choice<string>("속성", OrAi(CardText.ElementNames)));
            _rarity = Add(new Choice<string>("등급", OrAi(CardText.RarityNames)));
            _cost = Add(new Choice<int?>("마나", new[] { ((int?)null, "AI가 정함") }
                .Concat(Enumerable.Range(1, RarityRules.All.Max(r => r.MaxCost)).Select(c => ((int?)c, c.ToString()))).ToList()));
            _affiliation = Add(new Choice<(Affiliation, Archetype)>("카드군", new[]
                {
                    ((Affiliation.Auto, (Archetype)null), "AI가 정함"), ((Affiliation.None, null), "소속 없음"), ((Affiliation.New, null), "새 카드군 만들기"),
                }
                .Concat(_collection.Archetypes.Select(a => ((Affiliation.Existing, a), a.Name))).ToList()).With("filter--archetype"));

            _evolveConditionRow.Clear();
            _evolveCondition = new Choice<string>("진화 조건", new[] { ((string)null, "추첨") }
                .Concat(ForgeLinks.Conditions.Select(c => (c.Key, CardText.Flavor.Text(c.Text)))).ToList())
                .With("filter");
            _evolveCondition.name = "evolveConditionChoice";
            _evolveConditionRow.Add(_evolveCondition);

            _evolveChoices = ForgeLinks.EvolveTargets(_collection.Cards);
            _materialChoices = ForgeLinks.MaterialChoices(_collection.Cards);
            ClearLinks();
        }

        private void OnTypeChanged()
        {
            if (_type.Selected != CardTypes.Unit) ClearLinks();
            UpdateLinkVisibility();
        }

        private void ClearLinks()
        {
            _evolvesTo = null;
            _materials.Clear();
            _evolveCondition?.Select(null);
            _evolveSearch.SetValueWithoutNotify("");
            _materialSearch.SetValueWithoutNotify("");
            RenderEvolveSelection();
            RenderEvolveList();
            RenderMaterialSelection();
            RenderMaterialList();
            UpdateLinkVisibility();
        }

        private void UpdateLinkVisibility()
        {
            bool isUnit = _type.Selected == CardTypes.Unit;
            _linkSection.EnableInClassList("hidden", !isUnit);
            _newRace.EnableInClassList("hidden", !isUnit);
            _evolveConditionRow.EnableInClassList("hidden", !isUnit || _evolvesTo == null);
        }

        private void ToggleEvolve(Card card)
        {
            _evolvesTo = _evolvesTo == card ? null : card;
            if (_evolvesTo == null) _evolveCondition.Select(null);
            RenderEvolveSelection();
            RenderEvolveList();
            UpdateLinkVisibility();
        }

        private void ToggleMaterial(Card card)
        {
            if (_materials.Contains(card)) _materials.Remove(card);
            else if (_materials.Count < ForgeLinks.MaxMaterials) _materials.Add(card);
            RenderMaterialSelection();
            RenderMaterialList();
        }

        private void RenderEvolveSelection()
        {
            _evolveSelected.Clear();
            if (_evolvesTo == null)
            {
                _evolveSelected.Add(new Label("선택 없음").With("forge-link__empty"));
                return;
            }
            AddChip(_evolveSelected, _evolvesTo, "clearEvolveButton", "해제", () => ToggleEvolve(_evolvesTo));
        }

        private void RenderMaterialSelection()
        {
            _materialChips.Clear();
            if (_materials.Count == 0)
            {
                _materialChips.Add(new Label("선택 없음").With("forge-link__empty"));
                return;
            }
            foreach (var card in _materials.ToList())
                AddChip(_materialChips, card, $"removeMaterial_{card.Id}", "빼기", () => ToggleMaterial(card));
        }

        private static void AddChip(VisualElement container, Card card, string buttonName, string buttonText, Action onRemove)
        {
            var chip = new VisualElement().With("forge-link__chip");
            chip.Add(new Label($"{card.Name} ({CardMeta(card)})").With("forge-link__chip-text"));
            chip.Add(new Button(onRemove) { name = buttonName, text = buttonText }.With("forge-link__chip-remove"));
            container.Add(chip);
        }

        private void RenderEvolveList() =>
            RenderCardList(_evolveList, _evolveChoices, _evolveSearch.value, "evolveOption",
                card => card == _evolvesTo, _ => false, ToggleEvolve);

        private void RenderMaterialList() =>
            RenderCardList(_materialList, _materialChoices, _materialSearch.value, "materialOption",
                card => _materials.Contains(card), _ => _materials.Count >= ForgeLinks.MaxMaterials, ToggleMaterial);

        private static void RenderCardList(ScrollView list, IReadOnlyList<Card> choices, string query, string buttonPrefix,
            Func<Card, bool> isSelected, Func<Card, bool> isDisabled, Action<Card> onPick)
        {
            list.Clear();
            string term = (query ?? "").Trim();
            var matches = term.Length == 0
                ? choices
                : choices.Where(c => c.Name != null && c.Name.IndexOf(term, StringComparison.OrdinalIgnoreCase) >= 0).ToList();
            if (matches.Count == 0)
            {
                list.Add(new Label("일치하는 소환수가 없습니다.").With("forge-link__empty"));
                return;
            }
            foreach (var card in matches)
            {
                bool picked = isSelected(card);
                var button = new Button(() => onPick(card)) { name = $"{buttonPrefix}_{card.Id}" }.With("forge-link__option");
                button.EnableInClassList("is-chosen", picked);
                button.SetEnabled(picked || !isDisabled(card));
                button.Add(new Label(card.Name).With("forge-link__option-name"));
                button.Add(new Label(CardMeta(card)).With("forge-link__option-meta"));
                list.Add(button);
            }
        }

        private static string CardMeta(Card card) => $"{CardText.RarityName(card.Rarity)} · 마나 {card.Cost}";

        private T Add<T>(T choice) where T : VisualElement
        {
            _options.Add(choice.With("filter"));
            return choice;
        }

        private static IReadOnlyList<(string, string)> OrAi(IEnumerable<(string, string)> options) =>
            new[] { ((string)null, "AI가 정함") }.Concat(options).ToList();

        private ForgeRequest ReadRequest()
        {
            bool isUnit = _type.Selected == CardTypes.Unit;
            return new ForgeRequest
            {
                Concept = _concept.value,
                CardType = _type.Selected,
                Element = _element.Selected,
                Rarity = _rarity.Selected,
                Cost = _cost.Selected,
                Affiliation = _affiliation.Selected.Kind,
                Archetype = _affiliation.Selected.Archetype,
                Name = _name.value,
                EffectRequest = _effect.value,
                NewRace = isUnit ? _newRace.value : null,
                AllowOverBudget = _overBudget.value,
                Flavor = CardText.Flavor.ActiveForge,
                CustomRaces = _collection.CustomRaces,
                EvolvesTo = isUnit ? _evolvesTo : null,
                EvolveCondition = isUnit && _evolvesTo != null ? _evolveCondition.Selected : null,
                FusionMaterials = isUnit && _materials.Count > 0 ? _materials.ToList() : null,
            };
        }

        internal void ShowCosts()
        {
            RefreshReference();
            var target = _settingsPanel.Current.Target();
            _planCost.text = target.Model.Length == 0
                ? $"{target.Provider.Label}에서 쓸 모델을 AI 설정에서 골라 주세요."
                : target.Provider.IsLocal
                ? $"{target.Provider.Label}의 {target.Model} 모델을 씁니다. 요금은 들지 않습니다."
                : $"{target.Provider.Label}의 {target.Model} 모델을 씁니다. 누를 때마다 그 계정에 요금이 청구되고, 어긋난 답이 오면 한 번 더 묻습니다.";
            UpdateDrawCost();
        }

        private void UpdateDrawCost()
        {
            string baseText = string.IsNullOrWhiteSpace(_settingsPanel.Current.NovelAiKey)
                ? "그림을 그리려면 AI 설정에 NovelAI 키를 넣어 주세요. 그림 없이도 저장할 수 있습니다."
                : $"{ArtSizes.Get(_settingsPanel.Current.ArtSize).Label}. Opus 구독이면 크레딧이 들지 않는 크기이고, 다른 구독은 누를 때마다 크레딧이 듭니다.";
            _drawCost.text = _refToggle.value
                ? $"{baseText} 레퍼런스 그림을 켜서 한 장마다 {ArtReference.Anlas} Anlas가 더 듭니다(Opus 구독도 마찬가지)."
                : baseText;
        }

        /// <summary>칸을 지금 모델이 받는 것에 맞춘다. 종류는 새 모델에도 있으면 그대로 둔다.</summary>
        private void FitReferenceToModel()
        {
            var settings = _settingsPanel.Current;
            _refStrength.highValue = ArtReference.MaxStrength(settings);
            _refFidelityRow.EnableInClassList("hidden", !ArtReference.HasFidelity(settings));

            var kinds = ArtReference.KindsFor(settings);
            if (_refKind == null || _refKind.choices.Count != kinds.Count)
            {
                string previous = _refKind?.Selected;
                _refKindRow.Clear();
                _refKind = new Choice<string>("종류", kinds).With("filter");
                _refKind.name = "forgeRefKindChoice";
                if (previous != null) _refKind.Select(previous);
                _refKind.RegisterValueChangedCallback(_ => UseOutfitOfKind());
                _refKindRow.Add(_refKind);
                UseOutfitOfKind();
            }
            _refOutfit.EnableInClassList("hidden", !ArtReference.AsksOutfit(settings, _refKind.Selected));
        }

        private void UseOutfitOfKind()
        {
            _refOutfit.SetValueWithoutNotify(ArtReference.SameOutfitByDefault(_refKind.Selected));
            _refOutfit.EnableInClassList("hidden", !ArtReference.AsksOutfit(_settingsPanel.Current, _refKind.Selected));
        }

        private void ResetReference()
        {
            var defaults = new ArtReference();
            _refToggle.SetValueWithoutNotify(false);
            FitReferenceToModel();
            _refKind.Select(defaults.Kind);
            UseOutfitOfKind();
            _refStrength.SetValueWithoutNotify(defaults.Strength);
            _refFidelity.SetValueWithoutNotify(defaults.Fidelity);
            UpdateReferenceSliderLabels();
            RefreshReference(keepSelectedSource: false);
            UpdateDrawCost();
        }

        private void UpdateReferenceSliderLabels()
        {
            _refStrengthValue.text = _refStrength.value.ToString("0.00");
            _refFidelityValue.text = _refFidelity.value.ToString("0.00");
        }

        private void RefreshReference(bool keepSelectedSource = true)
        {
            FitReferenceToModel();
            string previousKey = keepSelectedSource ? _refSource?.Selected : null;
            _refSources.Clear();

            if (_pickedArt is (string name, _))
                _refSources.Add((PickedArtKey, $"{name} (내 컴퓨터)"));

            Card evolveCard = _evolvesTo;
            if (evolveCard == null && !string.IsNullOrEmpty(_forged?.Card?.EvolvesTo))
                evolveCard = _collection.Cards.FirstOrDefault(c => c.Name == _forged.Card.EvolvesTo);
            if (evolveCard != null && _store.HasArt(evolveCard.Id))
                _refSources.Add((evolveCard.Id, $"{evolveCard.Name} (진화형)"));

            if (_art != null)
                _refSources.Add((CurrentArtKey, "방금 그린 그림"));

            foreach (var card in _collection.Cards)
            {
                if (evolveCard != null && card.Id == evolveCard.Id) continue;
                if (_store.HasArt(card.Id))
                    _refSources.Add((card.Id, card.Name));
            }

            _refSourceRow.Clear();
            var options = _refSources.Count > 0 ? _refSources : new List<(string Key, string Label)> { (null, "그림 없음") };
            _refSource = new Choice<string>("그림", options).With("filter");
            _refSource.name = "forgeRefSourceChoice";
            if (previousKey != null && _refSources.Any(s => s.Key == previousKey))
                _refSource.Select(previousKey);
            _refSourceRow.Add(_refSource);

            UpdateReferenceState();
        }

        /// <summary>고른 그림을 목록의 맨 앞에 두고 켠다. 크레딧은 그리기를 눌러야 든다.</summary>
        private void UseReferenceFile(string path)
        {
            byte[] file = ReadPicture(path);
            if (file == null) return;
            var texture = CardArt.Load(file);
            if (texture == null)
            {
                _status.text = UnreadablePicture;
                return;
            }
            UnityEngine.Object.Destroy(texture);
            _pickedArt = (Path.GetFileName(path), file);
            RefreshReference(keepSelectedSource: false);
            _refToggle.value = true;
            _status.text = "";
        }

        /// <summary>열지 못하면 알리고 null을 준다.</summary>
        private byte[] ReadPicture(string path)
        {
            try
            {
                return File.ReadAllBytes(path);
            }
            catch (Exception e) when (e is IOException || e is UnauthorizedAccessException)
            {
                _status.text = $"그림을 열지 못했습니다: {e.Message}";
                return null;
            }
        }

        private byte[] LoadReference(string key)
        {
            if (string.IsNullOrEmpty(key)) return null;
            if (key == CurrentArtKey) return _art;
            return key == PickedArtKey ? _pickedArt?.File : _store.LoadArt(key);
        }

        private void UpdateReferenceState()
        {
            string problem = ArtReference.ProblemWith(_settingsPanel.Current);
            bool busy = _work != null;
            string warning = problem ?? (_refSources.Count == 0
                ? "따라 그릴 그림이 없습니다. 내 컴퓨터에서 고르거나, 먼저 그림을 그려 주세요."
                : null);

            if (warning != null)
            {
                _refWarning.text = warning;
                _refWarning.RemoveFromClassList("hidden");
                _refToggle.SetValueWithoutNotify(false);
                _refToggle.SetEnabled(false);
                _refBody.AddToClassList("hidden");
            }
            else
            {
                _refWarning.text = "";
                _refWarning.AddToClassList("hidden");
                _refToggle.SetEnabled(!busy);
                _refBody.EnableInClassList("hidden", !_refToggle.value);
            }
            _refBrowse.SetEnabled(!busy && problem == null);
            _refSource?.SetEnabled(!busy);
            _refKind?.SetEnabled(!busy);
            _refOutfit.SetEnabled(!busy);
            _refStrength.SetEnabled(!busy);
            _refFidelity.SetEnabled(!busy);
        }

        // ── AI에게 시키기 ────────────────────────────────────────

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
            _rewriteButton.SetEnabled(!busy);
            _drawButton.SetEnabled(!busy);
            _ownArtButton.SetEnabled(!busy);
            _saveButton.SetEnabled(!busy && CanKeepCurrent());
            _stopButton.EnableInClassList("hidden", !busy);
            UpdateReferenceState();
        }

        private bool CanKeepCurrent() => _forged == null || _collection.CanKeep(_forged).Ok;

        private void RefreshDust()
        {
            _dustLabel.text = $"보유 가루 {_collection.Dust}";
            int price = _forged == null ? 0 : Dust.PriceOf(_forged.Card);
            bool show = price > 0;
            _drawDust.EnableInClassList("hidden", !show);
            _saveDust.EnableInClassList("hidden", !show);
            if (show)
            {
                var check = _collection.CanKeep(_forged);
                string saveText = check.Ok
                    ? $"예산을 넘긴 카드입니다. 저장할 때 가루 {price}개가 듭니다 (보유 {_collection.Dust}개)."
                    : check.Reason;
                _drawDust.text = check.Ok ? saveText : $"{saveText}\n그림은 크레딧이 들 수 있으니 먼저 확인하세요.";
                _saveDust.text = saveText;
                _drawDust.EnableInClassList("is-short", !check.Ok);
                _saveDust.EnableInClassList("is-short", !check.Ok);
            }
            else
            {
                _drawDust.text = "";
                _saveDust.text = "";
                _drawDust.RemoveFromClassList("is-short");
                _saveDust.RemoveFromClassList("is-short");
            }
            _saveButton.SetEnabled(_work == null && CanKeepCurrent());
        }

        private async Task Plan(CancellationToken cancel)
        {
            string concept = _concept.value;
            var forged = await _planner.Forge(ReadRequest(), _settingsPanel.Current, _collection.Archetypes, text => _status.text = text, cancel);
            _store.RecordIdeas(forged.Ideas, forged.Card.Name);
            cancel.ThrowIfCancellationRequested();
            DropArt();
            _forged = forged;
            _forgedConcept = concept;
            _artPrompt.value = "";
            _artNegative = null;
            ResetReference();
            _cardSlot.Clear();
            var cardView = new CardView(forged.Card, forged.Archetype);
            if (_onKeywords != null)
                KeywordWindow.BindRightClick(cardView, () => _onKeywords(forged.Card, forged.Archetype));
            _cardSlot.Add(cardView);
            _notes.text = Describe(forged);
            _result.RemoveFromClassList("hidden");
            RefreshDust();
            ShowDetail();
            await WriteArtPrompt(cancel);
            _status.text = "기획이 끝났습니다. 마음에 들면 저장하고, 아니면 다시 기획하세요. " + _status.text;
        }

        private async Task WriteArtPrompt(CancellationToken cancel)
        {
            _status.text = "그림 프롬프트를 만들고 있습니다…";
            var draft = await _artPlanner.Write(_forged, _forgedConcept, _settingsPanel.Current, CardText.Flavor.ActiveForge, cancel);
            cancel.ThrowIfCancellationRequested();
            _artPrompt.value = draft.Prompt;
            _artNegative = draft.Negative;
            _status.text = draft.Problem == null
                ? "TIPO가 그림 태그를 더했습니다."
                : $"TIPO 없이 정해 둔 태그로 그림 프롬프트를 만들었습니다. ({draft.Problem})";
        }

        private static string Describe(ForgedCard forged)
        {
            var lines = new List<string>();
            if (forged.IsNewArchetype) lines.Add($"새 카드군 [{forged.Archetype.Name}]\n{forged.Archetype.Concept}");
            if (forged.NewRace != null) lines.Add($"새 종족 [{forged.NewRace.Name}]");
            if (forged.Notes.Count > 0) lines.Add("규칙에 맞추며 바꾼 것\n" + string.Join("\n", forged.Notes.Distinct().Select(n => "· " + CardText.Flavor.Text(n))));
            return lines.Count > 0 ? string.Join("\n\n", lines) : "AI의 기획을 그대로 썼습니다.";
        }

        private async Task Draw(CancellationToken cancel)
        {
            ArtReference reference = null;
            if (_refToggle.value)
            {
                if (ArtReference.ProblemWith(_settingsPanel.Current) is string problem) throw new AiException(problem);
                byte[] raw = LoadReference(_refSource?.Selected);
                if (raw == null)
                {
                    _status.text = "고른 레퍼런스 그림을 찾지 못했습니다.";
                    return;
                }
                byte[] framed = ReferenceArt.Frame(raw, _settingsPanel.Current);
                if (framed == null)
                {
                    _status.text = "고른 레퍼런스 그림을 읽지 못했습니다.";
                    return;
                }
                reference = new ArtReference
                {
                    Image = framed,
                    Kind = _refKind.Selected,
                    Strength = _refStrength.value,
                    Fidelity = _refFidelity.value,
                    SameOutfit = _refOutfit.value,
                };
            }

            var flavor = CardText.Flavor.ActiveForge;
            string prompt = ArtPlanner.Allow(_artPrompt.value, flavor, out var removed);
            // 칸에는 늘 실제로 보낸 글이 남는다.
            _artPrompt.value = prompt;
            _status.text = "NovelAI가 그림을 그리고 있습니다…";
            byte[] png = await _novelAi.Draw(_settingsPanel.Current, prompt, _artNegative ?? ArtPrompt.NegativeWith(flavor), _random.Next(), cancel, reference);
            cancel.ThrowIfCancellationRequested();
            byte[] jpeg = CardArt.Shrink(png) ?? throw new AiException("NovelAI가 보낸 그림을 읽지 못했습니다.");
            UseArt(jpeg);
            _status.text = "그림을 붙였습니다. 다시 누르면 새로 그립니다."
                + (removed.Count > 0 ? $" 팩이 걸러 낸 태그: {string.Join(", ", removed)}" : "");
        }

        private void UseArt(byte[] jpeg)
        {
            DropArt();
            _art = jpeg;
            _artTexture = CardArt.Load(jpeg);
            RefreshReference();
            ShowDetail();
        }

        /// <summary>그리는 대신 내 컴퓨터의 그림을 카드에 붙인다. 크레딧이 들지 않는다.</summary>
        private void UseArtFile(string path)
        {
            byte[] file = ReadPicture(path);
            if (file == null) return;
            byte[] jpeg = CardArt.Shrink(file);
            if (jpeg == null)
            {
                _status.text = UnreadablePicture;
                return;
            }
            UseArt(jpeg);
            _status.text = $"{Path.GetFileName(path)} 그림을 붙였습니다. 보관함에 저장하면 카드와 함께 남습니다.";
        }

        private void ShowDetail() => _detail.Show(_forged.Card, _forged.Archetype, _artTexture);

        /// <summary>텍스처는 가비지 컬렉션이 치우지 않는다.</summary>
        private void DropArt()
        {
            _art = null;
            if (_artTexture != null) UnityEngine.Object.Destroy(_artTexture);
            _artTexture = null;
        }

        // ── 저장 ─────────────────────────────────────────────────

        private void Save()
        {
            if (_forged == null) return;
            var card = _forged.Card;
            if (!_collection.Keep(_forged))
            {
                // 카드를 버리지 않는다. 가루를 모아 오거나 다시 기획할 수 있다.
                _status.text = _collection.CanKeep(_forged).Reason;
                RefreshDust();
                return;
            }
            int paid = Dust.PriceOf(card);
            string spent = paid > 0 ? $" 가루 {paid}개를 냈습니다." : "";
            string deck = "";
            if (_toDeck.value)
            {
                if (_collection.AddToDeck(card))
                {
                    deck = " 출전 덱에도 넣었습니다.";
                    string missing = CollectionView.MissingPartnerNotice(_collection, card);
                    if (missing.Length > 0) deck += " " + missing;
                }
                else deck = " " + _collection.CanAddToDeck(card).Reason;
            }
            try
            {
                if (_art != null) _store.SaveArt(card.Id, _art);
                _store.Save(_collection.ToSave());
                _status.text = $"[{card.Name}] 보관함에 저장했습니다.{spent}{deck}";
            }
            catch (Exception e) when (e is IOException || e is UnauthorizedAccessException)
            {
                _status.text = $"보관함에는 넣었지만 파일로 저장하지 못했습니다: {e.Message}";
            }
            _forged = null;
            _newRace.SetValueWithoutNotify("");
            _overBudget.SetValueWithoutNotify(false);
            DropArt();
            _result.AddToClassList("hidden");
            _detail.Show(Hint);
            BuildOptions();
            ResetReference();
            RefreshDust();
        }

        // ── 미구현 효과 장부 ─────────────────────────────────────

        private void OpenLedger()
        {
            _ledgerError.text = "";
            RenderLedger();
            _ledgerPanel.RemoveFromClassList("hidden");
        }

        private void CloseLedger() => _ledgerPanel.AddToClassList("hidden");

        private void RenderLedger()
        {
            _ledgerList.Clear();
            var entries = _store.LoadLedger().Entries;
            _ledgerSummary.text = entries.Count == 0 ? "아직 기록된 효과가 없습니다." : $"총 {entries.Count}건";
            if (entries.Count == 0)
            {
                _ledgerList.Add(new Label("카드를 만들 때 AI가 제안하거나 모르는 칸에 적은 효과가 여기에 쌓입니다.").With("ledger__empty"));
                return;
            }
            foreach (var entry in entries)
            {
                var row = new VisualElement().With("ledger-row");
                var head = new VisualElement().With("ledger-row__head");
                // AI가 쓴 글이라 리치 텍스트로 읽히지 않게 막는다.
                head.Add(new Label(entry.Label) { enableRichText = false }.With("ledger-row__name"));
                head.Add(new Label($"{entry.Count}회").With("ledger-row__count"));
                string key = entry.Key;
                head.Add(new Button(() => RemoveLedgerEntry(key)) { name = $"removeLedger_{key}", text = "지우기" }.With("button", "ledger-row__remove"));
                row.Add(head);

                var sampleLines = entry.Samples
                    .Select(FormatSample)
                    .Where(line => line.Length > 0)
                    .ToList();
                if (sampleLines.Count > 0)
                {
                    var samples = new VisualElement().With("ledger-row__samples");
                    foreach (string line in sampleLines)
                        samples.Add(new Label(line) { enableRichText = false }.With("ledger-row__sample"));
                    row.Add(samples);
                }
                _ledgerList.Add(row);
            }
        }

        private static string FormatSample(EffectLedger.Sample sample)
        {
            if (sample == null) return "";
            var parts = new List<string>();
            if (!string.IsNullOrWhiteSpace(sample.Card)) parts.Add($"[{sample.Card}]");
            if (!string.IsNullOrWhiteSpace(sample.Note)) parts.Add(sample.Note);
            if (!string.IsNullOrWhiteSpace(sample.Value)) parts.Add($"값: {sample.Value}");
            return string.Join(" ", parts);
        }

        private void RemoveLedgerEntry(string key)
        {
            try
            {
                var ledger = _store.LoadLedger();
                ledger.Remove(key);
                _store.SaveLedger(ledger);
                _ledgerError.text = "";
            }
            catch (Exception e) when (e is IOException || e is UnauthorizedAccessException)
            {
                _ledgerError.text = $"장부를 저장하지 못했습니다: {e.Message}";
                return;
            }
            RenderLedger();
        }
    }

    /// <summary>카드 그림 파일을 다룬다.</summary>
    internal static class CardArt
    {
        private const int MaxSize = 640;
        private const int JpegQuality = 88;

        public static Texture2D Load(byte[] file)
        {
            var texture = new Texture2D(2, 2);
            if (texture.LoadImage(file, markNonReadable: true)) return texture;
            UnityEngine.Object.Destroy(texture);
            return null;
        }

        /// <summary>보관함에 둘 크기로 줄여 JPEG로 바꾼다. 읽을 수 없는 파일이면 null이다.</summary>
        public static byte[] Shrink(byte[] file)
        {
            var source = Load(file);
            if (source == null) return null;
            float scale = Mathf.Min(1f, MaxSize / (float)Mathf.Max(source.width, source.height));
            int width = Mathf.RoundToInt(source.width * scale);
            int height = Mathf.RoundToInt(source.height * scale);

            var canvas = RenderTexture.GetTemporary(width, height, 0, RenderTextureFormat.ARGB32, RenderTextureReadWrite.sRGB);
            var previous = RenderTexture.active;
            var small = new Texture2D(width, height, TextureFormat.RGB24, false);
            try
            {
                Graphics.Blit(source, canvas);
                RenderTexture.active = canvas;
                small.ReadPixels(new Rect(0, 0, width, height), 0, 0);
                return small.EncodeToJPG(JpegQuality);
            }
            finally
            {
                RenderTexture.active = previous;
                RenderTexture.ReleaseTemporary(canvas);
                UnityEngine.Object.Destroy(source);
                UnityEngine.Object.Destroy(small);
            }
        }
    }
}
