using System;
using System.Collections.Generic;
using System.Linq;

namespace NovelDuelist.Core
{
    /// <summary>
    /// AI의 기획을 게임에 넣을 수 있는 카드로 만든다.
    /// 사람이 고른 것, 주문서가 정한 것, AI가 쓴 것 순서로 이긴다.
    /// </summary>
    public static class CardForge
    {
        /// <summary>마릿수나 장수로 값을 매기는 효과</summary>
        private static readonly HashSet<string> Counted = new HashSet<string>
        {
            "destroy", "transform", "evolve", "elementShift", "destroyStructure", "disableStructure", "searchDeck", "summonToken",
        };

        /// <param name="id">카드의 id. 새 카드군의 id도 여기서 만든다.</param>
        /// <param name="similar">AI가 제안한 새 카드군과 뜻이 거의 같은 카드군. 이름만 견주어서는 찾지 못한다.</param>
        public static ForgedCard Assemble(CardPlan plan, DesignBrief brief, IReadOnlyList<Archetype> archetypes, string id, Random random,
            Archetype similar = null)
        {
            var request = brief.Request;
            var result = new ForgedCard
            {
                ArtSeeds = plan.ArtSeeds, ArtPlace = plan.ArtPlace, ArtPose = plan.ArtPose,
                Subjects = SubjectsOf(plan, brief),
            };
            var card = plan.Card.Clone();
            card.Id = id;
            card.CardType = brief.CardType;
            card.Rarity = brief.Rarity;
            card.Cost = brief.Cost;
            card.Copies = 1;
            card.ImageUrl = null;
            card.InstanceId = null;
            card.HostImmune = false;
            card.Element = request.Element ?? (Elements.IsKnown(card.Element) ? card.Element : Elements.All[random.Next(Elements.All.Length)]);

            Join(result, card, plan, brief, archetypes, similar);
            KeepElementInArchetype(card, result);
            SetRaces(card, brief, result.Archetype);
            card.Skill = ShapeSkill(card, brief, result);
            card.DirectAttack = false;
            // 없는 카드를 가리키는 연결은 남기지 않는다. 카드팩의 진화 짝은 둘 다 만든 뒤 CardPack이 잇는다.
            card.EvolvesTo = null;
            card.EvolveCondition = null;
            card.FusionMaterials = null;
            NameCard(card, request, result.Archetype, random);
            card.Sex = card.IsUnit ? (BodySex.All.Contains(card.Sex) ? card.Sex : BodySex.Infer(card, plan.ArtSeeds)) : null;

            if (brief.BodyIsSet) (card.Attack, card.Defense, card.Hp) = (brief.Body.Attack.Max, brief.Body.Defense.Max, brief.Body.Hp.Max);
            result.Card = KeepWanted(card, brief, result.Notes);
            // AI가 고른 몸이 아니라서, 깎았다고 말할 것이 없다.
            if (brief.BodyIsSet) result.Notes.RemoveAll(note => note.StartsWith(CardSettlement.BodyNote, StringComparison.Ordinal));
            return result;
        }

        /// <summary>
        /// 🐛 수정: 예산이 모자라면 가장 비싼 효과부터 빠져서, "방어막을 관통하는 창"에서 관통이 빠지고 AI가 덧붙인 치명타가 남았다.
        /// 사람이 적은 효과가 빠지면 적지 않은 효과를 먼저 빼 보고, 그래도 모자라면 마나를 올린다. 사람이 정한 마나는 올리지 않는다.
        /// </summary>
        private static Card KeepWanted(Card plan, DesignBrief brief, List<string> notes)
        {
            var planned = EffectCatalog.AbilitiesIn(plan.Skill).Where(e => brief.Wanted.Contains(e.Key)
                && RarityRules.Rank(e.MinRarity) <= RarityRules.Rank(plan.Rarity)).ToList();
            bool wantsAll = brief.Wanted.Contains("isAoeSpell") && TargetSpec.Read(plan.Skill).Scope == TargetScope.All
                && RarityRules.Rank(plan.Rarity) >= RarityRules.Rank("rare");
            int draws = PlanReview.NamesDrawCount(brief.Request) ? Math.Max(0, plan.Skill.DrawCards) : 0;
            bool KeepsAll(Card card) => planned.All(e => e.IsOn(card.Skill)) && (draws == 0 || card.Skill.DrawCards >= draws)
                && (!wantsAll || TargetSpec.Read(card.Skill).Scope == TargetScope.All);

            var changes = new List<string>();
            while (true)
            {
                var own = new List<string>();
                var trial = plan.Clone();
                var settled = Settle(trial, own);
                bool stuck = !KeepsAll(settled) && !MakeRoom(plan, brief, planned, changes);
                if (!stuck && !KeepsAll(settled)) continue;
                if (plan.Cost != brief.Cost) changes.Add($"컨셉에 적은 효과를 담으려고 마나를 올렸습니다: {brief.Cost} → {plan.Cost}");
                notes.AddRange(changes);
                notes.AddRange(own);
                return settled;
            }
        }

        /// <returns>더 내줄 것이 없으면 false.</returns>
        private static bool MakeRoom(Card plan, DesignBrief brief, List<EffectSpec> planned, List<string> changes)
        {
            bool needsDamage = planned.Any(e => e.Key == "pierceShield" || BudgetFitter.NeedsDamage.Contains(e.Key));
            var extra = EffectCatalog.AbilitiesIn(plan.Skill)
                .Where(e => !planned.Contains(e) && e.Key != "isAoeSpell" && !(needsDamage && e.Key == "damage"))
                .OrderByDescending(e => e.CostIn(plan.Skill)).FirstOrDefault();
            if (extra != null) extra.Clear(plan.Skill);
            else if (plan.Skill.Activated != null) plan.Skill.Activated = null;
            else if (brief.Request.Cost == null && plan.Cost < RarityRules.Get(plan.Rarity).MaxCost)
            {
                plan.Cost++;
                return true;
            }
            else return false;
            changes.Add($"컨셉에 적은 효과를 남기려고 {extra?.Label ?? "기동"} 효과를 뺐습니다.");
            return true;
        }

        /// <summary>
        /// 정한 마나에 다 담기지 않으면 곁가지부터 뺀다. 기동을 먼저, 건축물은 그다음에 건립 효과를 뺀다.
        /// 그러지 않으면 정산이 마나를 올리거나, 건축물에서 지속 효과를 떼어 버린다.
        /// </summary>
        private static Card Settle(Card plan, List<string> notes)
        {
            bool Fits(Card card) => card.Cost == plan.Cost && (!card.IsStructure || card.Skill.PassiveEffect != null);

            var own = new List<string>();
            var settled = CardSettlement.Settle(plan, costLocked: true, own);
            // 🐛 수정: 원본은 "3체 파괴"를 1체로 줄여 보지 않고 정해 둔 마나를 올렸다. 정산은 원본과 같아야 하므로 여기서 줄인다.
            if (!Fits(settled) && ShrinkCounts(plan.Skill)) settled = CardSettlement.Settle(plan, costLocked: true, own = new List<string>
            {
                "예산이 모자라 한 번에 고르는 수를 1로 줄였습니다.",
            });
            if (!Fits(settled) && plan.Skill.Activated != null)
            {
                plan.Skill.Activated = null;
                own = new List<string> { "예산이 모자라 기동 효과를 뺐습니다." };
                settled = CardSettlement.Settle(plan, costLocked: true, own);
            }
            if (!Fits(settled) && plan.IsStructure)
            {
                plan.Skill = new Skill { Name = plan.Skill.Name, FlavorText = plan.Skill.FlavorText, PassiveEffect = plan.Skill.PassiveEffect };
                own = new List<string> { "예산이 모자라 지속 효과만 남겼습니다." };
                settled = CardSettlement.Settle(plan, costLocked: true, own);
            }
            notes.AddRange(own);
            return settled;
        }

        private static int SubjectsOf(CardPlan plan, DesignBrief brief) =>
            brief.SubjectsAreOpen && plan.Subjects is int count ? Math.Max(brief.CardType == CardTypes.Unit ? 1 : 0, Math.Min(3, count)) : brief.Subjects;

        /// <returns>하나라도 줄였으면 true.</returns>
        private static bool ShrinkCounts(Skill skill)
        {
            var counted = EffectCatalog.AbilitiesIn(skill).Where(e => Counted.Contains(e.Key) && e.Read(skill) > 1).ToList();
            foreach (var effect in counted) effect.Write(skill, 1);
            return counted.Count > 0;
        }

        private static void Join(ForgedCard result, Card card, CardPlan plan, DesignBrief brief, IReadOnlyList<Archetype> archetypes,
            Archetype similar)
        {
            var request = brief.Request;
            switch (request.Affiliation)
            {
                case Affiliation.Existing:
                    result.Archetype = request.Archetype;
                    break;
                case Affiliation.Auto:
                    result.Archetype = archetypes.FirstOrDefault(a => a.Id == card.ThemeId);
                    break;
                case Affiliation.New:
                    FoundArchetype(result, card, plan.NewArchetype, brief, archetypes, similar);
                    break;
            }
            card.ThemeId = result.Archetype?.Id;
            card.ThemeName = result.Archetype?.Name;
            card.ThemeKeyword = result.Archetype?.Keyword;
        }

        private static void FoundArchetype(ForgedCard result, Card card, Archetype draft, DesignBrief brief, IReadOnlyList<Archetype> archetypes,
            Archetype similar)
        {
            if (draft == null)
            {
                result.Notes.Add("AI가 새 카드군을 만들지 못해 소속 없는 카드가 됐습니다.");
                return;
            }
            result.Archetype = ArchetypeFactory.FindSame(draft, archetypes);
            if (result.Archetype != null)
            {
                result.Notes.Add($"같은 카드군이 이미 있어 거기에 넣었습니다: [{result.Archetype.Name}]");
                return;
            }
            if (similar != null)
            {
                result.Archetype = similar;
                result.Notes.Add($"뜻이 비슷한 카드군이 이미 있어 거기에 넣었습니다: [{draft.Name}] → [{similar.Name}]");
                return;
            }
            result.Archetype = ArchetypeFactory.Create(draft, $"theme-{card.Id}", card.Element, brief.NewElementCount, result.Notes);
            result.IsNewArchetype = result.Archetype != null;
            if (!result.IsNewArchetype) result.Notes.Add("새 카드군의 이름이나 키워드가 비어 있어 소속 없는 카드가 됐습니다.");
        }

        private static void KeepElementInArchetype(Card card, ForgedCard result)
        {
            var archetype = result.Archetype;
            if (archetype == null) return;
            var allowed = ArchetypeRules.ElementsOf(archetype).Where(Elements.IsKnown).ToList();
            if (allowed.Count == 0 || allowed.Contains(card.Element)) return;
            result.Notes.Add($"카드군이 쓰는 속성으로 바꿨습니다: {Elements.NameOf(card.Element)} → {Elements.NameOf(allowed[0])}");
            card.Element = allowed[0];
        }

        private static void SetRaces(Card card, DesignBrief brief, Archetype archetype)
        {
            if (brief.Race != null) card.Races = new List<string> { brief.Race };
            else if (card.IsUnit && !brief.RaceIsOpen) card.Races = null;
            else card.Races = card.Races?.Where(r => Races.Get(r) != null).Distinct().Take(Races.MaxPerCard).ToList();
            // 카드군이 이번에 정해졌으면 주문서는 그 종족을 몰랐다.
            if (card.IsUnit && (card.Races == null || card.Races.Count == 0) && archetype?.Races.Count > 0)
                card.Races = new List<string> { archetype.Races[0] };
            if (card.Races?.Count == 0) card.Races = null;
        }

        private static Skill ShapeSkill(Card card, DesignBrief brief, ForgedCard result)
        {
            var skill = card.Skill?.Clone() ?? new Skill();
            if (card.IsStructure) skill.PassiveEffect = PassiveOf(card, skill, result);
            else if (skill.PassiveEffect != null)
            {
                skill.PassiveEffect = null;
                result.Notes.Add("지속 효과는 건축물만 가질 수 있어 뺐습니다.");
            }
            if (!brief.HasActivated && skill.Activated != null)
            {
                skill.Activated = null;
                result.Notes.Add("이번 카드에는 기동 효과를 주지 않기로 정해져 뺐습니다.");
            }
            if (card.CardType == CardTypes.Trap)
            {
                skill.TrapTrigger = brief.TrapTrigger;
                skill.Condition = brief.TrapCondition;
            }
            SettleStatus(skill, result.Notes);
            if (skill.Activated != null) SettleStatus(skill.Activated, result.Notes);
            KeepRole(skill, brief, result.Notes);
            return skill;
        }

        /// <summary>모르는 상태이상은 떼고, 적지 않은 턴과 수치를 채운다. 성장과 결실은 기생과 공생이 자라서 되는 것이라 직접 걸지 않는다.</summary>
        private static void SettleStatus(Skill skill, List<string> notes)
        {
            if (!skill.HasStatus) return;
            var spec = StatusCatalog.Get(skill.StatusEffect.Type);
            if (!StatusCatalog.Castable.Contains(spec))
            {
                notes.Add($"카드로 걸 수 없는 상태이상이라 뺐습니다: {spec?.Name ?? skill.StatusEffect.Type}");
                skill.StatusEffect = null;
                return;
            }
            if (skill.StatusEffect.Duration <= 0) skill.StatusEffect.Duration = 2;
            // 🐛 수정: 기절과 취약은 세기를 쓰지 않는데, AI가 적은 세기가 예산을 먹고 카드에 "기절 2"라고 적혔다.
            if (skill.StatusEffect.Value <= 0 || spec.DefaultValue == 0) skill.StatusEffect.Value = spec.DefaultValue;
        }

        private static PassiveEffect PassiveOf(Card card, Skill skill, ForgedCard result)
        {
            var archetype = result.Archetype;
            var passive = StructurePassives.Normalize(skill.PassiveEffect, card.Rarity);
            if (passive == null)
            {
                passive = StructurePassives.Default(DeckStyle.Of(archetype), card.Rarity);
                result.Notes.Add("쓸 수 있는 지속 효과가 없어 기본 효과를 넣었습니다.");
            }
            else if (SkillText.Passive(skill.PassiveEffect) != SkillText.Passive(passive))
                result.Notes.Add($"지속 효과를 등급에 맞췄습니다: {SkillText.Passive(skill.PassiveEffect)} → {SkillText.Passive(passive)}");
            var aura = passive.Aura;
            if (aura == null) return passive;
            if (aura.Scope == "element") aura.ScopeValue = card.Element;
            if (aura.Scope == "cardType" && !CardNaming.IsCardType(aura.ScopeValue)) aura.ScopeValue = CardTypes.Unit;
            if (aura.Scope == "archetype")
            {
                aura.ScopeValue = archetype?.Id;
                if (archetype == null) aura.Scope = "all";
            }
            return passive;
        }

        /// <summary>뽑힌 성향에서 벗어난 효과를 뺀다. 놓아두면 거의 모든 카드가 적에게 피해를 주는 카드가 된다.</summary>
        private static void KeepRole(Skill skill, DesignBrief brief, List<string> notes)
        {
            var offRole = EffectCatalog.AbilitiesIn(skill).Where(e => !brief.Allows(e)).ToList();
            foreach (var effect in offRole) effect.Clear(skill);
            if (offRole.Count > 0) notes.Add($"{RoleName(brief.Role)}로 정해져 맞지 않는 효과를 뺐습니다: {string.Join(", ", offRole.Select(e => e.Label))}");
            if (brief.Role == EffectRole.Vanilla)
            {
                skill.Activated = null;
                skill.IsVanilla = true;
                return;
            }
            if (EffectCatalog.AbilitiesIn(skill).Any() || skill.Activated != null) return;
            // 아무것도 남지 않으면 정산이 피해를 채워 넣는다. 방어나 보조로 뽑힌 카드는 그 성향의 것을 준다.
            var rules = RarityRules.Get(brief.Rarity);
            if (brief.Role == EffectRole.Defensive) skill.Shield = rules.Shield.Min;
            else if (brief.Role == EffectRole.Utility && RarityRules.Rank(brief.Rarity) >= RarityRules.Rank("rare")) skill.DrawCards = 1;
            else if (brief.Role == EffectRole.Utility) skill.Shield = rules.Shield.Min;
            if (brief.Role != EffectRole.Defensive && brief.Role != EffectRole.Utility) return;
            notes.Add($"남은 효과가 없어 대신 넣었습니다: {string.Join(", ", EffectCatalog.AbilitiesIn(skill).Select(e => e.Label))}");
        }

        private static string RoleName(EffectRole role) =>
            role == EffectRole.Vanilla ? "효과 없는 소환수" : role == EffectRole.Defensive ? "지키는 카드" : "돕는 카드";

        private static void NameCard(Card card, ForgeRequest request, Archetype archetype, Random random)
        {
            if (string.IsNullOrWhiteSpace(request.Name))
            {
                var samples = CardNaming.For(card.CardType).Samples;
                string planned = string.IsNullOrWhiteSpace(card.Name) ? samples[random.Next(samples.Length)].Example : card.Name;
                card.Name = CardNaming.Polish(planned, card.CardType, card.Element, archetype, random);
            }
            else card.Name = request.Name.Trim();
            // 진화형은 덱에서 이름으로 찾는다. 이름이 같으면 자기 자신으로 진화한다.
            if (card.Name == request.EvolvesFrom?.Card.Name) card.Name = CardNaming.Clip("각성한 " + card.Name);
            card.Title = CardNaming.Clip(card.Title);
            card.Skill.Name = card.Skill.IsVanilla ? null : CardNaming.Clip(card.Skill.Name) ?? card.Name;
        }
    }
}
