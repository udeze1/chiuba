// Device-only storage for everything that can authorise or unlock a session:
// access/refresh tokens, user id, phone, PIN hash, liveness flag.
//
// WHY: expo-secure-store's default iOS accessibility (WHEN_UNLOCKED) is
// backup-eligible — an encrypted iCloud/iTunes backup restored onto another
// phone carries those items (and the PIN hash) with it, so a restored phone
// would hold a live session. THIS_DEVICE_ONLY items are never included in
// backups or migrated. (Android's cloud backup and device transfer already
// exclude SecureStore data through the expo-secure-store config plugin, and
// app.json also sets android.allowBackup=false; the flag below is ignored there.)
//
// MIGRATION (verified in the installed module's iOS source): SecureStore.set
// on an EXISTING item only updates its value (SecItemUpdate) and never changes
// its accessibility — so rewriting old items with the new option would silently
// leave them backup-eligible. Instead, device-only items live under NEW names
// ("v2_" prefix). On first read of a name, a legacy value is copied to the new
// name, read back to confirm, and only then deleted. A crash at any point
// leaves a readable copy; nothing is ever lost.
//
// This module is platform-free (backend/tests run it); session.ts injects
// expo-secure-store.

export type SecureBackend = {
  get(name: string): Promise<string | null>;
  // deviceOnly=true → WHEN_UNLOCKED_THIS_DEVICE_ONLY on iOS.
  set(name: string, value: string, deviceOnly: boolean): Promise<void>;
  delete(name: string): Promise<void>;
};

const V2_PREFIX = "v2_";
export const deviceOnlyName = (legacyName: string): string => `${V2_PREFIX}${legacyName}`;

export function createDeviceOnlyItems(backend: SecureBackend, onWarn: (message: string) => void = () => undefined) {
  async function read(name: string): Promise<string | null> {
    const current = await backend.get(deviceOnlyName(name));
    if (current !== null) return current;

    const legacy = await backend.get(name);
    if (legacy === null) return null;

    // Copy forward, confirm, then remove the backup-eligible original. Any
    // failure keeps the legacy value in place and still returns it — signing in
    // must never fail because a migration step did.
    try {
      await backend.set(deviceOnlyName(name), legacy, true);
      if ((await backend.get(deviceOnlyName(name))) === legacy) {
        await backend.delete(name);
      } else {
        onWarn(`secure item "${name}" could not be confirmed after migration; keeping the original`);
      }
    } catch {
      onWarn(`secure item "${name}" could not be migrated to device-only storage yet`);
    }
    return legacy;
  }

  async function write(name: string, value: string): Promise<void> {
    await backend.set(deviceOnlyName(name), value, true);
    // Drop any leftover legacy copy so a stale, backup-eligible value can't be
    // read back later. Best effort — the new copy is already authoritative.
    await backend.delete(name).catch(() => undefined);
  }

  async function remove(name: string): Promise<void> {
    await Promise.all([backend.delete(deviceOnlyName(name)), backend.delete(name)]);
  }

  return { read, write, remove };
}
