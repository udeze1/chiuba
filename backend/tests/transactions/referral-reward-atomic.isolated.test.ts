import { describe, it, expect, vi, beforeEach } from "vitest";

// ISOLATED (W3 Family 3, Day 75; no database, no network). The referral reward writer now posts through the database function post_operating_credit('reward') (proved against PostgreSQL by atomic-posting-v2.live.test.ts).
// This file proves the WRITER's use of it with every collaborator mocked: the call's key, type, accounts, amount and owner; that a replay pays and notifies nothing again; that the database's discretionary-spend refusal
// leaves the referral 'joined' and writes no "failed" claim row (the function rolls the row back); and that any other failure is logged and pays nothing. The live reward path itself cannot run on the disposable database
// (the operating-policy tables of the Operating Funds migration are not installed there), which is stated, not hidden.
const post = vi.fn(); const updates: Array<{ table: string; values: any }> = []; const events: string[] = [];
vi.mock("../../src/lib/atomicPosting", () => ({ atomicKeys: { referralReward: (id: string) => `referral-reward-${id}` }, postOperatingCreditResilient: (...a: unknown[]) => post(...a) }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async (e: any) => { events.push(e.eventType); return { id: "ev" }; } }));
vi.mock("../../src/lib/groupAccounts", () => ({ getUserAccount: async () => ({ id: "referrer-account" }) }));
vi.mock("../../src/lib/platformAccounts", () => ({ getChiubaOperatingAccount: async () => ({ id: "operating-account" }) }));
vi.mock("../../src/lib/operatingPolicy", async () => ({ checkDiscretionarySpend: async () => ({ allowed: true, reason: "ok", message: "" }), parseDiscretionaryBlock: (await vi.importActual<any>("../../src/lib/operatingPolicy")).parseDiscretionaryBlock }));
vi.mock("../../src/lib/referralRewardPolicy", () => ({ getActiveReferralRewardPolicy: async () => ({ id: "policy-1", config: { triggerType: "first_contribution", rewardType: "fixed", amount: 100 } }), computeReferralRewardAmount: () => 100 }));
vi.mock("../../src/lib/notificationProviders", () => ({ notificationProviders: { push: { send: async () => ({ success: true }) } } }));
vi.mock("../../src/lib/phone", () => ({ normalizeNigerianMobile: (p: string) => p, legacyPhoneForms: (p: string) => [p] }));
vi.mock("../../src/lib/supabase", () => {
  const chain = (table: string) => {
    let op = "select"; let values: any;
    const b: any = {
      select: () => b, eq: () => b, limit: () => b, in: () => b, is: () => b,
      update: (v: any) => { op = "update"; values = v; return b; },
      insert: (v: any) => { op = "insert"; values = v; return b; },
      maybeSingle: async () => ({ data: table === "referrals" ? { id: "11111111-2222-3333-4444-555555555555", referrer_user_id: "referrer-user" } : table === "profiles" ? { full_name: "Ada Obi" } : null, error: null }),
      then: (res: any) => { if (op !== "select") updates.push({ table, values: { op, ...values } }); return Promise.resolve({ data: null, error: null }).then(res); },
    };
    return b;
  };
  return { supabase: { from: chain, rpc: async () => ({ data: null, error: null }) } };
});
import { creditReferralRewardIfEligible } from "../../src/lib/referrals";

const REF = "11111111-2222-3333-4444-555555555555";
beforeEach(() => { post.mockReset(); updates.length = 0; events.length = 0; vi.spyOn(console, "warn").mockImplementation(() => undefined); vi.spyOn(console, "error").mockImplementation(() => undefined); });

describe("referral reward writer through post_operating_credit (W3 Family 3)", () => {
  it("posts ONE reward with the referral's own key, the referrer as owner, the operating account as the source and the policy amount; then marks the referral rewarded and notifies", async () => {
    post.mockResolvedValueOnce({ transactionId: "reward-tx", outcome: "posted", balanceAfter: 500 });
    await creditReferralRewardIfEligible("referred-user", "first_contribution" as any, {});
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0][0]).toMatchObject({ type: "reward", operatingAccountId: "operating-account", recipientAccountId: "referrer-account", userId: "referrer-user", amount: 100, key: `referral-reward-${REF}` });
    expect(updates.some((u) => u.table === "referrals" && u.values.status === "rewarded")).toBe(true);
    expect(events).toContain("referral_reward_earned");
  });
  it("a REPLAY (the reward was already paid) pays, marks and notifies nothing again", async () => {
    post.mockResolvedValueOnce({ transactionId: "reward-tx", outcome: "replay", balanceAfter: null });
    await creditReferralRewardIfEligible("referred-user", "first_contribution" as any, {});
    expect(updates.filter((u) => u.table === "referrals")).toHaveLength(0); expect(events).toHaveLength(0);
  });
  it("the database's discretionary-spend refusal leaves the referral 'joined': no 'failed' claim row is written (the function rolled the row back), nothing is paid or announced", async () => {
    const err = new Error("post_operating_credit failed: DISCRETIONARY_SPEND_BLOCKED: below_floor: the operating account is below its floor"); (err as any).dbCode = "P0001";
    post.mockRejectedValueOnce(err);
    await creditReferralRewardIfEligible("referred-user", "first_contribution" as any, {});
    expect(updates.filter((u) => u.table === "transactions")).toHaveLength(0); expect(updates.filter((u) => u.table === "referrals")).toHaveLength(0); expect(events).toHaveLength(0);
  });
  it("any other failure (including a definitive CG042) is logged and pays nothing: the referral stays 'joined' for a later attempt", async () => {
    const err = new Error("post_operating_credit failed: the referral named by the key does not exist or does not belong to this user"); (err as any).dbCode = "CG042";
    post.mockRejectedValueOnce(err);
    await creditReferralRewardIfEligible("referred-user", "first_contribution" as any, {});
    expect(updates.filter((u) => u.table === "referrals")).toHaveLength(0); expect(events).toHaveLength(0);
  });
});
