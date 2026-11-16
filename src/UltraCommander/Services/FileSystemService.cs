// UltraCommander — gestor de archivos de doble panel sobre WebDesktop.
// Copyright (c) 2026 Manuel Jhobanny Morillo Ordoñez. Licencia MIT.

using System.Diagnostics;
using System.IO.Enumeration;
using System.Security.Cryptography;
using System.Text;

namespace UltraCommander.Services;

public sealed class FileSystemService
{
    private static readonly HashSet<string> TextExtensions = new(StringComparer.OrdinalIgnoreCase)
    {
        ".txt", ".log", ".md", ".markdown", ".json", ".jsonc", ".xml", ".xaml", ".csv", ".tsv",
        ".cs", ".csx", ".csproj", ".sln", ".props", ".targets", ".config", ".manifest",
        ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".css", ".scss", ".less", ".html", ".htm",
        ".ini", ".inf", ".cfg", ".conf", ".yml", ".yaml", ".toml", ".env", ".gitignore", ".gitattributes",
        ".ps1", ".psm1", ".bat", ".cmd", ".sh", ".bash", ".zsh", ".py", ".rb", ".php", ".java",
        ".c", ".h", ".cpp", ".hpp", ".rs", ".go", ".kt", ".kts", ".gradle", ".sql", ".svg",
        ".reg", ".diff", ".patch", ".tex", ".r", ".lua", ".pl", ".editorconfig", ".dockerfile",
        ".properties", ".resx", ".xaml", ".cshtml", ".razor", ".vue", ".svelte"
    };

    private static readonly Dictionary<string, string> ImageMimeTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        [".png"] = "image/png",
        [".jpg"] = "image/jpeg",
        [".jpeg"] = "image/jpeg",
        [".gif"] = "image/gif",
        [".bmp"] = "image/bmp",
        [".webp"] = "image/webp",
        [".ico"] = "image/x-icon",
        [".tif"] = "image/tiff",
        [".tiff"] = "image/tiff",
        [".avif"] = "image/avif"
    };

    private CancellationTokenSource? _searchCts;

    public string List(string json)
    {
        var request = JsonUtil.Parse<ListRequest>(json);
        string path;
        try
        {
            path = NormalizePath(request?.Path);
        }
        catch (Exception ex)
        {
            return Error(ex.Message);
        }

        try
        {
            if (File.Exists(path) && !Directory.Exists(path))
                path = Path.GetDirectoryName(path) ?? path;

            var directory = new DirectoryInfo(path);
            if (!directory.Exists)
                return Error($"La carpeta no existe: {path}", path);

            var options = new EnumerationOptions
            {
                IgnoreInaccessible = true,
                AttributesToSkip = 0,
                RecurseSubdirectories = false,
                ReturnSpecialDirectories = false
            };

            var entries = new List<FileEntryDto>();
            long totalSize = 0;
            var fileCount = 0;
            var dirCount = 0;

            foreach (var info in directory.EnumerateFileSystemInfos("*", options))
            {
                try
                {
                    var isDirectory = (info.Attributes & FileAttributes.Directory) != 0;
                    var size = 0L;
                    if (!isDirectory && info is FileInfo fileInfo)
                    {
                        try { size = fileInfo.Length; }
                        catch { size = 0; }
                    }

                    if (isDirectory) dirCount++;
                    else
                    {
                        fileCount++;
                        totalSize += size;
                    }

                    entries.Add(new FileEntryDto
                    {
                        Name = info.Name,
                        Ext = isDirectory ? "" : info.Extension.TrimStart('.').ToLowerInvariant(),
                        IsDirectory = isDirectory,
                        Size = size,
                        Modified = info.LastWriteTime,
                        Created = info.CreationTime,
                        Attributes = FormatAttributes(info.Attributes),
                        Hidden = (info.Attributes & FileAttributes.Hidden) != 0,
                        System = (info.Attributes & FileAttributes.System) != 0,
                        Reparse = (info.Attributes & FileAttributes.ReparsePoint) != 0,
                        FullPath = info.FullName
                    });
                }
                catch
                {
                    // Un elemento inaccesible no debe romper el listado completo.
                }
            }

            entries.Sort((a, b) =>
            {
                if (a.IsDirectory != b.IsDirectory)
                    return a.IsDirectory ? -1 : 1;
                return string.Compare(a.Name, b.Name, StringComparison.CurrentCultureIgnoreCase);
            });

            string? parent = null;
            try
            {
                parent = Directory.GetParent(path)?.FullName;
                if (string.Equals(parent, path, StringComparison.OrdinalIgnoreCase))
                    parent = null;
            }
            catch
            {
            }

            return JsonUtil.Serialize(new
            {
                ok = true,
                path,
                parent,
                entries,
                fileCount,
                dirCount,
                totalSize,
                space = GetSpaceInfo(path)
            });
        }
        catch (UnauthorizedAccessException)
        {
            return Error("Acceso denegado a la carpeta.", path);
        }
        catch (Exception ex)
        {
            return Error(ex.Message, path);
        }
    }

    public string Drives(string _)
    {
        try
        {
            var drives = new List<object>();
            foreach (var drive in DriveInfo.GetDrives())
            {
                try
                {
                    drives.Add(new
                    {
                        name = drive.Name,
                        label = drive.IsReady && !string.IsNullOrWhiteSpace(drive.VolumeLabel)
                            ? drive.VolumeLabel
                            : DefaultDriveLabel(drive.DriveType),
                        format = drive.IsReady ? drive.DriveFormat : "",
                        type = drive.DriveType.ToString(),
                        totalSize = drive.IsReady ? drive.TotalSize : 0,
                        freeSpace = drive.IsReady ? drive.AvailableFreeSpace : 0,
                        isReady = drive.IsReady
                    });
                }
                catch
                {
                }
            }

            return JsonUtil.Serialize(new { ok = true, drives });
        }
        catch (Exception ex)
        {
            return Error(ex.Message);
        }
    }

    public string Specials(string _)
    {
        static string? Existing(string path) => Directory.Exists(path) ? path : null;

        var profile = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        var downloads = Path.Combine(profile, "Downloads");

        return JsonUtil.Serialize(new
        {
            ok = true,
            home = profile,
            desktop = Existing(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory)),
            documents = Existing(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments)),
            downloads = Existing(downloads),
            pictures = Existing(Environment.GetFolderPath(Environment.SpecialFolder.MyPictures)),
            music = Existing(Environment.GetFolderPath(Environment.SpecialFolder.MyMusic)),
            videos = Existing(Environment.GetFolderPath(Environment.SpecialFolder.MyVideos)),
            computer = "::{20D04FE0-3AEA-1069-A2D8-08002B30309D}"
        });
    }

    public string Resolve(string json)
    {
        var request = JsonUtil.Parse<ResolveRequest>(json);
        try
        {
            var basePath = string.IsNullOrWhiteSpace(request?.Base) ? null : NormalizePath(request!.Base);
            var input = (request?.Path ?? "").Trim().Trim('"');

            if (string.IsNullOrWhiteSpace(input))
                return JsonUtil.Serialize(new { ok = false, error = "Ruta vacía." });

            if (input is "~" or ".")
                input = basePath ?? Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);

            input = Environment.ExpandEnvironmentVariables(input);

            string resolved;
            if (Path.IsPathRooted(input))
                resolved = Path.GetFullPath(input);
            else
                resolved = Path.GetFullPath(Path.Combine(basePath ?? Environment.CurrentDirectory, input));

            return JsonUtil.Serialize(new { ok = true, path = NormalizePath(resolved) });
        }
        catch (Exception ex)
        {
            return Error(ex.Message);
        }
    }

    public string CreateFolder(string json)
    {        var request = JsonUtil.Parse<CreateFolderRequest>(json);
        if (request == null)
            return Error("Solicitud inválida.");

        try
        {
            var parent = NormalizePath(request.Path);
            var name = (request.Name ?? "").Trim();

            var validation = ValidateName(name);
            if (validation != null)
                return Error(validation);

            var target = Path.Combine(parent, name);
            if (Directory.Exists(target) || File.Exists(target))
                return Error($"Ya existe un elemento llamado «{name}».");

            Directory.CreateDirectory(target);
            return JsonUtil.Serialize(new { ok = true, path = target, message = $"Carpeta creada: {name}" });
        }
        catch (Exception ex)
        {
            return Error(ex.Message);
        }
    }

    public string CreateFile(string json)
    {
        var request = JsonUtil.Parse<CreateFileRequest>(json);
        if (request == null)
            return Error("Solicitud inválida.");

        try
        {
            var parent = NormalizePath(request.Path);
            var name = (request.Name ?? "").Trim();
            var validation = ValidateName(name);
            if (validation != null)
                return Error(validation);

            var target = Path.Combine(parent, name);
            if (File.Exists(target) || Directory.Exists(target))
                return Error($"Ya existe un elemento llamado «{name}».");

            File.WriteAllText(target, request.Content ?? "", new UTF8Encoding(false));
            return JsonUtil.Serialize(new { ok = true, path = target, message = $"Archivo creado: {name}" });
        }
        catch (Exception ex)
        {
            return Error(ex.Message);
        }
    }

    public async Task<string> HashAsync(string json)
    {
        var request = JsonUtil.Parse<HashRequest>(json);
        if (request == null || request.Paths.Count == 0)
            return Error("No hay archivos seleccionados.");

        var algorithm = (request.Algorithm ?? "SHA256").ToUpperInvariant();
        if (algorithm is not ("MD5" or "SHA1" or "SHA256" or "SHA384" or "SHA512"))
            return Error($"Algoritmo no soportado: {algorithm}");

        var paths = request.Paths
            .Where(p => !string.IsNullOrWhiteSpace(p))
            .Select(p => Path.GetFullPath(Environment.ExpandEnvironmentVariables(p.Trim().Trim('"'))))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();

        try
        {
            var results = await Task.Run(() =>
            {
                var list = new List<object>();
                foreach (var path in paths)
                {
                    try
                    {
                        var file = new FileInfo(path);
                        if (!file.Exists)
                        {
                            list.Add(new { name = Path.GetFileName(path), fullPath = path, error = "No existe." });
                            continue;
                        }

                        using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite, 1 << 20,
                            FileOptions.SequentialScan);
                        using var hasher = IncrementalHash.CreateHash(new HashAlgorithmName(algorithm));
                        var buffer = new byte[1 << 20];
                        int read;
                        while ((read = stream.Read(buffer, 0, buffer.Length)) > 0)
                            hasher.AppendData(buffer, 0, read);

                        list.Add(new
                        {
                            name = file.Name,
                            fullPath = path,
                            size = file.Length,
                            algorithm,
                            hash = Convert.ToHexString(hasher.GetHashAndReset())
                        });
                    }
                    catch (Exception ex)
                    {
                        list.Add(new { name = Path.GetFileName(path), fullPath = path, error = ex.Message });
                    }
                }
                return list;
            });

            return JsonUtil.Serialize(new { ok = true, algorithm, results });
        }
        catch (Exception ex)
        {
            return Error(ex.Message);
        }
    }

    public string Rename(string json)
    {
        var request = JsonUtil.Parse<RenameRequest>(json);
        if (request == null)
            return Error("Solicitud inválida.");

        try
        {
            var source = NormalizePath(request.Path);
            var newName = (request.NewName ?? "").Trim();
            var validation = ValidateName(newName);
            if (validation != null)
                return Error(validation);

            var isDirectory = Directory.Exists(source);
            if (!isDirectory && !File.Exists(source))
                return Error("El elemento ya no existe.");

            var parent = Path.GetDirectoryName(source);
            if (parent == null)
                return Error("No se puede renombrar la raíz de una unidad.");

            var target = Path.Combine(parent, newName);
            if (string.Equals(source, target, StringComparison.Ordinal))
                return JsonUtil.Serialize(new { ok = true, path = source, message = "Sin cambios." });

            if ((Directory.Exists(target) || File.Exists(target)) &&
                !string.Equals(source, target, StringComparison.OrdinalIgnoreCase))
                return Error($"Ya existe un elemento llamado «{newName}».");

            if (isDirectory)
                Directory.Move(source, target);
            else
                File.Move(source, target, overwrite: true);

            return JsonUtil.Serialize(new { ok = true, path = target, message = $"Renombrado a {newName}" });
        }
        catch (Exception ex)
        {
            return Error(ex.Message);
        }
    }

    public string Properties(string json)
    {
        var request = JsonUtil.Parse<PathRequest>(json);
        try
        {
            var path = NormalizePath(request?.Path);
            var isDirectory = Directory.Exists(path);
            var isFile = File.Exists(path);
            if (!isDirectory && !isFile)
                return Error("El elemento ya no existe.");

            var attributes = isDirectory
                ? new DirectoryInfo(path).Attributes
                : new FileInfo(path).Attributes;

            long size = 0;
            DateTime created, modified, accessed;
            if (isDirectory)
            {
                var dir = new DirectoryInfo(path);
                created = dir.CreationTime;
                modified = dir.LastWriteTime;
                accessed = dir.LastAccessTime;
            }
            else
            {
                var file = new FileInfo(path);
                size = file.Length;
                created = file.CreationTime;
                modified = file.LastWriteTime;
                accessed = file.LastAccessTime;
            }

            var childFiles = 0;
            var childDirs = 0;
            if (isDirectory)
            {
                try
                {
                    foreach (var info in new DirectoryInfo(path).EnumerateFileSystemInfos("*",
                                 new EnumerationOptions { IgnoreInaccessible = true, AttributesToSkip = 0 }))
                    {
                        if ((info.Attributes & FileAttributes.Directory) != 0) childDirs++;
                        else childFiles++;
                    }
                }
                catch
                {
                }
            }

            return JsonUtil.Serialize(new
            {
                ok = true,
                item = new
                {
                    name = Path.GetFileName(path.TrimEnd(Path.DirectorySeparatorChar)),
                    fullPath = path,
                    isDirectory,
                    size,
                    created,
                    modified,
                    accessed,
                    attributes = FormatAttributes(attributes),
                    readOnly = (attributes & FileAttributes.ReadOnly) != 0,
                    hidden = (attributes & FileAttributes.Hidden) != 0,
                    system = (attributes & FileAttributes.System) != 0,
                    archive = (attributes & FileAttributes.Archive) != 0,
                    reparse = (attributes & FileAttributes.ReparsePoint) != 0,
                    childFiles,
                    childDirs,
                    space = GetSpaceInfo(path)
                }
            });
        }
        catch (Exception ex)
        {
            return Error(ex.Message);
        }
    }

    public string Preview(string json)
    {
        var request = JsonUtil.Parse<FileViewRequest>(json);
        try
        {
            var path = NormalizePath(request?.Path);
            var file = new FileInfo(path);
            if (!file.Exists)
                return Error("El archivo no existe.");

            var extension = file.Extension.ToLowerInvariant();

            if (ImageMimeTypes.TryGetValue(extension, out var mime) && file.Length <= 25 * 1024 * 1024)
            {
                var bytes = File.ReadAllBytes(path);
                return JsonUtil.Serialize(new
                {
                    ok = true,
                    kind = "image",
                    dataUrl = $"data:{mime};base64,{Convert.ToBase64String(bytes)}",
                    size = file.Length,
                    name = file.Name
                });
            }

            const int textLimit = 512 * 1024;
            var isKnownText = TextExtensions.Contains(extension) || string.IsNullOrEmpty(extension);
            var (isText, hasBom) = ProbeText(path, 8192);

            if (isKnownText || isText)
            {
                var (content, encoding, truncated) = ReadTextFile(path, textLimit);
                if (!hasBom && content.IndexOf('\0') >= 0)
                    return BuildHexPreview(path, file.Length);

                return JsonUtil.Serialize(new
                {
                    ok = true,
                    kind = "text",
                    content,
                    encoding,
                    truncated,
                    size = file.Length,
                    name = file.Name
                });
            }

            return BuildHexPreview(path, file.Length);
        }
        catch (UnauthorizedAccessException)
        {
            return Error("Acceso denegado al archivo.");
        }
        catch (Exception ex)
        {
            return Error(ex.Message);
        }
    }

    public string ReadText(string json)
    {
        var request = JsonUtil.Parse<FileViewRequest>(json);
        try
        {
            var path = NormalizePath(request?.Path);
            var file = new FileInfo(path);
            if (!file.Exists)
                return Error("El archivo no existe.");
            if (file.Length > 10 * 1024 * 1024)
                return Error("El archivo es demasiado grande para el editor (máximo 10 MB).");

            var (content, encoding, _) = ReadTextFile(path, int.MaxValue);
            if (content.IndexOf('\0') >= 0)
                return Error("El archivo contiene datos binarios y no puede editarse como texto.");

            return JsonUtil.Serialize(new { ok = true, content, encoding, size = file.Length });
        }
        catch (Exception ex)
        {
            return Error(ex.Message);
        }
    }

    public string SaveText(string json)
    {
        var request = JsonUtil.Parse<TextFileRequest>(json);
        if (request == null)
            return Error("Solicitud inválida.");

        try
        {
            var path = NormalizePath(request.Path);
            var file = new FileInfo(path);
            if (!file.Exists)
                return Error("El archivo ya no existe.");

            var hasBom = file.Length >= 3 && HasUtf8Bom(path);
            File.WriteAllText(path, request.Content ?? "", new UTF8Encoding(hasBom));

            return JsonUtil.Serialize(new
            {
                ok = true,
                message = "Archivo guardado.",
                size = new FileInfo(path).Length
            });
        }
        catch (Exception ex)
        {
            return Error(ex.Message);
        }
    }

    public async Task<string> SearchAsync(string json)
    {
        var request = JsonUtil.Parse<SearchRequest>(json) ?? new SearchRequest();
        CancellationTokenSource cts;
        lock (this)
        {
            _searchCts?.Cancel();
            _searchCts?.Dispose();
            _searchCts = cts = new CancellationTokenSource();
        }

        var stopwatch = Stopwatch.StartNew();
        try
        {
            var result = await Task.Run(() => SearchInternal(request, cts.Token));
            return JsonUtil.Serialize(new
            {
                ok = true,
                results = result.Results,
                truncated = result.Truncated,
                canceled = result.Canceled,
                scanned = result.Scanned,
                elapsedMs = stopwatch.ElapsedMilliseconds,
                root = result.Root
            });
        }
        catch (OperationCanceledException)
        {
            return JsonUtil.Serialize(new { ok = true, results = Array.Empty<object>(), canceled = true });
        }
        catch (Exception ex)
        {
            return Error(ex.Message);
        }
        finally
        {
            lock (this)
            {
                if (ReferenceEquals(_searchCts, cts))
                    _searchCts = null;
            }
            cts.Dispose();
        }
    }

    public string CancelSearch(string _)
    {
        lock (this)
        {
            _searchCts?.Cancel();
        }
        return JsonUtil.Serialize(new { ok = true });
    }

    private (List<object> Results, bool Truncated, bool Canceled, int Scanned, string Root) SearchInternal(
        SearchRequest request, CancellationToken token)
    {
        var root = NormalizePath(request.Root);
        if (!Directory.Exists(root))
            throw new DirectoryNotFoundException($"La carpeta no existe: {root}");

        var masks = (request.Pattern ?? "*")
            .Split(new[] { ';', ',' }, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(m => m.Length == 0 ? "*" : m)
            .ToArray();
        if (masks.Length == 0) masks = new[] { "*" };

        var max = Math.Clamp(request.MaxResults <= 0 ? 3000 : request.MaxResults, 100, 20000);
        var options = new EnumerationOptions
        {
            IgnoreInaccessible = true,
            AttributesToSkip = 0,
            RecurseSubdirectories = request.Recursive
        };

        var results = new List<object>();
        var truncated = false;
        var scanned = 0;

        foreach (var path in Directory.EnumerateFileSystemEntries(root, "*", options))
        {
            token.ThrowIfCancellationRequested();
            scanned++;

            try
            {
                var name = Path.GetFileName(path);
                if (!masks.Any(mask => FileSystemName.MatchesSimpleExpression(mask, name, true)))
                    continue;

                var attributes = File.GetAttributes(path);
                var isDirectory = (attributes & FileAttributes.Directory) != 0;
                long size = 0;
                if (!isDirectory)
                {
                    try { size = new FileInfo(path).Length; }
                    catch { }
                }

                results.Add(new
                {
                    name,
                    fullPath = path,
                    relativePath = Path.GetRelativePath(root, path),
                    isDirectory,
                    size,
                    modified = isDirectory ? new DirectoryInfo(path).LastWriteTime : new FileInfo(path).LastWriteTime
                });

                if (results.Count >= max)
                {
                    truncated = true;
                    break;
                }
            }
            catch
            {
            }
        }

        return (results, truncated, false, scanned, root);
    }

    private static string BuildHexPreview(string path, long length)
    {
        const int limit = 8192;
        var buffer = new byte[(int)Math.Min(length, limit)];
        using (var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
        {
            var read = 0;
            while (read < buffer.Length)
            {
                var chunk = stream.Read(buffer, read, buffer.Length - read);
                if (chunk <= 0) break;
                read += chunk;
            }
            if (read < buffer.Length)
                Array.Resize(ref buffer, read);
        }

        var hex = new StringBuilder();
        for (var offset = 0; offset < buffer.Length; offset += 16)
        {
            hex.Append(offset.ToString("X8")).Append("  ");
            for (var i = 0; i < 16; i++)
            {
                hex.Append(i + offset < buffer.Length ? buffer[offset + i].ToString("X2") : "  ");
                hex.Append(i == 7 ? "  " : " ");
            }
            hex.Append(' ');
            for (var i = 0; i < 16 && offset + i < buffer.Length; i++)
            {
                var value = buffer[offset + i];
                hex.Append(value >= 32 && value < 127 ? (char)value : '.');
            }
            hex.Append('\n');
        }

        return JsonUtil.Serialize(new
        {
            ok = true,
            kind = "binary",
            content = hex.ToString(),
            size = length,
            truncated = length > limit,
            name = Path.GetFileName(path)
        });
    }

    private static (bool IsText, bool HasBom) ProbeText(string path, int sampleSize)
    {
        try
        {
            using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
            var buffer = new byte[(int)Math.Min(stream.Length, sampleSize)];
            var read = stream.Read(buffer, 0, buffer.Length);
            if (read >= 3 && buffer[0] == 0xEF && buffer[1] == 0xBB && buffer[2] == 0xBF)
                return (true, true);
            if (read >= 2 && ((buffer[0] == 0xFF && buffer[1] == 0xFE) || (buffer[0] == 0xFE && buffer[1] == 0xFF)))
                return (true, true);
            if (read >= 4 && buffer[0] == 0x00 && buffer[1] == 0x00 && buffer[2] == 0xFE && buffer[3] == 0xFF)
                return (true, true);

            var nul = false;
            var control = 0;
            for (var i = 0; i < read; i++)
            {
                var b = buffer[i];
                if (b == 0)
                {
                    nul = true;
                    break;
                }
                if (b < 9 || (b > 13 && b < 32))
                    control++;
            }

            return (!nul && control <= read / 20, false);
        }
        catch
        {
            return (false, false);
        }
    }

    private static (string Content, string Encoding, bool Truncated) ReadTextFile(string path, int maxBytes)
    {
        var file = new FileInfo(path);
        using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
        using var reader = new StreamReader(stream, Encoding.UTF8, detectEncodingFromByteOrderMarks: true);

        var buffer = new char[8192];
        var builder = new StringBuilder();
        var charsRead = 0;
        int read;
        while (charsRead < maxBytes && (read = reader.Read(buffer, 0, buffer.Length)) > 0)
        {
            var take = Math.Min(read, maxBytes - charsRead);
            builder.Append(buffer, 0, take);
            charsRead += take;
        }

        var encodingName = reader.CurrentEncoding.WebName.ToUpperInvariant();
        return (builder.ToString(), encodingName, file.Length > maxBytes || charsRead >= maxBytes && !reader.EndOfStream);
    }

    private static bool HasUtf8Bom(string path)
    {
        try
        {
            using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
            return stream.ReadByte() == 0xEF && stream.ReadByte() == 0xBB && stream.ReadByte() == 0xBF;
        }
        catch
        {
            return false;
        }
    }

    private static object? GetSpaceInfo(string path)
    {
        try
        {
            var root = Path.GetPathRoot(path);
            if (string.IsNullOrEmpty(root))
                return null;

            var drive = new DriveInfo(root);
            if (!drive.IsReady)
                return null;

            return new
            {
                drive = drive.Name,
                label = string.IsNullOrWhiteSpace(drive.VolumeLabel)
                    ? DefaultDriveLabel(drive.DriveType)
                    : drive.VolumeLabel,
                free = drive.AvailableFreeSpace,
                total = drive.TotalSize
            };
        }
        catch
        {
            return null;
        }
    }

    private static string DefaultDriveLabel(DriveType type) => type switch
    {
        DriveType.Fixed => "Disco local",
        DriveType.Removable => "Unidad extraíble",
        DriveType.Network => "Unidad de red",
        DriveType.CDRom => "Unidad de CD",
        DriveType.Ram => "Disco RAM",
        _ => "Unidad"
    };

    private static string FormatAttributes(FileAttributes attributes)
    {
        var parts = new List<string>(4);
        if ((attributes & FileAttributes.Directory) != 0) parts.Add("DIR");
        if ((attributes & FileAttributes.ReparsePoint) != 0) parts.Add("L");
        if ((attributes & FileAttributes.ReadOnly) != 0) parts.Add("R");
        if ((attributes & FileAttributes.Hidden) != 0) parts.Add("H");
        if ((attributes & FileAttributes.System) != 0) parts.Add("S");
        if ((attributes & FileAttributes.Archive) != 0) parts.Add("A");
        return string.Join(" ", parts);
    }

    private static string? ValidateName(string name)
    {
        if (string.IsNullOrWhiteSpace(name))
            return "El nombre no puede estar vacío.";
        if (name is "." or "..")
            return "Nombre no válido.";
        if (name.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0)
            return "El nombre contiene caracteres no válidos (\\ / : * ? \" < > |).";
        if (name.EndsWith(' ') || name.EndsWith('.'))
            return "El nombre no puede terminar en espacio ni en punto.";
        return null;
    }

    internal static string NormalizePath(string? path)
    {
        if (string.IsNullOrWhiteSpace(path))
            throw new ArgumentException("La ruta está vacía.");

        var value = Environment.ExpandEnvironmentVariables(path.Trim().Trim('"'));
        if (value == "~")
            value = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);

        value = Path.GetFullPath(value);
        if (value.Length > 3 && (value.EndsWith(Path.DirectorySeparatorChar) || value.EndsWith(Path.AltDirectorySeparatorChar)))
            value = value.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);

        return value;
    }

    private static string Error(string message, string? path = null) =>
        JsonUtil.Serialize(new { ok = false, error = message, path });

    public sealed class FileEntryDto
    {
        public string Name { get; set; } = "";
        public string Ext { get; set; } = "";
        public bool IsDirectory { get; set; }
        public long Size { get; set; }
        public DateTime Modified { get; set; }
        public DateTime Created { get; set; }
        public string Attributes { get; set; } = "";
        public bool Hidden { get; set; }
        public bool System { get; set; }
        public bool Reparse { get; set; }
        public string FullPath { get; set; } = "";
    }
}
