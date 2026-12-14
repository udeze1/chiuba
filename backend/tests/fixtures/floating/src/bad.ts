// Fixture for tests/reliability/floating-check.test.ts. Every statement below drops a promise and must be reported.
async function work(): Promise<number> { return 1; }
const builder = { then(res: (v: unknown) => void) { res({ error: null }); } };   // a database query builder is a thenable
declare function asThenable(): typeof builder;

export function dropped(): void {
  work();                         // 1: plain dropped call
  void work();                    // 2: `void` hides it from the reader but not from the process
  asThenable();                   // 3: a thenable statement
  work().then(() => undefined);   // 4: .then without a rejection handler
  [1].forEach(() => work());      // 5: a promise returned into a callback nothing awaits
  setTimeout(() => void work(), 1);   // 6: void as an arrow body
  Math.random() > 2 && work();    // 7: short-circuit statement
  work().catch(() => undefined).then(() => work());   // 8: a .then after .catch can reject again
}
