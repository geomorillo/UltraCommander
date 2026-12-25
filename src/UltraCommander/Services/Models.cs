// UltraCommander — gestor de archivos de doble panel sobre WebDesktop.
// Copyright (c) 2026 Manuel Jhobanny Morillo Ordoñez. Licencia MIT.

namespace UltraCommander.Services;

public sealed class ListRequest
{
    public string Path { get; set; } = "";
}

public sealed class ResolveRequest
{
    public string Base { get; set; } = "";
    public string Path { get; set; } = "";
}

public sealed class CreateFolderRequest
{
    public string Path { get; set; } = "";
    public string Name { get; set; } = "";
}

public sealed class CreateFileRequest
{
    public string Path { get; set; } = "";
    public string Name { get; set; } = "";
    public string Content { get; set; } = "";
}

public sealed class HashRequest
{
    public List<string> Paths { get; set; } = new();
    public string Algorithm { get; set; } = "SHA256";
}

public sealed class RunRequest
{
    public string Program { get; set; } = "";
    public List<string> Args { get; set; } = new();
    public string WorkingDirectory { get; set; } = "";
}

public sealed class RenameRequest
{
    public string Path { get; set; } = "";
    public string NewName { get; set; } = "";
}

public sealed class PathRequest
{
    public string Path { get; set; } = "";
}

public sealed class FileViewRequest
{
    public string Path { get; set; } = "";
}

public sealed class TextFileRequest
{
    public string Path { get; set; } = "";
    public string Content { get; set; } = "";
}

public sealed class TitleRequest
{
    public string Title { get; set; } = "";
}

public sealed class SearchRequest
{
    public string Root { get; set; } = "";
    public string Pattern { get; set; } = "*";
    public bool Recursive { get; set; } = true;
    public int MaxResults { get; set; } = 3000;
}

public sealed class CopyMoveRequest
{
    public List<string> Sources { get; set; } = new();
    public string Target { get; set; } = "";
    public bool Overwrite { get; set; }
}

public sealed class DeleteRequest
{
    public List<string> Sources { get; set; } = new();
    public bool Recycle { get; set; } = true;
}

public sealed class PackRequest
{
    public List<string> Sources { get; set; } = new();
    public string ZipPath { get; set; } = "";
    public bool Overwrite { get; set; }
}

public sealed class UnpackRequest
{
    public string ZipPath { get; set; } = "";
    public string Target { get; set; } = "";
    public bool Overwrite { get; set; }
}

public sealed class OpenRequest
{
    public string Path { get; set; } = "";
}

public sealed class OpenWithRequest
{
    public string Path { get; set; } = "";
    public string Program { get; set; } = "";
    public string Args { get; set; } = "";
}

public sealed class ClipboardRequest
{
    public string Text { get; set; } = "";
}

public sealed class AddonFolderRequest
{
    public string Scope { get; set; } = "user";
}
