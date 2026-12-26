using System;
using NovelDuelist.Core;
using Newtonsoft.Json;

namespace NovelDuelist.Data
{
    /// <summary>웹에서 내보낸 카드 묶음 JSON을 읽는다.</summary>
    public static class CardJson
    {
        // 웹 카드의 빈 값은 null이고, 이 코드가 모르는 필드도 섞여 있을 수 있다. 둘 다 무시하고 기본값을 쓴다.
        private static readonly JsonSerializerSettings Settings = new JsonSerializerSettings
        {
            NullValueHandling = NullValueHandling.Ignore,
            MissingMemberHandling = MissingMemberHandling.Ignore,
        };

        public static CardLibrary ParseLibrary(string json)
        {
            var library = JsonConvert.DeserializeObject<CardLibrary>(json, Settings);
            if (library == null || library.Cards.Count == 0 || library.Bosses.Count == 0)
                throw new FormatException("카드 데이터에 카드나 보스가 없습니다.");
            return library;
        }
    }
}
