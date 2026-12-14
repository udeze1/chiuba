import { useEffect, useState } from "react";
import { apiRequest } from "./apiClient";

export type Environment = { appEnv: string; edition: string; nodeEnv: string; databaseProject: string; databaseIsDeveloperProject: boolean; paymentProvider: string; developerTools: boolean };
type Me = { userId: string; role: string | null; superAdmin: boolean; permissions: string[]; environment?: Environment; version?: string };

let cache: Promise<Me> | null = null;

// The admin's role and permission keys, loaded once per page load. Used only to
// hide actions the admin cannot perform: the server enforces every permission.
export function usePermissions() {
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => {
    cache ??= apiRequest<Me>("/admin/ops/me");
    cache.then(setMe).catch(() => { cache = null; setMe(null); });
  }, []);
  const can = (key: string) => !!me && (me.superAdmin || me.permissions.includes(key));
  return { me, can };
}
