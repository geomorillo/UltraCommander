// UltraCommander — gestor de archivos de doble panel sobre WebDesktop.
// Copyright (c) 2026 Manuel Jhobanny Morillo Ordoñez. Licencia MIT.

using System.Diagnostics;
using System.Text.Json;

namespace UltraCommander.Services;

/// <summary>
/// Carga addons propios de UltraCommander: cada addon es una carpeta con un
/// <c>addon.json</c> y un módulo ES (<c>addon.js</c>) que se ejecuta en la UI web
/// y usa el puente de WebDesktop.
/// </summary>
public sealed class AddonService
{
    private const int MaxScriptBytes = 512 * 1024;
    private const int MaxAddons = 64;
    private const int MaxButtons = 16;

    public static string BuiltinDirectory => Path.Combine(AppContext.BaseDirectory, "addons");

    public static string UserDirectory => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
        ".ultracommander", "addons");

    public string List(string _)
    {
        try
        {
            var addons = new List<AddonDto>();
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

            // El usuario tiene prioridad sobre los addons incluidos con la aplicación.
            LoadDirectory(UserDirectory, "user", addons, seen);
            LoadDirectory(BuiltinDirectory, "builtin", addons, seen);

            return JsonUtil.Serialize(new
            {
                ok = true,
                apiVersion = "1.0",
                directories = new
                {
                    user = UserDirectory,
                    builtin = BuiltinDirectory
                },
                addons = addons.Take(MaxAddons)
            });
        }
        catch (Exception ex)
        {
            return JsonUtil.Serialize(new { ok = false, error = ex.Message });
        }
    }

    public string OpenFolder(string json)
    {
        var request = JsonUtil.Parse<AddonFolderRequest>(json);
        var scope = string.Equals(request?.Scope, "builtin", StringComparison.OrdinalIgnoreCase)
            ? "builtin"
            : "user";

        try
        {
            var path = scope == "builtin" ? BuiltinDirectory : UserDirectory;
            Directory.CreateDirectory(path);

            Process.Start(new ProcessStartInfo
            {
                FileName = "explorer.exe",
                Arguments = $"\"{path}\"",
                UseShellExecute = true
            });

            return JsonUtil.Serialize(new { ok = true, path });
        }
        catch (Exception ex)
        {
            return JsonUtil.Serialize(new { ok = false, error = ex.Message });
        }
    }

    private static void LoadDirectory(string root, string source, List<AddonDto> addons, HashSet<string> seen)
    {
        if (!Directory.Exists(root))
            return;

        foreach (var directory in Directory.GetDirectories(root))
        {
            if (addons.Count >= MaxAddons)
                return;

            var manifestPath = Path.Combine(directory, "addon.json");
            if (!File.Exists(manifestPath))
                continue;

            var addon = LoadAddon(directory, manifestPath, source);
            if (!seen.Add(addon.Id))
                continue;

            addons.Add(addon);
        }
    }

    private static AddonDto LoadAddon(string directory, string manifestPath, string source)
    {
        var folderName = Path.GetFileName(directory);
        var addon = new AddonDto
        {
            Id = folderName,
            Name = folderName,
            Source = source,
            Directory = directory
        };

        try
        {
            using var document = JsonDocument.Parse(File.ReadAllText(manifestPath));
            var root = document.RootElement;

            string ReadString(string name, string fallback)
            {
                return root.TryGetProperty(name, out var element) && element.ValueKind == JsonValueKind.String
                    ? element.GetString() ?? fallback
                    : fallback;
            }

            addon.Id = ReadString("id", folderName);
            addon.Name = ReadString("name", folderName);
            addon.Version = ReadString("version", "1.0.0");
            addon.Description = ReadString("description", "");
            addon.Author = ReadString("author", "");
            addon.Entry = Path.GetFileName(ReadString("entry", "addon.js"));

            if (root.TryGetProperty("buttons", out var buttons) && buttons.ValueKind == JsonValueKind.Array)
            {
                foreach (var button in buttons.EnumerateArray())
                {
                    if (addon.Buttons.Count >= MaxButtons)
                        break;
                    if (button.ValueKind != JsonValueKind.Object)
                        continue;

                    string ReadButtonString(string name, string fallback) =>
                        button.TryGetProperty(name, out var element) && element.ValueKind == JsonValueKind.String
                            ? element.GetString() ?? fallback
                            : fallback;

                    var id = ReadButtonString("id", "");
                    if (string.IsNullOrWhiteSpace(id))
                        continue;

                    addon.Buttons.Add(new AddonButtonDto
                    {
                        Id = id,
                        Label = ReadButtonString("label", id),
                        Icon = ReadButtonString("icon", "◆"),
                        Title = ReadButtonString("title", ""),
                        Scope = ReadButtonString("scope", "toolbar")
                    });
                }
            }

            var scriptPath = Path.Combine(directory, addon.Entry);
            if (!File.Exists(scriptPath))
            {
                addon.Error = $"Falta el archivo «{addon.Entry}».";
                return addon;
            }

            var info = new FileInfo(scriptPath);
            if (info.Length > MaxScriptBytes)
            {
                addon.Error = "El script del addon supera los 512 KB.";
                return addon;
            }

            addon.Script = File.ReadAllText(scriptPath);
        }
        catch (Exception ex)
        {
            addon.Error = $"addon.json inválido: {ex.Message}";
        }

        return addon;
    }

    public sealed class AddonDto
    {
        public string Id { get; set; } = "";
        public string Name { get; set; } = "";
        public string Version { get; set; } = "1.0.0";
        public string Description { get; set; } = "";
        public string Author { get; set; } = "";
        public string Entry { get; set; } = "addon.js";
        public string Source { get; set; } = "";
        public string Directory { get; set; } = "";
        public string? Script { get; set; }
        public string? Error { get; set; }
        public List<AddonButtonDto> Buttons { get; set; } = new();
    }

    public sealed class AddonButtonDto
    {
        public string Id { get; set; } = "";
        public string Label { get; set; } = "";
        public string Icon { get; set; } = "◆";
        public string Title { get; set; } = "";
        public string Scope { get; set; } = "toolbar";
    }
}
