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
    }

    public class Aura
    {
        public int AttackBonus;
        public int DefenseBonus;
        public int DamageReduction;
        public string Scope;
        public string ScopeValue;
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

        /// <summary>보스가 플레이어 보관함에서 빌려 간 카드인가.</summary>
        public bool IsUserCard;

        public bool IsUnit => CardType == CardTypes.Unit;
        public bool IsStructure => CardType == CardTypes.Structure;

        public bool CanAttackDirectly => DirectAttack || (Skill != null && Skill.DirectAttack);

        /// <summary>같은 카드를 여러 장 넣어도 서로 영향을 주지 않도록 사본을 만든다.</summary>
        public Card Clone() => (Card)MemberwiseClone();

        protected void CopyFrom(Card c)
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
        public string Keyword;
        public string Description;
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
