// Opens SocialStrats in its own window. The app is packed inside the exe, unpacked to %LOCALAPPDATA%\SocialStrats,
// and runs only while the window is open. Saved trips live in the browser profile next to it.
using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("SocialStrats")]
[assembly: AssemblyProduct("SocialStrats")]
[assembly: AssemblyVersion("2.0.0.0")]

static class Launcher
{
    const string Address = "http://127.0.0.1:47823/";   // always the same, because saved trips belong to an address

    [STAThread]
    static void Main()
    {
        Process server = null;
        try
        {
            string home = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "SocialStrats");
            if (!Answers())
            {
                server = StartServer(Unpack(home));
                for (int i = 0; !Answers(); i++)
                {
                    if (server.HasExited || i > 100)
                        throw new Exception("SocialStrats needs the ASP.NET Core 10 Runtime (x64). It is free at https://dotnet.microsoft.com/download/dotnet/10.0");
                    Thread.Sleep(150);
                }
            }
            string browser = FindBrowser();
            if (browser == null)
            {
                Process.Start(Address);
                if (server != null) MessageBox.Show("SocialStrats is open in your browser.\n\nPress OK when you are done.", "SocialStrats");
                return;
            }
            Process window = Process.Start(new ProcessStartInfo(browser, "--app=" + Address + " --user-data-dir=\"" + Path.Combine(home, "profile")
                + "\" --window-size=1440,900 --no-first-run --no-default-browser-check") { UseShellExecute = false });
            if (server != null) window.WaitForExit();
        }
        catch (Exception e)
        {
            MessageBox.Show("SocialStrats could not start.\n\n" + e.Message, "SocialStrats", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
        finally
        {
            if (server != null && !server.HasExited) server.Kill();
        }
    }

    /// Each version gets its own folder, named after the build.
    static string Unpack(string home)
    {
        Assembly me = Assembly.GetExecutingAssembly();
        string folder = Path.Combine(home, "app-" + me.ManifestModule.ModuleVersionId.ToString("N").Substring(0, 12));
        if (Directory.Exists(folder)) return folder;
        string fresh = folder + ".new";
        if (Directory.Exists(fresh)) Directory.Delete(fresh, true);
        using (Stream s = me.GetManifestResourceStream("app.zip"))
        using (ZipArchive zip = new ZipArchive(s)) zip.ExtractToDirectory(fresh);
        Directory.Move(fresh, folder);
        return folder;
    }

    static Process StartServer(string folder)
    {
        ProcessStartInfo info = new ProcessStartInfo(Path.Combine(folder, "SocialStrats.exe"), "--urls " + Address)
            { UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = folder };
        return Process.Start(info);
    }

    static bool Answers()
    {
        try
        {
            HttpWebRequest ask = (HttpWebRequest)WebRequest.Create(Address + "logo.svg");
            ask.Timeout = 700; ask.Proxy = null;
            using (HttpWebResponse r = (HttpWebResponse)ask.GetResponse()) return r.StatusCode == HttpStatusCode.OK;
        }
        catch (WebException) { return false; }
    }

    static string FindBrowser()
    {
        string[] roots = { Environment.GetEnvironmentVariable("ProgramFiles(x86)"), Environment.GetEnvironmentVariable("ProgramW6432"),
                           Environment.GetEnvironmentVariable("ProgramFiles"), Environment.GetEnvironmentVariable("LOCALAPPDATA") };
        foreach (string app in new[] { @"Microsoft\Edge\Application\msedge.exe", @"Google\Chrome\Application\chrome.exe" })
            foreach (string root in roots)
                if (!string.IsNullOrEmpty(root) && File.Exists(Path.Combine(root, app))) return Path.Combine(root, app);
        return null;
    }
}
