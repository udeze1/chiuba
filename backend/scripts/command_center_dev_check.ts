import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });
process.env.VFD_MOCK_MODE = "true"; process.env.OTP_MOCK_MODE = "true";
import fs from "fs";
(async () => {
  const { buildMoneyControlChecks, MONEY_CHECK_KEYS } = await import("../src/lib/opsMoneyChecks");
  const { buildDrilldown } = await import("../src/lib/opsDrilldown");
  const host = new URL(process.env.SUPABASE_URL ?? "http://none").hostname;
  const checks = await buildMoneyControlChecks();
  const out: Record<string, unknown>[] = [];
  for (const c of checks) {
    const d = await buildDrilldown(c.key);
    out.push({ key: c.key, status: c.status, summary: c.summary.slice(0, 260), drilldownRows: d?.items.length ?? null, drilldownAnswers: d ? Object.keys(d.answers).length : null, resolvedAnswer: d?.answers.resolved ?? null });
  }
  const bad = out.filter(o => o.status === "ok" && /not measured|could not/i.test(String(o.summary)));
  fs.writeFileSync("C:/Users/DELL/chiuba/docs/evidence/money_movement_closure/command_center_controls_dev_" + new Date().toISOString().slice(0, 10) + ".json", JSON.stringify({ generatedAt: new Date().toISOString(), target: `Chiuba-dev (${host}); read-only; no browser involved; the controls' own code run through a script`, keysExpected: MONEY_CHECK_KEYS.length, controls: out, falseGreenSuspects: bad.length }, null, 1));
  for (const o of out) console.log(String(o.status).padEnd(8), String(o.key).padEnd(24), "rows=" + o.drilldownRows, "answers=" + o.drilldownAnswers, "|", String(o.summary).slice(0, 110));
  process.exit(0);
})().catch(e => { console.error("failed:", (e as Error).message); process.exit(1); });
