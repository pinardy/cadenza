/**
 * Ask the browser to keep the score library (IndexedDB) when disk space runs low, instead of
 * clearing it like a cache. Chrome and Safari decide without asking (an installed app is kept);
 * Firefox asks the person, so this asks at most twice a visit: when the library opens and at the first
 * file save, which is a click or key press.
 */
let tries = 0;

export async function keepStorage(storage: StorageManager | undefined = globalThis.navigator?.storage): Promise<boolean> {
  if (!storage?.persist || !storage.persisted) return false;
  try {
    if (await storage.persisted()) return true;
    if (tries >= 2) return false;
    tries++;
    return await storage.persist();
  } catch {
    return false;
  }
}

/** Storage used by the app (scores, the offline app and sounds), and whether it is kept. Null where unknown. */
export async function storageUse(storage: StorageManager | undefined = globalThis.navigator?.storage): Promise<{ usage: number; kept: boolean } | null> {
  if (!storage?.estimate) return null;
  try {
    const [{ usage }, kept] = await Promise.all([storage.estimate(), storage.persisted?.() ?? false]);
    return usage === undefined ? null : { usage, kept };
  } catch {
    return null;
  }
}

export function formatBytes(n: number): string {
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}
