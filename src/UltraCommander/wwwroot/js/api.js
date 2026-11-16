// UltraCommander — puente con WebDesktop.
// Copyright (c) 2026 Manuel Jhobanny Morillo Ordoñez. Licencia MIT.

const progressListeners = new Set();

/**
 * Invoca un handler de C# y normaliza la respuesta JSON.
 * Lanza un Error si el backend responde { ok: false }.
 */
export async function call(method, args = {}) {
  if (!window.WebDesktop || typeof window.WebDesktop.invoke !== "function") {
    throw new Error("El puente de WebDesktop no está disponible.");
  }

  const raw = await window.WebDesktop.invoke(method, args);
  let data;

  try {
    data = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    data = { ok: true, value: raw };
  }

  if (data && data.ok === false) {
    throw new Error(data.error || "La operación ha fallado.");
  }

  return data ?? {};
}

export function onProgress(callback) {
  progressListeners.add(callback);
  return () => progressListeners.delete(callback);
}

window.ucProgress = (payload) => {
  for (const listener of progressListeners) {
    try {
      listener(payload);
    } catch {
      // Un listener defectuoso no debe detener las actualizaciones.
    }
  }
};
