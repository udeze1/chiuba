// The Ops Dashboard runs on the same machine as the backend during
// development — override with VITE_API_BASE_URL for a deployed backend.
export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "http://localhost:3000";
