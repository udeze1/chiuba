import type { PaymentProvider } from "./PaymentProvider";
import { instrumentProvider } from "./instrument";

// The single place that decides which provider handles a given payment
// operation. Every route/service depends on the router (or on the
// `paymentProvider` constant payments/index.ts resolves from it), never on
// a concrete provider class — that's what makes adding a second provider
// later a registration, not a rewrite.
//
// Today there is exactly one registered provider and getProvider() always
// returns it, regardless of what's passed in. The operation/context
// parameters exist now, unused, specifically so call sites never have to
// change shape when real routing logic (health-based failover, cost
// optimization, routing by transaction type — see payments/index.ts's
// header comment) replaces this method's body later. That decision is
// explicitly deferred, not implemented here.

export type PaymentOperation =
  | "nameEnquiry" | "transfer" | "deposit" | "buyAirtime" | "buyData"
  | "payBill" | "checkStatus" | "createVirtualAccount" | "getProviderBalance";

export type RoutingContext = {
  amount?: number;
  billType?: string;
  [key: string]: unknown;
};

export class PaymentRouter {
  private providers = new Map<string, PaymentProvider>();
  private defaultProviderName: string | null = null;

  registerProvider(provider: PaymentProvider, opts?: { asDefault?: boolean }): void {
    // Every provider is registered through the telemetry wrapper, so no call
    // site can reach a provider without being timed and recorded.
    this.providers.set(provider.name, instrumentProvider(provider));
    if (opts?.asDefault || this.providers.size === 1) {
      this.defaultProviderName = provider.name;
    }
  }

  // operation/context are accepted but not yet used for selection — see
  // header comment. Every call today resolves to the same provider.
  getProvider(_operation?: PaymentOperation, _context?: RoutingContext): PaymentProvider {
    if (!this.defaultProviderName) {
      throw new Error("PaymentRouter: no payment provider registered");
    }
    const provider = this.providers.get(this.defaultProviderName);
    if (!provider) {
      throw new Error(`PaymentRouter: default provider "${this.defaultProviderName}" is not registered`);
    }
    return provider;
  }

  getProviderByName(name: string): PaymentProvider | undefined {
    return this.providers.get(name);
  }

  listProviders(): PaymentProvider[] {
    return [...this.providers.values()];
  }
}
