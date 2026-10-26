// Node closes an idle keep-alive connection after 5 seconds by default. A hosting platform's load balancer keeps its connection to
// the app open longer (commonly 60 seconds), so now and then it sends a request down a connection Node has just closed and the
// customer gets a 502 on an otherwise healthy server. The rule is: the app's keep-alive must be LONGER than the balancer's idle
// timeout, and headersTimeout longer than keepAliveTimeout.

export const KEEP_ALIVE_TIMEOUT_MS = 65_000;
export const HEADERS_TIMEOUT_MS = 66_000;

export function configureServerTimeouts(server: { keepAliveTimeout: number; headersTimeout: number }): void {
  server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;
  server.headersTimeout = HEADERS_TIMEOUT_MS;
}
