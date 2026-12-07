// UltraCommander — gestor de archivos de doble panel sobre WebDesktop.
// Copyright (c) 2026 Manuel Jhobanny Morillo Ordoñez. Licencia MIT.

using System.Diagnostics;
using Microsoft.Win32;
using WebDesktop.Core;

namespace UltraCommander.Services;

/// <summary>
/// Descubre los programas registrados en Windows para abrir un tipo de archivo,
/// lanza cualquiera de ellos y permite escoger un ejecutable manualmente.
/// </summary>
public sealed class OpenWithService
{
    private const string AppPathsKey = @"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths";
    private const string FileExtsKey = @"Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts";

    // Marcadores que Windows usa en las plantillas de comando registradas.
    private static readonly string[] FilePlaceholders = ["%1", "%L", "%l", "%*"];

    private readonly WebWindow _window;

    public OpenWithService(WebWindow window)
    {
        _window = window;
    }

    public string List(string json)
    {
        var request = JsonUtil.Parse<PathRequest>(json);
        if (request == null || string.IsNullOrWhiteSpace(request.Path))
            return Error("Ruta vacía.");

        if (!File.Exists(request.Path))
            return Error("El archivo no existe.");

        try
        {
            return JsonUtil.Serialize(new { ok = true, apps = Discover(request.Path) });
        }
        catch (Exception ex)
        {
            return Error($"No se pudo leer la lista de programas: {ex.Message}");
        }
    }

    public string Open(string json)
    {
        var request = JsonUtil.Parse<OpenWithRequest>(json);
        if (request == null || string.IsNullOrWhiteSpace(request.Path))
            return Error("Ruta vacía.");
        if (string.IsNullOrWhiteSpace(request.Program))
            return Error("No se ha indicado ningún programa.");
        if (!File.Exists(request.Path))
            return Error("El archivo no existe.");

        try
        {
            Process.Start(new ProcessStartInfo
            {
                FileName = request.Program,
                Arguments = BuildArguments(request.Args, request.Path),
                UseShellExecute = true
            });

            return JsonUtil.Serialize(new { ok = true });
        }
        catch (Exception ex)
        {
            return Error($"No se pudo abrir «{Path.GetFileName(request.Program)}»: {ex.Message}");
        }
    }

    public string Pick(string _)
    {
        string? selected = null;

        void ShowDialog()
        {
            using var dialog = new OpenFileDialog
            {
                Title = "Elegir un programa",
                Filter = "Programas (*.exe)|*.exe|Todos los archivos (*.*)|*.*",
                CheckFileExists = true,
                Multiselect = false
            };

            var programFiles = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            if (!string.IsNullOrEmpty(programFiles) && Directory.Exists(programFiles))
                dialog.InitialDirectory = programFiles;

            if (dialog.ShowDialog(_window) == DialogResult.OK)
                selected = dialog.FileName;
        }

        try
        {
            if (_window.IsHandleCreated && _window.InvokeRequired)
                _window.Invoke((Action)ShowDialog);
            else
                ShowDialog();

            return JsonUtil.Serialize(new { ok = true, canceled = selected == null, path = selected });
        }
        catch (Exception ex)
        {
            return Error(ex.Message);
        }
    }

    /* ------------------------------------------------------------------ Descubrimiento */

    private static List<OpenWithApp> Discover(string filePath)
    {
        var apps = new List<OpenWithApp>();
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var extension = Path.GetExtension(filePath).ToLowerInvariant();

        if (string.IsNullOrEmpty(extension))
            return apps;

        // 1. Aplicación predeterminada y programas recomendados para la extensión.
        foreach (var progId in ProgIdsFor(extension))
            AddFromProgId(apps, seen, progId);

        // 2. Programas que el usuario ya ha usado con esta extensión ("Abrir con" de Windows).
        foreach (var exe in RecentExecutables(extension))
            AddFromExecutable(apps, seen, exe);

        // 3. Aplicaciones registradas que declaran ser compatibles con la extensión.
        foreach (var (exeName, command) in RegisteredApplications(extension))
        {
            var name = ReadString(Registry.ClassesRoot, $@"Applications\{exeName}", "FriendlyAppName")
                ?? ReadString(Registry.ClassesRoot, $@"Applications\{exeName}\Application", "ApplicationName");

            AddFromCommand(apps, seen, command, name);
        }

        return apps;
    }

    private static IEnumerable<string> ProgIdsFor(string extension)
    {
        var progIds = new List<string>();
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        void Add(string? progId)
        {
            if (string.IsNullOrWhiteSpace(progId)) return;
            if (progId.StartsWith('@')) return; // Referencia a recurso, no a un ProgID.
            if (seen.Add(progId)) progIds.Add(progId.Trim());
        }

        using (var extensionKey = Registry.ClassesRoot.OpenSubKey(extension))
        {
            if (extensionKey != null)
            {
                Add(extensionKey.GetValue(null) as string);

                using var openWith = extensionKey.OpenSubKey("OpenWithProgids");
                if (openWith != null)
                    foreach (var name in openWith.GetValueNames())
                        Add(name);
            }
        }

        using (var userOpenWith = Registry.CurrentUser.OpenSubKey($@"{FileExtsKey}\{extension}\OpenWithProgids"))
        {
            if (userOpenWith != null)
                foreach (var name in userOpenWith.GetValueNames())
                    Add(name);
        }

        return progIds;
    }

    private static IEnumerable<string> RecentExecutables(string extension)
    {
        using var key = Registry.CurrentUser.OpenSubKey($@"{FileExtsKey}\{extension}\OpenWithList");
        if (key == null) yield break;

        var names = new List<string>();
        var order = key.GetValue("MRUList") as string ?? "";

        foreach (var letter in order)
        {
            if (key.GetValue(letter.ToString()) is string name && !string.IsNullOrWhiteSpace(name))
                names.Add(name);
        }

        foreach (var valueName in key.GetValueNames())
        {
            if (valueName.Equals("MRUList", StringComparison.OrdinalIgnoreCase)) continue;
            if (key.GetValue(valueName) is string name && !string.IsNullOrWhiteSpace(name))
                names.Add(name);
        }

        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var name in names)
        {
            if (seen.Add(name))
                yield return name;
        }
    }

    private static IEnumerable<(string ExeName, string Command)> RegisteredApplications(string extension)
    {
        var results = new List<(string, string)>();

        using var applications = Registry.ClassesRoot.OpenSubKey("Applications");
        if (applications == null) return results;

        foreach (var exeName in applications.GetSubKeyNames())
        {
            using var appKey = applications.OpenSubKey(exeName);
            if (appKey == null) continue;

            using var supported = appKey.OpenSubKey("SupportedTypes");
            if (supported == null) continue;
            if (!supported.GetValueNames().Any(name => name.Equals(extension, StringComparison.OrdinalIgnoreCase)))
                continue;

            using var commandKey = appKey.OpenSubKey(@"shell\open\command");
            if (commandKey?.GetValue(null) is string command && !string.IsNullOrWhiteSpace(command))
                results.Add((exeName, command));
        }

        return results;
    }

    private static void AddFromProgId(List<OpenWithApp> apps, HashSet<string> seen, string progId)
    {
        using var commandKey = Registry.ClassesRoot.OpenSubKey($@"{progId}\shell\open\command");
        if (commandKey?.GetValue(null) is not string command || string.IsNullOrWhiteSpace(command))
            return;

        var name = ReadString(Registry.ClassesRoot, $@"{progId}\Application", "ApplicationName")
            ?? ReadString(Registry.ClassesRoot, $@"{progId}\Application", "FriendlyAppName")
            ?? ReadString(Registry.ClassesRoot, progId, "FriendlyAppName");

        AddFromCommand(apps, seen, command, name);
    }

    private static void AddFromCommand(List<OpenWithApp> apps, HashSet<string> seen, string command, string? name)
    {
        var parsed = ParseCommand(command);
        if (parsed == null) return;

        var exe = ResolveExecutable(parsed.Value.Exe);
        if (exe == null) return;

        TryAdd(apps, seen, CleanName(name) ?? DescribeExecutable(exe), exe, parsed.Value.Args);
    }

    private static void AddFromExecutable(List<OpenWithApp> apps, HashSet<string> seen, string executable)
    {
        var exe = ResolveExecutable(executable);
        if (exe == null) return;

        TryAdd(apps, seen, DescribeExecutable(exe), exe, "");
    }

    /// <summary>
    /// Añade un programa evitando repetir la misma ruta y el mismo nombre con el
    /// mismo ejecutable (por ejemplo, un lanzador y su binario real).
    /// </summary>
    private static void TryAdd(List<OpenWithApp> apps, HashSet<string> seen, string name, string exe, string args)
    {
        var fileName = Path.GetFileName(exe).ToLowerInvariant();

        if (!seen.Add($"path:{exe.ToLowerInvariant()}")) return;
        if (!seen.Add($"name:{name.ToLowerInvariant()}|{fileName}")) return;

        apps.Add(new OpenWithApp(name, exe, args));
    }

    /* ------------------------------------------------------------------ Resolución */

    /// <summary>
    /// Convierte un nombre de ejecutable ("code.exe") en una ruta existente.
    /// Devuelve <c>null</c> cuando el programa ya no está instalado, para no
    /// ofrecer entradas fantasma como las que deja Windows en el registro.
    /// </summary>
    private static string? ResolveExecutable(string value)
    {
        var exe = Environment.ExpandEnvironmentVariables(value.Trim().Trim('"'));
        if (string.IsNullOrWhiteSpace(exe)) return null;

        if (exe.IndexOfAny(['\\', '/']) >= 0)
            return File.Exists(exe) ? exe : null;

        foreach (var hive in new[] { Registry.LocalMachine, Registry.CurrentUser })
        {
            using var key = hive.OpenSubKey($@"{AppPathsKey}\{exe}");
            if (key?.GetValue(null) is not string registered || string.IsNullOrWhiteSpace(registered))
                continue;

            var path = Environment.ExpandEnvironmentVariables(registered.Trim().Trim('"'));
            if (File.Exists(path)) return path;
        }

        var candidates = new List<string?>
        {
            Environment.SystemDirectory,
            Environment.GetFolderPath(Environment.SpecialFolder.Windows),
            Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
            Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86)
        };
        candidates.AddRange((Environment.GetEnvironmentVariable("PATH") ?? "").Split(';'));

        foreach (var folder in candidates)
        {
            if (string.IsNullOrWhiteSpace(folder)) continue;

            var candidate = Path.Combine(folder.Trim(), exe);
            if (File.Exists(candidate)) return candidate;
        }

        return null;
    }

    /// <summary>
    /// Separa la plantilla de comando registrada en ejecutable y argumentos.
    /// </summary>
    private static (string Exe, string Args)? ParseCommand(string command)
    {
        var template = Environment.ExpandEnvironmentVariables(command.Trim());
        if (template.Length == 0) return null;

        string exe;
        string args;

        if (template.StartsWith('"'))
        {
            var end = template.IndexOf('"', 1);
            if (end < 0)
            {
                exe = template.Trim('"');
                args = "";
            }
            else
            {
                exe = template[1..end];
                args = template[(end + 1)..].Trim();
            }
        }
        else
        {
            var space = template.IndexOf(' ');
            if (space < 0)
            {
                exe = template;
                args = "";
            }
            else
            {
                exe = template[..space];
                args = template[(space + 1)..].Trim();
            }
        }

        return string.IsNullOrWhiteSpace(exe) ? null : (exe, args);
    }

    /// <summary>
    /// Sustituye el marcador del archivo en los argumentos y, si no hay marcador,
    /// añade la ruta al final.
    /// </summary>
    private static string BuildArguments(string? arguments, string filePath)
    {
        var quoted = $"\"{filePath}\"";
        var result = (arguments ?? "").Trim();
        var replaced = false;

        foreach (var placeholder in FilePlaceholders)
        {
            if (!result.Contains(placeholder, StringComparison.OrdinalIgnoreCase)) continue;
            result = result.Replace(placeholder, quoted, StringComparison.OrdinalIgnoreCase);
            replaced = true;
        }

        if (replaced)
            return result;

        return string.IsNullOrWhiteSpace(result) ? quoted : $"{result} {quoted}";
    }

    private static string DescribeExecutable(string exe)
    {
        try
        {
            var info = FileVersionInfo.GetVersionInfo(exe);
            var description = CleanDescription(info.FileDescription) ?? CleanDescription(info.ProductName);
            if (description != null)
                return description;
        }
        catch
        {
            // Sin metadatos: se usa el nombre del archivo.
        }

        return Path.GetFileNameWithoutExtension(exe);
    }

    private static string? CleanDescription(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;

        var description = value.Trim();
        return description.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)
            ? description[..^4]
            : description;
    }

    private static string? ReadString(RegistryKey hive, string subKey, string valueName)
    {
        using var key = hive.OpenSubKey(subKey);
        return CleanName(key?.GetValue(valueName) as string);
    }

    private static string? CleanName(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;

        var name = value.Trim();
        if (name.StartsWith('@')) return null; // Cadena indirecta de recursos.
        return name;
    }

    private static string Error(string message) => JsonUtil.Serialize(new { ok = false, error = message });

    private readonly record struct OpenWithApp(string Name, string Exe, string Args);
}
