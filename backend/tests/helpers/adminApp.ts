import crypto from "crypto";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { supabase, createAuthClient } from "../../src/lib/supabase";
import { installAdminGuards } from "../../src/middleware/adminGuard";
import adminRoutes from "../../src/routes/admin";
import adminOpsRoutes from "../../src/routes/adminOps";
import adminMfaRoutes from "../../src/routes/adminMfa";
import devEditionRoutes from "../../src/routes/devEdition";
import { authMiddleware, requireAdmin } from "../../src/middleware/auth";
import { createTestUser, type TestUser } from "./testUser";

// A real HTTP server with the SAME admin guard chain the production server
// installs (middleware/adminGuard.ts), the real admin routes and the real MFA
// routes, against the real (dev) database. The scheduler route itself lives in
// index.ts, so a stand-in handler sits behind the real guard to prove the guard.

export async function startAdminApp(): Promise<{ base: string; stop: () => void }> {
  const app = express();
  app.use(express.json());
  installAdminGuards(app);
  app.post("/scheduler/trigger/:job", (_req, res) => { res.json({ ran: true }); });
  app.get("/scheduler/status", (_req, res) => { res.json({ ok: true }); });
  // Same chain index.ts uses for /dev (the router itself 404s unless developer tools are allowed).
  app.use("/dev", authMiddleware, requireAdmin, devEditionRoutes);
  app.use("/admin-mfa", adminMfaRoutes);
  app.use("/admin/ops", adminOpsRoutes);
  app.use("/admin", adminRoutes);
  let server!: Server;
  await new Promise<void>((r) => { server = app.listen(0, r); });
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, stop: () => server.close() };
}

export type TestAdmin = TestUser & { roleId: string; adminRowId: string };

export async function createTestAdmin(label: string, permissions: Record<string, boolean>): Promise<TestAdmin> {
  const user = await createTestUser(`admin-${label}`);
  const { data: role, error: roleErr } = await supabase.from("admin_roles").insert({ org_id: process.env.CHIUBA_ORG_ID, name: `zz_test_${label}_${Date.now()}`, permissions }).select("id").single();
  if (roleErr || !role) throw new Error(`role insert failed: ${roleErr?.message}`);
  const { data: row, error: adminErr } = await supabase.from("admin_users").insert({ org_id: process.env.CHIUBA_ORG_ID, user_id: user.userId, role_id: role.id, is_active: true }).select("id").single();
  if (adminErr || !row) throw new Error(`admin_users insert failed: ${adminErr?.message}`);
  return { ...user, roleId: role.id as string, adminRowId: row.id as string };
}

// Test admins must not stay active: active admins receive real ops alerts.
export async function deactivateTestAdmins(admins: TestAdmin[]): Promise<void> {
  for (const a of admins) await supabase.from("admin_users").update({ is_active: false }).eq("id", a.adminRowId);
}

export async function login(user: TestUser): Promise<{ accessToken: string; refreshToken: string }> {
  const { data, error } = await createAuthClient().auth.signInWithPassword({ email: user.email, password: "TestPass123!" });
  if (error || !data.session) throw new Error(`login failed: ${error?.message}`);
  return { accessToken: data.session.access_token, refreshToken: data.session.refresh_token };
}

export function call(base: string, token: string | null) {
  return async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : {} } as { status: number; body: any };
  };
}

// RFC 6238 TOTP (SHA-1, 6 digits, 30 s), enough to act as the authenticator app.
function base32Decode(s: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const c of s.replace(/=+$/, "").toUpperCase()) bits += alphabet.indexOf(c).toString(2).padStart(5, "0");
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}
export function totp(secret: string, atMs = Date.now()): string {
  const counter = Math.floor(atMs / 1000 / 30);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac("sha1", base32Decode(secret)).update(buf).digest();
  const off = h[h.length - 1] & 0xf;
  const n = ((h[off] & 0x7f) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3];
  return String(n % 1_000_000).padStart(6, "0");
}
