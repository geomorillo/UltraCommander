// UltraCommander — recepción nativa de archivos arrastrados desde otras ventanas.
// Copyright (c) 2026 Manuel Jhobanny Morillo Ordoñez. Licencia MIT.

using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Text;
using System.Text.Json;
using WebDesktop.Core;
using IDataObject = System.Runtime.InteropServices.ComTypes.IDataObject;

namespace UltraCommander.Services;

/// <summary>
/// Registra un destino OLE sobre las ventanas del WebView2 para recibir archivos arrastrados
/// desde el Explorador, 7-Zip u otras aplicaciones y copiarlos a la carpeta del panel.
/// </summary>
public sealed class ExternalDropService : IDisposable
{
    private const int S_OK = 0;
    private const int DROPEFFECT_NONE = 0;
    private const int DROPEFFECT_COPY = 1;
    private const short CF_HDROP = 15;

    private readonly WebWindow _window;
    private readonly FileOperationService _operations;
    private readonly DropTarget _target;
    private readonly System.Windows.Forms.Timer _timer;
    private readonly HashSet<IntPtr> _registered = new();
    private readonly string _stagingRoot;
    private bool _dragActive;
    private long _lastHoverTick;
    private bool _disposed;

    public ExternalDropService(WebWindow window, FileOperationService operations)
    {
        _window = window;
        _operations = operations;
        _target = new DropTarget(this);
        _stagingRoot = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "UltraCommander",
            "drop-staging");

        try
        {
            if (Directory.Exists(_stagingRoot))
                Directory.Delete(_stagingRoot, recursive: true);
        }
        catch
        {
        }

        _timer = new System.Windows.Forms.Timer { Interval = 400 };
        _timer.Tick += (_, _) => ScanAndRegister();
        _timer.Start();
        ScanAndRegister();
    }

    /* ------------------------------------------------------------------ Registro OLE */

    private void ScanAndRegister()
    {
        if (_disposed || _dragActive) return;

        var handle = _window.WebViewHandle;
        if (handle == IntPtr.Zero) return;

        RegisterWindow(handle);
        EnumChildWindows(handle, (child, _) =>
        {
            RegisterWindow(child);
            return true;
        }, IntPtr.Zero);
    }

    private void RegisterWindow(IntPtr hwnd)
    {
        if (hwnd == IntPtr.Zero || _registered.Contains(hwnd)) return;

        try
        {
            // WebView2 registra su propio destino para abrir archivos en una ventana nueva.
            // Se revoca y se coloca el nuestro, igual que hacen los hosts nativos de WebView2.
            RevokeDragDrop(hwnd);
            if (RegisterDragDrop(hwnd, _target) == S_OK)
                _registered.Add(hwnd);
        }
        catch
        {
        }
    }

    public void Dispose()
    {
        if (_disposed) return;
        _disposed = true;
        _timer.Stop();
        _timer.Dispose();

        foreach (var hwnd in _registered)
        {
            try
            {
                RevokeDragDrop(hwnd);
            }
            catch
            {
            }
        }
        _registered.Clear();
    }

    /* ------------------------------------------------------------------ Retorno del arrastre */

    internal bool HasFiles(IDataObject? data)
    {
        if (data == null) return false;
        var format = FileFormat();
        try
        {
            return data.QueryGetData(ref format) == S_OK;
        }
        catch
        {
            return false;
        }
    }

    internal void OnDragEnter(POINT point)
    {
        _dragActive = true;
        Hover(point, force: true);
    }

    internal void OnDragMove(POINT point)
    {
        Hover(point, force: false);
    }

    internal void OnDragLeave()
    {
        _dragActive = false;
        RunScript("window.ucExternalDragLeave && window.ucExternalDragLeave();");
    }

    private void Hover(POINT point, bool force)
    {
        var now = Environment.TickCount64;
        if (!force && now - _lastHoverTick < 45) return;
        _lastHoverTick = now;

        var client = ClientPoint(point);
        RunScript(
            $"window.ucExternalDragOver && window.ucExternalDragOver({client.X}, {client.Y});");
    }

    internal void OnDrop(IDataObject? data, POINT point)
    {
        _dragActive = false;

        var paths = ReadPaths(data);
        if (paths.Count == 0)
        {
            RunScript("window.ucExternalDragLeave && window.ucExternalDragLeave();");
            return;
        }

        var client = ClientPoint(point);
        var staging = StageTemporarySources(paths);

        _window.BeginInvoke(new Action(async () =>
        {
            await ProcessDropAsync(staging.Sources, client, staging.Directory);
        }));
    }

    private async Task ProcessDropAsync(List<string> sources, Point client, string? staging)
    {
        string? target = null;
        try
        {
            var raw = await _window.EvaluateScriptAsync(
                $"window.ucExternalDragOver && window.ucExternalDragOver({client.X}, {client.Y})");
            target = ParseTarget(raw);
            await _window.ExecuteScriptAsync(
                "window.ucExternalDragLeave && window.ucExternalDragLeave();");

            if (string.IsNullOrWhiteSpace(target))
            {
                CleanupStaging(staging);
                await NotifyAsync(new { ok = false, error = "Suelta los elementos sobre un panel." });
                return;
            }

            if (!Directory.Exists(target))
            {
                CleanupStaging(staging);
                await NotifyAsync(new { ok = false, error = $"La carpeta de destino no existe: {target}" });
                return;
            }

            var json = JsonUtil.Serialize(new CopyMoveRequest
            {
                Sources = sources,
                Target = target,
                Overwrite = false
            });

            var result = await _operations.Copy(json);
            CleanupStaging(staging);
            await NotifyAsync(result, alreadyJson: true);
        }
        catch (Exception ex)
        {
            CleanupStaging(staging);
            await NotifyAsync(new { ok = false, error = ex.Message });
        }
    }

    private async Task NotifyAsync(object payload, bool alreadyJson = false)
    {
        try
        {
            var json = alreadyJson ? (string)payload : JsonUtil.Serialize(payload);
            await _window.ExecuteScriptAsync(
                $"window.ucExternalDropDone && window.ucExternalDropDone({json});");
        }
        catch
        {
        }
    }

    private void RunScript(string script)
    {
        try
        {
            _ = _window.ExecuteScriptAsync(script);
        }
        catch
        {
        }
    }

    private Point ClientPoint(POINT point)
    {
        try
        {
            return _window.PointToClient(new Point(point.X, point.Y));
        }
        catch
        {
            return new Point(point.X, point.Y);
        }
    }

    private static string? ParseTarget(string raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return null;

        try
        {
            using var document = JsonDocument.Parse(raw);
            var root = document.RootElement;
            if (root.ValueKind == JsonValueKind.String)
            {
                var inner = root.GetString();
                if (string.IsNullOrWhiteSpace(inner)) return null;
                using var innerDocument = JsonDocument.Parse(inner);
                return ReadPath(innerDocument.RootElement);
            }
            return ReadPath(root);
        }
        catch
        {
            return null;
        }
    }

    private static string? ReadPath(JsonElement element)
    {
        if (element.ValueKind == JsonValueKind.Object &&
            element.TryGetProperty("path", out var path) &&
            path.ValueKind == JsonValueKind.String)
        {
            return path.GetString();
        }
        return null;
    }

    /* ------------------------------------------------------------------ Lectura del IDataObject */

    private static FORMATETC FileFormat() => new()
    {
        cfFormat = CF_HDROP,
        ptd = IntPtr.Zero,
        dwAspect = DVASPECT.DVASPECT_CONTENT,
        lindex = -1,
        tymed = TYMED.TYMED_HGLOBAL
    };

    private static List<string> ReadPaths(IDataObject? data)
    {
        var paths = new List<string>();
        if (data == null) return paths;

        var format = FileFormat();
        try
        {
            if (data.QueryGetData(ref format) != S_OK) return paths;
            data.GetData(ref format, out var medium);
            try
            {
                var hDrop = medium.unionmember;
                if (hDrop == IntPtr.Zero) return paths;

                var count = DragQueryFile(hDrop, 0xFFFFFFFF, null, 0);
                for (uint index = 0; index < count; index++)
                {
                    var length = DragQueryFile(hDrop, index, null, 0);
                    if (length == 0) continue;

                    var buffer = new StringBuilder((int)length + 1);
                    if (DragQueryFile(hDrop, index, buffer, (uint)buffer.Capacity) == 0) continue;
                    var path = buffer.ToString();
                    if (!string.IsNullOrWhiteSpace(path)) paths.Add(path);
                }
            }
            finally
            {
                ReleaseStgMedium(ref medium);
            }
        }
        catch
        {
        }

        return paths;
    }

    /* ------------------------------------------------------------------ Temporales (7-Zip, etc.) */

    private sealed record StagedSources(List<string> Sources, string? Directory);

    private StagedSources StageTemporarySources(List<string> paths)
    {
        // 7-Zip extrae los archivos a %TEMP% y los borra al terminar el arrastre.
        // Por eso se copian de forma síncrona antes de que el origen reciba el final del OLE.
        if (!paths.Any(IsTemporaryPath))
            return new StagedSources(paths, null);

        var staging = Path.Combine(_stagingRoot, Guid.NewGuid().ToString("N"));

        try
        {
            Directory.CreateDirectory(staging);
            var staged = new List<string>();

            foreach (var path in paths)
            {
                if (!File.Exists(path) && !Directory.Exists(path)) continue;

                var name = Path.GetFileName(path.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar));
                if (string.IsNullOrEmpty(name)) continue;

                var destination = Path.Combine(staging, name);
                try
                {
                    if (Directory.Exists(path))
                        CopyDirectorySync(path, destination);
                    else
                        File.Copy(path, destination, overwrite: true);

                    if (File.Exists(destination) || Directory.Exists(destination))
                        staged.Add(destination);
                }
                catch
                {
                }
            }

            if (staged.Count > 0)
                return new StagedSources(staged, staging);
        }
        catch
        {
        }

        CleanupStaging(staging);
        return new StagedSources(paths, null);
    }

    private static void CopyDirectorySync(string source, string destination)
    {
        Directory.CreateDirectory(destination);

        foreach (var entry in Directory.EnumerateFileSystemEntries(source))
        {
            var attributes = File.GetAttributes(entry);
            if ((attributes & FileAttributes.ReparsePoint) != 0) continue;

            var target = Path.Combine(destination, Path.GetFileName(entry));
            if (Directory.Exists(entry))
                CopyDirectorySync(entry, target);
            else
                File.Copy(entry, target, overwrite: true);
        }
    }

    private static bool IsTemporaryPath(string path)
    {
        try
        {
            var temp = Path.GetFullPath(Path.GetTempPath()).TrimEnd('\\', '/') + Path.DirectorySeparatorChar;
            var full = Path.GetFullPath(path);
            return full.StartsWith(temp, StringComparison.OrdinalIgnoreCase);
        }
        catch
        {
            return false;
        }
    }

    private static void CleanupStaging(string? staging)
    {
        if (string.IsNullOrEmpty(staging)) return;
        try
        {
            if (Directory.Exists(staging))
                Directory.Delete(staging, recursive: true);
        }
        catch
        {
        }
    }

    /* ------------------------------------------------------------------ Interoperación OLE */

    [StructLayout(LayoutKind.Sequential)]
    internal struct POINT
    {
        public int X;
        public int Y;
    }

    [ComImport]
    [Guid("00000122-0000-0000-C000-000000000046")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IDropTarget
    {
        [PreserveSig]
        int DragEnter(
            [MarshalAs(UnmanagedType.Interface)] IDataObject pDataObj,
            int grfKeyState,
            POINT pt,
            ref int pdwEffect);

        [PreserveSig]
        int DragOver(int grfKeyState, POINT pt, ref int pdwEffect);

        [PreserveSig]
        int DragLeave();

        [PreserveSig]
        int Drop(
            [MarshalAs(UnmanagedType.Interface)] IDataObject pDataObj,
            int grfKeyState,
            POINT pt,
            ref int pdwEffect);
    }

    [ComVisible(true)]
    private sealed class DropTarget : IDropTarget
    {
        private readonly ExternalDropService _owner;
        private bool _valid;

        public DropTarget(ExternalDropService owner)
        {
            _owner = owner;
        }

        public int DragEnter(IDataObject pDataObj, int grfKeyState, POINT pt, ref int pdwEffect)
        {
            _valid = _owner.HasFiles(pDataObj);
            pdwEffect = _valid ? DROPEFFECT_COPY : DROPEFFECT_NONE;
            if (_valid) _owner.OnDragEnter(pt);
            return S_OK;
        }

        public int DragOver(int grfKeyState, POINT pt, ref int pdwEffect)
        {
            if (_valid) _owner.OnDragMove(pt);
            pdwEffect = _valid ? DROPEFFECT_COPY : DROPEFFECT_NONE;
            return S_OK;
        }

        public int DragLeave()
        {
            if (_valid) _owner.OnDragLeave();
            _valid = false;
            return S_OK;
        }

        public int Drop(IDataObject pDataObj, int grfKeyState, POINT pt, ref int pdwEffect)
        {
            var valid = _owner.HasFiles(pDataObj);
            pdwEffect = valid ? DROPEFFECT_COPY : DROPEFFECT_NONE;
            if (valid) _owner.OnDrop(pDataObj, pt);
            _valid = false;
            return S_OK;
        }
    }

    private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")]
    private static extern bool EnumChildWindows(IntPtr hWndParent, EnumWindowsProc lpEnumFunc, IntPtr lParam);

    [DllImport("ole32.dll")]
    private static extern int RegisterDragDrop(IntPtr hwnd, IDropTarget pDropTarget);

    [DllImport("ole32.dll")]
    private static extern int RevokeDragDrop(IntPtr hwnd);

    [DllImport("ole32.dll")]
    private static extern void ReleaseStgMedium(ref STGMEDIUM pmedium);

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    private static extern uint DragQueryFile(IntPtr hDrop, uint iFile, StringBuilder? lpszFile, uint cch);
}
