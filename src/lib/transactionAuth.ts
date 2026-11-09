// The app's side of per-payment authorisation. A screen that is about to send a payment calls authoriseTransaction({...}) FIRST and then sends its normal request with the returned
// header; the server refuses the payment without it. The prompt itself (create a Transaction PIN, biometric approval, PIN fallback) is shown by <TransactionAuthHost/>, mounted once at the root,
// so every payment screen behaves the same and none of them handles a PIN itself.
export type PaymentPurpose = "transfer" | "withdraw" | "airtime" | "data" | "bill" | "airtime_schedule";

export type PaymentContext = {
  purpose: PaymentPurpose;
  /** The EXACT request body about to be sent (amount, recipient/beneficiary fields, idempotencyKey). The server binds the authorisation to it, so changing any of it afterwards invalidates the approval. */
  body: Record<string, unknown> & { amount: number; idempotencyKey: string };
  /** What the customer is shown ("You are sending", "₦5,000", "to Ada Obi"). */
  title: string;
  amountLabel: string;
  subtitle?: string;
};

export type Authorisation = { authId: string; headers: Record<string, string> };
export class AuthorisationCancelled extends Error { constructor() { super("Payment not confirmed"); this.name = "AuthorisationCancelled"; } }
export const isAuthorisationCancelled = (e: unknown): e is AuthorisationCancelled => e instanceof AuthorisationCancelled;

export const TRANSACTION_AUTH_HEADER = "X-Transaction-Authorisation";

export type HostRequest =
  | { kind: "authorise"; payment: PaymentContext; resolve: (a: Authorisation) => void; reject: (e: Error) => void }
  | { kind: "change_pin"; done: () => void }
  | { kind: "reset_pin"; done: () => void }
  | { kind: "enable_biometric"; done: (ok: boolean) => void }
  | { kind: "disable_biometric"; done: () => void };

type Host = (r: HostRequest) => void;
let host: Host | null = null;
export function registerTransactionAuthHost(h: Host): () => void { host = h; return () => { if (host === h) host = null; }; }

function send(r: HostRequest, onMissing: () => void): void { if (!host) { onMissing(); return; } host(r); }

/** Ask the customer to approve this payment. Resolves with the header to send; rejects with AuthorisationCancelled if they back out. */
export function authoriseTransaction(payment: PaymentContext): Promise<Authorisation> {
  return new Promise((resolve, reject) => send({ kind: "authorise", payment, resolve, reject }, () => reject(new Error("The payment confirmation screen isn't ready. Please try again."))));
}
export const changeTransactionPin = (): Promise<void> => new Promise(resolve => send({ kind: "change_pin", done: resolve }, resolve));
export const resetTransactionPin = (): Promise<void> => new Promise(resolve => send({ kind: "reset_pin", done: resolve }, resolve));
export const enableBiometricApproval = (): Promise<boolean> => new Promise(resolve => send({ kind: "enable_biometric", done: resolve }, () => resolve(false)));
export const disableBiometricApproval = (): Promise<void> => new Promise(resolve => send({ kind: "disable_biometric", done: resolve }, resolve));
