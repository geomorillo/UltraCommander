// Addon de ejemplo para UltraCommander.
// Copyright (c) 2026 Manuel Jhobanny Morillo Ordoñez. Licencia MIT.

export function activate(api) {
  return {
    async newFile(ctx) {
      const name = await api.prompt(api.t("addon.blankFile.promptTitle"), api.t("addon.blankFile.promptLabel"), "nuevo.txt");
      if (!name) return;

      const result = await api.call("fs.createFile", {
        path: ctx.pane.path,
        name,
        content: ""
      });

      api.toast(result.message);
      await api.refresh();
      await api.edit(result.path);
    }
  };
}
