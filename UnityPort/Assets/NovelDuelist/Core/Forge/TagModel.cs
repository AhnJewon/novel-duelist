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
            "full body|full body shot|full shot|upper body|lower body|cowboy shot|portrait|close-up|wide shot|very wide shot|medium shot",
            "from side|from behind|from above|from below|profile|dutch angle",
            "[1-6]girls?|[1-6]boys?|multiple (girls|boys|characters)|no humans",
            "day|night|sunset|sunrise|dusk|dawn|twilight|morning|noon|midnight",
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
                if (Harmful.Contains(tag) || tag.EndsWith(" text", StringComparison.Ordinal))
                {
                    unwanted.Add(tag);
                    continue;
                }
                // 막은 이름을 부정 프롬프트로 보내지 않는다. 캐릭터만이 아니라 그 작품의 그림체까지 밀려난다.
                // (sky)는 작품이 아니라 별의 뜻을 가르는 말이다.
                if (((tag.Contains("(") && !tag.EndsWith("(sky)", StringComparison.Ordinal)) || names.Contains(tag)) && !Mentions(context, tag)) continue;
                if (Contradicts(scene, context, tag)) continue;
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

        private static readonly Regex CaptionStart = new Regex(@"^(?:there is|there are|this is|in the|on the) ");
        private static readonly Regex CaptionEnd = new Regex(@" (?:a|an|the|with|of|in|on|to|and|or)$");

        private static readonly HashSet<string> HumanOnlyTags = Words(
            "ambiguous gender, breasts, dark-skinned female, manly, beard, facial hair, hair ornament, braid, twin braids, sidelocks, eyelashes, "
            + "dress, shirt, pants, skirt, shoes, boots, footwear, legwear, sleeves, collarbone, bare shoulders");
        private static readonly HashSet<string> FocusOnPersonTags = Words("solo, solo focus, looking at viewer, character focus");
        private static readonly HashSet<string> FemaleOnlyTags = Words("ambiguous gender, dark-skinned female, breasts, 1girl");
        private static readonly HashSet<string> MaleOnlyTags = Words("ambiguous gender, manly, beard, facial hair, 1boy");
        private static readonly HashSet<string> AnimalEarTags = Words("animal ears, cat ears, fox ears, wolf ears, rabbit ears, dog ears");
        private static readonly HashSet<string> GoreTags = Words("hanged, blood, blood stain, blood trail, blood on weapon");
        private static readonly HashSet<string> BodyAnomalyTags = Words("monster boy, monster girl, monsterification, no arms, no legs, extra arms");
        private static readonly HashSet<string> CreatureTags = Words("monster, giant monster, creature, animal, giant animal, animal focus, dragon, dragon claw, claws, cat, dog");
        private static readonly Regex FaceTag = new Regex(@"\b(?:eyes?|mouth|teeth|fangs?|tongue|face)$");
        private static readonly HashSet<string> DeepWaterContradictTags = Words("sunlight, sunbeam");
        private static readonly HashSet<string> DayTags = Words("day, blue sky, clear sky, sunlight, sunbeam, sun, sunrise, morning, noon");
        private static readonly HashSet<string> StormContradictTags = Words("blue sky, clear sky, sunlight, sunbeam, sun, rainbow");
        private static readonly HashSet<string> NightTags = Words(
            "night, night sky, starry sky, star (sky), milky way, moon, moonlight, shooting star, meteor shower, constellation, "
            + "sunset, dusk, twilight, dawn, sunrise, planet, galaxy");
        private static readonly HashSet<string> CloudTags = Words("cloud, cloudy sky, storm cloud, overcast, rain");
        private static readonly HashSet<string> UnderwaterContradictTags = Words(
            "sky, blue sky, cloudy sky, night sky, starry sky, cloud, sunset, sunrise, sun, rain, snow, snowing, "
            + "fire, flames, volcano, forest, tree, grass, mountain, city lights");
        private static readonly HashSet<string> IndoorContradictTags = Words(
            "outdoors, sky, blue sky, night sky, starry sky, cloud, sun, sunlight, sunbeam, sunset, sunrise, "
            + "tree, forest, grass, mountain, ocean, beach, landscape, horizon, snowing, rain, nature, pollen, mushroom");
        private static readonly HashSet<string> DesertContradictTags = Words(
            "beach, beach volleyball, ocean, sea, volcano, volcano fissure, volcano cake, volcano torture, eruption, magma, lava, "
            + "snow, ice, forest, underwater");
        private static readonly HashSet<string> SciFiTags = Words(
            "science fiction, spacecraft, spaceship, vaporwave, light bulb, industrial pipe, cellphone, smartphone, "
            + "computer, television, skyscraper, car, airplane, beach volleyball");

        private static readonly Regex NightScene = WordHint("night|twilight|dusk|moonlight|midnight|starry|aurora");
        private static readonly Regex StormScene = WordHint("storm|stormy|thunderstorm|thundercloud|dark clouds|storm clouds|overcast|rain|blizzard");
        private static readonly Regex ClearDayScene = WordHint("clear azure sky|azure sky|blue sky|cloudless|morning|noon|sunlight|day");
        private static readonly Regex CloudlessScene = WordHint("cloudless|clear azure sky|clear sky");
        private static readonly Regex UnderwaterScene = WordHint("underwater|submerged|sunken|ocean floor|deep sea|coral reef|seabed|seafloor");
        private static readonly Regex DeepWaterScene = WordHint("ocean floor|deep sea|deep ocean|abyssal|seabed|seafloor");
        private static readonly Regex IndoorScene = WordHint(
            "indoors|interior|theater|theatre|stage|workshop|library|dungeon|forge|hall|corridor|room|vault|chamber|cathedral|temple|tavern|laboratory|study|crypt");
        private static readonly Regex OutdoorScene = WordHint("outdoors|exterior|sky|floating islands?|open air|rooftop|roofless");
        private static readonly Regex DesertScene = WordHint("desert|sand dune|sandstone|wasteland");
        private static readonly Regex DesertExclude = WordHint("beach|ocean|volcano|snow|snowy|ice|frozen|tundra|glacier");
        private static readonly Regex SciFiContext = WordHint("sci-fi|science fiction|cyber|space|hologram|futuristic|modern|neon|laser|spaceship|spacecraft|robot|android|mecha");
        private static readonly Regex WingContext = WordHint("wing|wings|angel|bird|dragon|fairy|griffin|bat");
        private static readonly Regex AngelContext = WordHint("angel|halo|saint|seraph");
        private static readonly Regex HornContext = WordHint("horn|horns|demon|dragon|devil|oni");
        private static readonly Regex TailContext = WordHint("tail|beast|dragon|demon|furry|mermaid|ghost");
        private static readonly Regex TentacleContext = WordHint("tentacle|tentacles|octopus|squid|kraken|aberration");
        private static readonly Regex AnimalEarContext = WordHint("ear|ears|beast|furry|cat|fox|wolf|rabbit|dog");
        // 컨셉은 한국어로 적힌다. 한국어에는 조사가 붙으므로 낱말 경계를 보지 않는다.
        private static readonly Regex CreatureContext = new Regex(
            @"\b(?:monsters?|beasts?|creatures?|animals?|dragons?|demons?|mimic|slime|cats?|dogs?|rodents?|undead|wol(?:f|ves)|birds?|snakes?|serpents?|kraken|whales?|golems?)\b|괴물|괴수|몬스터|짐승|동물|마물|드래곤|미믹", Loose);
        private static readonly Regex MachineContext = new Regex(
            @"\b(?:mechanical|clockwork|machines?|robots?|androids?|cyborg|mecha|golems?|automatons?|prosthetic|construct)\b|기계|태엽|로봇|골렘|의수", Loose);
        private static readonly Regex MachineBody = new Regex(@"\b(?:cyborg|prosthetics?|mechanical (?:arms?|hands?|legs?|limbs?))\b|의수|의족", Loose);
        private static readonly Regex RobeScene = WordHint("robes?|robed");
        private static readonly Regex ArmorContext = WordHint("armou?r|armou?red|knights?|plate");
        /// <summary>장면에 무기가 적혀 있으면 다른 갈래의 무기를 막는다. 녹슨 장검을 든 기사에게 창까지 쥐여 주었다.</summary>
        private static readonly Regex[] Weapons = new[]
        {
            "swords?|longswords?|greatswords?|shortswords?|broadswords?|katanas?|rapiers?|sabers?|claymores?",
            "spears?|polearms?|lances?|halberds?|tridents?|naginatas?|javelins?|pikes?",
            "axes?|battle axes?|hatchets?",
            @"bow \(weapon\)|longbows?|crossbows?|quivers?|arrows?|bow and arrow",
            "guns?|rifles?|pistols?|handguns?",
            "scythes?",
        }.Select(p => new Regex($@"(?<![a-z0-9])(?:{p})(?![a-z0-9])", Loose)).ToArray();
        private static readonly Regex GoreContext = WordHint("blood|gore|hanged");
        private static readonly Regex MultipleScene = WordHint("multiple characters|[2-6]girls|[2-6]boys");
        private static readonly Regex SingleBoyScene = WordHint("1boy");
        private static readonly Regex SingleGirlScene = WordHint("1girl");
        private static readonly Regex HumanCountTag = new Regex(@"^(?:[1-6](?:girl|boy)s?|multiple (?:girls|boys))$");

        private static bool LooksLikeTag(string tag) =>
            tag.Length >= 2 && tag.Length <= 40 && !tag.All(char.IsDigit) && !Weighting.IsMatch(tag)
            && !CaptionStart.IsMatch(tag) && !CaptionEnd.IsMatch(tag)
            && Regex.Replace(tag, @"\([^)]*\)", "").Split(new[] { ' ' }, StringSplitOptions.RemoveEmptyEntries).Length <= 4;

        private static bool Mentions(string context, string tag) =>
            // 🐛 수정: 글자로만 견주어서, 장면의 sailors가 sailor로 시작하는 작품의 태그를 들여보냈다.
            Regex.Split(tag, @"[\s()]+").Any(word => word.Length >= 3 && Regex.IsMatch(context, $@"(^|[^a-z0-9]){Regex.Escape(word)}([^a-z0-9]|$)"));

        /// <summary>장소를 지우는 단색 배경이거나, 장면에 나온 물건·인물·시간대·환경과 모순되는 태그인가.</summary>
        private static bool Contradicts(string scene, string context, string tag)
        {
            if (tag == "no humans" || tag.EndsWith(" background", StringComparison.Ordinal)) return true;
            var colored = ColoredThing.Match(tag);
            // 옷은 robes로도 robe로도 적는다. 작품 이름을 막는 쪽에서는 이렇게 느슨하게 보면 안 된다.
            if (colored.Success && (Mentions(scene, colored.Groups[1].Value) || Mentions(scene, colored.Groups[1].Value + "s"))) return true;

            if (ContradictsPeople(scene, tag)) return true;
            if (ContradictsAnatomy(context, tag)) return true;
            if (ContradictsCast(scene, context, tag)) return true;
            if (ContradictsGear(scene, context, tag)) return true;
            if (ContradictsTimeOrWeather(scene, tag)) return true;
            if (ContradictsPlace(scene, tag)) return true;
            return SciFiTags.Contains(tag) && !SciFiContext.IsMatch(context);
        }

        private static bool ContradictsPeople(string scene, string tag)
        {
            if (HasPhrase(scene, "no humans"))
            {
                if (HumanCountTag.IsMatch(tag) || HumanOnlyTags.Contains(tag) || tag.EndsWith(" hair", StringComparison.Ordinal)
                    || tag.EndsWith(" sleeves", StringComparison.Ordinal) || tag.EndsWith(" footwear", StringComparison.Ordinal)
                    || tag.EndsWith(" legwear", StringComparison.Ordinal) || tag.EndsWith(" dress", StringComparison.Ordinal))
                    return true;
                if (!HasPhrase(scene, "solo") && FocusOnPersonTags.Contains(tag)) return true;
            }
            if (MultipleScene.IsMatch(scene) && (tag == "solo" || tag == "solo focus")) return true;
            if (SingleBoyScene.IsMatch(scene) && !MultipleScene.IsMatch(scene) && !SingleGirlScene.IsMatch(scene) && FemaleOnlyTags.Contains(tag))
                return true;
            if (SingleGirlScene.IsMatch(scene) && !MultipleScene.IsMatch(scene) && !SingleBoyScene.IsMatch(scene) && MaleOnlyTags.Contains(tag))
                return true;
            return false;
        }

        private static bool ContradictsAnatomy(string context, string tag)
        {
            if ((tag == "wings" || tag.EndsWith(" wings", StringComparison.Ordinal)) && !WingContext.IsMatch(context)) return true;
            if ((tag == "angel" || tag == "halo" || tag == "glowing halo") && !AngelContext.IsMatch(context)) return true;
            if (tag == "horns" && !HornContext.IsMatch(context)) return true;
            if (tag == "tail" && !TailContext.IsMatch(context)) return true;
            if (tag == "tentacles" && !TentacleContext.IsMatch(context)) return true;
            if (AnimalEarTags.Contains(tag) && !AnimalEarContext.IsMatch(context)) return true;
            if (GoreTags.Contains(tag) && !GoreContext.IsMatch(context)) return true;
            if (BodyAnomalyTags.Contains(tag) && !Mentions(context, tag)) return true;
            return false;
        }

        /// <summary>🐛 수정: 사람도 짐승도 없는 해시계에 눈과 입이 달리고, 대장간에 괴물이 나왔다.</summary>
        private static bool ContradictsCast(string scene, string context, string tag)
        {
            // 인물 태그가 없는 몸(골렘, 정령)은 no humans와 solo를 함께 달고 나온다. 이쪽은 얼굴이 있어도 된다.
            bool isBeing = HasPhrase(scene, "no humans") && HasPhrase(scene, "solo");
            if (isBeing || CreatureContext.IsMatch(context)) return false;
            return CreatureTags.Contains(tag) || (HasPhrase(scene, "no humans") && FaceTag.IsMatch(tag));
        }

        private static bool ContradictsGear(string scene, string context, string tag)
        {
            // 태엽 인형을 고치는 사람의 장면에는 기계가 나온다. 그렇다고 그 사람의 팔이 기계인 것은 아니다.
            var machine = HasPhrase(scene, "human") ? MachineBody : MachineContext;
            if (tag.StartsWith("mechanical ", StringComparison.Ordinal) && !machine.IsMatch(context)) return true;
            // 여럿이 나오는 장면은 저마다 다른 것을 입고 들 수 있다.
            if (MultipleScene.IsMatch(scene)) return false;
            if ((tag == "armor" || tag.EndsWith(" armor", StringComparison.Ordinal)) && RobeScene.IsMatch(scene) && !ArmorContext.IsMatch(context))
                return true;
            return Weapons.Any(w => w.IsMatch(scene)) && Weapons.Any(w => w.IsMatch(tag) && !w.IsMatch(scene));
        }

        private static bool ContradictsTimeOrWeather(string scene, string tag)
        {
            if (NightScene.IsMatch(scene) && DayTags.Contains(tag)) return true;
            if (StormScene.IsMatch(scene) && StormContradictTags.Contains(tag)) return true;
            if (ClearDayScene.IsMatch(scene) && NightTags.Contains(tag)) return true;
            if (CloudlessScene.IsMatch(scene) && CloudTags.Contains(tag)) return true;
            return false;
        }

        private static bool ContradictsPlace(string scene, string tag)
        {
            if (UnderwaterScene.IsMatch(scene) && UnderwaterContradictTags.Contains(tag)) return true;
            if (DeepWaterScene.IsMatch(scene) && DeepWaterContradictTags.Contains(tag)) return true;
            // 🐛 수정: 물에 잠긴 성당을 여느 실내로 보아, 바다 밑인데 ocean을 버렸다.
            bool isIndoor = IndoorScene.IsMatch(scene) && !OutdoorScene.IsMatch(scene) && !UnderwaterScene.IsMatch(scene);
            if (isIndoor && IndoorContradictTags.Contains(tag)) return true;
            if (DesertScene.IsMatch(scene) && !DesertExclude.IsMatch(scene) && DesertContradictTags.Contains(tag)) return true;
            return false;
        }

        private static bool HasPhrase(string text, string phrase) =>
            Regex.IsMatch(text, $@"(^|[^a-z0-9]){Regex.Escape(phrase)}([^a-z0-9]|$)");

        private static Regex WordHint(string pattern) => new Regex($@"\b(?:{pattern})\b", RegexOptions.IgnoreCase);

        private static string Normalize(string tag) =>
            Regex.Replace(Regex.Replace((tag ?? "").Replace('_', ' '), @"\s+", " ").Trim().ToLowerInvariant(), "[.;:]+$", "");

        private static HashSet<string> Words(string list) => new HashSet<string>(ArtPrompt.Tags(list));
    }
}
