using System;
using System.Collections.Generic;

namespace NovelDuelist.UI
{
    /// <summary>대상을 고르는 중인 상태. 필요한 수만큼 고르면 바로 실행한다.</summary>
    internal sealed class TargetSelection
    {
        private readonly Action<List<string>> _confirm;
        private readonly int _need;

        public readonly string Title;
        public readonly List<string> Keys;
        public readonly List<string> Picked = new List<string>();

        public TargetSelection(string title, List<string> keys, int need, Action<List<string>> confirm)
        {
            Title = title;
            Keys = keys;
            _need = need;
            _confirm = confirm;
        }

        public string Prompt => _need > 1 ? $"{Title}: 대상을 고르세요 ({Picked.Count}/{_need})" : $"{Title}: 대상을 고르세요";

        /// <summary>대상을 고르거나, 이미 고른 것이면 푼다. 다 골라서 실행했으면 true.</summary>
        public bool Toggle(string key)
        {
            if (!Keys.Contains(key)) return false;
            if (!Picked.Remove(key)) Picked.Add(key);
            if (Picked.Count < _need) return false;
            _confirm(Picked);
            return true;
        }
    }
}
