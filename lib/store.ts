// Einstellungen im Browser merken. Fehler (privater Modus, gesperrter Speicher) werden geschluckt.
// Einträge aus der Zeit vor der Umbenennung („weltblick:…“) werden beim ersten Lesen übernommen.
function readStored(key: string): string | null {
  const v = localStorage.getItem(`wuw:${key}`);
  if (v != null) return v;
  const old = localStorage.getItem(`weltblick:${key}`);
  if (old != null) {
    localStorage.setItem(`wuw:${key}`, old);
    localStorage.removeItem(`weltblick:${key}`);
  }
  return old;
}

export const store = {
  get<T>(key: string, fallback: T): T {
    try {
      const v = readStored(key);
      return v == null ? fallback : (JSON.parse(v) as T);
    } catch {
      return fallback;
    }
  },
  set(key: string, value: unknown) {
    try {
      localStorage.setItem(`wuw:${key}`, JSON.stringify(value));
    } catch {
      /* privater Modus */
    }
  },
};
