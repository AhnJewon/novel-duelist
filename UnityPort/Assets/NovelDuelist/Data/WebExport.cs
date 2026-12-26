using System;
using System.Collections.Generic;
using System.Linq;
using NovelDuelist.Core;
using Newtonsoft.Json;

namespace NovelDuelist.Data
{
    /// <summary>
    /// 웹 보관함의 "유니티로 내보내기"가 만든 파일 (js/unity-export.js).
    /// 웹이 자기 표기를 모두 정리해서 적으므로 여기서는 적힌 대로 읽고, 이 버전이 모르는 것만 걷어낸다.
    /// </summary>
    public sealed class WebExport
    {
        private const string ExpectedFormat = "novel-duelist-unity";
        private const int SupportedVersion = 1;

        public string Format;
        public int Version;
        public List<Card> Cards = new List<Card>();
        public List<Archetype> Archetypes = new List<Archetype>();
        public List<string> Deck = new List<string>();

        /// <summary>카드 id마다 JPEG 그림 하나 (base64)</summary>
        public Dictionary<string, string> Art = new Dictionary<string, string>();

        /// <summary>웹에서 켜 둔 플레이버 팩. 꺼 두었거나 없으면 null이다.</summary>
        public FlavorPack Flavor;

        /// <summary>이 버전에 없는 효과를 떼어 낸 카드의 이름</summary>
        [JsonIgnore] public readonly List<string> TrimmedCards = new List<string>();

        /// <exception cref="FormatException">유니티용으로 내보낸 파일이 아니다. 메시지는 화면에 그대로 보인다.</exception>
        public static WebExport Parse(string json)
        {
            WebExport file;
            try
            {
                file = CardJson.Parse<WebExport>(json);
            }
            catch (JsonException)
            {
                // 웹의 "덱 JSON 백업"처럼 모양이 다른 JSON도 여기로 온다.
                file = null;
            }
            if (file?.Format != ExpectedFormat)
                throw new FormatException("웹 보관함의 \"유니티로 내보내기\"로 만든 파일이 아닙니다.");
            if (file.Version > SupportedVersion)
                throw new FormatException("이 파일은 더 새로운 버전에서 만들었습니다. 게임을 업데이트해 주세요.");

            file.Cards = file.Cards.Where(IsUsable).GroupBy(c => c.Id).Select(same => same.First()).ToList();
            file.Archetypes = file.Archetypes.Where(a => !string.IsNullOrEmpty(a.Id) && !string.IsNullOrEmpty(a.Name)).ToList();
            foreach (var card in file.Cards)
                if (file.TrimUnknownStatus(card.Skill)) file.TrimmedCards.Add(card.Name);
            foreach (var archetype in file.Archetypes) file.TrimUnknownCombos(archetype);
            return file;
        }

        private static bool IsUsable(Card card) =>
            !string.IsNullOrEmpty(card.Id) && !string.IsNullOrEmpty(card.Name)
            && (card.CardType == CardTypes.Unit || card.CardType == CardTypes.Spell
                || card.CardType == CardTypes.Structure || card.CardType == CardTypes.Trap);

        /// <summary>웹의 플레이버 팩은 상태이상을 새로 만들 수 있다. 팩이 함께 오지 않았으면 걸 수 없으므로 뗀다.</summary>
        private bool TrimUnknownStatus(Skill skill)
        {
            if (skill == null) return false;
            bool trimmed = TrimUnknownStatus(skill.Activated);
            if (!skill.HasStatus || !IsUnknownStatus(skill.StatusEffect.Type)) return trimmed;
            skill.StatusEffect = null;
            return true;
        }

        private void TrimUnknownCombos(Archetype archetype)
        {
            archetype.Combos.RemoveAll(c => ComboAction.Get(c.Action) == null);
            foreach (var combo in archetype.Combos) combo.Statuses?.RemoveAll(IsUnknownStatus);
            archetype.ComboStatuses.RemoveAll(IsUnknownStatus);
        }

        private bool IsUnknownStatus(string type) =>
            StatusCatalog.Get(type) == null && Flavor?.Rules?.StatusEffects?.ContainsKey(type) != true;
    }
}
