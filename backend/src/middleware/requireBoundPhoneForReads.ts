import type { RequestHandler } from "express";
import { deviceReplacementPolicy } from "../lib/deviceReplacementPolicy";
import { requireBoundDevice } from "./requireBoundDevice";

// R2 STAGE A (built 9 December 2026; the switch is OFF): the EXISTING bound-phone guard (requireBoundDevice, which needs no PIN, so reading is not prompted), applied to individual high-sensitivity READ routes
// only, and only while deviceReplacementPolicy.requireBoundPhoneForStageAReads is true. Switched off it is a pass-through and every route behaves exactly as before. It is NOT a second guard: when on, it IS
// requireBoundDevice, with the same refusals (403 DEVICE_NOT_VERIFIED, 503 when a lookup fails). Turning it on is a separately approved edit, made only after the hosted question (do real bound sessions always have
// a session row?) and the phone checks are answered: the guard refuses a session with no session row.
// `any` route parameters, so a route with :groupId keeps the parameter type it had before this guard was chained (the same typing the other guards use).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const requireBoundPhoneForReads: RequestHandler<any, any, any, any> = (req, res, next) => {
  if (!deviceReplacementPolicy.requireBoundPhoneForStageAReads) { next(); return; }
  return requireBoundDevice(req, res, next);
};
