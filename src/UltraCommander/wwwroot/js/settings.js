// UltraCommander — configuración persistente y diálogo de opciones.
// Copyright (c) 2026 Manuel Jhobanny Morillo Ordoñez. Licencia MIT.

import { app, settings } from "./state.js";
import { currentTab, render } from "./pane.js";
import { showModal, toast } from "./dialogs.js";
import { escapeHtml } from "./format.js";

const STORAGE_KEY = "uc.settings";

export function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}") || {};

    for (const key of ["startLeft", "startRight"]) {
      if (typeof saved[key] === "string") settings[key] = saved[key];
    }
    for (const key of ["restoreSession", "showHidden", "confirmDelete"]) {
      if (typeof saved[key] === "boolean") settings[key] = saved[key];
    }
    if (saved.theme === "light" || saved.theme === "dark") settings.theme = saved.theme;
    if (Array.isArray(saved.favorites)) {
      settings.favorites = saved.favorites.filter((path) => typeof path === "string" && path.trim());
    }
  } catch {
    // Una configuración corrupta no debe impedir el arranque.
  }

  return settings;
}

export function saveSettings() {
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      startLeft: settings.startLeft,
      startRight: settings.startRight,
      restoreSession: settings.restoreSession,
      showHidden: settings.showHidden,
      confirmDelete: settings.confirmDelete,
      theme: settings.theme,
      favorites: settings.favorites
    })
  );
}

export function applyTheme() {
  document.documentElement.dataset.theme = settings.theme;
}

function applySettings() {
  applyTheme();
  for (const pane of Object.values(app.panes)) render(pane);
}

function panePath(side) {
  const pane = app.panes[side];
  return pane ? currentTab(pane).path : "";
}

export function openSettings() {
  let favorites = [...settings.favorites];

  const favoriteRow = (path) => `
    <div class="fav-row">
      <span class="fav-path" title="${escapeHtml(path)}">${escapeHtml(path)}</span>
      <button class="fav-remove" type="button" data-remove="${escapeHtml(path)}" title="Quitar de favoritos">×</button>
    </div>`;

  const renderFavorites = (bodyEl) => {
    const list = bodyEl.querySelector("#settings-favorites");
    list.innerHTML = favorites.length
      ? favorites.map(favoriteRow).join("")
      : '<div class="empty-note">Sin rutas favoritas.</div>';

    list.querySelectorAll("[data-remove]").forEach((button) => {
      button.addEventListener("click", () => {
        favorites = favorites.filter((path) => path !== button.dataset.remove);
        renderFavorites(bodyEl);
      });
    });
  };

  const dialog = showModal({
    title: "Configuración",
    widthClass: "wide",
    body: `
      <div class="settings-grid">
        <div class="settings-section">
          <div class="settings-heading">Rutas de inicio</div>
          <div class="field">
            <label>Panel izquierdo</label>
            <div class="row-inline">
              <input class="input" id="set-start-left" spellcheck="false"
                value="${escapeHtml(settings.startLeft)}" placeholder="${escapeHtml(app.home || "Carpeta personal")}">
              <button class="btn" type="button" data-use="left">Actual</button>
            </div>
          </div>
          <div class="field">
            <label>Panel derecho</label>
            <div class="row-inline">
              <input class="input" id="set-start-right" spellcheck="false"
                value="${escapeHtml(settings.startRight)}" placeholder="${escapeHtml(app.home || "Carpeta personal")}">
              <button class="btn" type="button" data-use="right">Actual</button>
            </div>
          </div>
          <label class="check"><input type="checkbox" id="set-restore" ${settings.restoreSession ? "checked" : ""}>
            Restaurar la última sesión al iniciar</label>
          <div class="hint">Las rutas de inicio se usan cuando no se restaura la sesión.</div>
        </div>

        <div class="settings-section">
          <div class="settings-heading">Rutas favoritas</div>
          <div class="fav-list" id="settings-favorites"></div>
          <div class="row-inline">
            <input class="input" id="set-favorite" spellcheck="false" placeholder="Ruta para añadir">
            <button class="btn" type="button" id="set-add-favorite">Añadir</button>
          </div>
          <div class="row-inline">
            <button class="btn btn-ghost" type="button" data-add-pane="left">Añadir panel izquierdo</button>
            <button class="btn btn-ghost" type="button" data-add-pane="right">Añadir panel derecho</button>
          </div>
        </div>

        <div class="settings-section">
          <div class="settings-heading">Vista y comportamiento</div>
          <div class="field">
            <label for="set-theme">Tema</label>
            <select class="input" id="set-theme">
              <option value="light" ${settings.theme === "light" ? "selected" : ""}>Claro</option>
              <option value="dark" ${settings.theme === "dark" ? "selected" : ""}>Oscuro</option>
            </select>
          </div>
          <label class="check"><input type="checkbox" id="set-hidden" ${settings.showHidden ? "checked" : ""}>
            Mostrar archivos ocultos y del sistema</label>
          <label class="check"><input type="checkbox" id="set-confirm-delete" ${settings.confirmDelete ? "checked" : ""}>
            Pedir confirmación al eliminar</label>
        </div>
      </div>`,
    actions: [
      { label: "Cancelar", onClick: (close) => close() },
      {
        label: "Guardar",
        kind: "primary",
        onClick: (close) => {
          settings.startLeft = dialog.bodyEl.querySelector("#set-start-left").value.trim();
          settings.startRight = dialog.bodyEl.querySelector("#set-start-right").value.trim();
          settings.restoreSession = dialog.bodyEl.querySelector("#set-restore").checked;
          settings.showHidden = dialog.bodyEl.querySelector("#set-hidden").checked;
          settings.confirmDelete = dialog.bodyEl.querySelector("#set-confirm-delete").checked;
          settings.theme = dialog.bodyEl.querySelector("#set-theme").value;
          settings.favorites = [...favorites];
          saveSettings();
          applySettings();
          close();
          toast("Configuración guardada.", "success");
        }
      }
    ],
    onOpen: (entry) => {
      renderFavorites(entry.bodyEl);

      entry.bodyEl.querySelectorAll("[data-use]").forEach((button) => {
        button.addEventListener("click", () => {
          const input = entry.bodyEl.querySelector(button.dataset.use === "left" ? "#set-start-left" : "#set-start-right");
          input.value = panePath(button.dataset.use) || "";
        });
      });

      const addFavorite = (path) => {
        const clean = String(path || "").trim().replace(/[\\/]+$/, "");
        if (!clean) return;
        if (!favorites.some((existing) => existing.toLowerCase() === clean.toLowerCase())) {
          favorites.push(clean);
          renderFavorites(entry.bodyEl);
        }
      };

      entry.bodyEl.querySelector("#set-add-favorite").addEventListener("click", () => {
        const input = entry.bodyEl.querySelector("#set-favorite");
        addFavorite(input.value);
        input.value = "";
      });

      entry.bodyEl.querySelector("#set-favorite").addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          entry.bodyEl.querySelector("#set-add-favorite").click();
        }
      });

      entry.bodyEl.querySelectorAll("[data-add-pane]").forEach((button) => {
        button.addEventListener("click", () => addFavorite(panePath(button.dataset.addPane)));
      });
    }
  });

  return dialog.closed;
}
