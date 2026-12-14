// Safety check: the production app configuration must be exactly app.json, and the developer
// variant must differ only in identity (name, scheme, ids, no OTA updates).
const assert = require("assert");
const base = require("../app.json").expo;
const cfg = require("../app.config.js");
delete process.env.APP_VARIANT;
assert.deepStrictEqual(cfg(), base, "production app config drifted from app.json");
process.env.APP_VARIANT = "production";
assert.deepStrictEqual(cfg(), base, "APP_VARIANT=production drifted from app.json");
process.env.APP_VARIANT = "development";
const dev = cfg();
assert.notStrictEqual(dev.ios.bundleIdentifier, base.ios && base.ios.bundleIdentifier, "dev must have its own bundle id");
assert.notStrictEqual(dev.android.package, base.android && base.android.package, "dev must have its own package");
assert.strictEqual(dev.updates, undefined, "dev must not receive production OTA updates");
console.log("OK: production config == app.json; developer variant is separate");
