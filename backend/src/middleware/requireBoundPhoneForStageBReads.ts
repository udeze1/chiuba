import type { RequestHandler } from "express";
import { deviceReplacementPolicy } from "../lib/deviceReplacementPolicy";
import { requireBoundDevice } from "./requireBoundDevice";

// R2 STAGE B/C/E (built 9 December 2026; the switch is OFF): the EXISTING bound-phone guard on individual profile, device-list, notification and referral READ routes, behind its OWN switch (separate from Stage A's, so
// each batch can be turned on and rolled back on its own). Switched off it is a pass-through and every route behaves exactly as before; switched on it IS requireBoundDevice with the same refusals (403
// DEVICE_NOT_VERIFIED, 503 when a lookup fails). Turning it on is a separately approved edit, made only after the hosted session-row question and the phone checks are answered.
// `any` route parameters keep each route's own parameter types (the same typing the other guards use).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const requireBoundPhoneForStageBReads: RequestHandler<any, any, any, any> = (req, res, next) => {
  if (!deviceReplacementPolicy.requireBoundPhoneForStageBReads) { next(); return; }
  return requireBoundDevice(req, res, next);
};
