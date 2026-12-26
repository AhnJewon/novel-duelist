using System.IO;
using Newtonsoft.Json;

namespace NovelDuelist.Data
{
    /// <summary>웹에서 가져온 플레이버 팩 하나를 저장 폴더에 둔다. 게임 파일에는 팩이 들어가지 않는다.</summary>
    public sealed class FlavorStore
    {
        private readonly string _file;

        public FlavorStore(string folder)
        {
            _file = Path.Combine(folder, "flavor.json");
        }

        /// <summary>팩이 없거나 읽을 수 없으면 null이다.</summary>
        public FlavorPack Load()
        {
            if (!File.Exists(_file)) return null;
            try
            {
                return CardJson.Parse<FlavorPack>(File.ReadAllText(_file));
            }
            catch (JsonException)
            {
                // 웹에서 다시 내보내면 되는 파일이라 기본 글로 계속한다.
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
