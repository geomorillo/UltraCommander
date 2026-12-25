// UltraCommander — internacionalización (i18n) con archivos JSON.
// Copyright (c) 2026 Manuel Jhobanny Morillo Ordoñez. Licencia MIT.

const dictionaries = {};
let currentLanguage = "es";
let currentDictionary = {};

const SUPPORTED = new Set(["es", "en", "de", "nl"]);

export function normalizeLanguage(value) {
  return SUPPORTED.has(value) ? value : "es";
}

export async function loadLanguage(language) {
  currentLanguage = normalizeLanguage(language);

  if (!dictionaries.es) {
    try {
      dictionaries.es = await (await fetch("lang/es.json")).json();
    } catch {
      dictionaries.es = {};
    }
  }

  if (!dictionaries[currentLanguage]) {
    try {
      dictionaries[currentLanguage] = await (await fetch(`lang/${currentLanguage}.json`)).json();
    } catch {
      dictionaries[currentLanguage] = {};
    }
  }

  currentDictionary = {
    ...(dictionaries.es || {}),
    ...(currentLanguage === "es" ? {} : dictionaries[currentLanguage] || {})
  };

  document.documentElement.lang = currentLanguage;
  return currentLanguage;
}

export function t(key, params = {}) {
  let value = currentDictionary[key];
  if (value == null) value = key;

  return String(value).replace(/\{(\w+)\}/g, (_, name) =>
    params[name] != null ? String(params[name]) : `{${name}}`
  );
}

export function applyI18n(root = document) {
  root.querySelectorAll("[data-i18n]").forEach((el) => {
    el.textContent = t(el.dataset.i18n);
  });
  root.querySelectorAll("[data-i18n-title]").forEach((el) => {
    el.title = t(el.dataset.i18nTitle);
  });
  root.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
    el.placeholder = t(el.dataset.i18nPlaceholder);
  });
  root.querySelectorAll("[data-i18n-aria]").forEach((el) => {
    el.setAttribute("aria-label", t(el.dataset.i18nAria));
  });
}

export function currentLanguageCode() {
  return currentLanguage;
}
