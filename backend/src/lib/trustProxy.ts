// Behind a hosting platform's load balancer every request arrives from the platform's address. Unless Express is told how many
// proxies to trust, `req.ip` is that one address for EVERY customer, and the per-IP rate limits (200/min general, 10 per 15 min
// on /auth) become one shared bucket for the whole country: ten login attempts nationally would lock everybody out.
// TRUST_PROXY tells Express how many proxy hops to believe.
//
//   unset or empty   leave Express as it is (correct when the process is reached directly, as on a developer machine)
//   a whole number   trust that many hops, e.g. 1 for one load balancer (the normal case)
//   0 / false        trust none (explicit)
//   loopback | linklocal | uniquelocal, or a comma-separated list of those names / IP addresses / CIDR ranges
//
// "true" is refused on purpose: it believes every X-Forwarded-For header, so any caller could pick the IP the rate limiter sees
// and so defeat the limits entirely.

import { isIP } from "node:net";

export type TrustProxyResult =
  | { ok: true; value: number | false | string | undefined }
  | { ok: false; reason: string };

const NAMED = new Set(["loopback", "linklocal", "uniquelocal"]);
// An IPv4/IPv6 address, optionally with a CIDR prefix that is in range for its family (Express throws on an invalid one).
function isAddressOrCidr(part: string): boolean {
  const [addr, prefix, ...rest] = part.split("/");
  if (rest.length > 0) return false;
  const family = isIP(addr);
  if (family === 0) return false;
  if (prefix === undefined) return true;
  return /^\d{1,3}$/.test(prefix) && Number(prefix) <= (family === 4 ? 32 : 128);
}

export function parseTrustProxy(raw: string | undefined): TrustProxyResult {
  const value = (raw ?? "").trim();
  if (value === "") return { ok: true, value: undefined };
  const lower = value.toLowerCase();
  if (lower === "true") return { ok: false, reason: 'TRUST_PROXY="true" trusts every X-Forwarded-For header, so any caller could choose the IP the rate limiter sees. Use the number of proxy hops (usually 1).' };
  if (lower === "false") return { ok: true, value: false };
  if (/^\d+$/.test(value)) {
    const hops = Number(value);
    if (hops > 10) return { ok: false, reason: `TRUST_PROXY=${value} is not a plausible number of proxy hops (0 to 10).` };
    return { ok: true, value: hops };
  }
  const parts = value.split(",").map(p => p.trim()).filter(Boolean);
  if (parts.length > 0 && parts.every(p => NAMED.has(p.toLowerCase()) || isAddressOrCidr(p))) return { ok: true, value: parts.join(",") };
  return { ok: false, reason: `TRUST_PROXY="${value}" is not a hop count, a name (loopback, linklocal, uniquelocal) or a list of addresses/CIDR ranges.` };
}
