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
  return `http://localhost:${BACKEND_PORT}`; // web / simulator fallback
}

export const API_BASE_URL = detectApiBaseUrl();
