// Fixture: every form below is handled and must NOT be reported.
async function work(): Promise<number> { return 1; }
function runInBackground(_name: string, _fn: () => unknown): void { /* stand-in: returns void, so nothing floats */ }

export async function handled(): Promise<number> {
  await work();
  work().catch(() => undefined);
  work().then(() => undefined, () => undefined);
  void work().catch(() => undefined);
  runInBackground("task", () => work());
  const kept = work();
  let later: Promise<number> | undefined;
  later = work();
  // floating-ok: deliberately left; the test asserts the allow-comment is honoured
  work();
  await kept; await later;
  return work();
}
export function sync(): void { Math.random(); }
