// UltraCommander — gestor de archivos de doble panel sobre WebDesktop.
// Copyright (c) 2026 Manuel Jhobanny Morillo Ordoñez. Licencia MIT.

using System.Diagnostics;
using WebDesktop.Core;

namespace UltraCommander.Services;

public sealed class AppService
{
    private readonly WebWindow _window;

    public AppService(WebWindow window)
    {
        _window = window;
    }

    public string SetTitle(string json)
    {
        var request = JsonUtil.Parse<TitleRequest>(json);
        if (request == null || string.IsNullOrWhiteSpace(request.Title))
            return Error("Título vacío.");

        _window.Text = request.Title;
        return JsonUtil.Serialize(new { ok = true });
    }

    public string Info(string _)
    {
        return JsonUtil.Serialize(new
        {
            ok = true,
            product = AppInfo.Product,
            version = AppInfo.Version,
            copyright = AppInfo.Copyright,
            license = AppInfo.License,
            framework = AppInfo.Framework,
            frameworkCopyright = AppInfo.FrameworkCopyright,
            dotnet = Environment.Version.ToString(),
            webview = _window.GetBrowserVersion(),
            user = Environment.UserName,
            machine = Environment.MachineName,
            home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile)
        });
    }

    public string Open(string json)
    {
        var request = JsonUtil.Parse<OpenRequest>(json);
        if (request == null || string.IsNullOrWhiteSpace(request.Path))
            return Error("Ruta vacía.");

        try
        {
            if (!File.Exists(request.Path) && !Directory.Exists(request.Path))
                return Error("El elemento no existe.");

            Process.Start(new ProcessStartInfo
            {
                FileName = request.Path,
                UseShellExecute = true
            });

            return JsonUtil.Serialize(new { ok = true });
        }
        catch (Exception ex)
        {
            return Error(ex.Message);
        }
    }

    public string Reveal(string json)
    {
        var request = JsonUtil.Parse<OpenRequest>(json);
        if (request == null || string.IsNullOrWhiteSpace(request.Path))
            return Error("Ruta vacía.");

        try
        {
            var path = request.Path;
            var arguments = Directory.Exists(path)
                ? $"\"{path}\""
                : $"/select,\"{path}\"";

            Process.Start(new ProcessStartInfo
            {
                FileName = "explorer.exe",
                Arguments = arguments,
                UseShellExecute = true
            });

            return JsonUtil.Serialize(new { ok = true });
        }
        catch (Exception ex)
        {
            return Error(ex.Message);
        }
    }

    public string Clipboard(string json)
    {
        var request = JsonUtil.Parse<ClipboardRequest>(json);
        if (request == null)
            return Error("Solicitud inválida.");

        _window.BeginInvoke(new Action(() =>
        {
            try
            {
                if (!string.IsNullOrEmpty(request.Text))
                    System.Windows.Forms.Clipboard.SetText(request.Text);
            }
            catch
            {
            }
        }));

        return JsonUtil.Serialize(new { ok = true });
    }

    public string Run(string json)
    {
        var request = JsonUtil.Parse<RunRequest>(json);
        if (request == null || string.IsNullOrWhiteSpace(request.Program))
            return Error("Programa vacío.");

        try
        {
            var info = new ProcessStartInfo
            {
                FileName = request.Program,
                Arguments = string.Join(' ', request.Args.Select(QuoteArgument)),
                UseShellExecute = true
            };

            if (!string.IsNullOrWhiteSpace(request.WorkingDirectory) && Directory.Exists(request.WorkingDirectory))
                info.WorkingDirectory = request.WorkingDirectory;

            Process.Start(info);
            return JsonUtil.Serialize(new { ok = true });
        }
        catch (Exception ex)
        {
            return Error($"No se pudo iniciar «{request.Program}»: {ex.Message}");
        }
    }

    private static string QuoteArgument(string argument)
    {
        if (string.IsNullOrEmpty(argument))
            return "\"\"";

        return argument.Contains(' ') || argument.Contains('"')
            ? "\"" + argument.Replace("\"", "\\\"") + "\""
            : argument;
    }

    private static string Error(string message) => JsonUtil.Serialize(new { ok = false, error = message });
}
