// Addon de ejemplo para UltraCommander.
// Copyright (c) 2026 Manuel Jhobanny Morillo Ordoñez. Licencia MIT.

export function activate(api) {
  return {
    async copyPaths(ctx) {
      const paths = ctx.selection.length
        ? ctx.selection.map((entry) => entry.fullPath)
        : [ctx.pane.path];

      await api.call("app.clipboard", { text: paths.join("\r\n") });
      api.toast(api.t("addon.quickTools.pathsCopied", { count: paths.length }));
    },

    async terminal(ctx) {
      await api.call("app.run", {
        program: "cmd.exe",
        args: ["/k"],
        workingDirectory: ctx.pane.path
      });
    },

    async vscode(ctx) {
      await api.call("app.run", { program: "code", args: [ctx.pane.path] });
      api.toast(api.t("addon.quickTools.openingVscode"));
    }
  };
}
