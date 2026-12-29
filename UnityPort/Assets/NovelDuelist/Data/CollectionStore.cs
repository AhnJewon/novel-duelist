using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using NovelDuelist.Core;
using Newtonsoft.Json;

namespace NovelDuelist.Data
{
    /// <summary>보관함을 디스크에 저장한다. 그림은 크기가 커서 카드마다 따로 둔다. 덱을 한 장 고칠 때마다 다시 쓰지 않기 위해서다.</summary>
    public sealed class CollectionStore
    {
        private const string WebExportPattern = "novel_duelist_unity_*.json";

        private readonly string _file;
        private readonly string _artFolder;
        private readonly string _ledgerFile;

        public CollectionStore(string folder)
        {
            _file = Path.Combine(folder, "collection.json");
            _artFolder = Path.Combine(folder, "art");
            _ledgerFile = Path.Combine(folder, "effect-requests.json");
        }

        /// <summary>저장한 적이 없거나 읽을 수 없으면 null이다.</summary>
        /// <param name="warning">파일이 깨져 있었을 때 화면에 보일 말. 깨진 파일은 덮어쓰지 않고 옆에 남긴다.</param>
        public CollectionSave Load(out string warning)
        {
            warning = null;
            if (!File.Exists(_file)) return null;
            try
            {
                var save = CardJson.Parse<CollectionSave>(File.ReadAllText(_file));
                if (save != null && save.Version <= CollectionSave.CurrentVersion) return save;
            }
            catch (JsonException)
            {
            }
            string aside = $"{_file}.{DateTime.Now:yyyyMMdd-HHmmss}.broken";
            File.Move(_file, aside);
            warning = $"저장 파일을 읽지 못해 기본 카드로 시작합니다. 원래 파일은 {Path.GetFileName(aside)}로 남겨 두었습니다.";
            return null;
        }

        public void Save(CollectionSave save) => Replace(_file, save);

        /// <summary>다 쓴 파일로 바꿔치기한다. 쓰다가 꺼져도 이전 저장이 남는다.</summary>
        private static void Replace(string file, object content)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(file));
            string draft = file + ".tmp";
            File.WriteAllText(draft, CardJson.Write(content));
            if (File.Exists(file)) File.Replace(draft, file, null);
            else File.Move(draft, file);
        }

        // ── 미구현 효과 장부 ─────────────────────────────────────

        /// <summary>적은 것이 없거나 읽을 수 없으면 빈 장부다.</summary>
        public EffectLedger LoadLedger()
        {
            if (!File.Exists(_ledgerFile)) return new EffectLedger();
            try
            {
                return new EffectLedger(CardJson.Parse<Dictionary<string, EffectLedger.Entry>>(File.ReadAllText(_ledgerFile)));
            }
            catch (JsonException)
            {
                // 깨진 장부를 덮어쓰면 그동안 모은 것이 사라진다.
                File.Move(_ledgerFile, $"{_ledgerFile}.{DateTime.Now:yyyyMMdd-HHmmss}.broken");
                return new EffectLedger();
            }
        }

        public void SaveLedger(EffectLedger ledger) => Replace(_ledgerFile, ledger.ToSave());

        /// <summary>AI가 쓰고 싶어 했지만 게임에 없는 효과를 장부에 적는다. 기획이 끝날 때마다 부른다. 카드를 저장하지 않아도 적는다.</summary>
        /// <returns>파일에 쓰지 못했으면 false. 장부는 덤이라 이 때문에 연성을 멈추지 않는다.</returns>
        public bool RecordIdeas(IReadOnlyCollection<EffectIdea> ideas, string cardName)
        {
            if (ideas.Count == 0) return true;
            try
            {
                var ledger = LoadLedger();
                foreach (var idea in ideas) ledger.Record(idea, cardName, DateTime.UtcNow);
                SaveLedger(ledger);
                return true;
            }
            catch (Exception e) when (e is IOException || e is UnauthorizedAccessException)
            {
                return false;
            }
        }

        // ── 그림 ─────────────────────────────────────────────────

        public void SaveArt(string cardId, byte[] jpeg)
        {
            Directory.CreateDirectory(_artFolder);
            File.WriteAllBytes(ArtPath(cardId), jpeg);
        }

        public bool HasArt(string cardId) => File.Exists(ArtPath(cardId));

        /// <summary>그림이 없으면 null이다.</summary>
        public byte[] LoadArt(string cardId)
        {
            string path = ArtPath(cardId);
            return File.Exists(path) ? File.ReadAllBytes(path) : null;
        }

        public void DeleteArt(string cardId)
        {
            if (File.Exists(ArtPath(cardId))) File.Delete(ArtPath(cardId));
        }

        /// <summary>카드 id는 가져온 파일에 적힌 글이라 경로로 그대로 쓰지 않는다.</summary>
        private string ArtPath(string cardId)
        {
            var name = new StringBuilder();
            foreach (char c in cardId)
            {
                bool plain = c < 128 && (char.IsLetterOrDigit(c) || c == '-' || c == '_');
                name.Append(plain ? c.ToString() : $"%{(int)c:x4}");
            }
            return Path.Combine(_artFolder, name + ".jpg");
        }

        // ── 가져오기 ─────────────────────────────────────────────

        /// <summary>폴더에서 가장 최근에 내보낸 웹 카드 파일. 없으면 null이다.</summary>
        public static string FindLatestWebExport(string folder) =>
            Directory.Exists(folder)
                ? Directory.GetFiles(folder, WebExportPattern).OrderByDescending(File.GetLastWriteTimeUtc).FirstOrDefault()
                : null;

        /// <summary>가져온 내용을 보관함에 더하고 바로 저장한다.</summary>
        /// <exception cref="FormatException">그림 데이터가 깨져 있다. 이때 보관함은 바뀌지 않는다.</exception>
        public ImportResult Import(CardCollection collection, WebExport file)
        {
            // 깨진 그림이 섞여 있으면 보관함을 바꾸기 전에 여기서 멈춘다.
            var art = file.Art.ToDictionary(pair => pair.Key, pair => Convert.FromBase64String(pair.Value));
            // 웹 보관함에는 기본 카드도 들어 있다. 고치지 않은 것까지 저장하면 앞으로 바뀌는 기본 카드를 막는다.
            var cards = file.Cards.Where(c => Differs(c, collection.Find(c.Id))).ToList();
            var archetypes = file.Archetypes
                .Where(a => Differs(a, collection.Archetypes.FirstOrDefault(own => own.Id == a.Id))).ToList();
            var result = collection.Import(cards, archetypes, file.Deck);
            foreach (var pair in art)
                if (collection.Find(pair.Key) != null) SaveArt(pair.Key, pair.Value);
            Save(collection.ToSave());
            return result;
        }

        private static bool Differs(object incoming, object own) =>
            own == null || CardJson.Write(incoming) != CardJson.Write(own);
    }
}
