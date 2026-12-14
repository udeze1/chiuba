import { Router, type Request, type Response, type NextFunction } from "express";
import { newAuditKey, auditAsync } from "../lib/auditReliable";
import { v4 as uuidv4 } from "uuid";
import { developerToolsAllowed, environmentSummary } from "../lib/environmentIsolation";
import { hasPermission } from "../lib/security";
import { supabase } from "../lib/supabase";
import {
  createSimUser, fundWallet, createSimGroup, addSimMembers, activateSimGroup, contribute, runCycle, repayEmergencyFundDebt,
  seedScenario, seedEmergencyFundReserve, archiveSimulation, listSimulation, isSimName, DeveloperToolsDisabledError,
  type ScenarioSpec, type Timing,
} from "../lib/devEdition/simulation";
import { triggerTrust } from "../lib/trust";
import { computeCommunityMetrics, computeFinancialMetrics, computeUserMetrics } from "../lib/analytics";

// Developer Edition tools. Mounted at /dev ONLY when developerToolsAllowed() is true
// (see index.ts); in any other environment this router does not exist, so a request
// to /dev is a plain 404. Every handler also re-checks, and needs an admin with the
// dev_tools permission (super admins have it).
//
// Everything here acts only on groups and users created by the developer tools
// (named "DEV · "), and every action is written to the admin audit trail.

const router = Router();

function requireDevTools(req: Request, res: Response, next: NextFunction): void {
  if (!developerToolsAllowed()) { res.status(404).json({ error: "Not found" }); return; }
  if (!hasPermission(req.adminRole, "dev_tools")) { res.status(403).json({ error: "Missing permission: dev_tools" }); return; }
  next();
}
router.use(requireDevTools);

const audit = (req: Request, action: string, target: string | undefined, detail: Record<string, unknown>) =>
  auditAsync({ key: newAuditKey(),  actorId: req.userId, actionType: `dev_tool_${action}`, targetEntityType: "dev_simulation", targetEntityId: target, afterState: detail, reason: "Developer Edition simulation (test money)" });

const fail = (res: Response, err: unknown, status = 400) => {
  if (err instanceof DeveloperToolsDisabledError) { res.status(404).json({ error: "Not found" }); return; }
  res.status(status).json({ error: err instanceof Error ? err.message : "Request failed" });
};
const uuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

// Who and what this environment is, plus every simulated group.
router.get("/status", async (_req, res) => {
  try { res.json({ success: true, environment: environmentSummary(), ...(await listSimulation()), presets: Object.keys(PRESETS) }); }
  catch (err) { fail(res, err, 500); }
});

// ── Scenarios run as background jobs: a cycle plays through the real engine and takes a while ──

type Job = { id: string; kind: string; status: "running" | "done" | "failed"; startedAt: string; finishedAt?: string; result?: unknown; error?: string };
const jobs = new Map<string, Job>();
function startJob(kind: string, run: () => Promise<unknown>): Job {
  const job: Job = { id: uuidv4(), kind, status: "running", startedAt: new Date().toISOString() };
  jobs.set(job.id, job);
  for (const [id, j] of jobs) if (j.finishedAt && Date.now() - Date.parse(j.finishedAt) > 3_600_000) jobs.delete(id);   // forget old finished jobs
  run().then((result) => { job.status = "done"; job.result = result; })
       .catch((e: Error) => { job.status = "failed"; job.error = e.message; })
       .finally(() => { job.finishedAt = new Date().toISOString(); });
  return job;
}
router.get("/jobs/:id", (req, res) => {
  const job = jobs.get(String(req.params.id));
  if (!job) { res.status(404).json({ error: "Unknown job (jobs are kept for an hour after they finish)" }); return; }
  res.json({ success: true, job });
});

export const PRESETS: Record<string, ScenarioSpec & { label: string }> = {
  starter:           { label: "Starter: 6 members, group just opened, nobody has paid yet", members: 6, cycles: 0 },
  "mid-rotation":    { label: "Mid-rotation: 6 members, 3 cycles played, one member missed cycle 2", members: 6, cycles: 3, misses: [{ cycle: 2, memberIndex: 3 }] },
  "defaults":        { label: "Defaults and Emergency Fund: 6 members, 3 cycles, two members miss, the fund covers", members: 6, cycles: 3, misses: [{ cycle: 1, memberIndex: 2 }, { cycle: 2, memberIndex: 4 }] },
  "full-rotation":   { label: "Full rotation: 5 members, every cycle played, the group completes", members: 5, cycles: 5 },
};

router.post("/scenarios", async (req, res) => {
  const { preset, spec } = (req.body ?? {}) as { preset?: string; spec?: ScenarioSpec };
  const chosen: ScenarioSpec | undefined = preset ? PRESETS[preset] : spec;
  if (!chosen) { res.status(400).json({ error: `preset must be one of ${Object.keys(PRESETS).join(", ")}, or send a spec` }); return; }
  if ((chosen.cycles ?? 0) > 20) { res.status(400).json({ error: "cycles must be 20 or fewer" }); return; }
  const job = startJob("scenario", () => seedScenario({ ...chosen }));
  await audit(req, "scenario", job.id, { preset: preset ?? "custom", spec: chosen });
  res.status(202).json({ success: true, jobId: job.id });
});

router.post("/groups/:groupId/run-cycle", async (req, res) => {
  const groupId = String(req.params.groupId);
  if (!uuid(groupId)) { res.status(400).json({ error: "groupId must be a UUID" }); return; }
  const { missUserIds, lateUserIds } = (req.body ?? {}) as { missUserIds?: string[]; lateUserIds?: string[] };
  const job = startJob("run-cycle", () => runCycle({ groupId, missUserIds: (missUserIds ?? []).filter(uuid), lateUserIds: (lateUserIds ?? []).filter(uuid) }));
  await audit(req, "run_cycle", groupId, { missUserIds, lateUserIds });
  res.status(202).json({ success: true, jobId: job.id });
});

// ── Small steps, for testing one thing at a time ──

router.post("/users", async (req, res) => {
  try {
    const name = typeof req.body?.name === "string" && req.body.name.trim() ? req.body.name.trim().slice(0, 40) : "Test User";
    const user = await createSimUser(name);
    const startingBalance = Number(req.body?.startingBalance ?? 0);
    if (startingBalance > 0) await fundWallet(user.userId, startingBalance, "starting balance");
    await audit(req, "create_user", user.userId, { name: user.name });
    res.status(201).json({ success: true, user });
  } catch (err) { fail(res, err); }
});

router.post("/users/:userId/fund", async (req, res) => {
  try {
    if (!uuid(req.params.userId)) throw new Error("userId must be a UUID");
    const { data: p } = await supabase.from("profiles").select("full_name").eq("user_id", req.params.userId).maybeSingle();
    if (!p || !isSimName(p.full_name)) throw new Error("Developer tools only fund users created by the developer tools.");
    const r = await fundWallet(req.params.userId as string, Number(req.body?.amount));
    await audit(req, "fund", req.params.userId as string, { amount: req.body?.amount });
    res.json({ success: true, ...r });
  } catch (err) { fail(res, err); }
});

router.post("/groups", async (req, res) => {
  try {
    const b = req.body ?? {};
    if (!uuid(b.leaderUserId)) throw new Error("leaderUserId must be a UUID of a developer-tools user");
    const g = await createSimGroup({ leaderUserId: b.leaderUserId, name: String(b.name ?? "Savings Circle").slice(0, 60), contributionAmount: Number(b.contributionAmount ?? 2000), frequency: b.frequency ?? "weekly", maxMembers: Number(b.maxMembers ?? 6) });
    if (Array.isArray(b.memberUserIds)) await addSimMembers(g.groupId, b.memberUserIds.filter(uuid));
    await audit(req, "create_group", g.groupId, { name: g.name });
    res.status(201).json({ success: true, ...g });
  } catch (err) { fail(res, err); }
});

router.post("/groups/:groupId/members", async (req, res) => {
  try {
    if (!uuid(req.params.groupId)) throw new Error("groupId must be a UUID");
    const count = await addSimMembers(req.params.groupId as string, (req.body?.userIds ?? []).filter(uuid));
    await audit(req, "add_members", req.params.groupId as string, { userIds: req.body?.userIds });
    res.json({ success: true, memberCount: count });
  } catch (err) { fail(res, err); }
});

router.post("/groups/:groupId/activate", async (req, res) => {
  try {
    if (!uuid(req.params.groupId)) throw new Error("groupId must be a UUID");
    const r = await activateSimGroup(req.params.groupId as string);
    await audit(req, "activate", req.params.groupId as string, r);
    res.json({ success: true, ...r });
  } catch (err) { fail(res, err); }
});

router.post("/groups/:groupId/emergency-fund-reserve", async (req, res) => {
  try {
    if (!uuid(req.params.groupId)) throw new Error("groupId must be a UUID");
    const { data: g } = await supabase.from("groups").select("name, created_by").eq("id", req.params.groupId).maybeSingle();
    if (!g || !isSimName(g.name)) throw new Error("Developer tools only act on groups created by the developer tools.");
    await seedEmergencyFundReserve(req.params.groupId as string, g.created_by as string, Number(req.body?.amount));
    await audit(req, "emergency_fund_reserve", req.params.groupId as string, { amount: req.body?.amount });
    res.json({ success: true });
  } catch (err) { fail(res, err); }
});

router.post("/groups/:groupId/contribute", async (req, res) => {
  try {
    if (!uuid(req.params.groupId) || !uuid(req.body?.userId)) throw new Error("groupId and userId must be UUIDs");
    const timing: Timing = ["early", "on_time", "late"].includes(req.body?.timing) ? req.body.timing : "on_time";
    const r = await contribute({ groupId: req.params.groupId as string, userId: req.body.userId, timing });
    await audit(req, "contribute", req.params.groupId as string, { userId: req.body.userId, timing });
    res.json({ success: true, ...r });
  } catch (err) { fail(res, err); }
});

router.post("/users/:userId/repay-debt", async (req, res) => {
  try {
    if (!uuid(req.params.userId)) throw new Error("userId must be a UUID");
    const r = await repayEmergencyFundDebt(req.params.userId as string, uuid(req.body?.debtId) ? req.body.debtId : undefined);
    await audit(req, "repay_debt", req.params.userId as string, r);
    res.json({ success: true, ...r });
  } catch (err) { fail(res, err); }
});

// Recompute trust, group and platform statistics now, so charts and reports show the simulated activity.
router.post("/groups/:groupId/refresh-intelligence", async (req, res) => {
  const groupId = String(req.params.groupId);
  if (!uuid(groupId)) { res.status(400).json({ error: "groupId must be a UUID" }); return; }
  const job = startJob("refresh-intelligence", async () => {
    const { data: members } = await supabase.from("group_members").select("user_id").eq("group_id", groupId).eq("status", "active");
    for (const m of members ?? []) await triggerTrust(m.user_id as string);
    await computeCommunityMetrics(groupId);
    await computeFinancialMetrics();
    await computeUserMetrics();
    return { members: (members ?? []).length };
  });
  await audit(req, "refresh_intelligence", groupId, {});
  res.status(202).json({ success: true, jobId: job.id });
});

// The ledger is immutable, so a reset ARCHIVES the simulation (see archiveSimulation).
router.post("/reset", async (req, res) => {
  try {
    const r = await archiveSimulation();
    await audit(req, "archive", undefined, r);
    res.json({ success: true, ...r, note: "Simulated groups were archived. The ledger is immutable by design, so their history and balances remain." });
  } catch (err) { fail(res, err); }
});

export default router;
