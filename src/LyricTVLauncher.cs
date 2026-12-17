using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Threading;
using System.Windows.Forms;

namespace LyricTVApp
{
    internal static class Program
    {
        private const int DefaultPort = 41937;
        private static string _appDir;
        private static string _profileDir;
        private static Process _serverProc;
        private static Process _browserProc;
        private static bool _ownsServer;
        private static volatile bool _shuttingDown;
        private static NotifyIcon _tray;

        [STAThread]
        private static int Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            _appDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar);
            _profileDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "LyricTV",
                "AppProfile"
            );
            Directory.CreateDirectory(_profileDir);

            bool startFullscreen = false;
            foreach (string a in args)
            {
                if (string.Equals(a, "--fullscreen", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(a, "-fullscreen", StringComparison.OrdinalIgnoreCase))
                {
                    startFullscreen = true;
                }
            }

            bool createdNew;
            using (var mutex = new Mutex(true, @"Local\LyricTV_DesktopApp_SingleInstance", out createdNew))
            {
                if (!createdNew)
                {
                    // App already running: focus/open another app window and exit helper process
                    LaunchAppWindow(startFullscreen);
                    return 0;
                }

                string serverScript = Path.Combine(_appDir, "server.ps1");
                if (!File.Exists(serverScript))
                {
                    MessageBox.Show(
                        "Missing server.ps1 next to LyricTV.exe:\n" + serverScript,
                        "Lyric TV",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Error
                    );
                    return 1;
                }

                if (!IsServerAlive())
                {
                    _serverProc = StartBackendServer(serverScript);
                    _ownsServer = _serverProc != null;

                    bool ready = WaitForServer(18000);
                    if (!ready)
                    {
                        CleanupServer();
                        MessageBox.Show(
                            "Lyric TV background server timed out starting on port " + DefaultPort + ".",
                            "Lyric TV",
                            MessageBoxButtons.OK,
                            MessageBoxIcon.Warning
                        );
                        return 1;
                    }
                }

                SetupTrayIcon();
                _browserProc = LaunchAppWindow(startFullscreen);

                if (_browserProc != null)
                {
                    var watchThread = new Thread(() =>
                    {
                        try
                        {
                            _browserProc.WaitForExit();
                        }
                        catch {}
                        if (!_shuttingDown)
                        {
                            ShutdownAndExit();
                        }
                    });
                    watchThread.IsBackground = true;
                    watchThread.Start();
                }

                Application.Run();
                ShutdownAndExit();
                return 0;
            }
        }

        private static string BaseUrl
        {
            get { return "http://127.0.0.1:" + DefaultPort + "/"; }
        }

        private static bool IsServerAlive()
        {
            try
            {
                var req = (HttpWebRequest)WebRequest.Create(BaseUrl + "api/state");
                req.Timeout = 1000;
                req.Method = "GET";
                using (var resp = (HttpWebResponse)req.GetResponse())
                {
                    return (int)resp.StatusCode == 200;
                }
            }
            catch
            {
                return false;
            }
        }

        private static bool WaitForServer(int timeoutMs)
        {
            var sw = Stopwatch.StartNew();
            while (sw.ElapsedMilliseconds < timeoutMs && !_shuttingDown)
            {
                if (IsServerAlive()) return true;
                if (_serverProc != null && _serverProc.HasExited) return false;
                Thread.Sleep(180);
            }
            return IsServerAlive();
        }

        private static Process StartBackendServer(string serverScript)
        {
            var psi = new ProcessStartInfo
            {
                FileName = "powershell.exe",
                Arguments = string.Format(
                    "-NoProfile -ExecutionPolicy Bypass -File \"{0}\" -Port {1} -NoBrowser",
                    serverScript,
                    DefaultPort
                ),
                WorkingDirectory = _appDir,
                UseShellExecute = false,
                CreateNoWindow = true,
                WindowStyle = ProcessWindowStyle.Hidden
            };
            return Process.Start(psi);
        }

        private static string FindEdgePath()
        {
            string pf86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
            string pf64 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            string[] candidates = new[]
            {
                Path.Combine(pf86, @"Microsoft\Edge\Application\msedge.exe"),
                Path.Combine(pf64, @"Microsoft\Edge\Application\msedge.exe")
            };
            foreach (string c in candidates)
            {
                if (!string.IsNullOrEmpty(c) && File.Exists(c)) return c;
            }
            return null;
        }

        private static Process LaunchAppWindow(bool fullscreen)
        {
            string edge = FindEdgePath();
            if (!string.IsNullOrEmpty(edge))
            {
                string extra = fullscreen ? " --start-fullscreen" : "";
                var psi = new ProcessStartInfo
                {
                    FileName = edge,
                    Arguments = string.Format(
                        "--app=\"{0}\" --user-data-dir=\"{1}\" --window-size=1440,860 --no-first-run --no-default-browser-check --disable-background-mode{2}",
                        BaseUrl,
                        _profileDir,
                        extra
                    ),
                    UseShellExecute = false
                };
                return Process.Start(psi);
            }

            // Fallback to default browser
            Process.Start(new ProcessStartInfo { FileName = BaseUrl, UseShellExecute = true });
            return null;
        }

        private static void SetupTrayIcon()
        {
            Icon appIcon = null;
            try
            {
                appIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            }
            catch {}

            var menu = new ContextMenu();
            menu.MenuItems.Add("Open Lyric TV", (s, e) => LaunchAppWindow(false));
            menu.MenuItems.Add("Open Fullscreen", (s, e) => LaunchAppWindow(true));
            menu.MenuItems.Add("-");
            menu.MenuItems.Add("Restart Backend Server", (s, e) =>
            {
                CleanupServer();
                Thread.Sleep(250);
                string serverScript = Path.Combine(_appDir, "server.ps1");
                _serverProc = StartBackendServer(serverScript);
                _ownsServer = _serverProc != null;
                WaitForServer(15000);
            });
            menu.MenuItems.Add("Exit Lyric TV", (s, e) => ShutdownAndExit());

            _tray = new NotifyIcon
            {
                Text = "Lyric TV",
                Icon = appIcon ?? SystemIcons.Application,
                ContextMenu = menu,
                Visible = true
            };
            _tray.DoubleClick += (s, e) => LaunchAppWindow(false);
        }

        private static void CleanupServer()
        {
            if (!_ownsServer) return;
            try
            {
                var req = (HttpWebRequest)WebRequest.Create(BaseUrl + "api/shutdown");
                req.Method = "POST";
                req.ContentLength = 0;
                req.Timeout = 1500;
                using (req.GetResponse()) {}
            }
            catch {}

            if (_serverProc != null)
            {
                try
                {
                    if (!_serverProc.HasExited && !_serverProc.WaitForExit(1500))
                    {
                        _serverProc.Kill();
                    }
                }
                catch {}
                _serverProc = null;
            }
        }

        private static void ShutdownAndExit()
        {
            if (_shuttingDown) return;
            _shuttingDown = true;

            CleanupServer();

            try
            {
                if (_tray != null)
                {
                    _tray.Visible = false;
                    _tray.Dispose();
                    _tray = null;
                }
            }
            catch {}

            try
            {
                Application.ExitThread();
                Application.Exit();
            }
            catch {}
        }
    }
}
