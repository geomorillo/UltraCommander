// UltraCommander — paneles, pestañas, listado y navegación.
// Copyright (c) 2026 Manuel Jhobanny Morillo Ordoñez. Licencia MIT.

import { call } from "./api.js";
import {
  basename,
  dirname,
  formatBytes,
  formatDate,
  matchesMask,
  pluralize,
  rootOf
} from "./format.js";
import { app, setActive, settings } from "./state.js";
import { openMenu, closeMenu, menuLabel } from "./menu.js";
import { anyModalOpen, toast } from "./dialogs.js";
import { t } from "./i18n.js";
import { dragTransfer, openBackgroundMenu, openRowMenu } from "./actions.js";

const STORAGE_KEY = "uc.state";

let dragSession = null;

export function currentTab(pane) {
  return pane.tabs[pane.tabIndex];
}

function keyOf(item) {
  return item.isUp ? ".." : item.fullPath;
}

function displayName(path) {
  if (!path) return "";
  const root = rootOf(path);
  if (root && path.replace(/[\\/]+$/, "").toLowerCase() === root.replace(/[\\/]+$/, "").toLowerCase()) {
    return root;
  }
  return basename(path) || root || path;
}

function newTab(path = "") {
  return {
    path,
    parent: null,
    entries: [],
    space: null,
    history: [],
    histIndex: -1,
    sort: { key: "name", dir: 1 },
    filter: "",
    selection: new Set(),
    anchorKey: null,
    focusKey: null,
    scrollTop: 0,
    _items: [],
    _rows: [],
    _rowByKey: new Map()
  };
}

export function createPane(side, saved = {}) {
  const el = document.getElementById(`pane-${side}`);

  const pane = {
    side,
    el,
    rowsEl: el.querySelector(".rows"),
    pathInput: el.querySelector(".path-input"),
    filterInput: el.querySelector(".filter-input"),
    driveBtn: el.querySelector("[data-drive]"),
    driveName: el.querySelector(".drive-name"),
    tabsEl: el.querySelector(".tabs"),
    tabAdd: el.querySelector(".tab-add"),
    listHead: el.querySelector(".list-head"),
    statusItems: el.querySelector(".stat-items"),
    statusSelected: el.querySelector(".stat-selected"),
    statusSpace: el.querySelector(".stat-space"),
    tabs: [],
    tabIndex: 0,
    requestSeq: 0,
    typeBuffer: "",
    typeTime: 0,
    filterTimer: null
  };

  const savedTabs = Array.isArray(saved?.tabs) ? saved.tabs.filter(Boolean) : [];
  const tabPaths = savedTabs.length ? savedTabs : [saved?.path || ""];

  pane.tabs = tabPaths.map((path) => {
    const tab = newTab(path || "");
    if (saved?.sort && ["name", "ext", "size", "date", "attr"].includes(saved.sort.key)) {
      tab.sort = { key: saved.sort.key, dir: saved.sort.dir === -1 ? -1 : 1 };
    }
    if (typeof saved?.filter === "string") tab.filter = saved.filter;
    return tab;
  });

  pane.tabIndex = Math.min(Math.max(Number(saved?.active) || 0, 0), pane.tabs.length - 1);
  app.panes[side] = pane;

  wirePane(pane);
  render(pane);
  renderTabs(pane);
  syncControls(pane);
  return pane;
}

/* ------------------------------------------------------------------ Arrastrar y soltar */

function normalizePath(path) {
  return String(path || "").replace(/[\\/]+$/, "").toLowerCase();
}

function samePath(a, b) {
  return normalizePath(a) === normalizePath(b);
}

function insidePath(path, parent) {
  const candidate = normalizePath(path);
  const base = normalizePath(parent);
  return Boolean(base) && (candidate === base || candidate.startsWith(`${base}\\`));
}

function dropDestination(pane, event) {
  const tab = currentTab(pane);
  const row = event.target.closest(".row");
  if (!row) return { path: tab.path, row: null };

  const item = tab._items[Number(row.dataset.index)];
  if (!item || !item.isDirectory) return { path: tab.path, row: null };
  return { path: item.fullPath, row };
}

function dropMode(event, entries, targetPath) {
  if (!targetPath) return "";
  if (entries.some((entry) => entry.isDirectory && insidePath(targetPath, entry.fullPath))) return "";
  if (entries.every((entry) => samePath(dirname(entry.fullPath), targetPath))) return "";

  if (event.ctrlKey) return "copy";
  if (event.shiftKey) return "move";

  const sourceRoot = rootOf(dirname(entries[0].fullPath));
  const targetRoot = rootOf(targetPath);
  return sourceRoot && targetRoot && !samePath(sourceRoot, targetRoot) ? "copy" : "move";
}

function clearDropHighlight() {
  for (const element of document.querySelectorAll(".rows.drop-active")) {
    element.classList.remove("drop-active");
  }
  for (const element of document.querySelectorAll(".row.drop-hover")) {
    element.classList.remove("drop-hover");
  }
}

function endDragSession() {
  dragSession = null;
  for (const element of document.querySelectorAll(".row.dragging")) {
    element.classList.remove("dragging");
  }
  clearDropHighlight();
}

const DRAG_THRESHOLD = 5;

let dragStart = null;
let nativeDragActive = false;
let suppressClickUntil = 0;

/*
 * El arrastre lo ejecuta Windows (OLE) con los archivos reales, igual que el Explorador:
 * así el destino puede ser el propio UltraCommander o cualquier otra aplicación.
 */
function beginNativeDrag(session) {
  const { pane, entries } = session;
  nativeDragActive = true;
  suppressClickUntil = performance.now() + 400;
  dragSession = { entries };

  const tab = currentTab(pane);
  for (const element of tab._rows) {
    if (tab.selection.has(element.dataset.key)) element.classList.add("dragging");
  }

  call("dnd.dragOut", { paths: entries.map((entry) => entry.fullPath) })
    .catch((error) => toast(error.message, "error"))
    .finally(() => {
      nativeDragActive = false;
      endDragSession();
    });
}

function wireGlobalDrag() {
  if (wireGlobalDrag.done) return;
  wireGlobalDrag.done = true;

  document.addEventListener("mousemove", (event) => {
    if (!dragStart || nativeDragActive || (event.buttons & 1) === 0) return;
    if (
      Math.abs(event.clientX - dragStart.x) < DRAG_THRESHOLD &&
      Math.abs(event.clientY - dragStart.y) < DRAG_THRESHOLD
    ) {
      return;
    }

    const session = dragStart;
    dragStart = null;
    if (session.entries.length) beginNativeDrag(session);
  });

  document.addEventListener("mouseup", () => {
    dragStart = null;
  });
}

function wireDrag(pane) {
  wireGlobalDrag();

  pane.rowsEl.addEventListener("mousedown", (event) => {
    if (event.button !== 0) return;
    const row = event.target.closest(".row");
    if (!row || row.classList.contains("up")) return;

    const tab = currentTab(pane);
    if (
      !event.shiftKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !tab.selection.has(row.dataset.key)
    ) {
      selectIndex(pane, Number(row.dataset.index), "single");
    }

    dragStart = {
      pane,
      x: event.clientX,
      y: event.clientY,
      entries: selectedEntries(pane)
    };
  });

  pane.rowsEl.addEventListener("dragover", (event) => {
    if (!dragSession) return;
    event.preventDefault();

    const destination = dropDestination(pane, event);
    const mode = dropMode(event, dragSession.entries, destination.path);
    event.dataTransfer.dropEffect = mode || "none";

    clearDropHighlight();
    if (!mode) return;
    pane.rowsEl.classList.add("drop-active");
    destination.row?.classList.add("drop-hover");
  });

  pane.rowsEl.addEventListener("dragleave", (event) => {
    if (!dragSession) return;
    if (!pane.rowsEl.contains(event.relatedTarget)) clearDropHighlight();
  });

  pane.rowsEl.addEventListener("drop", async (event) => {
    if (!dragSession) return;
    event.preventDefault();

    const session = dragSession;
    const destination = dropDestination(pane, event);
    const mode = dropMode(event, session.entries, destination.path);
    endDragSession();

    if (!mode) {
      toast(t("pane.dropOnValidFolder"), "info");
      return;
    }

    try {
      await dragTransfer({ entries: session.entries, targetPath: destination.path, mode });
    } catch (error) {
      toast(error.message, "error");
    }
  });
}

function wirePane(pane) {
  pane.el.addEventListener("mousedown", (event) => {
    setActive(pane.side);
    if (!event.target.closest("input, textarea, select, button, .tab")) {
      pane.rowsEl.focus({ preventScroll: true });
    }
  });

  pane.rowsEl.addEventListener("click", (event) => {
    setActive(pane.side);
    if (performance.now() < suppressClickUntil) return;
    const row = event.target.closest(".row");
    if (!row) return;
    const mode = event.ctrlKey || event.metaKey ? "toggle" : event.shiftKey ? "range" : "single";
    selectIndex(pane, Number(row.dataset.index), mode);
  });

  pane.rowsEl.addEventListener("dblclick", (event) => {
    const row = event.target.closest(".row");
    if (!row) return;
    const tab = currentTab(pane);
    selectIndex(pane, Number(row.dataset.index), "single");
    openItem(pane, tab._items[Number(row.dataset.index)]);
  });

  pane.rowsEl.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    event.stopPropagation();
    setActive(pane.side);

    const tab = currentTab(pane);
    const row = event.target.closest(".row");

    if (row) {
      const key = row.dataset.key;
      if (!tab.selection.has(key)) {
        selectIndex(pane, Number(row.dataset.index), event.ctrlKey || event.metaKey ? "toggle" : "single");
      } else {
        setFocusKey(pane, key, { ensure: false });
        pane.rowsEl.focus({ preventScroll: true });
      }
      openRowMenu(pane, { x: event.clientX, y: event.clientY });
      return;
    }

    openBackgroundMenu(pane, { x: event.clientX, y: event.clientY });
  });

  pane.rowsEl.addEventListener("keydown", (event) => {
    if (anyModalOpen()) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (handleKey(pane, event, { typeAhead: true })) {
      event.preventDefault();
      event.stopPropagation();
    }
  });

  pane.rowsEl.addEventListener("scroll", () => {
    const tab = currentTab(pane);
    tab.scrollTop = pane.rowsEl.scrollTop;
  });

  pane.pathInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      submitPath(pane);
    } else if (event.key === "Escape") {
      pane.pathInput.value = currentTab(pane).path;
      pane.pathInput.blur();
      pane.rowsEl.focus({ preventScroll: true });
    }
  });

  pane.pathInput.addEventListener("focus", () => pane.pathInput.select());

  pane.filterInput.addEventListener("input", () => {
    clearTimeout(pane.filterTimer);
    pane.filterTimer = setTimeout(() => {
      const tab = currentTab(pane);
      tab.filter = pane.filterInput.value;
      tab.focusKey = null;
      tab.selection.clear();
      render(pane);
      save();
    }, 120);
  });

  pane.filterInput.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      pane.filterInput.value = "";
      const tab = currentTab(pane);
      tab.filter = "";
      render(pane);
      save();
      pane.rowsEl.focus({ preventScroll: true });
    }
  });

  pane.listHead.addEventListener("click", (event) => {
    const button = event.target.closest("[data-sort]");
    if (!button) return;
    const tab = currentTab(pane);
    const key = button.dataset.sort;
    if (tab.sort.key === key) tab.sort.dir *= -1;
    else tab.sort = { key, dir: key === "date" ? -1 : 1 };
    syncControls(pane);
    render(pane);
    save();
  });

  pane.el.querySelectorAll("[data-nav]").forEach((button) => {
    button.addEventListener("click", () => {
      const nav = button.dataset.nav;
      if (nav === "back") goBack(pane);
      else if (nav === "forward") goForward(pane);
      else goUp(pane);
    });
  });

  pane.driveBtn.addEventListener("click", () => openDriveMenu(pane));

  pane.tabsEl.addEventListener("click", (event) => {
    const tabEl = event.target.closest(".tab");
    if (!tabEl) return;
    const index = Number(tabEl.dataset.index);
    if (event.target.closest(".tab-close")) closeTab(pane, index);
    else switchTab(pane, index);
  });

  pane.tabsEl.addEventListener("auxclick", (event) => {
    if (event.button !== 1) return;
    const tabEl = event.target.closest(".tab");
    if (tabEl) {
      event.preventDefault();
      closeTab(pane, Number(tabEl.dataset.index));
    }
  });

  pane.tabAdd.addEventListener("click", () => addTab(pane));

  wireDrag(pane);
}

/* ------------------------------------------------------------------ Datos */

function sortEntries(entries, sort) {
  const direction = sort.dir === -1 ? -1 : 1;

  return [...entries].sort((a, b) => {
    if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;

    const byName = () =>
      a.name.localeCompare(b.name, "es", { sensitivity: "base", numeric: true });

    let result = 0;
    switch (sort.key) {
      case "ext":
        result = (a.ext || "").localeCompare(b.ext || "", "es", { sensitivity: "base" }) || byName();
        break;
      case "size":
        result = (a.size || 0) - (b.size || 0) || byName();
        break;
      case "date":
        result = new Date(a.modified).getTime() - new Date(b.modified).getTime() || byName();
        break;
      case "attr":
        result = (a.attributes || "").localeCompare(b.attributes || "") || byName();
        break;
      default:
        result = byName();
        break;
    }

    return result * direction;
  });
}

function buildItems(pane) {
  const tab = currentTab(pane);
  const filter = tab.filter.trim();
  const entries = settings.showHidden ? tab.entries : tab.entries.filter((entry) => !entry.hidden);
  const filtered = filter
    ? entries.filter((entry) => matchesMask(entry.name, filter))
    : entries;

  const items = [];
  if (tab.parent) {
    items.push({ isUp: true, name: "..", fullPath: tab.parent, isDirectory: true });
  }
  for (const entry of sortEntries(filtered, tab.sort)) items.push(entry);
  return items;
}

/* ------------------------------------------------------------------ Navegación */

export async function navigate(pane, path, { push = true, focusName = null, selectName = false, silent = false } = {}) {
  const tab = currentTab(pane);
  const target = String(path || "").trim();
  if (!target) {
    if (!silent) toast(t("pane.emptyPath"), "error");
    return false;
  }

  const sequence = ++pane.requestSeq;
  pane.rowsEl.classList.add("loading");

  try {
    const result = await call("fs.list", { path: target });
    if (sequence !== pane.requestSeq) return false;

    tab.path = result.path;
    tab.parent = result.parent || null;
    tab.entries = Array.isArray(result.entries) ? result.entries : [];
    tab.space = result.space || null;

    if (push) {
      tab.history = tab.history.slice(0, tab.histIndex + 1);
      if (tab.history[tab.history.length - 1] !== tab.path) tab.history.push(tab.path);
      tab.histIndex = tab.history.length - 1;
      tab.selection.clear();
      tab.anchorKey = null;
      tab.focusKey = null;
      tab.scrollTop = 0;
    } else {
      if (tab.histIndex < 0) {
        tab.history = [tab.path];
        tab.histIndex = 0;
      }
      for (const key of Array.from(tab.selection)) {
        if (!tab.entries.some((entry) => entry.fullPath === key)) tab.selection.delete(key);
      }
    }

    if (focusName) {
      const match = tab.entries.find(
        (entry) => entry.name.toLowerCase() === String(focusName).toLowerCase()
      );
      if (match) {
        tab.focusKey = match.fullPath;
        tab.anchorKey = match.fullPath;
        if (selectName) tab.selection = new Set([match.fullPath]);
      }
    }

    pane.rowsEl.classList.remove("loading");
    syncControls(pane);
    render(pane);
    renderTabs(pane);
    save();
    return true;
  } catch (error) {
    if (sequence !== pane.requestSeq) return false;
    pane.rowsEl.classList.remove("loading");
    if (!silent) toast(error.message, "error");
    if (tab.path) pane.pathInput.value = tab.path;
    return false;
  }
}

async function submitPath(pane) {
  const input = pane.pathInput.value.trim();
  if (!input) return;

  try {
    const resolved = await call("fs.resolve", { base: currentTab(pane).path, path: input });
    await navigate(pane, resolved.path, { push: true });
    pane.rowsEl.focus({ preventScroll: true });
  } catch (error) {
    toast(error.message, "error");
    pane.pathInput.value = currentTab(pane).path;
  }
}

export function goBack(pane) {
  const tab = currentTab(pane);
  if (tab.histIndex <= 0) return;
  tab.histIndex -= 1;
  navigate(pane, tab.history[tab.histIndex], { push: false }).then((ok) => {
    if (!ok) tab.histIndex += 1;
  });
}

export function goForward(pane) {
  const tab = currentTab(pane);
  if (tab.histIndex >= tab.history.length - 1) return;
  tab.histIndex += 1;
  navigate(pane, tab.history[tab.histIndex], { push: false }).then((ok) => {
    if (!ok) tab.histIndex -= 1;
  });
}

export async function goUp(pane) {
  const tab = currentTab(pane);
  if (!tab.parent) return;
  await navigate(pane, tab.parent, { push: true, focusName: basename(tab.path) });
}

export async function refresh(pane, focusName = null, selectName = false) {
  const tab = currentTab(pane);
  if (!tab.path) return false;
  const keep = focusName || focusedEntry(pane)?.name || null;
  return navigate(pane, tab.path, { push: false, focusName: keep, selectName });
}

export async function refreshBoth() {
  await Promise.all(Object.values(app.panes).map((pane) => refresh(pane)));
}

export async function focusPath(pane, fullPath, { select = true } = {}) {
  const tab = currentTab(pane);
  const item = tab._items.find((candidate) => !candidate.isUp && candidate.fullPath === fullPath);
  if (!item) return false;

  if (select) {
    tab.selection.clear();
    tab.selection.add(fullPath);
  }
  tab.anchorKey = fullPath;
  setFocusKey(pane, fullPath);
  applySelection(pane);
  return true;
}

export async function openItem(pane, item) {
  if (!item) return;

  if (item.isUp || item.isDirectory) {
    await navigate(pane, item.fullPath, { push: true });
    return;
  }

  try {
    await call("app.open", { path: item.fullPath });
  } catch (error) {
    toast(error.message, "error");
  }
}

/* ------------------------------------------------------------------ Selección */

export function selectedEntries(pane) {
  const tab = currentTab(pane);
  if (!tab.selection.size) return [];
  return tab.entries.filter((entry) => tab.selection.has(entry.fullPath));
}

export function focusedEntry(pane) {
  const tab = currentTab(pane);
  const item = tab._items.find((candidate) => keyOf(candidate) === tab.focusKey);
  return item && !item.isUp ? item : null;
}

export function selectAll(pane) {
  const tab = currentTab(pane);
  tab.selection.clear();
  for (const item of tab._items) {
    if (!item.isUp) tab.selection.add(item.fullPath);
  }
  applySelection(pane);
}

function selectIndex(pane, index, mode = "single") {
  const tab = currentTab(pane);
  const item = tab._items[index];
  if (!item) return;

  const key = keyOf(item);

  if (mode === "single") {
    tab.selection.clear();
    tab.selection.add(key);
    tab.anchorKey = key;
  } else if (mode === "toggle") {
    if (tab.selection.has(key)) tab.selection.delete(key);
    else tab.selection.add(key);
    tab.anchorKey = key;
  } else if (mode === "range") {
    const anchor = tab.anchorKey ?? key;
    const anchorIndex = Math.max(0, tab._items.findIndex((candidate) => keyOf(candidate) === anchor));
    const start = Math.min(anchorIndex, index);
    const end = Math.max(anchorIndex, index);
    tab.selection.clear();
    for (let i = start; i <= end; i++) {
      const candidate = tab._items[i];
      if (candidate) tab.selection.add(keyOf(candidate));
    }
  }

  setFocusKey(pane, key, { ensure: false });
  applySelection(pane);
  pane.rowsEl.focus({ preventScroll: true });
}

function setFocusKey(pane, key, { ensure = true } = {}) {
  const tab = currentTab(pane);
  tab.focusKey = key;
  for (const row of tab._rows) row.classList.toggle("focused", row.dataset.key === key);
  if (ensure) tab._rowByKey.get(key)?.scrollIntoView({ block: "nearest" });
}

function applySelection(pane) {
  const tab = currentTab(pane);
  for (const row of tab._rows) row.classList.toggle("selected", tab.selection.has(row.dataset.key));
  updateStatus(pane);
}

function updateStatus(pane) {
  const tab = currentTab(pane);
  const visible = tab._items.filter((item) => !item.isUp);
  const selected = visible.filter((entry) => tab.selection.has(entry.fullPath));
  const selectedBytes = selected.reduce(
    (sum, entry) => sum + (entry.isDirectory ? 0 : entry.size || 0),
    0
  );

  pane.statusItems.textContent = `${visible.length} ${visible.length === 1 ? t("pane.item") : t("pane.items")}`;
  pane.statusSelected.textContent = selected.length
    ? `${selected.length} ${t("pane.selectedShort")} · ${formatBytes(selectedBytes)}`
    : "";
  pane.statusSpace.textContent = tab.space
    ? `${formatBytes(tab.space.free)} ${t("pane.freeOf")} ${formatBytes(tab.space.total)}`
    : "";
}

/* ------------------------------------------------------------------ Teclado */

export function handleKey(pane, event, { typeAhead = false } = {}) {
  const tab = currentTab(pane);
  const items = tab._items;
  if (!items.length) return false;

  let index = items.findIndex((item) => keyOf(item) === tab.focusKey);
  if (index < 0) index = 0;

  switch (event.key) {
    case "ArrowDown":
      moveFocus(pane, index + 1, event.shiftKey);
      return true;
    case "ArrowUp":
      moveFocus(pane, index - 1, event.shiftKey);
      return true;
    case "PageDown":
      moveFocus(pane, index + 14, event.shiftKey);
      return true;
    case "PageUp":
      moveFocus(pane, index - 14, event.shiftKey);
      return true;
    case "Home":
      moveFocus(pane, 0, event.shiftKey);
      return true;
    case "End":
      moveFocus(pane, items.length - 1, event.shiftKey);
      return true;
    case "Enter":
      openItem(pane, items[index]);
      return true;
    case " ":
    case "Insert": {
      const item = items[index];
      if (!item) return true;
      const key = keyOf(item);
      if (tab.selection.has(key)) tab.selection.delete(key);
      else tab.selection.add(key);
      tab.anchorKey = key;
      applySelection(pane);
      return true;
    }
    case "Backspace":
      goUp(pane);
      return true;
    default:
      break;
  }

  if (
    typeAhead &&
    event.key.length === 1 &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.metaKey &&
    event.key !== " "
  ) {
    typeAheadSearch(pane, event.key);
    return true;
  }

  return false;
}

function moveFocus(pane, nextIndex, extend) {
  const tab = currentTab(pane);
  if (!tab._items.length) return;

  const index = Math.max(0, Math.min(tab._items.length - 1, nextIndex));
  const key = keyOf(tab._items[index]);

  if (extend) {
    const anchor = tab.anchorKey ?? tab.focusKey ?? key;
    const anchorIndex = Math.max(0, tab._items.findIndex((candidate) => keyOf(candidate) === anchor));
    const start = Math.min(anchorIndex, index);
    const end = Math.max(anchorIndex, index);
    tab.selection.clear();
    for (let i = start; i <= end; i++) tab.selection.add(keyOf(tab._items[i]));
  } else {
    tab.selection.clear();
    tab.selection.add(key);
    tab.anchorKey = key;
  }

  setFocusKey(pane, key);
  applySelection(pane);
}

function typeAheadSearch(pane, character) {
  const tab = currentTab(pane);
  const now = Date.now();
  if (now - pane.typeTime > 700) pane.typeBuffer = "";
  pane.typeTime = now;
  pane.typeBuffer += character.toLowerCase();

  const buffer = pane.typeBuffer;
  const items = tab._items;
  let start = items.findIndex((item) => keyOf(item) === tab.focusKey);
  if (start < 0) start = 0;

  for (let offset = 0; offset < items.length; offset++) {
    const item = items[(start + offset) % items.length];
    if (item.isUp) continue;
    if (item.name.toLowerCase().startsWith(buffer)) {
      const key = keyOf(item);
      tab.selection.clear();
      tab.selection.add(key);
      tab.anchorKey = key;
      setFocusKey(pane, key);
      applySelection(pane);
      return;
    }
  }
}

/* ------------------------------------------------------------------ Pintado */

export function render(pane) {
  const tab = currentTab(pane);
  const items = buildItems(pane);
  tab._items = items;

  let focusIndex = items.findIndex((item) => keyOf(item) === tab.focusKey);
  if (focusIndex < 0 && items.length) focusIndex = 0;
  if (focusIndex >= 0) tab.focusKey = keyOf(items[focusIndex]);

  const fragment = document.createDocumentFragment();
  tab._rows = [];
  tab._rowByKey = new Map();

  items.forEach((item, index) => {
    const row = document.createElement("div");
    row.className = "row";
    row.dataset.index = String(index);
    row.dataset.key = keyOf(item);

    if (item.isUp) row.classList.add("up");
    if (!item.isUp && item.hidden) row.classList.add("hidden-file");
    if (tab.selection.has(row.dataset.key)) row.classList.add("selected");
    if (index === focusIndex) row.classList.add("focused");

    const nameCell = document.createElement("div");
    nameCell.className = "cell-name";

    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("class", `row-icon ${item.isDirectory ? "folder" : "file"}`);
    const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
    use.setAttribute("href", item.isDirectory ? "#i-folder-solid" : "#i-file");
    icon.append(use);

    const name = document.createElement("span");
    name.className = "nm";
    name.textContent = item.isUp ? ".." : item.name;
    name.title = item.isUp ? tab.parent : item.fullPath;
    nameCell.append(icon, name);

    const ext = document.createElement("div");
    ext.className = "cell-ext";
    ext.textContent = item.isUp ? "" : item.ext || "";

    const size = document.createElement("div");
    size.className = "cell-size";
    size.textContent = item.isUp ? "" : item.isDirectory ? t("pane.dir") : formatBytes(item.size);

    const date = document.createElement("div");
    date.className = "cell-date";
    date.textContent = item.isUp ? "" : formatDate(item.modified);

    const attr = document.createElement("div");
    attr.className = "cell-attr";
    attr.textContent = item.isUp ? "" : item.attributes || "";

    row.append(nameCell, ext, size, date, attr);
    fragment.append(row);
    tab._rows.push(row);
    tab._rowByKey.set(row.dataset.key, row);
  });

  pane.rowsEl.innerHTML = "";
  if (items.length) pane.rowsEl.append(fragment);
  else pane.rowsEl.append(createEmptyState(pane));

  pane.rowsEl.scrollTop = tab.scrollTop || 0;
  updateStatus(pane);
}

function createEmptyState(pane) {
  const wrap = document.createElement("div");
  wrap.className = "empty-state";

  const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  icon.setAttribute("class", "empty-icon");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", "#i-folder-solid");
  icon.append(use);

  const title = document.createElement("strong");
  title.textContent = t("pane.emptyFolder");

  const hint = document.createElement("span");
  hint.textContent = t("pane.emptyHint");

  const button = document.createElement("button");
  button.type = "button";
  button.className = "btn";
  button.textContent = t("action.refresh");
  button.addEventListener("click", () => refresh(pane));

  wrap.append(icon, title, hint, button);
  return wrap;
}

function syncControls(pane) {
  const tab = currentTab(pane);
  pane.pathInput.value = tab.path || "";
  pane.filterInput.value = tab.filter || "";
  pane.driveName.textContent = rootOf(tab.path) || displayName(tab.path) || "—";

  pane.listHead.querySelectorAll("[data-sort]").forEach((button) => {
    const active = button.dataset.sort === tab.sort.key;
    button.classList.toggle("active", active);
    if (active) button.dataset.mark = tab.sort.dir === 1 ? "▲" : "▼";
    else delete button.dataset.mark;
  });
}

/* ------------------------------------------------------------------ Pestañas */

export function renderTabs(pane) {
  pane.tabsEl.innerHTML = "";

  pane.tabs.forEach((tab, index) => {
    const element = document.createElement("div");
    element.className = `tab${index === pane.tabIndex ? " active" : ""}`;
    element.dataset.index = String(index);
    element.title = tab.path || "";

    const label = document.createElement("span");
    label.className = "tab-label";
    label.textContent = displayName(tab.path) || "…";

    const close = document.createElement("button");
    close.type = "button";
    close.className = "tab-close";
    close.dataset.close = "1";
    close.title = t("pane.closeTab");
    close.textContent = "×";

    element.append(label, close);
    pane.tabsEl.append(element);
  });
}

export async function switchTab(pane, index) {
  if (index < 0 || index >= pane.tabs.length) return;

  pane.tabIndex = index;
  const tab = currentTab(pane);
  syncControls(pane);
  renderTabs(pane);

  if (!tab.history.length && tab.path) await navigate(pane, tab.path, { push: true });
  else {
    render(pane);
    pane.rowsEl.scrollTop = tab.scrollTop || 0;
  }

  save();
}

export function addTab(pane) {
  const current = currentTab(pane);
  const tab = newTab(current.path);
  tab.sort = { ...current.sort };
  tab.filter = current.filter;

  pane.tabs.push(tab);
  pane.tabIndex = pane.tabs.length - 1;

  syncControls(pane);
  renderTabs(pane);
  render(pane);
  if (current.path) navigate(pane, current.path, { push: true });
}

export async function closeTab(pane, index) {
  if (pane.tabs.length <= 1) {
    toast(t("pane.cannotCloseLastTab"), "info");
    return;
  }

  pane.tabs.splice(index, 1);
  if (pane.tabIndex >= pane.tabs.length) pane.tabIndex = pane.tabs.length - 1;
  else if (pane.tabIndex > index) pane.tabIndex -= 1;

  const tab = currentTab(pane);
  syncControls(pane);
  renderTabs(pane);

  if (!tab.history.length && tab.path) await navigate(pane, tab.path, { push: true });
  else render(pane);

  save();
}

/* ------------------------------------------------------------------ Unidades */

export async function openDriveMenu(pane) {
  const menu = openMenu(pane.driveBtn, { className: "drive-menu" });
  menu.innerHTML = '<div class="empty-note">Cargando unidades…</div>';

  try {
    const [drives, specials] = await Promise.all([
      call("fs.drives"),
      call("fs.specials")
    ]);

    menu.innerHTML = "";

    const quick = [
      [t("pane.home"), specials.home],
      [t("pane.desktop"), specials.desktop],
      [t("pane.documents"), specials.documents],
      [t("pane.downloads"), specials.downloads],
      [t("pane.pictures"), specials.pictures],
      [t("pane.music"), specials.music],
      [t("pane.videos"), specials.videos]
    ].filter(([, path]) => Boolean(path));

    if (quick.length) {
      const grid = document.createElement("div");
      grid.className = "quick-grid";

      for (const [label, path] of quick) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "quick-btn";
        button.title = path;

        const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        icon.setAttribute("class", "ic");
        icon.style.width = "13px";
        icon.style.height = "13px";
        const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
        use.setAttribute("href", "#i-folder-solid");
        icon.append(use);

        const text = document.createElement("span");
        text.textContent = label;

        button.append(icon, text);
        button.addEventListener("click", () => {
          closeMenu();
          navigate(pane, path, { push: true });
        });
        grid.append(button);
      }

      menu.append(grid);
    }

    const favorites = Array.isArray(settings.favorites) ? settings.favorites : [];
    if (favorites.length) {
      menuLabel(menu, t("pane.favorites"));

      for (const path of favorites) {
        const row = document.createElement("button");
        row.type = "button";
        row.className = "drive-row";
        row.title = path;

        const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        icon.setAttribute("class", "ic");
        const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
        use.setAttribute("href", "#i-folder-solid");
        icon.append(use);

        const info = document.createElement("div");
        info.className = "drive-info";

        const title = document.createElement("div");
        title.className = "drive-title";
        title.textContent = displayName(path) || path;

        const sub = document.createElement("div");
        sub.className = "drive-sub";
        sub.textContent = path;

        info.append(title, sub);
        row.append(icon, info);
        row.addEventListener("click", () => {
          closeMenu();
          navigate(pane, path, { push: true });
        });
        menu.append(row);
      }
    }

    menuLabel(menu, t("pane.drives"));

    for (const drive of drives.drives || []) {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "drive-row";
      row.disabled = !drive.isReady;

      const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      icon.setAttribute("class", "ic");
      const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
      use.setAttribute("href", "#i-drive");
      icon.append(use);

      const info = document.createElement("div");
      info.className = "drive-info";

      const title = document.createElement("div");
      title.className = "drive-title";
      title.textContent = `${drive.name} ${drive.label || ""}`.trim();

      const sub = document.createElement("div");
      sub.className = "drive-sub";
      sub.textContent = drive.isReady
        ? `${formatBytes(drive.freeSpace)} ${t("pane.freeOf")} ${formatBytes(drive.totalSize)}${drive.format ? ` · ${drive.format}` : ""}`
        : t("pane.notAvailable");

      info.append(title, sub);
      row.append(icon, info);

      if (drive.isReady && drive.totalSize > 0) {
        const bar = document.createElement("div");
        bar.className = "drive-bar";
        const fill = document.createElement("i");
        const used = ((drive.totalSize - drive.freeSpace) / drive.totalSize) * 100;
        fill.style.width = `${Math.max(2, Math.min(100, Math.round(used)))}%`;
        bar.append(fill);
        row.append(bar);
      }

      row.addEventListener("click", () => {
        if (!drive.isReady) return;
        closeMenu();
        navigate(pane, drive.name, { push: true });
      });

      menu.append(row);
    }
  } catch (error) {
    menu.innerHTML = "";
    menuLabel(menu, error.message);
  }
}

/* ------------------------------------------------------------------ Persistencia */

export function save() {
  try {
    const state = {};

    for (const side of ["left", "right"]) {
      const pane = app.panes[side];
      if (!pane) continue;
      const tab = currentTab(pane);
      state[side] = {
        path: tab.path,
        sort: { ...tab.sort },
        filter: tab.filter,
        tabs: pane.tabs.map((entry) => entry.path).filter(Boolean),
        active: pane.tabIndex
      };
    }

    state.split = app.split;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // El almacenamiento local puede no estar disponible; no es crítico.
  }
}

export function loadSavedState() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}") || {};
  } catch {
    return {};
  }
}

export function focusRows(pane) {
  pane.rowsEl.focus({ preventScroll: true });
}
