// UltraCommander — acciones de la barra, teclado y menús contextuales.
// Copyright (c) 2026 Manuel Jhobanny Morillo Ordoñez. Licencia MIT.

import { call } from "./api.js";
import { basename, dirname, joinPath, pluralize } from "./format.js";
import { activePane, app, otherPane, settings } from "./state.js";
import { t } from "./i18n.js";
import { openMenu, menuItem, menuSeparator } from "./menu.js";
import {
  addTab,
  closeTab,
  currentTab,
  focusPath,
  focusRows,
  focusedEntry,
  goBack,
  goForward,
  goUp,
  navigate,
  openItem,
  refresh,
  refreshBoth,
  selectAll,
  selectedEntries
} from "./pane.js";
import {
  about,
  copyMoveDialog,
  deleteDialog,
  editor,
  nativeMessage,
  openWith,
  packDialog,
  promptDialog,
  properties,
  searchDialog,
  toast,
  unpackDialog,
  viewer
} from "./dialogs.js";

export async function runAction(name) {
  try {
    switch (name) {
      case "refresh":
        await refresh(activePane());
        break;
      case "view":
        await viewSelection();
        break;
      case "edit":
        await editSelection();
        break;
      case "copy":
        await transfer("copy");
        break;
      case "move":
        await transfer("move");
        break;
      case "mkdir":
        await createFolder();
        break;
      case "rename":
        await renameEntry();
        break;
      case "delete":
        await removeEntries();
        break;
      case "pack":
        await packEntries();
        break;
      case "unpack":
        await unpackEntry();
        break;
      case "search":
        await searchFiles();
        break;
      case "properties":
        await showProperties();
        break;
      case "explorer":
        await revealSelection();
        break;
      case "about":
        await about();
        break;
      case "addons": {
        const module = await import("./addons.js");
        module.openAddonManager();
        break;
      }
      case "settings": {
        const module = await import("./settings.js");
        module.openSettings();
        break;
      }
      case "back":
        goBack(activePane());
        break;
      case "forward":
        goForward(activePane());
        break;
      case "up":
        await goUp(activePane());
        break;
      case "tab-new":
        addTab(activePane());
        break;
      case "tab-close": {
        const pane = activePane();
        await closeTab(pane, pane.tabIndex);
        break;
      }
      case "select-all":
        selectAll(activePane());
        break;
      default:
        break;
    }
  } catch (error) {
    toast(error.message, "error");
  }
}

function targets(pane) {
  const selected = selectedEntries(pane);
  if (selected.length) return selected;
  const focused = focusedEntry(pane);
  return focused ? [focused] : [];
}

async function viewSelection() {
  const pane = activePane();
  const entry = focusedEntry(pane) || selectedEntries(pane)[0];
  if (!entry) {
    toast(t("action.selectFileToView"), "info");
    return;
  }
  if (entry.isDirectory) {
    toast(t("action.foldersNotPreview"), "info");
    return;
  }
  await viewer(entry.fullPath);
}

async function editSelection() {
  const pane = activePane();
  const entry = focusedEntry(pane) || selectedEntries(pane)[0];
  if (!entry) {
    toast(t("action.selectTextFile"), "info");
    return;
  }
  if (entry.isDirectory) {
    toast(t("action.selectFileNotFolder"), "info");
    return;
  }
  await editor(entry.fullPath);
}

/* ------------------------------------------------------------------ Copiar / mover */

function normalizePath(path) {
  return String(path || "").replace(/[\\/]+$/, "").toLowerCase();
}

function isSameDir(a, b) {
  return normalizePath(a) === normalizePath(b);
}

function isInside(path, parent) {
  const candidate = normalizePath(path);
  const base = normalizePath(parent);
  return Boolean(base) && (candidate === base || candidate.startsWith(`${base}\\`));
}

async function findConflicts(entries, target) {
  try {
    const listing = await call("fs.list", { path: target });
    const names = new Set((listing.entries || []).map((entry) => entry.name.toLowerCase()));
    return entries.filter((entry) => names.has(basename(entry.fullPath).toLowerCase()));
  } catch {
    return [];
  }
}

async function transfer(mode) {
  const pane = activePane();
  const destinationPane = otherPane();
  const entries = targets(pane);
  const targetPath = currentTab(destinationPane).path;

  if (!entries.length) {
    toast(t("action.selectAtLeastOne"), "info");
    return;
  }
  if (!targetPath) {
    toast(t("action.invalidTargetPanel"), "error");
    return;
  }

  const block = entries.find(
    (entry) => entry.isDirectory && isInside(targetPath, entry.fullPath)
  );
  if (block) {
    toast(t("action.destinationInsideMoved"), "error");
    return;
  }

  const answer = await copyMoveDialog({ mode, defaultTarget: targetPath, entries });
  if (!answer) return;

  if (entries.every((entry) => isSameDir(dirname(entry.fullPath), answer.target))) {
    toast(t("action.sameFolders"), "error");
    return;
  }

  let overwrite = Boolean(answer.overwrite);
  const conflicts = await findConflicts(entries, answer.target);

  if (conflicts.length && !overwrite) {
    const response = await nativeMessage(
      `${conflicts.length} de ${entries.length} elemento(s) ya existen en:\n${answer.target}\n\n¿Sobrescribir los existentes?`,
      mode === "move" ? t("action.confirmMove") : t("action.confirmCopy"),
      "YesNo",
      "Warning"
    );
    if (response !== "Yes") return;
    overwrite = true;
  }

  const result = await call(mode === "move" ? "op.move" : "op.copy", {
    sources: entries.map((entry) => entry.fullPath),
    target: answer.target,
    overwrite
  });

  await refreshBoth();
  reportResult(result, mode === "move" ? t("action.moved") : t("action.copied"));
}

export async function dragTransfer({ entries, targetPath, mode }) {
  const target = String(targetPath || "").trim();
  if (!target) {
    toast(t("action.invalidDestination"), "error");
    return;
  }

  const pending = (entries || []).filter(
    (entry) => !isSameDir(dirname(entry.fullPath), target)
  );
  if (!pending.length) {
    toast(t("action.alreadyInFolder"), "info");
    return;
  }

  const block = pending.find(
    (entry) => entry.isDirectory && isInside(target, entry.fullPath)
  );
  if (block) {
    toast(
      mode === "move"
        ? t("action.cannotMoveIntoItself")
        : t("action.cannotCopyIntoItself"),
      "error"
    );
    return;
  }

  let overwrite = false;
  const conflicts = await findConflicts(pending, target);
  if (conflicts.length) {
    const response = await nativeMessage(
      `${conflicts.length} de ${pending.length} elemento(s) ya existen en:\n${target}\n\n¿Sobrescribir los existentes?`,
      mode === "move" ? t("action.confirmMove") : t("action.confirmCopy"),
      "YesNo",
      "Warning"
    );
    if (response !== "Yes") return;
    overwrite = true;
  }

  const result = await call(mode === "move" ? "op.move" : "op.copy", {
    sources: pending.map((entry) => entry.fullPath),
    target,
    overwrite
  });

  await refreshBoth();
  reportResult(result, mode === "move" ? t("action.moved") : t("action.copied"));
}

/* ------------------------------------------------------------------ Carpetas y renombrado */

async function createFolder() {
  const pane = activePane();
  const tab = currentTab(pane);
  if (!tab.path) {
    toast(t("action.openFolderFirst"), "info");
    return;
  }

  const name = await promptDialog({
    title: t("action.newFolder"),
    label: t("action.folderName"),
    value: t("action.newFolder"),
    confirmLabel: t("action.create")
  });
  if (!name) return;

  const result = await call("fs.createFolder", { path: tab.path, name });
  await refresh(pane, basename(result.path), true);
  toast(result.message, "success");
}

async function renameEntry() {
  const pane = activePane();
  const entries = targets(pane);
  if (entries.length !== 1) {
    toast(t("action.selectSingleToRename"), "info");
    return;
  }

  const entry = entries[0];
  const name = await promptDialog({
    title: t("action.rename"),
    label: `Nuevo nombre para «${entry.name}»`,
    value: entry.name,
    confirmLabel: t("action.rename")
  });

  if (!name || name === entry.name) return;

  const result = await call("fs.rename", { path: entry.fullPath, newName: name });
  await refresh(pane, basename(result.path), true);
  toast(result.message, "success");
}

async function removeEntries() {
  const pane = activePane();
  const entries = targets(pane);
  if (!entries.length) {
    toast(t("action.selectAtLeastOne"), "info");
    return;
  }

  let recycle = true;
  if (settings.confirmDelete) {
    const options = await deleteDialog(entries);
    if (!options) return;
    recycle = options.recycle;
  }

  const result = await call("op.delete", {
    sources: entries.map((entry) => entry.fullPath),
    recycle
  });

  await refreshBoth();
  reportResult(result, t("action.deleted"));
}

/* ------------------------------------------------------------------ ZIP */

async function fileExists(path) {
  try {
    await call("fs.properties", { path });
    return true;
  } catch {
    return false;
  }
}

async function packEntries() {
  const pane = activePane();
  const entries = targets(pane);
  if (!entries.length) {
    toast(t("action.selectAtLeastOne"), "info");
    return;
  }

  const single = entries.length === 1 ? entries[0] : null;
  const baseName = single
    ? single.isDirectory
      ? single.name
      : single.name.replace(/\.[^.]+$/, "")
    : basename(currentTab(pane).path) || t("action.defaultFileName");

  const defaultTarget = currentTab(otherPane()).path || currentTab(pane).path;
  const answer = await packDialog(joinPath(defaultTarget, `${baseName || t("action.defaultFileName")}.zip`));
  if (!answer) return;

  let overwrite = Boolean(answer.overwrite);
  if (!overwrite && (await fileExists(answer.zipPath))) {
    const response = await nativeMessage(
      `El archivo ZIP ya existe:\n${answer.zipPath}\n\n¿Sobrescribirlo?`,
      t("action.confirmCompression"),
      "YesNo",
      "Warning"
    );
    if (response !== "Yes") return;
    overwrite = true;
  }

  const result = await call("op.pack", {
    sources: entries.map((entry) => entry.fullPath),
    zipPath: answer.zipPath,
    overwrite
  });

  await refreshBoth();
  reportResult(result, t("action.compressed"));
}

async function unpackEntry() {
  const pane = activePane();
  const entry = focusedEntry(pane) || selectedEntries(pane).find((candidate) => !candidate.isDirectory);

  if (!entry) {
    toast(t("action.selectZip"), "info");
    return;
  }
  if (entry.isDirectory || !/\.zip$/i.test(entry.fullPath)) {
    toast(t("action.onlyZipAllowed"), "info");
    return;
  }

  const destination = currentTab(otherPane()).path || currentTab(pane).path;
  const answer = await unpackDialog(entry.fullPath, destination);
  if (!answer) return;

  const result = await call("op.unpack", {
    zipPath: entry.fullPath,
    target: answer.target,
    overwrite: answer.overwrite
  });

  await refreshBoth();
  reportResult(result, t("action.extracted"));
}

/* ------------------------------------------------------------------ Búsqueda y propiedades */

async function searchFiles() {
  const pane = activePane();
  const picked = await searchDialog(currentTab(pane).path);
  if (!picked) return;

  if (picked.isDirectory) {
    await navigate(pane, picked.fullPath, { push: true });
    return;
  }

  await navigate(pane, picked.dir, { push: true });
  await focusPath(pane, picked.fullPath);
  focusRows(pane);
}

async function showProperties() {
  const pane = activePane();
  const entry = focusedEntry(pane);
  await properties(entry ? entry.fullPath : currentTab(pane).path);
}

async function revealSelection() {
  const pane = activePane();
  const entry = focusedEntry(pane);
  try {
    await call("app.reveal", { path: entry ? entry.fullPath : currentTab(pane).path });
  } catch (error) {
    toast(error.message, "error");
  }
}

async function copyPath(text) {
  if (!text) return;
  try {
    await call("app.clipboard", { text });
    toast(t("action.pathCopied"), "success");
  } catch (error) {
    toast(error.message, "error");
  }
}

function reportResult(result, fallback) {
  if (result.canceled) {
    toast(t("action.operationCancelled"), "info");
    return;
  }

  const message = result.message || `${fallback}.`;
  const errors = Array.isArray(result.errors) ? result.errors : [];
  const skipped = Array.isArray(result.skipped) ? result.skipped : [];

  if (errors.length) {
    toast(`${message} · ${pluralize(errors.length, "error", "errors")}`, "error", 5200);
    console.warn("UltraCommander:", errors);
  } else if (skipped.length) {
    toast(`${message} · ${pluralize(skipped.length, "skipped", "skipped")}`, "info", 4200);
  } else {
    toast(message, "success");
  }
}

/* ------------------------------------------------------------------ Arrastre externo */

function clearExternalDropHover() {
  for (const element of document.querySelectorAll(".rows.drop-active")) {
    element.classList.remove("drop-active");
  }
  for (const element of document.querySelectorAll(".row.drop-hover")) {
    element.classList.remove("drop-hover");
  }
}

// Devuelve la carpeta del panel que está debajo del puntero y resalta el destino.
export function externalDragOver(clientX, clientY) {
  const ratio = window.devicePixelRatio || 1;
  const x = clientX / ratio;
  const y = clientY / ratio;
  clearExternalDropHover();

  const element = document.elementFromPoint(x, y);
  const paneEl = element instanceof Element ? element.closest(".pane") : null;
  if (!paneEl) return null;

  const pane = app.panes[paneEl.dataset.side];
  const tab = pane && currentTab(pane);
  if (!tab || !tab.path) return null;

  pane.rowsEl.classList.add("drop-active");
  let target = tab.path;

  const row = element.closest(".row");
  if (row) {
    const item = tab._items[Number(row.dataset.index)];
    if (item && !item.isUp && item.isDirectory) {
      target = item.fullPath;
      row.classList.add("drop-hover");
    }
  }

  return { path: target, side: pane.side };
}

export function externalDragLeave() {
  clearExternalDropHover();
}

export async function externalDropDone(result) {
  clearExternalDropHover();

  if (!result || result.ok === false) {
    toast(result?.error || t("action.couldNotCopy"), "error");
    return;
  }

  await refreshBoth();
  reportResult(result, t("action.copied"));
}

/* ------------------------------------------------------------------ Menús contextuales */

export function openRowMenu(pane, point) {
  const menu = openMenu(point);
  const selection = selectedEntries(pane);
  const entry = focusedEntry(pane);
  const count = selection.length || (entry ? 1 : 0);
  const isZip = Boolean(entry && !entry.isDirectory && /\.zip$/i.test(entry.fullPath));
  const paths = selection.length
    ? selection.map((item) => item.fullPath)
    : entry
      ? [entry.fullPath]
      : [currentTab(pane).path];

  menuItem(menu, {
    label: t("action.open"),
    key: "Enter",
    disabled: !entry,
    onClick: () => entry && openItem(pane, entry)
  });
  menuItem(menu, {
    label: t("action.openWith"),
    disabled: !entry || entry.isDirectory,
    onClick: () => entry && openWith(entry.fullPath)
  });
  menuItem(menu, {
    label: t("action.view"),
    key: "F3",
    disabled: !entry || entry.isDirectory,
    onClick: () => runAction("view")
  });
  menuItem(menu, {
    label: t("action.edit"),
    key: "F4",
    disabled: !entry || entry.isDirectory,
    onClick: () => runAction("edit")
  });

  menuSeparator(menu);

  menuItem(menu, {
    label: count > 1 ? t("action.copyItemsToOtherPanel", { count }) : t("action.copyToOtherPanel"),
    key: "F5",
    disabled: count === 0,
    onClick: () => runAction("copy")
  });
  menuItem(menu, {
    label: count > 1 ? t("action.moveItemsToOtherPanel", { count }) : t("action.moveToOtherPanel"),
    key: "F6",
    disabled: count === 0,
    onClick: () => runAction("move")
  });
  menuItem(menu, {
    label: t("action.rename"),
    key: t("shortcut.shiftF6"),
    disabled: count !== 1,
    onClick: () => runAction("rename")
  });
  menuItem(menu, {
    label: t("action.delete"),
    key: "F8",
    danger: true,
    disabled: count === 0,
    onClick: () => runAction("delete")
  });

  menuSeparator(menu);

  menuItem(menu, {
    label: t("action.compressZip"),
    key: "Alt+F5",
    disabled: count === 0,
    onClick: () => runAction("pack")
  });
  menuItem(menu, {
    label: t("action.extractZip"),
    key: "Alt+F9",
    disabled: !isZip,
    onClick: () => runAction("unpack")
  });

  menuSeparator(menu);

  menuItem(menu, {
    label: t("action.properties"),
    key: "Alt+Enter",
    onClick: () => runAction("properties")
  });
  menuItem(menu, {
    label: paths.length > 1 ? t("action.copyPaths") : t("action.copyPath"),
    onClick: () => copyPath(paths.join("\r\n"))
  });
  menuItem(menu, {
    label: t("action.showInExplorer"),
    onClick: () => revealSelection()
  });
}

export function openBackgroundMenu(pane, point) {
  const menu = openMenu(point);
  const tab = currentTab(pane);

  menuItem(menu, {
    label: t("action.refresh"),
    key: "F2",
    onClick: () => runAction("refresh")
  });
  menuItem(menu, {
    label: t("action.newFolder"),
    key: "F7",
    onClick: () => runAction("mkdir")
  });
  menuItem(menu, {
    label: t("action.newTab"),
    key: "Ctrl+T",
    onClick: () => addTab(pane)
  });

  menuSeparator(menu);

  menuItem(menu, {
    label: t("action.copyFolderPath"),
    onClick: () => copyPath(tab.path)
  });
  menuItem(menu, {
    label: t("action.openInExplorer"),
    onClick: () => {
      call("app.reveal", { path: tab.path }).catch((error) => toast(error.message, "error"));
    }
  });

  menuSeparator(menu);

  menuItem(menu, {
    label: t("action.folderProperties"),
    onClick: () => properties(tab.path)
  });
}
