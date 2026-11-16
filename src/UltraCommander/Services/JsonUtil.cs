// UltraCommander — gestor de archivos de doble panel sobre WebDesktop.
// Copyright (c) 2026 Manuel Jhobanny Morillo Ordoñez. Licencia MIT.

using System.Text.Json;
using WebDesktop.Core;

namespace UltraCommander.Services;

internal static class JsonUtil
{
    public static readonly JsonSerializerOptions Options = new(WebWindow.JsonOptions)
    {
        PropertyNameCaseInsensitive = true
    };

    public static T? Parse<T>(string json) where T : class
    {
        if (string.IsNullOrWhiteSpace(json))
            return null;

        try
        {
            return JsonSerializer.Deserialize<T>(json, Options);
        }
        catch
        {
            return null;
        }
    }

    public static string Serialize(object payload) => JsonSerializer.Serialize(payload, Options);
}

public static class AppInfo
{
    public const string Product = "UltraCommander";
    public const string Version = "1.0.0";
    public const string Copyright = "© 2026 Manuel Jhobanny Morillo Ordoñez";
    public const string License = "MIT";
    public const string Framework = "WebDesktop";
    public const string FrameworkCopyright = "© 2026 Manuel Jhobanny Morillo Ordoñez (MIT)";
    public const string Disclaimer =
        "UltraCommander es una aplicación independiente de doble panel construida sobre WebDesktop.";
}
