// UltraCommander — arranque, atajos de teclado y composición de la interfaz.
// Copyright (c) 2026 Manuel Jhobanny Morillo Ordoñez. Licencia MIT.

import { call } from "./api.js";
import { app, activePane, setActive, settings } from "./state.js";
import {
  addTab,
  closeTab,
  createPane,
  focusRows,
  goBack,
  goForward,
  handleKey,
  loadSavedState,
  navigate,
  openDriveMenu,
  refresh,
  save,
  selectAll
} from "./pane.js";
import {
  externalDragLeave,
  externalDragOver,
  externalDropDone,
  runAction
} from "./actions.js";
import { anyModalOpen, toast } from "./dialogs.js";
import { closeMenu, isMenuOpen } from "./menu.js";
import { loadAddons } from "./addons.js";
import { applyTheme, loadSettings } from "./settings.js";
import { applyI18n, loadLanguage, t } from "./i18n.js";

const FUNCTION_KEYS = {
  F2: "refresh",
  F3: "view",
  F4: "edit",
  F5: "copy",
  F6: "move",
  F7: "mkdir",
  F8: "delete"
};

const NAVIGATION_KEYS = new Set([
  "ArrowDown",
  "ArrowUp",
  "Home",
  "End",
  "PageDown",
  "PageUp",
  "Enter",
  "Backspace",
  " ",
  "Insert"
]);

function applySplit(ratio) {
  const workspace = document.getElementById("workspace");
  workspace.style.gridTemplateColumns = `${ratio}fr 8px ${1 - ratio}fr`;
}

function wireToolbar() {
  const roots = [document.querySelector(".app-header"), document.querySelector(".fnbar")];

  for (const root of roots) {
    if (!root) continue;
    root.addEventListener("click", (event) => {
      const button = event.target.closest("[data-action]");
      if (!button || button.disabled) return;
      runAction(button.dataset.action);
    });
  }
}

function wireScrollArrows(shellId, barId, attribute) {
  const shell = document.getElementById(shellId);
  const bar = document.getElementById(barId);
  if (!shell || !bar) return;

  const update = () => {
    const max = bar.scrollWidth - bar.clientWidth;
    shell.classList.toggle("scroll-left", bar.scrollLeft > 2);
    shell.classList.toggle("scroll-right", max > 4 && bar.scrollLeft < max - 2);
  };

  shell.querySelectorAll(`[${attribute}]`).forEach((button) => {
    button.addEventListener("click", () => {
      const direction = Number(button.getAttribute(attribute)) || 1;
      const distance = Math.max(180, bar.clientWidth * 0.65);
      bar.scrollLeft += direction * distance;
      update();
    });
  });

  bar.addEventListener("scroll", update, { passive: true });
  window.addEventListener("resize", () => window.requestAnimationFrame(update));
  new ResizeObserver(update).observe(bar);
  new MutationObserver(update).observe(bar, { childList: true, characterData: true, subtree: true });
  document.fonts?.ready.then(update);
  window.setTimeout(update, 250);

  update();
}

function wireBars() {
  wireScrollArrows("toolbar-shell", "main-toolbar", "data-toolbar-scroll");
  wireScrollArrows("fnbar-shell", "fnbar-keys", "data-fnbar-scroll");
}

function wireDivider() {
  const workspace = document.getElementById("workspace");
  const divider = document.getElementById("pane-divider");

  divider.addEventListener("mousedown", (event) => {
    event.preventDefault();
    document.body.classList.add("resizing");
    const rect = workspace.getBoundingClientRect();

    const move = (moveEvent) => {
      const ratio = Math.min(0.8, Math.max(0.2, (moveEvent.clientX - rect.left) / rect.width));
      app.split = ratio;
      applySplit(ratio);
    };

    const stop = () => {
      document.body.classList.remove("resizing");
      document.removeEventListener("mousemove", move);
      document.removeEventListener("mouseup", stop);
      save();
    };

    document.addEventListener("mousemove", move);
    document.addEventListener("mouseup", stop);
  });

  divider.addEventListener("dblclick", () => {
    app.split = 0.5;
    applySplit(0.5);
    save();
  });
}

function wireKeyboard() {
  document.addEventListener("keydown", (event) => {
    if (event.defaultPrevented) return;
    if (anyModalOpen()) return;

    const key = event.key;
    const ctrl = event.ctrlKey || event.metaKey;
    const target = event.target;
    const editable =
      target instanceof HTMLElement &&
      (target.matches("input, textarea, select") || target.isContentEditable);

    if (isMenuOpen()) {
      if (key === "Escape") {
        closeMenu();
        event.preventDefault();
        return;
      }
      if (key.startsWith("F") || event.altKey || ctrl) closeMenu();
    }

    if (event.altKey) {
      if (key === "F1" || key === "F2") {
        event.preventDefault();
        const side = key === "F1" ? "left" : "right";
        setActive(side);
        openDriveMenu(app.panes[side]);
        return;
      }
      if (key === "F5") {
        event.preventDefault();
        runAction("pack");
        return;
      }
      if (key === "F7") {
        event.preventDefault();
        runAction("search");
        return;
      }
      if (key === "F9") {
        event.preventDefault();
        runAction("unpack");
        return;
      }
      if (key === "Enter") {
        event.preventDefault();
        runAction("properties");
        return;
      }
      if (key === "ArrowLeft") {
        event.preventDefault();
        goBack(activePane());
        return;
      }
      if (key === "ArrowRight") {
        event.preventDefault();
        goForward(activePane());
        return;
      }
      return;
    }

    if (ctrl) {
      const lower = key.toLowerCase();
      if (lower === "l") {
        event.preventDefault();
        const pane = activePane();
        pane.pathInput.focus();
        pane.pathInput.select();
        return;
      }
      if (lower === "t") {
        event.preventDefault();
        addTab(activePane());
        return;
      }
      if (lower === "w") {
        event.preventDefault();
        const pane = activePane();
        closeTab(pane, pane.tabIndex);
        return;
      }
      if (lower === "r") {
        event.preventDefault();
        refresh(activePane());
        return;
      }
      if (lower === "a") {
        event.preventDefault();
        selectAll(activePane());
        return;
      }
      if (key === ",") {
        event.preventDefault();
        runAction("settings");
        return;
      }
      if (key === "Tab") {
        event.preventDefault();
        switchPane();
        return;
      }
      return;
    }

    if (key === "Tab") {
      event.preventDefault();
      switchPane();
      return;
    }

    if (key === "F6" && event.shiftKey) {
      event.preventDefault();
      runAction("rename");
      return;
    }

    const action = FUNCTION_KEYS[key];
    if (action) {
      event.preventDefault();
      runAction(action);
      return;
    }

    if (editable) return;

    if (target instanceof HTMLElement && target.closest("button, a, [role='button']")) {
      return;
    }

    if (NAVIGATION_KEYS.has(key)) {
      if (handleKey(activePane(), event, { typeAhead: false })) event.preventDefault();
    }
  });
}

function switchPane() {
  const next = app.active === "left" ? "right" : "left";
  setActive(next);
  focusRows(app.panes[next]);
}

async function boot() {
  loadSettings();
  applyTheme();
  await loadLanguage(settings.language);
  applyI18n();
  document.title = t("app.documentTitle");
  try { await call("app.setTitle", { title: t("app.windowTitle") }); } catch {}
  const saved = loadSavedState();

  let specials = {};
  try {
    specials = await call("fs.specials");
  } catch (error) {
    toast(`${t("main.specialsError")}: ${error.message}`, "error");
  }
  app.home = specials.home || "";

  const split = Number(saved.split);
  app.split = Number.isFinite(split) && split >= 0.2 && split <= 0.8 ? split : 0.5;
  applySplit(app.split);

  const restore = settings.restoreSession;
  const left = createPane("left", restore ? saved.left || {} : {});
  const right = createPane("right", restore ? saved.right || {} : {});
  document.getElementById("pane-left").classList.add("active");

  const leftPath = (restore ? saved.left?.path : "") || settings.startLeft || app.home;
  const rightPath = (restore ? saved.right?.path : "") || settings.startRight || app.home;

  const [leftOk, rightOk] = await Promise.all([
    leftPath ? navigate(left, leftPath, { push: true, silent: true }) : Promise.resolve(false),
    rightPath ? navigate(right, rightPath, { push: true, silent: true }) : Promise.resolve(false)
  ]);

  if (!leftOk && app.home) await navigate(left, app.home, { push: true });
  if (!rightOk && app.home) await navigate(right, app.home, { push: true });

  wireToolbar();
  wireBars();
  wireKeyboard();
  wireDivider();

  document.addEventListener("contextmenu", (event) => {
    if (event.target instanceof HTMLElement && event.target.closest("input, textarea")) return;
    if (event.target instanceof HTMLElement && event.target.closest("#pane-left, #pane-right")) return;
    event.preventDefault();
  });

  window.addEventListener("beforeunload", save);

  focusRows(left);
  await loadAddons();
}

window.ucExternalDragOver = externalDragOver;
window.ucExternalDragLeave = externalDragLeave;
window.ucExternalDropDone = externalDropDone;

boot();
