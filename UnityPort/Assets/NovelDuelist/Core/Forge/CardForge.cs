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
                Subjects = SubjectsOf(plan, brief), Ideas = plan.Ideas,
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
            SetRaces(card, plan, brief, result);
            card.Skill = ShapeSkill(card, brief, result);
            card.DirectAttack = false;
            // AI가 적은 연결은 없는 카드를 가리키므로 쓰지 않는다. 카드팩의 진화 짝은 둘 다 만든 뒤 CardPack이 잇는다.
            card.EvolvesTo = request.EvolvesTo?.Name;
            card.EvolveCondition = brief.EvolveCondition;
            card.FusionMaterials = request.IsFusion ? request.FusionMaterials.Select(c => c.Name.Trim()).Distinct().Take(ForgeLinks.MaxMaterials).ToList() : null;
            card.Skill.EvolveInto = null;
            NameCard(card, request, result.Archetype, random);
            card.Sex = card.IsUnit ? (BodySex.All.Contains(card.Sex) ? card.Sex : BodySex.Infer(card, plan.ArtSeeds)) : null;

            if (brief.BodyIsSet) (card.Attack, card.Defense, card.Hp) = (brief.Body.Attack.Max, brief.Body.Defense.Max, brief.Body.Hp.Max);
            if (!request.AllowOverBudget) LimitBurst(card, result.Notes);
            AimTrap(card);
            if (card.IsUnit)
                (card.Attack, card.Defense, card.Hp) =
                    (brief.Bound(card.Attack, c => c.Attack), brief.Bound(card.Defense, c => c.Defense), brief.Bound(card.Hp, c => c.Hp));
            var settled = request.AllowOverBudget
                ? CardSettlement.Settle(card, costLocked: request.Cost != null, result.Notes, overBudget: true)
                : KeepWanted(card, brief, result.Notes);
            result.Card = SpendLeftover(settled, brief, result.Notes);
            if (request.IsFusion && request.Cost == null) LowerCost(result.Card, result.Notes);
            // 정산은 등급의 가장 작은 몸까지 키우므로, 진화형이 그보다 작으면 다시 맞춘다.
            if (KeepSmaller(result.Card, request.EvolvesTo, brief.Floor)) result.Notes.Add($"진화형 [{card.EvolvesTo}]보다 세지 않게 능력치를 낮췄습니다.");
            if (request.AllowOverBudget) result.Card.PowerDebt = PowerBudget.Debt(result.Card);
            // AI가 고른 몸이 아니라서, 깎았다고 말할 것이 없다.
            if (brief.BodyIsSet) result.Notes.RemoveAll(note => note.StartsWith(CardSettlement.BodyNote, StringComparison.Ordinal));
            return result;
        }

        /// <summary>자라서 될 카드보다 큰 몸을 줄인다. 합체 재료보다 작아지게 하지는 않는다.</summary>
        /// <returns>하나라도 줄였으면 true.</returns>
        private static bool KeepSmaller(Card card, Card grown, Card floor)
        {
            if (grown == null || !card.IsUnit || !IsWeakerThan(card, grown)) return false;
            var was = (card.Attack, card.Defense, card.Hp);
            int Cap(int value, int most, int least) => Math.Min(value, Math.Max(most, least));
            (card.Attack, card.Defense, card.Hp) = (Cap(card.Attack, grown.Attack, floor?.Attack ?? 0),
                Cap(card.Defense, grown.Defense, floor?.Defense ?? 0), Cap(card.Hp, grown.Hp, floor?.Hp ?? 0));
            return was != (card.Attack, card.Defense, card.Hp);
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
            bool KeepsAll(Card card) => !IsWeakerThan(brief.Floor, card) && planned.All(e => e.IsOn(card.Skill)) && (draws == 0 || card.Skill.DrawCards >= draws)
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

        /// <summary>진화하거나 합체하면 몸이 하나라도 줄어드는가.</summary>
        private static bool IsWeakerThan(Card before, Card after) =>
            before != null && (after.Attack < before.Attack || after.Defense < before.Defense || after.Hp < before.Hp);

        /// <returns>더 내줄 것이 없으면 false.</returns>
        private static bool MakeRoom(Card plan, DesignBrief brief, List<EffectSpec> planned, List<string> changes)
        {
            bool grows = brief.Floor != null;
            string reason = !grows ? "컨셉에 적은 효과를 남기려고" : brief.Request.IsFusion ? "합체 재료보다 약해지지 않게" : "진화하기 전보다 약해지지 않게";
            if (grows && plan.Skill.Activated != null)
            {
                plan.Skill.Activated = null;
                changes.Add($"{reason} 기동 효과를 뺐습니다.");
                return true;
            }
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
            changes.Add($"{reason} {extra?.Label ?? "기동"} 효과를 뺐습니다.");
            return true;
        }

        /// <summary>
        /// 정한 마나에 다 담기지 않으면 곁가지부터 뺀다. 기동을 먼저, 건축물은 그다음에 건립 효과를 뺀다.
        /// 그러지 않으면 정산이 마나를 올리거나, 건축물에서 지속 효과를 떼어 버린다.
        /// </summary>
        private static Card Settle(Card plan, List<string> notes)
        {
            // 🐛 수정: 마나가 이미 등급의 끝이면 정산이 마나를 올리지 못해, 기동이 너무 센 건축물이 예산을 넘은 채 내구 4로 나왔다.
            bool Fits(Card card) => card.Cost == plan.Cost && (!card.IsStructure || card.Skill.PassiveEffect != null)
                && PowerBudget.Used(card) <= PowerBudget.Allowed(card.Rarity, card.Cost, card.CardType);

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

        /// <summary>
        /// 카드 한 장이 한 대상에게 주는 피해의 상한. 마나를 많이 낸 카드일수록 높다.
        /// </summary>
        internal static int BurstCap(string rarity, int cost) => (int)(RarityRules.Get(rarity).Damage.Max * (1 + 0.15 * cost));

        /// <summary>
        /// 🐛 수정: 등급이 정한 상한은 한 번 때리는 피해에만 걸려서, 3연타를 붙이면 5마나 함정 한 장이 66 피해를 주었다.
        /// 본체 체력이 100이라 두 장이면 판이 끝난다.
        /// </summary>
        private static void LimitBurst(Card card, List<string> notes)
        {
            var skill = card.Skill;
            var range = RarityRules.Get(card.Rarity).Damage;
            if (skill.Damage <= 0 || skill.MultiHit <= 1) return;
            int hits = Math.Min(3, skill.MultiHit), damage = range.Clamp(skill.Damage), cap = BurstCap(card.Rarity, card.Cost);
            if (damage * hits <= cap) return;
            int was = damage * hits;
            // 때리는 횟수가 카드의 개성이라 한 번의 피해부터 줄인다.
            while (hits > 1 && cap / hits < range.Min) hits--;
            (skill.Damage, skill.MultiHit) = (Math.Min(damage, cap / hits), hits);
            notes.Add($"한 번에 주는 피해가 너무 커서 줄였습니다: 모두 합쳐 {was} → {skill.Damage * hits}");
        }

        /// <summary>
        /// 함정은 저절로 터져서 대상을 고를 수 없고, 그때 피해는 상대 본체로 간다.
        /// 🐛 수정: 그런데 카드에는 "적 1체에게"라고 적히고 값도 본체 직격보다 쌌다. 공격에 반응하는 함정은 전장을, 나머지는 본체를 때린다고 정해 둔다.
        /// </summary>
        private static void AimTrap(Card card)
        {
            var skill = card.Skill;
            if (card.CardType != CardTypes.Trap || skill.Damage <= 0) return;
            var target = TargetSpec.Read(skill);
            if (target.Scope == TargetScope.Single && target.DamageTarget == DamageTarget.Any)
                skill.DamageTarget = skill.TrapTrigger == "foeAttacks" ? "field" : "body";
        }

        /// <summary>
        /// 남은 예산으로 효과의 수치를 키운다. 소환수는 몸이 값을 하므로 건드리지 않는다. 합체 카드는 재료를 낸 만큼 예산이 남아 함께 키운다.
        /// 🐛 수정: 넘치는 것만 깎고 모자란 것은 두어서, 5마나 건축물이 "받는 피해 7% 감소" 하나로 나왔다.
        /// 사람이 수치를 적었으면 그 수치가 답이다.
        /// </summary>
        private static Card SpendLeftover(Card settled, DesignBrief brief, List<string> notes)
        {
            if ((settled.IsUnit && !brief.Request.IsFusion) || !string.IsNullOrWhiteSpace(brief.Request.EffectRequest) || (brief.Request.Concept ?? "").Any(char.IsDigit)) return settled;
            var best = settled;
            // 한 걸음씩 키우다가 예산을 넘으면 그 앞에서 멈춘다.
            for (var next = Copy(best); GrowOnce(next) && PowerBudget.Used(next) <= PowerBudget.Allowed(next.Rarity, next.Cost, next.CardType); next = Copy(best))
                best = next;
            if (best == settled) return settled;
            best = CardSettlement.Settle(best, costLocked: true);
            // 다시 정산하면 광역처럼 예산에서 빠졌던 것이 되살아나 다른 것을 밀어낼 수 있다. 그러면 키우지 않는다.
            if (best.Skill.TargetScope != settled.Skill.TargetScope
                || !Abilities(best).SequenceEqual(Abilities(settled))) return settled;
            notes.Add($"마나에 견주어 약해서 효과를 키웠습니다: {settled.Skill.Description} → {best.Skill.Description}");
            return best;
        }

        /// <summary>
        /// 능력치는 등급의 상한에서 막히므로, 재료를 바쳐 얻은 예산이 남으면 마나로 돌려준다.
        /// 그러지 않으면 재료를 바치고도 같은 마나의 보통 카드와 비슷한 카드가 된다.
        /// </summary>
        private static void LowerCost(Card card, List<string> notes)
        {
            int was = card.Cost;
            while (card.Cost > 1 && PowerBudget.Used(card) <= PowerBudget.Allowed(card.Rarity, card.Cost - 1, card.CardType)) card.Cost--;
            if (card.Cost < was) notes.Add($"재료를 바치는 만큼 마나를 낮췄습니다: {was} → {card.Cost}");
        }

        /// <summary>
        /// 🐛 수정: Card.Clone은 효과를 함께 쓴다. 시험 삼아 키운 수치가 원본에 남아, 카드에는 13 피해라고 적히고 14가 들어갔다.
        /// </summary>
        private static Card Copy(Card card)
        {
            var copy = card.Clone();
            copy.Skill = card.Skill.Clone();
            return copy;
        }

        private static IEnumerable<string> Abilities(Card card) => EffectCatalog.AbilitiesIn(card.Skill).Select(e => e.Key);

        private static bool GrowOnce(Card card)
        {
            var skill = card.Skill;
            if (skill.PassiveEffect != null && StructurePassives.Grow(skill.PassiveEffect, card.Rarity, card.Cost)) return true;
            var rules = RarityRules.Get(card.Rarity);
            // 상한에서 가장 먼 것부터 키워야 한 효과만 커지지 않는다.
            var next = new[] { ("damage", rules.Damage.Max), ("shield", rules.Shield.Max), ("heal", rules.Heal.Max) }
                .Select(e => (Effect: EffectCatalog.All.First(x => x.Key == e.Item1), Max: e.Item2))
                .Where(e => e.Effect.IsOn(skill) && e.Effect.Read(skill) < e.Max && (e.Effect.Key != "damage" || skill.MultiHit <= 1))
                .OrderBy(e => e.Effect.Read(skill) / e.Max).FirstOrDefault();
            if (next.Effect == null) return false;
            next.Effect.Write(skill, next.Effect.Read(skill) + 1);
            return true;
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
            result.Archetype = ArchetypeFactory.Create(draft, $"theme-{card.Id}", card.Element, brief.NewElementCount, result.Notes,
                brief.Request.CustomRaces);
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

        private static void SetRaces(Card card, CardPlan plan, DesignBrief brief, ForgedCard result)
        {
            var archetype = result.Archetype;
            var custom = brief.Request.CustomRaces;
            var founded = brief.FoundsRace ? Races.Create(plan.NewRace, brief.Request.NewRace, custom, result.Notes) : null;
            if (founded != null && Races.Find(founded.Key, custom) == null) result.NewRace = founded;
            else if (brief.FoundsRace && founded == null) result.Notes.Add("새 종족의 이름이나 생김새가 비어 있어 만들지 못했습니다.");
            result.Races = result.NewRace == null ? custom.ToList() : custom.Append(result.NewRace).ToList();

            if (founded != null) card.Races = new List<string> { founded.Key };
            else if (brief.Race != null) card.Races = new List<string> { brief.Race };
            else if (card.IsUnit && !brief.RaceIsOpen && !brief.FoundsRace) card.Races = null;
            else card.Races = card.Races?.Where(r => Races.Find(r, custom) != null).Distinct().Take(Races.MaxPerCard).ToList();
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
            var passive = StructurePassives.Normalize(skill.PassiveEffect, card.Rarity, card.Cost);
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
            if (card.Name == request.EvolvesTo?.Name) card.Name = CardNaming.Clip("어린 " + card.Name);
            // 합체 카드의 이름이 재료와 같으면 합체 카드가 다시 재료가 된다.
            if (request.IsFusion && request.FusionMaterials.Any(c => c.Name == card.Name)) card.Name = CardNaming.Clip("합체한 " + card.Name);
            card.Title = CardNaming.Clip(card.Title);
            card.Skill.Name = card.Skill.IsVanilla ? null : CardNaming.Clip(card.Skill.Name) ?? card.Name;
        }
    }
}
