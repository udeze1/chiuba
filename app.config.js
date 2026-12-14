// One app, two editions, one source.
//
// app.json stays the single source of truth for the app's configuration. This file reads it
// and, ONLY for the Developer Edition, overrides the few things that must differ so the two
// can be installed on the same phone and cannot be confused:
//
//   APP_VARIANT unset or "production"  ->  app.json exactly as it is (no change to production).
//   APP_VARIANT=development            ->  "CHiUBA Dev", its own bundle id / package / link scheme,
//                                          and no over-the-air updates from the production channel.
//
// Which backend and which database the app talks to is NOT decided here. It comes from
// EXPO_PUBLIC_API_BASE_URL (see src/lib/apiConfig.ts) and the backend's own environment, so the
// same app code runs against either edition. EXPO_PUBLIC_APP_ENV=development additionally turns on
// the on-screen "Developer Edition" banner (src/lib/appEnvironment.ts).
//
// The Developer Edition identifiers are fixed here (reviewed in git), never read from the environment,
// so a stray variable cannot rename the production app.
const base = require("./app.json").expo;

const DEVELOPER_EDITION = {
  name: "CHiUBA Dev",
  scheme: "chiuba-dev",
  ios: { bundleIdentifier: "app.chiuba.dev" },
  android: { package: "app.chiuba.dev" },
};

module.exports = () => {
  const variant = process.env.APP_VARIANT ?? "production";
  if (variant === "production") return base;
  if (variant !== "development") {
    throw new Error(`APP_VARIANT must be "production" or "development" (got "${variant}")`);
  }
  const { updates, ...rest } = base;   // the Developer Edition never receives production OTA updates
  return {
    ...rest,
    name: DEVELOPER_EDITION.name,
    scheme: DEVELOPER_EDITION.scheme,
    ios: { ...rest.ios, bundleIdentifier: DEVELOPER_EDITION.ios.bundleIdentifier },
    android: { ...rest.android, package: DEVELOPER_EDITION.android.package },
    extra: { ...rest.extra, appVariant: "development" },
  };
};
