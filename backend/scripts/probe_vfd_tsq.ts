/**
 * CHiUBA — VFD DEV sandbox probe: record the REAL shape of the status query (TSQ), the reversal query and a duplicate
 * transfer. SANDBOX ONLY (test funds). Prints envelopes with no credentials. Used to build the status mapping from
 * observed answers rather than guesses.
 * Run: npx ts-node --transpile-only scripts/probe_vfd_tsq.ts
 */
import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });
import { accountEnquiry, transferRecipientEnquiry, transfer, transactionStatusQuery, reversalStatusQuery } from "../src/lib/payments/vfdHttpClient";

async function main() {
  if (!/api-devapps\.vfdbank\.systems/.test(process.env.VFD_BASE_URL ?? "")) throw new Error("refusing: not the DEV host");
  const from = await accountEnquiry();
  const to = await transferRecipientEnquiry({ accountNo: "1000074944", bank: "999999", transferType: "intra" });
  const ref = `CHIUBA-PROBE-${Date.now()}`;
  const res = await transfer({
    fromAccount: from.accountNo, fromClientId: from.clientId, fromClient: from.client, fromSavingsId: from.accountId,
    toClientId: to.clientId, toClient: to.name, toSavingsId: to.account.id, toBvn: to.bvn, toAccount: to.account.number,
    toBank: "999999", transferType: "intra", remark: "CHiUBA sandbox probe", amount: "100", reference: ref,
  });
  console.log("TRANSFER", JSON.stringify(res));
  const byRef = await transactionStatusQuery({ reference: ref });
  console.log("TSQ by reference", JSON.stringify(byRef));
  if (res.sessionId) console.log("TSQ by sessionId", JSON.stringify(await transactionStatusQuery({ sessionId: res.sessionId })));
  console.log("TSQ unknown reference", JSON.stringify(await transactionStatusQuery({ reference: `NO-SUCH-${Date.now()}` })));
  console.log("TRSQ", JSON.stringify(await reversalStatusQuery(ref)));
  console.log("REF", ref);
}
main().catch((e) => { console.error("probe failed:", (e as Error).message); process.exitCode = 1; });
