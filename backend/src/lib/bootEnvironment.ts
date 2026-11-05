// Imported for its side effect, immediately after dotenv and BEFORE anything reads NODE_ENV (ES imports run in order, so this runs before validateEnv, the
// environment-isolation check, the readiness gate and every module-level NODE_ENV read). See lib/productionEnvironment.ts.
import { normalizeProductionEnvironment, isProductionEnvironment, KNOWN_NODE_ENVS } from "./productionEnvironment";

const r = normalizeProductionEnvironment();
if (r.changed) {
  console.warn(`[ENV] APP_ENV or NODE_ENV declares production but NODE_ENV was ${r.from === undefined ? "unset" : JSON.stringify(r.from)}; treating this process as NODE_ENV=production (all production safety checks apply).`);
} else if (!isProductionEnvironment() && process.env.NODE_ENV && !(KNOWN_NODE_ENVS as readonly string[]).includes(process.env.NODE_ENV.trim().toLowerCase())) {
  console.warn(`[ENV] NODE_ENV is ${JSON.stringify(process.env.NODE_ENV)}, which is not development, test or production; production checks do NOT apply (set NODE_ENV=production or APP_ENV=production for a production deployment).`);
}
