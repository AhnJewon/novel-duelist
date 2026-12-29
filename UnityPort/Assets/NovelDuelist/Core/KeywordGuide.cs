using System.Collections.Generic;
using System.Linq;

namespace NovelDuelist.Core
{
    /// <summary>키워드 설명 창의 한 항목.</summary>
    public sealed class KeywordNote
    {
        public string Key { get; }
        public string Name { get; }

        /// <summary>카드 종류, 효과, 상태이상, 카드군처럼 묶어 부르는 말.</summary>
        public string Kind { get; }
        public string Text { get; }

        internal KeywordNote(string key, string name, string kind, string text)
        {
            Key = key;
            Name = name;
            Kind = kind;
            Text = text;
        }
    }

    /// <summary>
    /// 카드와 전장에 나오는 말의 뜻 (원본 keyword-service.js).
    /// 원본의 글은 옮기지 않았다. 실제 규칙과 다른 설명이 있어서, 수치와 상태이상은 엔진이 읽는 값에서 만든다.
    /// </summary>
    public static class KeywordGuide
    {
        private const string TypeKind = "카드 종류", EffectKind = "효과", StatusKind = "상태이상", ArchetypeKind = "카드군", StateKind = "상태";
        private const string Generic = "generic", Activated = "activated", Cost = "activationCost", Fusion = "fusionMaterials";
        private const string Ephemeral = "ephemeral", Charge = "charge";

        private static readonly Dictionary<string, KeywordNote> Notes = new[]
        {
            new KeywordNote(CardTypes.Unit, "소환수", TypeKind,
                $"전장에 서서 싸우는 카드입니다. 한 편에 {BattleRules.SlotCap}기까지 서고, 나온 턴에는 공격하지 못합니다. "
                + "소환수끼리 싸우면 서로 피해를 주고받습니다. 받는 피해는 방어력만큼 줄지만 적어도 1은 받습니다. "
                + "상대 전장에 소환수가 있으면 상대 본체를 공격할 수 없습니다."),
            new KeywordNote(CardTypes.Spell, "주문", TypeKind, "내는 즉시 효과를 내고 사라지는 카드입니다. 전장의 자리를 차지하지 않습니다."),
            new KeywordNote(CardTypes.Structure, "건축물", TypeKind,
                $"전장에 남아 효과를 이어 가는 카드입니다. 한 편에 {BattleRules.StructureCap}개까지 세웁니다. "
                + "공격하지 않고 공격받지도 않아서 카드 효과로만 부술 수 있습니다. 본체를 지켜 주지도 않습니다. "
                + "카드에 적힌 방어막이 먼저 깎이고, 그다음 내구가 깎입니다. 깎인 방어막은 다시 차지 않습니다."),
            new KeywordNote(CardTypes.Trap, "함정", TypeKind,
                $"엎어 두었다가 상대가 조건에 맞는 일을 하면 저절로 발동하고 사라집니다. {BattleRules.TrapZoneSize}장까지 둘 수 있습니다. "
                + "상대가 카드를 낼 때 발동하는 함정은 그 카드의 효과보다 먼저 발동합니다."),
            new KeywordNote(Generic, "범용 카드", ArchetypeKind,
                "카드군에 속하지 않아 어느 덱에나 넣기 좋은 카드입니다. 이 카드를 내도 카드군 연계는 발동하지 않습니다."),

            Effect("shield",
                "본체가 받을 피해를 대신 받습니다. 지속 피해는 막지 못합니다. "
                + $"내 턴이 시작될 때마다 남은 방어막의 {Percent(BattleRules.ShieldDecayPct)}%가 사라집니다. "
                + $"최대 체력의 {Percent(BattleRules.ShieldCapRatio)}%를 넘은 만큼은 오래가지 않습니다."),
            Effect("drawCards", $"덱에서 카드를 뽑습니다. 손패는 {BattleRules.HandCap}장까지 들 수 있습니다."),
            Effect("manaGain", $"이번 턴에 쓸 마나를 바로 얻습니다. {BattleRules.MaxMana}을 넘을 수 없고, 남은 마나는 다음 턴으로 넘어가지 않습니다."),
            Effect("multiHit", "적힌 피해를 횟수만큼 더해 한 번에 줍니다. 그래서 상대의 방어력은 한 번만 빠집니다."),
            Effect("critChance", "적힌 확률로 피해가 늘어납니다. 연타여도 한 번만 정하고, 맞으면 전체 피해가 늘어납니다."),
            Effect("passiveEffect", "건축물이 전장에 있는 동안 턴마다 되풀이되는 효과입니다. 마나는 내 턴이 시작될 때, 방어막과 회복은 내 턴이 끝날 때 얻습니다."),
            Effect("aura", "건축물이 전장에 있는 동안만 이어지는 효과입니다. 건축물이 부서지거나 효과가 멎으면 바로 사라집니다."),
            Effect("directAttack", "상대 전장에 소환수가 있어도 상대 본체를 공격할 수 있습니다."),
            Effect("isAoeSpell", "대상을 고르지 않고 그 편의 소환수와 건축물 전부에 닿습니다. 본체에 줄 수 있는 효과면 본체에도 닿습니다."),
            Effect("lifestealPercent", "이 카드가 실제로 준 피해에 비례해 내 본체의 체력을 회복합니다. 방어력이나 방어막에 막힌 피해는 세지 않습니다."),
            // 카드에는 "방어막 관통"이라고 적힌다. 표의 이름을 쓰면 같은 효과가 두 이름으로 보인다.
            new KeywordNote("pierceShield", "방어막 관통", EffectKind,
                "이 카드의 피해가 소환수나 건축물에 닿으면 방어력과 방어막을 무시합니다. "
                + "상대 본체의 방어막은 이 카드가 아니라 그다음에 본체를 때리는 한 번이 무시합니다."),
            Effect("executeThreshold",
                $"상대 본체의 체력이 적힌 비율 이하면 이 카드의 피해가 {BattleRules.ExecuteMult}배가 됩니다. 소환수를 때릴 때도 상대 본체의 체력을 봅니다."),
            Effect("doubleCastNext", "다음에 내는 주문, 소환수, 건축물의 효과가 한 번 더 발동합니다. 함정을 내는 것은 세지 않습니다. 이 카드에 다른 효과가 있으면 그것도 두 번 발동합니다."),
            Effect("destroy", "체력, 방어력, 방어막과 상관없이 없앱니다. 건축물에도 통합니다."),
            Effect("destroyStructure", "상대의 건축물을 내구와 상관없이 없앱니다. 소환수에는 통하지 않습니다."),
            Effect("disableStructure", "상대 건축물의 지속 효과와 오라를 멎게 합니다. 건축물은 그대로 남아 자리를 차지합니다."),
            Effect("fuseSummon", "손패에 있는 합체 카드를 마나 없이 전장에 부릅니다. 재료는 내 전장과 손패 어디에 있어도 되고, 쓴 재료는 사라집니다."),
            Effect("evolve",
                "내 소환수를 덱에 있는 진화형으로 바꿉니다. 진화형이 적혀 있지 않으면 같은 카드군에서 더 비싼 소환수를 찾습니다. "
                + "덱에 없으면 진화하지 못합니다. 진화한 턴에는 공격하지 못합니다. "
                + "진화 조건이 적힌 소환수는 내 턴이 시작될 때 저절로 진화하고, 한 턴에 하나만 진화합니다."),
            Effect("transform", "상대 소환수를 효과 없는 [양](1/0/5)으로 바꿉니다. 자리는 그대로 차지하므로 상대 본체를 막는 벽은 남습니다."),
            Effect("elementShift", "전장에 있는 내 소환수의 속성을 바꿉니다. 속성을 세는 카드군 연계나 오라에 맞출 때 씁니다."),
            Effect("searchDeck", "덱에서 같은 카드군의 카드를 찾아 손패로 가져옵니다. 카드군이 없거나 덱에 없으면 덱 맨 위의 카드를 가져옵니다."),
            Effect("discardCard", "상대의 손패에서 한 장을 무작위로 버립니다."),
            Effect("summonToken", $"공격력 4, 방어력 2, 체력 10인 소환수를 전장에 세웁니다. 소환수 자리 {BattleRules.SlotCap}칸이 차면 더 나오지 않고, 나온 턴에는 공격하지 못합니다."),
            Effect("damageReduction", $"내 본체가 받는 피해를 줄입니다. 소환수가 받는 피해와 지속 피해는 줄지 않습니다. 오라와 더해도 {BattleRules.MaxDamageReductionPct}%까지입니다."),
            Effect("thornsPercent", $"{BattleRules.ThornsTurns}턴 동안 내 본체의 체력이 줄면 그만큼에 비례한 피해를 때린 쪽의 본체에 돌려줍니다. 방어막이 막은 피해는 세지 않습니다."),
            Effect("maxHpGain", "본체의 최대 체력과 지금 체력이 함께 늘어납니다."),
            Effect("attackDown", "소환수의 공격력을 깎습니다. 상태이상이 아니라서 턴이 지나도 돌아오지 않습니다."),
            Effect("silence", "카드에 적힌 효과를 지웁니다. 능력치와 이미 걸린 상태이상은 남습니다. 건축물이면 지속 효과와 오라도 사라집니다."),
            Effect("invulnerableTurns", "내 본체가 공격과 카드 효과의 피해를 받지 않습니다. 소환수는 지켜 주지 않고, 지속 피해는 막지 못합니다."),

            new KeywordNote(Activated, "기동", EffectKind,
                "전장에 있는 동안 버튼을 눌러 쓰는 효과입니다. 마나가 들지 않고, 나온 턴에는 쓸 수 없습니다. "
                + "한 턴에 한 번 쓰며, 비용이 없고 가벼운 효과 하나뿐이면 두 번 씁니다. 대상은 게임이 고릅니다."),
            new KeywordNote(Cost, "비용", EffectKind,
                "효과를 내려면 마나 말고도 적힌 것을 치러야 합니다. 카드를 낼 때 치를 것이 없으면 카드만 쓰이고 효과는 나오지 않습니다. "
                + "버릴 손패는 무작위로, 바칠 소환수나 건축물은 약하거나 싼 것으로 게임이 고릅니다."),
            new KeywordNote(Fusion, "합체", EffectKind,
                "적힌 재료가 모두 내 전장에 있어야 낼 수 있고, 내면 재료는 사라집니다. 나온 턴에는 공격하지 못합니다."),
            new KeywordNote(Ephemeral, "찰나", StateKind, "나온 턴에 바로 공격하는 대신, 그 턴이 끝나면 전장에서 사라집니다."),
            new KeywordNote(Charge, "충전", StateKind,
                $"카드군 연계가 쌓고 쓰는 힘입니다. 카드군마다 따로 세고 {BattleRules.ChargeCap}까지 쌓입니다. "
                + $"과부하는 {BattleRules.ChargedThreshold}이 되면 터지고, 방출은 쌓인 것을 모두 씁니다."),
        }.ToDictionary(n => n.Key);

        /// <summary>효과나 상태이상 하나의 설명. 설명할 것이 없으면 null이다.</summary>
        public static KeywordNote Get(string key)
        {
            if (key == null) return null;
            var status = StatusCatalog.Get(key);
            if (status != null) return new KeywordNote(key, status.Name, StatusKind, Describe(status));
            return Notes.TryGetValue(key, out var note) ? note : null;
        }

        /// <summary>카드에 나오는 말을 카드 종류, 효과, 상태이상, 카드군 순서로 모은다. 전장의 몸이면 지금 걸려 있는 것도 들어간다.</summary>
        /// <param name="archetype">카드가 속한 카드군. 없으면 null이다.</param>
        /// <param name="owned">보관함의 카드. 넘기면 카드군 설명에 가진 카드를 적는다.</param>
        public static List<KeywordNote> Of(Card card, Archetype archetype, IEnumerable<Card> owned = null)
        {
            var keys = new List<string> { card.CardType };
            if (card.CanAttackDirectly) keys.Add("directAttack");
            if (!string.IsNullOrWhiteSpace(card.EvolvesTo)) keys.Add("evolve");
            if (ForgeLinks.MaterialsOf(card).Count > 0) keys.Add(Fusion);
            if (card.Skill != null)
            {
                keys.AddRange(KeysIn(card.Skill));
                if (card.Skill.Activated != null) keys.AddRange(KeysIn(card.Skill.Activated).Prepend(Activated));
            }
            if (card is Entity entity) keys.AddRange(StatesOf(entity));

            var notes = Collect(keys);
            if (archetype == null) notes.Add(Notes[Generic]);
            else
            {
                notes.Add(Describe(archetype, owned));
                notes.AddRange(Collect(KeysIn(archetype)).Where(n => notes.All(had => had.Key != n.Key)));
            }
            return notes;
        }

        /// <summary>본체에 걸린 상태이상과 효과. 화면의 진영 정보 띠에 나오는 것과 같다.</summary>
        public static List<KeywordNote> Of(BattleSide side)
        {
            var buffs = side.Buffs;
            var keys = side.Statuses.Items.Select(s => s.Type).ToList();
            if (buffs.Invulnerable > 0) keys.Add("invulnerableTurns");
            if (buffs.DamageReductionTurns > 0) keys.Add("damageReduction");
            if (buffs.ThornsTurns > 0) keys.Add("thornsPercent");
            if (buffs.PierceShield) keys.Add("pierceShield");
            if (buffs.DoubleCast) keys.Add("doubleCastNext");
            if (side.Shield > 0) keys.Add("shield");
            if (buffs.Charges.Values.Any(charge => charge > 0)) keys.Add(Charge);
            return Collect(keys);
        }

        private static List<KeywordNote> Collect(IEnumerable<string> keys) => keys.Distinct().Select(Get).Where(n => n != null).ToList();

        private static IEnumerable<string> KeysIn(Skill skill)
        {
            if (ActivationCost.Read(skill) != ActivationCostKind.None) yield return Cost;
            if (TargetSpec.Read(skill).Scope == TargetScope.All) yield return "isAoeSpell";
            foreach (var effect in EffectCatalog.AbilitiesIn(skill).Where(e => e.Key != "statusEffect")) yield return effect.Key;
            if (skill.HasStatus)
                foreach (string type in WithNextStage(skill.StatusEffect.Type)) yield return type;
        }

        private static IEnumerable<string> StatesOf(Entity entity)
        {
            if (entity.DirectAttackGranted) yield return "directAttack";
            if (entity.BlockedBy != null) yield return entity.BlockedBy;
            foreach (var status in entity.Statuses.Items)
                foreach (string type in WithNextStage(status.Type)) yield return type;
            if (entity.Silenced) yield return "silence";
            if (entity.Disabled) yield return "disableStructure";
            if (entity.Ephemeral) yield return Ephemeral;
        }

        private static IEnumerable<string> KeysIn(Archetype archetype)
        {
            foreach (var combo in archetype.Combos)
            {
                var action = ComboAction.Get(combo.Action);
                if (action == null) continue;
                if (action.Key == "stockpile" || action.Key == "overload" || action.Key == "discharge") yield return Charge;
                foreach (var status in action.StatusesOf(archetype, combo))
                    foreach (string type in WithNextStage(status.Type)) yield return type;
            }
        }

        /// <summary>기생은 성장이 된다. 앞 단계의 설명에 나오는 말이라 함께 보인다.</summary>
        private static IEnumerable<string> WithNextStage(string type)
        {
            yield return type;
            string next = StatusCycle.Get(type)?.Next;
            if (next != null) yield return next;
        }

        private static KeywordNote Describe(Archetype archetype, IEnumerable<Card> owned)
        {
            var combos = ComboText.Describe(archetype).ToList();
            var lines = new List<string>();
            if (combos.Count > 0)
            {
                lines.Add("이 카드군의 소환수, 주문, 건축물을 내면 아래에서 조건이 맞는 연계가 모두 발동합니다. 함정은 연계를 발동시키지 않습니다.");
                lines.AddRange(combos.Select(c => "· " + c));
                lines.Add($"연계 대상: {ComboText.Scope(archetype)}");
            }
            else lines.Add("이 카드군에는 연계가 없습니다.");
            if (owned != null)
            {
                var names = owned.Where(c => ArchetypeRules.Find(new[] { archetype }, c) != null).Select(c => $"[{c.Name}]").Distinct().ToList();
                lines.Add(names.Count > 0 ? $"보관함에 {names.Count}종: {string.Join(" ", names)}" : "보관함에 이 카드군의 카드가 없습니다.");
            }
            return new KeywordNote(archetype.Id, archetype.Name, ArchetypeKind, string.Join("\n", lines));
        }

        /// <summary>상태이상의 설명은 정의 표에서 만든다. 플레이버 팩이 더한 상태이상도 같은 길로 설명된다.</summary>
        private static string Describe(StatusSpec spec)
        {
            string value = spec.DefaultValue > 0 ? $"적힌 수치만큼(없으면 {spec.DefaultValue})" : "적힌 수치만큼";
            var parts = new List<string>();
            if (spec.BlocksTurn) parts.Add("걸린 소환수는 자기 턴에 공격도 기동도 하지 못합니다. 그 턴에는 다른 상태이상의 남은 턴도 줄지 않습니다.");
            if (spec.WeakensAttack || spec.WeakensDefense)
            {
                string stat = !spec.WeakensDefense ? "공격력이" : !spec.WeakensAttack ? "방어력이" : "공격력과 방어력이 각각";
                parts.Add($"{stat} {value} 낮아집니다. 풀리면 돌아옵니다.");
            }
            if (spec.ForcedTarget == StatusSpec.ToSource)
                parts.Add("이 상태를 건 소환수만 공격할 수 있습니다. 건 쪽이 전장에 없으면 마음대로 공격합니다.");
            else if (spec.ForcedTarget == StatusSpec.ToOtherSex)
                parts.Add("성별이 다른 소환수만 공격합니다. 상대편에 없으면 같은 편도 공격하고, 어느 쪽에도 없으면 마음대로 공격합니다.");
            if (spec.Dot) parts.Add($"걸린 쪽의 턴이 시작될 때마다 {value} 피해를 받습니다. 방어력과 방어막을 무시합니다.");
            if (spec.BonusOnHit) parts.Add($"맞을 때마다 {value} 피해를 더 받습니다.");
            if (spec.Chains) parts.Add("걸린 대상이 맞으면 같은 편 전장에서 이 상태에 걸린 다른 몸도 함께 피해를 받습니다. 이 피해는 방어력을 무시합니다.");
            if (spec.DamageTakenMultiplier > 1) parts.Add($"맞을 때 받는 피해가 {Percent(spec.DamageTakenMultiplier - 1)}% 늘어납니다.");
            else if (spec.DamageTakenMultiplier < 1) parts.Add($"맞을 때 받는 피해가 {Percent(1 - spec.DamageTakenMultiplier)}% 줄어듭니다.");
            var gain = StatusCatalog.Get(spec.OnHitGain?.Type);
            if (gain != null)
            {
                double chance = spec.OnHitGain.Chance ?? 1;
                string odds = chance < 1 ? $"{Percent(chance)}% 확률로 " : "";
                string who = spec.OnHitGain.ToSelf ?? true ? "공격한 소환수에게" : "맞은 소환수에게";
                parts.Add($"걸린 소환수가 공격에 성공하면 {odds}{who} 다음 상태이상이 걸립니다: {gain.Name}");
            }
            parts.AddRange(DescribeCycle(spec));
            parts.Add(DescribePlace(spec));
            parts.Add("남은 턴은 걸린 쪽의 턴이 시작될 때 줄어듭니다. 이미 걸려 있으면 더하지 않고 긴 턴과 큰 수치를 남깁니다.");
            return string.Join(" ", parts);
        }

        private static IEnumerable<string> DescribeCycle(StatusSpec spec)
        {
            var cycle = StatusCycle.Get(spec.Type);
            if (cycle == null) yield break;
            if (cycle.Next != null)
                yield return $"끝나면 사라지지 않고 {cycle.NextTurns}턴짜리 다음 단계로 넘어갑니다: {StatusCatalog.Get(cycle.Next).Name}.";
            else
                yield return $"끝나면 걸린 몸이 {cycle.HostDamage} 피해를 받고, {(cycle.ToHostSide ? "같은 편" : "상대편")} 전장에 "
                    + $"[{cycle.TokenName}]({cycle.Attack}/{cycle.Defense}/{cycle.Hp}) 소환수가 태어납니다. "
                    + $"자리가 없으면 {StatusCycle.HoldTurns}턴 기다린 뒤 안에서 터져 {cycle.BurstDamage} 피해를 줍니다.";
            yield return "그 전에 걸린 몸이 쓰러지면 끝납니다.";
        }

        private static string DescribePlace(StatusSpec spec)
        {
            if (StatusCycle.IsCycle(spec.Type)) return "살아 있는 소환수에게만 걸립니다. 기계나 골렘 같은 몸에는 걸리지 않습니다.";
            if (EffectCatalog.IsBlockedOnBody(spec)) return "본체에는 걸리지 않습니다.";
            if (spec.EntityOnly) return "소환수나 건축물에 걸리고, 본체에는 보통 걸리지 않습니다.";
            return spec.PrefersEntity ? "본체에도 걸립니다. 대상을 고르지 않으면 상대의 맨 앞 소환수에게 먼저 걸립니다." : "본체에도 걸립니다.";
        }

        /// <summary>이름은 예산 표의 것을 쓴다. 따로 적으면 한쪽만 바뀐다.</summary>
        private static KeywordNote Effect(string key, string text) =>
            new KeywordNote(key, EffectCatalog.All.First(e => e.Key == key).Label, EffectKind, text);

        private static int Percent(double ratio) => ArchetypeRules.Round(ratio * 100);
    }
}
