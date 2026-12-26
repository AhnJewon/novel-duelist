using System;
using System.Collections.Generic;
using System.Linq;

namespace NovelDuelist.Core
{
    /// <summary>
    /// 카드 그림의 프롬프트를 짓는다 (원본 dan-tag-gen.js, tag-slm.js의 화풍 표).
    /// 앞에 있는 태그일수록 힘이 세다. 화풍이 맨 앞이고, 누가 나오는지와 장면이 그다음이다.
    /// </summary>
    public static class ArtPrompt
    {
        /// <summary>적을수록 좋다. 여기 적은 낱말은 겨냥한 것만이 아니라 화풍까지 밀어낸다.</summary>
        public const string Negative =
            "lowres, bad anatomy, bad hands, text, error, missing fingers, extra digit, fewer digits, cropped, worst quality, low quality, "
            + "normal quality, jpeg artifacts, signature, watermark, username, blurry, artist name";

        private const int MaxTags = 28;

        private static readonly string[] Styles =
        {
            "oil painting, painterly, visible brushstrokes", "watercolor, soft edges, bleeding colors", "cel shading, thick outlines, bold colors",
            "digital painting, detailed rendering, subsurface scattering", "chiaroscuro, dramatic shadows, high contrast",
            "rim lighting, backlighting, glowing edges", "muted colors, desaturated, gritty texture", "vibrant colors, saturated, glossy highlights",
            "retro artstyle, film grain, warm tint", "ethereal, soft focus background, bloom", "ink wash painting, flowing lines, splashed ink",
            "concept art, cinematic lighting, epic scale",
        };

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
                Effects = Tags("light particles, divine glow, feather particles, golden sparkles, halo glow, sacred runes"),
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

        public static string Compose(Card card, string seeds, int subjects, ForgeFlavor flavor, Random random)
        {
            var scene = ByElement[Elements.IsKnown(card.Element) ? card.Element : Elements.All[0]];
            var (composition, action) = ByType[card.CardType];
            string style = Styles[random.Next(Styles.Length)];
            var tags = People(card, subjects)
                .Concat((card.Races ?? new List<string>()).Select(Races.Get).Where(r => r != null).SelectMany(flavor.ArtTagsOf))
                .Concat(Phrases(seeds))
                .Concat(Some(composition, 2, random))
                .Concat(Some(action, 1, random))
                .Concat(Some(scene.Effects, 2, random))
                .Concat(Some(scene.Lighting, 1, random))
                .Concat(card.IsStructure ? new string[0] : Some(scene.Places, 1, random));
            var quality = Tags("masterpiece, best quality, absurdres");
            // 팩의 태그가 맨 앞에 오면 화풍이 눌리고, 개수에 넣어 세면 카드의 장면이 잘려 나간다.
            return string.Join(", ", Tags(style).Concat(flavor.Positive ?? new List<string>())
                .Concat(tags.Distinct().Take(MaxTags - quality.Length - Tags(style).Length)).Concat(quality).Distinct());
        }

        public static string NegativeWith(ForgeFlavor flavor) =>
            string.Join(", ", new[] { Negative }.Concat(flavor.Negative ?? new List<string>()));

        /// <summary>인물 수와 성별. 소환수는 저장된 몸을 따르고, 장면은 누가 나오는지 AI의 묘사에 맡긴다.</summary>
        private static IEnumerable<string> People(Card card, int subjects)
        {
            if (card.IsStructure) return new[] { "scenery", "no humans" };
            if (subjects <= 0) return new[] { "no humans" };
            if (!card.IsUnit) return subjects == 1 ? new[] { "solo" } : new[] { "multiple characters" };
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

        private static string[] Tags(string list) => list.Split(new[] { ", " }, StringSplitOptions.None);
    }
}
