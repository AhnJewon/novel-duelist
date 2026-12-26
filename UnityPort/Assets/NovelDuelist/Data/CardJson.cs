using System;
using System.Reflection;
using NovelDuelist.Core;
using Newtonsoft.Json;
using Newtonsoft.Json.Serialization;

namespace NovelDuelist.Data
{
    /// <summary>카드 데이터 JSON을 읽고 쓴다. 필드 이름은 웹과 같은 camelCase다.</summary>
    public static class CardJson
    {
        // 웹 카드의 빈 값은 null이고, 이 코드가 모르는 필드도 섞여 있을 수 있다. 둘 다 무시하고 기본값을 쓴다.
        private static readonly JsonSerializerSettings Settings = new JsonSerializerSettings
        {
            NullValueHandling = NullValueHandling.Ignore,
            DefaultValueHandling = DefaultValueHandling.Ignore,
            MissingMemberHandling = MissingMemberHandling.Ignore,
            ContractResolver = new FieldsOnlyResolver { NamingStrategy = new CamelCaseNamingStrategy() },
        };

        public static CardLibrary ParseLibrary(string json)
        {
            var library = Parse<CardLibrary>(json);
            if (library == null || library.Cards.Count == 0 || library.Bosses.Count == 0)
                throw new FormatException("카드 데이터에 카드나 보스가 없습니다.");
            return library;
        }

        internal static T Parse<T>(string json) => JsonConvert.DeserializeObject<T>(json, Settings);

        internal static string Write(object value) => JsonConvert.SerializeObject(value, Settings);

        /// <summary>IsUnit 같은 속성은 필드에서 계산한 값이라 적지 않는다.</summary>
        private sealed class FieldsOnlyResolver : DefaultContractResolver
        {
            protected override JsonProperty CreateProperty(MemberInfo member, MemberSerialization memberSerialization)
            {
                var property = base.CreateProperty(member, memberSerialization);
                property.Ignored = member is PropertyInfo;
                return property;
            }
        }
    }
}
