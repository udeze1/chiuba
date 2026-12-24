import { describe, it, expect } from "vitest";
import { cronIntervalMinutes, assessJob, worstStatus, ageLabel } from "../../src/lib/opsOverview";

describe("cronIntervalMinutes covers every cron shape the scheduler uses", () => {
  const cases: [string, number | null][] = [
    ["* * * * *", 1],
    ["*/2 * * * *", 2],
    ["*/15 * * * *", 15],
    ["*/30 * * * *", 30],
    ["15 * * * *", 60],
    ["0 * * * *", 60],
    ["0 */6 * * *", 360],
    ["0 0 * * *", 1440],
    ["30 1 * * *", 1440],
    ["0 8 * * 0", 7 * 1440],
    ["0 9 1 * *", 31 * 1440],
    ["garbage", null],
  ];
  for (const [expr, mins] of cases) it(`${expr} -> ${mins}`, () => expect(cronIntervalMinutes(expr)).toBe(mins));
});

describe("assessJob", () => {
  const now = new Date("2026-10-09T12:00:00Z");
  const ago = (min: number) => new Date(now.getTime() - min * 60_000).toISOString();
  it("a job that ran inside its window is ok", () => {
    expect(assessJob({ schedule: "*/30 * * * *", lastRun: { status: "completed", started_at: ago(20) } }, now)).toBe("ok");
  });
  it("a job that missed more than one full cycle is stale", () => {
    expect(assessJob({ schedule: "*/30 * * * *", lastRun: { status: "completed", started_at: ago(90) } }, now)).toBe("stale");
    expect(assessJob({ schedule: "0 0 * * *", lastRun: { status: "completed", started_at: ago(60 * 60) } }, now)).toBe("stale");
  });
  it("a daily job 20h after its last run is still ok", () => {
    expect(assessJob({ schedule: "0 0 * * *", lastRun: { status: "completed", started_at: ago(20 * 60) } }, now)).toBe("ok");
  });
  it("a failed last run is failed regardless of age", () => {
    expect(assessJob({ schedule: "0 0 * * *", lastRun: { status: "failed", started_at: ago(5) } }, now)).toBe("failed");
  });
  it("a run stuck in 'running' for over an hour is running_long", () => {
    expect(assessJob({ schedule: "*/30 * * * *", lastRun: { status: "running", started_at: ago(120) } }, now)).toBe("running_long");
    expect(assessJob({ schedule: "*/30 * * * *", lastRun: { status: "running", started_at: ago(5) } }, now)).toBe("ok");
  });
  it("no run at all is never_ran for frequent jobs, but not judged for weekly/monthly (7-day look-back is too short)", () => {
    expect(assessJob({ schedule: "0 0 * * *", lastRun: null }, now)).toBe("never_ran");
    expect(assessJob({ schedule: "0 8 * * 0", lastRun: null }, now)).toBe("unjudgeable");
    expect(assessJob({ schedule: "0 9 1 * *", lastRun: null }, now)).toBe("unjudgeable");
  });
});

describe("worstStatus and ageLabel", () => {
  it("critical beats unknown beats warn beats ok", () => {
    expect(worstStatus(["ok", "warn"])).toBe("warn");
    expect(worstStatus(["warn", "unknown"])).toBe("unknown");
    expect(worstStatus(["unknown", "critical", "ok"])).toBe("critical");
    expect(worstStatus([])).toBe("ok");
  });
  it("unknown is never reported as ok when mixed with ok", () => {
    expect(worstStatus(["ok", "ok", "unknown"])).not.toBe("ok");
  });
  it("formats ages readably", () => {
    expect(ageLabel(0.2)).toBe("12 min");
    expect(ageLabel(5)).toBe("5 h");
    expect(ageLabel(2026)).toBe("84 days");
  });
});
