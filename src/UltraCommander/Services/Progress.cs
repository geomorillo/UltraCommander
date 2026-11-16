// UltraCommander — gestor de archivos de doble panel sobre WebDesktop.
// Copyright (c) 2026 Manuel Jhobanny Morillo Ordoñez. Licencia MIT.

namespace UltraCommander.Services;

public interface IProgressSink
{
    void Publish(object payload);
}

public sealed class OperationProgress
{
    public string Operation { get; init; } = "";
    public string Phase { get; init; } = "running";
    public int Current { get; init; }
    public int Total { get; init; }
    public string FileName { get; init; } = "";
    public long BytesDone { get; init; }
    public long BytesTotal { get; init; }
    public double Percent { get; init; }
    public string? Message { get; init; }
    public bool CanCancel { get; init; } = true;
}
