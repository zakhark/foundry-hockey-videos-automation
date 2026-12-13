using System;
using System.Diagnostics;
using System.IO;
using System.Threading;
using System.Windows.Forms;

static class Launcher
{
    private const string MutexName = "FoundryHockeyStudioRunning";
    private const string ReopenEventName = "FoundryHockeyStudioOpen";

    [STAThread]
    static void Main()
    {
        try
        {
            string pendingInstaller = null;
            using (EventWaitHandle reopen = new EventWaitHandle(false, EventResetMode.AutoReset, ReopenEventName))
            {
                bool first;
                using (Mutex running = new Mutex(true, MutexName, out first))
                {
                    if (!first)
                    {
                        reopen.Set();
                        return;
                    }
                    pendingInstaller = Run(reopen);
                }
            }

            if (!string.IsNullOrEmpty(pendingInstaller) && File.Exists(pendingInstaller))
            {
                Process.Start(new ProcessStartInfo(
                    pendingInstaller,
                    "/SP- /SILENT /SUPPRESSMSGBOXES /NORESTART /CLOSEAPPLICATIONS /FORCECLOSEAPPLICATIONS"
                ) { UseShellExecute = true });
            }
        }
        catch (Exception ex)
        {
            MessageBox.Show(ex.Message, "Foundry Hockey Studio", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    [System.Runtime.InteropServices.DllImport("user32.dll")]
    private static extern bool DestroyIcon(IntPtr icon);

    private static System.Drawing.Icon PuckIcon()
    {
        using (System.Drawing.Bitmap bitmap = new System.Drawing.Bitmap(32, 32))
        using (System.Drawing.Graphics g = System.Drawing.Graphics.FromImage(bitmap))
        {
            g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
            g.FillEllipse(System.Drawing.Brushes.DeepSkyBlue, 0, 0, 32, 32);
            g.FillEllipse(System.Drawing.Brushes.MidnightBlue, 4, 12, 24, 14);
            g.FillRectangle(System.Drawing.Brushes.MidnightBlue, 4, 12, 24, 7);
            g.FillEllipse(System.Drawing.Brushes.White, 4, 6, 24, 14);
            g.FillEllipse(System.Drawing.Brushes.MidnightBlue, 6, 7, 20, 10);
            IntPtr handle = bitmap.GetHicon();
            try
            {
                return (System.Drawing.Icon)System.Drawing.Icon.FromHandle(handle).Clone();
            }
            finally
            {
                DestroyIcon(handle);
            }
        }
    }

    private static string Run(EventWaitHandle reopen)
    {
        string app = AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
        string localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        string envData = Environment.GetEnvironmentVariable("FOUNDRY_DATA_DIR");
        string data = !string.IsNullOrWhiteSpace(envData)
            ? envData
            : Path.Combine(localAppData, "FoundryHockeyStudio", "data");
        string downloads = Path.Combine(data, "downloads");
        Directory.CreateDirectory(downloads);

        string bundledNode = Path.Combine(app, "node", "node.exe");
        string nodeExe = File.Exists(bundledNode) ? bundledNode : "node.exe";
        string desktopScript = Path.Combine(app, "desktop.mjs");

        ProcessStartInfo info = new ProcessStartInfo(nodeExe, "\"" + desktopScript + "\"");
        info.WorkingDirectory = app;
        info.UseShellExecute = false;
        info.CreateNoWindow = true;
        info.RedirectStandardInput = true;
        info.RedirectStandardOutput = true;
        info.RedirectStandardError = true;
        info.EnvironmentVariables["FOUNDRY_DATA_DIR"] = data;
        info.EnvironmentVariables["FOUNDRY_PACKAGED"] = "1";

        string binDir = Path.Combine(app, "bin");
        string nodeDir = Path.Combine(app, "node");
        string existingPath = Environment.GetEnvironmentVariable("PATH") ?? "";
        info.EnvironmentVariables["PATH"] = binDir + ";" + nodeDir + ";" + existingPath;

        string pendingInstaller = null;

        using (Process server = Process.Start(info))
        {
            string error = null;
            server.ErrorDataReceived += (sender, args) =>
            {
                if (error == null && !string.IsNullOrWhiteSpace(args.Data))
                {
                    error = args.Data;
                }
            };
            server.BeginErrorReadLine();

            string url = null;
            string line;
            while ((line = server.StandardOutput.ReadLine()) != null)
            {
                if (line.StartsWith("READY http://127.0.0.1:"))
                {
                    url = line.Substring(6).Trim();
                    break;
                }
                else if (line.StartsWith("VIDEOS "))
                {
                    string next = line.Substring(7).Trim();
                    if (!string.IsNullOrEmpty(next))
                    {
                        downloads = next;
                    }
                }
            }

            if (url != null)
            {
                string status = "Ready";
                string notice = null;
                Thread drain = new Thread(() =>
                {
                    try
                    {
                        string message;
                        while ((message = server.StandardOutput.ReadLine()) != null)
                        {
                            if (message.StartsWith("STATUS "))
                            {
                                Interlocked.Exchange(ref status, message.Substring(7));
                            }
                            else if (message.StartsWith("NOTICE "))
                            {
                                Interlocked.Exchange(ref notice, message.Substring(7));
                            }
                            else if (message.StartsWith("VIDEOS "))
                            {
                                string next = message.Substring(7).Trim();
                                if (!string.IsNullOrEmpty(next))
                                {
                                    Interlocked.Exchange(ref downloads, next);
                                }
                            }
                            else if (message.StartsWith("UPDATE "))
                            {
                                Interlocked.Exchange(ref pendingInstaller, message.Substring(7).Trim());
                            }
                        }
                    }
                    catch
                    {
                    }
                });
                drain.IsBackground = true;
                drain.Start();

                using (ContextMenuStrip menu = new ContextMenuStrip())
                using (System.Drawing.Icon icon = PuckIcon())
                using (NotifyIcon tray = new NotifyIcon())
                using (System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer())
                {
                    EventHandler open = (sender, args) =>
                    {
                        if (server.HasExited) return;
                        try
                        {
                            Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
                        }
                        catch
                        {
                            MessageBox.Show("Open this address in your browser:\n" + url, "Foundry Hockey Studio");
                        }
                    };

                    ToolStripItem openItem = menu.Items.Add("Open Studio", null, open);
                    openItem.Font = new System.Drawing.Font(openItem.Font, System.Drawing.FontStyle.Bold);
                    menu.Items.Add("Open Videos Folder", null, (sender, args) =>
                    {
                        try
                        {
                            string target = Interlocked.CompareExchange(ref downloads, null, null);
                            Directory.CreateDirectory(target);
                            Process.Start(new ProcessStartInfo(target) { UseShellExecute = true });
                        }
                        catch
                        {
                        }
                    });
                    ToolStripItem label = menu.Items.Add("Ready");
                    label.Enabled = false;
                    menu.Items.Add(new ToolStripSeparator());
                    ToolStripItem exitItem = menu.Items.Add("Quit Studio", null, (sender, args) =>
                    {
                        if (server.HasExited) return;
                        try
                        {
                            server.StandardInput.WriteLine("exit");
                        }
                        catch (IOException)
                        {
                        }
                    });

                    tray.Icon = icon;
                    tray.ContextMenuStrip = menu;
                    tray.DoubleClick += open;
                    tray.Text = "Foundry Hockey Studio";
                    tray.Visible = true;

                    timer.Interval = 400;
                    timer.Tick += (sender, args) =>
                    {
                        if (server.HasExited)
                        {
                            timer.Stop();
                            tray.Visible = false;
                            Application.ExitThread();
                            return;
                        }
                        if (reopen.WaitOne(0))
                        {
                            open(null, EventArgs.Empty);
                        }
                        string note = Interlocked.Exchange(ref notice, null);
                        if (note != null) tray.ShowBalloonTip(5000, "Foundry Hockey Studio", note, ToolTipIcon.Info);
                        string current = Interlocked.CompareExchange(ref status, null, null);
                        bool busy = current.StartsWith("Busy: ");
                        exitItem.Enabled = !busy;
                        exitItem.Text = busy ? "Quit Studio (finish task first)" : "Quit Studio";
                        label.Text = current.Replace("&", "&&");
                        string tip = "Foundry Hockey Studio - " + current;
                        tray.Text = tip.Substring(0, Math.Min(tip.Length, 63));
                    };
                    timer.Start();

                    if (Environment.GetEnvironmentVariable("FOUNDRY_NO_OPEN_BROWSER") != "1")
                    {
                        open(null, EventArgs.Empty);
                    }
                    Application.Run();
                }

                drain.Join();
            }

            server.WaitForExit();
            if (url == null || server.ExitCode != 0)
            {
                string detail = error != null ? ("\n" + error) : "";
                throw new Exception("Foundry Hockey Studio stopped unexpectedly. Please restart it." + detail);
            }
        }

        return Interlocked.CompareExchange(ref pendingInstaller, null, null);
    }
}
