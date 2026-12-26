using System;
using System.Collections.Generic;
using System.Linq;

namespace NovelDuelist.Core
{
    /// <summary>
    /// 카드군 연계가 할 수 있는 일 하나 (원본 archetype-combos.js의 표).
    /// 새 연계는 표에 한 줄, BattleEngine.ComboActions.cs에 함수 하나를 더하면 된다.
    /// </summary>
    public sealed class ComboAction
    {
        public string Key { get; }
        public string Label { get; }

        /// <summary>강한 연계일수록 높고, 그만큼 위력 기본치가 깎인다.</summary>
        public int Tier { get; }
        public string Effect { get; }

        /// <summary>카드군의 상태이상 목록을 읽는 연계인가.</summary>
        public bool UsesStatus { get; private set; }

        /// <summary>크기가 있는 연계인가. 있어야 증가 방식이 뜻을 가진다.</summary>
        public bool HasPower { get; private set; }

        /// <summary>실행하고 기록에 남길 문장을 돌려준다. 할 일이 없었으면 null이다.</summary>
        internal Func<BattleEngine, ComboContext, string> Run { get; }

        private ComboAction(string key, string label, int tier, string effect, Func<BattleEngine, ComboContext, string> run)
        {
            Key = key;
            Label = label;
            Tier = tier;
            Effect = effect;
            Run = run;
        }

        public static readonly IReadOnlyList<ComboAction> All = new[]
        {
            new ComboAction("search", "덱 서치", 2, "덱에서 연계 대상 1장을 손패로 가져온다", (e, c) => e.ComboSearch(c)),
            new ComboAction("manaCharge", "마력 공명", 1, "마나를 1 얻는다", (e, c) => e.ComboManaCharge(c)),
            new ComboAction("chainDamage", "연쇄 폭격", 1, "상대 본체에 피해를 준다", (e, c) => e.ComboChainDamage(c)) { HasPower = true },
            new ComboAction("freeze", "결빙", 3, "상대 소환수 하나를 빙결시킨다", (e, c) => e.ComboFreeze(c)),
            new ComboAction("doubleCast", "과충전", 4, "다음 카드 효과가 두 번 발동한다", (e, c) => e.ComboDoubleCast(c)),
            new ComboAction("shieldHeal", "수호 결계", 1, "방어막을 얻는다", (e, c) => e.ComboShield(c)) { HasPower = true },
            new ComboAction("draw", "영혼 회수", 2, "카드 1장을 뽑는다", (e, c) => e.ComboDraw(c)),
            new ComboAction("specialSummon", "특수 소환", 3, "정령 토큰(5/3/14)을 소환한다", (e, c) => e.ComboSpecialSummon(c)),
            new ComboAction("archetypeRally", "카드군 결집", 2, "전장의 연계 대상 전체의 공격력을 올린다", (e, c) => e.ComboRally(c)) { HasPower = true },
            new ComboAction("archetypeSalvage", "카드군 회수", 3, "덱에서 연계 대상 1장을 손패로 가져온다", (e, c) => e.ComboSearch(c)),
            new ComboAction("archetypeGuard", "카드군 수호", 2, "전장의 연계 대상 전체의 방어력을 올린다", (e, c) => e.ComboGuard(c)) { HasPower = true },
            new ComboAction("shieldBreak", "결계 파쇄", 3, "상대 본체의 방어막을 깎는다", (e, c) => e.ComboShieldBreak(c)) { HasPower = true },
            new ComboAction("handDisrupt", "패 교란", 3, "상대 손패 1장을 무작위로 버리게 한다", (e, c) => e.ComboHandDisrupt(c)),
            new ComboAction("sacrificeStrike", "제물 강타", 4, "연계 대상 하나를 제물로 바쳐 그 공격력을 더한 피해를 상대 본체에 준다", (e, c) => e.ComboSacrificeStrike(c)) { HasPower = true },
            new ComboAction("overload", "과부하 충전", 3, "충전을 1 쌓고, 3이 되면 전부 터뜨려 상대 본체에 큰 피해를 준다", (e, c) => e.ComboOverload(c)) { HasPower = true },
            new ComboAction("vanguard", "선봉 교대", 2, "전열 맨 뒤의 몸을 맨 앞으로 보낸다", (e, c) => e.ComboVanguard(c)),
            new ComboAction("shieldToBlade", "결계 전이", 3, "내 방어막 절반을 써서 전장의 연계 대상 전체의 공격력을 올린다", (e, c) => e.ComboShieldToBlade(c)) { HasPower = true },
            new ComboAction("plunder", "전리 탈취", 3, "상대가 다음에 뽑을 카드를 내 손패로 가져온다", (e, c) => e.ComboPlunder(c)),
            new ComboAction("pact", "대가의 계약", 4, "마나를 2 얻고, 대신 내가 2턴 동안 취약해진다", (e, c) => e.ComboPact(c)),
            new ComboAction("inflict", "상태 부여", 2, "상태이상을 건다", (e, c) => e.ComboInflict(c)) { UsesStatus = true },
            new ComboAction("spread", "전염", 3, "이미 걸린 상태이상을 그 전장 전체로 퍼뜨린다", (e, c) => e.ComboSpread(c)) { UsesStatus = true },
            new ComboAction("harvest", "역병 수확", 2, "상태이상에 걸린 몸의 수만큼 상대 본체에 피해를 준다", (e, c) => e.ComboHarvest(c)) { UsesStatus = true, HasPower = true },
            new ComboAction("cleanse", "정화", 2, "내 해로운 상태이상을 모두 걷어내고 그 수만큼 방어막을 얻는다", (e, c) => e.ComboCleanse(c)) { HasPower = true },
            new ComboAction("fusion", "융합", 4, "전장의 연계 대상 둘을 하나로 합친다", (e, c) => e.ComboFusion(c)),
            new ComboAction("empower", "컨셉 부여", 3, "카드군이 다루는 직접 공격이나 방어막 관통을 부여한다", (e, c) => e.ComboEmpower(c)),
            new ComboAction("stockpile", "충전 축적", 2, "충전을 1 쌓는다", (e, c) => e.ComboStockpile(c)),
            new ComboAction("discharge", "충전 방출", 3, "쌓인 충전을 전부 써서 그만큼 상대 본체에 피해를 준다", (e, c) => e.ComboDischarge(c)) { HasPower = true },
            new ComboAction("echo", "반향", 3, "이 카드군이 직전에 터뜨린 연계를 60% 위력으로 되풀이한다", (e, c) => e.ComboEcho(c)),
            new ComboAction("stackDeck", "덱탑 조작", 3, "연계 대상 1장을 내 덱 맨 위로 올린다", (e, c) => e.ComboStackDeck(c)),
            new ComboAction("bury", "덱탑 매장", 3, "상대가 다음에 뽑을 카드를 덱 맨 아래로 보낸다", (e, c) => e.ComboBury(c)),
            new ComboAction("recycle", "회수 순환", 3, "가장 다친 연계 대상을 온전한 몸으로 내 덱 맨 위에 돌려보낸다", (e, c) => e.ComboRecycle(c)),
            new ComboAction("ephemeral", "찰나 전개", 3, "이번 턴에 나온 연계 대상이 바로 공격한다. 대신 턴이 끝나면 사라진다", (e, c) => e.ComboEphemeral(c)),
            new ComboAction("evolve", "진화", 4, "연계 대상 하나를 덱의 더 비싼 같은 카드군 소환수로 바꾼다", (e, c) => e.ComboEvolve(c)),
            new ComboAction("transform", "변신", 4, "상대의 가장 센 소환수를 양(1/0/5)으로 바꾼다", (e, c) => e.ComboTransform(c)),
            new ComboAction("deckCast", "덱 시전", 4, "내 덱 맨 위 카드를 마나 없이 바로 시전한다", (e, c) => e.ComboDeckCast(c)),
        };

        private static readonly Dictionary<string, ComboAction> ByKey = All.ToDictionary(a => a.Key);

        public static ComboAction Get(string key) =>
            key != null && ByKey.TryGetValue(key, out var action) ? action : null;

        /// <summary>
        /// 이 연계가 실제로 거는 상태이상. 연계에 따로 적힌 목록이 카드군 목록을 이긴다.
        /// 상태이상을 쓰지 않는 연계가 카드군 목록을 몰래 읽으면 안 된다.
        /// </summary>
        internal List<StatusSpec> StatusesOf(Archetype archetype, ArchetypeCombo combo)
        {
            var types = combo.Statuses ?? (UsesStatus ? archetype.ComboStatuses : null) ?? new List<string>();
            return types.Select(StatusCatalog.Get).Where(s => s != null).ToList();
        }
    }

    /// <summary>연계 한 번의 실행 정보. 발동한 쪽이 누구든 Side가 그 진영이다.</summary>
    internal sealed class ComboContext
    {
        public Archetype Archetype;
        public ArchetypeCombo Combo;
        public ComboAction Action;
        public Card Card;
        public BattleSide Side;
        public BattleSide Foe;

        /// <summary>전장에 있는 다른 연계 대상의 수.</summary>
        public int Allies;

        /// <summary>기본 위력에 등급, 범위, 증가 방식, 연계 개수를 모두 적용한다.</summary>
        public Func<int, int> Scale;

        /// <summary>전장의 연계 대상. 건축물도 들어간다.</summary>
        public IEnumerable<Entity> Members => Side.Board.Where(e => ArchetypeRules.Matches(Archetype, e));

        public List<StatusSpec> Statuses => Action.StatusesOf(Archetype, Combo);

        public ComboContext With(ComboAction action, Func<int, int> scale)
        {
            var copy = (ComboContext)MemberwiseClone();
            copy.Action = action;
            copy.Scale = scale;
            return copy;
        }
    }
}
