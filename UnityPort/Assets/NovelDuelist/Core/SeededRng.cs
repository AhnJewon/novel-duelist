using System;
using System.Collections.Generic;

namespace NovelDuelist.Core
{
    /// <summary>
    /// 전투 난수 (원본 rng.js의 mulberry32). 같은 시드면 웹 버전과 같은 수열이 나온다.
    /// 전투 로직은 UnityEngine.Random이나 System.Random을 쓰지 않는다. 쓰는 순간 재현과 PvP 동기화가 깨진다.
    /// </summary>
    public sealed class SeededRng
    {
        private uint _state;

        public uint Seed { get; }

        /// <summary>호출 횟수. 두 클라이언트(또는 웹 원본)와 어긋난 지점을 찾을 때 쓴다.</summary>
        public int Calls { get; private set; }

        public SeededRng(uint seed)
        {
            Seed = seed == 0 ? 1u : seed;
            _state = Seed;
        }

        /// <summary>0 이상 1 미만</summary>
        public double Next()
        {
            Calls++;
            unchecked
            {
                _state += 0x6D2B79F5u;
                uint t = (_state ^ (_state >> 15)) * (1u | _state);
                t = (t + (t ^ (t >> 7)) * (61u | t)) ^ t;
                return (t ^ (t >> 14)) / 4294967296.0;
            }
        }

        public int Index(int n) => n <= 0 ? 0 : (int)Math.Floor(Next() * n);

        public bool Chance(double p) => Next() < p;

        public T Pick<T>(IReadOnlyList<T> list) => list[Index(list.Count)];

        /// <summary>Fisher-Yates. 원본 배열은 건드리지 않고 새 목록을 돌려준다.</summary>
        public List<T> Shuffle<T>(IEnumerable<T> source)
        {
            var list = new List<T>(source);
            for (int i = list.Count - 1; i > 0; i--)
            {
                int j = Index(i + 1);
                (list[i], list[j]) = (list[j], list[i]);
            }
            return list;
        }
    }
}
