import "../tests/guard/assertScriptTarget";
/**
 * KYC Stage 7: the founder's daily KYC exception report (READ-ONLY).
 * Run:  npx tsx scripts/kyc_daily_exceptions.ts
 * Refuses to run unless SUPABASE_URL is a local address or an approved test project (assertScriptTarget).
 * Prints counts, record-id prefixes and ages only: never a name, number, hash, phone or document. Exit 0 = nothing needs attention; 1 = items to review;
 * 2 = at least one section could not be read (unknown, not zero).
 */
import { supabase } from "../src/lib/supabase";
import { collectKycDailyExceptions, formatKycDailyExceptions } from "../src/lib/kycDailyExceptions";

(async () => {
  const report = await collectKycDailyExceptions(supabase as never);
  console.log(formatKycDailyExceptions(report));
  process.exit(report.unavailableSections.length > 0 ? 2 : report.needsAttention ? 1 : 0);
})().catch(() => { console.error("kyc_daily_exceptions failed before any section could run"); process.exit(2); });
