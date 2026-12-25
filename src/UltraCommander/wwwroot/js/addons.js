// UltraCommander — carga y gestión de addons propios (API de WebDesktop).
// Copyright (c) 2026 Manuel Jhobanny Morillo Ordoñez. Licencia MIT.

import { call } from "./api.js";
import { activePane, app } from "./state.js";
import { escapeHtml } from "./format.js";
import { t } from "./i18n.js";
import { currentTab, selectedEntries, focusedEntry, refresh } from "./pane.js";
import {
  confirmAction,
  editor,
  nativeMessage,
  promptDialog,
  properties,
  showModal,
  showText,
  toast,
  viewer
} from "./dialogs.js";

function revokeAddonUrls() {
  for (const url of app.addonUrls) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Una URL ya revocada no debe impedir recargar el resto.
    }
  }
  app.addonUrls = [];
}

function paneContext() {
  const pane = activePane();
  const tab = currentTab(pane);

  const focus = focusedEntry(pane);

  return {
    pane: {
      side: pane.side,
      path: tab.path
    },
    selection: selectedEntries(pane).map((entry) => ({
      name: entry.name,
      fullPath: entry.fullPath,
      isDirectory: entry.isDirectory,
      size: entry.size
    })),
    focused: focus
      ? {
          name: focus.name,
          fullPath: focus.fullPath,
          isDirectory: focus.isDirectory,
          size: focus.size
        }
      : null
  };
}

function createAddonApi(addon) {
  return {
    version: app.addonApiVersion,
    t,
    call,
    toast: (message, kind = "info") => toast(message, kind),
    prompt: (title, label, value = "") =>
      promptDialog({ title, label, value, confirmLabel: t("dialog.accept") }),
    confirm: (message, title = addon.name) => confirmAction({ title, message }),
    message: (text, title = addon.name) => nativeMessage(text, title),
    showText: (title, text) => showText(title, text, { subtitle: addon.name }),
    refresh: async () => {
      await refresh(activePane());
    },
    edit: (path) => editor(path),
    view: (path) => viewer(path),
    properties: (path) => properties(path),
    getPaneContext: () => paneContext()
  };
}

export async function loadAddons() {
  revokeAddonUrls();

  let response = {};
  try {
    response = await call("addons.list");
  } catch (error) {
    toast(`No se pudieron cargar los addons: ${error.message}`, "error");
  }

  app.addons = (response.addons || []).map((addon) => ({ ...addon, handlers: null }));
  app.addonDirectories = response.directories || {};
  app.addonApiVersion = response.apiVersion || "1.0";

  for (const addon of app.addons) {
    if (addon.error || !addon.script) continue;

    try {
      const url = URL.createObjectURL(new Blob([addon.script], { type: "text/javascript" }));
      app.addonUrls.push(url);

      // Se ejecuta como módulo ES aislado; solo expone lo que devuelve activate().
      const module = await import(url);
      if (typeof module.activate !== "function") {
        throw new Error(t("addon.noActivate"));
      }

      const handlers = await module.activate(createAddonApi(addon));
      addon.handlers = handlers && typeof handlers === "object" ? handlers : {};
    } catch (error) {
      addon.runtimeError = error.message;
    }
  }

  renderAddonButtons();
}

function renderAddonButtons() {
  const root = document.getElementById("addon-buttons");
  root.innerHTML = "";

  for (const addon of app.addons) {
    if (!addon.handlers) continue;

    for (const button of addon.buttons || []) {
      if (button.scope !== "toolbar" && button.scope !== "both") continue;

      const element = document.createElement("button");
      element.type = "button";
      element.className = "tool addon-tool";
      element.title = t(button.title || "") || `${t(addon.name)} · ${t(button.label)}`;

      const icon = document.createElement("span");
      icon.className = "addon-icon";
      icon.textContent = button.icon || "◆";

      const label = document.createElement("span");
      label.textContent = t(button.label);

      element.append(icon, label);
      element.addEventListener("click", () => invokeAddonButton(addon, button.id));
      root.append(element);
    }
  }
}

export async function invokeAddonButton(addonOrId, buttonId) {
  const addon =
    typeof addonOrId === "string"
      ? app.addons.find((candidate) => candidate.id === addonOrId)
      : addonOrId;

  if (!addon) return;

  const handler = addon.handlers?.[buttonId];
  if (typeof handler !== "function") {
    toast(`${t("addon.notImplemented", { addon: t(addon.name), action: buttonId })}`, "error");
    return;
  }

  try {
    await handler(paneContext());
    await refresh(activePane());
  } catch (error) {
    toast(`${t(addon.name)}: ${error.message}`, "error", 5200);
  }
}

function addonCardHtml(addon) {
  const broken = Boolean(addon.error || addon.runtimeError || !addon.handlers);

  const buttons = (addon.buttons || [])
    .map(
      (button) => `<button class="btn" type="button" data-addon-run="${escapeHtml(addon.id)}"
        data-button="${escapeHtml(button.id)}" ${broken ? "disabled" : ""}>${escapeHtml(button.icon || "◆")} ${escapeHtml(t(button.label))}</button>`
    )
    .join("");

  const problem = addon.error || addon.runtimeError;

  return `
    <div class="addon-card">
      <div class="addon-head">
        <span class="addon-name">${escapeHtml(t(addon.name))}</span>
        <span class="addon-version">v${escapeHtml(addon.version || "1.0")}</span>
        <span class="addon-badge ${addon.source === "builtin" ? "builtin" : ""}">${addon.source === "builtin" ? t("addon.included") : t("addon.user")}</span>
      </div>
      ${addon.description ? `<div class="addon-desc">${escapeHtml(t(addon.description))}</div>` : ""}
      <div class="addon-meta">${escapeHtml(addon.author || t("addon.unknownAuthor"))} · ${escapeHtml(addon.directory || "")}</div>
      ${problem ? `<div class="addon-error">${escapeHtml(problem)}</div>` : ""}
      <div class="addon-actions">
        ${buttons}
        <button class="btn btn-ghost" type="button" data-addon-folder="${escapeHtml(addon.id)}">${t("addon.openFolder")}</button>
      </div>
    </div>`;
}

export function openAddonManager() {
  const directories = app.addonDirectories || {};

  const cards =
    app.addons.map(addonCardHtml).join("") ||
    `<div class="empty-note">${t("addon.empty")}</div>`;

  showModal({
    title: t("addon.title"),
    subtitle: `${app.addons.length} addon(s) · API ${app.addonApiVersion}`,
    widthClass: "wide",
    body: `
      <p class="dialog-message">${t("addon.descriptionText")}</p>
      <div class="addon-dirs">
        ${directories.user ? `<span class="addon-dir">${t("addon.userDirectory")}: ${escapeHtml(directories.user)}</span>` : ""}
        ${directories.builtin ? `<span class="addon-dir">${t("addon.includedDirectory")}: ${escapeHtml(directories.builtin)}</span>` : ""}
      </div>
      <div class="addon-list">${cards}</div>`,
    actions: [
      {
        label: t("addon.openUserFolder"),
        onClick: async () => {
          try {
            await call("addons.openFolder", { scope: "user" });
          } catch (error) {
            toast(error.message, "error");
          }
        }
      },
      {
        label: t("addon.reload"),
        kind: "primary",
        onClick: async (close) => {
          await loadAddons();
          close();
          toast(t("addon.reloaded"), "success");
        }
      },
      { label: t("dialog.close"), onClick: (close) => close() }
    ],
    onOpen: (entry) => {
      entry.bodyEl.querySelectorAll("[data-addon-run]").forEach((button) => {
        button.addEventListener("click", () => {
          const addon = app.addons.find((candidate) => candidate.id === button.dataset.addonRun);
          if (addon) invokeAddonButton(addon, button.dataset.button);
        });
      });

      entry.bodyEl.querySelectorAll("[data-addon-folder]").forEach((button) => {
        button.addEventListener("click", async () => {
          const addon = app.addons.find((candidate) => candidate.id === button.dataset.addonFolder);
          if (!addon) return;
          try {
            await call("app.reveal", { path: addon.directory });
          } catch (error) {
            toast(error.message, "error");
          }
        });
      });
    }
  });
}
