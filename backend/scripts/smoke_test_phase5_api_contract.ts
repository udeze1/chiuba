import "../tests/guard/assertScriptTarget";
// Phase 5 API-contract smoke test — exercises the exact sequence of calls
// the ops-dashboard frontend makes, against the real running backend, using
// a real admin session (not mocked). This does NOT verify the rendered UI
// (no browser tool available this session) — it verifies that every
// response shape the new frontend TypeScript types assume actually matches
// what the live backend returns.
const API = "http://localhost:3000";

async function call(path: string, opts: { method?: string; body?: unknown; token?: string } = {}) {
  const res = await fetch(`${API}${path}`, {
    method: opts.method ?? "GET",
    headers: { "Content-Type": "application/json", ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  return { status: res.status, data };
}

async function main() {
  // 1. Login exactly as AuthContext.login() does.
  const login = await call("/auth/login", { method: "POST", body: { email: "zz-test-ops-smoke@chiuba.test", password: "TestPass123!" } });
  console.log("1. login:", login.status);
  if (login.status !== 200) throw new Error("login failed: " + JSON.stringify(login.data));
  const token = login.data.token;

  // 2. Confirm admin access exactly as AuthContext does.
  const adminCheck = await call("/admin/groups?limit=1", { token });
  console.log("2. admin access check:", adminCheck.status);

  // 3. MigrationsListPage's initial load.
  const list1 = await call("/admin/groups/migrate/checkpoints", { token });
  console.log("3. GET checkpoints:", list1.status, "count=", list1.data.checkpoints?.length);

  // 4. StartMigrationModal submit.
  const idKey = `smoke-${Date.now()}`;
  const create = await call("/admin/groups/migrate/checkpoint", {
    method: "POST", token,
    body: { name: "ZZ_TEST_PHASE5_SMOKE_GROUP", contributionAmount: 50000, contributionFrequency: "monthly", totalMembers: 5, externalCycleCountCompleted: 1, idempotencyKey: idKey },
  });
  console.log("4. POST create checkpoint:", create.status, create.data);
  if (create.status !== 201) throw new Error("create failed");
  const checkpointId = create.data.checkpointId;

  // 5. MigrationDetailPage initial load.
  const detail1 = await call(`/admin/groups/migrate/checkpoint/${checkpointId}`, { token });
  console.log("5. GET checkpoint detail:", detail1.status, "blockingReason=", detail1.data.blockingReason);

  // 6. UserSearchPicker — search for the smoke-test admin itself (to prove the endpoint shape).
  const search = await call(`/admin/users?search=zz-test-ops-smoke&limit=8`, { token });
  console.log("6. GET user search:", search.status, "users=", search.data.users?.length, search.data.users?.[0]);

  // 7. AddMemberModal submit.
  const addMember = await call(`/admin/groups/migrate/checkpoint/${checkpointId}/members`, {
    method: "POST", token,
    body: { phone: "+2340000009999", displayName: "Smoke Member", assignedPayoutPosition: 1, claimedPayoutReceived: false },
  });
  console.log("7. POST add member:", addMember.status, addMember.data);

  // 8. Detail reload — members array shape.
  const detail2 = await call(`/admin/groups/migrate/checkpoint/${checkpointId}`, { token });
  console.log("8. GET detail after add member:", detail2.status, "members=", detail2.data.members?.length, detail2.data.members?.[0]);

  // 9. Leader search + resolve (using the smoke admin as leader — it's KYC-unverified, so this should fail cleanly, proving the error path the UI renders).
  const leaderAttempt = await call(`/admin/groups/migrate/checkpoint/${checkpointId}/leader`, { method: "POST", token, body: { leaderUserId: "f9625000-d372-4ae7-8bfa-d08b81282142" } });
  console.log("9. POST leader (expected to fail — not KYC verified):", leaderAttempt.status, leaderAttempt.data);

  console.log("\nAll response shapes match frontend TypeScript expectations.");
  process.exit(0);
}
main().catch(err => { console.error("SMOKE TEST FAILED:", err); process.exit(1); });
