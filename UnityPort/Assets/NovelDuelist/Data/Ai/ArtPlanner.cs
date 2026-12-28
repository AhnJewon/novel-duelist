using System;
using System.Collections.Generic;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using NovelDuelist.Core;

namespace NovelDuelist.Data
{
    /// <summary>기획이 끝난 카드의 그림 프롬프트를 짓는다. TIPO가 없으면 정해 둔 태그만으로 짓는다.</summary>
    public sealed class ArtPlanner
    {
        private readonly TipoClient _tipo;
        private readonly Random _random;

        public ArtPlanner(HttpClient http, Random random)
        {
            _tipo = new TipoClient(http);
            _random = random;
        }

        public sealed class Draft
        {
            public string Prompt;
            public string Negative;

            /// <summary>TIPO를 쓰지 못한 까닭. 썼으면 null이다.</summary>
            public string Problem;
        }

        /// <summary>보내도 되는 프롬프트로 만든다. 그림을 그리는 곳은 모두 보내기 직전에 여기를 지난다.</summary>
        /// <param name="removed">플레이버 팩이 걸러 낸 태그.</param>
        /// <exception cref="AiException">보낼 수 없다.</exception>
        public static string Allow(string prompt, ForgeFlavor flavor, out List<string> removed)
        {
            if (string.IsNullOrWhiteSpace(prompt)) throw new AiException("그림 프롬프트가 비어 있습니다.");
            if (flavor.LacksFilter)
                throw new AiException("켜 둔 플레이버 팩에 걸러 낼 낱말 목록이 없어 그림을 그리지 않았습니다. 팩을 고치거나 끄고 다시 해 보세요.");
            string allowed = flavor.Filter(prompt, out removed);
            return allowed.Length > 0 ? allowed : throw new AiException("플레이버 팩이 그림 프롬프트를 모두 걸러 냈습니다. 내용을 바꿔 주세요.");
        }

        public async Task<Draft> Write(ForgedCard forged, string concept, AiSettings settings, ForgeFlavor flavor, CancellationToken cancel)
        {
            var scenery = ArtPrompt.Scenery(forged, flavor, _random);
            var ideas = new TipoClient.TagIdeas { Tags = new List<string>() };
            string problem = null;
            try
            {
                ideas = await _tipo.SuggestTags(settings.TipoUrl, scenery, concept, flavor.TagRating, settings.ArtStyle == ArtStyle.ByTagModel, cancel);
            }
            catch (AiException e)
            {
                problem = e.Message;
            }
            var style = ArtStyle.TagsFor(settings.ArtStyle, settings.Artists, ideas.Artist, NovelAiClient.PrefixesArtists(settings), _random);
            return new Draft
            {
                Prompt = ArtPrompt.Compose(style, scenery, ideas.Tags, flavor),
                Negative = ArtPrompt.NegativeWith(flavor, ideas.Unwanted),
                Problem = problem,
            };
        }
    }
}
