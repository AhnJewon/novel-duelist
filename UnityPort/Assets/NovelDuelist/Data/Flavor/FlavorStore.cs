using System;
using System.IO;
using Newtonsoft.Json;

namespace NovelDuelist.Data
{
    /// <summary>플레이버 팩 하나를 저장 폴더에 둔다. 게임 파일에는 팩이 들어가지 않는다.</summary>
    public sealed class FlavorStore
    {
        private readonly string _file;

        public FlavorStore(string folder)
        {
            _file = Path.Combine(folder, "flavor.json");
        }

        /// <summary>팩 파일이 그사이 바뀌었으면 바뀐 내용으로 읽는다. 켜고 끈 것은 그대로 둔다. 팩이 없거나 읽을 수 없으면 null이다.</summary>
        /// <param name="warning">팩 파일을 읽지 못해 저장해 둔 내용을 쓴다는 안내. 문제가 없으면 null이다.</param>
        public FlavorPack Load(out string warning)
        {
            warning = null;
            var saved = Load();
            if (saved?.Source == null) return saved;
            try
            {
                var fresh = FlavorSource.Read(saved.Source);
                fresh.Disabled = saved.Disabled;
                Save(fresh);
                return fresh;
            }
            catch (Exception e) when (e is FormatException || e is IOException || e is UnauthorizedAccessException)
            {
                warning = $"플레이버 팩 파일을 읽지 못해 전에 읽은 내용을 씁니다. {e.Message}";
                return saved;
            }
        }

        /// <summary>저장해 둔 그대로 읽는다.</summary>
        public FlavorPack Load()
        {
            if (!File.Exists(_file)) return null;
            try
            {
                return CardJson.Parse<FlavorPack>(File.ReadAllText(_file));
            }
            catch (JsonException)
            {
                // 다시 가져오면 되는 파일이라 기본 글로 계속한다.
                return null;
            }
        }

        public void Save(FlavorPack pack)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(_file));
            File.WriteAllText(_file, CardJson.Write(pack));
        }
    }
}
