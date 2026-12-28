using System;
using System.Collections.Generic;
using System.Linq;

namespace NovelDuelist.Core
{
    /// <summary>이 상태이상을 가진 소환수가 공격에 성공했을 때 확률로 얻는 것. 플레이버 팩만 쓴다.</summary>
    public sealed class OnHitGain
    {
        public string Type;

        /// <summary>적지 않으면 늘 얻는다.</summary>
        public double? Chance;
        public int Turns;
        public int Value;

        /// <summary>적지 않으면 때린 쪽이 얻는다. 거짓이면 맞은 소환수가 얻는다.</summary>
        public bool? ToSelf;
    }

    public sealed class StatusSpec
    {
        public string Type;
        public string Name;
        public int DefaultValue;
        public bool BlocksTurn;
        public bool EntityOnly;
        public bool PrefersEntity;
        public bool WeakensAttack;
        public bool WeakensDefense;

        /// <summary>공격 대상을 정해 버리는 방식. ToSource 아니면 ToOtherSex, 없으면 null이다.</summary>
        public string ForcedTarget;
        public OnHitGain OnHitGain;
        public bool Dot;
        public bool BonusOnHit;
        public bool Chains;
        public bool Beneficial;
        public double DamageTakenMultiplier = 1;

        /// <summary>이 상태를 건 소환수만 칠 수 있다.</summary>
        public const string ToSource = "source";

        /// <summary>자기와 성별이 다른 소환수만 친다. 상대편에 없으면 같은 편도 친다.</summary>
        public const string ToOtherSex = "oppositeRole";

        /// <summary>본체에 붙여도 아무 일도 하지 않는 상태이상 (본체에는 공격력도 방어력도 없다).</summary>
        public bool MeaninglessOnBody => WeakensAttack || WeakensDefense || ForcedTarget != null;

        internal StatusSpec Clone() => (StatusSpec)MemberwiseClone();
    }

    public sealed class StatusState
    {
        public string Type;
        public int Turns;
        public int Value;
        public string SourceId;
        public StatusSpec Spec => StatusCatalog.Get(Type);
    }

    /// <summary>
    /// 상태이상 정의 표 (원본 status-effects.js). 새 상태이상은 여기 한 곳에 추가한다.
    /// 켜 둔 플레이버 팩이 표를 넓힐 수 있어서 전투 도중에는 Use를 부르지 않는다.
    /// </summary>
    public static class StatusCatalog
    {
        private static readonly StatusSpec[] Base =
        {
            new StatusSpec { Type = "stun", Name = "기절", BlocksTurn = true, EntityOnly = true },
            new StatusSpec { Type = "freeze", Name = "빙결", DefaultValue = 4, WeakensAttack = true, EntityOnly = true },
            new StatusSpec { Type = "charm", Name = "매혹", DefaultValue = 2, WeakensAttack = true, WeakensDefense = true, ForcedTarget = StatusSpec.ToSource, EntityOnly = true },
            new StatusSpec { Type = "corrosion", Name = "부식", DefaultValue = 4, WeakensDefense = true, EntityOnly = true },
            new StatusSpec { Type = "burn", Name = "화상", DefaultValue = 6, Dot = true, EntityOnly = true },
            new StatusSpec { Type = "poison", Name = "맹독", DefaultValue = 8, Dot = true, EntityOnly = true },
            new StatusSpec { Type = "shock", Name = "감전", DefaultValue = 4, BonusOnHit = true, Chains = true },
            new StatusSpec { Type = "vulnerable", Name = "취약", DamageTakenMultiplier = 1.5, PrefersEntity = true },
            new StatusSpec { Type = "parasite", Name = "기생", DefaultValue = 3, Dot = true, EntityOnly = true },
            new StatusSpec { Type = "gestation", Name = "성장", DefaultValue = 5, Dot = true, EntityOnly = true, DamageTakenMultiplier = 1.25 },
            new StatusSpec { Type = "symbiosis", Name = "공생", DefaultValue = 2, Dot = true, EntityOnly = true, Beneficial = true },
            new StatusSpec { Type = "fruition", Name = "결실", DefaultValue = 3, Dot = true, EntityOnly = true, Beneficial = true },
        };

        private static Dictionary<string, StatusSpec> _byType = Base.ToDictionary(s => s.Type);

        public static IReadOnlyList<StatusSpec> All { get; private set; } = Base;

        public static StatusSpec Get(string type) =>
            type != null && _byType.TryGetValue(type, out var spec) ? spec : null;

        public static StatusSpec BaseOf(string type) => Array.Find(Base, s => s.Type == type);

        /// <summary>카드가 직접 걸 수 있는 것. 성장과 결실은 기생과 공생이 자라서 되는 것이라 뺀다.</summary>
        public static IEnumerable<StatusSpec> Castable => All.Where(s => !StatusCycle.IsCycle(s.Type) || StatusCycle.Get(s.Type).Next != null);

        /// <param name="rules">null이면 기본 게임으로 돌아간다.</param>
        public static void Use(StatusRules rules)
        {
            var all = Base.Select(s => s.Clone()).ToList();
            foreach (var pair in (rules?.StatusEffects).OrEmpty())
            {
                // 기본 상태이상은 덮어쓰지 못한다. 카드의 값이 그 수치에 맞춰져 있다.
                if (pair.Value == null || all.Any(s => s.Type == pair.Key)) continue;
                var added = pair.Value.Clone();
                added.Type = pair.Key;
                added.Name = added.Name ?? pair.Key;
                all.Add(added);
            }
            foreach (var pair in (rules?.StatusTweaks).OrEmpty())
            {
                var spec = all.Find(s => s.Type == pair.Key);
                if (spec == null || pair.Value == null) continue;
                spec.ForcedTarget = pair.Value.ForcedTarget ?? spec.ForcedTarget;
                spec.OnHitGain = pair.Value.OnHitGain ?? spec.OnHitGain;
            }
            All = all;
            _byType = all.ToDictionary(s => s.Type);
            StatusCycle.Use(rules?.Cycles);
        }
    }

    /// <summary>한 대상에게 걸린 상태이상. 걸린 순서를 지킨다(지속 피해가 그 순서로 들어간다).</summary>
    public sealed class StatusSet
    {
        private readonly List<StatusState> _items = new List<StatusState>();

        public IReadOnlyList<StatusState> Items => _items;

        public StatusState Find(string type) => _items.Find(s => s.Type == type);

        /// <summary>이미 걸려 있으면 턴과 수치를 각각 더 큰 쪽으로 남긴다. 더하지 않는다. 건 사람은 마지막 것으로 바뀐다.</summary>
        public StatusState Apply(string type, int turns, int value, string sourceId = null)
        {
            var spec = StatusCatalog.Get(type);
            if (spec == null) return null;
            int t = Math.Max(1, turns);
            int v = value != 0 ? value : spec.DefaultValue;
            var cur = Find(type);
            if (cur == null)
            {
                cur = new StatusState { Type = type, Turns = t, Value = v };
                _items.Add(cur);
            }
            else
            {
                cur.Turns = Math.Max(cur.Turns, t);
                cur.Value = Math.Max(cur.Value, v);
            }
            cur.SourceId = sourceId;
            return cur;
        }

        /// <summary>기절처럼 행동을 막는 상태를 1턴 소모한다. 막혔으면 그 정의를 돌려준다.</summary>
        public StatusSpec ConsumeBlocking()
        {
            foreach (var spec in StatusCatalog.All)
            {
                if (!spec.BlocksTurn) continue;
                var st = Find(spec.Type);
                if (st == null) continue;
                if (--st.Turns <= 0) _items.Remove(st);
                return spec;
            }
            return null;
        }

        /// <summary>모든 상태이상을 1턴 줄이고, 끝난 것의 정의를 돌려준다.</summary>
        public List<StatusSpec> Decay()
        {
            var expired = new List<StatusSpec>();
            foreach (var st in _items.ToArray())
            {
                if (--st.Turns > 0) continue;
                expired.Add(st.Spec);
                _items.Remove(st);
            }
            return expired;
        }

        /// <summary>해로운 상태이상만 걷어내고 그 정의를 돌려준다. 공생 같은 이로운 것은 남긴다.</summary>
        public List<StatusSpec> RemoveHarmful()
        {
            var removed = _items.Where(s => !s.Spec.Beneficial).Select(s => s.Spec).ToList();
            _items.RemoveAll(s => !s.Spec.Beneficial);
            return removed;
        }

        public List<StatusState> DamageOverTime() => _items.Where(s => s.Spec.Dot && ValueOf(s) > 0).ToList();

        public int OnHitBonus => _items.Where(s => s.Spec.BonusOnHit).Sum(ValueOf);

        public bool HasChain => _items.Any(s => s.Spec.Chains);

        public int ChainDamage => _items.Where(s => s.Spec.Chains).Sum(ValueOf);

        // 약화는 공격력·방어력에 저장하지 않고 읽을 때마다 뺀다. 저장하면 상태가 풀려도 돌아오지 않는다.
        public int AttackPenalty => _items.Where(s => s.Spec.WeakensAttack).Sum(ValueOf);

        public int DefensePenalty => _items.Where(s => s.Spec.WeakensDefense).Sum(ValueOf);

        public double DamageTakenMultiplier =>
            _items.Aggregate(1.0, (mult, s) => mult * s.Spec.DamageTakenMultiplier);

        private static int ValueOf(StatusState s) => s.Value != 0 ? s.Value : s.Spec.DefaultValue;
    }
}
