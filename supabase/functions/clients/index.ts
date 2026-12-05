// QA-032: coaches create client profiles without the client signing up, and invite them to the app later.
// POST { action: "create", name, email?, coach_id?, remote? }  -> { id }
// POST { action: "invite", client_id, email?, redirect? }      -> { ok, email }
// Only signed-in coaches may call it. The client gets a normal account (so every existing table, rule and screen works
// unchanged) with no password; nothing is emailed until a coach invites them. Without an email, a hidden placeholder
// address is used and the profile shows no email.
import { createClient } from "jsr:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const PLACEHOLDER = /@no-login\.powerplant\.invalid$/;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST." }, 405);
  try {
    const url = Deno.env.get("SUPABASE_URL")!, anon = Deno.env.get("SUPABASE_ANON_KEY")!, service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const caller = createClient(url, anon, { global: { headers: { Authorization: req.headers.get("Authorization") || "" } }, auth: { persistSession: false } });
    const { data: who } = await caller.auth.getUser();
    if (!who || !who.user) return json({ error: "Not signed in." }, 401);
    const admin = createClient(url, service, { auth: { persistSession: false } });
    const { data: me } = await admin.from("profiles").select("role").eq("id", who.user.id).maybeSingle();
    if (!me || me.role !== "coach") return json({ error: "Only coaches can do this." }, 403);

    const body = await req.json().catch(() => ({}));
    if (body.action === "create") {
      const name = String(body.name || "").trim().slice(0, 80);
      if (!name) return json({ error: "Give the client a name." }, 400);
      let email = String(body.email || "").trim().toLowerCase();
      if (email && !EMAIL.test(email)) return json({ error: "That email doesn’t look right." }, 400);
      if (email) {
        const { data: ce } = await admin.from("coach_emails").select("email").eq("email", email).maybeSingle();
        if (ce) return json({ error: "That email is on the coach list, so it can’t be a client." }, 400);
      }
      const noLogin = !email;
      if (noLogin) email = `client-${crypto.randomUUID()}@no-login.powerplant.invalid`;
      const { data, error } = await admin.auth.admin.createUser({ email, email_confirm: true, user_metadata: { name, created_by_coach: who.user.id } });
      if (error || !data.user) return json({ error: /already|registered|exists/i.test(error?.message || "") ? "Someone with that email already has an account; they’re probably in the client list already." : (error?.message || "Couldn’t create the client.") }, 400);
      const coachId = typeof body.coach_id === "string" && body.coach_id ? body.coach_id : null;
      const { error: pe } = await admin.from("profiles").update({ name, role: "client", coach_id: coachId, remote: !!body.remote, email: noLogin ? "" : email }).eq("id", data.user.id);
      if (pe) return json({ error: "The client was created but their details didn’t save: " + pe.message, id: data.user.id }, 500);
      return json({ id: data.user.id });
    }

    if (body.action === "invite") {
      const id = String(body.client_id || "");
      const { data: prof } = await admin.from("profiles").select("id,role,email").eq("id", id).maybeSingle();
      if (!prof || prof.role !== "client") return json({ error: "That client wasn’t found." }, 404);
      const email = String(body.email || prof.email || "").trim().toLowerCase();
      if (!EMAIL.test(email) || PLACEHOLDER.test(email)) return json({ error: "Enter the client’s email address." }, 400);
      const { data: u, error: ge } = await admin.auth.admin.getUserById(id);
      if (ge || !u.user) return json({ error: "That client’s account wasn’t found." }, 404);
      if ((u.user.email || "").toLowerCase() !== email) {
        const { error: ue } = await admin.auth.admin.updateUserById(id, { email, email_confirm: true });
        if (ue) return json({ error: /already|registered|exists/i.test(ue.message) ? "That email already belongs to another account." : ue.message }, 400);
        await admin.from("profiles").update({ email }).eq("id", id);
      }
      const redirectTo = typeof body.redirect === "string" && /^https:\/\//.test(body.redirect) ? body.redirect : undefined;
      const { error: re } = await createClient(url, anon, { auth: { persistSession: false } }).auth.resetPasswordForEmail(email, { redirectTo });
      if (re) return json({ error: "The email address is saved, but the invite email didn’t send: " + re.message }, 502);
      return json({ ok: true, email });
    }
    return json({ error: "Unknown action." }, 400);
  } catch (e) {
    return json({ error: String((e as Error)?.message || e) }, 500);
  }
});
