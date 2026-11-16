// UltraCommander — gestor de archivos de doble panel sobre WebDesktop.
// Copyright (c) 2026 Manuel Jhobanny Morillo Ordoñez. Licencia MIT.

using System.Diagnostics;
using System.IO.Compression;
using Microsoft.VisualBasic.FileIO;

namespace UltraCommander.Services;

public sealed class FileOperationService
{
    private readonly IProgressSink _sink;
    private readonly Stopwatch _throttle = Stopwatch.StartNew();
    private CancellationTokenSource? _cts;

    public FileOperationService(IProgressSink sink)
    {
        _sink = sink;
    }

    public Task<string> Copy(string json) => RunOperation("copy", token => CopyOrMoveAsync(json, move: false, token));

    public Task<string> Move(string json) => RunOperation("move", token => CopyOrMoveAsync(json, move: true, token));

    public Task<string> Delete(string json) => RunOperation("delete", token => DeleteAsync(json, token));

    public Task<string> Pack(string json) => RunOperation("pack", token => PackAsync(json, token));

    public Task<string> Unpack(string json) => RunOperation("unpack", token => UnpackAsync(json, token));

    public string Cancel(string _)
    {
        lock (this)
        {
            _cts?.Cancel();
        }
        return JsonUtil.Serialize(new { ok = true });
    }

    private async Task<string> RunOperation(string name, Func<CancellationToken, Task<string>> body)
    {
        CancellationTokenSource cts;
        lock (this)
        {
            if (_cts != null)
                return Error("Ya hay una operación en curso. Espera o cancélala.");
            _cts = cts = new CancellationTokenSource();
        }

        _throttle.Restart();
        try
        {
            Publish(new OperationProgress { Operation = name, Phase = "start", Percent = 0 }, force: true);
            return await body(cts.Token);
        }
        catch (OperationCanceledException)
        {
            Publish(new OperationProgress
            {
                Operation = name,
                Phase = "canceled",
                Percent = 0,
                Message = "Operación cancelada.",
                CanCancel = false
            }, force: true);

            return JsonUtil.Serialize(new { ok = true, canceled = true, message = "Operación cancelada." });
        }
        catch (Exception ex)
        {
            Publish(new OperationProgress
            {
                Operation = name,
                Phase = "error",
                Message = ex.Message,
                CanCancel = false
            }, force: true);

            return Error(ex.Message);
        }
        finally
        {
            lock (this)
            {
                if (ReferenceEquals(_cts, cts))
                    _cts = null;
            }
            cts.Dispose();
        }
    }

    // ------------------------------------------------------------------ Copiar / mover

    private async Task<string> CopyOrMoveAsync(string json, bool move, CancellationToken token)
    {
        var request = JsonUtil.Parse<CopyMoveRequest>(json);
        if (request == null)
            return Error("Solicitud inválida.");

        var sources = request.Sources
            .Where(s => !string.IsNullOrWhiteSpace(s))
            .Select(s => Path.GetFullPath(Environment.ExpandEnvironmentVariables(s.Trim().Trim('"'))))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();

        if (sources.Count == 0)
            return Error("No hay elementos seleccionados.");

        var target = FileSystemService.NormalizePath(request.Target);
        if (!Directory.Exists(target))
            return Error($"La carpeta de destino no existe: {target}");

        var operationName = move ? "move" : "copy";
        var verb = move ? "Moviendo" : "Copiando";

        var context = new CopyContext
        {
            Token = token,
            Overwrite = request.Overwrite,
            Operation = operationName
        };

        var (files, bytes) = await Task.Run(() =>
        {
            var fileCount = 0;
            var byteCount = 0L;
            foreach (var source in sources)
            {
                var (f, b) = Measure(source, token);
                fileCount += f;
                byteCount += b;
            }
            return (fileCount, byteCount);
        }, token);

        context.TotalFiles = files;
        context.TotalBytes = bytes;

        Publish(new OperationProgress
        {
            Operation = operationName,
            Phase = "running",
            Total = files,
            BytesTotal = bytes,
            Percent = 0,
            Message = $"{verb} {sources.Count} elemento(s) en {target}"
        }, force: true);

        await Task.Run(() =>
        {
            foreach (var source in sources)
            {
                token.ThrowIfCancellationRequested();
                if (!File.Exists(source) && !Directory.Exists(source))
                {
                    context.Errors.Add($"No existe: {source}");
                    continue;
                }

                var name = Path.GetFileName(source.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar));
                if (string.IsNullOrEmpty(name))
                {
                    context.Errors.Add($"No se puede operar sobre la raíz de una unidad: {source}");
                    continue;
                }

                var destination = Path.Combine(target, name);
                if (string.Equals(source, destination, StringComparison.OrdinalIgnoreCase))
                {
                    context.Skipped.Add($"{name} (mismo origen y destino)");
                    continue;
                }

                if (Directory.Exists(source) && IsInside(destination, source))
                {
                    context.Errors.Add($"{name}: no se puede copiar una carpeta dentro de sí misma.");
                    continue;
                }

                try
                {
                    if (move)
                        MoveItem(source, destination, context);
                    else
                        CopyItem(source, destination, context);
                }
                catch (OperationCanceledException)
                {
                    throw;
                }
                catch (Exception ex)
                {
                    context.Errors.Add($"{name}: {ex.Message}");
                }
            }
        }, token);

        Publish(new OperationProgress
        {
            Operation = operationName,
            Phase = "done",
            Current = context.FilesDone,
            Total = files,
            BytesDone = context.BytesDone,
            BytesTotal = bytes,
            Percent = 100,
            Message = $"{verb} completado.",
            CanCancel = false
        }, force: true);

        return JsonUtil.Serialize(new
        {
            ok = true,
            canceled = false,
            copied = context.FilesDone,
            bytes = context.BytesDone,
            skipped = context.Skipped,
            errors = context.Errors,
            message = $"{verb} {context.FilesDone} archivo(s)."
        });
    }

    private void CopyItem(string source, string destination, CopyContext context)
    {
        context.Token.ThrowIfCancellationRequested();

        if (Directory.Exists(source))
        {
            CopyDirectory(source, destination, context);
            return;
        }

        CopyFile(source, destination, context);
    }

    private void CopyDirectory(string source, string destination, CopyContext context)
    {
        context.Token.ThrowIfCancellationRequested();

        var attributes = File.GetAttributes(source);
        if ((attributes & FileAttributes.ReparsePoint) != 0)
        {
            context.Errors.Add($"{Path.GetFileName(source)}: se omite un enlace simbólico.");
            return;
        }

        Directory.CreateDirectory(destination);

        foreach (var entry in Directory.EnumerateFileSystemEntries(source))
        {
            context.Token.ThrowIfCancellationRequested();
            var target = Path.Combine(destination, Path.GetFileName(entry));

            try
            {
                if (Directory.Exists(entry))
                    CopyDirectory(entry, target, context);
                else
                    CopyFile(entry, target, context);
            }
            catch (OperationCanceledException)
            {
                throw;
            }
            catch (Exception ex)
            {
                context.Errors.Add($"{Path.GetFileName(entry)}: {ex.Message}");
            }
        }

        TryCopyMetadata(source, destination);
    }

    private void CopyFile(string source, string destination, CopyContext context)
    {
        context.Token.ThrowIfCancellationRequested();

        if (File.Exists(destination))
        {
            if (!context.Overwrite)
            {
                context.Skipped.Add(Path.GetFileName(destination));
                return;
            }
            File.SetAttributes(destination, FileAttributes.Normal);
        }

        var directory = Path.GetDirectoryName(destination);
        if (!string.IsNullOrEmpty(directory))
            Directory.CreateDirectory(directory);

        var file = new FileInfo(source);
        context.CurrentFile = file.Name;
        context.FilesDone++;
        PublishProgress(context, force: false);

        using (var input = new FileStream(source, FileMode.Open, FileAccess.Read, FileShare.ReadWrite, 1 << 20,
                   FileOptions.SequentialScan))
        using (var output = new FileStream(destination, FileMode.Create, FileAccess.Write, FileShare.None, 1 << 20))
        {
            var buffer = new byte[1 << 20];
            int read;
            while ((read = input.Read(buffer, 0, buffer.Length)) > 0)
            {
                context.Token.ThrowIfCancellationRequested();
                output.Write(buffer, 0, read);
                context.BytesDone += read;
                PublishProgress(context, force: false);
            }
        }

        TryCopyMetadata(source, destination);
        PublishProgress(context, force: false);
    }

    private void MoveItem(string source, string destination, CopyContext context)
    {
        context.Token.ThrowIfCancellationRequested();
        var isDirectory = Directory.Exists(source);

        if (File.Exists(destination))
        {
            if (!context.Overwrite)
            {
                context.Skipped.Add(Path.GetFileName(destination));
                return;
            }
        }

        if (isDirectory && Directory.Exists(destination) && !context.Overwrite)
        {
            context.Skipped.Add(Path.GetFileName(destination));
            return;
        }

        if (SameVolume(source, destination))
        {
            context.CurrentFile = Path.GetFileName(source);
            if (isDirectory && Directory.Exists(destination))
            {
                // Fusión de carpetas: copia el contenido y luego elimina el origen.
                CopyDirectory(source, destination, context);
                if (!context.Errors.Any(e => e.StartsWith(Path.GetFileName(source), StringComparison.OrdinalIgnoreCase)))
                    Directory.Delete(source, recursive: true);
            }
            else
            {
                if (isDirectory)
                {
                    var (files, bytes) = Measure(source, CancellationToken.None);
                    Directory.Move(source, destination);
                    context.FilesDone += files;
                    context.BytesDone += bytes;
                }
                else
                {
                    var size = new FileInfo(source).Length;
                    File.Move(source, destination, context.Overwrite);
                    context.FilesDone++;
                    context.BytesDone += size;
                }
                PublishProgress(context, force: false);
            }
        }
        else
        {
            // Unidades distintas: copiar y borrar.
            if (isDirectory)
            {
                CopyDirectory(source, destination, context);
                Directory.Delete(source, recursive: true);
            }
            else
            {
                CopyFile(source, destination, context);
                File.Delete(source);
            }
        }
    }

    private (int Files, long Bytes) Measure(string path, CancellationToken token)
    {
        var files = 0;
        var bytes = 0L;

        try
        {
            if (File.Exists(path))
                return (1, new FileInfo(path).Length);

            if (!Directory.Exists(path))
                return (0, 0);

            var attributes = File.GetAttributes(path);
            if ((attributes & FileAttributes.ReparsePoint) != 0)
                return (0, 0);

            foreach (var entry in Directory.EnumerateFileSystemEntries(path))
            {
                token.ThrowIfCancellationRequested();
                try
                {
                    if (Directory.Exists(entry))
                    {
                        var (f, b) = Measure(entry, token);
                        files += f;
                        bytes += b;
                    }
                    else
                    {
                        files++;
                        bytes += new FileInfo(entry).Length;
                    }
                }
                catch (OperationCanceledException)
                {
                    throw;
                }
                catch
                {
                }
            }
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch
        {
        }

        return (files, bytes);
    }

    // ------------------------------------------------------------------ Eliminar

    private async Task<string> DeleteAsync(string json, CancellationToken token)
    {
        var request = JsonUtil.Parse<DeleteRequest>(json);
        if (request == null || request.Sources.Count == 0)
            return Error("No hay elementos seleccionados.");

        var sources = request.Sources
            .Where(s => !string.IsNullOrWhiteSpace(s))
            .Select(s => Path.GetFullPath(Environment.ExpandEnvironmentVariables(s.Trim().Trim('"'))))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();

        var errors = new List<string>();
        var deleted = 0;

        Publish(new OperationProgress
        {
            Operation = "delete",
            Phase = "running",
            Total = sources.Count,
            Percent = 0,
            Message = request.Recycle ? "Enviando a la Papelera de reciclaje…" : "Eliminando definitivamente…"
        }, force: true);

        await Task.Run(() =>
        {
            for (var i = 0; i < sources.Count; i++)
            {
                token.ThrowIfCancellationRequested();
                var source = sources[i];
                Publish(new OperationProgress
                {
                    Operation = "delete",
                    Phase = "running",
                    Current = i,
                    Total = sources.Count,
                    FileName = Path.GetFileName(source),
                    Percent = sources.Count == 0 ? 100 : i * 100.0 / sources.Count,
                    Message = request.Recycle ? "Enviando a la Papelera…" : "Eliminando…"
                });

                try
                {
                    if (Directory.Exists(source))
                    {
                        if ((File.GetAttributes(source) & FileAttributes.ReparsePoint) != 0)
                        {
                            Directory.Delete(source);
                        }
                        else
                        {
                            Microsoft.VisualBasic.FileIO.FileSystem.DeleteDirectory(
                                source,
                                UIOption.OnlyErrorDialogs,
                                request.Recycle ? RecycleOption.SendToRecycleBin : RecycleOption.DeletePermanently);
                        }
                    }
                    else if (File.Exists(source))
                    {
                        Microsoft.VisualBasic.FileIO.FileSystem.DeleteFile(
                            source,
                            UIOption.OnlyErrorDialogs,
                            request.Recycle ? RecycleOption.SendToRecycleBin : RecycleOption.DeletePermanently);
                    }
                    else
                    {
                        errors.Add($"No existe: {source}");
                        continue;
                    }

                    deleted++;
                }
                catch (OperationCanceledException)
                {
                    throw;
                }
                catch (Exception ex)
                {
                    errors.Add($"{Path.GetFileName(source)}: {ex.Message}");
                }
            }
        }, token);

        Publish(new OperationProgress
        {
            Operation = "delete",
            Phase = "done",
            Current = sources.Count,
            Total = sources.Count,
            Percent = 100,
            Message = "Eliminación completada.",
            CanCancel = false
        }, force: true);

        return JsonUtil.Serialize(new
        {
            ok = true,
            canceled = false,
            deleted,
            errors,
            message = $"{deleted} elemento(s) eliminado(s)."
        });
    }

    // ------------------------------------------------------------------ ZIP

    private async Task<string> PackAsync(string json, CancellationToken token)
    {
        var request = JsonUtil.Parse<PackRequest>(json);
        if (request == null)
            return Error("Solicitud inválida.");

        var sources = request.Sources
            .Where(s => !string.IsNullOrWhiteSpace(s))
            .Select(s => Path.GetFullPath(Environment.ExpandEnvironmentVariables(s.Trim().Trim('"'))))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();

        if (sources.Count == 0)
            return Error("No hay elementos seleccionados.");

        var zipPath = FileSystemService.NormalizePath(request.ZipPath);
        if (!zipPath.EndsWith(".zip", StringComparison.OrdinalIgnoreCase))
            zipPath += ".zip";

        var zipDirectory = Path.GetDirectoryName(zipPath);
        if (string.IsNullOrEmpty(zipDirectory) || !Directory.Exists(zipDirectory))
            return Error($"La carpeta de destino no existe: {zipDirectory}");

        if (File.Exists(zipPath))
        {
            if (!request.Overwrite)
                return Error($"El archivo ZIP ya existe: {zipPath}");
            File.Delete(zipPath);
        }

        var filesToAdd = new List<(string FullPath, string EntryName)>();
        foreach (var source in sources)
        {
            if (File.Exists(source))
            {
                if (!string.Equals(source, zipPath, StringComparison.OrdinalIgnoreCase))
                    filesToAdd.Add((source, Path.GetFileName(source)));
            }
            else if (Directory.Exists(source))
            {
                CollectForPack(source, filesToAdd, zipPath, token);
            }
        }

        var totalBytes = filesToAdd.Sum(f => TryLength(f.FullPath));
        long doneBytes = 0;
        var entryIndex = 0;

        Publish(new OperationProgress
        {
            Operation = "pack",
            Phase = "running",
            Total = filesToAdd.Count,
            BytesTotal = totalBytes,
            Percent = 0,
            Message = "Comprimiendo…"
        }, force: true);

        try
        {
            await Task.Run(() =>
            {
                using var stream = new FileStream(zipPath, FileMode.Create, FileAccess.Write, FileShare.None);
                using var archive = new ZipArchive(stream, ZipArchiveMode.Create);

                foreach (var (fullPath, entryName) in filesToAdd)
                {
                    token.ThrowIfCancellationRequested();
                    var entry = archive.CreateEntry(entryName.Replace('\\', '/'), CompressionLevel.Optimal);
                    entry.LastWriteTime = File.GetLastWriteTime(fullPath);

                    using var entryStream = entry.Open();
                    using var input = new FileStream(fullPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite, 1 << 20,
                        FileOptions.SequentialScan);

                    var buffer = new byte[1 << 20];
                    int read;
                    while ((read = input.Read(buffer, 0, buffer.Length)) > 0)
                    {
                        token.ThrowIfCancellationRequested();
                        entryStream.Write(buffer, 0, read);
                        doneBytes += read;
                        PublishPackProgress(entryIndex, filesToAdd.Count, Path.GetFileName(fullPath), doneBytes, totalBytes);
                    }

                    entryIndex++;
                    PublishPackProgress(entryIndex, filesToAdd.Count, Path.GetFileName(fullPath), doneBytes, totalBytes);
                }
            }, token);
        }
        catch (OperationCanceledException)
        {
            TryDeleteFile(zipPath);
            throw;
        }
        catch
        {
            TryDeleteFile(zipPath);
            throw;
        }

        var zipSize = new FileInfo(zipPath).Length;
        Publish(new OperationProgress
        {
            Operation = "pack",
            Phase = "done",
            Current = filesToAdd.Count,
            Total = filesToAdd.Count,
            BytesDone = doneBytes,
            BytesTotal = totalBytes,
            Percent = 100,
            Message = $"ZIP creado: {Path.GetFileName(zipPath)}",
            CanCancel = false
        }, force: true);

        return JsonUtil.Serialize(new
        {
            ok = true,
            canceled = false,
            path = zipPath,
            entries = filesToAdd.Count,
            zipSize,
            message = $"ZIP creado con {filesToAdd.Count} archivo(s)."
        });
    }

    private void CollectForPack(string directory, List<(string FullPath, string EntryName)> files, string zipPath,
        CancellationToken token)
    {
        token.ThrowIfCancellationRequested();
        try
        {
            var attributes = File.GetAttributes(directory);
            if ((attributes & FileAttributes.ReparsePoint) != 0)
                return;

            var parent = Path.GetDirectoryName(directory);
            foreach (var entry in Directory.EnumerateFileSystemEntries(directory))
            {
                token.ThrowIfCancellationRequested();
                try
                {
                    if (Directory.Exists(entry))
                    {
                        CollectForPack(entry, files, zipPath, token);
                    }
                    else if (!string.Equals(entry, zipPath, StringComparison.OrdinalIgnoreCase))
                    {
                        var entryName = parent != null ? Path.GetRelativePath(parent, entry) : Path.GetFileName(entry);
                        files.Add((entry, entryName));
                    }
                }
                catch (OperationCanceledException)
                {
                    throw;
                }
                catch
                {
                }
            }
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch
        {
        }
    }

    private void PublishPackProgress(int current, int total, string fileName, long done, long totalBytes)
    {
        Publish(new OperationProgress
        {
            Operation = "pack",
            Phase = "running",
            Current = current,
            Total = total,
            FileName = fileName,
            BytesDone = done,
            BytesTotal = totalBytes,
            Percent = totalBytes > 0 ? Math.Clamp(done * 100.0 / totalBytes, 0, 100) : 0,
            Message = "Comprimiendo…"
        });
    }

    private async Task<string> UnpackAsync(string json, CancellationToken token)
    {
        var request = JsonUtil.Parse<UnpackRequest>(json);
        if (request == null)
            return Error("Solicitud inválida.");

        var zipPath = FileSystemService.NormalizePath(request.ZipPath);
        if (!File.Exists(zipPath))
            return Error("El archivo ZIP no existe.");

        var target = FileSystemService.NormalizePath(request.Target);
        Directory.CreateDirectory(target);

        var errors = new List<string>();
        var extracted = 0;
        var skipped = 0;
        var totalBytes = 0L;
        long doneBytes = 0;

        using var archive = ZipFile.OpenRead(zipPath);
        var entries = archive.Entries;
        foreach (var entry in entries)
            totalBytes += entry.Length;

        Publish(new OperationProgress
        {
            Operation = "unpack",
            Phase = "running",
            Total = entries.Count,
            BytesTotal = totalBytes,
            Percent = 0,
            Message = "Descomprimiendo…"
        }, force: true);

        var targetRoot = target.TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;

        await Task.Run(() =>
        {
            for (var i = 0; i < entries.Count; i++)
            {
                token.ThrowIfCancellationRequested();
                var entry = entries[i];

                try
                {
                    var destination = Path.GetFullPath(Path.Combine(target, entry.FullName));
                    if (!destination.StartsWith(targetRoot, StringComparison.OrdinalIgnoreCase) &&
                        !string.Equals(destination, target, StringComparison.OrdinalIgnoreCase))
                    {
                        errors.Add($"{entry.FullName}: ruta fuera del destino (zip-slip).");
                        continue;
                    }

                    if (string.IsNullOrEmpty(entry.Name))
                    {
                        Directory.CreateDirectory(destination);
                        continue;
                    }

                    if (File.Exists(destination) && !request.Overwrite)
                    {
                        skipped++;
                        continue;
                    }

                    var directory = Path.GetDirectoryName(destination);
                    if (!string.IsNullOrEmpty(directory))
                        Directory.CreateDirectory(directory);

                    using (var input = entry.Open())
                    using (var output = new FileStream(destination, FileMode.Create, FileAccess.Write, FileShare.None))
                    {
                        var buffer = new byte[1 << 20];
                        int read;
                        while ((read = input.Read(buffer, 0, buffer.Length)) > 0)
                        {
                            token.ThrowIfCancellationRequested();
                            output.Write(buffer, 0, read);
                            doneBytes += read;
                            Publish(new OperationProgress
                            {
                                Operation = "unpack",
                                Phase = "running",
                                Current = i,
                                Total = entries.Count,
                                FileName = entry.Name,
                                BytesDone = doneBytes,
                                BytesTotal = totalBytes,
                                Percent = totalBytes > 0 ? Math.Clamp(doneBytes * 100.0 / totalBytes, 0, 100) : 0,
                                Message = "Descomprimiendo…"
                            });
                        }
                    }

                    extracted++;
                }
                catch (OperationCanceledException)
                {
                    throw;
                }
                catch (Exception ex)
                {
                    errors.Add($"{entry.FullName}: {ex.Message}");
                }
            }
        }, token);

        Publish(new OperationProgress
        {
            Operation = "unpack",
            Phase = "done",
            Current = entries.Count,
            Total = entries.Count,
            Percent = 100,
            Message = "Descompresión completada.",
            CanCancel = false
        }, force: true);

        return JsonUtil.Serialize(new
        {
            ok = true,
            canceled = false,
            extracted,
            skipped,
            errors,
            message = $"{extracted} archivo(s) extraído(s)."
        });
    }

    // ------------------------------------------------------------------ Utilidades

    private void PublishProgress(CopyContext context, bool force)
    {
        var percent = context.TotalBytes > 0
            ? Math.Clamp(context.BytesDone * 100.0 / context.TotalBytes, 0, 100)
            : context.TotalFiles > 0
                ? Math.Clamp(context.FilesDone * 100.0 / context.TotalFiles, 0, 100)
                : 0;

        Publish(new OperationProgress
        {
            Operation = context.Operation,
            Phase = "running",
            Current = context.FilesDone,
            Total = context.TotalFiles,
            FileName = context.CurrentFile,
            BytesDone = context.BytesDone,
            BytesTotal = context.TotalBytes,
            Percent = percent,
            Message = context.Operation == "move" ? "Moviendo…" : "Copiando…"
        }, force);
    }

    private void Publish(OperationProgress progress, bool force = false)
    {
        if (!force && _throttle.ElapsedMilliseconds < 120)
            return;

        _throttle.Restart();
        try
        {
            _sink.Publish(progress);
        }
        catch
        {
        }
    }

    private static bool SameVolume(string a, string b)
    {
        var rootA = Path.GetPathRoot(Path.GetFullPath(a));
        var rootB = Path.GetPathRoot(Path.GetFullPath(b));
        return string.Equals(rootA, rootB, StringComparison.OrdinalIgnoreCase);
    }

    private static bool IsInside(string candidate, string parent)
    {
        var normalizedParent = Path.GetFullPath(parent).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        var normalizedCandidate = Path.GetFullPath(candidate).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        return normalizedCandidate.StartsWith(normalizedParent, StringComparison.OrdinalIgnoreCase);
    }

    private static void TryCopyMetadata(string source, string destination)
    {
        try
        {
            File.SetLastWriteTime(destination, File.GetLastWriteTime(source));
            File.SetCreationTime(destination, File.GetCreationTime(source));
            File.SetAttributes(destination, File.GetAttributes(source));
        }
        catch
        {
        }
    }

    private static long TryLength(string path)
    {
        try { return new FileInfo(path).Length; }
        catch { return 0; }
    }

    private static void TryDeleteFile(string path)
    {
        try
        {
            if (File.Exists(path))
                File.Delete(path);
        }
        catch
        {
        }
    }

    private static string Error(string message) => JsonUtil.Serialize(new { ok = false, error = message });

    private sealed class CopyContext
    {
        public CancellationToken Token { get; init; }
        public bool Overwrite { get; init; }
        public string Operation { get; init; } = "copy";
        public int TotalFiles { get; set; }
        public long TotalBytes { get; set; }
        public int FilesDone { get; set; }
        public long BytesDone { get; set; }
        public string CurrentFile { get; set; } = "";
        public List<string> Skipped { get; } = new();
        public List<string> Errors { get; } = new();
    }
}
