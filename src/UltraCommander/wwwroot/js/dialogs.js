// UltraCommander — modales, visor, editor, búsqueda y progreso.
// Copyright (c) 2026 Manuel Jhobanny Morillo Ordoñez. Licencia MIT.

import { call, onProgress } from "./api.js";
import { app } from "./state.js";
import {
  basename,
  dirname,
  escapeHtml,
  formatBytes,
  formatDate,
  joinPath,
  pluralize
} from "./format.js";
import { t } from "./i18n.js";

const overlayRoot = document.getElementById("overlay-root");
const toastRoot = document.getElementById("toast-root");
const modalStack = [];

const MIT_TEXT = `MIT License

Copyright (c) 2026 Manuel Jhobanny Morillo Ordoñez

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;

export function anyModalOpen() {
  return modalStack.length > 0;
}

export function showModal(options = {}) {
  const {
    title = "",
    subtitle = "",
    body = "",
    actions = [],
    widthClass = "",
    closable = true,
    footerLeft = null,
    onOpen = null,
    onClose = null,
    bodyClass = ""
  } = options;

  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";

  const modal = document.createElement("div");
  modal.className = `modal ${widthClass}`.trim();
  modal.tabIndex = -1;

  if (title || subtitle) {
    const header = document.createElement("div");
    header.className = "modal-header";

    if (title) {
      const heading = document.createElement("div");
      heading.className = "modal-title";
      heading.textContent = title;
      header.append(heading);
    }

    if (subtitle) {
      const sub = document.createElement("div");
      sub.className = "modal-sub";
      sub.textContent = subtitle;
      header.append(sub);
    }

    modal.append(header);
  }

  const bodyEl = document.createElement("div");
  bodyEl.className = `modal-body ${bodyClass}`.trim();
  if (typeof body === "string") bodyEl.innerHTML = body;
  else if (body) bodyEl.append(body);
  modal.append(bodyEl);

  const footer = document.createElement("div");
  footer.className = "modal-footer";

  if (footerLeft) {
    const slot = document.createElement("div");
    slot.className = "spacer";
    if (typeof footerLeft === "string") slot.innerHTML = footerLeft;
    else slot.append(footerLeft);
    footer.append(slot);
  }

  const buttons = {};
  const entry = { backdrop, modal, bodyEl, footer, buttons, close: null, closed: null };
  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  let resolved = false;
  let resolveClosed;
  const closed = new Promise((resolve) => {
    resolveClosed = resolve;
  });

  const FOCUSABLE =
    'button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

  function focusableItems() {
    return Array.from(modal.querySelectorAll(FOCUSABLE)).filter(
      (element) => element.getClientRects().length > 0
    );
  }

  function focusInitial() {
    if (resolved) return;
    const field = modal.querySelector(
      "input:not([type=checkbox]):not([type=radio]), textarea, select"
    );
    const primary = modal.querySelector("button.btn-primary:not([disabled])");
    const footerButton = footer.querySelector("button:not([disabled])");
    const target = field || primary || footerButton || focusableItems()[0] || modal;
    target.focus({ preventScroll: true });
    if (target.tagName === "INPUT" && typeof target.select === "function") {
      try {
        target.select();
      } catch {
        // El input puede no soportar selección (type=number, etc.).
      }
    }
  }

  function moveFocus(step) {
    const items = focusableItems();
    if (!items.length) return;
    const current = items.indexOf(document.activeElement);
    const next =
      current < 0
        ? step > 0
          ? 0
          : items.length - 1
        : (current + step + items.length) % items.length;
    items[next].focus({ preventScroll: true });
  }

  function close(result = null) {
    if (resolved) return;
    resolved = true;
    document.removeEventListener("keydown", handleKey, true);
    document.removeEventListener("focusin", handleFocusIn, true);
    const index = modalStack.indexOf(entry);
    if (index >= 0) modalStack.splice(index, 1);
    backdrop.remove();
    if (previousFocus && previousFocus.isConnected && previousFocus !== document.body) {
      previousFocus.focus({ preventScroll: true });
    }
    try {
      onClose?.(result);
    } finally {
      resolveClosed(result);
    }
  }

  entry.close = close;
  entry.closed = closed;

  for (const action of actions) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `btn ${action.kind ? `btn-${action.kind}` : ""}`.trim();
    button.textContent = action.label;
    if (action.id) buttons[action.id] = button;

    button.addEventListener("click", async () => {
      if (action.onClick) {
        if (!action.manageDisabled) button.disabled = true;
        try {
          await action.onClick(close, entry);
        } finally {
          if (!action.manageDisabled) button.disabled = false;
        }
      } else {
        close(action.value ?? null);
      }
    });

    footer.append(button);
  }

  modal.append(footer);
  backdrop.append(modal);
  overlayRoot.append(backdrop);
  modalStack.push(entry);

  function handleKey(event) {
    if (modalStack[modalStack.length - 1] !== entry) return;

    if (event.key === "Escape" && closable) {
      event.preventDefault();
      event.stopPropagation();
      close(null);
      return;
    }

    if (event.key === "Tab") {
      event.preventDefault();
      event.stopPropagation();
      moveFocus(event.shiftKey ? -1 : 1);
      return;
    }

    const isArrow =
      event.key === "ArrowDown" ||
      event.key === "ArrowRight" ||
      event.key === "ArrowUp" ||
      event.key === "ArrowLeft";
    if (!isArrow || event.altKey || event.ctrlKey || event.metaKey) return;

    const target = event.target;
    if (
      target instanceof HTMLElement &&
      target.matches(
        'input:not([type=checkbox]):not([type=radio]), textarea, select, [contenteditable="true"]'
      )
    ) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    if (!(target instanceof Node) || !modal.contains(target)) {
      focusInitial();
      return;
    }
    const step = event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : -1;
    moveFocus(step);
  }

  function handleFocusIn(event) {
    if (modalStack[modalStack.length - 1] !== entry) return;
    const target = event.target;
    if (target instanceof Node && modal.contains(target)) return;
    const items = focusableItems();
    (items[0] || modal).focus({ preventScroll: true });
  }

  document.addEventListener("keydown", handleKey, true);
  document.addEventListener("focusin", handleFocusIn, true);
  backdrop.addEventListener("mousedown", (event) => {
    if (event.target === backdrop && closable) close(null);
  });

  onOpen?.(entry);
  focusInitial();
  return entry;
}

export function toast(message, kind = "info", duration = 3400) {
  const element = document.createElement("div");
  element.className = `toast ${kind}`.trim();
  const dot = document.createElement("span");
  dot.className = "dot";
  const text = document.createElement("span");
  text.textContent = message;
  element.append(dot, text);
  toastRoot.append(element);

  while (toastRoot.children.length > 4) toastRoot.firstElementChild.remove();

  setTimeout(() => {
    element.style.transition = "opacity .2s ease, transform .2s ease";
    element.style.opacity = "0";
    element.style.transform = "translateY(6px)";
    setTimeout(() => element.remove(), 220);
  }, duration);
}

export async function nativeMessage(text, caption = "UltraCommander", buttons = "OK", icon = "Info") {
  try {
    const response = await call("__dialog.showMessage", { text, caption, buttons, icon });
    return response.result || "Cancel";
  } catch {
    return "Cancel";
  }
}

export function confirmAction({
  title,
  message,
  confirmLabel = t("dialog.accept"),
  cancelLabel = t("dialog.cancel"),
  danger = false
}) {
  const dialog = showModal({
    title,
    body: `<p class="dialog-message">${escapeHtml(message)}</p>`,
    actions: [
      { label: cancelLabel, value: false },
      { label: confirmLabel, kind: danger ? "danger" : "primary", value: true }
    ]
  });

  return dialog.closed.then((value) => value === true);
}

export function promptDialog({ title, label, value = "", placeholder = "", confirmLabel = t("dialog.accept") }) {
  return new Promise((resolve) => {
    let result = null;

    const dialog = showModal({
      title,
      body: `<div class="field"><label>${escapeHtml(label)}</label>
        <input class="input" id="prompt-input" spellcheck="false" autocomplete="off"
          value="${escapeHtml(value)}" placeholder="${escapeHtml(placeholder)}"></div>`,
      actions: [
        {
          label: t("dialog.cancel"),
          onClick: (close) => {
            result = null;
            close();
          }
        },
        {
          id: "accept",
          label: confirmLabel,
          kind: "primary",
          onClick: (close) => {
            const input = dialog.bodyEl.querySelector("#prompt-input");
            const typed = input.value.trim();
            if (!typed) {
              toast(t("dialog.nameEmpty"), "error");
              input.focus();
              return;
            }
            result = typed;
            close();
          }
        }
      ],
      onOpen: (entry) => {
        const input = entry.bodyEl.querySelector("#prompt-input");
        input.addEventListener("keydown", (event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            entry.buttons.accept.click();
          }
        });
      },
      onClose: () => resolve(result)
    });
  });
}

export function copyMoveDialog({ mode, defaultTarget, entries }) {
  return new Promise((resolve) => {
    let result = null;
    const title = mode === "move" ? t("dialog.moveItems") : t("dialog.copyItems");
    const verb = mode === "move" ? "mover" : "copiar";
    const preview = entries
      .slice(0, 5)
      .map((entry) => entry.name)
      .join(", ");

    const dialog = showModal({
      title,
      subtitle: `${entries.length} ${entries.length === 1 ? t("dialog.item") : t("dialog.items")} a ${verb}`,
      body: `
        <div class="field">
          <label>${t("dialog.destinationFolder")}</label>
          <div class="row-inline">
            <input class="input" id="op-target" spellcheck="false" autocomplete="off" value="${escapeHtml(defaultTarget)}">
            <button class="btn" type="button" id="op-browse">Elegir…</button>
          </div>
        </div>
        <label class="check"><input type="checkbox" id="op-overwrite"> ${t("dialog.overwriteIfExists")}</label>
        <div class="hint">${escapeHtml(preview)}${entries.length > 5 ? ` ${t("dialog.andMore", { count: entries.length - 5 })}` : ""}</div>`,
      actions: [
        {
          label: t("dialog.cancel"),
          onClick: (close) => {
            result = null;
            close();
          }
        },
        {
          id: "accept",
          label: mode === "move" ? t("dialog.move") : t("dialog.copy"),
          kind: "primary",
          onClick: (close) => {
            const target = dialog.bodyEl.querySelector("#op-target").value.trim();
            if (!target) {
              toast(t("dialog.enterDestination"), "error");
              return;
            }
            result = {
              target,
              overwrite: dialog.bodyEl.querySelector("#op-overwrite").checked
            };
            close();
          }
        }
      ],
      onOpen: (entry) => {
        const input = entry.bodyEl.querySelector("#op-target");
        input.addEventListener("keydown", (event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            entry.buttons.accept.click();
          }
        });
        entry.bodyEl.querySelector("#op-browse").addEventListener("click", async () => {
          try {
            const selected = await call("__dialog.selectFolder", {});
            if (selected.ok && selected.path) input.value = selected.path;
          } catch (error) {
            toast(error.message, "error");
          }
        });
      },
      onClose: () => resolve(result)
    });
  });
}

export function deleteDialog(entries) {
  return new Promise((resolve) => {
    let result = null;
    const items = entries
      .slice(0, 6)
      .map((entry) => `<div>${escapeHtml(entry.name)}</div>`)
      .join("");
    const more = entries.length > 6 ? `<div>… ${t("dialog.andMore", { count: entries.length - 6 })}</div>` : "";

    showModal({
      title: t("dialog.deleteItems"),
      subtitle: `${entries.length} ${entries.length === 1 ? t("dialog.item") : t("dialog.items")}`,
      body: `
        <p class="dialog-message">${t("dialog.itemsToRecycleBin")}</p>
        <div class="list-plain">${items}${more}</div>
        <label class="check" style="margin-top:12px">
          <input type="checkbox" id="del-perm">
          ${t("dialog.deletePermanently")}
        </label>`,
      actions: [
        {
          label: t("dialog.cancel"),
          onClick: (close) => {
            result = null;
            close();
          }
        },
        {
          label: t("dialog.delete"),
          kind: "danger",
          onClick: (close) => {
            result = { recycle: !document.getElementById("del-perm").checked };
            close();
          }
        }
      ],
      onClose: () => resolve(result)
    });
  });
}

export function packDialog(defaultZip) {
  return new Promise((resolve) => {
    let result = null;

    const dialog = showModal({
      title: t("dialog.compressZip"),
      subtitle: t("dialog.includeSelected"),
      body: `
        <div class="field">
          <label>${t("dialog.destinationZip")}</label>
          <div class="row-inline">
            <input class="input" id="zip-path" spellcheck="false" value="${escapeHtml(defaultZip)}">
            <button class="btn" type="button" id="zip-browse">Elegir…</button>
          </div>
        </div>
        <label class="check"><input type="checkbox" id="zip-overwrite"> ${t("dialog.overwriteIfExists")}</label>`,
      actions: [
        {
          label: t("dialog.cancel"),
          onClick: (close) => {
            result = null;
            close();
          }
        },
        {
          id: "accept",
          label: t("dialog.compress"),
          kind: "primary",
          onClick: (close) => {
            const zipPath = dialog.bodyEl.querySelector("#zip-path").value.trim();
            if (!zipPath) {
              toast(t("dialog.enterZipName"), "error");
              return;
            }
            result = {
              zipPath,
              overwrite: dialog.bodyEl.querySelector("#zip-overwrite").checked
            };
            close();
          }
        }
      ],
      onOpen: (entry) => {
        const input = entry.bodyEl.querySelector("#zip-path");
        input.addEventListener("keydown", (event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            entry.buttons.accept.click();
          }
        });
        entry.bodyEl.querySelector("#zip-browse").addEventListener("click", async () => {
          try {
            const selected = await call("__dialog.selectFolder", {});
            if (selected.ok && selected.path) {
              input.value = joinPath(selected.path, basename(input.value) || "archivo.zip");
            }
          } catch (error) {
            toast(error.message, "error");
          }
        });
      },
      onClose: () => resolve(result)
    });
  });
}

export function unpackDialog(zipPath, defaultTarget) {
  return new Promise((resolve) => {
    let result = null;

    const dialog = showModal({
      title: t("dialog.extractZip"),
      subtitle: basename(zipPath),
      body: `
        <div class="field">
          <label>${t("dialog.destinationFolder")}</label>
          <div class="row-inline">
            <input class="input" id="unpack-target" spellcheck="false" value="${escapeHtml(defaultTarget)}">
            <button class="btn" type="button" id="unpack-browse">Elegir…</button>
          </div>
        </div>
        <label class="check"><input type="checkbox" id="unpack-overwrite"> ${t("dialog.overwriteExistingFiles")}</label>`,
      actions: [
        {
          label: t("dialog.cancel"),
          onClick: (close) => {
            result = null;
            close();
          }
        },
        {
          id: "accept",
          label: t("dialog.extract"),
          kind: "primary",
          onClick: (close) => {
            const target = dialog.bodyEl.querySelector("#unpack-target").value.trim();
            if (!target) {
              toast(t("dialog.enterDestination"), "error");
              return;
            }
            result = {
              target,
              overwrite: dialog.bodyEl.querySelector("#unpack-overwrite").checked
            };
            close();
          }
        }
      ],
      onOpen: (entry) => {
        const input = entry.bodyEl.querySelector("#unpack-target");
        input.addEventListener("keydown", (event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            entry.buttons.accept.click();
          }
        });
        entry.bodyEl.querySelector("#unpack-browse").addEventListener("click", async () => {
          try {
            const selected = await call("__dialog.selectFolder", {});
            if (selected.ok && selected.path) input.value = selected.path;
          } catch (error) {
            toast(error.message, "error");
          }
        });
      },
      onClose: () => resolve(result)
    });
  });
}

export function viewer(path) {
  return new Promise((resolve) => {
    let wrap = false;

    const dialog = showModal({
      title: basename(path) || t("dialog.viewer"),
      subtitle: path,
      widthClass: "xwide",
      closable: true,
      body: `
        <div class="viewer-shell">
          <div class="viewer-toolbar">
            <span class="chip" id="viewer-info">${t("dialog.loading")}</span>
            <span class="spacer"></span>
            <button class="btn btn-ghost" id="viewer-copy" type="button">${t("dialog.copyText")}</button>
            <button class="btn btn-ghost" id="viewer-wrap" type="button">${t("dialog.wrapLines")}</button>
            <button class="btn" id="viewer-open" type="button">${t("dialog.openWithApp")}</button>
          </div>
          <div class="viewer-content" id="viewer-content">
            <div class="viewer-error">Cargando vista previa…</div>
          </div>
        </div>`,
      actions: [{ label: t("dialog.close"), onClick: (close) => close() }],
      onOpen: (entry) => {
        const content = entry.bodyEl.querySelector("#viewer-content");
        const info = entry.bodyEl.querySelector("#viewer-info");
        const wrapButton = entry.bodyEl.querySelector("#viewer-wrap");
        const copyButton = entry.bodyEl.querySelector("#viewer-copy");
        const openButton = entry.bodyEl.querySelector("#viewer-open");
        let textContent = null;

        wrapButton.disabled = true;
        copyButton.disabled = true;

        wrapButton.addEventListener("click", () => {
          wrap = !wrap;
          content.classList.toggle("wrap", wrap);
          wrapButton.textContent = wrap ? t("dialog.noWrap") : t("dialog.wrapLines");
        });

        copyButton.addEventListener("click", async () => {
          if (!textContent) return;
          try {
            await call("app.clipboard", { text: textContent });
            toast(t("dialog.contentCopied"), "success");
          } catch (error) {
            toast(error.message, "error");
          }
        });

        openButton.addEventListener("click", async () => {
          try {
            await call("app.open", { path });
          } catch (error) {
            toast(error.message, "error");
          }
        });

        call("fs.preview", { path })
          .then((result) => {
            if (!document.body.contains(content)) return;
            content.classList.remove("image-view");
            content.innerHTML = "";

            if (result.kind === "image") {
              const image = document.createElement("img");
              image.src = result.dataUrl;
              image.alt = result.name || basename(path);
              content.classList.add("image-view");
              content.append(image);
              info.textContent = `Imagen · ${formatBytes(result.size)}`;
              return;
            }

            const pre = document.createElement("pre");
            pre.textContent = result.content || "";
            content.append(pre);
            textContent = result.content || "";
            wrapButton.disabled = false;
            copyButton.disabled = false;

            const kindLabel = result.kind === "text" ? t("dialog.text") : t("dialog.binary");
            const parts = [kindLabel, formatBytes(result.size)];
            if (result.encoding) parts.push(result.encoding);
            if (result.truncated) parts.push(t("dialog.partialView"));
            info.textContent = parts.join(" · ");
          })
          .catch((error) => {
            if (!document.body.contains(content)) return;
            content.innerHTML = `<div class="viewer-error">${escapeHtml(error.message)}</div>`;
            info.textContent = t("dialog.error");
          });
      },
      onClose: () => resolve()
    });
  });
}

export function showText(title, text, { subtitle = "", copyable = true } = {}) {
  return showModal({
    title,
    subtitle,
    widthClass: "wide",
    body: `
      <div class="viewer-shell">
        <div class="viewer-toolbar">
          <span class="chip">Texto</span>
          <span class="spacer"></span>
          ${copyable ? `<button class="btn btn-ghost" id="text-copy" type="button">${t("dialog.copy")}</button>` : ""}
        </div>
        <div class="viewer-content"><pre id="show-text-content"></pre></div>
      </div>`,
    actions: [{ label: t("dialog.close"), onClick: (close) => close() }],
    onOpen: (entry) => {
      entry.bodyEl.querySelector("#show-text-content").textContent = text || "";
      const copyButton = entry.bodyEl.querySelector("#text-copy");
      copyButton?.addEventListener("click", async () => {
        try {
          await call("app.clipboard", { text: text || "" });
          toast(t("dialog.textCopied"), "success");
        } catch (error) {
          toast(error.message, "error");
        }
      });
    }
  });
}

export function editor(path) {
  return new Promise(async (resolve) => {
    let content;
    try {
      const result = await call("fs.readText", { path });
      content = result.content ?? "";
    } catch (error) {
      toast(error.message, "error");
      resolve();
      return;
    }

    let original = content;
    let saving = false;
    let dialog;

    const isDirty = () => textarea && textarea.value !== original;

    const save = async () => {
      if (saving || !textarea) return;
      saving = true;
      if (dialog) dialog.buttons.save.disabled = true;
      try {
        const result = await call("fs.saveText", { path, content: textarea.value });
        original = textarea.value;
        updateDirtyState();
        toast(result.message || t("dialog.fileSaved"), "success");
      } catch (error) {
        toast(error.message, "error");
      } finally {
        saving = false;
        updateDirtyState();
      }
    };

    let textarea = null;
    const updateDirtyState = () => {
      if (!dialog) return;
      const saveButton = dialog.buttons.save;
      if (saveButton) saveButton.disabled = !isDirty() || saving;
    };

    dialog = showModal({
      title: `${t("dialog.editTitle")} · ${basename(path)}`,
      subtitle: path,
      widthClass: "wide",
      body: `<textarea class="editor-area" id="editor-text" spellcheck="false"></textarea>
        <div class="hint">${t("dialog.editorHint")}</div>`,
      actions: [
        {
          label: t("dialog.close"),
          onClick: async (close) => {
            if (isDirty()) {
              const discard = await confirmAction({
                title: t("dialog.unsavedChanges"),
                message: t("dialog.unsavedCloseConfirm"),
                confirmLabel: t("dialog.closeWithoutSaving"),
                danger: true
              });
              if (!discard) return;
            }
            close();
          }
        },
        {
          id: "save",
          label: t("dialog.save"),
          kind: "primary",
          manageDisabled: true,
          onClick: () => save()
        }
      ],
      onOpen: (entry) => {
        textarea = entry.bodyEl.querySelector("#editor-text");
        textarea.value = content;
        textarea.addEventListener("input", updateDirtyState);
        textarea.addEventListener("keydown", (event) => {
          if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
            event.preventDefault();
            save();
          }
        });
        setTimeout(() => textarea.focus(), 30);
      },
      onClose: () => resolve()
    });

    updateDirtyState();
  });
}

export async function openWith(target) {
  const path = typeof target === "string" ? target : target.fullPath;

  const dialog = showModal({
    title: t("dialog.openWith"),
    subtitle: basename(path),
    body: `
      <div class="open-with-list" id="open-with-list">
        <div class="hint">${t("dialog.searchingPrograms")}</div>
      </div>`,
    footerLeft: `<button class="btn" type="button" id="open-with-pick">Elegir un ejecutable…</button>`,
    actions: [{ label: t("dialog.cancel"), onClick: (close) => close() }]
  });

  const list = dialog.modal.querySelector("#open-with-list");
  const pick = dialog.modal.querySelector("#open-with-pick");

  const launch = async (program, args = "") => {
    try {
      await call("app.openWith", { path, program, args });
      dialog.close();
    } catch (error) {
      toast(error.message, "error");
    }
  };

  const renderApps = (apps) => {
    if (!apps.length) {
      const empty = document.createElement("div");
      empty.className = "hint";
      empty.textContent =
        t("dialog.noAssociatedPrograms");
      list.replaceChildren(empty);
      return;
    }

    const items = apps.map((app) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "open-with-item";
      button.title = app.exe;

      const name = document.createElement("span");
      name.className = "open-with-name";
      name.textContent = app.name || basename(app.exe);

      const exe = document.createElement("span");
      exe.className = "open-with-path";
      exe.textContent = app.exe;

      button.append(name, exe);
      button.addEventListener("click", () => launch(app.exe, app.args || ""));
      return button;
    });

    list.replaceChildren(...items);
  };

  pick.addEventListener("click", async () => {
    pick.disabled = true;
    try {
      const picked = await call("app.pickExecutable", {});
      if (!picked.canceled && picked.path) await launch(picked.path);
    } catch (error) {
      toast(error.message, "error");
    } finally {
      pick.disabled = false;
    }
  });

  try {
    const result = await call("app.openWithList", { path });
    if (dialog.bodyEl.isConnected) renderApps(Array.isArray(result.apps) ? result.apps : []);
  } catch (error) {
    if (!dialog.bodyEl.isConnected) return;
    const failure = document.createElement("div");
    failure.className = "hint";
    failure.textContent = error.message;
    list.replaceChildren(failure);
  }
}

export async function properties(target) {
  const path = typeof target === "string" ? target : target.fullPath;

  try {
    const result = await call("fs.properties", { path });
    const item = result.item;
    const type = item.isDirectory ? t("dialog.folder") : t("dialog.file");
    const space = item.space;

    const rows = [
      [t("dialog.type"), type],
      [t("dialog.size"), item.isDirectory ? "—" : formatBytes(item.size)],
      [t("dialog.created"), formatDate(item.created)],
      [t("dialog.modified"), formatDate(item.modified)],
      [t("dialog.accessed"), formatDate(item.accessed)],
      [t("dialog.attributes"), item.attributes || "—"]
    ];

    if (item.isDirectory) {
      rows.push([t("dialog.content"), `${item.childFiles} archivo(s), ${item.childDirs} carpeta(s)`]);
    }

    if (space) {
      rows.push([
        t("dialog.drive"),
        `${space.drive} ${space.label} · ${formatBytes(space.free)} libres de ${formatBytes(space.total)}`
      ]);
    }

    const dialog = showModal({
      title: item.name || basename(path),
      subtitle: t("dialog.properties"),
      body: `
        <dl class="props">
          <dt>${t("dialog.name")}</dt><dd>${escapeHtml(item.name || basename(path))}</dd>
          <dt>${t("dialog.fullPath")}</dt><dd class="mono">${escapeHtml(path)}</dd>
          ${rows
            .map(([label, value]) => `<dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd>`)
            .join("")}
          <dt>${t("dialog.attributes")}</dt><dd>${[item.readOnly ? t("dialog.readOnly") : null, item.hidden ? t("dialog.hidden") : null, item.system ? t("dialog.system") : null, item.archive ? t("dialog.file") : null, item.reparse ? t("dialog.link") : null].filter(Boolean).join(", ") || "—"}</dd>
        </dl>`,
      actions: [
        {
          label: t("dialog.copyPath"),
          onClick: async () => {
            try {
              await call("app.clipboard", { text: path });
              toast(t("dialog.pathCopied"), "success");
            } catch (error) {
              toast(error.message, "error");
            }
          }
        },
        {
          label: t("dialog.open"),
          onClick: async () => {
            try {
              await call("app.open", { path });
            } catch (error) {
              toast(error.message, "error");
            }
          }
        },
        { label: t("dialog.close"), onClick: (close) => close() }
      ]
    });

    return dialog.closed;
  } catch (error) {
    toast(error.message, "error");
  }
}

export async function about() {
  let info = {};
  try {
    info = await call("app.info");
  } catch {
    // Se muestra la información mínima aunque falle el puente.
  }

  const directories = app.addonDirectories || {};

  showModal({
    title: t("dialog.aboutTitle"),
    widthClass: "",
    body: `
      <div class="about-hero">
        <div class="about-logo">UC</div>
        <div>
          <div class="about-name">UltraCommander</div>
          <div class="about-version">${t("dialog.versionLicense", { version: escapeHtml(info.version || "1.0.0"), license: escapeHtml(info.license || "MIT") })}</div>
        </div>
      </div>
      <div class="props">
        <dt>${t("dialog.copyright")}</dt><dd>${escapeHtml(info.copyright || "© 2026 Manuel Jhobanny Morillo Ordoñez")}</dd>
        <dt>${t("dialog.framework")}</dt><dd>${escapeHtml(info.framework || "WebDesktop")} — ${escapeHtml(info.frameworkCopyright || "© 2026 Manuel Jhobanny Morillo Ordoñez (MIT)")}</dd>
        <dt>${t("dialog.environment")}</dt><dd>.NET ${escapeHtml(info.dotnet || "9")} · ${escapeHtml(info.webview || "WebView2")}</dd>
        <dt>${t("dialog.team")}</dt><dd>${escapeHtml(info.user || "")}@${escapeHtml(info.machine || "")}</dd>
      </div>
      ${directories.builtin
        ? `<div class="addon-dirs"><span class="addon-dir">Addons: ${escapeHtml(directories.builtin)}</span></div>`
        : ""}
      <div class="about-license">
        <button class="btn" type="button" id="about-license-button">${t("dialog.viewMitLicense")}</button>
        <button class="btn" type="button" id="about-addons-button">${t("dialog.addonsFolder")}</button>
      </div>`,
    actions: [{ label: t("dialog.close"), onClick: (close) => close() }],
    onOpen: (entry) => {
      entry.bodyEl.querySelector("#about-license-button").addEventListener("click", () => {
        showText("Licencia MIT", MIT_TEXT, {
          subtitle: "Copyright (c) 2026 Manuel Jhobanny Morillo Ordoñez"
        });
      });
      entry.bodyEl.querySelector("#about-addons-button").addEventListener("click", async () => {
        try {
          await call("addons.openFolder", { scope: "builtin" });
        } catch (error) {
          toast(error.message, "error");
        }
      });
    }
  });
}

export function searchDialog(defaultRoot) {
  return new Promise((resolve) => {
    let selected = null;
    let results = [];
    let searching = false;
    let dialog;

    const choose = (index) => {
      const item = results[index];
      if (!item) return;
      selected = {
        dir: dirname(item.fullPath),
        name: item.name,
        fullPath: item.fullPath,
        isDirectory: item.isDirectory
      };
      dialog.close();
    };

    dialog = showModal({
      title: t("dialog.searchFiles"),
      subtitle: t("dialog.searchSubtitle"),
      widthClass: "xwide",
      body: `
        <div class="search-body">
          <div class="search-controls">
            <div class="field" style="flex:2 1 280px">
              <label>${t("dialog.searchIn")}</label>
              <div class="row-inline">
                <input class="input" id="search-root" spellcheck="false" value="${escapeHtml(defaultRoot)}">
                <button class="btn" type="button" id="search-browse">Elegir…</button>
              </div>
            </div>
            <div class="field" style="flex:1 1 160px">
              <label>${t("dialog.mask")}</label>
              <input class="input" id="search-pattern" spellcheck="false" value="*">
            </div>
            <label class="check" style="margin-bottom:9px">
              <input type="checkbox" id="search-recursive" checked> Subcarpetas
            </label>
            <button class="btn btn-primary" type="button" id="search-run">Buscar</button>
            <button class="btn" type="button" id="search-stop" disabled>Detener</button>
          </div>
          <div class="search-status" id="search-status"></div>
          <div class="search-results" id="search-results">
            <div class="empty-note">${t("dialog.enterMaskAndSearch")}</div>
          </div>
        </div>`,
      actions: [{ label: t("dialog.close"), onClick: (close) => close() }],
      onOpen: (entry) => {
        const rootInput = entry.bodyEl.querySelector("#search-root");
        const patternInput = entry.bodyEl.querySelector("#search-pattern");
        const recursiveInput = entry.bodyEl.querySelector("#search-recursive");
        const runButton = entry.bodyEl.querySelector("#search-run");
        const stopButton = entry.bodyEl.querySelector("#search-stop");
        const statusEl = entry.bodyEl.querySelector("#search-status");
        const resultsEl = entry.bodyEl.querySelector("#search-results");

        const renderResults = () => {
          resultsEl.innerHTML = "";
          if (results.length === 0) {
            resultsEl.innerHTML = `<div class="empty-note">${t("dialog.noResults")}</div>`;
            return;
          }

          const visible = results.slice(0, 1200);
          const fragment = document.createDocumentFragment();

          visible.forEach((item, index) => {
            const row = document.createElement("div");
            row.className = "search-result";
            row.dataset.index = String(index);
            row.title = item.fullPath;

            row.innerHTML = `<svg class="row-icon ${item.isDirectory ? "folder" : "file"}"><use href="#${item.isDirectory ? "i-folder-solid" : "i-file"}"></use></svg>
              <span class="sr-name"></span><span class="sr-path"></span>`;
            row.querySelector(".sr-name").textContent = item.name;
            row.querySelector(".sr-path").textContent = item.relativePath;
            fragment.append(row);
          });

          if (results.length > visible.length) {
            const note = document.createElement("div");
            note.className = "empty-note";
            note.textContent = `Mostrando los primeros ${visible.length} de ${results.length} resultados.`;
            fragment.append(note);
          }

          resultsEl.append(fragment);
        };

        const runSearch = async () => {
          if (searching) return;

          const root = rootInput.value.trim();
          if (!root) {
            toast(t("dialog.enterSearchFolder"), "error");
            return;
          }

          searching = true;
          runButton.disabled = true;
          stopButton.disabled = false;
          statusEl.textContent = t("dialog.searching");
          resultsEl.innerHTML = `<div class="empty-note">${t("dialog.searchingMayTake")}</div>`;

          try {
            const response = await call("fs.search", {
              root,
              pattern: patternInput.value.trim() || "*",
              recursive: recursiveInput.checked,
              maxResults: 3000
            });

            results = response.results || [];
            renderResults();

            const parts = [`${results.length} resultado(s)`, `${response.elapsedMs} ms`];
            if (response.truncated) parts.push(t("dialog.limitReached"));
            if (response.canceled) parts.push("cancelado");
            statusEl.textContent = parts.join(" · ");
          } catch (error) {
            results = [];
            resultsEl.innerHTML = "";
            statusEl.textContent = "";
            toast(error.message, "error");
          } finally {
            searching = false;
            runButton.disabled = false;
            stopButton.disabled = true;
          }
        };

        runButton.addEventListener("click", runSearch);
        stopButton.addEventListener("click", async () => {
          try {
            stopButton.disabled = true;
            await call("op.cancel", {});
          } catch {
            // La búsqueda puede haber terminado ya.
          }
        });

        rootInput.addEventListener("keydown", (event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            runSearch();
          }
        });
        patternInput.addEventListener("keydown", (event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            runSearch();
          }
        });

        entry.bodyEl.querySelector("#search-browse").addEventListener("click", async () => {
          try {
            const response = await call("__dialog.selectFolder", {});
            if (response.ok && response.path) rootInput.value = response.path;
          } catch (error) {
            toast(error.message, "error");
          }
        });

        resultsEl.addEventListener("dblclick", (event) => {
          const row = event.target.closest(".search-result");
          if (row) choose(Number(row.dataset.index));
        });

        setTimeout(() => patternInput.focus(), 40);
      },
      onClose: () => resolve(selected)
    });
  });
}

/* ------------------------------------------------------------------ Progreso */

const OPERATION_LABELS = {
  copy: "Copiando",
  move: "Moviendo",
  delete: "Eliminando",
  pack: "Comprimiendo",
  unpack: "Descomprimiendo"
};

let progressCard = null;
let progressTimer = null;

function createProgressCard() {
  const card = document.createElement("div");
  card.className = "progress-card";
  card.innerHTML = `
    <div class="progress-head">
      <span class="progress-label">Operación</span>
      <span class="spacer"></span>
      <span class="progress-pct">0%</span>
      <button class="progress-cancel" type="button">${t("dialog.cancel")}</button>
    </div>
    <div class="progress-file"></div>
    <div class="progress-track"><div class="progress-fill"></div></div>
    <div class="progress-meta"><span class="pm-count"></span><span class="pm-bytes"></span></div>`;

  card.querySelector(".progress-cancel").addEventListener("click", async (event) => {
    event.currentTarget.disabled = true;
    event.currentTarget.textContent = t("dialog.cancelling");
    try {
      await call("op.cancel", {});
    } catch {
      // La operación pudo terminar antes de recibir la cancelación.
    }
  });

  document.body.append(card);
  return card;
}

function hideProgress(delay = 0) {
  clearTimeout(progressTimer);
  progressTimer = setTimeout(() => {
    progressCard?.remove();
    progressCard = null;
  }, delay);
}

export function updateProgress(payload) {
  if (!payload || !payload.operation) return;

  if (!progressCard) progressCard = createProgressCard();
  clearTimeout(progressTimer);

  const label = progressCard.querySelector(".progress-label");
  const percentEl = progressCard.querySelector(".progress-pct");
  const fileEl = progressCard.querySelector(".progress-file");
  const fill = progressCard.querySelector(".progress-fill");
  const countEl = progressCard.querySelector(".pm-count");
  const bytesEl = progressCard.querySelector(".pm-bytes");
  const cancelButton = progressCard.querySelector(".progress-cancel");

  const percent = Math.max(0, Math.min(100, Number(payload.percent) || 0));
  const finished = ["done", "error", "canceled"].includes(payload.phase);

  label.textContent =
    payload.phase === "error"
      ? t("dialog.error")
      : payload.phase === "canceled"
        ? t("dialog.cancelled")
        : payload.phase === "done"
          ? t("dialog.completed")
          : OPERATION_LABELS[payload.operation] || t("dialog.operation");

  percentEl.textContent = `${Math.round(finished && payload.phase === "done" ? 100 : percent)}%`;
  fill.style.width = `${finished && payload.phase === "done" ? 100 : percent}%`;

  fileEl.textContent = payload.fileName || payload.message || "";
  fileEl.title = fileEl.textContent;

  const counts = [];
  if (payload.total) counts.push(`${payload.current || 0} / ${payload.total}`);
  countEl.textContent = counts.join(" · ");

  const bytes = [];
  if (payload.bytesTotal) {
    bytes.push(`${formatBytes(payload.bytesDone || 0)} de ${formatBytes(payload.bytesTotal)}`);
  }
  bytesEl.textContent = bytes.join(" · ");

  cancelButton.hidden = finished || payload.canCancel === false;
  if (!finished) cancelButton.disabled = false;

  if (finished) {
    const delay = payload.phase === "done" ? 1500 : payload.phase === "error" ? 2600 : 1000;
    hideProgress(delay);
  }
}

onProgress(updateProgress);
