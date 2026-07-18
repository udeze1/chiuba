import type { PaymentProvider } from "./PaymentProvider";
import { PaymentRouter } from "./PaymentRouter";
import { VFDPaymentProvider } from "./VFDPaymentProvider";

export type { PaymentProvider, TransferOutPayload, ProviderResult, NameEnquiryResult, WebhookEvent, VirtualAccountResult, ProviderBalanceResult } from "./PaymentProvider";
export type { PaymentOperation, RoutingContext } from "./PaymentRouter";
export { PaymentRouter } from "./PaymentRouter";

// Provider registration — the ONLY place that decides which provider(s) are
// active. Adding a second provider (Moniepoint, Paystack, Flutterwave...):
// write a class implementing PaymentProvider, then add one
// paymentRouter.registerProvider(...) line here. No route, no ledger code,
// no reconciliation logic touches a provider name anywhere else in the app.
export const paymentRouter = new PaymentRouter();
paymentRouter.registerProvider(new VFDPaymentProvider(), { asDefault: true });

// Almost every current call site wants "the provider for this operation,"
// not the router itself — this is paymentRouter.getProvider() resolved
// once at module load. Safe today because getProvider() ignores its
// arguments and always returns the same single registered provider; once
// real per-operation routing logic lands (see PaymentRouter's header
// comment), call sites should switch to paymentRouter.getProvider(op,
// context) directly so routing can vary per call — this constant is the
// transitional shape, not the final one.
export const paymentProvider: PaymentProvider = paymentRouter.getProvider();

// Thin wrapper kept for webhooks.ts, whose lookup key is a URL segment
// (POST /webhooks/:provider) rather than an operation — it needs a
// provider by name, not "the" provider.
export function getProviderByName(name: string): PaymentProvider | undefined {
  return paymentRouter.getProviderByName(name);
}
