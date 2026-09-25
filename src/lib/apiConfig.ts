import Constants from "expo-constants";

const BACKEND_PORT = 3000;

// A physical phone running Expo Go can't reach the dev machine's
// "localhost" — it needs the machine's actual LAN IP. Metro already knows
// that address (it's how the phone reached the app at all), so derive the
// API host from it instead of hardcoding an IP that changes per network.
function detectApiBaseUrl(): string {
  // Remote-demo override (e.g. sharing the app over an Expo tunnel with
  // testers off the local network) — the backend then needs its own public
  // tunnel too, since a LAN IP is unreachable from outside the network.
  // Not used in normal same-network development.
  if (process.env.EXPO_PUBLIC_API_BASE_URL) {
    return process.env.EXPO_PUBLIC_API_BASE_URL;
  }

  const hostUri = Constants.expoConfig?.hostUri; // e.g. "192.168.1.42:8081"
  const host = hostUri?.split(":")[0];
  if (host) {
    return `http://${host}:${BACKEND_PORT}`;
  }

  // Phase 9 (production readiness gate, mobile side) — docs/PRODUCTION_READINESS.md
  // §19: a real app-store build has no Metro host to read and no reason
  // EXPO_PUBLIC_API_BASE_URL would be set unless someone deliberately
  // configured it at build time. Silently falling through to localhost here
  // would mean a shipped production build quietly tries to reach the
  // installing user's own phone — the exact "production API missing"
  // failure this gate exists to catch. Fail loudly instead, but only for a
  // real (non-__DEV__) build — Expo Go, dev client, and the simulator all
  // set __DEV__ true and keep the localhost fallback below.
  if (!__DEV__) {
    throw new Error(
      "CHiUBA: no backend URL configured for this production build. " +
      "Set EXPO_PUBLIC_API_BASE_URL at build time — see docs/PRODUCTION_READINESS.md §19."
    );
  }

  return `http://localhost:${BACKEND_PORT}`; // web / simulator fallback (dev only)
}

export const API_BASE_URL = detectApiBaseUrl();
