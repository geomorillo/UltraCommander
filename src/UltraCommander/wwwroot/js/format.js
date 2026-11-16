// UltraCommander — utilidades de formato y rutas.
// Copyright (c) 2026 Manuel Jhobanny Morillo Ordoñez. Licencia MIT.

const UNITS = ["B", "KB", "MB", "GB", "TB", "PB"];

export function formatBytes(value) {
  const number = Number(value) || 0;
  if (number < 1024) return `${number} B`;

  let size = number;
  let index = 0;
  while (size >= 1024 && index < UNITS.length - 1) {
    size /= 1024;
    index++;
  }

  const decimals = size >= 100 ? 0 : size >= 10 ? 1 : 2;
  return `${size.toLocaleString("es-ES", {
    maximumFractionDigits: decimals,
    minimumFractionDigits: 0
  })} ${UNITS[index]}`;
}

export function formatDate(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";

  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function basename(path) {
  if (!path) return "";
  const clean = path.replace(/[\\/]+$/, "");
  const index = Math.max(clean.lastIndexOf("\\"), clean.lastIndexOf("/"));
  return index >= 0 ? clean.slice(index + 1) : clean;
}

export function dirname(path) {
  if (!path) return "";
  const clean = path.replace(/[\\/]+$/, "");
  const index = Math.max(clean.lastIndexOf("\\"), clean.lastIndexOf("/"));
  if (index <= 0) return clean.slice(0, index + 1) || clean;
  return clean.slice(0, index);
}

export function joinPath(directory, name) {
  if (!directory) return name;
  return /[\\/]$/.test(directory) ? directory + name : `${directory}\\${name}`;
}

export function rootOf(path) {
  const match = /^[A-Za-z]:\\/.exec(path || "");
  if (match) return match[0];
  if (path && path.startsWith("\\\\")) {
    const parts = path.split("\\").filter(Boolean);
    return parts.length >= 2 ? `\\\\${parts[0]}\\${parts[1]}` : "\\\\";
  }
  return "";
}

const maskCache = new Map();

function maskToRegex(mask) {
  if (maskCache.has(mask)) return maskCache.get(mask);

  const pattern = mask
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*")
    .replace(/\?/g, ".");

  const regex = new RegExp(`^${pattern}$`, "i");
  maskCache.set(mask, regex);
  return regex;
}

export function matchesMask(name, filter) {
  const masks = String(filter || "")
    .split(/[;,]+/)
    .map((mask) => mask.trim())
    .filter(Boolean);

  if (masks.length === 0) return true;
  return masks.some((mask) => maskToRegex(mask).test(name));
}

export function pluralize(count, singular, plural) {
  return `${count} ${count === 1 ? singular : plural}`;
}
