import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Stage 3B Step 5: the PROPOSED member notification for an overturned or corrected finding. Nothing here changes the running system: the frozen registry files are untouched and the emitter is a .txt proposal.
// These tests prove the proposal is internally consistent and leaks nothing sensitive, so that once compliance has reviewed the wording and the founder has approved the registry change, adoption is mechanical.
const ROOT = path.join(__dirname, "..", "..");
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8").replace(/\r\n/g, "\n");
const PROPOSAL = "proposals/attribution-correction-notification/";
const patch = read(PROPOSAL + "registry-template-mapping.patch");
const emitter = read(PROPOSAL + "attributionCorrectionNotice.proposed.ts.txt");
const added = patch.split("\n").filter(l => l.startsWith("+") && !l.startsWith("+++")).map(l => l.slice(1));
const FORBIDDEN = /fraud|aml\b|launder|risk|flag|freez|frozen|suspicious|security|investigat|restrict|score|trust|band|penalt|default|compliance|regulat|legal|staff|admin/i;

describe("the frozen registry is untouched; the change is a reviewable patch", () => {
  it("no frozen source mentions the proposed event today (registry still 154 events)", () => {
    for (const f of ["src/lib/eventRegistry.ts", "src/lib/notificationTemplates.ts", "src/lib/events.ts", "src/lib/notificationEventMapping.ts"]) expect(read(f), f).not.toMatch(/GS-51|attribution_finding_overturned/);
    expect(read("src/lib/eventRegistry.ts")).toContain("if (REGISTERED_COUNT !== 154) {");
  });
  it("the patch only ADDS: one registry entry, the count 154 -> 155, one template, one event type, one mapping case - and applying it in memory leaves a consistent registry", () => {
    const reg = read("src/lib/eventRegistry.ts"), tpl = read("src/lib/notificationTemplates.ts"), ev = read("src/lib/events.ts"), map = read("src/lib/notificationEventMapping.ts");
    expect(added.filter(l => l.includes('"GS-51": {'))).toHaveLength(2);                                  // the registry entry and the template
    expect(added.some(l => /REGISTERED_COUNT !== 155/.test(l))).toBe(true); expect(added.some(l => /expected 155/.test(l))).toBe(true);
    expect(added.some(l => l.includes('"attribution_finding_overturned"') && l.includes("migration_dispute_resolved"))).toBe(true);
    expect(added.some(l => /case "attribution_finding_overturned"/.test(l))).toBe(true);
    expect(patch.split("\n").filter(l => l.startsWith("-") && !l.startsWith("---")).length).toBe(3);        // only the count line, the count message and the event-type line are rewritten
    const entry = added.find(l => l.includes('"GS-51": { id:'))!; expect(entry).toMatch(/isInternal: false/); expect(entry).toMatch(/preferenceCategory: "group_contributions"/); expect(entry).toMatch(/categoryConfidence: "needs-review"/);
    expect(reg.match(/^  "[A-Z]+-\d+": \{ id:/gm)!.length + 1).toBe(155);                                // 154 registered today + the proposed one
    expect(tpl).not.toContain("GS-51"); expect(ev).not.toContain("attribution_finding_overturned"); expect(map).not.toContain("attribution_finding_overturned");
  });
  it("the template's variables are exactly the mapping's variables (nothing missing, nothing extra)", () => {
    const tplLine = added.find(l => l.includes('"GS-51": { copy:'))!; const vars = [...tplLine.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort(); const declared = /variables: \[(.*?)\]/.exec(tplLine)![1].split(",").map(x => x.trim().replace(/"/g, "")).sort();
    const mapLine = added.find(l => l.includes('canonicalEventId: "GS-51"'))!; const mapped = [...mapLine.matchAll(/(\w+): String\(/g)].map(m => m[1]).sort();
    expect([...new Set(vars)]).toEqual(declared); expect(mapped).toEqual(declared.map(v => v));
  });
});

describe("draft wording: understandable, specific to the member's own obligation, nothing internal", () => {
  const lines = [...emitter.slice(0, emitter.indexOf("OUTCOME_LINES_MINIMAL")).matchAll(/^\s+(?:withdrawn|provider|platform|maintenance|neutral): "(.+)",$/gm)].map(m => m[1]); const template = added.find(l => l.includes('"GS-51": { copy:'))!;
  it("five fixed outcome sentences exist; none, and not the template, contains an internal-security, scoring, staff or legal term", () => {
    expect(lines).toHaveLength(5); for (const l of [...lines, template.replace(/variables:.*$/, "")]) expect(FORBIDDEN.test(l), l).toBe(false);
  });
  it("it identifies the obligation (group name and cycle number), says the original is kept and dated, and is marked as an unreviewed draft", () => {
    expect(template).toMatch(/\{group_name\}/); expect(template).toMatch(/\{cycle_number\}/); expect(template).toMatch(/original record is kept/); expect(added.some(l => /NOT compliance-reviewed/.test(l))).toBe(true); expect(emitter).toMatch(/DRAFT WORDING - NOT compliance-reviewed/);
  });
});

describe("emitter design rules", () => {
  it("emits no behavioural signal and imports none", () => { expect(/emitSignal|signalDirection|RULES/.test(emitter.replace(/\/\/.*$/gm, ""))).toBe(false); });
  it("the payload carries only the correction id and display-safe values: no reason, evidence, cause name, actor, or other person", () => {
    const payload = /payload: \{(.*?)\},\n/s.exec(emitter)![1]; const keys = [...payload.matchAll(/(\w+):/g)].map(m => m[1]).sort(); expect(keys).toEqual(["correctionId", "cycleNumber", "groupName", "outcomeLine"]);
  });
  it("it is off unless ENABLE_CORRECTION_NOTIFICATIONS is exactly 'true', sends nothing for a replay, is idempotent per correction, and sends nothing if the obligation cannot be identified", () => {
    expect(emitter).toContain('env[ENABLE_CORRECTION_NOTIFICATIONS] !== "true" || p.replay'); expect(emitter).toContain('contains("payload", { correctionId: p.correctionId })'); expect(emitter).toContain("if (!tx?.initiated_by || !ob) return \"skipped\"");
    expect(emitter).toMatch(/NO transactionId/);
  });
  it("internal causes map to ONE neutral sentence (nothing about restrictions or administrative action is revealed)", () => {
    expect(emitter).toMatch(/return OUTCOME_LINES\.neutral;\s+\/\/ account_restriction, admin_action, unresolved/);
    const neutral = /neutral: "(.+)"/.exec(emitter)![1]; expect(FORBIDDEN.test(neutral)).toBe(false);
  });
  it("it only reads and emits: it never writes to a finding, a correction or a signal table", () => { expect(/\.(insert|update|delete|upsert)\(/.test(emitter)).toBe(false); });
});
