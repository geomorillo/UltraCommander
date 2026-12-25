// UltraCommander — gestor de archivos de doble panel sobre WebDesktop.
// Copyright (c) 2026 Manuel Jhobanny Morillo Ordoñez. Licencia MIT.

using System.Text.Json;
using WebDesktop.Core;
using UltraCommander.Services;

namespace UltraCommander;

internal static class Program
{
    private const string AppTitle = "UltraCommander 1.0";

    [STAThread]
    private static void Main()
    {
        Application.SetHighDpiMode(HighDpiMode.PerMonitorV2);
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);

        var config = new WebView2Configuration
        {
            AllowDevTools = true,
            AllowContextMenus = false,
            UserDataFolder = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "UltraCommander", "WebView2")
        };

        var debugPort = Environment.GetEnvironmentVariable("UC_REMOTE_DEBUG");
        if (!string.IsNullOrWhiteSpace(debugPort))
            config.AdditionalBrowserArguments = $"--remote-debugging-port={debugPort}";

        var window = new WebWindow(config, AppTitle, 1360, 840);
        var progress = new JsProgressSink(window);

        window.Shown += async (_, _) =>
        {            await window.InitializeAsync();

            var fs = new FileSystemService();
            var operations = new FileOperationService(progress);
            var appService = new AppService(window);
            var openWith = new OpenWithService(window);
            var addons = new AddonService();
            var dragDrop = new DragDropService(window);

            window.Externo.RegisterHandler("fs.list", json => Task.Run(() => fs.List(json)));
            window.Externo.RegisterHandler("fs.drives", json => Task.Run(() => fs.Drives(json)));
            window.Externo.RegisterHandler("fs.specials", json => Task.Run(() => fs.Specials(json)));
            window.Externo.RegisterHandler("fs.resolve", json => Task.Run(() => fs.Resolve(json)));
            window.Externo.RegisterHandler("fs.createFolder", json => Task.Run(() => fs.CreateFolder(json)));
            window.Externo.RegisterHandler("fs.createFile", json => Task.Run(() => fs.CreateFile(json)));
            window.Externo.RegisterHandler("fs.rename", json => Task.Run(() => fs.Rename(json)));
            window.Externo.RegisterHandler("fs.properties", json => Task.Run(() => fs.Properties(json)));
            window.Externo.RegisterHandler("fs.preview", json => Task.Run(() => fs.Preview(json)));
            window.Externo.RegisterHandler("fs.readText", json => Task.Run(() => fs.ReadText(json)));
            window.Externo.RegisterHandler("fs.saveText", json => Task.Run(() => fs.SaveText(json)));
            window.Externo.RegisterHandler("fs.hash", json => fs.HashAsync(json));
            window.Externo.RegisterHandler("fs.search", fs.SearchAsync);
            window.Externo.RegisterHandler("fs.cancelSearch", json => Task.FromResult(fs.CancelSearch(json)));

            window.Externo.RegisterHandler("op.copy", operations.Copy);
            window.Externo.RegisterHandler("op.move", operations.Move);
            window.Externo.RegisterHandler("op.delete", operations.Delete);
            window.Externo.RegisterHandler("op.pack", operations.Pack);
            window.Externo.RegisterHandler("op.unpack", operations.Unpack);
            window.Externo.RegisterHandler("op.cancel", json =>
            {
                var result = operations.Cancel(json);
                fs.CancelSearch(json);
                return Task.FromResult(result);
            });

            window.Externo.RegisterHandler("app.info", json => Task.FromResult(appService.Info(json)));
            window.Externo.RegisterHandler("app.setTitle", json => Task.FromResult(appService.SetTitle(json)));
            window.Externo.RegisterHandler("app.open", json => Task.FromResult(appService.Open(json)));
            window.Externo.RegisterHandler("app.reveal", json => Task.FromResult(appService.Reveal(json)));
            window.Externo.RegisterHandler("app.clipboard", json => Task.FromResult(appService.Clipboard(json)));
            window.Externo.RegisterHandler("app.run", json => Task.FromResult(appService.Run(json)));
            window.Externo.RegisterHandler("app.openWithList", json => Task.FromResult(openWith.List(json)));
            window.Externo.RegisterHandler("app.openWith", json => Task.FromResult(openWith.Open(json)));
            window.Externo.RegisterHandler("app.pickExecutable", json => Task.FromResult(openWith.Pick(json)));

            window.Externo.RegisterHandler("addons.list", json => Task.FromResult(addons.List(json)));
            window.Externo.RegisterHandler("addons.openFolder", json => Task.FromResult(addons.OpenFolder(json)));
            // Debe ejecutarse en el hilo de la interfaz: OLE toma el ratón de la ventana.
            window.Externo.RegisterHandler("dnd.dragOut", json => Task.FromResult(dragDrop.Start(json)));

            var webRoot = Path.Combine(AppContext.BaseDirectory, "wwwroot");
            if (!Directory.Exists(webRoot))
                webRoot = Path.Combine(Environment.CurrentDirectory, "wwwroot");

            window.SetAssetFolder(webRoot);
            await window.NavigateToAsset("index.html");

            // El WebView2 no debe abrir archivos soltados; los paneles los reciben de forma nativa.
            window.AllowExternalDrop = false;
            var externalDrop = new ExternalDropService(window, operations);
            window.FormClosing += (_, _) => externalDrop.Dispose();
        };

        Application.Run(window);
    }
}

/// <summary>
/// Envía actualizaciones de progreso desde C# a la UI web sin bloquear las operaciones.
/// </summary>
public sealed class JsProgressSink : IProgressSink
{
    private readonly WebWindow _window;

    public JsProgressSink(WebWindow window)
    {
        _window = window;
    }

    public void Publish(object payload)
    {
        var json = JsonSerializer.Serialize(payload, JsonUtil.Options);
        if (!_window.IsHandleCreated)
            return;

        try
        {
            _window.BeginInvoke(new Action(async () =>
            {
                try
                {
                    await _window.ExecuteScriptAsync($"window.ucProgress && window.ucProgress({json});");
                }
                catch
                {
                }
            }));
        }
        catch
        {
        }
    }
}
