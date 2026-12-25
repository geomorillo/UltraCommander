// UltraCommander — acciones de la barra, teclado y menús contextuales.
// Copyright (c) 2026 Manuel Jhobanny Morillo Ordoñez. Licencia MIT.

import { call } from "./api.js";
import { basename, dirname, joinPath, pluralize } from "./format.js";
import { activePane, app, otherPane, settings } from "./state.js";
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
    toast("Selecciona un archivo para verlo.", "info");
    return;
  }
  if (entry.isDirectory) {
    toast("Las carpetas no se pueden previsualizar. Ábrelas con Enter.", "info");
    return;
  }
  await viewer(entry.fullPath);
}

async function editSelection() {
  const pane = activePane();
  const entry = focusedEntry(pane) || selectedEntries(pane)[0];
  if (!entry) {
    toast("Selecciona un archivo de texto para editarlo.", "info");
    return;
  }
  if (entry.isDirectory) {
    toast("Selecciona un archivo, no una carpeta.", "info");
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
    toast("Selecciona al menos un elemento.", "info");
    return;
  }
  if (!targetPath) {
    toast("El panel de destino no tiene una carpeta válida.", "error");
    return;
  }

  const block = entries.find(
    (entry) => entry.isDirectory && isInside(targetPath, entry.fullPath)
  );
  if (block) {
    toast("La carpeta de destino está dentro de un elemento que se va a mover.", "error");
    return;
  }

  const answer = await copyMoveDialog({ mode, defaultTarget: targetPath, entries });
  if (!answer) return;

  if (entries.every((entry) => isSameDir(dirname(entry.fullPath), answer.target))) {
    toast("La carpeta de origen y la de destino son la misma.", "error");
    return;
  }

  let overwrite = Boolean(answer.overwrite);
  const conflicts = await findConflicts(entries, answer.target);

  if (conflicts.length && !overwrite) {
    const response = await nativeMessage(
      `${conflicts.length} de ${entries.length} elemento(s) ya existen en:\n${answer.target}\n\n¿Sobrescribir los existentes?`,
      mode === "move" ? "Confirmar movimiento" : "Confirmar copia",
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
  reportResult(result, mode === "move" ? "Movido" : "Copiado");
}

export async function dragTransfer({ entries, targetPath, mode }) {
  const target = String(targetPath || "").trim();
  if (!target) {
    toast("El destino no es una carpeta válida.", "error");
    return;
  }

  const pending = (entries || []).filter(
    (entry) => !isSameDir(dirname(entry.fullPath), target)
  );
  if (!pending.length) {
    toast("Los elementos ya están en esa carpeta.", "info");
    return;
  }

  const block = pending.find(
    (entry) => entry.isDirectory && isInside(target, entry.fullPath)
  );
  if (block) {
    toast(
      mode === "move"
        ? "No se puede mover una carpeta dentro de sí misma."
        : "No se puede copiar una carpeta dentro de sí misma.",
      "error"
    );
    return;
  }

  let overwrite = false;
  const conflicts = await findConflicts(pending, target);
  if (conflicts.length) {
    const response = await nativeMessage(
      `${conflicts.length} de ${pending.length} elemento(s) ya existen en:\n${target}\n\n¿Sobrescribir los existentes?`,
      mode === "move" ? "Confirmar movimiento" : "Confirmar copia",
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
  reportResult(result, mode === "move" ? "Movido" : "Copiado");
}

/* ------------------------------------------------------------------ Carpetas y renombrado */

async function createFolder() {
  const pane = activePane();
  const tab = currentTab(pane);
  if (!tab.path) {
    toast("Abre una carpeta primero.", "info");
    return;
  }

  const name = await promptDialog({
    title: "Nueva carpeta",
    label: "Nombre de la carpeta",
    value: "Nueva carpeta",
    confirmLabel: "Crear"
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
    toast("Selecciona un único elemento para renombrar.", "info");
    return;
  }

  const entry = entries[0];
  const name = await promptDialog({
    title: "Renombrar",
    label: `Nuevo nombre para «${entry.name}»`,
    value: entry.name,
    confirmLabel: "Renombrar"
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
    toast("Selecciona al menos un elemento.", "info");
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
  reportResult(result, "Eliminado");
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
    toast("Selecciona al menos un elemento.", "info");
    return;
  }

  const single = entries.length === 1 ? entries[0] : null;
  const baseName = single
    ? single.isDirectory
      ? single.name
      : single.name.replace(/\.[^.]+$/, "")
    : basename(currentTab(pane).path) || "archivo";

  const defaultTarget = currentTab(otherPane()).path || currentTab(pane).path;
  const answer = await packDialog(joinPath(defaultTarget, `${baseName || "archivo"}.zip`));
  if (!answer) return;

  let overwrite = Boolean(answer.overwrite);
  if (!overwrite && (await fileExists(answer.zipPath))) {
    const response = await nativeMessage(
      `El archivo ZIP ya existe:\n${answer.zipPath}\n\n¿Sobrescribirlo?`,
      "Confirmar compresión",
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
  reportResult(result, "Comprimido");
}

async function unpackEntry() {
  const pane = activePane();
  const entry = focusedEntry(pane) || selectedEntries(pane).find((candidate) => !candidate.isDirectory);

  if (!entry) {
    toast("Selecciona un archivo ZIP.", "info");
    return;
  }
  if (entry.isDirectory || !/\.zip$/i.test(entry.fullPath)) {
    toast("Solo se admiten archivos ZIP.", "info");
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
  reportResult(result, "Extraído");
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
    toast("Ruta copiada al portapapeles.", "success");
  } catch (error) {
    toast(error.message, "error");
  }
}

function reportResult(result, fallback) {
  if (result.canceled) {
    toast("Operación cancelada.", "info");
    return;
  }

  const message = result.message || `${fallback}.`;
  const errors = Array.isArray(result.errors) ? result.errors : [];
  const skipped = Array.isArray(result.skipped) ? result.skipped : [];

  if (errors.length) {
    toast(`${message} · ${pluralize(errors.length, "error", "errores")}`, "error", 5200);
    console.warn("UltraCommander:", errors);
  } else if (skipped.length) {
    toast(`${message} · ${pluralize(skipped.length, "omitido", "omitidos")}`, "info", 4200);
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
    toast(result?.error || "No se pudo copiar el elemento.", "error");
    return;
  }

  await refreshBoth();
  reportResult(result, "Copiado");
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
    label: "Abrir",
    key: "Enter",
    disabled: !entry,
    onClick: () => entry && openItem(pane, entry)
  });
  menuItem(menu, {
    label: "Abrir con…",
    disabled: !entry || entry.isDirectory,
    onClick: () => entry && openWith(entry.fullPath)
  });
  menuItem(menu, {
    label: "Ver",
    key: "F3",
    disabled: !entry || entry.isDirectory,
    onClick: () => runAction("view")
  });
  menuItem(menu, {
    label: "Editar",
    key: "F4",
    disabled: !entry || entry.isDirectory,
    onClick: () => runAction("edit")
  });

  menuSeparator(menu);

  menuItem(menu, {
    label: count > 1 ? `Copiar ${count} elementos al otro panel` : "Copiar al otro panel",
    key: "F5",
    disabled: count === 0,
    onClick: () => runAction("copy")
  });
  menuItem(menu, {
    label: count > 1 ? `Mover ${count} elementos al otro panel` : "Mover al otro panel",
    key: "F6",
    disabled: count === 0,
    onClick: () => runAction("move")
  });
  menuItem(menu, {
    label: "Renombrar",
    key: "Mayús+F6",
    disabled: count !== 1,
    onClick: () => runAction("rename")
  });
  menuItem(menu, {
    label: "Eliminar",
    key: "F8",
    danger: true,
    disabled: count === 0,
    onClick: () => runAction("delete")
  });

  menuSeparator(menu);

  menuItem(menu, {
    label: "Comprimir en ZIP",
    key: "Alt+F5",
    disabled: count === 0,
    onClick: () => runAction("pack")
  });
  menuItem(menu, {
    label: "Extraer ZIP",
    key: "Alt+F9",
    disabled: !isZip,
    onClick: () => runAction("unpack")
  });

  menuSeparator(menu);

  menuItem(menu, {
    label: "Propiedades",
    key: "Alt+Enter",
    onClick: () => runAction("properties")
  });
  menuItem(menu, {
    label: paths.length > 1 ? "Copiar rutas" : "Copiar ruta",
    onClick: () => copyPath(paths.join("\r\n"))
  });
  menuItem(menu, {
    label: "Mostrar en el Explorador",
    onClick: () => revealSelection()
  });
}

export function openBackgroundMenu(pane, point) {
  const menu = openMenu(point);
  const tab = currentTab(pane);

  menuItem(menu, {
    label: "Actualizar",
    key: "F2",
    onClick: () => runAction("refresh")
  });
  menuItem(menu, {
    label: "Nueva carpeta",
    key: "F7",
    onClick: () => runAction("mkdir")
  });
  menuItem(menu, {
    label: "Nueva pestaña",
    key: "Ctrl+T",
    onClick: () => addTab(pane)
  });

  menuSeparator(menu);

  menuItem(menu, {
    label: "Copiar ruta de la carpeta",
    onClick: () => copyPath(tab.path)
  });
  menuItem(menu, {
    label: "Abrir en el Explorador",
    onClick: () => {
      call("app.reveal", { path: tab.path }).catch((error) => toast(error.message, "error"));
    }
  });

  menuSeparator(menu);

  menuItem(menu, {
    label: "Propiedades de la carpeta",
    onClick: () => properties(tab.path)
  });
}
