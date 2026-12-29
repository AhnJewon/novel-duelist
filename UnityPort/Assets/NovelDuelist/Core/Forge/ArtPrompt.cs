using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;

namespace NovelDuelist.Core
{
    /// <summary>
    /// 카드 그림의 프롬프트를 짓는다 (원본 dan-tag-gen.js).
    /// 앞에 있는 태그일수록 힘이 세다. 화풍이 맨 앞이고, 누가 나오는지와 장면이 그다음이다.
    /// </summary>
    public static class ArtPrompt
    {
        /// <summary>적을수록 좋다. 여기 적은 낱말은 겨냥한 것만이 아니라 화풍까지 밀어낸다.</summary>
        public const string Negative =
            "lowres, bad anatomy, bad hands, text, error, missing fingers, extra digit, fewer digits, cropped, worst quality, low quality, "
            + "normal quality, jpeg artifacts, signature, watermark, username, blurry, artist name";

        public const int MaxTags = 32;

        private sealed class Scene
        {
            public string[] Effects;
            public string[] Lighting;
            public string[] Places;
        }

        private static readonly Dictionary<string, Scene> ByElement = new Dictionary<string, Scene>
        {
            ["fire"] = new Scene
            {
                Effects = Tags("flames, sparks, fire particles, embers, heat haze, glowing embers, smoke, fire magic"),
                Lighting = Tags("warm lighting, dramatic lighting, fiery glow, rim lighting"),
                Places = Tags("ruins, volcanic background, dungeon, magma, dark background"),
            },
            ["water"] = new Scene
            {
                Effects = Tags("ice crystals, frost, snowflakes, water splashes, freezing aura, ice particles, steam"),
                Lighting = Tags("cool lighting, soft lighting, crystal reflections, subtle glow"),
                Places = Tags("ice palace, frozen lake, snowy mountains, crystal cave, underwater light rays"),
            },
            ["lightning"] = new Scene
            {
                Effects = Tags("electric arcs, lightning bolts, sparks, plasma aura, crackling electricity, motion blur"),
                Lighting = Tags("high contrast lighting, electric glow, dynamic lighting, flash"),
                Places = Tags("thunderstorm, dark storm clouds, shattered ground, spire, night sky"),
            },
            ["holy"] = new Scene
            {
                Effects = Tags("light particles, divine glow, golden sparkles, sacred runes, radiant aura, shimmering light"),
                Lighting = Tags("god rays, divine lighting, backlighting, ethereal glow, golden hour"),
                Places = Tags("cathedral, sanctuary, clouds, temple ruins, pillars of light, white marble"),
            },
            ["dark"] = new Scene
            {
                Effects = Tags("shadow wisps, dark particles, purple aura, soul fragments, abyssal tendrils, void smoke"),
                Lighting = Tags("dim lighting, crepuscular rays, low key lighting, moonlight"),
                Places = Tags("abyss, gothic castle, blood moon, dark forest, shattered throne"),
            },
            ["nature"] = new Scene
            {
                Effects = Tags("glowing leaves, pollen particles, emerald sparkles, floating spores, green energy vines"),
                Lighting = Tags("dappled sunlight, soft morning light, bioluminescent glow, forest light"),
                Places = Tags("worldtree, ancient forest, emerald grove, mossy ruins, waterfall background"),
            },
        };

        private static readonly Dictionary<string, (string[] Composition, string[] Action)> ByType = new Dictionary<string, (string[], string[])>
        {
            [CardTypes.Unit] = (Tags("upper body, portrait, looking at viewer"), Tags("dynamic pose, confident expression, holding weapon, battle stance")),
            [CardTypes.Spell] = (Tags("dynamic angle, action shot, wide shot, dramatic composition"),
                Tags("casting spell, outstretched arm, magic circle, magical explosion, energy beam, shockwave, incantation")),
            [CardTypes.Trap] = (Tags("dynamic angle, action shot, wide shot, dutch angle, dramatic composition"),
                Tags("ambush, surprised, restrained, chains, reaching out, falling, counterattack")),
            [CardTypes.Structure] = (Tags("architecture, monumental building, wide shot"),
                Tags("ancient structure, fortress, tower, fantasy shrine, magical barrier, exterior")),
        };

        private static readonly Dictionary<string, string> PoseMap = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
        {
            ["full body shot"] = "full body",
            ["full-body shot"] = "full body",
            ["full length shot"] = "full body",
            ["medium shot"] = "cowboy shot",
            ["mid shot"] = "cowboy shot",
            ["waist shot"] = "cowboy shot",
            ["half body shot"] = "cowboy shot",
            ["half-body shot"] = "cowboy shot",
            ["close up"] = "close-up",
            ["close up shot"] = "close-up",
            ["close-up shot"] = "close-up",
            ["closeup"] = "close-up",
            ["wide angle"] = "wide shot",
            ["wide angle shot"] = "wide shot",
            ["wide-angle shot"] = "wide shot",
            ["low angle"] = "from below",
            ["low angle shot"] = "from below",
            ["low-angle shot"] = "from below",
            ["high angle"] = "from above",
            ["high angle shot"] = "from above",
            ["high-angle shot"] = "from above",
            ["side view"] = "from side",
        };

        private static readonly Regex IndoorHint = WordsRegex(
            "indoors|interior|theater|theatre|stage|workshop|library|dungeon|forge|hall|corridor|room|vault|chamber|cathedral|temple|tavern|laboratory|study|crypt|cellar|basement");
        private static readonly Regex OutdoorHint = WordsRegex("outdoors|exterior");
        private static readonly Regex UnderwaterHint = WordsRegex("underwater|submerged|sunken|ocean floor|deep sea|coral|abyssal|seafloor|seabed");
        private static readonly Regex IcyHint = WordsRegex("ice|icy|frost|frozen|snow|snowy|glacier|tundra|blizzard|winter");
        private static readonly Regex DarkOrNightHint = WordsRegex("night|twilight|dusk|moonlight|midnight|starry|dim|dark|storm|stormy|thunderstorm|abyss|shadow|shadowy|void");

        private static readonly string[] UnderwaterWaterEffects = Tags("water splashes, bubbles, shimmering water, mist, steam");
        private static readonly string[] IndoorNatureEffects = Tags("emerald sparkles, soft glow, floating motes");
        private static readonly string[] IndoorGenericEffects = Tags("glowing particles, soft aura");
        private static readonly string[] IndoorLightings = Tags("soft lighting, dramatic lighting, rim lighting");
        private static readonly string[] DarkLightings = Tags("dim lighting, dramatic lighting, rim lighting");

        /// <summary>
        /// 카드가 정한 장면. 장소와 자세는 AI가 컨셉을 보고 쓴 것이 이기고, 비어 있을 때만 표에서 뽑는다.
        /// 🐛 수정: 표에서 늘 뽑아 섞어서, 등대를 지키는 기사 뒤에 얼음 궁전이 그려졌다.
        /// </summary>
        public static List<string> Scenery(ForgedCard forged, ForgeFlavor flavor, Random random)
        {
            var card = forged.Card;
            var scene = ByElement[Elements.IsKnown(card.Element) ? card.Element : Elements.All[0]];
            var (composition, action) = ByType[card.CardType];
            var place = Phrases(forged.ArtPlace).ToList();
            var pose = Phrases(forged.ArtPose).Select(p => NormalizePose(p, card.CardType)).ToList();
            if (place.Count == 0 && !card.IsStructure) place = Some(scene.Places, 1, random).ToList();
            if (pose.Count == 0) pose = Some(composition, 2, random).Concat(Some(action, 1, random)).ToList();
            var baseTags = People(card, forged.Subjects, $"{forged.ArtSeeds}, {forged.ArtPose}")
                .Concat((card.Races ?? new List<string>()).Select(key => Races.Find(key, forged.Races)).Where(r => r != null).SelectMany(flavor.ArtTagsOf))
                // 앞에 적을수록 크게 나온다. 장소를 생김새 뒤에 두면 등대가 점처럼 작아진다.
                .Concat(place).Concat(pose).Concat(Phrases(forged.ArtSeeds))
                .Distinct().ToList();

            string context = string.Join(" ", place.Concat(pose).Concat(Phrases(forged.ArtSeeds))).ToLowerInvariant();
            bool isIndoor = IndoorHint.IsMatch(context) && !OutdoorHint.IsMatch(context);
            bool isUnderwater = UnderwaterHint.IsMatch(context);
            bool isIcy = IcyHint.IsMatch(context);
            bool isDarkOrNight = DarkOrNightHint.IsMatch(context);

            var effect = PickEffect(card, scene, baseTags, isIndoor, isUnderwater, isIcy, random);
            var lighting = PickLighting(scene, baseTags.Concat(effect), isIndoor, isDarkOrNight, random);
            return baseTags.Concat(effect).Concat(lighting).Distinct().ToList();
        }

        private static string NormalizePose(string phrase, string cardType)
        {
            if (phrase.Equals("full shot", StringComparison.OrdinalIgnoreCase))
                return cardType == CardTypes.Unit ? "full body" : "wide shot";
            return PoseMap.TryGetValue(phrase, out string mapped) ? mapped : phrase;
        }

        private static IEnumerable<string> PickEffect(Card card, Scene scene, IEnumerable<string> already, bool isIndoor, bool isUnderwater, bool isIcy, Random random)
        {
            var used = new HashSet<string>(already, StringComparer.OrdinalIgnoreCase);
            IEnumerable<string> pool = scene.Effects;
            if (card.Element == "water")
            {
                if (isUnderwater && !isIcy) pool = UnderwaterWaterEffects;
                else if (isIcy && !isUnderwater) pool = pool.Where(t => t != "water splashes" && t != "steam");
            }
            if (isIndoor)
                pool = pool.Where(t => !Regex.IsMatch(t, @"\b(leaves|pollen|spores|vines|snowflakes)\b"));

            var filtered = pool.Where(t => !used.Contains(t)).ToArray();
            if (filtered.Length == 0 && isIndoor)
                filtered = (card.Element == "nature" ? IndoorNatureEffects : IndoorGenericEffects).Where(t => !used.Contains(t)).ToArray();
            if (filtered.Length == 0)
                filtered = scene.Effects.Where(t => !used.Contains(t)).ToArray();
            return Some(filtered.Length > 0 ? filtered : scene.Effects, 1, random);
        }

        private static IEnumerable<string> PickLighting(Scene scene, IEnumerable<string> already, bool isIndoor, bool isDarkOrNight, Random random)
        {
            var used = new HashSet<string>(already, StringComparer.OrdinalIgnoreCase);
            IEnumerable<string> pool = scene.Lighting;
            if (isIndoor)
                pool = pool.Where(t => !Regex.IsMatch(t, @"\b(forest light|dappled sunlight|soft morning light|golden hour|moonlight|god rays)\b"));
            if (isDarkOrNight)
                pool = pool.Where(t => !Regex.IsMatch(t, @"\b(dappled sunlight|soft morning light|golden hour|sunlight)\b"));

            var filtered = pool.Where(t => !used.Contains(t)).ToArray();
            if (filtered.Length == 0 && isDarkOrNight)
                filtered = DarkLightings.Where(t => !used.Contains(t)).ToArray();
            if (filtered.Length == 0 && isIndoor)
                filtered = IndoorLightings.Where(t => !used.Contains(t)).ToArray();
            if (filtered.Length == 0)
                filtered = scene.Lighting.Where(t => !used.Contains(t)).ToArray();
            return Some(filtered.Length > 0 ? filtered : scene.Lighting, 1, random);
        }

        private static readonly Regex FemaleHint = WordsRegex("female|woman|girl|lady|queen|princess|priestess|witch|sorceress");
        private static readonly Regex MaleHint = WordsRegex("male|man|boy|king|prince|wizard");

        private static Regex WordsRegex(string pattern) => new Regex($@"\b(?:{pattern})\b", RegexOptions.IgnoreCase);

        /// <param name="style">그림체를 정하는 태그. 작가 한 명이거나 화풍 한 묶음이다. 둘을 섞으면 그림이 뭉개진다.</param>
        /// <param name="details">태그 모델이 더한 것. 남는 자리에만 들어간다.</param>
        public static string Compose(IReadOnlyList<string> style, IEnumerable<string> scenery, IEnumerable<string> details, ForgeFlavor flavor)
        {
            var quality = Tags("no text, masterpiece, best quality, absurdres");
            // 작가 태그는 서명과 글씨까지 불러온다. 부정 프롬프트만으로는 막히지 않아 no text를 함께 넣는다.
            // 팩의 태그가 맨 앞에 오면 화풍이 눌리고, 개수에 넣어 세면 카드의 장면이 잘려 나간다.
            return string.Join(", ", style.Concat(flavor.Positive ?? new List<string>())
                .Concat(scenery.Concat(details).Distinct().Take(MaxTags - quality.Length - style.Count)).Concat(quality).Distinct());
        }

        /// <param name="unwanted">태그 모델이 냈지만 그림을 망치는 태그.</param>
        public static string NegativeWith(ForgeFlavor flavor, IEnumerable<string> unwanted = null) =>
            string.Join(", ", Tags(Negative).Concat(flavor.Negative ?? new List<string>()).Concat(unwanted ?? new string[0]).Distinct());

        /// <summary>인물 수와 성별. 소환수는 저장된 몸을 따르고, 장면은 누가 나오는지 AI의 묘사에 맡긴다.</summary>
        private static IEnumerable<string> People(Card card, int subjects, string described)
        {
            if (card.IsStructure) return new[] { "scenery", "no humans" };
            if (subjects <= 0) return new[] { "no humans" };
            // 주문과 함정은 한 명을 적어도 그 상대가 함께 나오는 일이 많아 solo라고 못 박지 않는다.
            if (!card.IsUnit)
            {
                if (subjects > 1) return new[] { "multiple characters" };
                // 🐛 수정: AI가 남자 전사라고 적었는데도 인물 태그가 없어, 누가 그려질지 태그 모델의 답에 달려 있었다.
                bool isFemale = FemaleHint.IsMatch(described), isMale = MaleHint.IsMatch(described);
                return isFemale == isMale ? new string[0] : new[] { isFemale ? "1girl" : "1boy" };
            }
            if (card.Sex == BodySex.None) return subjects == 1 ? new[] { "no humans", "solo" } : new[] { "no humans" };
            string person = card.Sex == BodySex.Male ? "boy" : "girl";
            return subjects == 1 ? new[] { "1" + person, "solo" } : new[] { $"{subjects}{person}s" };
        }

        /// <summary>
        /// AI가 적은 구절을 그대로 쓴다. 소괄호는 태그 이름의 일부일 수 있어 벗기지 않는다.
        /// </summary>
        private static IEnumerable<string> Phrases(string seeds) =>
            (seeds ?? "").Replace('_', ' ').Replace('\n', ',').Split(',').Select(p => p.Trim().TrimEnd('.')).Where(p => p.Length > 1);

        private static IEnumerable<string> Some(string[] options, int count, Random random) =>
            options.OrderBy(_ => random.Next()).Take(count);

        internal static string[] Tags(string list) => list.Split(new[] { ", " }, StringSplitOptions.None);
    }
}
