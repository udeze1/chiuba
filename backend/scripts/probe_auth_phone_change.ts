// ONE-OFF PROBE (Chiuba-dev only, development tooling): what does Supabase Auth do to a user's phone / email and to auth.identities when an admin changes the phone?
// It creates ONE disposable auth user (no public.users row), changes its phone and email the way lost-number recovery would, prints what changed, then deletes the user.
// It refuses to run against anything but the registered development project and never touches a real customer. Output contains no secrets.
import "dotenv/config";
import { createClient } from "@supabase/supabase-js";

const url = process.env.SUPABASE_URL ?? "", key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
if (!url.includes("pjvspgmciblnmmulkena")) { console.error("Refusing: not the development project."); process.exit(1); }
const sb = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });

(async () => {
  const stamp = Date.now().toString().slice(-8);
  const oldPhone = `23490${stamp}1`, newPhone = `23490${stamp}2`;
  const created = await sb.auth.admin.createUser({ phone: oldPhone, email: `${oldPhone}@chiuba.local`, password: "ZZprobe-" + stamp + "-xx", phone_confirm: true, email_confirm: true });
  if (!created.data.user) { console.error("create failed:", created.error?.message); process.exit(1); }
  const id = created.data.user.id;
  try {
    const dump = async (label: string) => {
      const { data } = await sb.auth.admin.getUserById(id);
      const u = data.user!;
      console.log(label, JSON.stringify({ phone: u.phone, email: u.email, phone_confirmed: !!u.phone_confirmed_at, identities: (u.identities ?? []).map(i => ({ provider: i.provider, identity_phone: (i.identity_data as Record<string, unknown> | undefined)?.phone ?? null, identity_email: (i.identity_data as Record<string, unknown> | undefined)?.email ?? null })) }));
    };
    await dump("before:");
    const upd = await sb.auth.admin.updateUserById(id, { phone: newPhone, phone_confirm: true, email: `${newPhone}@chiuba.local`, email_confirm: true });
    console.log("update error:", upd.error?.message ?? "none");
    await dump("after: ");
    // can the OLD number now be used for a different user?
    const reuse = await sb.auth.admin.createUser({ phone: oldPhone, email: `${oldPhone}@chiuba.local`, password: "ZZprobe-" + stamp + "-yy", phone_confirm: true, email_confirm: true });
    console.log("old number reusable by someone else:", reuse.data.user ? "yes" : `no (${reuse.error?.message})`);
    if (reuse.data.user) await sb.auth.admin.deleteUser(reuse.data.user.id);
  } finally {
    const del = await sb.auth.admin.deleteUser(id);
    console.log("cleanup:", del.error ? `FAILED ${del.error.message}` : "probe user deleted");
  }
})();
