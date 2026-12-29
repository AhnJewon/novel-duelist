using System;
using System.Collections.Generic;
using NovelDuelist.Core;
using UnityEngine;
using UnityEngine.UIElements;

namespace NovelDuelist.UI
{
    /// <summary>
    /// 카드, 전장의 몸, 본체에 나오는 낱말의 뜻을 보여 주는 창.
    /// 여닫을 때 전투의 공격이나 대상 선택을 건드리지 않는다.
    /// </summary>
    internal sealed class KeywordWindow
    {
        private readonly VisualElement _panel;
        private readonly Label _title;
        private readonly VisualElement _list;
        private readonly ScrollView _body;
        private readonly Label _name;
        private readonly Label _kind;
        private readonly Label _text;
        private readonly List<Button> _buttons = new List<Button>();
        private IReadOnlyList<(string Key, string Name, string Kind, string Text)> _notes = Array.Empty<(string, string, string, string)>();

        public bool IsOpen => !_panel.ClassListContains("hidden");

        public KeywordWindow(VisualElement panel)
        {
            _panel = panel;
            _title = panel.Q<Label>("keywordTitle");
            _list = panel.Q("keywordList");
            _body = panel.Q<ScrollView>("keywordBody");
            _name = panel.Q<Label>("keywordName");
            _kind = panel.Q<Label>("keywordKind");
            _text = panel.Q<Label>("keywordText");

            _title.enableRichText = false;
            _name.enableRichText = false;
            _kind.enableRichText = false;
            _text.enableRichText = false;

            panel.Q<Button>("closeKeywordButton").clicked += Close;
            // 창 밖 어두운 바탕을 눌렀을 때만 닫고, 뒤쪽의 카드나 전장으로 클릭이 새지 않게 막는다.
            panel.RegisterCallback<ClickEvent>(evt =>
            {
                if (evt.target == _panel) Close();
                evt.StopPropagation();
            });
            panel.RegisterCallback<PointerDownEvent>(evt => evt.StopPropagation());
        }

        public void OpenCard(Card card, Archetype archetype, IEnumerable<Card> owned)
        {
            if (card == null) return;
            Open(card.Name, CardText.Keywords(card, archetype, owned));
        }

        public void OpenSide(BattleSide side)
        {
            if (side == null) return;
            var notes = CardText.Keywords(side);
            if (notes.Count == 0) return;
            Open(side.Name, notes);
        }

        public void Open(string title, IReadOnlyList<(string Key, string Name, string Kind, string Text)> notes)
        {
            if (notes == null || notes.Count == 0) return;
            _notes = notes;
            _title.text = title ?? "";
            _list.Clear();
            _buttons.Clear();

            for (int i = 0; i < notes.Count; i++)
            {
                int index = i;
                var button = new Button(() => Select(index))
                {
                    name = $"keywordItem_{i}",
                    text = notes[i].Name,
                    enableRichText = false,
                }.With("keyword__chip");
                _buttons.Add(button);
                _list.Add(button);
            }

            Select(0);
            _panel.RemoveFromClassList("hidden");
            KeepKeys();
        }

        public void Select(int index)
        {
            if (index < 0 || index >= _notes.Count) return;
            for (int i = 0; i < _buttons.Count; i++)
                _buttons[i].EnableInClassList("is-chosen", i == index);

            // CardText.Keywords가 이미 팩의 낱말까지 바꿨으므로 Flavor.Text를 다시 부르지 않는다.
            var note = _notes[index];
            _name.text = note.Name;
            _kind.text = note.Kind;
            _text.text = note.Text;
            _body.scrollOffset = Vector2.zero;
        }

        public void Close()
        {
            if (!IsOpen) return;
            _panel.AddToClassList("hidden");
            KeepKeys();
        }

        /// <summary>Esc는 포커스가 화면 안에 있을 때만 온다. 창을 여닫으면 누른 버튼이 사라져 포커스를 잃으므로 화면에 돌려준다.</summary>
        private void KeepKeys() => _panel.parent.Focus();

        /// <summary>오른쪽 클릭은 ClickEvent로 오지 않아 공격이나 대상 선택을 일으키지 않는다.</summary>
        public static void BindRightClick(VisualElement element, Action onOpen)
        {
            if (element == null || onOpen == null) return;
            element.RegisterCallback<PointerDownEvent>(evt =>
            {
                if (evt.button != 1) return;
                evt.StopPropagation();
                onOpen();
            }, TrickleDown.TrickleDown);
        }
    }
}
