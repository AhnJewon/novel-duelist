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
        private readonly HelperModels _helpers;
        private readonly Random _random;

        public ArtPlanner(HttpClient http, Random random)
        {
            _helpers = new HelperModels(http);
            _random = random;
        }

        public sealed class Draft
        {
            public string Prompt;
            public string Negative;

            /// <summary>TIPO를 쓰지 못한 까닭. 썼으면 null이다.</summary>
            public string Problem;
        }

        public async Task<Draft> Write(ForgedCard forged, string concept, AiSettings settings, ForgeFlavor flavor, CancellationToken cancel)
        {
            var scenery = ArtPrompt.Scenery(forged, flavor, _random);
            var ideas = new HelperModels.TagIdeas { Tags = new List<string>() };
            string problem = null;
            try
            {
                ideas = await _helpers.SuggestTags(settings.HelperUrl, scenery, concept, flavor.TagRating, settings.ArtStyle == ArtStyle.ByTagModel, cancel);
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
