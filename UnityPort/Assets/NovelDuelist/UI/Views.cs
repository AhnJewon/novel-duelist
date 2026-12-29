using System;
using System.Collections.Generic;
using System.Linq;
using NovelDuelist.Core;
using UnityEngine;
using UnityEngine.UIElements;

namespace NovelDuelist.UI
{
    internal static class ViewExtensions
    {
        private const int PopupStartMs = 30;
        private const int PopupEndMs = 900;

        public static T With<T>(this T element, params string[] classes) where T : VisualElement
        {
            foreach (string name in classes)
                if (!string.IsNullOrEmpty(name)) element.AddToClassList(name);
            return element;
        }

        /// <summary>체력이 바뀐 만큼을 숫자로 띄운다.</summary>
        public static void ShowHpChange(this VisualElement element, int change)
        {
            if (change == 0) return;
            var popup = new Label(change > 0 ? $"+{change}" : change.ToString()) { pickingMode = PickingMode.Ignore }.With("popup");
            popup.EnableInClassList("popup--heal", change > 0);
            element.Add(popup);
            popup.schedule.Execute(() => popup.AddToClassList("popup--gone")).StartingIn(PopupStartMs);
            popup.schedule.Execute(popup.RemoveFromHierarchy).StartingIn(PopupEndMs);
        }
    }

    /// <summary>보이는 이름과 실제 값이 다른 고르기 칸</summary>
    internal sealed class Choice<T> : DropdownField
    {
        private readonly IReadOnlyList<(T Value, string Name)> _options;

        public T Selected => _options[Mathf.Max(0, index)].Value;

        public Choice(string label, IReadOnlyList<(T Value, string Name)> options) : base(label, options.Select(o => o.Name).ToList(), 0)
        {
            _options = options;
        }

        public void Select(T wanted) =>
            index = Mathf.Max(0, _options.ToList().FindIndex(o => EqualityComparer<T>.Default.Equals(o.Value, wanted)));
    }

    /// <summary>손패의 카드 한 장</summary>
    internal sealed class CardView : VisualElement
    {
        public CardView(Card card, Archetype archetype)
        {
            this.With("card");
            var head = new VisualElement().With("card__head", card.Element);
            head.Add(new Label(card.Name).With("card__name"));
            Add(head);
            Add(new Label(card.Cost.ToString()).With("card__cost"));
            Add(new Label(CardText.Kind(card)).With("card__kind"));
            if (archetype != null) Add(new Label(archetype.Name).With("card__archetype"));
            Add(new Label(CardText.Face(card)).With("card__text"));
            Add(new Label(CardText.Stats(card)).With("card__stats"));
        }
    }

    /// <summary>마우스를 올린 카드의 자세한 설명 칸. 전투와 보관함이 함께 쓴다.</summary>
    internal sealed class CardDetail
    {
        private readonly ScrollView _scroll = new ScrollView(ScrollViewMode.Vertical) { horizontalScrollerVisibility = ScrollerVisibility.Hidden }.With("detail__scroll");
        private readonly VisualElement _art = new VisualElement().With("detail__art");
        private readonly Label _name = new Label().With("detail__name");
        private readonly Label _kind = new Label().With("detail__kind");
        private readonly Label _text = new Label().With("detail__text");
        private readonly Label _combo = new Label().With("detail__combo");
        private readonly VisualElement _footer = new VisualElement().With("detail__footer", "hidden");
        private readonly Action<Card, Archetype> _onKeywords;
        private Action _openCurrent;

        public CardDetail(VisualElement root, Action<Card, Archetype> onKeywords = null)
        {
            _onKeywords = onKeywords;
            root.Clear();
            _scroll.Add(_art);
            _scroll.Add(_name);
            _scroll.Add(_kind);
            _scroll.Add(_text);
            _scroll.Add(_combo);
            root.Add(_scroll);

            var button = new Button(() => _openCurrent?.Invoke()) { name = "detailKeywordButton", text = "용어 설명" }.With("detail__keyword-btn");
            _footer.Add(button);
            _footer.Add(new Label("카드 우클릭으로도 열림").With("detail__keyword-hint"));
            root.Add(_footer);
        }

        /// <summary>고른 카드가 없을 때의 안내문</summary>
        public void Show(string hint)
        {
            _openCurrent = null;
            _footer.AddToClassList("hidden");
            Set("카드 설명", "", hint, "", null);
        }

        public void Show(Card card, Archetype archetype, Texture2D art = null)
        {
            _openCurrent = _onKeywords == null ? (Action)null : () => _onKeywords(card, archetype);
            _footer.EnableInClassList("hidden", _openCurrent == null);
            Set(card.Name, $"{CardText.Kind(card)} · {CardText.RarityName(card.Rarity)}  {CardText.Stats(card)}",
                CardText.Rules(card), CardText.Combos(card, archetype), art);
        }

        private void Set(string name, string kind, string text, string combo, Texture2D art)
        {
            _name.text = name;
            _kind.text = kind;
            _text.text = text;
            _combo.text = combo;
            _art.style.backgroundImage = art;
            _art.EnableInClassList("hidden", art == null);
            _scroll.scrollOffset = Vector2.zero;
        }
    }

    /// <summary>전장의 소환수 또는 건축물. 몸이 살아 있는 동안 같은 뷰를 계속 쓴다.</summary>
    internal sealed class EntityView : VisualElement
    {
        private readonly Entity _entity;
        private readonly VisualElement _head;
        private readonly Label _stats;
        private readonly Label _state;
        private readonly Button _activate;
        private string _element;
        private int _shownHp;

        public EntityView(Entity entity, Action onActivate)
        {
            _entity = entity;
            _shownHp = entity.CurrentHp;
            this.With("entity", entity.IsStructure ? "entity--structure" : null);

            _head = new VisualElement().With("card__head");
            _head.Add(new Label(entity.Name).With("card__name"));
            Add(_head);
            _stats = new Label().With("entity__stats");
            Add(_stats);
            _state = new Label().With("entity__state");
            Add(_state);
            _activate = new Button(onActivate).With("button", "entity__activate");
            // 버튼을 누른 클릭이 소환수까지 올라가면 기동과 공격 선택이 함께 일어난다.
            _activate.RegisterCallback<ClickEvent>(evt => evt.StopPropagation());
            Add(_activate);
        }

        public void Refresh(BattleEngine battle, BattleSide side, bool playerCanAct)
        {
            // 속성은 전투 중에 바뀔 수 있다.
            if (_element != _entity.Element)
            {
                if (!string.IsNullOrEmpty(_element)) _head.RemoveFromClassList(_element);
                _element = _entity.Element;
                _head.With(_element);
            }

            string hp = $"{_entity.CurrentHp}/{_entity.MaxHp}";
            string shield = _entity.Shield > 0 ? CardText.Flavor.Text($"\n방어막 {_entity.Shield}") : "";
            _stats.text = _entity.IsStructure
                ? $"내구 {hp}{shield}"
                : $"공 {battle.EffectiveAttack(_entity, side)}  방 {battle.EffectiveDefense(_entity, side)}\n체 {hp}{shield}";
            _state.text = CardText.State(_entity, battle.TurnCount);

            var ability = _entity.Skill?.Activated;
            _activate.EnableInClassList("hidden", ability == null);
            if (ability != null)
            {
                int left = SkillInfo.ActivatedUsesPerTurn(ability) - _entity.ActivatedUsed;
                _activate.text = $"기동 {ability.Name} ({left})";
                _activate.SetEnabled(playerCanAct && side == battle.Me && battle.CanActivate(side, _entity).Ok);
            }

            this.ShowHpChange(_entity.CurrentHp - _shownHp);
            _shownHp = _entity.CurrentHp;
        }
    }

    /// <summary>한 진영의 전장 줄</summary>
    internal sealed class BoardView
    {
        private readonly VisualElement _root;
        private readonly BattleEngine _battle;
        private readonly BattleSide _side;
        private readonly Action<Entity, EntityView> _onCreated;
        private readonly Action<Entity> _onActivate;
        private readonly Dictionary<Entity, EntityView> _views = new Dictionary<Entity, EntityView>();

        public BoardView(VisualElement root, BattleEngine battle, BattleSide side, Action<Entity, EntityView> onCreated, Action<Entity> onActivate)
        {
            _root = root;
            _battle = battle;
            _side = side;
            _onCreated = onCreated;
            _onActivate = onActivate;
            _root.Clear();
        }

        public EntityView this[Entity entity] => _views[entity];

        public void Refresh(bool playerCanAct)
        {
            foreach (var gone in _views.Keys.Except(_side.Board).ToList())
            {
                _views[gone].RemoveFromHierarchy();
                _views.Remove(gone);
            }
            for (int i = 0; i < _side.Board.Count; i++)
            {
                var entity = _side.Board[i];
                if (!_views.TryGetValue(entity, out var view))
                {
                    view = new EntityView(entity, () => _onActivate(entity));
                    _views.Add(entity, view);
                    _onCreated(entity, view);
                }
                if (_root.childCount <= i || _root[i] != view) _root.Insert(i, view);
                view.Refresh(_battle, _side, playerCanAct);
            }
        }
    }

    /// <summary>체력, 방어막, 마나, 상태를 보여 주는 진영 정보 띠. 본체를 고를 때는 이것을 누른다.</summary>
    internal sealed class SidePanel
    {
        private readonly BattleEngine _battle;
        private readonly BattleSide _side;
        private readonly VisualElement _hpFill = new VisualElement().With("side-panel__hp-fill");
        private readonly Label _hpText = new Label().With("side-panel__hp-text");
        private readonly Label _shield = new Label().With("side-panel__stat");
        private readonly Label _mana = new Label().With("side-panel__stat", "side-panel__mana");
        private readonly Label _cards = new Label().With("side-panel__stat");
        private readonly VisualElement _tags = new VisualElement().With("side-panel__tags");
        private int _shownHp;

        public VisualElement Root { get; }

        public SidePanel(VisualElement root, BattleEngine battle, BattleSide side, Texture2D portrait = null)
        {
            Root = root.With("side-panel");
            Root.Clear();
            _battle = battle;
            _side = side;
            _shownHp = side.Hp;

            if (portrait != null)
            {
                var art = new VisualElement().With("side-panel__art");
                art.style.backgroundImage = portrait;
                Root.Add(art);
            }
            var hp = new VisualElement().With("side-panel__hp");
            hp.EnableInClassList("side-panel__hp--beside-art", portrait != null);
            hp.Add(_hpFill);
            hp.Add(_hpText);
            Root.Add(new Label(side.Name).With("side-panel__name"));
            Root.Add(hp);
            Root.Add(_shield);
            Root.Add(_mana);
            Root.Add(_cards);
            Root.Add(_tags);
        }

        public void Refresh()
        {
            int hp = Math.Max(0, _side.Hp);
            // 비율은 매번 달라지는 값이라 USS 클래스로 쓸 수 없다.
            _hpFill.style.width = Length.Percent(100f * hp / _side.MaxHp);
            _hpText.text = $"{hp} / {_side.MaxHp}";
            _shield.text = CardText.Flavor.Text($"방어막 {_side.Shield}");
            _mana.text = CardText.Flavor.Text($"마나 {_side.Mana}/{_side.MaxMana}");
            _cards.text = $"손패 {_side.Hand.Count}  덱 {_side.Deck.Count}  함정 {_side.Traps.Count}";
            _tags.Clear();
            foreach (string tag in CardText.Tags(_battle, _side)) _tags.Add(new Label(tag).With("tag"));

            Root.ShowHpChange(_side.Hp - _shownHp);
            _shownHp = _side.Hp;
        }
    }
}
