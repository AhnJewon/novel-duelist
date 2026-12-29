using System;
using System.IO;
using System.Runtime.InteropServices;
using UnityEngine.UIElements;

namespace NovelDuelist.UI
{
    /// <summary>윈도우의 파일 선택 창을 띄운다. 창이 떠 있는 동안 게임은 멈춘다.</summary>
    internal static class FilePicker
    {
        /// <summary>창에 보일 파일의 종류. Patterns는 "*.png;*.jpg"처럼 적는다.</summary>
        public readonly struct Kind
        {
            public readonly string Title, Label, Patterns;

            public Kind(string title, string label, string patterns)
            {
                Title = title;
                Label = label;
                Patterns = patterns;
            }
        }

        /// <summary>종류와 처음 열 폴더(없으면 null)를 받아 고른 파일의 경로를 준다. 취소하면 null이다. 테스트가 바꿔 끼운다.</summary>
        internal static Func<Kind, string, string> Show = ShowSystemDialog;

        internal static void Restore() => Show = ShowSystemDialog;

        /// <param name="near">이 파일이 있는 폴더에서 연다. 경로가 아니거나 비어 있으면 윈도우가 고른 폴더에서 연다.</param>
        public static void Bind(Button button, Kind kind, Func<string> near, Action<string> onPicked, Action<string> onFailed)
        {
            button.clicked += () =>
            {
                string path;
                try
                {
                    path = Show(kind, FolderOf(near()));
                }
                catch (IOException e)
                {
                    onFailed(e.Message);
                    return;
                }
                if (!string.IsNullOrEmpty(path)) onPicked(path);
            };
        }

        /// <summary>키 칸처럼 경로가 아닌 글이 든 칸도 있다.</summary>
        internal static string FolderOf(string path)
        {
            path = (path ?? "").Trim().Trim('"');
            if (path.Length == 0) return null;
            try
            {
                string folder = Directory.Exists(path) ? path : Path.GetDirectoryName(path);
                return Directory.Exists(folder) ? Path.GetFullPath(folder) : null;
            }
            catch (Exception e) when (e is ArgumentException || e is IOException || e is NotSupportedException)
            {
                return null;
            }
        }

#if UNITY_STANDALONE_WIN || UNITY_EDITOR_WIN
        private const int MaxPath = 32768;

        [Flags]
        private enum Options
        {
            HideReadOnly = 0x4,
            // 없으면 게임의 현재 폴더가 고른 파일의 폴더로 바뀐다.
            KeepCurrentFolder = 0x8,
            PathMustExist = 0x800,
            FileMustExist = 0x1000,
            Explorer = 0x80000,
        }

        /// <summary>commdlg.h의 OPENFILENAMEW. 순서와 크기를 바꾸면 창이 열리지 않는다.</summary>
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct OpenFileName
        {
            public int StructSize;
            public IntPtr Owner;
            public IntPtr Instance;
            public IntPtr Filter;
            public IntPtr CustomFilter;
            public int MaxCustomFilter;
            public int FilterIndex;
            public IntPtr File;
            public int MaxFile;
            public IntPtr FileTitle;
            public int MaxFileTitle;
            public string InitialFolder;
            public string Title;
            public Options Flags;
            public short FileOffset;
            public short FileExtension;
            public IntPtr DefaultExtension;
            public IntPtr CustomData;
            public IntPtr Hook;
            public IntPtr TemplateName;
            public IntPtr Reserved;
            public int ReservedNumber;
            public int FlagsEx;
        }

        [DllImport("comdlg32.dll", EntryPoint = "GetOpenFileNameW", CharSet = CharSet.Unicode)]
        private static extern bool GetOpenFileName(ref OpenFileName dialog);

        [DllImport("comdlg32.dll")]
        private static extern int CommDlgExtendedError();

        [DllImport("user32.dll")]
        private static extern IntPtr GetActiveWindow();

        private static string ShowSystemDialog(Kind kind, string folder)
        {
            // 이름과 확장자를 0으로 가르고 0 두 개로 끝낸다.
            char[] filter = $"{kind.Label} ({kind.Patterns})\0{kind.Patterns}\0모든 파일\0*.*\0\0".ToCharArray();
            var filterMemory = Marshal.AllocHGlobal(filter.Length * sizeof(char));
            var file = Marshal.AllocHGlobal(MaxPath * sizeof(char));
            try
            {
                Marshal.Copy(filter, 0, filterMemory, filter.Length);
                Marshal.WriteInt16(file, 0);
                var dialog = new OpenFileName
                {
                    StructSize = Marshal.SizeOf<OpenFileName>(),
                    // 주인이 없으면 창이 전체 화면인 게임 뒤에 숨는다.
                    Owner = GetActiveWindow(),
                    Filter = filterMemory,
                    FilterIndex = 1,
                    File = file,
                    MaxFile = MaxPath,
                    InitialFolder = folder,
                    Title = kind.Title,
                    Flags = Options.Explorer | Options.FileMustExist | Options.PathMustExist | Options.KeepCurrentFolder | Options.HideReadOnly,
                };
                if (GetOpenFileName(ref dialog)) return Marshal.PtrToStringUni(file);
                int error = CommDlgExtendedError();
                if (error != 0) throw new IOException($"파일 선택 창을 열지 못했습니다 (오류 0x{error:X}).");
                return null;
            }
            finally
            {
                Marshal.FreeHGlobal(file);
                Marshal.FreeHGlobal(filterMemory);
            }
        }
#else
        private static string ShowSystemDialog(Kind kind, string folder) =>
            throw new IOException("파일 선택 창은 윈도우에서만 열 수 있습니다.");
#endif
    }
}
