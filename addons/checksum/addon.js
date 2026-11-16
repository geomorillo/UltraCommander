// Addon de ejemplo para UltraCommander.
// Copyright (c) 2026 Manuel Jhobanny Morillo Ordoñez. Licencia MIT.

export function activate(api) {
  return {
    async sha256(ctx) {
      const targets = ctx.selection
        .filter((entry) => !entry.isDirectory)
        .map((entry) => entry.fullPath);

      if (targets.length === 0) {
        api.toast("Selecciona al menos un archivo.");
        return;
      }

      const result = await api.call("fs.hash", { paths: targets, algorithm: "SHA256" });
      const lines = result.results
        .map((item) => item.error ? `${item.name}: ${item.error}` : `${item.hash}  ${item.name}`)
        .join("\n");

      api.showText(`SHA-256 (${result.algorithm})`, lines);
    }
  };
}
