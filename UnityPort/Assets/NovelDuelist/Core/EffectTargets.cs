using System;
using System.Collections.Generic;
using System.Globalization;

namespace NovelDuelist.Core
{
    public enum TargetScope { Single, Multi, All, Random }

    public enum TargetSide { Foe, Ally, Self, Any }

    public enum DamageTarget { Any, Body, Field }

    /// <summary>
    /// 효과의 대상 규칙 (원본 effect-targets.js).
    /// 대상 키는 늘 시전자 기준이다: "foe:0" "ally:1" "face"(상대 본체) "self-face"(내 본체).
    /// </summary>
    public readonly struct TargetSpec
    {
        public const int MaxCount = 3;
        public const string Face = "face";
        public const string SelfFace = "self-face";

        public readonly TargetSide Side;
        public readonly TargetScope Scope;
        public readonly int Count;
        public readonly DamageTarget DamageTarget;

        private TargetSpec(TargetSide side, TargetScope scope, int count, DamageTarget damageTarget)
        {
            Side = side;
            Scope = scope;
            Count = count;
            DamageTarget = damageTarget;
        }

        public static TargetSpec Read(Skill skill)
        {
            // 옛 카드의 isAoeSpell은 "적 전체"를 뜻했다.
            if (string.IsNullOrEmpty(skill.TargetScope) && skill.IsAoeSpell)
                return new TargetSpec(TargetSide.Foe, TargetScope.All, 0, DamageTarget.Any);

            var side = ParseSide(skill.TargetSide);
            var scope = ParseScope(skill.TargetScope);
            int count = Math.Max(1, Math.Min(MaxCount, skill.TargetCount ?? 2));
            if (scope == TargetScope.Single) count = 1;
            else if (scope != TargetScope.Multi) count = 0;
            return new TargetSpec(side, scope, count, ReadDamageTarget(skill));
        }

        public static DamageTarget ReadDamageTarget(Skill skill)
        {
            switch (skill.DamageTarget)
            {
                case "body": return DamageTarget.Body;
                case "field": return DamageTarget.Field;
                default: return DamageTarget.Any;
            }
        }

        /// <summary>플레이어가 대상을 직접 골라야 하는 효과인가.</summary>
        public static bool NeedsPick(Skill skill)
        {
            var spec = Read(skill);
            if (spec.Scope != TargetScope.Single && spec.Scope != TargetScope.Multi) return false;
            if (spec.Side == TargetSide.Self) return false;
            return skill.Damage > 0 || skill.Heal > 0 || skill.HasStatus
                || skill.AttackDown > 0 || skill.Silence || skill.Destroy > 0;
        }

        /// <summary>지금 판에서 고를 수 있는 대상 키.</summary>
        public List<string> CollectKeys(BattleSide self, BattleSide foe)
        {
            var keys = new List<string>();
            if (Side == TargetSide.Foe || Side == TargetSide.Any)
            {
                if (DamageTarget != DamageTarget.Body) AddLiving(keys, foe, "foe:");
                if (DamageTarget != DamageTarget.Field) keys.Add(Face);
            }
            if (Side == TargetSide.Ally || Side == TargetSide.Any)
            {
                if (DamageTarget != DamageTarget.Body) AddLiving(keys, self, "ally:");
                if (DamageTarget != DamageTarget.Field) keys.Add(SelfFace);
            }
            return keys;
        }

        public static string FoeKey(int index) => "foe:" + index.ToString(CultureInfo.InvariantCulture);

        public static string AllyKey(int index) => "ally:" + index.ToString(CultureInfo.InvariantCulture);

        public static Entity Resolve(string key, BattleSide self, BattleSide foe)
        {
            if (string.IsNullOrEmpty(key)) return null;
            int colon = key.IndexOf(':');
            if (colon < 0 || !int.TryParse(key.Substring(colon + 1), NumberStyles.None, CultureInfo.InvariantCulture, out int index))
                return null;
            var board = key.StartsWith("ally:", StringComparison.Ordinal) ? self.Board
                : key.StartsWith("foe:", StringComparison.Ordinal) ? foe.Board : null;
            return board != null && index < board.Count ? board[index] : null;
        }

        private static void AddLiving(List<string> keys, BattleSide side, string prefix)
        {
            for (int i = 0; i < side.Board.Count; i++)
                if (side.Board[i].IsAlive) keys.Add(prefix + i.ToString(CultureInfo.InvariantCulture));
        }

        private static TargetSide ParseSide(string value)
        {
            switch (value)
            {
                case "ally": return TargetSide.Ally;
                case "self": return TargetSide.Self;
                case "any": return TargetSide.Any;
                default: return TargetSide.Foe;
            }
        }

        private static TargetScope ParseScope(string value)
        {
            switch (value)
            {
                case "multi": return TargetScope.Multi;
                case "all": return TargetScope.All;
                case "random": return TargetScope.Random;
                default: return TargetScope.Single;
            }
        }
    }

    /// <summary>효과가 실제로 닿는 대상. Explicit이 false면 각 효과가 자기 기본 대상을 쓴다.</summary>
    public sealed class ResolvedTargets
    {
        public readonly List<Entity> Entities = new List<Entity>();
        public bool FoeFace;
        public bool SelfFace;
        public bool Explicit;
    }
}
