// Stage 3 / Phase 4 (matrix M-C07, M-H03, M-J04; findings F-09, F-14, F-26; settled decision 1).
//
// "Insufficient evidence means unknown, not good, zero-risk or perfect. Confidence reflects evidence quality, quantity and recency."
//
// Two small, deterministic helpers. They invent no score and no weight:
//   assessSample     - is there enough evidence to say anything at all? (a minimum count, chosen by the caller from an EXISTING constant)
//   evidenceConfidence - a WEAKEST-LINK level over three independent dimensions (quantity, recency, quality): the result is the lowest of the three, so a large
//                        old sample, or a fresh tiny one, or a plentiful but doubtful one cannot read as "high".
// The level cut-offs below are engineering defaults for a LABEL, not inputs to any score; they are recorded in the roadmap as pending founder confirmation.

export type SampleAssessment = { count: number; minimum: number; sufficient: boolean };
export const assessSample = (count: number, minimum: number): SampleAssessment => ({ count, minimum, sufficient: count >= minimum });

export type ConfidenceLevel = "unknown" | "low" | "moderate" | "high";
export type EvidenceConfidence = { level: ConfidenceLevel; quantity: ConfidenceLevel; recency: ConfidenceLevel; quality: ConfidenceLevel; basis: string[] };

const ORDER: ConfidenceLevel[] = ["unknown", "low", "moderate", "high"];
const weakest = (...ls: ConfidenceLevel[]) => ls.reduce((a, b) => (ORDER.indexOf(a) <= ORDER.indexOf(b) ? a : b));

/**
 * count: assessable evidence items. minimum: the caller's existing sufficiency floor (> 0).
 * daysSinceLatest: age of the newest item (null = no item). problemShare: share (0..1) of items with a known problem such as unknown timing, a missing ledger
 * time, or a validation flag (null = quality not assessed, which caps the level at "moderate").
 */
export function evidenceConfidence(i: { count: number; minimum: number; daysSinceLatest: number | null; problemShare: number | null }): EvidenceConfidence {
  const basis: string[] = [];
  const min = Math.max(1, i.minimum);
  const quantity: ConfidenceLevel = i.count < min ? "unknown" : i.count < 3 * min ? "low" : i.count < 6 * min ? "moderate" : "high";
  if (quantity === "unknown") basis.push(`${i.count} item(s); at least ${min} needed`);
  const recency: ConfidenceLevel = i.daysSinceLatest === null ? "unknown" : i.daysSinceLatest <= 30 ? "high" : i.daysSinceLatest <= 90 ? "moderate" : "low";
  if (recency !== "high") basis.push(i.daysSinceLatest === null ? "no recent evidence" : `newest evidence is ${Math.round(i.daysSinceLatest)} days old`);
  const quality: ConfidenceLevel = i.problemShare === null ? "moderate" : i.problemShare <= 0.1 ? "high" : i.problemShare <= 0.3 ? "moderate" : "low";
  if (quality !== "high") basis.push(i.problemShare === null ? "evidence quality not assessed" : `${Math.round(i.problemShare * 100)}% of items have a known problem`);
  const level = quantity === "unknown" ? "unknown" : weakest(quantity, recency, quality);
  return { level, quantity, recency, quality, basis };
}

/** Maps to the confidence labels stored on financial_identities (confidence_level_type: low / moderate / high / very_high). "unknown" is stored as "low" with the basis kept in the record. */
export const toStoredConfidence = (l: ConfidenceLevel): "low" | "moderate" | "high" | "very_high" => (l === "high" ? "high" : l === "moderate" ? "moderate" : "low");
