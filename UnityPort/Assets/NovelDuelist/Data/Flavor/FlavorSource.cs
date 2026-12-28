using System;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace NovelDuelist.Data
{
    /// <summary>웹 게임이 읽는 팩 파일(js/flavor.local.js나 그것이 가리키는 파일)을 웹을 거치지 않고 읽는다.</summary>
    public static class FlavorSource
    {
        private const string PackFile = "pack.js";
        private const int MaxHops = 5;

        private static readonly Regex Elsewhere = new Regex(@"\G\s*\{\s*default\s*\}\s*from\s*(['""])(?<path>[^'""]+)\1");
        private static readonly Regex DefaultObject = new Regex(@"\G\s*default\b");

        // 웹의 local-flavor.js가 유니티로 보내는 항목과 같다. 여기 없는 것(카드군, 키워드 설명 등)은 유니티판이 쓰지 않는다.
        private static readonly string[] Display = { "label", "statusNames", "terms", "uiTerms", "elements", "cardTypes", "rarities", "bosses" };
        private static readonly string[] Rules = { "statusEffects", "statusTweaks", "cycles" };
        private static readonly string[] Image = { "rating", "positive", "negative", "unsafePositive" };

        /// <param name="path">팩 파일이나 팩이 든 폴더</param>
        /// <exception cref="FormatException">팩으로 읽을 수 없다. 메시지는 화면에 그대로 보인다.</exception>
        /// <exception cref="IOException">파일을 읽지 못했다.</exception>
        public static FlavorPack Read(string path)
        {
            if (Directory.Exists(path)) path = Path.Combine(path, PackFile);
            path = Path.GetFullPath(path);
            var pack = Convert(ReadScript(path));
            pack.Source = path;
            return pack;
        }

        /// <summary>실행 파일이 게임 저장소 안에 있으면 그 저장소에 설치한 팩을 찾는다. 없으면 null이다.</summary>
        public static string Find(string startFolder)
        {
            for (var folder = new DirectoryInfo(startFolder); folder != null; folder = folder.Parent)
            {
                string file = Path.Combine(folder.FullName, "js", "flavor.local.js");
                if (File.Exists(file)) return file;
            }
            return null;
        }

        private static JObject ReadScript(string path)
        {
            for (int hop = 0; hop < MaxHops; hop++)
            {
                string text = File.ReadAllText(path);
                int export = JsObjectReader.FindWord(text, "export");
                if (export < 0) break;
                export += "export".Length;
                var elsewhere = Elsewhere.Match(text, export);
                if (!elsewhere.Success)
                {
                    var here = DefaultObject.Match(text, export);
                    if (!here.Success) break;
                    return JsObjectReader.Read(text, here.Index + here.Length);
                }
                path = Path.GetFullPath(Path.Combine(Path.GetDirectoryName(path), elsewhere.Groups["path"].Value));
            }
            throw new FormatException("플레이버 팩 파일이 아닙니다. \"export default { … }\"가 있는 파일을 골라 주세요.");
        }

        private static FlavorPack Convert(JObject script)
        {
            var pack = Pick(script, Display);
            pack["rules"] = Pick(script, Rules);
            var forge = Pick(script["image"], Image);
            var directive = (script["llm"] as JObject)?["conceptDirective"];
            if (directive != null) forge["directive"] = directive;
            if (script["races"] is JObject races)
                forge["races"] = new JObject(races.Properties().Select(r => new JProperty(r.Name, Pick(r.Value, "name", "tags"))));
            pack["forge"] = forge;
            try
            {
                return CardJson.Parse<FlavorPack>(pack.ToString(Formatting.None));
            }
            catch (JsonException e)
            {
                // 원래 메시지에는 팩의 글이 섞여 나온다. 어느 칸인지만 알린다.
                string where = (e as JsonReaderException)?.Path ?? (e as JsonSerializationException)?.Path;
                throw new FormatException($"팩의 값이 칸의 종류와 맞지 않습니다: {where}");
            }
        }

        private static JObject Pick(JToken source, params string[] fields) =>
            new JObject(fields.Where(f => (source as JObject)?[f] != null).Select(f => new JProperty(f, source[f])));
    }
}
