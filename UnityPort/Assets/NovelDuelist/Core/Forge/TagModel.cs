using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;

namespace NovelDuelist.Core
{
    /// <summary>
    /// 태그 모델 TIPO에게 보낼 글과 그 답의 정리 (원본 tag-slm.js).
    /// TIPO는 대화하지 않고 글을 이어 쓰기만 한다. 답에는 남의 캐릭터, 서로 모순되는 태그, 그림을 망치는 태그가 섞여 나오므로
    /// 반드시 Clean을 지나야 한다.
    /// </summary>
    public static class TagModel
    {
        private const int MaxArtistContext = 24;
        private const RegexOptions Loose = RegexOptions.IgnoreCase;

        private static readonly Regex MetaLine =
            new Regex(@"^\s*(quality|rating|artist|characters?|copyrights?|meta|aspect\s*ratio|target|short|long|general|tag)\s*:", Loose);
        private static readonly Regex NameLine = new Regex(@"^\s*(?:copyrights?|characters?)\s*:\s*(.+)$", Loose | RegexOptions.Multiline);
        private static readonly Regex ControlToken = new Regex(@"<\|[^|]*\|>|</?[a-z_]+>", Loose);

        /// <summary>NovelAI가 강조로 읽는 글자. 소괄호는 태그 이름의 일부라 막지 않는다.</summary>
        private static readonly Regex Weighting = new Regex(@"[{}\[\]<>|]|::");

        private static readonly Regex ColoredThing =
            new Regex(@"^(?:red|blue|green|yellow|black|white|grey|gray|brown|pink|purple|orange|aqua|gold|silver) ([a-z]+)$");

        /// <summary>그림과 무관한 태그</summary>
        private static readonly HashSet<string> Junk = Words("tachi-e, official art, official wallpaper, absurdres, highres, hires, web source, "
            + "non-web source, third-party source, animated, artist request, character request, commentary, commentary request, translated, "
            + "translation request, copyright name, fake screenshot, gameplay mechanics, health bar, meme, parody, 3d, no eyes, dated, "
            + "logo, border, letterboxed, bad id, bad link, photo, scan, md5 mismatch, revision, variant set");

        /// <summary>긍정 프롬프트에 있으면 그림을 망치는 태그. 빼는 데서 그치지 않고 부정 프롬프트로 보낸다.</summary>
        private static readonly HashSet<string> Harmful = Words("blurry, blurry background, blurry foreground, out of focus, depth of field, bad anatomy, "
            + "bad hands, bad proportions, extra digits, missing fingers, monochrome, greyscale, grayscale, sepia, sketch, lineart, unfinished, "
            + "flat color, lowres, worst quality, low quality, jpeg artifacts, watermark, signature, artist name, username, english text, "
            + "japanese text, text, speech bubble, artist logo, artist self-insert, twitter username, web address, patreon username");

        /// <summary>작가 자리에 오지만 사람이 아닌 것</summary>
        private static readonly HashSet<string> NotArtists = Words("banned artist, artist request, artist name, unknown artist, various artists, "
            + "anonymous artist, official art, third-party edit, self-upload, original, artist, none, empty");

        /// <summary>한 그림에 하나만 있어야 하는 것들. TIPO는 머리색을 다섯 가지씩 늘어놓는다.</summary>
        private static readonly Regex[] OnlyOne = new[]
        {
            @"(multicolored |gradient |two-tone |streaked |dark |light |pale )?(red|blue|green|blonde|blond|black|white|grey|gray|brown|pink|purple|silver|orange|aqua|platinum blonde) hair",
            "(very long|long|medium|short|very short) hair",
            "(red|blue|green|yellow|black|white|grey|gray|brown|pink|purple|orange|aqua|violet|golden|gold) eyes",
            "closed eyes|one eye closed|half-closed eyes|empty eyes|glowing eyes",
            "looking (at viewer|away|to the side|down|up|back|afar)",
            "open mouth|closed mouth|parted lips",
            @":d|:o|:\||:3|:p|;d|;\)|\^_\^|o_o|\+_\+",
            "smile|frown|grin|serious|angry|sad|surprised|expressionless|blush",
            "(white|black|grey|gray|blue|red|green|purple|yellow|pink|orange|brown|simple|gradient|dark|two-tone) background",
            "full body|upper body|lower body|cowboy shot|portrait|close-up|from side|from behind|from above|from below|profile|wide shot",
            "[1-6]girls?|[1-6]boys?|multiple (girls|boys|characters)|no humans",
            "day|night|sunset|sunrise|dusk|dawn",
        }.Select(p => new Regex($"^(?:{p})$")).ToArray();

        // 🐛 수정: 원본은 끝에 <|input_end|>를 붙였는데 이 모델은 그 표시를 모른다. 태그 대신 문장 조각으로 답을 시작했다.
        public static string ExpandPrompt(IEnumerable<string> tags, string rating) =>
            $"quality: masterpiece\nrating: {rating}\nartist: <|empty|>\n{Blanks}tag: {string.Join(", ", tags)},";

        /// <summary>작가는 따로 묻는다. 이어 쓰는 모델이라 앞에 비워 둔 칸으로 돌아가 채우지 않는다.</summary>
        public static string ArtistPrompt(IEnumerable<string> tags, string rating) =>
            $"quality: masterpiece\nrating: {rating}\n{Blanks}tag: {string.Join(", ", tags.Take(MaxArtistContext))}\nartist:";

        private const string Blanks = "characters: <|empty|>\ncopyrights: <|empty|>\naspect ratio: 1.0\ntarget: <|long|>\n";

        /// <param name="scenery">카드가 이미 정한 태그. 이것과 모순되는 태그는 버린다.</param>
        /// <param name="concept">사람이 적은 컨셉. 작품이나 캐릭터를 직접 적었을 때만 그 태그를 남긴다.</param>
        /// <param name="unwanted">부정 프롬프트로 보낼 태그.</param>
        public static List<string> Clean(string answer, IReadOnlyCollection<string> scenery, string concept, out List<string> unwanted)
        {
            answer = answer ?? "";
            // 이름 줄은 아래에서 지워지므로 먼저 읽는다.
            var names = new HashSet<string>(NameLine.Matches(answer).Cast<Match>().SelectMany(m => m.Groups[1].Value.Split(','))
                .Select(Normalize).Where(n => n.Length > 0));
            string context = (concept + " " + string.Join(" ", scenery)).ToLowerInvariant();
            string scene = string.Join(", ", scenery).ToLowerInvariant();
            var seen = new HashSet<string>(scenery.Select(Normalize));
            var taken = new HashSet<Regex>(OnlyOne.Where(family => seen.Any(family.IsMatch)));

            var tags = new List<string>();
            unwanted = new List<string>();
            string text = string.Join("\n", answer.Split('\n').Where(line => !MetaLine.IsMatch(line)));
            foreach (string tag in ControlToken.Replace(text, " ").Split(',', '\n').Select(Normalize))
            {
                if (!LooksLikeTag(tag) || Junk.Contains(tag) || !seen.Add(tag)) continue;
                if (Harmful.Contains(tag))
                {
                    unwanted.Add(tag);
                    continue;
                }
                // 막은 이름을 부정 프롬프트로 보내지 않는다. 캐릭터만이 아니라 그 작품의 그림체까지 밀려난다.
                if ((tag.Contains("(") || names.Contains(tag)) && !Mentions(context, tag)) continue;
                if (Contradicts(scene, tag)) continue;
                var family = OnlyOne.FirstOrDefault(f => f.IsMatch(tag));
                if (family != null && !taken.Add(family)) continue;
                tags.Add(tag);
            }
            return tags;
        }

        /// <returns>작가 이름으로 볼 수 없으면 null. 모르는 이름을 넣으면 그림이 엉뚱해진다.</returns>
        public static string CleanArtist(string answer)
        {
            string first = Normalize(ControlToken.Replace(Regex.Replace((answer ?? "").Split(',', '\n')[0], @"\(\s*\d[\d,]*\s*\)?", ""), ""));
            bool isName = first.Length >= 3 && first.Length <= 32 && Regex.IsMatch(first, "^[a-z0-9 .'-]+$") && Regex.IsMatch(first, "[a-z]{3}")
                && first.Count(c => c == '\'') <= 1 && first.Split(' ').Length <= 3 && first.Split(' ').All(w => w.Length >= 3);
            return isName && !NotArtists.Contains(first) ? first : null;
        }

        private static bool LooksLikeTag(string tag) =>
            tag.Length >= 2 && tag.Length <= 40 && !tag.All(char.IsDigit) && !Weighting.IsMatch(tag)
            && Regex.Replace(tag, @"\([^)]*\)", "").Split(new[] { ' ' }, StringSplitOptions.RemoveEmptyEntries).Length <= 4;

        private static bool Mentions(string context, string tag) =>
            // 🐛 수정: 글자로만 견주어서, 장면의 sailors가 sailor로 시작하는 작품의 태그를 들여보냈다.
            Regex.Split(tag, @"[\s()]+").Any(word => word.Length >= 3 && Regex.IsMatch(context, $@"(^|[^a-z0-9]){Regex.Escape(word)}([^a-z0-9]|$)"));

        /// <summary>장소를 지우는 단색 배경이거나, 장면에 나온 물건을 다른 색으로 말하는 태그인가.</summary>
        private static bool Contradicts(string context, string tag)
        {
            if (tag.EndsWith(" background", StringComparison.Ordinal)) return true;
            var colored = ColoredThing.Match(tag);
            return colored.Success && Mentions(context, colored.Groups[1].Value);
        }

        private static string Normalize(string tag) =>
            Regex.Replace(Regex.Replace((tag ?? "").Replace('_', ' '), @"\s+", " ").Trim().ToLowerInvariant(), "[.;:]+$", "");

        private static HashSet<string> Words(string list) => new HashSet<string>(ArtPrompt.Tags(list));
    }
}
