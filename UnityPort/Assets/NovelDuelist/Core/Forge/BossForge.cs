using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;

namespace NovelDuelist.Core
{
    /// <summary>사람이 보스 연성 화면에서 고른 것. 비운 것은 AI와 추첨이 정한다.</summary>
    public sealed class BossRequest
    {
        public string Concept;

        /// <summary>null이면 추첨한다.</summary>
        public BossStyle Style;

        /// <summary>null이면 카드군을 따르고, 카드군도 없으면 AI가 정한다.</summary>
        public string Element;

        /// <summary>직접 쓴 이름은 고치지 않는다.</summary>
        public string Name;

        /// <summary>보스가 이 카드군의 카드로 싸운다. null이면 판마다 속성에 맞는 카드군을 고른다.</summary>
        public Archetype Archetype;
        public ForgeFlavor Flavor = ForgeFlavor.None;
    }

    /// <summary>AI에게 묻기 전에 정해지는 것. 다시 물어도 바뀌지 않는다.</summary>
    public sealed class BossBrief
    {
        public BossRequest Request { get; private set; }
        public BossStyle Style { get; private set; }
        public int MaxHp { get; private set; }

        /// <summary>null이면 AI가 정한다.</summary>
        public string Element { get; private set; }

        public static BossBrief Roll(BossRequest request, Random random)
        {
            var style = request.Style ?? BossStyle.Pick(random);
            var allowed = ElementsOf(request.Archetype);
            return new BossBrief
            {
                Request = request,
                Style = style,
                MaxHp = random.Next(style.Hp.Min / BossForge.HpStep, style.Hp.Max / BossForge.HpStep + 1) * BossForge.HpStep,
                Element = Elements.IsKnown(request.Element) ? request.Element
                    : allowed.Count > 0 ? allowed[random.Next(allowed.Count)] : null,
            };
        }

        private static List<string> ElementsOf(Archetype archetype)
        {
            if (archetype == null) return new List<string>();
            var listed = archetype.Elements != null && archetype.Elements.Count > 0 ? archetype.Elements : new List<string> { archetype.Element };
            return listed.Where(Elements.IsKnown).ToList();
        }
    }

    /// <summary>AI가 기획한 보스. 아직 다듬지 않은 값이고, 어느 칸이든 비어 있을 수 있다.</summary>
    public sealed class BossPlan
    {
        public string Name;
        public string Title;
        public string Element;
        public string Sex;
        public string DialogueOnStart;
        public string DialogueLowHp;
        public string ArtSeeds;
        public string ArtPlace;
        public string ArtPose;
    }

    /// <summary>연성을 마친 보스. 저장하기 전에 사람이 Boss의 이름, 체력, 대사를 고칠 수 있다.</summary>
    public sealed class ForgedBoss
    {
        public BossDefinition Boss;
        public BossStyle Style;

        /// <summary>그림 프롬프트를 지을 때 카드 대신 넘기는 것. ArtPlanner.Write에 그대로 넣는다.</summary>
        public ForgedCard ArtSubject;

        /// <summary>AI의 기획에서 무엇을 바꿨는가.</summary>
        public List<string> Notes = new List<string>();
    }

    /// <summary>AI의 기획을 싸울 수 있는 보스로 만든다 (원본 boss-forge.js).</summary>
    public static class BossForge
    {
        public const string IdPrefix = "custom-boss";
        public const int MinHp = 80;
        public const int MaxHp = 400;
        public const int HpStep = 10;
        public const int MaxShield = 100;
        public const int MaxTitleLength = 40;
        public const int MaxDialogueLength = 80;
        private const string DefaultName = "이름 없는 폭군";

        /// <summary>기획에 어긋난 곳. 비어 있지 않으면 한 번 더 묻는다.</summary>
        public static List<string> FindProblems(BossPlan plan, BossBrief brief)
        {
            var problems = new List<string>();
            if (string.IsNullOrWhiteSpace(brief.Request.Name) && CleanName(plan.Name).Length == 0) problems.Add("name이 비어 있다. 한국어 이름을 적어라.");
            if (CleanLine(plan.DialogueOnStart).Length == 0) problems.Add("dialogueOnStart가 비어 있다. 싸움을 시작할 때의 대사를 적어라.");
            if (CleanLine(plan.DialogueLowHp).Length == 0) problems.Add("dialogueLowHp가 비어 있다. 궁지에 몰렸을 때의 대사를 적어라.");
            if (string.IsNullOrWhiteSpace(plan.ArtSeeds)) problems.Add("visualSeeds가 비어 있다. 보스의 생김새를 영어 구절로 적어라.");
            return problems;
        }

        /// <param name="plan">AI를 쓰지 않으면 빈 기획을 넘긴다. 빈 칸은 기본값으로 채운다.</param>
        public static ForgedBoss Assemble(BossPlan plan, BossBrief brief, string id, Random random)
        {
            var request = brief.Request;
            string element = brief.Element ?? (Elements.IsKnown(plan.Element) ? plan.Element : Elements.All[random.Next(Elements.All.Length)]);
            string elementName = Elements.NameOf(element);
            var forged = new ForgedBoss { Style = brief.Style };
            var boss = forged.Boss = new BossDefinition
            {
                Id = id,
                Name = NameOf(plan, request, forged.Notes),
                Title = Clip(Regex.Replace(WithoutTags(plan.Title), @"\s+", " ").Trim(), MaxTitleLength),
                Element = element,
                MaxHp = brief.MaxHp,
                Shield = brief.Style.Shield,
                DialogueOnStart = CleanLine(plan.DialogueOnStart),
                DialogueLowHp = CleanLine(plan.DialogueLowHp),
                ThemeId = request.Archetype?.Id,
                ThemeName = request.Archetype?.Name,
            };
            if (boss.DialogueOnStart.Length == 0) boss.DialogueOnStart = $"하찮은 필멸자여, 나의 {elementName} 속성 앞에 무릎 꿇어라!";
            if (boss.DialogueLowHp.Length == 0) boss.DialogueLowHp = "크아악... 이제 나의 진정한 힘을 보여주마!";
            forged.ArtSubject = ArtSubjectOf(boss, plan);
            return forged;
        }

        /// <summary>저장 파일이나 화면에서 온 보스를 싸울 수 있는 값으로 맞춘다. 살릴 수 없으면 null이다.</summary>
        public static BossDefinition Admit(BossDefinition boss)
        {
            if (string.IsNullOrEmpty(boss?.Id) || !Elements.IsKnown(boss.Element)) return null;
            string name = CleanName(boss.Name);
            if (name.Length == 0) return null;
            boss.Name = CardNaming.Clip(name);
            boss.MaxHp = Math.Max(MinHp, Math.Min(MaxHp, boss.MaxHp));
            boss.Shield = Math.Max(0, Math.Min(MaxShield, boss.Shield));
            boss.DialogueOnStart = CleanLine(boss.DialogueOnStart);
            boss.DialogueLowHp = CleanLine(boss.DialogueLowHp);
            return boss;
        }

        private static string NameOf(BossPlan plan, BossRequest request, List<string> notes)
        {
            string asked = CleanName(request.Name);
            if (asked.Length > 0) return CardNaming.Clip(asked);
            string name = CleanName(plan.Name);
            if (name.Length == 0) return DefaultName;
            string shortened = CardNaming.Shorten(name);
            if (shortened != name) notes.Add($"이름이 길어 줄였습니다: {name} → {shortened}");
            return shortened;
        }

        /// <summary>보스는 소환수처럼 한 명을 그린다. 카드의 규칙을 그대로 쓰면 그림체와 거름망도 같아진다.</summary>
        private static ForgedCard ArtSubjectOf(BossDefinition boss, BossPlan plan)
        {
            var card = new Card { CardType = CardTypes.Unit, Name = boss.Name, Title = boss.Title, Element = boss.Element };
            bool isBlank = string.IsNullOrWhiteSpace(plan.ArtSeeds);
            card.Sex = BodySex.All.Contains(plan.Sex) ? plan.Sex : isBlank ? BodySex.None : BodySex.Infer(card, plan.ArtSeeds);
            return new ForgedCard
            {
                Card = card,
                ArtSeeds = isBlank ? "giant monster, glowing eyes, intimidating" : plan.ArtSeeds,
                ArtPlace = plan.ArtPlace,
                ArtPose = string.IsNullOrWhiteSpace(plan.ArtPose) ? "from below, looming" : plan.ArtPose,
                Subjects = 1,
            };
        }

        private static string CleanName(string name) => CardNaming.StripDecorations(WithoutTags(name));

        /// <summary>대사 한 줄.</summary>
        private static string CleanLine(string text) =>
            Clip(Regex.Replace(WithoutTags(text), @"\s+", " ").Trim().Trim('"', '“', '”').Trim(), MaxDialogueLength);

        /// <summary>화면의 글은 꺾쇠를 서식으로 읽는다. 꺾쇠만 떼면 "size=90" 같은 찌꺼기가 남으므로 서식째 뗀다.</summary>
        private static string WithoutTags(string text) => Regex.Replace(text ?? "", @"</?[a-zA-Z][^<>]*>|[<>]", "");

        private static string Clip(string text, int length) => text.Length <= length ? text : text.Substring(0, length - 1).TrimEnd() + "…";
    }
}
