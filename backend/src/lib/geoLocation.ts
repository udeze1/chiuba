// ── IP Geolocation Provider Abstraction ─────────────────────────────────────
//
// Same "one interface, swappable implementation" discipline as
// PaymentProvider/OtpProvider/notificationProviders. Only real caller today:
// auth.ts's /login, for SR-16 (login from new location).
//
// Provider: ip-api.com's free tier — no signup, no API key, no cost. Chosen
// specifically to avoid a commercial/vendor decision (unlike Termii/VFD):
// nothing to provision, nothing to pay for, nothing blocking. Free-tier
// limits (45 req/min, HTTP not HTTPS) are acceptable here since resolution
// only happens once per login, not per request.
//
// GEO_MOCK_MODE defaults true, same convention as every other provider in
// this codebase — tests and local dev never make a real network call unless
// explicitly opted in.

const GEO_MOCK_MODE = process.env.GEO_MOCK_MODE !== "false";

export type GeoLocationResult = { location: string | null };

export interface GeoLocationProvider {
  readonly name: string;
  resolve(ip: string): Promise<GeoLocationResult>;
}

// Loopback/private ranges can never be resolved by a public geolocation API
// (dev machines, the test suite, requests behind a LAN) — short-circuit
// before spending a network call on something guaranteed to fail.
function isPrivateOrLoopback(ip: string): boolean {
  const normalized = ip.replace(/^::ffff:/, "");
  return (
    normalized === "::1" ||
    normalized === "127.0.0.1" ||
    normalized.startsWith("10.") ||
    normalized.startsWith("192.168.") ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(normalized)
  );
}

class IpApiGeoLocationProvider implements GeoLocationProvider {
  readonly name = "ip-api";

  async resolve(ip: string): Promise<GeoLocationResult> {
    if (GEO_MOCK_MODE) {
      // Deterministic per input IP (not a fixed constant) so tests can
      // actually exercise the "location changed between logins" crossing —
      // a real geolocation API would naturally vary by IP the same way.
      if (!ip || isPrivateOrLoopback(ip)) return { location: null };
      return { location: `Mock City (${ip})` };
    }
    if (!ip || isPrivateOrLoopback(ip)) {
      return { location: null };
    }

    try {
      const response = await fetch(`http://ip-api.com/json/${encodeURIComponent(ip)}?fields=status,city,country`, {
        signal: AbortSignal.timeout(3000),
      });
      const data = await response.json().catch(() => null) as { status?: string; city?: string; country?: string } | null;
      if (!data || data.status !== "success") return { location: null };

      const parts = [data.city, data.country].filter((p): p is string => !!p);
      return { location: parts.length > 0 ? parts.join(", ") : null };
    } catch {
      // Network failure/timeout never blocks login — this is a best-effort
      // reassurance signal, not a security gate.
      return { location: null };
    }
  }
}

export const geoLocationProvider: GeoLocationProvider = new IpApiGeoLocationProvider();
