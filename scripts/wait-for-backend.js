#!/usr/bin/env node
// Phase 7 dev infra fix — makes backend health visible and backend failure
// obvious inside the same `npm run dev` output that starts Expo, instead of
// requiring a second terminal + manual `curl http://localhost:3000/health`
// (see docs/TESTING.md's old two-terminal flow).
//
// Polls /health directly rather than trusting nodemon's own log lines —
// nodemon catches a crashed child and idles waiting for a file change
// rather than exiting itself, so "the backend process is still running"
// and "the backend is actually serving requests" are different things.
// Deliberately dependency-free (only Node's built-in http) and only logs on
// a state transition, not every poll, so it doesn't spam the combined
// concurrently output during normal operation.

const http = require("http");

const PORT = process.env.PORT || 3000;
const HEALTH_URL = `http://localhost:${PORT}/health`;
const POLL_MS = 3000;

let state = "unknown"; // "unknown" | "up" | "down"

function checkOnce() {
  const req = http.get(HEALTH_URL, { timeout: 2000 }, (res) => {
    res.resume(); // drain, don't care about the body
    onResult(res.statusCode === 200);
  });
  req.on("timeout", () => {
    req.destroy();
    onResult(false);
  });
  req.on("error", () => onResult(false));
}

function onResult(isUp) {
  if (isUp && state !== "up") {
    console.log(
      state === "unknown"
        ? `\n✅ Backend is up — ${HEALTH_URL}\n`
        : `\n✅ Backend is back up — ${HEALTH_URL}\n`
    );
    state = "up";
  } else if (!isUp && state !== "down") {
    console.log(
      `\n❌ BACKEND DOWN — ${HEALTH_URL} is not responding.\n` +
      `   Check the [backend] output above for the real error.\n`
    );
    state = "down";
  }
}

console.log(`⏳ Waiting for backend at ${HEALTH_URL} ...`);
checkOnce();
setInterval(checkOnce, POLL_MS);
