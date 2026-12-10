// UltraCommander — arrastre nativo de archivos hacia otras ventanas.
// Copyright (c) 2026 Manuel Jhobanny Morillo Ordoñez. Licencia MIT.

using System.Runtime.InteropServices;
using System.Text.Json;
using WebDesktop.Core;

namespace UltraCommander.Services;

/// <summary>
/// Inicia un arrastre nativo de Windows (OLE) con los elementos seleccionados, para que
/// se puedan soltar en el Explorador o en cualquier otra aplicación del escritorio.
/// </summary>
public sealed class DragDropService
{
    private readonly WebWindow _window;

    /// <summary>
    /// Crea el servicio sobre la ventana que actúa como origen del arrastre.
    /// </summary>
    /// <param name="window">Ventana que recibe la captura del ratón.</param>
    public DragDropService(WebWindow window)
    {
        _window = window;
    }

    [DllImport("user32.dll")]
    private static extern bool ReleaseCapture();

    /// <summary>
    /// Arranca el arrastre con las rutas recibidas de la interfaz. Retorna cuando el
    /// usuario suelta, con el efecto que aplicó el destino.
    /// </summary>
    /// <param name="json">JSON con la lista <c>paths</c> de rutas absolutas.</param>
    /// <returns>JSON con <c>dragged</c> y <c>effect</c>.</returns>
    public string Start(string json)
    {
        var paths = ReadPaths(json);
        if (paths.Length == 0)
            return JsonSerializer.Serialize(new { dragged = false, effect = "None" }, JsonUtil.Options);

        var data = new DataObject();
        data.SetData(DataFormats.FileDrop, paths);
        data.SetData(DataFormats.UnicodeText, string.Join("\r\n", paths));

        // La captura del ratón pertenece al WebView; OLE la necesita libre para arrastrar.
        ReleaseCapture();
        var effect = _window.DoDragDrop(data, DragDropEffects.Copy | DragDropEffects.Move);

        return JsonSerializer.Serialize(
            new { dragged = true, effect = effect.ToString() },
            JsonUtil.Options);
    }

    private static string[] ReadPaths(string json)
    {
        if (string.IsNullOrWhiteSpace(json))
            return Array.Empty<string>();

        try
        {
            using var document = JsonDocument.Parse(json);
            if (!document.RootElement.TryGetProperty("paths", out var paths) ||
                paths.ValueKind != JsonValueKind.Array)
            {
                return Array.Empty<string>();
            }

            return paths.EnumerateArray()
                .Select(entry => entry.GetString())
                .Where(path => !string.IsNullOrWhiteSpace(path))
                .Select(path => path!.Trim())
                .Where(path => File.Exists(path) || Directory.Exists(path))
                .ToArray();
        }
        catch (JsonException)
        {
            return Array.Empty<string>();
        }
    }
}
