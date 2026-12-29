using System.Collections.Generic;

namespace NovelDuelist.Core
{
    public static class CardTypes
    {
        public const string Unit = "unit";
        public const string Spell = "spell";
        public const string Structure = "structure";
        public const string Trap = "trap";
    }

    public class SkillStatus
    {
        public string Type;
        public int Duration;
        public int Value;

        public SkillStatus Clone() => (SkillStatus)MemberwiseClone();
    }

    public class Aura
    {
        public int AttackBonus;
        public int DefenseBonus;
        public int DamageReduction;
        public string Scope;
        public string ScopeValue;

        public Aura Clone() => (Aura)MemberwiseClone();
    }

    public class PassiveEffect
    {
        public int ManaPerTurn;
        public int EndTurnShield;
        public int EndTurnAoeShield;
        public int EndTurnAoeHeal;
        public Aura Aura;

        public bool HasPerTurn =>
            ManaPerTurn > 0 || EndTurnShield > 0 || EndTurnAoeShield > 0 || EndTurnAoeHeal > 0;

        public PassiveEffect Clone()
        {
            var copy = (PassiveEffect)MemberwiseClone();
            copy.Aura = Aura?.Clone();
            return copy;
        }
    }

    public class TrapCondition
    {
        public string Element;
        public string Archetype;
        public string Keyword;
    }

    /// <summary>
    /// 카드 효과. 필드 이름은 웹 버전의 skill 객체와 같다(대소문자만 다르다).
    /// 이름을 맞춰 두어야 기존 카드 JSON을 변환 없이 읽는다.
    /// </summary>
    public class Skill
    {
        public string Name;
        public string Description;
        public string FlavorText;
        public bool IsVanilla;

        public string TargetSide;
        public string TargetScope;
        public int? TargetCount;
        public string DamageTarget;
        public string HpTarget;

        public int Damage;
        public int MultiHit;
        public double CritChance;
        public double CritMultiplier;
        public double ExecuteThreshold;
        public double LifestealPercent;
        public bool PierceShield;
        public bool IsAoeSpell;
        public bool DirectAttack;

        public int Shield;
        public int Heal;
        public int MaxHpGain;
        public int ManaGain;
        public int DrawCards;
        public bool DiscardCard;
        public bool DoubleCastNext;
        public int InvulnerableTurns;
        public int DamageReduction;
        public int ReductionTurns;
        public double ThornsPercent;

        public int AttackDown;
        public bool Silence;
        public int Destroy;
        public int DestroyStructure;
        public int DisableStructure;
        public int FuseSummon;
        public int Evolve;
        public string EvolveInto;
        public int ElementShift;
        public string ElementShiftTo;
        public int Transform;
        public int SearchDeck;
        public int SummonToken;

        public SkillStatus StatusEffect;
        public bool BodyStatus;
        public PassiveEffect PassiveEffect;

        public string TrapTrigger;
        public TrapCondition Condition;

        public string ActivationCost;
        public Skill Activated;

        public bool HasStatus =>
            StatusEffect != null && !string.IsNullOrEmpty(StatusEffect.Type) && StatusEffect.Type != "none";

        /// <summary>한쪽을 고쳐도 다른 쪽이 바뀌지 않는 사본.</summary>
        public Skill Clone()
        {
            var copy = (Skill)MemberwiseClone();
            copy.StatusEffect = StatusEffect?.Clone();
            copy.PassiveEffect = PassiveEffect?.Clone();
            copy.Activated = Activated?.Clone();
            return copy;
        }
    }

    /// <summary>카드 한 장. 보관함의 정의와 덱·손패의 사본이 같은 형식을 쓴다.</summary>
    public class Card
    {
        public string Id;
        public string InstanceId;
        public string Name;
        public string Title;
        public string CardType = CardTypes.Unit;
        public string Element;
        public List<string> Races;
        public string ThemeId;
        public string ThemeName;
        public string ThemeKeyword;
        public string Rarity;
        public int Cost;
        public int Attack;
        public int Defense;
        public int Hp;
        public string ImageUrl;
        public Skill Skill;
        public bool DirectAttack;
        public string EvolvesTo;
        public string EvolveCondition;
        public List<string> FusionMaterials;
        public string Sex;
        public bool HostImmune;

        /// <summary>등급과 마나의 예산을 얼마나 넘겼는가. 가루를 내고 저장한 카드만 0보다 크다.</summary>
        public double PowerDebt;

        /// <summary>보유 매수. 보관함의 정의에만 적혀 있고 전투에서는 쓰지 않는다.</summary>
        public int Copies;

        /// <summary>보스가 플레이어 보관함에서 빌려 간 카드인가.</summary>
        public bool IsUserCard;

        public bool IsUnit => CardType == CardTypes.Unit;
        public bool IsStructure => CardType == CardTypes.Structure;

        public bool CanAttackDirectly => DirectAttack || (Skill != null && Skill.DirectAttack);

        /// <summary>같은 카드를 여러 장 넣어도 서로 영향을 주지 않도록 사본을 만든다.</summary>
        public Card Clone() => (Card)MemberwiseClone();

        protected internal void CopyFrom(Card c)
        {
            Id = c.Id;
            InstanceId = c.InstanceId;
            Name = c.Name;
            Title = c.Title;
            CardType = c.CardType;
            Element = c.Element;
            Races = c.Races;
            ThemeId = c.ThemeId;
            ThemeName = c.ThemeName;
            ThemeKeyword = c.ThemeKeyword;
            Rarity = c.Rarity;
            Cost = c.Cost;
            Attack = c.Attack;
            Defense = c.Defense;
            Hp = c.Hp;
            ImageUrl = c.ImageUrl;
            Skill = c.Skill;
            DirectAttack = c.DirectAttack;
            EvolvesTo = c.EvolvesTo;
            EvolveCondition = c.EvolveCondition;
            FusionMaterials = c.FusionMaterials;
            Sex = c.Sex;
            HostImmune = c.HostImmune;
            IsUserCard = c.IsUserCard;
        }
    }

    /// <summary>전장에 선 몸. 공격력 등은 전투 중에 바뀌므로 카드 정의와 분리된 사본이다.</summary>
    public sealed class Entity : Card
    {
        /// <summary>소환된 턴을 지운 값. 이번 턴에 나온 몸이 아닌 것으로 친다.</summary>
        public const int ReadySinceStart = -1;

        public int MaxHp;
        public int CurrentHp;
        public int Shield;
        public int MaxShield;
        public bool CanAttack;
        public int SummonedTurn;
        public int ActivatedUsed;
        public string BlockedBy;
        public bool Silenced;
        public bool Disabled;
        public bool IsToken;
        public int CycleHold;

        /// <summary>찰나 전개로 바로 움직인 몸. 자기 턴이 끝나면 사라진다.</summary>
        public bool Ephemeral;

        /// <summary>카드군이 직접 공격을 부여했는가. 한 몸에 한 번만 준다.</summary>
        public bool DirectAttackGranted;
        public readonly StatusSet Statuses = new StatusSet();

        public bool IsAlive => CurrentHp > 0;

        public Entity()
        {
        }

        public Entity(Card card, int turn)
        {
            CopyFrom(card);
            MaxHp = card.Hp > 0 ? card.Hp : 30;
            CurrentHp = MaxHp;
            SummonedTurn = turn;

            // 건축물의 방어력은 타격마다 깎는 값이 아니라 한 번 깔리는 방어막 총량이다 (원본 DECISIONS #245).
            if (card.IsStructure)
            {
                MaxShield = Shield = card.Defense > 0 ? card.Defense : 0;
                Defense = 0;
            }
        }

        /// <summary>
        /// 전장의 몸을 덱으로 돌려보낼 카드로 바꾼다. 오른 공격력은 남고, 상처와 상태이상은 사라진다.
        /// </summary>
        public Card ToCard()
        {
            // 🐛 수정: 원본은 전장 표시(필드 정지, 찰나)를 덱까지 가져갔고, 토큰이 체력 30으로 돌아왔다.
            var card = new Card();
            card.CopyFrom(this);
            card.Hp = MaxHp;
            if (IsStructure) card.Defense = MaxShield;
            return card;
        }
    }

    public class BossDefinition
    {
        public string Id;
        public string Name;
        public string Title;
        public string Element;
        public int MaxHp;
        public int Shield;
        public string ImageUrl;
        public string DialogueOnStart;
        public string DialogueLowHp;
        public string ThemeId;
        public string ThemeName;
    }

    public class Archetype
    {
        public string Id;
        public string Name;
        public string Element;
        public List<string> Elements;
        public string Description;

        /// <summary>이 카드군이 무엇인지 적은 글. 새 카드를 기획할 때 그대로 읽힌다.</summary>
        public string Concept;

        /// <summary>대표 이름 키워드. 카드군을 찾을 때 쓴다. 이름을 세는 규칙은 Keywords를 읽는다.</summary>
        public string Keyword;
        public List<string> Keywords = new List<string>();
        public List<string> SubKeywords = new List<string>();

        /// <summary>이 카드군이 다루는 효과 키워드 (관통, 직접 공격 등).</summary>
        public List<string> ConceptKeywords = new List<string>();
        public List<string> Races = new List<string>();

        public List<ArchetypeCombo> Combos = new List<ArchetypeCombo>();
        public List<string> ComboStatuses = new List<string>();

        /// <summary>어떤 카드가 이 카드군의 연계에 기여하는가.</summary>
        public string ComboScope = "archetype";
        public string ComboScopeValue;

        /// <summary>반향이 직전 연계를 되풀이할 때 쓰는 증가 방식.</summary>
        public string ComboScaling = "flat";

        public Archetype Clone() => (Archetype)MemberwiseClone();
    }

    /// <summary>카드군 연계 하나: 무엇을(Action), 언제(Trigger), 얼마나 세게(Scaling).</summary>
    public class ArchetypeCombo
    {
        public string Action;
        public string Trigger = "always";
        public string Scaling = "flat";

        /// <summary>이 연계만 따로 거는 상태이상. null이면 카드군의 목록을 따른다.</summary>
        public List<string> Statuses;
    }

    /// <summary>한 판을 시작하는 데 필요한 카드 데이터 묶음.</summary>
    public class CardLibrary
    {
        public List<Card> Cards = new List<Card>();
        public List<string> StarterDeck = new List<string>();
        public List<BossDefinition> Bosses = new List<BossDefinition>();
        public List<Card> BossPowerCards = new List<Card>();
        public List<Archetype> Archetypes = new List<Archetype>();
    }
}
