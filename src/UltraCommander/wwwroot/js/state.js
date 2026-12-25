// UltraCommander — estado compartido de la aplicación.
// Copyright (c) 2026 Manuel Jhobanny Morillo Ordoñez. Licencia MIT.

export const app = {
  version: "1.0.0",
  panes: {},
  active: "left",
  addons: [],
  addonUrls: [],
  addonApiVersion: "1.0",
  busy: false,
  home: "",
  split: 0.5
};

export const settings = {
  startLeft: "",
  startRight: "",
  restoreSession: true,
  showHidden: true,
  confirmDelete: true,
  theme: "light",
  language: "es",
  favorites: []
};

export function activePane() {
  return app.panes[app.active];
}

export function otherPane() {
  return app.panes[app.active === "left" ? "right" : "left"];
}

export function setActive(side) {
  if (!app.panes[side] || app.active === side) return;
  app.active = side;

  for (const [key, pane] of Object.entries(app.panes)) {
    pane.el.classList.toggle("active", key === side);
  }
}
