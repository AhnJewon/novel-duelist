using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using NovelDuelist.Core;
using NovelDuelist.Data;
using UnityEngine;
using UnityEngine.UIElements;

namespace NovelDuelist.UI
{
    /// <summary>보관함과 덱 편성 화면. 덱이나 카드가 바뀔 때마다 바로 저장한다.</summary>
    internal sealed class CollectionView
    {
        private const string Hint = "카드에 마우스를 올리면 여기에 설명이 나옵니다. 카드 아래의 + 와 - 로 덱에 넣고 빼며, 우클릭하면 용어 설명이 열립니다.";

        private readonly VisualElement _root;
        private readonly CardCollection _collection;
        private readonly CollectionStore _store;
        private readonly FlavorStore _flavors;
        private readonly Action<FlavorPack> _useFlavor;
        private readonly Action<Card, Archetype> _onKeywords;
        private readonly Button _flavorButton;
        private readonly CollectionFilter _filter = new CollectionFilter();
        private readonly List<CardTile> _tiles = new List<CardTile>();
        private readonly CardDetail _detail;
        private readonly Label _missingPartners;
        private readonly VisualElement _filterRow;
        private readonly ScrollView _grid;
        private readonly ScrollView _deckList;
        private readonly Label _title;
        private readonly Label _dustLabel;
        private readonly Label _status;
        private readonly Label _deckTitle;
        private readonly Label _deckStats;
        private readonly VisualElement _importPanel;
        private readonly TextField _importPath;
        private readonly Label _importError;
        private readonly VisualElement _packPanel;
        private readonly TextField _packPath;
        private readonly Label _packError;
        private Texture2D _art;
        private Card _detailCard;

        public CollectionView(VisualElement root, CardCollection collection, CollectionStore store, FlavorStore flavors,
            Action<FlavorPack> useFlavor, Action onClose, Action<Card, Archetype> onKeywords = null)
        {
            _root = root;
            _collection = collection;
            _store = store;
            _flavors = flavors;
            _useFlavor = useFlavor;
            _onKeywords = onKeywords;
            _flavorButton = root.Q<Button>("flavorButton");
            _flavorButton.clicked += ToggleFlavor;
            _detail = new CardDetail(root.Q("cardDetail"), onKeywords);
            _missingPartners = root.Q<Label>("cardMissingPartners");
            _filterRow = root.Q("filters");
            _grid = root.Q<ScrollView>("cardGrid");
            _deckList = root.Q<ScrollView>("deckList");
            _title = root.Q<Label>("collectionTitle");
            _dustLabel = root.Q<Label>("collectionDust");
            _status = root.Q<Label>("collectionStatus");
            _deckTitle = root.Q<Label>("deckTitle");
            _deckStats = root.Q<Label>("deckStats");
            _importPanel = root.Q("importPanel");
            _importPath = root.Q<TextField>("importPath");
            _importError = root.Q<Label>("importError");
            _packPanel = root.Q("packPanel");
            _packPath = root.Q<TextField>("packPath");
            _packError = root.Q<Label>("packError");

            root.Q<Button>("closeCollectionButton").clicked += onClose;
            root.Q<Button>("fillDeckButton").clicked += () => ChangeDeck(_collection.FillRecommendedDeck);
            root.Q<Button>("clearDeckButton").clicked += () => ChangeDeck(_collection.ClearDeck);
            root.Q<Button>("openImportButton").clicked += OpenImport;
            root.Q<Button>("cancelImportButton").clicked += CloseImport;
            root.Q<Button>("importButton").clicked += () => Import(_importPath.value);
            FilePicker.Bind(root.Q<Button>("browseImportButton"), new FilePicker.Kind("웹 카드 가져오기", "웹에서 내보낸 파일", "*.json"),
                () => _importPath.value, path => ShowPicked(_importPath, _importError, path), error => _importError.text = error);
            root.Q<Button>("openPackButton").clicked += OpenPack;
            root.Q<Button>("cancelPackButton").clicked += ClosePack;
            root.Q<Button>("packButton").clicked += () => ImportPack(_packPath.value);
            FilePicker.Bind(root.Q<Button>("browsePackButton"), new FilePicker.Kind("플레이버 팩 가져오기", "플레이버 팩", "*.js"),
                () => _packPath.value, path => ShowPicked(_packPath, _packError, path), error => _packError.text = error);
        }

        public void Open()
        {
            _status.text = "";
            _detailCard = null;
            _detail.Show(Hint);
            RefreshMissingPartners();
            CloseImport();
            ClosePack();
            Redraw();
        }

        private void Redraw()
        {
            BuildFilters();
            RebuildCards();
            var flavor = CardText.Flavor;
            _flavorButton.EnableInClassList("hidden", flavor == FlavorPack.None);
            _flavorButton.text = $"{flavor.Label}: {(flavor.Disabled ? "꺼짐" : "켜짐")}";
        }

        private void ToggleFlavor()
        {
            var flavor = CardText.Flavor;
            flavor.Disabled = !flavor.Disabled;
            _useFlavor(flavor);
            _status.text = "";
            TrySave(() => _flavors.Save(flavor));
            Redraw();
        }

        // ── 필터 ─────────────────────────────────────────────────

        /// <summary>카드군은 가져온 카드에 따라 늘어나므로 열 때마다 새로 만든다. 고른 조건도 함께 풀린다.</summary>
        private void BuildFilters()
        {
            _filterRow.Clear();
            _filter.Text = _filter.CardType = _filter.Element = _filter.Rarity = _filter.ArchetypeId = null;
            _filter.InDeck = null;
            _filter.Sort = CardSort.Newest;

            var search = new TextField { name = "searchField" }.With("filter", "filter--search");
            search.label = "검색";
            search.RegisterValueChangedCallback(evt => ApplyFilter(() => _filter.Text = evt.newValue));
            _filterRow.Add(search);

            AddFilter("종류", value => _filter.CardType = value, WithAll(CardText.TypeNames));
            AddFilter("속성", value => _filter.Element = value, WithAll(CardText.ElementNames));
            AddFilter("등급", value => _filter.Rarity = value, WithAll(CardText.RarityNames));
            AddFilter("카드군", value => _filter.ArchetypeId = value, WithAll(
                new[] { (CollectionFilter.NoArchetype, "소속 없음") }.Concat(_collection.Archetypes.Select(a => (a.Id, a.Name)))),
                "filter--archetype");
            AddFilter("덱", value => _filter.InDeck = value,
                new (bool?, string)[] { (null, "전체"), (true, "넣은 카드"), (false, "안 넣은 카드") });
            AddFilter("정렬", value => _filter.Sort = value, new[]
            {
                (CardSort.Newest, "최근 순"), (CardSort.Name, "이름"), (CardSort.Cost, "마나"),
                (CardSort.Rarity, "등급"), (CardSort.Attack, CardText.Flavor.Text("공격력")), (CardSort.Hp, CardText.Flavor.Text("체력")),
            });
        }

        private static IReadOnlyList<(string, string)> WithAll(IEnumerable<(string, string)> options) =>
            new[] { ((string)null, "전체") }.Concat(options).ToList();

        private void AddFilter<T>(string label, Action<T> set, IReadOnlyList<(T Value, string Name)> options, string extraClass = null)
        {
            var field = new Choice<T>(label, options).With("filter", extraClass);
            field.RegisterValueChangedCallback(_ => ApplyFilter(() => set(field.Selected)));
            _filterRow.Add(field);
        }

        private void ApplyFilter(Action change)
        {
            change();
            RebuildCards();
        }

        // ── 카드 목록 ────────────────────────────────────────────

        private void RebuildCards()
        {
            _tiles.Clear();
            _grid.Clear();
            foreach (var card in _filter.Apply(_collection))
            {
                var tile = new CardTile(card, _collection,
                    onAdd: () => ChangeDeck(() => _collection.AddToDeck(card)),
                    onRemove: () => ChangeDeck(() => _collection.RemoveFromDeck(card.Id)),
                    onDelete: _collection.IsImported(card) ? () => Delete(card) : (Action)null);
                tile.RegisterCallback<PointerEnterEvent>(_ => ShowDetail(card));
                if (_onKeywords != null)
                    KeywordWindow.BindRightClick(tile, () => _onKeywords(card, _collection.ArchetypeOf(card)));
                _tiles.Add(tile);
                _grid.Add(tile);
            }
            if (_tiles.Count == 0) _grid.Add(new Label("조건에 맞는 카드가 없습니다.").With("card-grid__empty"));
            _title.text = _tiles.Count == _collection.Cards.Count
                ? $"보관함 {_collection.Cards.Count}장"
                : $"보관함 {_collection.Cards.Count}장 중 {_tiles.Count}장";
            _dustLabel.text = $"보유 가루 {_collection.Dust}";
            RefreshDeck();
        }

        private void ShowDetail(Card card)
        {
            // 텍스처는 가비지 컬렉션이 치우지 않으므로 다음 그림을 읽기 전에 직접 버린다.
            if (_art != null) UnityEngine.Object.Destroy(_art);
            _art = null;
            byte[] jpeg = _store.LoadArt(card.Id);
            if (jpeg != null)
            {
                _art = new Texture2D(2, 2);
                _art.LoadImage(jpeg, markNonReadable: true);
            }
            _detailCard = card;
            _detail.Show(card, _collection.ArchetypeOf(card), _art);
            RefreshMissingPartners();
        }

        private void RefreshMissingPartners()
        {
            string notice = MissingPartnerNotice(_collection, _detailCard);
            _missingPartners.text = notice;
            _missingPartners.EnableInClassList("hidden", notice.Length == 0);
        }

        /// <summary>출전 덱에 든 카드의 진화형이나 합체 재료가 덱에 없으면 알린다. 연성 저장 직후와 보관함 설명 칸이 함께 쓴다.</summary>
        internal static string MissingPartnerNotice(CardCollection collection, Card card)
        {
            if (card == null || collection.CountInDeck(card.Id) == 0) return "";
            var missing = collection.PartnersMissingFromDeck(card);
            if (missing.Count == 0) return "";
            var parts = new List<string>();
            var missingMaterials = ForgeLinks.MaterialsOf(card).Where(m => missing.Contains(m)).ToList();
            if (missingMaterials.Count > 0)
                parts.Add($"덱에 없는 합체 재료: {string.Join(", ", missingMaterials.Select(m => $"[{m}]"))} (없으면 낼 수 없습니다).");
            string target = card.EvolvesTo?.Trim();
            if (!string.IsNullOrEmpty(target) && missing.Contains(target))
                parts.Add($"덱에 없는 진화형: [{target}] (없으면 진화하지 못합니다).");
            return CardText.Flavor.Text(string.Join(" ", parts));
        }

        private void Delete(Card card)
        {
            _collection.Delete(card);
            if (_detailCard == card) _detailCard = null;
            if (TrySave(() => _store.DeleteArt(card.Id))) _status.text = $"[{card.Name}] 삭제했습니다.";
            RebuildCards();
        }

        // ── 덱 ───────────────────────────────────────────────────

        private void ChangeDeck(Action change)
        {
            change();
            _status.text = "";
            TrySave();
            // 덱 조건으로 거르고 있어도 카드를 바로 치우지 않는다. 누르던 카드가 손끝에서 사라지면 이어서 누를 수 없다.
            RefreshDeck();
        }

        private void RefreshDeck()
        {
            foreach (var tile in _tiles) tile.Refresh();

            var cards = _collection.DeckCards();
            _deckTitle.text = $"출전 덱 {cards.Count} / {CardCollection.MaxDeckSize}장";
            string types = string.Join("  ", CardText.TypeNames
                .Select(t => (t.Name, Count: cards.Count(c => c.CardType == t.Type)))
                .Where(t => t.Count > 0).Select(t => $"{t.Name} {t.Count}"));
            _deckStats.text = cards.Count == 0
                ? "덱이 비어 있으면 전투를 시작할 수 없습니다."
                : $"평균 마나 {cards.Average(c => c.Cost):0.0}   {types}";

            _deckList.Clear();
            foreach (var same in cards.GroupBy(c => c.Id).OrderBy(g => g.First().Cost).ThenBy(g => g.First().Name, StringComparer.Ordinal))
            {
                var card = same.First();
                var row = new Button(() => ChangeDeck(() => _collection.RemoveFromDeck(card.Id))) { tooltip = "한 장 빼기" }.With("deck-row");
                row.Add(new Label(card.Cost.ToString()).With("deck-row__cost"));
                row.Add(new Label(card.Name).With("deck-row__name"));
                row.Add(new Label($"x{same.Count()}").With("deck-row__count"));
                row.RegisterCallback<PointerEnterEvent>(_ => ShowDetail(card));
                if (_onKeywords != null)
                    KeywordWindow.BindRightClick(row, () => _onKeywords(card, _collection.ArchetypeOf(card)));
                _deckList.Add(row);
            }
            RefreshMissingPartners();
        }

        /// <summary>저장에 실패해도 화면의 덱으로 계속 할 수 있다. 다만 다음에 켜면 사라지므로 알린다.</summary>
        private bool TrySave(Action alongside = null)
        {
            try
            {
                _store.Save(_collection.ToSave());
                alongside?.Invoke();
                return true;
            }
            catch (Exception e) when (e is IOException || e is UnauthorizedAccessException)
            {
                _status.text = $"저장하지 못했습니다: {e.Message}";
                return false;
            }
        }

        // ── 웹 카드 가져오기 ─────────────────────────────────────

        private void OpenImport()
        {
            string downloads = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads");
            _importPath.value = CollectionStore.FindLatestWebExport(downloads) ?? "";
            _importError.text = "";
            _importPanel.RemoveFromClassList("hidden");
        }

        private void CloseImport() => _importPanel.AddToClassList("hidden");

        public void Import(string path)
        {
            path = CleanPath(path);
            if (!File.Exists(path))
            {
                _importError.text = "파일을 찾을 수 없습니다. 경로를 확인해 주세요.";
                return;
            }
            try
            {
                var file = WebExport.Parse(File.ReadAllText(path));
                var result = _store.Import(_collection, file);
                // 팩 파일을 바로 읽고 있으면 그쪽이 원본이다. 웹에서 온 사본으로 덮지 않는다.
                bool usesFlavor = file.Flavor != null && CardText.Flavor.Source == null;
                if (usesFlavor)
                {
                    _flavors.Save(file.Flavor);
                    _useFlavor(file.Flavor);
                }
                CloseImport();
                Redraw();
                _status.text = Describe(result, file, usesFlavor);
            }
            catch (Exception e) when (e is FormatException || e is IOException || e is UnauthorizedAccessException)
            {
                _importError.text = e.Message;
            }
        }

        /// <summary>고르기만 해서는 가져오지 않는다. 무엇을 골랐는지 보고 가져오기를 누른다.</summary>
        private static void ShowPicked(TextField field, Label error, string path)
        {
            field.value = path;
            error.text = "";
        }

        /// <summary>탐색기의 "경로로 복사"는 앞뒤에 따옴표를 붙인다.</summary>
        private static string CleanPath(string path) => (path ?? "").Trim().Trim('"');

        // ── 플레이버 팩 가져오기 ─────────────────────────────────

        private void OpenPack()
        {
            _packPath.value = CardText.Flavor.Source ?? FlavorSource.Find(Application.dataPath) ?? "";
            _packError.text = "";
            _packPanel.RemoveFromClassList("hidden");
        }

        private void ClosePack() => _packPanel.AddToClassList("hidden");

        private void ImportPack(string path)
        {
            path = CleanPath(path);
            if (!File.Exists(path) && !Directory.Exists(path))
            {
                _packError.text = "파일을 찾을 수 없습니다. 경로를 확인해 주세요.";
                return;
            }
            try
            {
                var flavor = FlavorSource.Read(path);
                _flavors.Save(flavor);
                _useFlavor(flavor);
                ClosePack();
                Redraw();
                _status.text = $"플레이버 팩을 켰습니다: {flavor.Label}";
            }
            catch (Exception e) when (e is FormatException || e is IOException || e is UnauthorizedAccessException)
            {
                _packError.text = e.Message;
            }
        }

        private static string Describe(ImportResult result, WebExport file, bool usesFlavor)
        {
            var parts = new List<string> { $"새 카드 {result.Added}장, 바뀐 카드 {result.Updated}장을 가져왔습니다." };
            if (result.DeckReplaced) parts.Add("출전 덱도 웹의 덱으로 바꿨습니다.");
            if (usesFlavor) parts.Add("플레이버 팩도 가져와 켰습니다.");
            if (file.TrimmedCards.Count > 0)
                parts.Add($"아직 없는 상태이상을 뺀 카드 {file.TrimmedCards.Count}장: {string.Join(", ", file.TrimmedCards)}");
            return string.Join(" ", parts);
        }
    }

    /// <summary>보관함의 카드 한 장과 덱에 넣고 빼는 버튼</summary>
    internal sealed class CardTile : VisualElement
    {
        private readonly Card _card;
        private readonly CardCollection _collection;
        private readonly Label _count = new Label().With("tile__count");
        private readonly Button _add;
        private readonly Button _remove;

        public CardTile(Card card, CardCollection collection, Action onAdd, Action onRemove, Action onDelete)
        {
            _card = card;
            _collection = collection;
            this.With("tile");
            Add(new CardView(card, collection.ArchetypeOf(card)));

            _remove = new Button(onRemove) { text = "-", name = "removeButton" }.With("button", "tile__step");
            _add = new Button(onAdd) { text = "+", name = "addButton" }.With("button", "tile__step");
            var row = new VisualElement().With("tile__row");
            row.Add(_remove);
            row.Add(_count);
            row.Add(_add);
            Add(row);
            if (onDelete != null) Add(DeleteButton(onDelete));
        }

        /// <summary>지운 카드는 다시 가져와야 돌아온다. 한 번 더 눌러야 지운다.</summary>
        private static Button DeleteButton(Action onDelete)
        {
            const string label = "보관함에서 삭제";
            bool armed = false;
            var button = new Button { text = label }.With("tile__delete");
            button.clicked += () =>
            {
                if (armed)
                {
                    onDelete();
                    return;
                }
                armed = true;
                button.text = "한 번 더 누르면 삭제";
            };
            button.RegisterCallback<PointerLeaveEvent>(_ =>
            {
                armed = false;
                button.text = label;
            });
            return button;
        }

        public void Refresh()
        {
            int count = _collection.CountInDeck(_card.Id);
            _count.text = $"덱 {count} / 보유 {CardCollection.Owned(_card)}";
            _remove.SetEnabled(count > 0);
            _add.SetEnabled(_collection.CanAddToDeck(_card).Ok);
            EnableInClassList("tile--in-deck", count > 0);
        }
    }
}
