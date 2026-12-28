using System.Collections.Generic;
using System.Linq;
using System.Text;

namespace NovelDuelist.Core
{
    /// <summary>
    /// AI에게 보낼 보스 기획 지시문. AI가 정하는 것은 이름, 대사, 생김새이고, 체력과 방어막은 묻지 않는다.
    /// </summary>
    public static class BossPrompt
    {
        public static string System(BossBrief brief)
        {
            var text = new StringBuilder();
            text.AppendLine("너는 카드게임의 보스 디자이너다. 컨셉을 읽고 보스 하나를 기획해 JSON 객체 하나로만 답한다. 이름과 대사는 한국어, title과 그림 묘사는 영어다. 인물과 세계는 모두 새로 지어낸 것이고, 인물은 모두 성인이다.");
            text.AppendLine().AppendLine("# 보스의 인상").AppendLine($"{brief.Style.Impression}이다. 이 인상이 이름, 대사, 생김새에 드러나게 하라.");
            text.AppendLine().AppendLine("# 이름")
                .AppendLine($"{CardNaming.MaxLength}자 안에서 짓는다. 이 보스만의 고유명을 넣는다. 예: 서리 마녀 엘리시아, 뇌제 발토르. 컨셉의 문장을 그대로 옮기지 않는다.");
            text.AppendLine().AppendLine("# 대사").AppendLine("각각 한 문장, 40자 안팎이다. 컨셉에 맞는 말투를 끝까지 지킨다.")
                .AppendLine("- dialogueOnStart: 싸움을 시작하며 상대에게 하는 말")
                .AppendLine("- dialogueLowHp: 체력이 얼마 남지 않아 격노하며 하는 말");
            text.AppendLine().AppendLine("# 그림").AppendLine("보스 하나만 나온다. 카메라가 볼 수 있는 것만 영어 구절로 적는다. 작가, 화풍, 화질은 적지 않는다.")
                .AppendLine("- visualSeeds: 생김새, 옷, 무기, 몸집. 예: towering frost witch, crown of icicles, pale blue eyes")
                .AppendLine("- place: 보스가 있는 곳과 배경. 예: frozen throne room, shattered pillars")
                .AppendLine("- pose: 단부루 구도(from below, cowboy shot, full body, wide shot 중 하나)와 동작 하나. 예: from below, raising staff")
                .AppendLine($"- sex: 그림에 나오는 몸. 사람 모습이 아닌 괴물이나 기계는 {BodySex.None}이다.");
            if (brief.Request.Archetype != null) AppendArchetype(text, brief.Request.Archetype);

            text.AppendLine().AppendLine("# 답의 모양").AppendLine("{")
                .AppendLine("  \"name\": \"한국어 이름\", \"title\": \"English title\",")
                .AppendLine($"  \"element\": \"{brief.Element ?? string.Join("|", Elements.All)}\",")
                .AppendLine($"  \"sex\": \"{BodySex.Female}|{BodySex.Male}|{BodySex.None}\",")
                .AppendLine("  \"dialogueOnStart\": \"한국어 한 문장\", \"dialogueLowHp\": \"한국어 한 문장\",")
                .AppendLine("  \"visualSeeds\": \"영어 구절 3~6개\", \"place\": \"영어 구절 2~4개\", \"pose\": \"영어 구절 2~3개\"")
                .AppendLine("}");
            string directive = brief.Request.Flavor.Directive;
            if (!string.IsNullOrWhiteSpace(directive)) text.AppendLine().AppendLine(directive.Trim());
            return text.ToString();
        }

        public static string User(BossBrief brief)
        {
            var request = brief.Request;
            var lines = new List<string> { "컨셉: " + (string.IsNullOrWhiteSpace(request.Concept) ? "자유롭게 정한다" : request.Concept.Trim()) };
            if (brief.Element != null) lines.Add($"속성: {Elements.NameOf(brief.Element)}");
            if (!string.IsNullOrWhiteSpace(request.Name)) lines.Add($"보스 이름: {request.Name.Trim()} (그대로 쓴다)");
            return string.Join("\n", lines);
        }

        public static string Retry(IEnumerable<string> problems) =>
            "\n\n방금 만든 보스에 문제가 있다. 같은 컨셉을 지키면서 아래만 고쳐 JSON을 다시 출력하라.\n"
            + string.Join("\n", problems.Select((p, i) => $"{i + 1}. {p}"));

        private static void AppendArchetype(StringBuilder text, Archetype archetype)
        {
            text.AppendLine().AppendLine("# 이끄는 무리").AppendLine($"이 보스는 [{archetype.Name}]의 우두머리다. 같은 무리로 보이게 하라.");
            string concept = string.IsNullOrWhiteSpace(archetype.Concept) ? archetype.Description : archetype.Concept;
            if (!string.IsNullOrWhiteSpace(concept)) text.AppendLine(concept.Trim());
        }
    }
}
