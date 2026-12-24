// Launches the Developer Edition without any extra dependency (works the same on Windows and macOS).
//   node scripts/dev-edition.js backend   -> API with APP_ENV=development and developer tools on
//   node scripts/dev-edition.js app       -> Expo with the "CHiUBA Dev" app variant
const { spawn } = require("child_process");
const path = require("path");
const target = process.argv[2];
const shell = process.platform === "win32";
if (target === "backend") {
  spawn("npx", ["nodemon", "--watch", "src", "--exec", "ts-node", "src/index.ts"], {
    cwd: path.join(__dirname, "..", "backend"), stdio: "inherit", shell,
    env: { ...process.env, APP_ENV: "development", DEV_TOOLS_ENABLED: "true" },
  });
} else if (target === "app") {
  spawn("npx", ["expo", "start"], {
    cwd: path.join(__dirname, ".."), stdio: "inherit", shell,
    env: { ...process.env, APP_VARIANT: "development", EXPO_PUBLIC_APP_ENV: "development" },
  });
} else {
  console.error("Usage: node scripts/dev-edition.js <backend|app>");
  process.exit(1);
}
