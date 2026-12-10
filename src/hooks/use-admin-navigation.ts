import { useCallback, useEffect, useState } from "react";
import {
  getNavigationStorageKey,
  parseNavigationPreferences,
  type NavigationPreferences,
} from "@/components/admin/admin-navigation";

type PreferenceUpdate = Partial<NavigationPreferences> | ((current: NavigationPreferences) => NavigationPreferences);

function readPreferences(key: string | null) {
  try {
    return parseNavigationPreferences(key ? window.localStorage.getItem(key) : null);
  } catch {
    return parseNavigationPreferences(null);
  }
}

/** Only navigation IDs and display preferences are stored; never page or customer data. */
export function useAdminNavigationPreferences(userId?: string) {
  const key = userId ? getNavigationStorageKey(userId) : null;
  const [snapshot, setSnapshot] = useState(() => ({ key, preferences: readPreferences(key), external: true }));
  const [canPersist, setCanPersist] = useState(true);
  const preferences = snapshot.key === key ? snapshot.preferences : readPreferences(key);

  useEffect(() => {
    setSnapshot((current) => current.key === key ? current : { key, preferences: readPreferences(key), external: true });
    setCanPersist(true);
  }, [key]);

  useEffect(() => {
    // A user switch must never write the previous user's preferences to the new key.
    if (!key || snapshot.key !== key || snapshot.external) return;
    try {
      window.localStorage.setItem(key, JSON.stringify(snapshot.preferences));
      setCanPersist(true);
    } catch {
      setCanPersist(false);
    }
  }, [key, snapshot]);

  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (key && event.storageArea === window.localStorage && (event.key === key || event.key === null)) {
        // Read the latest value, not a possibly queued stale event; never echo external changes.
        const latest = readPreferences(key);
        setSnapshot((current) => current.key === key && JSON.stringify(current.preferences) === JSON.stringify(latest)
          ? current : { key, preferences: latest, external: true });
      }
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, [key]);

  const updatePreferences = useCallback((update: PreferenceUpdate) => {
    setSnapshot((current) => {
      const previous = current.key === key ? current.preferences : readPreferences(key);
      const next = parseNavigationPreferences(typeof update === "function" ? update(previous) : { ...previous, ...update });
      if (current.key === key && JSON.stringify(previous) === JSON.stringify(next)) return current;
      return { key, preferences: next, external: false };
    });
  }, [key]);

  const resetPreferences = useCallback(() => updatePreferences(parseNavigationPreferences(null)), [updatePreferences]);

  return { preferences, updatePreferences, resetPreferences, canPersist };
}

export type AdminNavigationState = ReturnType<typeof useAdminNavigationPreferences>;
