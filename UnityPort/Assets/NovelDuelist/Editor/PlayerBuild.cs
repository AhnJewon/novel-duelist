using System;
using System.Linq;
using UnityEditor;
using UnityEditor.Build.Reporting;

namespace NovelDuelist.Editor
{
    /// <summary>윈도우 실행 파일을 만든다. 배치 모드에서는 -executeMethod NovelDuelist.Editor.PlayerBuild.BuildWindows로 부른다.</summary>
    public static class PlayerBuild
    {
        private const string OutputPath = "Builds/Windows/NovelDuelist.exe";

        [MenuItem("Novel Duelist/윈도우 빌드")]
        public static void BuildWindows()
        {
            var report = BuildPipeline.BuildPlayer(new BuildPlayerOptions
            {
                scenes = EditorBuildSettings.scenes.Where(s => s.enabled).Select(s => s.path).ToArray(),
                locationPathName = OutputPath,
                target = BuildTarget.StandaloneWindows64,
            });
            if (report.summary.result != BuildResult.Succeeded)
                throw new InvalidOperationException($"빌드 실패: {report.summary.result}, 오류 {report.summary.totalErrors}개");
        }
    }
}
