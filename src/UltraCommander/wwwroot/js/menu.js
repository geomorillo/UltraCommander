// UltraCommander — menús contextuales flotantes.
// Copyright (c) 2026 Manuel Jhobanny Morillo Ordoñez. Licencia MIT.

const menuRoot = document.getElementById("menu-root");

let open = null;

/**
 * Abre un menú junto a un ancla. El ancla puede ser un elemento o un rectángulo
 * virtual ({ x, y }) para menús contextuales.
 */
export function openMenu(anchor, { className = "", width = 0 } = {}) {
  closeMenu();

  const menu = document.createElement("div");
  menu.className = `menu ${className}`.trim();
  if (width) menu.style.width = `${width}px`;
  menuRoot.append(menu);

  const rect =
    typeof anchor?.getBoundingClientRect === "function"
      ? anchor.getBoundingClientRect()
      : { left: anchor?.x ?? 0, right: anchor?.x ?? 0, top: anchor?.y ?? 0, bottom: anchor?.y ?? 0 };

  menu.style.visibility = "hidden";
  menu.style.left = "0px";
  menu.style.top = "0px";

  const bounds = menu.getBoundingClientRect();
  const margin = 8;

  let left = rect.left;
  let top = rect.bottom + 4;

  left = Math.max(margin, Math.min(left, window.innerWidth - bounds.width - margin));
  if (top + bounds.height > window.innerHeight - margin) {
    const above = rect.top - bounds.height - 4;
    top = above >= margin ? above : Math.max(margin, window.innerHeight - bounds.height - margin);
  }

  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  menu.style.visibility = "";

  const onPointerDown = (event) => {
    if (!menu.contains(event.target)) closeMenu();
  };

  setTimeout(() => {
    document.addEventListener("mousedown", onPointerDown, true);
  }, 0);

  open = { menu, onPointerDown };
  return menu;
}

export function closeMenu() {
  if (!open) return;
  document.removeEventListener("mousedown", open.onPointerDown, true);
  open.menu.remove();
  open = null;
}

export function isMenuOpen() {
  return open !== null;
}

export function menuItem(menu, { label, key = "", danger = false, disabled = false, icon = "", onClick }) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `menu-item${danger ? " danger" : ""}`;
  button.disabled = disabled;

  if (icon) {
    const span = document.createElement("span");
    span.textContent = icon;
    button.append(span);
  }

  const text = document.createElement("span");
  text.textContent = label;
  button.append(text);

  if (key) {
    const shortcut = document.createElement("span");
    shortcut.className = "key";
    shortcut.textContent = key;
    button.append(shortcut);
  }

  button.addEventListener("click", () => {
    closeMenu();
    onClick?.();
  });

  menu.append(button);
  return button;
}

export function menuSeparator(menu) {
  const element = document.createElement("div");
  element.className = "menu-sep";
  menu.append(element);
}

export function menuLabel(menu, text) {
  const element = document.createElement("div");
  element.className = "menu-label";
  element.textContent = text;
  menu.append(element);
}
