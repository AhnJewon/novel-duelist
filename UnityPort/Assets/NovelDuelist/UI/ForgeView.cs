using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using NovelDuelist.Core;
using NovelDuelist.Data;
using UnityEngine;
using UnityEngine.UIElements;

namespace NovelDuelist.UI
{
    /// <summary>
    /// 카드 연성 화면. AI에게 카드를 기획하게 하고, 그림을 붙여 보관함에 넣는다.
    /// 요금이 들 수 있는 일은 모두 버튼을 눌러야만 일어난다.
    /// </summary>
    internal sealed class ForgeView : IDisposable
    {
        private const string Hint = "어떤 카드를 만들고 싶은지 적고 기획하기를 누르세요. 고르지 않은 것은 AI와 추첨이 정합니다.";

        /// <summary>내 컴퓨터의 큰 모델은 몇 분이 걸리기도 한다.</summary>
        private static readonly TimeSpan Timeout = TimeSpan.FromMinutes(10);

        private readonly CardCollection _collection;
        private readonly CollectionStore _store;
        private readonly HttpClient _http;
        private readonly CardPlanner _planner;
        private readonly ArtPlanner _artPlanner;
        private readonly NovelAiClient _novelAi;
        private readonly AiSettingsPanel _settingsPanel;
        private readonly System.Random _random = new System.Random();
        private readonly CardDetail _detail;

        private readonly TextField _concept;
        private readonly VisualElement _options;
        private readonly TextField _name;
        private readonly TextField _effect;
        private readonly Button _planButton;
        private readonly Button _stopButton;
        private readonly Label _planCost;
        private readonly Label _status;
        private readonly VisualElement _result;
        private readonly VisualElement _cardSlot;
        private readonly Label _notes;
        private readonly TextField _artPrompt;
        private readonly Button _rewriteButton;
        private readonly Button _drawButton;
        private readonly Label _drawCost;
        private readonly Toggle _toDeck;
        private readonly Button _saveButton;

        private Choice<string> _type;
        private Choice<string> _element;
        private Choice<string> _rarity;
        private Choice<int?> _cost;
        private Choice<(Affiliation Kind, Archetype Archetype)> _affiliation;

        private ForgedCard _forged;
        private string _forgedConcept;
        private string _artNegative;
        private byte[] _art;
        private Texture2D _artTexture;
        private CancellationTokenSource _work;

        public ForgeView(VisualElement root, CardCollection collection, CollectionStore store, AiSettingsStore settings,
            HttpMessageHandler handler, Action onClose)
        {
            _collection = collection;
            _store = store;
            _http = handler == null ? new HttpClient() : new HttpClient(handler, disposeHandler: false);
            _http.Timeout = Timeout;
            _planner = new CardPlanner(_http, _random);
            _artPlanner = new ArtPlanner(_http, _random);
            _novelAi = new NovelAiClient(_http);
            _settingsPanel = new AiSettingsPanel(root.Q("settingsPanel"), settings, new LlmClient(_http), ShowCosts);
            _detail = new CardDetail(root.Q("forgeDetail"));
            _concept = root.Q<TextField>("forgeConcept");
            _options = root.Q("forgeOptions");
            _name = root.Q<TextField>("forgeName");
            _effect = root.Q<TextField>("forgeEffect");
            _planButton = root.Q<Button>("planButton");
            _stopButton = root.Q<Button>("stopButton");
            _planCost = root.Q<Label>("forgeCost");
            _status = root.Q<Label>("forgeStatus");
            _result = root.Q("forgeResult");
            _cardSlot = root.Q("forgeCard");
            _notes = root.Q<Label>("forgeNotes");
            _artPrompt = root.Q<TextField>("artPrompt");
            _rewriteButton = root.Q<Button>("rewriteArtButton");
            _drawButton = root.Q<Button>("drawButton");
            _drawCost = root.Q<Label>("drawCost");
            _toDeck = root.Q<Toggle>("forgeToDeck");
            _saveButton = root.Q<Button>("saveForgedButton");

            _name.maxLength = CardNaming.MaxLength;
            _planButton.clicked += () => Run(Plan);
            _rewriteButton.clicked += () => Run(WriteArtPrompt);
            _drawButton.clicked += () => Run(Draw);
            _stopButton.clicked += Stop;
            _saveButton.clicked += Save;
            root.Q<Button>("openSettingsButton").clicked += _settingsPanel.Open;
            root.Q<Button>("closeForgeButton").clicked += () =>
            {
                Stop();
                onClose();
            };
        }

        public void Open()
        {
            _status.text = "";
            _settingsPanel.Close();
            BuildOptions();
            ShowCosts();
            if (_forged == null) _detail.Show(Hint);
        }

        public void Dispose()
        {
            Stop();
            _http.Dispose();
            DropArt();
        }

        // ── 주문 ─────────────────────────────────────────────────

        /// <summary>카드군은 연성하거나 가져올 때마다 늘어나므로 새로 만든다.</summary>
        private void BuildOptions()
        {
            _options.Clear();
            _type = Add(new Choice<string>("종류", CardText.TypeNames));
            _element = Add(new Choice<string>("속성", OrAi(CardText.ElementNames)));
            _rarity = Add(new Choice<string>("등급", OrAi(CardText.RarityNames)));
            _cost = Add(new Choice<int?>("마나", new[] { ((int?)null, "AI가 정함") }
                .Concat(Enumerable.Range(1, RarityRules.All.Max(r => r.MaxCost)).Select(c => ((int?)c, c.ToString()))).ToList()));
            _affiliation = Add(new Choice<(Affiliation, Archetype)>("카드군", new[]
                {
                    ((Affiliation.Auto, (Archetype)null), "AI가 정함"), ((Affiliation.None, null), "소속 없음"), ((Affiliation.New, null), "새 카드군 만들기"),
                }
                .Concat(_collection.Archetypes.Select(a => ((Affiliation.Existing, a), a.Name))).ToList()).With("filter--archetype"));
        }

        private T Add<T>(T choice) where T : VisualElement
        {
            _options.Add(choice.With("filter"));
            return choice;
        }

        private static IReadOnlyList<(string, string)> OrAi(IEnumerable<(string, string)> options) =>
            new[] { ((string)null, "AI가 정함") }.Concat(options).ToList();

        private ForgeRequest ReadRequest() => new ForgeRequest
        {
            Concept = _concept.value,
            CardType = _type.Selected,
            Element = _element.Selected,
            Rarity = _rarity.Selected,
            Cost = _cost.Selected,
            Affiliation = _affiliation.Selected.Kind,
            Archetype = _affiliation.Selected.Archetype,
            Name = _name.value,
            EffectRequest = _effect.value,
            Flavor = CardText.Flavor.ActiveForge,
        };

        private void ShowCosts()
        {
            var target = _settingsPanel.Current.Target();
            _planCost.text = target.Model.Length == 0
                ? $"{target.Provider.Label}에서 쓸 모델을 AI 설정에서 골라 주세요."
                : target.Provider.IsLocal
                ? $"{target.Provider.Label}의 {target.Model} 모델을 씁니다. 요금은 들지 않습니다."
                : $"{target.Provider.Label}의 {target.Model} 모델을 씁니다. 누를 때마다 그 계정에 요금이 청구되고, 어긋난 답이 오면 한 번 더 묻습니다.";
            _drawCost.text = string.IsNullOrWhiteSpace(_settingsPanel.Current.NovelAiKey)
                ? "그림을 그리려면 AI 설정에 NovelAI 키를 넣어 주세요. 그림 없이도 저장할 수 있습니다."
                : $"{ArtSizes.Get(_settingsPanel.Current.ArtSize).Label}. Opus 구독이면 크레딧이 들지 않는 크기이고, 다른 구독은 누를 때마다 크레딧이 듭니다.";
        }

        // ── AI에게 시키기 ────────────────────────────────────────

        /// <summary>한 번에 하나만 시킨다. 끝나거나 멈추면 버튼을 되돌린다.</summary>
        private async void Run(Func<CancellationToken, Task> job)
        {
            if (_work != null) return;
            var work = _work = new CancellationTokenSource();
            SetBusy(true);
            try
            {
                await job(work.Token);
            }
            catch (OperationCanceledException)
            {
                _status.text = "멈췄습니다.";
            }
            catch (AiException e)
            {
                _status.text = e.Message;
            }
            catch (Exception e)
            {
                // async void에서 새어 나간 예외는 화면에 아무 흔적도 남기지 않는다.
                Debug.LogException(e);
                _status.text = "예상하지 못한 문제가 생겼습니다. 다시 해 보세요.";
            }
            finally
            {
                _work = null;
                work.Dispose();
                SetBusy(false);
            }
        }

        private void Stop() => _work?.Cancel();

        private void SetBusy(bool busy)
        {
            _planButton.SetEnabled(!busy);
            _rewriteButton.SetEnabled(!busy);
            _drawButton.SetEnabled(!busy);
            _saveButton.SetEnabled(!busy);
            _stopButton.EnableInClassList("hidden", !busy);
        }

        private async Task Plan(CancellationToken cancel)
        {
            string concept = _concept.value;
            var forged = await _planner.Forge(ReadRequest(), _settingsPanel.Current, _collection.Archetypes, text => _status.text = text, cancel);
            cancel.ThrowIfCancellationRequested();
            DropArt();
            _forged = forged;
            _forgedConcept = concept;
            _artPrompt.value = "";
            _artNegative = null;
            _cardSlot.Clear();
            _cardSlot.Add(new CardView(forged.Card, forged.Archetype));
            _notes.text = Describe(forged);
            _result.RemoveFromClassList("hidden");
            ShowDetail();
            await WriteArtPrompt(cancel);
            _status.text = "기획이 끝났습니다. 마음에 들면 저장하고, 아니면 다시 기획하세요. " + _status.text;
        }

        private async Task WriteArtPrompt(CancellationToken cancel)
        {
            _status.text = "그림 프롬프트를 만들고 있습니다…";
            var draft = await _artPlanner.Write(_forged, _forgedConcept, _settingsPanel.Current, CardText.Flavor.ActiveForge, cancel);
            cancel.ThrowIfCancellationRequested();
            _artPrompt.value = draft.Prompt;
            _artNegative = draft.Negative;
            _status.text = draft.Problem == null
                ? "TIPO가 그림 태그를 더했습니다."
                : $"TIPO 없이 정해 둔 태그로 그림 프롬프트를 만들었습니다. ({draft.Problem})";
        }

        private static string Describe(ForgedCard forged)
        {
            var lines = new List<string>();
            if (forged.IsNewArchetype) lines.Add($"새 카드군 [{forged.Archetype.Name}]\n{forged.Archetype.Concept}");
            if (forged.Notes.Count > 0) lines.Add("규칙에 맞추며 바꾼 것\n" + string.Join("\n", forged.Notes.Distinct().Select(n => "· " + CardText.Flavor.Text(n))));
            return lines.Count > 0 ? string.Join("\n\n", lines) : "AI의 기획을 그대로 썼습니다.";
        }

        private async Task Draw(CancellationToken cancel)
        {
            if (string.IsNullOrWhiteSpace(_artPrompt.value)) throw new AiException("그림 프롬프트가 비어 있습니다.");
            var flavor = CardText.Flavor.ActiveForge;
            if (flavor.LacksFilter)
                throw new AiException("켜 둔 플레이버 팩에 걸러 낼 낱말 목록이 없어 그림을 그리지 않았습니다. 팩을 고치거나 끄고 다시 해 보세요.");
            string prompt = flavor.Filter(_artPrompt.value, out var removed);
            if (prompt.Length == 0) throw new AiException("플레이버 팩이 그림 프롬프트를 모두 걸러 냈습니다. 내용을 바꿔 주세요.");
            // 칸에는 늘 실제로 보낸 글이 남는다.
            _artPrompt.value = prompt;
            _status.text = "NovelAI가 그림을 그리고 있습니다…";
            byte[] png = await _novelAi.Draw(_settingsPanel.Current, prompt, _artNegative ?? ArtPrompt.NegativeWith(flavor), _random.Next(), cancel);
            cancel.ThrowIfCancellationRequested();
            byte[] jpeg = CardArt.Shrink(png) ?? throw new AiException("NovelAI가 보낸 그림을 읽지 못했습니다.");
            DropArt();
            _art = jpeg;
            _artTexture = CardArt.Load(jpeg);
            _status.text = "그림을 붙였습니다. 다시 누르면 새로 그립니다."
                + (removed.Count > 0 ? $" 팩이 걸러 낸 태그: {string.Join(", ", removed)}" : "");
            ShowDetail();
        }

        private void ShowDetail() => _detail.Show(_forged.Card, _forged.Archetype, _artTexture);

        /// <summary>텍스처는 가비지 컬렉션이 치우지 않는다.</summary>
        private void DropArt()
        {
            _art = null;
            if (_artTexture != null) UnityEngine.Object.Destroy(_artTexture);
            _artTexture = null;
        }

        // ── 저장 ─────────────────────────────────────────────────

        private void Save()
        {
            var card = _forged.Card;
            var archetypes = _forged.IsNewArchetype ? new[] { _forged.Archetype } : new Archetype[0];
            _collection.Import(new[] { card }, archetypes, new string[0]);
            string deck = "";
            if (_toDeck.value) deck = _collection.AddToDeck(card) ? " 출전 덱에도 넣었습니다." : " " + _collection.CanAddToDeck(card).Reason;
            try
            {
                if (_art != null) _store.SaveArt(card.Id, _art);
                _store.Save(_collection.ToSave());
                _status.text = $"[{card.Name}] 보관함에 저장했습니다.{deck}";
            }
            catch (Exception e) when (e is IOException || e is UnauthorizedAccessException)
            {
                _status.text = $"보관함에는 넣었지만 파일로 저장하지 못했습니다: {e.Message}";
            }
            _forged = null;
            DropArt();
            _result.AddToClassList("hidden");
            _detail.Show(Hint);
            BuildOptions();
        }
    }

    /// <summary>카드 그림 파일을 다룬다.</summary>
    internal static class CardArt
    {
        private const int MaxSize = 640;
        private const int JpegQuality = 88;

        public static Texture2D Load(byte[] file)
        {
            var texture = new Texture2D(2, 2);
            if (texture.LoadImage(file, markNonReadable: true)) return texture;
            UnityEngine.Object.Destroy(texture);
            return null;
        }

        /// <summary>보관함에 둘 크기로 줄여 JPEG로 바꾼다. 읽을 수 없는 파일이면 null이다.</summary>
        public static byte[] Shrink(byte[] file)
        {
            var source = Load(file);
            if (source == null) return null;
            float scale = Mathf.Min(1f, MaxSize / (float)Mathf.Max(source.width, source.height));
            int width = Mathf.RoundToInt(source.width * scale);
            int height = Mathf.RoundToInt(source.height * scale);

            var canvas = RenderTexture.GetTemporary(width, height, 0, RenderTextureFormat.ARGB32, RenderTextureReadWrite.sRGB);
            var previous = RenderTexture.active;
            var small = new Texture2D(width, height, TextureFormat.RGB24, false);
            try
            {
                Graphics.Blit(source, canvas);
                RenderTexture.active = canvas;
                small.ReadPixels(new Rect(0, 0, width, height), 0, 0);
                return small.EncodeToJPG(JpegQuality);
            }
            finally
            {
                RenderTexture.active = previous;
                RenderTexture.ReleaseTemporary(canvas);
                UnityEngine.Object.Destroy(source);
                UnityEngine.Object.Destroy(small);
            }
        }
    }
}
