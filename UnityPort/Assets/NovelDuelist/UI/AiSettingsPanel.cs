using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using NovelDuelist.Core;
using NovelDuelist.Data;
using UnityEngine;
using UnityEngine.UIElements;

namespace NovelDuelist.UI
{
    /// <summary>AI 제공자와 키를 적는 창. 저장을 누르기 전에는 아무것도 바뀌지 않는다.</summary>
    internal sealed class AiSettingsPanel
    {
        private const string Warning = "키는 이 컴퓨터의 게임 저장 폴더에 암호 없이 저장되고, 해당 서비스로 요청할 때만 보냅니다. "
            + "저장 폴더를 남에게 줄 때는 ai-settings.json을 빼 주세요.";

        private readonly VisualElement _root;
        private readonly AiSettingsStore _store;
        private readonly LlmClient _llm;
        private readonly Action _onSaved;
        private readonly VisualElement _llmOptions;
        private readonly VisualElement _artOptions;
        private readonly TextField _key;
        private readonly TextField _model;
        private readonly TextField _url;
        private readonly TextField _novelAiKey;
        private readonly TextField _novelAiModel;
        private readonly TextField _artists;
        private readonly TextField _tipoUrl;
        private readonly Button _listButton;
        private readonly Button _browseKeyButton;
        private readonly Label _message;
        private Choice<string> _provider;
        private Choice<string> _artSize;
        private Choice<string> _artStyle;
        private DropdownField _models;
        private AiSettings _draft;

        /// <summary>저장된 설정.</summary>
        public AiSettings Current { get; private set; }

        public AiSettingsPanel(VisualElement root, AiSettingsStore store, LlmClient llm, Action onSaved)
        {
            _root = root;
            _store = store;
            _llm = llm;
            _onSaved = onSaved;
            Current = store.Load();
            _llmOptions = root.Q("llmOptions");
            _artOptions = root.Q("artOptions");
            _key = root.Q<TextField>("llmKey");
            _model = root.Q<TextField>("llmModel");
            _url = root.Q<TextField>("llmUrl");
            _novelAiKey = root.Q<TextField>("novelAiKey");
            _novelAiModel = root.Q<TextField>("novelAiModel");
            _artists = root.Q<TextField>("artists");
            _tipoUrl = root.Q<TextField>("tipoUrl");
            _listButton = root.Q<Button>("listModelsButton");
            _message = root.Q<Label>("settingsMessage");
            _browseKeyButton = root.Q<Button>("browseKeyButton");
            FilePicker.Bind(_browseKeyButton, new FilePicker.Kind("서비스 계정 JSON 고르기", "서비스 계정 JSON", "*.json"), () => _key.value, path =>
            {
                _key.value = path;
                // 키 칸은 글자를 가리므로 무엇을 골랐는지 따로 알린다.
                ShowMessage($"{Path.GetFileName(path)}을 골랐습니다. 저장을 누르면 이 파일의 경로만 설정에 남습니다.");
            }, ShowError);
            _key.isPasswordField = _novelAiKey.isPasswordField = true;
            root.Q<Label>("settingsWarning").text = Warning;

            _listButton.clicked += ListModels;
            root.Q<Button>("saveSettingsButton").clicked += Save;
            root.Q<Button>("cancelSettingsButton").clicked += Close;
        }

        public void Open()
        {
            _draft = Current.Clone();
            ShowMessage("");
            _llmOptions.Clear();
            _provider = new Choice<string>("제공자", LlmProvider.All.Select(p => (p.Key, p.Label)).ToList()).With("filter", "filter--archetype");
            _provider.Select(_draft.Provider);
            _provider.RegisterValueChangedCallback(_ =>
            {
                ReadAccount();
                _draft.Provider = _provider.Selected;
                ShowAccount();
            });
            _llmOptions.Add(_provider);
            _artOptions.Clear();
            _artSize = new Choice<string>("크기", ArtSizes.All.Select(s => (s.Key, s.Label)).ToList()).With("filter", "filter--archetype");
            _artSize.Select(_draft.ArtSize);
            _artOptions.Add(_artSize);
            _artStyle = new Choice<string>("그림체", ArtStyle.Choices).With("filter", "filter--archetype");
            _artStyle.Select(_draft.ArtStyle);
            _artStyle.RegisterValueChangedCallback(_ => ShowArtists());
            _artOptions.Add(_artStyle);
            _artists.value = _draft.Artists ?? "";
            _tipoUrl.value = _draft.TipoUrl ?? TipoClient.DefaultUrl;
            ShowArtists();
            _novelAiKey.value = _draft.NovelAiKey ?? "";
            _novelAiModel.value = _draft.NovelAiModel ?? "";
            ShowAccount();
            _root.RemoveFromClassList("hidden");
        }

        public void Close() => _root.AddToClassList("hidden");

        private void ShowArtists() => _artists.EnableInClassList("hidden", _artStyle.Selected != ArtStyle.ByName);

        private void ShowAccount()
        {
            var target = _draft.Target();
            _key.value = target.ApiKey ?? "";
            _key.label = target.Provider.KeyHint == null ? "API 키" : $"API 키 ({target.Provider.KeyHint})";
            _key.EnableInClassList("hidden", target.Provider.KeyHint == null);
            _browseKeyButton.EnableInClassList("hidden", target.Provider.Key != LlmProvider.Vertex);
            _model.value = target.Model;
            _url.value = target.Url;
            ShowMessage(target.Provider.Setup ?? "");
            ShowModels(null);
        }

        private void ReadAccount()
        {
            var provider = LlmProvider.Get(_draft.Provider);
            var account = _draft.Account;
            account.ApiKey = _key.value.Trim();
            // 기본값을 저장해 두면 게임이 기본 모델을 바꿔도 따라오지 못한다.
            account.Model = _model.value.Trim() == provider.Model ? null : _model.value.Trim();
            account.Url = _url.value.Trim().TrimEnd('/') == provider.Url ? null : _url.value.Trim();
        }

        /// <summary>목록을 묻는 데는 요금이 들지 않는다. 그래도 누를 때만 묻는다.</summary>
        private async void ListModels()
        {
            ReadAccount();
            string asked = _draft.Provider;
            ShowMessage("모델을 불러오고 있습니다…");
            _listButton.SetEnabled(false);
            try
            {
                var models = await _llm.ListModels(_draft.Target(), CancellationToken.None);
                if (asked != _draft.Provider) return;
                if (models.Count > 0) ShowMessage($"모델 {models.Count}개를 찾았습니다. 위에서 고르세요.");
                else ShowError("쓸 수 있는 모델이 없습니다.");
                ShowModels(models);
            }
            catch (AiException e)
            {
                ShowError(e.Message);
            }
            catch (Exception e)
            {
                Debug.LogException(e);
                ShowError("모델을 불러오지 못했습니다.");
            }
            finally
            {
                _listButton.SetEnabled(true);
            }
        }

        private void ShowMessage(string text)
        {
            _message.text = text;
            _message.RemoveFromClassList("import__error");
        }

        private void ShowError(string text)
        {
            _message.text = text;
            _message.AddToClassList("import__error");
        }

        private void ShowModels(List<string> models)
        {
            _models?.RemoveFromHierarchy();
            _models = null;
            if (models == null || models.Count == 0) return;
            if (_model.value.Length == 0) _model.value = models[0];
            // 지금 쓰는 모델이 목록에 없어도 말없이 바꾸지 않는다.
            if (!models.Contains(_model.value)) models.Insert(0, _model.value);
            _models = new DropdownField("모델", models, models.IndexOf(_model.value)).With("filter", "filter--model");
            _models.RegisterValueChangedCallback(evt => _model.value = evt.newValue);
            _llmOptions.Add(_models);
        }

        private void Save()
        {
            ReadAccount();
            _draft.NovelAiKey = _novelAiKey.value.Trim();
            _draft.NovelAiModel = _novelAiModel.value.Trim();
            _draft.ArtSize = _artSize.Selected;
            _draft.ArtStyle = _artStyle.Selected;
            _draft.Artists = _artists.value.Trim();
            string tipo = _tipoUrl.value.Trim().TrimEnd('/');
            _draft.TipoUrl = tipo.Length == 0 || tipo == TipoClient.DefaultUrl ? null : tipo;
            Current = _draft;
            try
            {
                _store.Save(Current);
                Close();
            }
            catch (Exception e) when (e is IOException || e is UnauthorizedAccessException)
            {
                ShowError($"파일로 저장하지 못해 이번에 켜 둔 동안만 씁니다: {e.Message}");
            }
            _onSaved();
        }

        /// <summary>카드팩 화면에서 고른 그림 등급을 같은 설정 객체에 저장한다. 저장 실패는 호출한 쪽이 알린다.</summary>
        public string SavePackArtRarities(List<string> rarities)
        {
            Current.PackArtRarities = rarities == null || rarities.Count == RarityRules.All.Length ? null : new List<string>(rarities);
            try
            {
                _store.Save(Current);
                return null;
            }
            catch (Exception e) when (e is IOException || e is UnauthorizedAccessException)
            {
                return e.Message;
            }
            finally
            {
                _onSaved();
            }
        }
    }
}
