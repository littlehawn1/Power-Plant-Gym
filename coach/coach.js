/* Power Plant Coach dashboard.
   Until the gym's Supabase project is connected, everything is saved in this browser and starts with labeled sample data. */
(() => {
"use strict";
const P = window.PPProgram, LIBR = window.PPLibrary;

/* ================= Helpers ================= */
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const uid = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const clone = (o) => JSON.parse(JSON.stringify(o));
const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const dateLabel = (iso) => !iso ? "" : new Date(iso.length === 10 ? iso + "T12:00:00" : iso).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
const mmss = (s) => P.mmss(s);
const parseTime = (v) => { const s = String(v || "").trim(); if (!s) return 0; if (s.includes(":")) return s.split(":").reduce((a, b) => a * 60 + (+b || 0), 0); return Math.round(+s.replace(/[^0-9.]/g, "") || 0); };
let toastT = null;
function toast(text, action) {
  const el = $("#toast"); clearTimeout(toastT);
  el.innerHTML = `<span>${esc(text)}</span>${action ? `<button data-act="${action.act}">${esc(action.label)}</button>` : ""}`;
  el.hidden = false; toastT = setTimeout(() => (el.hidden = true), action ? 8000 : 3000);
}

/* ================= Exercises ================= */
const LIB = {};
for (const [id, name, kind, muscle, sets, repsMin, repsMax, extra] of LIBR.LIB_ROWS) LIB[id] = { id, name, kind, muscle, track: "wr", ...(extra || {}) };
// An exercise as coaches see it. The gym's built-in exercises can be edited or deleted: those changes are kept in
// db.custom under the same id (only what changed, plus deleted: true) and laid over the original.
const exMeta = (id) => { const l = LIB[id], c = db.custom[id]; return l ? (c ? { ...l, ...c, id } : l) : c || { id, name: id, kind: "other", muscle: "Other", track: "wr" }; };
const isBuiltIn = (id) => !!LIB[id];
const allEx = (withDeleted) => [...new Set([...Object.keys(LIB), ...Object.keys(db.custom)])].map(exMeta).filter((m) => m && m.name && (withDeleted || !m.deleted));
const defaultFields = (id) => LIBR.TRACK_FIELDS[exMeta(id).track || "wr"] || ["w", "r"];
const fieldsText = (f) => f.map((k) => LIBR.FIELD_NAMES[k].toLowerCase()).join(", ");

/* ================= Data (this browser until accounts are live) ================= */
const KEY = "ppc1.db";
let db = null;
function load() { try { db = JSON.parse(localStorage.getItem(KEY)); } catch { db = null; } if (!db || !db.v) db = seed(); migrate(db); }
const QRE = /\?|check.?in|goal review|reflection|^how (are|is|was|did|do|has|have)\b|^what('s| was| are| do| is)?\b|^did you|^is there|^any questions|^are there|^was there|^overall,? (feeling|how)|biggest (win|challenge)|^this week'?s plan|anything else you want/i;
function migrate(d) {
  d.maxTemplates = d.maxTemplates || [{ id: "mt1", name: "Squat, bench, deadlift", lifts: ["squat", "bench", "deadlift"] }];
  d.dayNotes = d.dayNotes || {};
  d.warmupDefault = P.warmupDefaultOf(d.warmupDefault);
  d.bands = P.bandsOf(d.bands);
  if (!d.qMarked) { // TrueCoach check-in questions came in as exercises; mark them as questions once
    for (const e of Object.values(d.custom || {})) if (e && e.name && QRE.test(e.name.trim()) && e.kind !== "question") { e.kind = "question"; e.fields = []; d._qChanged = (d._qChanged || 0) + 1; }
    d.qMarked = true;
  }
  for (const c of d.clients) c.maxes = c.maxes || {};
  d.v = 2;
}
let saveT = null;
function save() {
  clearTimeout(saveT);
  if (db.cloud) { saveT = setTimeout(() => { saveT = null; pushCloud(); }, 500); return; }
  saveT = setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { toast("Couldn’t save in this browser. Free some space and try again."); } }, 250);
}
window.addEventListener("pagehide", () => { if (db && db.cloud) { if (saveT) { clearTimeout(saveT); saveT = null; pushCloud(); } return; } clearTimeout(saveT); try { localStorage.setItem(KEY, JSON.stringify(db)); } catch {} });
window.addEventListener("beforeunload", (e) => { if (db && db.cloud && (saveT || pushing || pushFailed)) { e.preventDefault(); e.returnValue = ""; } });
const pid = () => (crypto.randomUUID ? crypto.randomUUID() : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));

/* ================= Data: the gym's Supabase project ================= */
// Everything loads into the same `db` shape the dashboard always used. After each change, save() compares
// db with what was last loaded or saved and writes only the rows that changed.
const Cloud = window.PPCloud;
let meUser = null, snap = null, pushing = false, pushAgain = false, pushFailed = false, loadedAt = 0;
async function loadCloud() {
  const c = Cloud.client(), q = (t, cols) => c.from(t).select(cols);
  let noArchive = false;
  const profs = async () => { const r = await q("profiles", "id,role,name,email,coach_id,remote,archived,created_at").order("created_at"); if (!r.error) return r; noArchive = true; return q("profiles", "id,role,name,email,coach_id,remote,created_at").order("created_at"); }; // before the archive update is run
  const [pf, cn, mx, pr, wo, dn, gs] = await Promise.all([
    profs(),
    q("client_notes", "client_id,note"),
    q("client_maxes", "client_id,ex,rm5,rm1,target,pending"),
    q("programs", "id,client_id,name,data,updated_at"),
    q("workouts", "id,client_id,done_at,data").order("done_at", { ascending: false }).limit(3000),
    q("day_notes", "client_id,day,note"),
    q("gym_settings", "key,data"),
  ]);
  const bad = [pf, cn, mx, pr, wo, dn, gs].find((r) => r.error); if (bad) throw bad.error;
  const d = { noArchive: undefined, v: 2, sample: false, cloud: true, me: meUser.id, coaches: [], clients: [], programs: [], logs: [], custom: {}, dayNotes: {} };
  for (const p of pf.data) {
    const name = p.name || p.email || "Unnamed";
    if (p.role === "coach") { d.coaches.push({ id: p.id, name }); (d.coachProfiles = d.coachProfiles || []).push({ email: String(p.email || "").toLowerCase(), name: p.name || "" }); }
    else d.clients.push({ id: p.id, name, email: p.email, coachId: p.coach_id, remote: !!p.remote, archived: !!p.archived, notes: "", maxes: {} });
  }
  const cl = (id) => d.clients.find((x) => x.id === id);
  for (const n of cn.data) { const k = cl(n.client_id); if (k) k.notes = n.note || ""; }
  for (const m of mx.data) { const k = cl(m.client_id); if (!k) continue; const o = {}; for (const f of ["rm5", "rm1", "target"]) if (m[f] != null && +m[f] > 0) o[f] = +m[f]; if (m.pending) o.pending = m.pending; k.maxes[m.ex] = o; }
  const rows = [...pr.data].sort((a, b) => ((a.data && a.data.startDate) || "").localeCompare((b.data && b.data.startDate) || "") || (a.updated_at || "").localeCompare(b.updated_at || ""));
  for (const r of rows) { const p = { ...(r.data || {}) }; delete p.exercises; delete p.maxes; delete p.alts; p._at = r.updated_at || ""; p.id = r.id; p.clientId = r.client_id; p.template = !r.client_id; p.name = p.name || r.name || "Program"; d.programs.push(p); }
  for (const r of wo.data) d.logs.push({ ...(r.data || {}), id: r.id, clientId: r.client_id });
  for (const n of dn.data) (d.dayNotes[n.client_id] = d.dayNotes[n.client_id] || {})[n.day] = n.note;
  const s = (gs.data.find((x) => x.key === "coach") || {}).data || {};
  d.merges = gs.data.filter((x) => /^backup:merge:/.test(x.key) && x.data).map((x) => ({ ...x.data, key: x.key, undone: x.data.undone || false })).sort((a, b) => (a.at < b.at ? 1 : -1));
  d.custom = s.custom || {}; d.alts = s.alts || {}; d.wuReview = s.wuReview || {}; if (s.maxTemplates) d.maxTemplates = s.maxTemplates; if (s.warmupDefault) d.warmupDefault = s.warmupDefault; if (s.qMarked) d.qMarked = true; if (Array.isArray(s.bands) && s.bands.length) d.bands = s.bands;
  d.noArchive = noArchive;
  migrate(d);
  return d;
}
// db as database rows, keyed so two snapshots can be compared.
function rowsOf(d) {
  const out = { prof: {}, note: {}, max: {}, prog: {}, day: {}, set: {} };
  for (const c of d.clients) {
    out.prof[c.id] = { coach_id: c.coachId || null, remote: !!c.remote, ...(d.noArchive ? {} : { archived: !!c.archived }) };
    out.note[c.id] = { client_id: c.id, note: c.notes || "" };
    for (const [ex, m] of Object.entries(c.maxes || {})) out.max[c.id + "|" + ex] = { client_id: c.id, ex, rm5: m.rm5 ?? null, rm1: m.rm1 ?? null, target: m.target ?? null, pending: m.pending || null };
  }
  for (const p of d.programs) {
    const used = new Set((p.days || []).flatMap((x) => (x.blocks || []).flatMap((b) => [b.ex, ...Object.values(b.exw || {})])));
    const alts = Object.fromEntries([...used].filter((id) => ((d.alts || {})[id] || []).length).map((id) => [id, d.alts[id]]));
    for (const xs of Object.values(alts)) for (const x of xs) used.add(x);
    const data = { ...p, warmupDefault: d.warmupDefault, bands: d.bands, alts, exercises: Object.fromEntries(Object.entries(d.custom || {}).filter(([id]) => used.has(id))) };
    delete data.clientId; delete data.template; delete data._at;
    out.prog[p.id] = { id: p.id, client_id: p.template ? null : p.clientId || null, name: p.name || "", data };
  }
  for (const [cid, days] of Object.entries(d.dayNotes || {})) for (const [day, note] of Object.entries(days)) if (note) out.day[cid + "|" + day] = { client_id: cid, day, note };
  out.set.coach = { key: "coach", data: { custom: d.custom || {}, alts: d.alts || {}, wuReview: d.wuReview || {}, maxTemplates: d.maxTemplates || [], warmupDefault: d.warmupDefault, qMarked: !!d.qMarked, bands: d.bands } };
  return out;
}
const hashRows = (r) => Object.fromEntries(Object.entries(r).map(([k, m]) => [k, Object.fromEntries(Object.entries(m).map(([id, v]) => [id, Cloud.hash(v)]))]));
async function pushCloud() {
  if (!snap) return;
  if (pushing) { pushAgain = true; return; }
  pushing = true;
  const c = Cloud.client(), now = rowsOf(db), h = hashRows(now), ts = new Date().toISOString();
  const changed = (k) => Object.keys(h[k]).filter((id) => snap[k][id] !== h[k][id]);
  const removed = (k) => Object.keys(snap[k]).filter((id) => !(id in h[k]));
  const ok = (r) => { if (r.error) throw r.error; };
  const up = async (k, table, extra) => {
    const ids = changed(k); if (!ids.length) return;
    ok(await c.from(table).upsert(ids.map((id) => ({ ...now[k][id], ...extra(id) }))));
    for (const id of ids) snap[k][id] = h[k][id];
  };
  try {
    for (const id of changed("prof")) { ok(await c.from("profiles").update(now.prof[id]).eq("id", id)); snap.prof[id] = h.prof[id]; }
    await up("note", "client_notes", () => ({ updated_at: ts }));
    await up("max", "client_maxes", () => ({ updated_at: ts }));
    await up("prog", "programs", (id) => ({ updated_at: ts, ...(snap.prog[id] ? {} : { created_by: meUser.id }) }));
    await up("day", "day_notes", () => ({ author_id: meUser.id, updated_at: ts }));
    await up("set", "gym_settings", () => ({ updated_at: ts }));
    for (const id of removed("max")) { const [cid, ex] = id.split("|"); ok(await c.from("client_maxes").delete().eq("client_id", cid).eq("ex", ex)); delete snap.max[id]; }
    for (const id of removed("day")) { const [cid, day] = id.split("|"); ok(await c.from("day_notes").delete().eq("client_id", cid).eq("day", day)); delete snap.day[id]; }
    for (const id of removed("prog")) { ok(await c.from("programs").delete().eq("id", id)); delete snap.prog[id]; }
    if (pushFailed) toast("Saved.");
    pushFailed = false;
  } catch (e) {
    if (!pushFailed) toast(`Couldn’t save: ${Cloud.friendly(e)} Your changes are kept here and will save on your next change.`);
    pushFailed = true;
  } finally {
    pushing = false;
    if (pushAgain) { pushAgain = false; pushCloud(); }
  }
}
// Pick up other coaches' changes and new workouts when coming back to this tab, unless something is being edited.
async function refreshCloud() {
  if (!db || !db.cloud || saveT || pushing || pushFailed || Date.now() - loadedAt < 30000) return;
  if ($("#modal").innerHTML || UI.confirm || /^#program-/.test(location.hash)) return;
  const a = document.activeElement; if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.id !== "me") return;
  try { const d = await loadCloud(); if (saveT || pushing) return; db = d; snap = hashRows(rowsOf(db)); loadedAt = Date.now(); renderTop(); route(); loadMessages().catch(() => {}); } catch {}
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") refreshCloud(); });
window.addEventListener("focus", refreshCloud);
async function boot() {
  if (!Cloud || !Cloud.client()) { load(); renderTop(); route(); toast("Can’t reach the gym’s account server. This is sample data, saved only in this browser."); return; }
  $("#view").innerHTML = `<div class="empty">Loading…</div>`;
  let s = await Cloud.session();
  if (!s || Cloud.isRecovery()) s = await Cloud.authScreen({ app: "Power Plant Coach", sub: "For coaches. Use the email that’s on the gym’s coach list." });
  meUser = s.user;
  try { db = await loadCloud(); } catch (e) { $("#view").innerHTML = `<section class="panel"><h1>Couldn’t load the gym’s data</h1><p>${esc(Cloud.friendly(e))}</p><button class="btn" data-act="reload">Try again</button></section>`; return; }
  if (!db.coaches.some((x) => x.id === meUser.id)) {
    $("#view").innerHTML = `<section class="panel"><h1>This isn’t a coach account</h1><p>You’re signed in as ${esc(meUser.email)}, which isn’t on the gym’s coach list. Sign in with your coach email, or ask the gym to add this one as a coach.</p><button class="btn" data-act="signout">Sign out</button></section>`;
    $("#me").closest("label").hidden = true; return;
  }
  snap = hashRows(rowsOf(db)); loadedAt = Date.now();
  if (db._qChanged) { const n = db._qChanged; delete db._qChanged; snap.set = {}; snap.prog = {}; save(); setTimeout(() => toast(`Marked ${n} imported check-in question${n === 1 ? "" : "s"} as questions: clients now type an answer instead of logging sets.`), 600); }
  renderTop(); route();
  loadMessages().catch(() => {}); subscribeMessages();
}
const appLink = () => new URL("../app/", location.href).href;

/* ================= Messages ================= */
// One conversation per client; any coach can answer. Kept out of `db` (it isn't edited, only added to), loaded on
// sign-in and kept live. A client's message counts as unread until any coach opens that conversation.
const PM = window.PPMessages;
const MS = { list: [], ch: null, drafts: {}, loom: {}, sending: false, err: "" };
const convOf = (cid) => MS.list.filter((m) => m.client_id === cid);
const unreadOf = (cid) => MS.list.filter((m) => m.client_id === cid && m.sender_id === cid && !m.read_at).length;
function msgBadge() { const el = $("#msg-badge"); if (!el || !db || !db.cloud) return; const n = MS.list.filter((m) => m.sender_id === m.client_id && !m.read_at).length; el.textContent = n > 99 ? "99+" : String(n); el.hidden = !n; }
async function loadMessages() {
  if (!db || !db.cloud) return;
  const r = await Cloud.client().from("messages").select(PM.COLS).order("created_at", { ascending: true }).limit(5000);
  if (r.error) return;
  const changed = Cloud.hash(r.data) !== Cloud.hash(MS.list);
  MS.list = r.data; msgBadge();
  if (!changed) return;
  const h = location.hash;
  if (h === "#messages") route();
  else if (/^#client-/.test(h) && UI.clientTab === "messages") refreshConv();
  else if (h === "#feed" || /^#client-/.test(h)) { const a = document.activeElement; if (!(a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))) route(); }
}
function subscribeMessages() {
  const c = Cloud.client(); if (!c.channel || MS.ch) return;
  MS.ch = c.channel("coach-msgs").on("postgres_changes", { event: "*", schema: "public", table: "messages" }, () => loadMessages()).subscribe();
}
async function markRead(cid) {
  if (!unreadOf(cid) || document.visibilityState !== "visible") return;
  const now = new Date().toISOString();
  const { error } = await Cloud.client().from("messages").update({ read_at: now }).eq("client_id", cid).eq("sender_id", cid).is("read_at", null);
  if (!error) { for (const m of MS.list) if (m.client_id === cid && m.sender_id === cid && !m.read_at) m.read_at = now; msgBadge(); }
}
function msgTag(m) {
  const l = m.workout_id && db.logs.find((x) => x.id === m.workout_id);
  if (isComment(m)) return l ? `On the workout · ${esc(dateLabel(l.date))} ${esc(l.name || "")}` : "On a workout";
  return m.ex || l ? `Form check${m.ex ? " · " + esc(exMeta(m.ex).name) : ""}${l ? " · " + esc(dateLabel(l.date)) + " " + esc(l.name || "") : ""}` : "";
}
function convListHTML(cid) {
  const list = convOf(cid), c = client(cid);
  if (!list.length) return `<div class="pm-empty">No messages with ${esc(c ? c.name : "this client")} yet.</div>`;
  return list.map((m) => {
    const mine = m.sender_id === meUser.id, coach = db.coaches.find((x) => x.id === m.sender_id);
    return PM.bubble(m, { mine, who: mine ? "You" : coach ? coach.name : c ? c.name : "Client", tag: msgTag(m) });
  }).join("");
}
function conversationHTML(cid) {
  PM.css();
  const c = client(cid);
  return `<section class="panel"><div class="pm-list" id="conv">${convListHTML(cid)}</div></section>
    <section class="panel conv-compose"><h2>Reply</h2>
      <textarea class="in" id="cm-body" data-c="${cid}" rows="3" placeholder="Write to ${esc(c ? c.name : "the client")}. Every coach can see this conversation.">${esc(MS.drafts[cid] || "")}</textarea>
      <label class="f">Loom video link (optional)<input class="in" id="cm-loom" data-c="${cid}" inputmode="url" placeholder="https://www.loom.com/share/…" value="${esc(MS.loom[cid] || "")}"></label>
      <div id="cm-err">${MS.err ? `<span class="sub" role="alert" style="color:var(--bad)">${esc(MS.err)}</span>` : ""}</div>
      <div class="row"><button class="btn primary" data-act="cm-send" data-c="${cid}" ${MS.sending ? "disabled" : ""}>${MS.sending ? "Sending…" : "Send"}</button></div></section>`;
}
function refreshConv() { const el = $("#conv"); const cid = (location.hash.match(/^#client-(.+)$/) || [])[1]; if (!el || !cid) return; el.innerHTML = convListHTML(cid); PM.hydrate(el); el.lastElementChild?.scrollIntoView({ block: "nearest" }); markRead(cid); }
function renderInbox() {
  setNav("messages"); PM.css();
  const byClient = new Map();
  for (const m of MS.list) byClient.set(m.client_id, m); // the list is oldest first, so this keeps the latest
  const rows = [...byClient.entries()].sort((a, b) => (a[1].created_at < b[1].created_at ? 1 : -1)).map(([cid, m]) => {
    const c = client(cid), n = unreadOf(cid), fromClient = m.sender_id === cid;
    const snip = m.body || (m.video_path ? "🎥 Form-check video" : m.loom_url ? "🎥 Loom video" : "");
    return `<a class="panel${n ? " unread" : ""}" href="#client-${cid}" data-act="open-conv" data-c="${cid}"><b>${esc(c ? c.name : "Former client")}</b>${n ? `<span class="nbadge">${n}</span>` : ""}
      <span class="snip">${fromClient ? "" : "Coach: "}${esc(snip)}</span><span class="sub">${esc(PM.when(m.created_at))}</span></a>`;
  }).join("");
  $("#view").innerHTML = `<div class="row"><div class="grow"><div class="eyebrow">Every client’s conversation, newest first · any coach can answer</div><h1>Messages</h1></div></div>
    <div class="inbox">${rows || `<div class="empty">No messages yet. When a client sends a message or a form-check video from the app, it shows up here.</div>`}</div>`;
}
async function sendCoachMessage(cid) {
  if (MS.sending) return;
  const body = ($("#cm-body")?.value || "").trim(), loomRaw = ($("#cm-loom")?.value || "").trim(), loom = PM.cleanLink(loomRaw);
  const errEl = () => $("#cm-err"), show = (t) => { MS.err = t; const e = errEl(); if (e) e.innerHTML = t ? `<span class="sub" role="alert" style="color:var(--bad)">${esc(t)}</span>` : ""; };
  if (!body && !loomRaw) return show("Write a reply or paste a Loom link first.");
  if (loomRaw && !loom) return show("That Loom link doesn’t look like a web address. Copy it from Loom’s Share button.");
  MS.sending = true; show(""); const btn = $("[data-act='cm-send']"); if (btn) { btn.disabled = true; btn.textContent = "Sending…"; }
  const { error } = await Cloud.client().from("messages").insert({ client_id: cid, sender_id: meUser.id, body, loom_url: loom || null });
  MS.sending = false;
  if (error) { if (btn) { btn.disabled = false; btn.textContent = "Send"; } return show("Couldn’t send: " + Cloud.friendly(error)); }
  MS.drafts[cid] = ""; MS.loom[cid] = ""; MS.err = "";
  await loadMessages(); route();
}
function seed() {
  const d = { v: 2, sample: true, me: "c1", coaches: [{ id: "c1", name: "You" }, { id: "c2", name: "Second coach (sample)" }], clients: [], programs: [], logs: [], custom: {}, dayNotes: {} };
  d.clients = [
    { id: "k1", name: "Sample client: Alex", email: "", coachId: "c1", remote: true, notes: "Remote client. Old left knee irritation, watch deep knee flexion.",
      maxes: { squat: { rm5: 185 }, bench: { rm5: 130, rm1: 160, target: 155 }, trap_dl: { rm5: 230, pending: { rm5: 245, suggested: 300, at: new Date(Date.now() - 2 * 864e5).toISOString() } } } },
    { id: "k2", name: "Sample client: Jordan", email: "", coachId: "c1", remote: false, notes: "Training for first strongman show in spring." },
    { id: "k3", name: "Sample client: Sam", email: "", coachId: "c2", remote: false, notes: "" },
  ];
  const pr = PPSample.program(); pr.id = "p1"; pr.clientId = "k1"; pr.name = "Strength Block 1"; pr.coach = "You"; pr.sample = false;
  pr.days[0].warmup = "5 min bike, 10 bodyweight squats, 10 glute bridges, 2 rounds.";
  d.programs.push(pr);
  // Sample logged workouts, built from the program's first week so the feed has something to show.
  pr.startDate = (() => { const x = new Date(); x.setDate(x.getDate() - ((x.getDay() + 6) % 7) - 7); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; })(); // started last week
  const c = P.compile(pr), max = { squat: 225, bench: 155, trap_dl: 280 };
  const loadW = (ex, g) => (g.load && g.load.t === "pct" && max[ex] ? Math.round((max[ex] * g.load.v) / 100 / 5) * 5 : g.load && (g.load.t === "lb") ? g.load.v : g.load && g.load.t === "rpe" ? ({ rdl: 135, row: 115, bulgarian: 25, db_shoulder: 30, face_pull: 40 }[ex] || 0) : 0);
  const notes = { squat: "Left knee felt a little tight on the last back-off set, a bit of pain going down.", sled_push: "Turf was slippery today." };
  c.weeks[0].days.forEach((day, di) => {
    if (di === 1) return; // week 1 Wednesday was missed
    const date = day.date + "T17:30:00";
    d.logs.push({ id: uid("l"), clientId: "k1", date, name: `Week 1 · ${day.name}`, prog: { id: pr.id, w: 0, d: di }, minutes: 52 + di * 4, note: di === 0 ? "Slept badly, energy was low at the start." : "",
      prs: di === 2 ? ["Trap Bar Deadlift: 245×5"] : [], maxes: di === 2 ? [{ ex: "trap_dl", name: "Trap Bar Deadlift", rm5: 245, prev: 230, suggested: 300 }] : [],
      exercises: day.items.map((it) => ({ ex: it.ex, rx: P.prescriptionText(it), rxSets: it.groups.reduce((n, g) => n + g.sets, 0), rxReps: (it.groups[0] || {}).reps || 0, note: notes[it.ex] || "",
        sets: it.groups.flatMap((g) => Array.from({ length: g.sets }, (_, k) => ({ w: it.ex === "trap_dl" && k === 0 ? 245 : loadW(it.ex, g), r: it.ex === "rdl" && k === 2 ? 6 : g.reps || (g.dist || g.time ? 0 : 8), s: g.time || (g.dist ? 14 + Math.round(Math.random() * 4) : 0), d: g.dist || 0 }))) })) });
  });
  return d;
}
const me = () => db.coaches.find((c) => c.id === db.me) || db.coaches[0];
const client = (id) => db.clients.find((c) => c.id === id);
const programsOf = (cid) => db.programs.filter((p) => p.clientId === cid);
function programWeekNow(p) {
  if (!p.startDate) return null;
  const w = Math.floor((Date.now() - new Date(p.startDate + "T00:00:00").getTime()) / (7 * 864e5));
  return w < 0 ? "Starts " + dateLabel(p.startDate) : w >= p.weeks ? "Finished" : `Week ${w + 1} of ${p.weeks}`;
}

/* ================= Views ================= */
const UI = { day: 0, previewWeek: 0, editing: null, picker: null, confirm: null, clientTab: "calendar", calMonth: null, feedFlagged: false };
function route() {
  const h = location.hash.slice(1);
  let m;
  if ((m = h.match(/^program-(.+)$/)) && db.programs.find((p) => p.id === m[1])) return renderProgram(m[1]);
  if ((m = h.match(/^client-(.+)$/)) && client(m[1])) return renderClient(m[1]);
  if (h === "feed") return renderFeed();
  if (h === "messages" && db.cloud) return renderInbox();
  if (h === "templates") return renderTemplates();
  if (h === "settings") return renderSettings();
  if (h === "warmups") return renderWarmups();
  if (h === "exercises") return renderExercises();
  return renderClients();
}
function setNav(k) { document.querySelectorAll("[data-nav]").forEach((a) => a.setAttribute("aria-current", a.dataset.nav === k ? "page" : "false")); }
function renderTop() {
  if (db.cloud) {
    $("#me").innerHTML = `<option>${esc(me().name)}</option>`; $("#me").disabled = true;
    if (!$("#signout")) $("#me").closest("label").insertAdjacentHTML("afterend", `<button class="btn small ghost" id="signout" data-act="signout">Sign out</button>`);
  } else $("#me").innerHTML = db.coaches.map((c) => `<option value="${c.id}" ${c.id === db.me ? "selected" : ""}>${esc(c.name)}</option>`).join("");
  $("#sample-pill").hidden = !db.sample;
  const ml = document.querySelector('[data-nav="messages"]'); if (ml) ml.hidden = !db.cloud;
  msgBadge();
}

function renderClients() {
  setNav("clients");
  const arch = db.clients.filter((c) => c.archived), shown = db.clients.filter((c) => UI.showArchived ? c.archived : !c.archived);
  const rows = shown.map((c) => {
    const ps = programsOf(c.id), cur = ps[ps.length - 1], last = logsOf(c.id)[0], pend = Object.values(c.maxes || {}).some((m) => m.pending), lf = last ? logFlags(last) : null;
    const coach = db.coaches.find((x) => x.id === c.coachId);
    return `<a class="panel ccard${c.archived ? " archived" : ""}" href="#client-${c.id}" data-n="${esc(c.name.toLowerCase())}" data-coach="${esc(c.coachId || "none")}"><b>${esc(c.name)}</b>${c.archived ? ` <span class="pill">Archived</span>` : ""}
      <span class="sub">${coach ? "Coach: " + esc(coach.name) : ""}${c.remote ? " · Remote" : " · In person"}</span>
      <span>${cur ? `${esc(cur.name)} · <span class="sub">${esc(programWeekNow(cur) || "")}</span>` : `<span class="sub">No program yet</span>`}</span>
      <span class="sub">${last ? `Last workout ${dateLabel(last.date)}: ${esc(last.name)}` : "No workouts logged yet"}</span>
      ${pend || (lf && lf.any) ? `<span class="flags">${pend ? `<span class="flag pr">Target max to review</span>` : ""}${lf && lf.pain.length ? `<span class="flag pain">Pain noted</span>` : ""}${lf && lf.missed.length ? `<span class="flag miss">Missed reps</span>` : ""}</span>` : ""}</a>`;
  }).join("");
  $("#view").innerHTML = `<div class="row"><div class="grow"><div class="eyebrow">${db.clients.length - arch.length} active clients · everyone’s clients are visible to every coach</div><h1>${UI.showArchived ? "Archived clients" : "Clients"}</h1></div>
      ${arch.length || UI.showArchived ? `<button class="btn small ghost" data-act="show-archived">${UI.showArchived ? "← Active clients" : `Archived (${arch.length})`}</button>` : ""}
      <button class="btn primary" data-act="client-new">+ Add client</button></div>
    ${UI.confirm === "client-new" && db.cloud ? `<form class="panel" id="newclient-cloud"><h2>Add a client</h2>
        <p class="sub">No sign-up needed: the client doesn’t have to do anything. You can program, schedule and record their sessions straight away. If they want the app later, use <b>Invite to the app</b> on their page.</p>
        <div class="form2"><label class="f">Name<input class="in" id="ncc-name" required autocomplete="off"></label>
        <label class="f">Email (optional, for inviting them later)<input class="in" id="ncc-email" type="email" autocomplete="off"></label>
        <label class="f">Main coach<select class="in" id="ncc-coach">${db.coaches.map((x) => `<option value="${x.id}" ${x.id === db.me ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select></label>
        <label class="f">Training<select class="in" id="ncc-remote"><option value="0">In person</option><option value="1">Remote</option></select></label></div>
        <div class="row"><span class="grow sub" id="ncc-err" role="alert"></span><button type="button" class="btn ghost" data-act="cancel">Cancel</button><button class="btn primary" id="ncc-go">Add client</button></div>
        <details class="sub"><summary>Or let them sign themselves up in the app</summary><p>Send them this link and have them tap <b>Create an account</b> with their email: <a href="${esc(appLink())}" target="_blank" rel="noopener">${esc(appLink())}</a> <button type="button" class="btn small" data-act="copy-link">Copy link</button>. They appear here once they’ve confirmed their email.</p></details></form>` : ""}
    ${UI.confirm === "client-new" && !db.cloud ? `<form class="panel" id="newclient"><h2>New client</h2><div class="form2">
        <label class="f">Name<input class="in" id="nc-name" required></label><label class="f">Email (for their invite, once accounts are live)<input class="in" id="nc-email" type="email"></label>
        <label class="f">Coach<select class="in" id="nc-coach">${db.coaches.map((c) => `<option value="${c.id}" ${c.id === db.me ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select></label>
        <label class="f">Training<select class="in" id="nc-remote"><option value="0">In person</option><option value="1">Remote</option></select></label></div>
        <div class="row"><button class="btn primary">Add client</button><button type="button" class="btn ghost" data-act="cancel">Cancel</button></div></form>` : ""}
    ${shown.length ? `<div class="row filters"><input class="in grow" type="search" id="c-q" placeholder="Search clients by name" value="${esc(UI.cQ || "")}" autocomplete="off" aria-label="Search clients">
      <select class="in" id="cf-coach" aria-label="Assigned coach"><option value="">All coaches</option>${db.coaches.map((x) => `<option value="${x.id}" ${UI.cCoach === x.id ? "selected" : ""}>${esc(x.name)}</option>`).join("")}<option value="none" ${UI.cCoach === "none" ? "selected" : ""}>No coach assigned</option></select></div>` : ""}
    <div class="clients">${rows || `<div class="empty">No clients yet.</div>`}</div>
    <div class="empty" id="c-none" hidden>No clients match. Try another name or choose All coaches.</div>
    ${db.sample ? `<p class="sub">These are sample clients so you can try the dashboard. They’re saved only in this browser. <button class="btn small ghost" data-act="reset-sample">Start over with fresh sample data</button></p>` : ""}`;
  filterClients();
}

function setsText(e, units) { // weights logged in kg (the client's choice) are labelled kg
  const kg = units === "kg";
  return P.groupSets((e.sets || []).filter((x) => x.t !== "w").map((x) => [x.band ? (x.r ? `${x.r} @ ${P.bandLabel(x.band)}` : P.bandLabel(x.band)) : x.w ? (x.r ? `${x.r} @ ${x.w}${kg ? " kg" : ""}` : `${x.w} ${kg ? "kg" : "lb"}`) : x.r ? x.r + " reps" : "", x.d ? x.d + "yd" : "", x.s ? mmss(x.s) : "", x.h ? x.h + "in" : ""].filter(Boolean).join(" "))).join(", ");
}
// QA-015: this client's own past results for one exercise, newest first, for programming without leaving the editor.
function exHistHTML(cid, ex, n = 8) {
  const c = client(cid), rows = [];
  for (const l of logsOf(cid)) { for (const e of l.exercises || []) if (e.ex === ex && !e.question && setsText(e)) { rows.push({ l, e }); break; } if (rows.length >= n) break; }
  if (!rows.length) return `<div class="sub exhist-none">${esc(c ? c.name : "This client")} hasn’t logged ${esc(exMeta(ex).name)} yet.</div>`;
  return `<div class="exhist-list">${rows.map(({ l, e }) => `<div class="exhist-row"><span class="sub">${esc(dateLabel(l.date))}<br><span class="exhist-wk">${esc(l.name || "")}</span></span><span><span class="num">${esc(setsText(e, l.units))}</span>${rxStr(e) ? `<br><span class="sub">Planned: ${esc(rxStr(e))}</span>` : ""}${e.note ? `<div class="cnote exhist-note">“${esc(e.note)}”</div>` : ""}</span></div>`).join("")}</div>`;
}
const histOpen = new Set(); // which History boxes are open, kept across redraws
const exHistBox = (cid, ex) => (cid && client(cid) ? `<details class="exhist" data-hk="${esc(cid + ":" + ex)}" ${histOpen.has(cid + ":" + ex) ? "open" : ""}><summary>History</summary>${exHistHTML(cid, ex)}</details>` : "");
const rxStr = (e) => (typeof e.rx === "string" ? e.rx : e.rx ? P.prescriptionText(e.rx) : "");
// What a coach should notice in a finished workout: PRs and new maxes, missed reps or sets, pain.
const PAIN = /\b(pain|painful|hurt|hurts|hurting|tweak|tweaked|injur|sharp|pinch|strain|sore knee|sore back|sore shoulder)/i;
function logFlags(l) {
  const f = { pr: [...(l.prs || []), ...(l.maxes || []).map((m) => `New 5RM: ${m.name || exMeta(m.ex).name} ${m.rm5}`)], missed: [], pain: [], swap: (l.exercises || []).filter((e) => e.subFor).map((e) => `${exMeta(e.ex).name} instead of ${exMeta(e.subFor).name}`) };
  for (const e of l.exercises || []) {
    const name = exMeta(e.ex).name, rx = e.rx && typeof e.rx === "object" ? e.rx : null;
    const want = rx && rx.groups ? rx.groups.reduce((n, g) => n + g.sets, 0) : e.rxSets || 0;
    const work = (e.sets || []).filter((x) => x.t !== "w");
    if (want && work.length < want) f.missed.push(`${name}: ${work.length} of ${want} sets`);
    const minReps = rx && rx.groups ? Math.min(...rx.groups.filter((g) => g.reps && !g.amrap).map((g) => g.reps)) : e.rxReps || 0;
    if (minReps > 0 && isFinite(minReps) && work.some((x) => x.r > 0 && x.r < minReps)) f.missed.push(`${name}: under ${minReps} reps`);
    if (PAIN.test(e.note || "")) f.pain.push(`${name}: “${e.note}”`);
    if (e.question && PAIN.test(e.answer || "")) f.pain.push(`${name}: “${e.answer}”`);
  }
  if (PAIN.test(l.note || "")) f.pain.push(`“${l.note}”`);
  f.any = f.pr.length + f.missed.length + f.pain.length + f.swap.length > 0;
  return f;
}
function logCardHTML(l, showClient) {
  try { return logCardInner(l, showClient); } catch (e) {
    console.error("Couldn't show workout", l && l.id, e);
    return `<article class="panel wcard"><div class="hd"><b>${esc((l && l.name) || "Workout")}</b><span class="sub">${l && l.date ? dateLabel(l.date) : ""}</span></div><div class="sub">This workout couldn’t be shown in full.</div></article>`;
  }
}
// QA-028: comments on one finished workout. They're messages tied to that workout, so the client sees them on the
// workout and in their Coach chat (with the unread badge), and can reply there.
const isComment = (m) => m.workout_id && !m.video_path && !m.ex;
function workoutThreadHTML(l) {
  if (!db.cloud) return "";
  const list = MS.list.filter((m) => m.workout_id === l.id && isComment(m)).sort((a, b) => (a.created_at < b.created_at ? -1 : 1)), c = client(l.clientId);
  const who = (m) => (m.sender_id === l.clientId ? (c ? c.name : "Client") : ((db.coaches.find((x) => x.id === m.sender_id) || {}).name || "Coach"));
  const open = UI.cmtOpen === l.id;
  return `<div class="wthread">${list.map((m) => `<div class="wc${m.sender_id === l.clientId ? " client" : ""}"><div class="wc-hd"><b>${esc(who(m))}</b><span class="sub">${esc(new Date(m.created_at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }))}</span></div><div class="wc-body">${esc(m.body)}</div></div>`).join("")}
    ${open ? `<div class="wc-new"><textarea class="in" id="wc-${esc(l.id)}" rows="3" placeholder="Say something about this workout. ${esc(c ? c.name : "They")} will see it on the workout and in their messages.">${esc((MS.drafts["w:" + l.id]) || "")}</textarea><div class="row"><span class="grow sub" id="wc-err-${esc(l.id)}"></span><button class="btn small ghost" data-act="wc-cancel">Cancel</button><button class="btn small primary" data-act="wc-send" data-l="${esc(l.id)}">Post comment</button></div></div>`
      : `<button class="btn small ghost wc-btn" data-act="wc-open" data-l="${esc(l.id)}">💬 ${list.length ? "Reply" : "Comment on this workout"}</button>`}</div>`;
}
async function sendWorkoutComment(lid) {
  const l = db.logs.find((x) => x.id === lid), ta = $("#wc-" + CSS.escape(lid)), body = ((ta && ta.value) || "").trim(), err = $("#wc-err-" + CSS.escape(lid));
  if (!l || !body || MS.sending) { if (err && !body) err.textContent = "Write a comment first."; return; }
  MS.sending = true; const btn = document.querySelector(`[data-act="wc-send"][data-l="${CSS.escape(lid)}"]`); if (btn) { btn.disabled = true; btn.textContent = "Posting…"; }
  const { error } = await Cloud.client().from("messages").insert({ client_id: l.clientId, sender_id: meUser.id, body, workout_id: l.id });
  MS.sending = false;
  if (error) { if (btn) { btn.disabled = false; btn.textContent = "Post comment"; } if (err) err.textContent = "Couldn’t post: " + Cloud.friendly(error); return; }
  delete MS.drafts["w:" + lid]; UI.cmtOpen = null; await loadMessages(); route(); toast("Comment posted. " + ((client(l.clientId) || {}).name || "The client") + " will see it on that workout.");
}
function logCardInner(l, showClient) {
  const f = logFlags(l), c = client(l.clientId);
  return `<article class="panel wcard${f.pain.length ? " has-pain" : ""}"><div class="hd"><b>${showClient && c ? `<a href="#client-${c.id}">${esc(c.name)}</a> · ` : ""}${esc(l.name)}</b><span class="sub">${dateLabel(l.date)}${l.recordedBy ? ` · recorded by ${esc(l.recordedBy)}` : ""}${l.minutes ? ` · ${l.minutes} min` : ""}${l.volume ? ` · ${l.volume.toLocaleString()} lb lifted` : ""}</span></div>
    ${f.any ? `<div class="flags">${f.pr.map((x) => `<span class="flag pr">PR · ${esc(x)}</span>`).join("")}${f.missed.map((x) => `<span class="flag miss">Missed · ${esc(x)}</span>`).join("")}${f.pain.map((x) => `<span class="flag pain">Pain · ${esc(x)}</span>`).join("")}${f.swap.map((x) => `<span class="flag swap">Swapped · ${esc(x)}</span>`).join("")}</div>` : ""}
    ${l.note ? `<div class="cnote">“${esc(l.note)}”</div>` : ""}
    ${(() => { const fc = MS.list.filter((m) => m.workout_id === l.id && m.video_path); return fc.length ? `<a class="fcl" href="#client-${l.clientId}" data-act="open-conv" data-c="${l.clientId}">🎥 ${fc.length === 1 ? "Form-check video" : fc.length + " form-check videos"}${fc[0].ex ? ` · ${esc(exMeta(fc[0].ex).name)}` : ""}: open in messages</a>` : ""; })()}
    ${(l.exercises || []).map((e) => e.question ? `<div class="wex q"><span><b>${esc(exMeta(e.ex).name || e.name)}</b></span><span class="cnote">“${esc(e.answer || "")}”</span></div>` : `<div class="wex"><span><b>${esc(exMeta(e.ex).name)}</b>${e.subFor ? ` <span class="sub">(instead of ${esc(exMeta(e.subFor).name)})</span>` : ""}${showClient ? "" : `<br><span class="rx">${esc(rxStr(e))}</span>`}</span><span class="num">${esc(setsText(e, l.units))}${e.note ? `<div class="cnote" style="margin-top:6px">“${esc(e.note)}”</div>` : ""}</span></div>`).join("")}
    ${workoutThreadHTML(l)}
  </article>`;
}
const logsOf = (cid) => db.logs.filter((l) => l.clientId === cid).sort((a, b) => (a.date < b.date ? 1 : -1));

/* ---- Maxes ---- */
const UNITS = "lb";
function maxesCardHTML(c) {
  const ids = Object.keys(c.maxes);
  const rows = ids.map((id) => {
    const m = c.maxes[id], est = P.est1RM(m.rm5, UNITS), tgt = P.targetOf(m, UNITS);
    return `<tr><th>${esc(exMeta(id).name)}${m.pending ? `<div class="pend">New 5RM ${m.pending.rm5} logged → target ${m.pending.suggested}? <button class="btn small primary" data-act="max-approve" data-c="${c.id}" data-ex="${esc(id)}">Approve</button><button class="btn small ghost" data-act="max-dismiss" data-c="${c.id}" data-ex="${esc(id)}">Not yet</button></div>` : ""}</th>
      <td><input class="in num" data-mx="${c.id}|${esc(id)}|rm5" value="${m.rm5 || ""}" inputmode="decimal" aria-label="${esc(exMeta(id).name)} 5RM"></td>
      <td class="num sub">${est || "–"}</td>
      <td><input class="in num" data-mx="${c.id}|${esc(id)}|rm1" value="${m.rm1 || ""}" inputmode="decimal" aria-label="${esc(exMeta(id).name)} tested 1RM"></td>
      <td><input class="in num tgt" data-mx="${c.id}|${esc(id)}|target" value="${m.target || ""}" placeholder="${tgt || ""}" inputmode="decimal" aria-label="${esc(exMeta(id).name)} target max"></td>
      <td><button class="icon" data-act="max-rm" data-c="${c.id}" data-ex="${esc(id)}" aria-label="Stop tracking ${esc(exMeta(id).name)}">✕</button></td></tr>`;
  }).join("");
  const tracked = new Set(ids);
  return `<section class="panel"><div class="row"><h2 class="grow">Maxes</h2><span class="sub">lb</span></div>
    ${rows ? `<table class="maxt"><thead><tr><th>Lift</th><th>5RM</th><th>Est. 1RM</th><th>Tested 1RM</th><th>Target max</th><th></th></tr></thead><tbody>${rows}</tbody></table>` : `<div class="empty">No maxes tracked yet.</div>`}
    <p class="sub">Percentages in this client’s programs use the <b>target max</b>. Leave it blank to use the tested 1RM, or the estimate (5RM ÷ 0.83, rounded up to 5). New 5RMs the client logs are saved here; a new target waits for your OK.</p>
    <div class="row"><input class="in grow" id="mx-add" data-c="${c.id}" list="mx-list" placeholder="+ Track a lift… type to search" autocomplete="off"><datalist id="mx-list">${allEx().filter((m) => !tracked.has(m.id)).map((m) => `<option value="${esc(m.name)}">`).join("")}</datalist>
      <select class="in" id="mx-tpl" data-c="${c.id}"><option value="">Apply a max group…</option>${db.maxTemplates.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join("")}</select>
      ${ids.length ? `<button class="btn small ghost" data-act="mx-save-tpl" data-c="${c.id}">Save these lifts as a group</button>` : ""}</div></section>`;
}

/* ---- Calendar (completed green, missed red, upcoming white; private coach notes flagged) ---- */
function scheduledFor(cid) {
  const out = [];
  for (const p of programsOf(cid)) {
    if (!(p.schedule === "weekly" && p.startDate) && p.schedule !== "dated") continue;
    const cp = P.compile(p);
    cp.weeks.forEach((wk, w) => wk.days.forEach((day, d) => { if (day.date) out.push({ date: day.date, p, w, d, day }); }));
  }
  return out;
}
// QA-023: a condensed calendar (workout and exercise names only, no sets/reps/weights). Display only; remembered on this computer.
const calCondensed = () => { try { return localStorage.getItem("ppc.calView") === "condensed"; } catch { return false; } };
function calendarHTML(c) {
  const today = todayISO(), ym = UI.calMonth || today.slice(0, 7), [Y, M] = ym.split("-").map(Number);
  const first = new Date(Y, M - 1, 1), start = new Date(first); start.setDate(1 - ((first.getDay() + 6) % 7));
  const logs = logsOf(c.id), sched = scheduledFor(c.id), notes = db.dayNotes[c.id] || {};
  const multi = new Set(sched.map((x) => x.p.id)).size > 1; // with workouts from more than one program, each shows its program
  // QA-022: each logged workout is matched once to the scheduled workout it came from, and shown only on the day it was actually done.
  const matchOf = new Map(), slotOf = new Map(), claimed = new Set(), cells = [];
  for (const s of sched) {
    const l = logs.find((x) => !claimed.has(x.id) && x.prog && x.prog.id === s.p.id && x.prog.w === s.w && (x.prog.did ? x.prog.did === s.day.id : x.prog.d === s.d));
    if (l) { claimed.add(l.id); matchOf.set(s, l); slotOf.set(l.id, s); }
  }
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  for (let i = 0; i < 42; i++) {
    const d = new Date(start); d.setDate(start.getDate() + i); const k = iso(d), inMonth = d.getMonth() === M - 1;
    if (i >= 35 && !inMonth) break;
    const items = [];
    for (const s of sched.filter((x) => x.date === k)) {
      const l = matchOf.get(s);
      if (l && l.date.slice(0, 10) !== k) continue; // done on another day: it shows there
      items.push({ title: `${s.day.name}`, prog: multi ? s.p.name : "", note: s.day.note, status: l ? "done" : k < today ? "missed" : "up", log: l, rx: s.day.items, drag: l ? "" : `${s.p.id}|${s.w}|${s.day.id}`, moved: s.day.moved });
    }
    for (const l of logs.filter((x) => x.date.slice(0, 10) === k)) {
      const s = slotOf.get(l.id); if (s && s.date === k) continue; // already shown as that day's workout
      items.push(s ? { title: s.day.name, prog: multi ? s.p.name : "", note: s.day.note, status: "done", log: l, rx: s.day.items, planned: s.date } : { title: l.name, prog: multi && l.prog && prog(l.prog.id) ? prog(l.prog.id).name : "", status: "done extra", log: l }); // done early/late, or not from a program
    }
    cells.push(`<div class="cday${inMonth ? "" : " out"}${k === today ? " today" : ""}" data-date="${k}"><div class="cd-hd"><span>${d.getDate()}</span>${getClip() ? `<button class="pastebtn" data-act="cal-paste" data-c="${c.id}" data-d="${k}" title="Paste the copied workouts starting on this day">Paste</button>` : ""}<button class="flagbtn${notes[k] ? " on" : ""}" data-act="daynote" data-c="${c.id}" data-d="${k}" title="${notes[k] ? esc(notes[k]) : "Add a private note (only coaches see it)"}" aria-label="Private note for ${k}">⚑</button></div>
      ${items.map((it) => `<div class="cw ${it.status}${it.drag ? " drag" : ""}${UI.calSelMode && it.drag && (UI.calSel || new Set()).has(it.drag) ? " picked" : ""}"${it.drag && UI.calSelMode ? ` data-act="cal-sel" data-k="${it.drag}" tabindex="0" role="checkbox" aria-checked="${(UI.calSel || new Set()).has(it.drag)}" title="Select to move"` : it.drag ? ` draggable="true" data-drag="${it.drag}" data-act="wk-open" data-c="${c.id}" tabindex="0" role="button" title="Click to see and change this workout. Drag to move it."` : it.log ? ` data-act="log-open" data-l="${esc(it.log.id)}" tabindex="0" role="button" title="See what was logged"` : ""}><b>${UI.calSelMode && it.drag ? `<span class="selbox" aria-hidden="true">${(UI.calSel || new Set()).has(it.drag) ? "☑" : "☐"}</span> ` : ""}${esc(it.title)}${it.moved ? ` <span class="moved" title="Moved from its usual day">↷</span>` : ""}</b>${it.prog ? `<div class="cwp" title="Program">${esc(it.prog)}</div>` : ""}${it.planned ? `<div class="cwn">Done here · planned ${esc(dateLabel(it.planned + "T12:00:00").replace(/,.*$/, ""))} ${Number(it.planned.slice(8))}</div>` : ""}${it.drag ? `<button class="cw-x" data-act="wk-off" data-drag="${it.drag}" title="Remove from calendar" aria-label="Remove ${esc(it.title)} from the calendar">×</button>` : ""}${it.note ? `<div class="cwn">${esc(it.note)}</div>` : ""}
        ${it.log ? (it.log.exercises || []).map((e) => e.question ? `<div class="cx"><span class="ck y">?</span><span>${esc(exMeta(e.ex).name)}<br><span class="sub">“${esc((e.answer || "").slice(0, 60))}${(e.answer || "").length > 60 ? "…" : ""}”</span></span></div>` : `<div class="cx"><span class="ck ${(e.sets || []).length ? "y" : "n"}">${(e.sets || []).length ? "✓" : "✗"}</span><span>${esc(exMeta(e.ex).name)}${e.subFor ? ` <span class="sub">(instead of ${esc(exMeta(e.subFor).name)})</span>` : ""}<br><span class="sub num">${esc(setsText(e, it.log.units) || "–")}</span></span></div>`).join("")
          : (it.rx || []).map((x) => `<div class="cx"><span class="ck">${it.status === "missed" ? "✗" : "·"}</span><span>${esc(exMeta(x.ex).name)}${x.subFor ? ` <span class="sub">(instead of ${esc(exMeta(x.subFor).name)})</span>` : ""}</span></div>`).join("")}</div>`).join("")}
    </div>`);
  }
  const label = first.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  return `<section class="panel"><div class="row"><button class="btn small" data-act="cal-move" data-d="-1" aria-label="Previous month">‹</button><h2 class="grow" style="text-align:center">${label}</h2><button class="btn small" data-act="cal-move" data-d="1" aria-label="Next month">›</button><button class="btn small ghost" data-act="cal-today">Today</button></div>
    <div class="cal-key sub"><span class="cw done">Completed</span><span class="cw missed">Missed</span><span class="cw up">Upcoming</span><span>⚑ private coach note</span><span>Drag a workout to move it · × removes it</span></div>
    ${(() => { const clip = getClip(); const cp = clip && prog(clip.src); return clip ? `<div class="clipbar"><span class="grow"><b>${clip.keys.length} workout${clip.keys.length === 1 ? "" : "s"} copied</b> from “${esc(cp.name)}”. Press <b>Paste</b> on the day the first one should go.</span><button class="btn small ghost" data-act="clip-clear">Clear</button></div>` : ""; })()}
    ${UI.calSelMode ? `<div class="clipbar"><span class="grow"><b>${(UI.calSel || new Set()).size} selected.</b> Tick the upcoming workouts to move together.</span><button class="btn small primary" data-act="move-open" data-c="${c.id}" ${(UI.calSel || new Set()).size ? "" : "disabled"}>Move selected…</button><button class="btn small ghost" data-act="cal-select">Cancel</button></div>` : ""}
    <div class="row cal-view"><span class="sub">View</span><button class="btn small${UI.calSelMode ? " on" : ""}" data-act="cal-select" title="Select several workouts and move them together">Select to move</button><span class="grow"></span><div class="seg" role="group" aria-label="Calendar view"><button class="btn small${calCondensed() ? "" : " on"}" data-act="cal-view" data-v="full" aria-pressed="${!calCondensed()}">Full</button><button class="btn small${calCondensed() ? " on" : ""}" data-act="cal-view" data-v="condensed" aria-pressed="${calCondensed()}">Condensed</button></div></div>
    <div class="cal${calCondensed() ? " condensed" : ""}">${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((x) => `<div class="cdow">${x}</div>`).join("")}${cells.join("")}</div></section>`;
}

function renderClient(cid) {
  setNav("clients");
  const c = client(cid), logs = logsOf(cid), tab = UI.clientTab || "calendar";
  const inApp = appProgram(cid), nProg = programsOf(cid).length;
  const progRow = (p) => `<div class="pitem"><div class="grow"><b>${esc(p.name)}</b>${p.ended ? ` <span class="pill" title="Ended: nothing from ${esc(dateLabel(p.ended))} on is scheduled; history kept">Ended ${esc(dateLabel(p.ended).replace(/^\w+, /, ""))}</span>` : !P.compile(p).weeks.some((w) => w.days.length) ? ` <span class="pill warn" title="${esc(whyEmpty(p) || "Nothing scheduled in it, so their app doesn’t list it")}">${p.schedule === "dated" ? "No dates picked · not in their app" : "Not in their app"}</span>` : ` <span class="pill good" title="Its workouts show in their app on the day they’re scheduled">In their app</span>`}<div class="sub">${p.weeks} weeks · ${p.days.length} days/week · ${p.schedule === "dated" ? "on picked dates" : p.schedule === "weekly" ? "scheduled by day" : "any order"} · ${esc(programWeekNow(p) || "")}</div></div>
      <a class="btn small primary" href="#program-${p.id}" style="text-decoration:none">Edit</a><button class="btn small" data-act="prog-dup" data-id="${p.id}">Copy…</button>${p.ended ? `<button class="btn small" data-act="prog-reopen" data-id="${p.id}">Reopen</button>` : `<button class="btn small" data-act="prog-end" data-id="${p.id}" title="Stop it from today; logged workouts and the program are kept">End program</button>`}<button class="btn small ghost" data-act="prog-rm" data-id="${p.id}">Remove</button></div>
      ${UI.confirm === "end:" + p.id ? `<div class="panel" style="background:var(--sunken)"><b>End “${esc(p.name)}”?</b><div class="sub">From today its upcoming workouts come off ${esc(c.name)}’s calendar and app. Everything they logged stays, and the program is kept here under Ended; you can reopen it.</div><div class="row"><button class="btn small primary" data-act="prog-end-yes" data-id="${p.id}">End program</button><button class="btn small ghost" data-act="cancel">Cancel</button></div></div>` : ""}
      ${UI.confirm === "rm:" + p.id ? `<div class="panel" style="background:var(--sunken)"><b>Remove “${esc(p.name)}” from ${esc(c.name)}?</b><div class="sub">Its workouts come off their calendar and app. Workouts they already logged stay.</div><div class="row"><button class="btn small danger" data-act="prog-rm-yes" data-id="${p.id}">Remove</button><button class="btn small ghost" data-act="cancel">Cancel</button></div></div>` : ""}`;
  const progsAll = programsOf(cid), active = progsAll.filter((p) => !p.ended), ended = progsAll.filter((p) => p.ended);
  const progs = active.map(progRow).join("") + (ended.length ? `<details class="ended-progs"${UI.showEnded ? " open" : ""}><summary class="sub">Ended (${ended.length})</summary>${ended.map(progRow).join("")}</details>` : "");
  const dup = UI.confirm && UI.confirm.startsWith("dup:") ? db.programs.find((p) => p.id === UI.confirm.slice(4)) : null;
  const tpls = db.programs.filter((p) => p.template);
  $("#view").innerHTML = `<div class="row"><a href="#clients" class="btn small ghost" style="text-decoration:none">← Clients</a><span class="grow"></span>
      ${db.cloud ? "" : `<label class="btn small" for="logfile" role="button" tabindex="0">Load workouts file from ${esc(c.name.replace(/^Sample client: /, ""))}</label><input type="file" id="logfile" data-c="${cid}" accept=".json,application/json" hidden>`}</div>
    <div class="row"><div class="grow">${db.cloud
      ? `<div class="row"><label class="eyebrow">Main coach <select class="in" id="c-coach" data-c="${cid}"><option value="">–</option>${db.coaches.map((x) => `<option value="${x.id}" ${x.id === c.coachId ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select></label>
          <select class="in" id="c-remote" data-c="${cid}" aria-label="Training"><option value="0">In person</option><option value="1" ${c.remote ? "selected" : ""}>Remote</option></select><span class="sub">${esc(c.email || "No app login yet")}</span>${c.archived ? "" : `<button class="btn small ghost" data-act="invite-open" data-c="${cid}">${c.email ? "Send app login email" : "Invite to the app"}</button>`}</div>
        ${UI.invite === cid ? `<form class="row invite" id="invite-form" data-c="${cid}"><label class="f grow">Their email<input class="in" id="inv-email" type="email" required value="${esc(c.email || "")}" autocomplete="off"></label><button class="btn primary" id="inv-go">Send invite</button><button type="button" class="btn ghost" data-act="invite-close">Cancel</button><span class="sub" id="inv-msg" role="status">They get an email to set a password, then sign in to the app with everything you’ve logged for them.</span></form>` : ""}`
      : `<div class="eyebrow">${c.remote ? "Remote" : "In person"} · Main coach: ${esc((db.coaches.find((x) => x.id === c.coachId) || {}).name || "–")}</div>`}<h1>${esc(c.name)}${c.archived ? ` <span class="pill">Archived</span>` : ""}</h1></div>
      ${c.archived ? `<button class="btn small" data-act="client-unarchive" data-c="${cid}">Bring back</button>` : UI.confirm === "archive:" + cid ? `<span class="sub">Archive ${esc(c.name)}? They leave the Clients list; their workouts, programs and maxes are kept.</span><button class="btn small danger" data-act="client-archive-yes" data-c="${cid}">Archive</button><button class="btn small ghost" data-act="cancel">Cancel</button>` : `<button class="btn small ghost" data-act="client-archive" data-c="${cid}">Archive client</button>`}</div>
    ${c.archived ? `<div class="panel" style="background:var(--sunken)">${esc(c.name)} is archived: hidden from the Clients list, everything kept. <b>Bring back</b> puts them back in the list.</div>` : ""}
    <div class="cols">
      <section class="feed"><div class="row"><button class="btn small primary" data-act="sched-open" data-c="${cid}">+ Assign program</button><button class="btn small" data-act="preview-app" data-c="${cid}" title="Open their app as they see it, in a new tab">See their app</button><a class="btn small primary" href="${esc(new URL("../app/?coach=" + cid + "#workout", location.href).href)}" target="_blank" rel="noopener" title="Record this client’s session on your phone; it saves to their account">Coach this session</a><button class="btn small" data-act="tc-open" data-c="${cid}" title="Bring over their workout history from a TrueCoach workout log">Import history</button><div class="seg" role="tablist"><button role="tab" data-act="ctab" data-t="calendar" aria-selected="${tab === "calendar"}">Calendar</button><button role="tab" data-act="ctab" data-t="feed" aria-selected="${tab === "feed"}">Recent workouts</button>${db.cloud ? `<button role="tab" data-act="ctab" data-t="messages" aria-selected="${tab === "messages"}">Messages${unreadOf(cid) ? `<span class="nbadge">${unreadOf(cid)}</span>` : ""}</button>` : ""}</div></div>
        ${tab === "messages" && db.cloud ? conversationHTML(cid) : tab === "calendar" ? calendarHTML(c) : logs.map((l) => logCardHTML(l)).join("") || `<div class="empty">${db.cloud ? `No workouts logged yet. Every workout ${esc(c.name)} finishes in the app shows up here with their notes.` : `No workouts logged yet. Once accounts are live, every workout ${esc(c.name)} finishes shows up here with their notes. Until then, load the file they send from the app (Profile → Send my workouts to my coach).`}</div>`}</section>
      <aside style="display:flex;flex-direction:column;gap:18px">
        ${maxesCardHTML(c)}
        <section class="panel"><h2>Programs</h2><div class="plist">${progs || `<div class="empty">No program yet.</div>`}</div>
          ${dup ? `<div class="panel" style="background:var(--sunken)"><b>Copy “${esc(dup.name)}” to:</b><select class="in" id="dup-to">${db.clients.map((x) => `<option value="${x.id}" ${x.id === cid ? "selected" : ""}>${esc(x.name)}</option>`).join("")}<option value="__tpl">Saved programs (template)</option></select><div class="row"><button class="btn small primary" data-act="dup-yes" data-id="${dup.id}">Make a copy</button><button class="btn small ghost" data-act="cancel">Cancel</button></div></div>` : ""}
          <div class="row"><button class="btn" data-act="prog-new" data-c="${cid}">+ New program</button>${tpls.length ? `<div class="asg-prog grow"><input class="in" id="tpl-q" data-c="${cid}" type="search" autocomplete="off" spellcheck="false" placeholder="Start from a saved program… type to search" aria-label="Start from a saved program" role="combobox" aria-expanded="false"><div class="asg-res" role="listbox" hidden></div></div>` : ""}</div></section>
        <section class="panel"><h2>Coach notes</h2><textarea class="in" id="cnotes" data-c="${cid}" rows="5" placeholder="Injuries, goals, anything other coaches should know. Clients don’t see this.">${esc(c.notes || "")}</textarea></section>
      </aside>
    </div>`;
  if (tab === "messages" && db.cloud) setTimeout(() => { const el = $("#conv"); PM.hydrate(el); markRead(cid); el?.lastElementChild?.scrollIntoView({ block: "nearest" }); }, 0);
}

/* ---- Everyone's workouts ---- */
function renderFeed() {
  setNav("feed");
  const only = UI.feedFlagged, logs = [...db.logs].sort((a, b) => (a.date < b.date ? 1 : -1)).filter((l) => !only || logFlags(l).any).slice(0, 100);
  const pend = db.clients.flatMap((c) => Object.entries(c.maxes || {}).filter(([, m]) => m.pending).map(([id, m]) => ({ c, id, m })));
  $("#view").innerHTML = `<div class="row"><div class="grow"><div class="eyebrow">Every client, newest first</div><h1>Feed</h1></div>
      <label class="f" style="flex-direction:row;align-items:center;gap:8px"><input type="checkbox" id="feed-flag" ${only ? "checked" : ""}> Only PRs, missed reps and pain</label></div>
    ${pend.length ? `<section class="panel"><h2>Target maxes to review</h2>${pend.map(({ c, id, m }) => `<div class="row"><span class="grow"><a href="#client-${c.id}"><b>${esc(c.name)}</b></a> · ${esc(exMeta(id).name)}: new 5RM ${m.pending.rm5} → suggested target ${m.pending.suggested}${(c.maxes[id] || {}).target ? ` (now ${(c.maxes[id] || {}).target})` : ""}</span><button class="btn small primary" data-act="max-approve" data-c="${c.id}" data-ex="${esc(id)}">Approve</button><button class="btn small ghost" data-act="max-dismiss" data-c="${c.id}" data-ex="${esc(id)}">Not yet</button></div>`).join("")}</section>` : ""}
    <div class="feed" style="max-width:900px">${logs.map((l) => logCardHTML(l, true)).join("") || `<div class="empty">${only ? "Nothing flagged." : "No workouts yet."}</div>`}</div>`;
}

/* ---- Saved programs (templates) ---- */
/* ---- Exercises: the gym's library plus the ones coaches added ---- */
const GYMV = window.PPVideos || {};
const videoOf = (m) => (m && m.video) || GYMV[m && m.id] || "";

/* ---- QA-026: merge duplicate exercises ----
   Pick the exercises that are really the same, choose the one to keep and which name, category, equipment, video, guide
   and recorded fields win. Before anything changes, a full backup of everything touched is saved (in the gym's data and
   as a download). Then every saved program, client program, logged workout and max moves to the kept exercise; the
   others are marked deleted with a pointer to it (never erased, so old references still have a name). Undo restores
   the backup. */
const normName = (n) => String(n || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
function dupGroups() {
  const g = {};
  for (const id of new Set([...Object.keys(LIB), ...Object.keys(db.custom)])) { const m = exMeta(id); if (!m || m.deleted || m.kind === "question") continue; const k = normName(m.name); if (k) (g[k] = g[k] || []).push(id); }
  return Object.values(g).filter((x) => x.length > 1).sort((a, b) => exMeta(a[0]).name.localeCompare(exMeta(b[0]).name));
}
function usageOf(id) {
  const progs = db.programs.filter((p) => (p.days || []).some((d) => (d.blocks || []).some((b) => b.ex === id)));
  return { saved: progs.filter((p) => p.template).length, client: progs.filter((p) => !p.template).length,
    logs: db.logs.filter((l) => (l.exercises || []).some((e) => e.ex === id)).length,
    maxes: db.clients.filter((c) => c.maxes && c.maxes[id]).length, checks: MS.list.filter((m) => m.ex === id).length };
}
const usageTotal = (u) => u.saved + u.client + u.logs + u.maxes + u.checks;
const MERGE_FIELDS = [
  ["name", "Name", (id) => exMeta(id).name || ""],
  ["muscle", "Muscle / category", (id) => exMeta(id).muscle || ""],
  ["kind", "Equipment", (id) => exMeta(id).kind || ""],
  ["fields", "What clients record", (id) => fieldsText(exMeta(id).fields || defaultFields(id))],
  ["video", "Video", (id) => videoOf(exMeta(id)) || ""],
  ["guide", "How-to guide", (id) => { const g = guideFor(id); return g ? `${(g.s || []).length} steps, ${(g.c || []).length} cues${g === baseGuide(id) ? " (the app’s)" : ""}` : ""; }],
];
function mergeOpen(ids, keepId) {
  ids = [...new Set(ids)].filter((id) => !exMeta(id).deleted);
  if (ids.length < 2) { toast("Pick at least two exercises to merge."); return; }
  const keep = ids.includes(keepId) ? keepId : [...ids].sort((a, b) => (isBuiltIn(b) - isBuiltIn(a)) || (usageTotal(usageOf(b)) - usageTotal(usageOf(a))) || (!!videoOf(exMeta(b)) - !!videoOf(exMeta(a))))[0];
  UI.merge = { ids, keep, pick: {} };
  mergeDefaults();
  openModal(`<div id="merge">${mergeHTML()}</div>`);
}
function mergeDefaults() { // each field: the kept exercise's value, or the first other one that has a value
  const M = UI.merge;
  for (const [f, , get] of MERGE_FIELDS) M.pick[f] = get(M.keep) ? M.keep : M.ids.find((id) => get(id)) || M.keep;
}
function mergeHTML() {
  const M = UI.merge, dups = M.ids.filter((x) => x !== M.keep);
  const use = (id) => { const u = usageOf(id), parts = [u.saved && `${u.saved} saved program${u.saved === 1 ? "" : "s"}`, u.client && `${u.client} client program${u.client === 1 ? "" : "s"}`, u.logs && `${u.logs} logged workout${u.logs === 1 ? "" : "s"}`, u.maxes && `${u.maxes} client max${u.maxes === 1 ? "" : "es"}`, u.checks && `${u.checks} form check${u.checks === 1 ? "" : "s"}`].filter(Boolean); return parts.join(", ") || "not used anywhere"; };
  const rows = MERGE_FIELDS.map(([f, label, get]) => {
    const opts = []; for (const id of M.ids) { const v = get(id); if (v && !opts.some((o) => o.v === v)) opts.push({ id, v }); }
    if (!opts.length) return "";
    return `<tr><th>${label}</th><td>${opts.map((o) => `<label class="mg-opt"><input type="radio" name="mg-${f}" data-act="mg-pick" data-f="${f}" data-id="${esc(o.id)}" ${get(M.pick[f]) === o.v ? "checked" : ""}> <span>${f === "video" ? `<a href="${esc(o.v)}" target="_blank" rel="noopener">${esc(o.v.replace(/^https?:\/\/(www\.)?/, "").slice(0, 40))}</a>` : esc(o.v)}</span></label>`).join("")}${opts.length > 1 ? "" : `<span class="sub"> (same for all)</span>`}</td></tr>`;
  }).join("");
  const conflicts = db.clients.filter((c) => c.maxes && M.ids.filter((id) => c.maxes[id]).length > 1);
  return `<div class="row"><div class="grow"><div class="eyebrow">Merge ${M.ids.length} exercises into one</div><h2>${esc(exMeta(M.keep).name)}</h2></div><button class="btn small ghost" data-act="modal-close">Cancel</button></div>
    <h3>Keep which one?</h3>
    <div class="mg-list">${M.ids.map((id) => `<label class="mg-ex${id === M.keep ? " on" : ""}"><input type="radio" name="mg-keep" data-act="mg-keep" data-id="${esc(id)}" ${id === M.keep ? "checked" : ""}><span><b>${esc(exMeta(id).name)}</b> <span class="sub">${isBuiltIn(id) ? "came with the app" : "added by coaches"} · ${esc(exMeta(id).kind || "other")}</span><br><span class="sub">Used in: ${use(id)}</span></span></label>`).join("")}</div>
    <h3>Which details to keep</h3><table class="mg-fields">${rows}</table>
    <div class="mg-sum"><b>What happens:</b> ${dups.map((id) => `“${esc(exMeta(id).name)}”`).join(", ")} ${dups.length === 1 ? "is" : "are"} replaced by “${esc(get0("name"))}” in every saved program, client program, logged workout and max${conflicts.length ? ` (${conflicts.length} client${conflicts.length === 1 ? " has" : "s have"} maxes on more than one: the kept exercise’s values stay, gaps are filled from the others)` : ""}. ${dups.length === 1 ? "It is" : "They are"} then marked deleted, pointing to the kept one; nothing is erased. A backup of everything touched is saved first, and Undo puts it all back.</div>
    <div class="row"><span class="grow sub" id="mg-err" role="alert"></span><button class="btn primary" data-act="mg-go">Merge into “${esc(get0("name"))}”</button></div>`;
  function get0(f) { const g = MERGE_FIELDS.find((x) => x[0] === f)[2]; return g(M.pick[f]) || exMeta(M.keep).name; }
}
function mergeRedraw() { const el = $("#merge"); if (el) keepScroll(() => { el.innerHTML = mergeHTML(); }); }
const logRow = (l) => { const data = { ...l }; delete data.clientId; return { id: l.id, client_id: l.clientId, done_at: l.date, data }; };
async function mergeApply() {
  const M = UI.merge, keep = M.keep, dups = M.ids.filter((x) => x !== keep), all = new Set(M.ids), at = new Date().toISOString();
  const btn = $("[data-act='mg-go']"), err = $("#mg-err"); if (btn) { btn.disabled = true; btn.textContent = "Merging…"; }
  const progs = db.programs.filter((p) => (p.days || []).some((d) => (d.blocks || []).some((b) => all.has(b.ex))));
  const logs = db.logs.filter((l) => (l.exercises || []).some((e) => all.has(e.ex)));
  const maxes = {}; for (const c of db.clients) for (const id of M.ids) if (c.maxes && c.maxes[id]) (maxes[c.id] = maxes[c.id] || {})[id] = clone(c.maxes[id]);
  const backup = { kind: "exercise-merge", at, by: me().name, keep, dups, names: Object.fromEntries(M.ids.map((id) => [id, exMeta(id).name])),
    custom: Object.fromEntries(M.ids.map((id) => [id, db.custom[id] ? clone(db.custom[id]) : null])), programs: progs.map(clone), logs: logs.map(clone), maxes };
  const key = "backup:merge:" + at;
  if (db.cloud) {
    const { error } = await Cloud.client().from("gym_settings").upsert({ key, data: backup, updated_at: at });
    if (error) { if (btn) { btn.disabled = false; btn.textContent = "Try again"; } if (err) err.textContent = "The backup couldn’t be saved, so nothing was changed: " + Cloud.friendly(error); return; }
  }
  try { const blob = new Blob([JSON.stringify(backup, null, 1)], { type: "application/json" }), url = URL.createObjectURL(blob), a = document.createElement("a"); a.href = url; a.download = `exercise-merge-backup-${todayISO()}.json`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 4000); } catch {}
  // 1. the kept exercise gets the chosen details
  const val = (f) => MERGE_FIELDS.find((x) => x[0] === f)[2](UI.merge.pick[f]);
  const src = (f) => exMeta(M.pick[f]), nm = { ...(db.custom[keep] || {}) };
  for (const f of ["name", "muscle", "kind"]) { const v = src(f)[f]; if (isBuiltIn(keep) && LIB[keep][f] === v) delete nm[f]; else if (v) nm[f] = v; }
  const vid = videoOf(src("video")); if (vid && vid !== GYMV[keep]) nm.video = vid; else delete nm.video;
  const flds = src("fields").fields || defaultFields(M.pick.fields); if (JSON.stringify(flds) !== JSON.stringify(defaultFields(keep))) nm.fields = flds; else delete nm.fields;
  if (M.pick.guide !== keep) { const g = guideFor(M.pick.guide); if (g) nm.guide = clone(g); }
  if (!isBuiltIn(keep)) { nm.name = nm.name || exMeta(keep).name; nm.track = nm.track || exMeta(keep).track || "wr"; }
  if (Object.keys(nm).length) db.custom[keep] = nm; else delete db.custom[keep];
  // 2. every reference moves to the kept exercise
  for (const p of progs) for (const d of p.days || []) for (const b of d.blocks || []) if (all.has(b.ex) && b.ex !== keep) b.ex = keep;
  for (const p of db.programs) for (const d of p.days || []) for (const b of d.blocks || []) if (b.exw) for (const k of Object.keys(b.exw)) if (all.has(b.exw[k])) b.exw[k] = keep;
  for (const l of logs) for (const e of l.exercises || []) if (all.has(e.ex) && e.ex !== keep) { e.mergedFrom = e.ex; e.ex = keep; e.name = exMeta(keep).name; }
  if (db.alts) { // approved alternatives follow the merge too
    const na = {}; for (const [k, xs] of Object.entries(db.alts)) { const kk = all.has(k) ? keep : k; na[kk] = [...new Set([...(na[kk] || []), ...xs.map((x) => (all.has(x) ? keep : x))])].filter((x) => x !== kk); if (!na[kk].length) delete na[kk]; }
    db.alts = na;
  }
  for (const c of db.clients) {
    if (!c.maxes) continue; const have = M.ids.filter((id) => c.maxes[id]); if (!have.length) continue;
    const out = { ...(c.maxes[keep] || {}) };
    for (const id of have) { if (id === keep) continue; const m = c.maxes[id];
      for (const f of ["rm5", "rm1"]) if (m[f] > 0) out[f] = Math.max(out[f] || 0, m[f]);
      if (!(out.target > 0) && m.target > 0) out.target = m.target; if (!out.pending && m.pending) out.pending = m.pending;
      delete c.maxes[id]; }
    c.maxes[keep] = out;
  }
  // 3. the duplicates are marked deleted, pointing to the kept one
  for (const id of dups) db.custom[id] = { ...(db.custom[id] || (isBuiltIn(id) ? {} : { ...exMeta(id) })), deleted: true, mergedInto: keep };
  save();
  if (db.cloud && logs.length) {
    const { error } = await Cloud.client().from("workouts").upsert(logs.map(logRow));
    if (error) toast("Programs and maxes were merged, but some logged workouts didn’t update: " + Cloud.friendly(error) + " Undo puts everything back.");
  }
  db.merges = [{ key, ...backup }, ...(db.merges || [])];
  closeModal(); UI.merge = null; route();
  toast(`Merged into “${exMeta(keep).name}”: ${progs.length} program${progs.length === 1 ? "" : "s"}, ${logs.length} logged workout${logs.length === 1 ? "" : "s"} updated.`, { act: "mg-undo", label: "Undo" });
}
async function mergeUndo(key) {
  const b = (db.merges || []).find((x) => x.key === key); if (!b || b.undone) return;
  for (const [id, v] of Object.entries(b.custom)) { if (v) db.custom[id] = clone(v); else delete db.custom[id]; }
  for (const p of b.programs) { const i = db.programs.findIndex((x) => x.id === p.id); if (i >= 0) db.programs[i] = clone(p); }
  for (const l of b.logs) { const i = db.logs.findIndex((x) => x.id === l.id); if (i >= 0) db.logs[i] = clone(l); }
  const ids = [b.keep, ...b.dups];
  for (const c of db.clients) { if (!c.maxes) continue; const was = b.maxes[c.id] || {}; for (const id of ids) { if (was[id]) c.maxes[id] = clone(was[id]); else delete c.maxes[id]; } }
  b.undone = true; save();
  if (db.cloud) {
    if (b.logs.length) await Cloud.client().from("workouts").upsert(b.logs.map(logRow));
    await Cloud.client().from("gym_settings").upsert({ key: b.key, data: { ...b, key: undefined, undone: new Date().toISOString() }, updated_at: new Date().toISOString() });
  }
  route(); toast(`Merge undone: “${b.names[b.keep]}” and ${b.dups.map((id) => `“${b.names[id]}”`).join(", ")} are back as they were.`);
}
function mergePanelHTML() {
  const groups = dupGroups(), past = (db.merges || []).slice(0, 10);
  if (!groups.length && !past.length) return "";
  return `<details class="panel mg-panel" ${UI.mgOpen ? "open" : ""} id="mg-panel"><summary><b>Duplicates</b> <span class="sub">${groups.length ? `${groups.length} group${groups.length === 1 ? "" : "s"} of exercises with the same name` : "none found"}${past.length ? ` · ${past.length} past merge${past.length === 1 ? "" : "s"}` : ""}</span></summary>
    ${groups.length ? `<p class="sub">Same name apart from capitals, spaces and punctuation. Open one to choose what to keep; nothing changes until you confirm.</p><div class="mg-groups">${groups.map((g) => `<div class="mg-g"><span class="grow">${g.map((id) => esc(exMeta(id).name)).join(" · ")} <span class="sub">(${g.length})</span></span><button class="btn small" data-act="mg-open" data-ids="${esc(g.join(","))}">Review and merge…</button></div>`).join("")}</div>` : ""}
    ${past.length ? `<h3>Past merges</h3>${past.map((b) => `<div class="mg-g"><span class="grow">${b.dups.map((id) => `“${esc(b.names[id])}”`).join(", ")} → “${esc(b.names[b.keep])}” <span class="sub">${esc(dateLabel(b.at))}${b.by ? " · " + esc(b.by) : ""}${b.undone ? " · undone" : ""}</span></span>${b.undone ? "" : `<button class="btn small ghost" data-act="mg-undo-key" data-key="${esc(b.key)}">Undo</button>`}</div>`).join("")}` : ""}
  </details>`;
}
function exUses(id) { return db.programs.filter((p) => (p.days || []).some((d) => (d.blocks || []).some((b) => b.ex === id || Object.values(b.exw || {}).includes(id)))); }
function exListHTML() {
  const q = (UI.exQ || "").trim().toLowerCase(), f = UI.exF || "all";
  if (f === "deleted") { const del = allEx(true).filter((m) => m.deleted).sort((a, b) => a.name.localeCompare(b.name));
    return `<p class="sub">${del.length} deleted. Restoring one puts it back in the list coaches pick from.</p>${del.map((m) => `<div class="exrow"><span class="grow"><b>${esc(m.name)}</b><span class="sub"> · ${esc(m.muscle || "Other")}</span></span><button class="btn small" data-act="ex-restore" data-id="${esc(m.id)}">Restore</button></div>`).join("") || `<div class="empty">Nothing deleted.</div>`}`; }
  const all = allEx()
    .filter((m) => f === "all" || (f === "yours" ? !isBuiltIn(m.id) : f === "changed" ? isBuiltIn(m.id) && db.custom[m.id] : f === "questions" ? m.kind === "question" : f === "video" ? videoOf(m) : f === "novideo" ? !videoOf(m) : true))
    .filter((m) => !q || m.name.toLowerCase().includes(q) || (m.muscle || "").toLowerCase().includes(q) || (m.kind || "").toLowerCase().includes(q));
  const groups = {}; for (const m of all) (groups[m.muscle || "Other"] = groups[m.muscle || "Other"] || []).push(m);
  const order = [...LIBR.MUSCLES, ...Object.keys(groups).filter((x) => !LIBR.MUSCLES.includes(x)).sort()];
  const out = order.filter((mu) => groups[mu]).map((mu) => `<div class="exgrp"><h3>${esc(mu)} <span class="sub">${groups[mu].length}</span></h3>${groups[mu].sort((a, b) => a.name.localeCompare(b.name)).map((m) => {
    const v = videoOf(m), mine = !isBuiltIn(m.id), changed = !mine && db.custom[m.id];
    return `<button class="exrow" data-act="ex-open" data-id="${esc(m.id)}"><span class="grow"><b>${esc(m.name)}</b><span class="sub"> · ${esc(m.kind || "other")}</span></span>${m.kind === "question" ? `<span class="tag">Question</span>` : ""}${mine ? `<span class="tag">Added by coaches</span>` : changed ? `<span class="tag">Edited</span>` : ""}${v ? `<span class="tag vid">▶ Video</span>` : ""}</button>`;
  }).join("")}</div>`).join("");
  return `<p class="sub">${all.length} exercise${all.length === 1 ? "" : "s"}</p>${out || `<div class="empty">Nothing matches. Use “+ New exercise” to add it.</div>`}`;
}
function renderExercises() {
  setNav("exercises");
  const n = allEx().length;
  $("#view").innerHTML = `<div class="row"><h1 class="grow">Exercises</h1><button class="btn" data-act="ex-export">Download exercise list</button><button class="btn primary" data-act="ex-new">+ New exercise</button></div>
    <p class="sub">All ${n} exercises coaches can put in a program. The gym’s exercises come with the app, and many have a video from the gym’s YouTube channel. Click any exercise to change its name, category, equipment, video or what clients record, or to delete it. Changes are saved for every coach and reach clients with their programs.</p>
    <div class="row"><input class="in grow" id="ex-q" placeholder="Search by name, muscle or equipment" value="${esc(UI.exQ || "")}" autocomplete="off">
      <select class="in" id="ex-f" aria-label="Show"><option value="all">All</option><option value="yours" ${UI.exF === "yours" ? "selected" : ""}>Added by coaches</option><option value="video" ${UI.exF === "video" ? "selected" : ""}>With a video</option><option value="novideo" ${UI.exF === "novideo" ? "selected" : ""}>Without a video</option><option value="changed" ${UI.exF === "changed" ? "selected" : ""}>Gym exercises you edited</option><option value="questions" ${UI.exF === "questions" ? "selected" : ""}>Check-in questions</option><option value="deleted" ${UI.exF === "deleted" ? "selected" : ""}>Deleted</option></select></div>
    ${mergePanelHTML()}
    <div id="ex-list">${exListHTML()}</div>`;
}
// The written guide clients see under "How to": coaches' version if they wrote one, else the app's.
const GUIDE = () => window.LiftGuide;
const baseGuide = (id) => (GUIDE() && LIB[id] && GUIDE().info(id)) || null;
const guideFor = (id) => { const c = db.custom[id]; return (c && c.guide) || baseGuide(id) || null; };
const lines = (v) => String(v || "").split("\n").map((x) => x.replace(/^\s*(?:[-•*]|\d+[.)])\s*/, "").trim()).filter(Boolean);
function guideFormHTML(g) {
  g = g || {}; const m = g.m || ["", ""], ta = (id, label, v, rows, ph) => `<label class="f" style="grid-column:1/-1">${label}<textarea class="in" id="${id}" rows="${rows}" placeholder="${ph}">${esc((v || []).join("\n"))}</textarea></label>`;
  return `<h3 style="margin:14px 0 4px">What clients see under “How to”</h3><p class="sub" style="margin:0 0 8px">One step, cue or mistake per line. Leave a box empty to hide that section. **Bold** works.</p>
    <div class="form2">
      <label class="f">Works (main muscles)<input class="in" id="g-m0" value="${esc(m[0] || "")}" placeholder="e.g. Quads, glutes"></label>
      <label class="f">Also works<input class="in" id="g-m1" value="${esc(m[1] || "")}" placeholder="e.g. Lower back, core"></label>
      <label class="f" style="grid-column:1/-1">Note at the top (optional)<input class="in" id="g-n" value="${esc(g.n || "")}" placeholder="e.g. Use the blue handles on the yoke"></label>
      ${ta("g-s", "How to do it", g.s, 5, "Set the bar on your upper back…")}
      ${ta("g-c", "Form cues", g.c, 4, "Brace before you go down")}
      ${ta("g-x", "Common mistakes", g.x, 3, "Knees caving in")}
    </div>`;
}
function readGuide() {
  if (!$("#g-s")) return undefined;
  const g = { m: [$("#g-m0").value.trim(), $("#g-m1").value.trim()], s: lines($("#g-s").value), c: lines($("#g-c").value), x: lines($("#g-x").value), n: $("#g-n").value.trim() };
  return g.m[0] || g.m[1] || g.s.length || g.c.length || g.x.length || g.n ? g : null;
}
const sameGuide = (a, b) => JSON.stringify(normG(a)) === JSON.stringify(normG(b));
const normG = (g) => g ? { m: [(g.m || [])[0] || "", (g.m || [])[1] || ""], s: g.s || [], c: g.c || [], x: g.x || [], n: g.n || "" } : null;
function exFormHTML(m) {
  const f = (m && m.fields) || ["w", "r"], cats = [...new Set([...LIBR.MUSCLES, "Strongman", "Mobility", "Warm-up", ...allEx().map((x) => x.muscle)])].filter(Boolean);
  return `<div class="form2">
      <label class="f">Name<input class="in" id="nx-name" value="${esc((m && m.name) || "")}" placeholder="e.g. Yoke carry"></label>
      <label class="f">Muscle / category<input class="in" id="nx-muscle" value="${esc((m && m.muscle) || "Strongman")}" list="muscles"><datalist id="muscles">${cats.map((x) => `<option value="${esc(x)}">`).join("")}</datalist></label>
      <label class="f">Equipment<input class="in" id="nx-kind" value="${esc((m && m.kind) || "strongman")}" list="kinds"><datalist id="kinds">${LIBR.KINDS.map((x) => `<option value="${x}">`).join("")}</datalist></label>
      <label class="f">YouTube link (optional)<input class="in" id="nx-video" value="${esc((m && m.video) || "")}" placeholder="https://youtu.be/…"></label>
      <label class="fields" style="grid-column:1/-1"><input type="checkbox" id="nx-q" ${m && m.kind === "question" ? "checked" : ""}> <b>This is a check-in question</b> <span class="sub">(the client types an answer instead of logging sets)</span></label>
      <div class="fields" style="grid-column:1/-1"><span class="sub">Clients record:</span>${Object.entries(LIBR.FIELD_NAMES).map(([k, n]) => `<label><input type="checkbox" class="nx-f" value="${k}" ${f.includes(k) ? "checked" : ""}> ${n}</label>`).join("")}</div>
    </div>${guideFormHTML(m && m.id ? guideFor(m.id) : null)}`;
}
function readExForm() {
  const name = ($("#nx-name").value || "").trim(); if (!name) { toast("Give the exercise a name."); return null; }
  const fields = [...document.querySelectorAll(".nx-f:checked")].map((x) => x.value);
  const out = { name, muscle: $("#nx-muscle").value.trim() || "Other", kind: $("#nx-kind").value.trim().toLowerCase() || "other", video: $("#nx-video").value.trim(), fields: fields.length ? fields : ["w", "r"] };
  const g = readGuide(); if (g !== undefined) out.guide = g;
  if ($("#nx-q") && $("#nx-q").checked) { out.kind = "question"; out.fields = []; } else if (out.kind === "question") out.kind = "other";
  return out;
}
function openExercise(id) {
  UI.mgw = { id, sel: new Set(), q: "" };
  const m = exMeta(id), mine = !isBuiltIn(id), changed = !mine && db.custom[id], v = videoOf(m), uses = exUses(id);
  const used = uses.length ? `Used in ${uses.length} program${uses.length === 1 ? "" : "s"}: ${uses.slice(0, 6).map((p) => esc(p.name) + (p.clientId && client(p.clientId) ? ` (${esc(client(p.clientId).name)})` : "")).join(", ")}${uses.length > 6 ? "…" : ""}` : "Not in any program yet.";
  const form = { ...m, video: m.video || (GYMV[id] || ""), fields: m.fields || defaultFields(id) };
  openModal(`<div class="row"><div class="grow"><div class="eyebrow">${esc(m.muscle || "Other")} · ${esc(m.kind || "other")}${mine ? " · added by coaches" : changed ? " · gym exercise, edited" : " · gym exercise"}</div><h2>${esc(m.name)}</h2></div><button class="btn small" data-act="mgw-show" title="Merge duplicates of this exercise into it">Merge…</button><button class="btn small ghost" data-act="modal-close">Close</button></div>
    ${v ? `<p><a href="${esc(v)}" target="_blank" rel="noopener">▶ Watch the video</a></p>` : `<p class="sub">No video yet. Add a YouTube link below.</p>`}
    <p class="sub">${used}</p>
    <div class="alts" id="alts-box">${altsHTML(id)}</div>
    ${exFormHTML(form)}
    <div class="row"><button class="btn primary" data-act="ex-save" data-id="${esc(id)}">Save</button>${changed ? `<button class="btn" data-act="ex-reset" data-id="${esc(id)}">Reset to the original</button>` : ""}<span class="grow"></span>
      ${uses.length ? `<span class="sub">To delete it, take it out of those programs first.</span>` : `<button class="btn danger" data-act="ex-del" data-id="${esc(id)}">Delete</button>`}</div>
    ${uses.length ? "" : `<p class="sub">${mine ? "Deleting removes it for every coach (you can undo right after)." : "A deleted gym exercise can be brought back from the “Deleted” filter."}</p>`}
    <details class="panel mgw" id="mgw"><summary><b>Merge with other exercises…</b> <span class="sub">for duplicates of this one</span></summary>
      <p class="sub">Pick the exercises that are really “${esc(m.name)}”. Next you choose which name, video and other details to keep; nothing changes until you confirm, and it can be undone.</p>
      <input class="in" id="mgw-q" type="search" autocomplete="off" placeholder="Search exercises to merge in" aria-label="Search exercises to merge in">
      <div id="mgw-body">${mgwBodyHTML()}</div>
    </details>`);
}
// Approved alternatives: clients may swap this exercise for one of these, for that one workout only.
function altsHTML(id) {
  const xs = (db.alts || {})[id] || [];
  return `<div class="row"><b class="grow">Approved swaps</b><button class="btn small" data-act="alt-add" data-id="${esc(id)}">+ Add</button></div>
    <p class="sub">${xs.length ? "Clients can swap to these in the app, for that one workout. Their log shows what they did instead." : "None yet. Add the exercises a client may do instead (e.g. when equipment is busy). Clients can only swap to ones on this list."}</p>
    ${xs.length ? `<div class="mgw-sel">${xs.map((x) => `<button class="pill accent" data-act="alt-rm" data-id="${esc(id)}" data-x="${esc(x)}" title="Remove">${esc(exMeta(x).name)} ×</button>`).join("")}</div>` : ""}`;
}
// Merge from one exercise: search and tick the others, then the usual merge screen opens with this one kept.
function mgwBodyHTML() {
  const W = UI.mgw; if (!W) return "";
  const words = String(W.q || "").toLowerCase().split(/\s+/).filter(Boolean), me0 = exMeta(W.id), key = normName(me0.name);
  const cands = allEx().filter((x) => x.id !== W.id && x.kind !== "question" && words.every((w) => x.name.toLowerCase().includes(w)))
    .sort((a, b) => (W.sel.has(b.id) - W.sel.has(a.id)) || ((normName(b.name) === key) - (normName(a.name) === key)) || a.name.localeCompare(b.name));
  const shown = cands.slice(0, 40), sel = [...W.sel].map(exMeta);
  return `${sel.length ? `<div class="mgw-sel">${sel.map((x) => `<button class="pill accent" data-act="mgw-toggle" data-x="${esc(x.id)}" title="Remove">${esc(x.name)} ×</button>`).join("")}</div>` : ""}
    <div class="mgw-list">${shown.map((x) => { const u = usageTotal(usageOf(x.id)); return `<label class="mg-ex${W.sel.has(x.id) ? " on" : ""}"><input type="checkbox" data-act="mgw-toggle" data-x="${esc(x.id)}" ${W.sel.has(x.id) ? "checked" : ""}><span class="grow"><b>${esc(x.name)}</b><span class="sub"> · ${esc(x.muscle || "Other")} · ${esc(x.kind || "other")}${isBuiltIn(x.id) ? "" : " · added by coaches"}${u ? ` · used ${u}×` : ""}</span></span></label>`; }).join("") || `<div class="empty">No exercise matches “${esc(W.q)}”.</div>`}
      ${cands.length > shown.length ? `<p class="sub">${cands.length - shown.length} more. Type more of the name to narrow it down.</p>` : ""}</div>
    <div class="row"><span class="grow sub">${sel.length ? `${sel.length} selected` : "Tick one or more."}</span><button class="btn primary" data-act="mgw-go" ${sel.length ? "" : "disabled"}>Merge ${sel.length ? sel.length + 1 + " exercises" : ""}…</button></div>`;
}
function mgwRedraw() { const el = $("#mgw-body"); if (el) keepScroll(() => { el.innerHTML = mgwBodyHTML(); }); }
function newExerciseModal() {
  openModal(`<div class="row"><h2 class="grow">New exercise</h2><button class="btn small ghost" data-act="modal-close">Close</button></div>
    <p class="sub">It’s saved for every coach and shows up when you add an exercise to a program.</p>${exFormHTML(null)}
    <div class="row"><button class="btn primary" data-act="ex-create">Add exercise</button></div>`);
  setTimeout(() => $("#nx-name")?.focus(), 30);
}

/* ---- Gym settings ---- */
const wuText = (plan) => plan.length ? plan.map((x) => `${x.r} @ ${fmtW(x.w)}`).join(", ") : "no warm-up sets";
const fmtW = (w) => String(Math.round(w * 100) / 100);
/* ---- Coaches: the coach email list (coach_emails). Adding an email makes that login a coach, removing makes it a client. ---- */
/* ---- QA-013 announcements: coaches write them here; every member's app shows the current ones ---- */
const AN = { list: null, edit: null, err: "", del: null };
const todayStr = () => { const x = new Date(); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; };
async function loadAnn() {
  const r = await Cloud.client().from("announcements").select("id,title,body,link,expires_on,created_at,updated_at").order("created_at", { ascending: false });
  AN.err = r.error ? (/does not exist|schema cache|relation/i.test(r.error.message) ? "missing" : r.error.message) : ""; AN.list = r.data || []; drawAnn();
}
function drawAnn() { const el = $("#ann"); if (el) el.innerHTML = annHTML(); }
function annHTML() {
  if (AN.err === "missing") return `<div class="sub">Announcements need a one-time database update (supabase/update-announcements.sql). Once it’s run, this section works.</div>`;
  if (AN.err) return `<div class="sub">Couldn’t load announcements: ${esc(AN.err)}</div>`;
  const t = todayStr(), e = AN.edit, form = (a) => `<form class="an-form" id="an-form" data-id="${a && a.id ? esc(a.id) : ""}">
      <label class="f">Title<input class="in" id="an-title" maxlength="120" required value="${esc((a && a.title) || "")}" placeholder="e.g. Holiday hours"></label>
      <label class="f">Message<textarea class="in" id="an-body" rows="4" maxlength="2000" placeholder="What members need to know">${esc((a && a.body) || "")}</textarea></label>
      <div class="row"><label class="f grow">Link (optional)<input class="in" id="an-link" type="url" value="${esc((a && a.link) || "")}" placeholder="https://…"></label>
      <label class="f">Last day shown (optional)<input class="in" id="an-exp" type="date" value="${esc((a && a.expires_on) || "")}"></label></div>
      <div class="row"><button class="btn primary">${a && a.id ? "Save changes" : "Publish to all members"}</button><button type="button" class="btn ghost" data-act="an-cancel">Cancel</button></div></form>`;
  const rows = (AN.list || []).map((a) => {
    if (e && e.id === a.id) return form(a);
    const live = !a.expires_on || a.expires_on >= t;
    return `<div class="an-row${live ? "" : " old"}"><div class="row"><b class="grow">${esc(a.title)}</b><span class="pill ${live ? "good" : ""}">${live ? (a.expires_on ? "Showing until " + esc(dateLabel(a.expires_on + "T12:00:00")) : "Showing until removed") : "Ended " + esc(dateLabel(a.expires_on + "T12:00:00"))}</span></div>
      ${a.body ? `<div class="an-body">${esc(a.body)}</div>` : ""}${a.link ? `<a href="${esc(a.link)}" target="_blank" rel="noopener">${esc(a.link)}</a>` : ""}
      <div class="row end">${AN.del === a.id ? `<span class="sub grow">Remove it from everyone’s app?</span><button class="btn small ghost" data-act="an-del-no">Keep</button><button class="btn small danger" data-act="an-del-yes" data-id="${esc(a.id)}">Remove</button>` : `<button class="btn small" data-act="an-edit" data-id="${esc(a.id)}">Edit</button><button class="btn small ghost" data-act="an-del" data-id="${esc(a.id)}">Remove</button>`}</div></div>`;
  }).join("");
  return `${e && !e.id ? form(null) : `<button class="btn primary" data-act="an-new">+ New announcement</button>`}<div class="an-list">${rows || `<div class="empty">No announcements yet.</div>`}</div>`;
}
async function saveAnn(f) {
  const title = $("#an-title").value.trim(), body = $("#an-body").value.trim(), link = $("#an-link").value.trim(), exp = $("#an-exp").value || null;
  if (!title) { toast("Give it a title."); return; }
  if (link && !/^https?:\/\//i.test(link)) { toast("Links start with https://"); return; }
  if (exp && exp < todayStr()) { toast("The last day shown is in the past."); return; }
  const row = { title, body, link: link || null, expires_on: exp, updated_at: new Date().toISOString() }, c = Cloud.client();
  const r = f.dataset.id ? await c.from("announcements").update(row).eq("id", f.dataset.id) : await c.from("announcements").insert({ ...row, created_by: db.me });
  if (r.error) { toast("Not saved: " + Cloud.friendly(r.error)); return; }
  AN.edit = null; toast(f.dataset.id ? "Announcement updated." : "Published. Members see it next time they open the app."); loadAnn();
}
async function loadCoachList() {
  const el = $("#coach-list"); if (!el || !db.cloud) return;
  const c = Cloud.client(); let r = await c.from("coach_emails").select("email,is_owner").order("email");
  if (r.error) r = await c.from("coach_emails").select("email").order("email"); // before the owner update (supabase/owners.sql) is run
  if (r.error) { el.innerHTML = `<div class="flagtxt">Couldn’t load the coach list: ${esc(Cloud.friendly(r.error))}</div>`; return; }
  const mine = String((meUser && meUser.email) || "").toLowerCase(), names = Object.fromEntries((db.coachProfiles || []).map((x) => [x.email, x.name]));
  const anyOwner = r.data.some((x) => x.is_owner), owner = !anyOwner || r.data.some((x) => x.email === mine && x.is_owner); // no owners set yet: every coach can manage
  UI.isOwner = owner;
  const form = $("#coach-add"), note = $("#coach-note"); if (form) form.hidden = !owner; if (note) note.hidden = owner;
  el.innerHTML = r.data.map((x) => `<div class="row coach-row"><span class="grow"><b>${esc(names[x.email] || x.email)}</b>${x.is_owner ? ` <span class="pill good">Owner</span>` : ""}${names[x.email] ? ` <span class="sub">${esc(x.email)}</span>` : ` <span class="sub">${esc(names[x.email] ? "" : "hasn’t signed in yet")}</span>`}</span>
      ${x.email === mine ? `<span class="sub">you</span>` : !owner ? "" : UI.confirm === "uncoach:" + x.email ? `<span class="sub">Remove as coach?</span><button class="btn small danger" data-act="coach-rm-yes" data-e="${esc(x.email)}">Remove</button><button class="btn small ghost" data-act="coach-rm-no">Keep</button>`
        : `${"is_owner" in x ? `<button class="btn small ghost" data-act="coach-owner" data-e="${esc(x.email)}" data-v="${x.is_owner ? "0" : "1"}">${x.is_owner ? "Remove owner" : "Make owner"}</button>` : ""}<button class="btn small ghost" data-act="coach-rm" data-e="${esc(x.email)}">Remove</button>`}</div>`).join("") || `<div class="sub">No coaches on the list.</div>`;
}
async function coachListChange(email, add) {
  const c = Cloud.client(), r = add ? await c.from("coach_emails").insert({ email }) : await c.from("coach_emails").delete().eq("email", email).select("email");
  const dup = r.error && add && /duplicate|unique/i.test(r.error.message || "");
  if (r.error && !dup) { toast(/row-level security|permission/i.test(r.error.message || "") ? "Only owners can add or remove coaches." : `Couldn’t ${add ? "add" : "remove"} ${email}: ${Cloud.friendly(r.error)}`); return; }
  if (!add && r.data && !r.data.length) { toast("Only owners can add or remove coaches."); return; }
  UI.confirm = null; toast(dup ? `${email} is already a coach.` : add ? `${email} is now a coach. Send them the dashboard link.` : `${email} is no longer a coach. If they sign in, they’ll see the client app instead.`); loadCoachList();
}
async function coachOwner(email, on) {
  const r = await Cloud.client().from("coach_emails").update({ is_owner: on }).eq("email", email).select("email");
  if (r.error || !r.data || !r.data.length) { toast("Only owners can change who’s an owner."); return; }
  toast(on ? `${email} is now an owner.` : `${email} is a regular coach now.`); loadCoachList();
}
function renderSettings() {
  setNav("settings");
  const d = db.warmupDefault, ex = (work, max, custom) => wuText(P.warmupPlan({ work, bar: 45, max, step: 5, def: d, custom }));
  $("#view").innerHTML = `<h1>Gym settings</h1>
    ${db.cloud ? `<section class="panel" style="max-width:760px"><h2>Announcements</h2>
      <p class="sub">Shown to every member on the Home screen of their app, under today’s workout. Each one shows until its last day, or until you remove it.</p>
      <div id="ann"><div class="sub">Loading…</div></div></section>` : ""}
    ${db.cloud ? `<section class="panel" style="max-width:760px"><h2>Coaches</h2>
      <p class="sub">Anyone who signs in to this dashboard with an email on this list is a coach and sees every client. Everyone else who signs up is a client. <b>Owners</b> can also add and remove coaches.</p>
      <div id="coach-list"><div class="sub">Loading…</div></div>
      <p class="sub" id="coach-note" hidden>Only owners can add or remove coaches.</p>
      <form class="row" id="coach-add" style="margin-top:8px" hidden><input class="in grow" id="coach-email" type="email" placeholder="New coach’s email" autocomplete="off" required><button class="btn primary">Add coach</button></form>
      <p class="sub">Then send them the dashboard link (<a href="${esc(location.href.split("#")[0])}">${esc(location.href.split("#")[0])}</a>). They tap <b>Create an account</b> with that email, or just sign in if they already have one in the app.</p>
      <p class="sub"><b>Coaching a session on your phone:</b> open <a href="${esc(new URL("../app/?coach", location.href).href)}">${esc(new URL("../app/?coach", location.href).href)}</a>, sign in, pick the client and log their workout as they go. It saves to their account. Add it to your home screen to have it handy.</p></section>` : ""}
    <section class="panel" style="max-width:760px"><h2>Resistance bands</h2>
      <p class="sub">Band exercises (equipment “band”, or “Band colour” ticked under what clients record) are logged by band colour, not weight. Clients can pick several bands or two of the same, or type in another band. List the gym’s bands from lightest to heaviest, separated by commas. In a program, write e.g. <b>3x12 @ red band</b>, <b>3x10 @ green + thin orange band</b> or <b>3x8 @ 2 x green bands</b>.</p>
      <input class="in" id="bands" value="${esc((db.bands || []).join(", "))}"></section>
    <section class="panel" style="max-width:760px"><h2>Warm-up sets</h2>
      <p class="sub"><a href="#warmups">Review how coaches’ warm-up text is read →</a> Real examples grouped by pattern, to check before new warm-up rules are applied.</p>
      <p class="sub">When a lift has warm-up sets turned on (in the program, under that exercise’s Settings), the client app fills them in before the first working set. The weights go up in even jumps from the empty bar to the working weight, rounded up to the nearest 5 lb.</p>
      <div class="form3">
        <label class="f">Reps for each warm-up set, light to heavy<input class="in" id="wu-reps" value="${esc(d.reps.join(", "))}"></label>
        <label class="f">Heavy day: working weight at least this % of their max<input class="in" id="wu-at" type="number" min="50" max="100" value="${d.heavyAt}"></label>
        <label class="f">Reps on a heavy day<input class="in" id="wu-heavy" value="${esc(d.heavyReps.join(", "))}"></label>
      </div>
      <p class="sub">The number of reps you list is the number of warm-up sets.</p>
      <div class="panel" style="background:var(--sunken)"><b>Examples</b> (45 lb bar, max 245)
        <div class="wu-ex">Working at 180 (73%): <span class="num">${ex(180, 245)}</span></div>
        <div class="wu-ex">Working at 220 (90%): <span class="num">${ex(220, 245)}</span></div>
        <div class="wu-ex">Deadlift at 125 with “start 95”: <span class="num">${ex(125, 0, "start 95")}</span></div>
      </div>
      <p class="sub">To change one client’s warm-up for one lift, open their program, click the exercise, and write it under “Warm-up for this lift”: <b>start 95</b> (start there instead of the bar), <b>95x5, 105x5, 115x3</b> (exactly those), <b>bar x5, 50%x5, 75%x3</b> (% of the working weight), or <b>none</b>.</p>
    </section>`;
  loadCoachList(); if (db.cloud) loadAnn();
}
function renderTemplates() {
  setNav("templates");
  const t = db.programs.filter((p) => p.template);
  $("#view").innerHTML = `<div class="row"><div class="grow"><div class="eyebrow">Reusable programs you can copy to any client</div><h1>Saved programs</h1><div class="sub">Build one in a spreadsheet: <a href="templates/PPG-Program-Upload-Template.xlsx" download>blank template</a> · <a href="templates/PPG-Program-Upload-Example.xlsx" download>completed example</a>, then <b>Upload program</b>.</div></div><label class="btn" style="cursor:pointer" title="A spreadsheet made from the PPG Program Upload Template (.xlsx or .csv)">Upload program<input type="file" class="up-file" accept=".xlsx,.csv,.tsv,.txt" hidden></label><label class="btn ghost" style="cursor:pointer" title="A saved-programs .json file made by the TrueCoach program converter">Import programs file<input type="file" id="tplfile" accept=".json,application/json" hidden></label><button class="btn primary" data-act="tpl-new">+ New saved program</button></div>
    <div class="row filters"><input class="in grow" type="search" id="tpl-q" placeholder="Search saved programs" value="${esc(UI.tplQ || "")}" autocomplete="off" aria-label="Search saved programs"><span class="sub" id="tpl-count"></span></div>
    <div class="plist">${t.map((p) => `<div class="pitem panel" data-n="${esc(p.name.toLowerCase())}" style="flex-direction:column;align-items:stretch"><div class="row"><div class="grow"><b>${esc(p.name)}</b><div class="sub">${p.weeks} weeks · ${p.days.length} day${p.days.length === 1 ? "" : "s"}/week</div></div>
        <a class="btn small" href="#program-${p.id}" style="text-decoration:none">Edit</a><button class="btn small primary" data-act="cp-open" data-src="${p.id}">Copy workouts…</button><button class="btn small" data-act="sched-open" data-src="${p.id}">Assign to a client…</button><button class="btn small" data-act="prog-dup" data-id="${p.id}">Copy whole program…</button></div>
        ${UI.confirm === "dup:" + p.id ? `<div class="panel" style="background:var(--sunken)"><b>Copy all of “${esc(p.name)}” to:</b><select class="in" id="dup-to">${db.clients.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join("")}</select><div class="row"><button class="btn small primary" data-act="dup-yes" data-id="${p.id}">Make a copy</button><button class="btn small ghost" data-act="cancel">Cancel</button></div><div class="sub">This copies every week and day. To give a client just some workouts, use “Add workouts to a client…”.</div></div>` : ""}</div>`).join("") || `<div class="empty">No saved programs yet.</div>`}</div><div class="empty" id="tpl-none" hidden>No saved programs match “<span></span>”.</div>`;
  filterTemplates();
}

// QA-025 / QA-030: filter lists as you type (case-insensitive, any part of the name); the list itself isn't redrawn, so typing keeps focus.
function filterTemplates() {
  const q = (UI.tplQ || "").trim().toLowerCase(); let n = 0;
  document.querySelectorAll(".plist .pitem[data-n]").forEach((el) => { const show = !q || el.dataset.n.includes(q); el.hidden = !show; if (show) n++; });
  const none = $("#tpl-none"); if (none) { none.hidden = n > 0 || !q; none.querySelector("span").textContent = UI.tplQ || ""; }
  const ct = $("#tpl-count"); if (ct) ct.textContent = q ? `${n} found` : "";
}
function filterClients() {
  const q = (UI.cQ || "").trim().toLowerCase(), co = UI.cCoach || ""; let n = 0;
  document.querySelectorAll(".clients .ccard[data-n]").forEach((el) => { const show = (!q || el.dataset.n.includes(q)) && (!co || el.dataset.coach === co); el.hidden = !show; if (show) n++; });
  const none = $("#c-none"); if (none) none.hidden = n > 0 || (!q && !co);
}
function newProgram(cid) {
  const start = new Date(); start.setDate(start.getDate() + ((8 - start.getDay()) % 7 || 7)); // next Monday
  const sd = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, "0")}-${String(start.getDate()).padStart(2, "0")}`;
  const p = { v: 2, id: pid(), clientId: cid, coach: me().name, name: "New program", weeks: 6, schedule: "weekly", startDate: sd, notes: "", weekNotes: [],
    days: [{ id: uid("d"), name: "Day 1", weekday: 1, note: "", warmup: "", blocks: [] }, { id: uid("d"), name: "Day 2", weekday: 3, note: "", warmup: "", blocks: [] }, { id: uid("d"), name: "Day 3", weekday: 5, note: "", warmup: "", blocks: [] }] };
  db.programs.push(p); save(); return p;
}

/* ---- Program editor ---- */
const prog = (id) => db.programs.find((p) => p.id === id);
function groupLabels(blocks) {
  const out = []; for (let i = 0; i < blocks.length; i++) {
    const g = blocks[i].group; if (!g) { out.push(null); continue; }
    let s = i; while (s > 0 && blocks[s - 1].group === g) s--; let e = i; while (e < blocks.length - 1 && blocks[e + 1].group === g) e++;
    out.push(e > s ? { label: g + (i - s + 1), start: i === s, kind: e - s >= 2 ? "Circuit" : "Superset" } : null);
  } return out;
}
function cellPreview(text, ex, p) {
  const t = String(text || "").trim();
  if (!t) return `<div class="pv">–</div>`;
  if (/^(skip|off|none|n\/a|-+|—)$/i.test(t)) return `<div class="pv">Not this week</div>`;
  const r = P.parsePrescription(t), c = p && client(p.clientId), m = c && ex ? P.targetOf(c.maxes[ex], UNITS) : 0;
  const wts = m ? r.groups.filter((g) => g.load && g.load.t === "pct").map((g) => `${g.load.v}% = ${P.pctOf(m, g.load.v, UNITS)}`) : [];
  const logs = r.groups.length ? `logs ${r.groups.reduce((n, g) => n + g.sets, 0)} set${r.groups.reduce((n, g) => n + g.sets, 0) === 1 ? "" : "s"}` : "logs 1 set";
  if (r.errors.length || r.loose) return `<div class="pv">Shown as written · ${logs}${wts.length ? " · " + wts.join(", ") + " lb" : ""}</div>`;
  return `<div class="pv">${esc(P.prescriptionText(r))}${wts.length ? ` <b>(${wts.join(", ")} lb)</b>` : ""}</div>`;
}
function weekRange(p, w) {
  if (p.schedule !== "weekly" || !p.startDate) return "";
  const s = new Date(p.startDate + "T12:00:00"); s.setDate(s.getDate() + w * 7); const e = new Date(s); e.setDate(e.getDate() + 6);
  const f = (d) => d.toLocaleDateString(undefined, { month: "short", day: "numeric" }); return `${f(s)}–${f(e)}`;
}
function previewHTML(p, day) {
  const cp = P.compile(p), pw = Math.min(UI.previewWeek, p.weeks - 1), pday = cp.weeks[pw] && cp.weeks[pw].days.find((d) => d.id === (day && day.id));
  let preview = `<div class="empty">Nothing scheduled for this day in week ${pw + 1}.</div>`;
  if (pday) {
    const gl = groupLabels(pday.items);
    preview = `<div class="pview"><div class="row"><b style="font-family:var(--display);font-size:22px;text-transform:uppercase">Week ${pw + 1} · ${esc(pday.name)}</b>${pday.date ? `<span class="pill">${dateLabel(pday.date)}</span>` : ""}</div>
      ${pday.note ? `<div class="cnote">${P.richText(pday.note)}</div>` : ""}${pday.warmup ? `<div class="cnote"><b>Warm-up:</b> ${P.richText(pday.warmup)}</div>` : ""}
      ${pday.items.map((it, i) => `${gl[i] && gl[i].start ? `<div class="grp">${gl[i].kind} · no rest between · ${it.group && pday.items.filter((x) => x.group === it.group).slice(-1)[0].rest ? "rest " + mmss(pday.items.filter((x) => x.group === it.group).slice(-1)[0].rest) + " after each round" : ""}</div>` : ""}<div class="pex">${gl[i] ? `<span class="glabel">${gl[i].label}</span> ` : ""}<b>${esc(exMeta(it.ex).name)}</b><div>${P.richText(P.prescriptionText(it))}${(() => { const c = client(p.clientId), m = c ? P.targetOf(c.maxes[it.ex], UNITS) : 0, w = m ? it.groups.filter((g) => g.load && g.load.t === "pct").map((g) => P.pctOf(m, g.load.v, UNITS) + " lb") : []; return w.length ? ` <span class="sub">(${w.join(", ")})</span>` : ""; })()}${it.rest && !gl[i] ? ` · rest ${mmss(it.rest)}` : ""}</div>${it.format ? `<div class="sub">${esc(P.formatText(it.format))}</div>` : ""}${it.note ? `<div class="sub">${P.richText(it.note)}</div>` : ""}<div class="sub">Client records: ${fieldsText(it.fields || defaultFields(it.ex))}${it.warmupSets ? " · warm-up sets added" : ""}</div></div>`).join("")}${pday.cooldown ? `<div class="cnote"><b>Cool-down:</b> ${P.richText(pday.cooldown)}</div>` : ""}</div>`;
  }
  return preview;
}
// The weekday a day actually lands on: its own, or (with no weekday set) the one the start date gives it.
function autoWd(p, d) {
  if (d.weekday != null) return d.weekday;
  const iso = P.dayDate(p, 0, d); return iso ? new Date(iso + "T12:00:00").getDay() : null;
}
function renderProgram(pid) {
  setNav("clients");
  const p = prog(pid), c = client(p.clientId) || null;
  if (UI.day >= p.days.length) UI.day = 0;
  const day = p.days[UI.day];
  const tabs = p.days.map((d, i) => `<button class="dtab" data-act="day" data-i="${i}" aria-pressed="${i === UI.day}">${p.schedule === "weekly" && autoWd(p, d) != null ? `<small>${P.WEEKDAYS[autoWd(p, d)].slice(0, 3)}</small>` : `<small>Day ${i + 1}</small>`}${esc(d.name)}</button>`).join("");
  const labels = day ? groupLabels(day.blocks) : [];
  const head = `<tr><th class="exh">Exercise</th>${Array.from({ length: p.weeks }, (_, w) => `<th>Week ${w + 1}<span class="sub">${weekRange(p, w)}</span>${w > 0 ? `<button class="btn small ghost" data-act="copy-col" data-w="${w}" title="Copy week ${w} into week ${w + 1}">Copy week ${w} →</button>` : ""}</th>`).join("")}</tr>`;
  const rows = day ? day.blocks.map((b, bi) => {
    const m = exMeta(b.ex), lab = labels[bi], f = b.fields || defaultFields(b.ex);
    const meta = [b.rest ? `rest ${mmss(b.rest)}` : "", `records ${fieldsText(f)}`, b.format ? P.formatText(b.format) : "", b.warmup ? `warm-up: ${b.warmup}` : b.warmupSets ? "warm-up sets" : "", b.video ? "video ✓" : "", b.note ? "note ✓" : ""].filter(Boolean).join(" · ");
    return `<tr class="${lab && lab.start ? "group-start" : ""}"><td class="exh"><div class="exname">${lab ? `<span class="glabel" title="${lab.kind}">${lab.label}</span>` : ""}<button class="nm" data-act="ex-settings" data-b="${bi}" title="Exercise settings">${esc(m.name)}</button></div>
        <div class="meta">${esc(meta)}</div>${c ? exHistBox(c.id, b.ex) : ""}
        <div class="rowtools"><button class="btn small" data-act="ex-settings" data-b="${bi}">Settings</button><button class="icon" data-act="b-up" data-b="${bi}" aria-label="Move up" ${bi === 0 ? "disabled" : ""}>▲</button><button class="icon" data-act="b-down" data-b="${bi}" aria-label="Move down" ${bi === day.blocks.length - 1 ? "disabled" : ""}>▼</button><button class="icon" data-act="b-rm" data-b="${bi}" aria-label="Remove ${esc(m.name)}">✕</button></div></td>
      ${Array.from({ length: p.weeks }, (_, w) => { const v = (b.weeks || [])[w] || ""; return `<td class="cell${v.trim() ? "" : " off"}"><textarea data-cell="${bi}:${w}" aria-label="${esc(m.name)}, week ${w + 1}" placeholder="e.g. 3x5 @75%">${esc(v)}</textarea>${cellPreview(v, b.ex, p)}</td>`; }).join("")}</tr>`;
  }).join("") : "";
  const pw = Math.min(UI.previewWeek, p.weeks - 1), preview = previewHTML(p, day);
  $("#view").innerHTML = `<div class="row">${c ? `<a href="#client-${c.id}" class="btn small ghost" style="text-decoration:none">← ${esc(c.name)}</a>` : `<a href="#templates" class="btn small ghost" style="text-decoration:none">← Saved programs</a><span class="pill accent">Saved program</span>`}<span class="grow"></span><span class="sub" id="saved">Saved in this browser</span>
      ${c ? `<button class="btn small" data-act="save-tpl">Save as a saved program</button><button class="btn small" data-act="download">Download for the client app</button>` : `<button class="btn small" data-act="prog-dup" data-id="${p.id}">Copy to a client…</button>`}</div>
    ${UI.confirm && UI.confirm.startsWith("dup:") ? `<div class="panel"><b>Copy “${esc(p.name)}” to:</b><select class="in" id="dup-to">${db.clients.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join("")}</select><div class="row"><button class="btn small primary" data-act="dup-yes" data-id="${p.id}">Make a copy</button><button class="btn small ghost" data-act="cancel">Cancel</button></div></div>` : ""}
    ${UI.confirm === "day-copy" ? `<div class="panel"><b>Copy “${esc(day.name)}” (all weeks) into:</b><select class="in" id="daycopy-to">${db.programs.filter((x) => x.id !== p.id).map((x) => `<option value="${x.id}">${esc(x.template ? "Saved: " + x.name : (client(x.clientId) || {}).name + ": " + x.name)}</option>`).join("")}</select><div class="row"><button class="btn small primary" data-act="day-copy-yes">Copy day</button><button class="btn small ghost" data-act="cancel">Cancel</button></div></div>` : ""}
    <section class="panel"><div class="ptop">
      <label class="f">Program name<input class="in name" id="p-name" value="${esc(p.name)}"></label>
      <label class="f">Weeks<input class="in" id="p-weeks" type="number" min="1" max="16" value="${p.weeks}"></label>
      <label class="f">Schedule<select class="in" id="p-sched"><option value="weekly" ${p.schedule === "weekly" ? "selected" : ""}>On set days of the week</option><option value="dated" ${p.schedule === "dated" ? "selected" : ""}>On dates picked on the calendar</option><option value="flexible" ${p.schedule === "flexible" ? "selected" : ""}>In order, whenever they train</option></select></label>
      <label class="f">Start date<input class="in" id="p-start" type="date" value="${esc(p.startDate || "")}" ${p.schedule === "dated" ? `disabled title="Set by the dates on the calendar"` : ""}></label>
      <span class="sub">${esc(programWeekNow(p) || "")}</span></div>${p.clientId ? whyEmptyHTML(p) : ""}</section>
    <div class="days">${tabs}<button class="btn small" data-act="day-add">+ Add day</button></div>
    ${day ? `<section class="panel"><div class="dayset">
        <label class="f">Day name<input class="in" id="d-name" value="${esc(day.name)}"></label>
        <label class="f">Day of week<select class="in" id="d-wd" ${p.schedule === "weekly" ? "" : "disabled"}><option value="">${p.schedule === "weekly" && day.weekday == null && autoWd(p, day) != null ? `Auto: ${P.WEEKDAYS[autoWd(p, day)]}` : "–"}</option>${P.WEEKDAYS.map((n, i) => `<option value="${i}" ${day.weekday === i ? "selected" : ""}>${n}</option>`).join("")}</select></label>
        <span class="row" style="justify-content:flex-end"><button class="btn small" data-act="day-copy" ${db.programs.length > 1 ? "" : "disabled"}>Copy day to…</button>${UI.confirm === "day-rm" ? `<button class="btn small danger" data-act="day-rm-yes">Delete day</button><button class="btn small ghost" data-act="cancel">Keep</button>` : `<button class="btn small ghost danger" data-act="day-rm">Delete day</button>`}</span>
      </div>
      <div class="form3">
        <label class="f">Coaching notes for this day (clients see this at the top; **bold**)<textarea class="in" id="d-note" rows="3" placeholder="e.g. Think Lil Jon and **get LOW**!">${esc(day.note || "")}</textarea></label>
        <label class="f">Warm-up<textarea class="in" id="d-warm" rows="3" placeholder="e.g. 5 min bike, 2 rounds of…">${esc(day.warmup || "")}</textarea></label>
        <label class="f">Cool-down<textarea class="in" id="d-cool" rows="3" placeholder="e.g. Couch stretch 2 x 30s each side">${esc(day.cooldown || "")}</textarea></label>
      </div></section>
      <div class="gridwrap"><table class="grid"><thead>${head}</thead><tbody>${rows}<tr class="addrow"><td class="exh"><button class="btn primary" data-act="b-add">+ Add exercise</button></td><td colspan="${p.weeks}" class="sub" style="padding:12px">Type each week’s sets in the cells. Empty cell = not this week.</td></tr></tbody></table></div>
      <div class="cols">
        <section class="panel"><div class="row"><h2 class="grow">What the client sees</h2><label class="f" style="flex-direction:row;align-items:center;gap:8px">Week <select class="in" id="pv-week">${Array.from({ length: p.weeks }, (_, w) => `<option value="${w}" ${w === pw ? "selected" : ""}>${w + 1}</option>`).join("")}</select></label></div><div id="pv">${preview}</div></section>
        <section class="panel help"><h2>Shorthand</h2><dl>
          <dt><code>3x5 @75%</code></dt><dd>sets × reps at % of the client’s max</dd>
          <dt><code>1x3 @85%, 3x5 @75%</code></dt><dd>top set, then back-off sets (add <code>(top set)</code> to label one)</dd>
          <dt><code>3x8-10 @RPE8</code></dt><dd>rep range at an effort; <code>@RIR2</code> also works</dd>
          <dt><code>3xAMRAP @70%</code></dt><dd>as many reps as possible; <code>1x5+</code> = at least 5</dd>
          <dt><code>4x6 @135</code></dt><dd>fixed weight in lb (<code>@60kg</code> for kg), <code>@BW</code> bodyweight</dd>
          <dt><code>3x30s</code> <code>3x2min</code></dt><dd>timed sets</dd>
          <dt><code>4x40yd @200</code></dt><dd>distance (yd, m, ft) with a weight</dd>
          <dt><code>AMRAP 60s @200</code></dt><dd>max reps in a time window</dd>
          <dt><code>tempo 3-1-1</code> <code>pause 2s</code></dt><dd>tempo or pause for that week</dd>
          <dt><code>2x3 @90% of top</code></dt><dd>back-offs from the heaviest set the client logs first (“build to a heavy triple, then…” works)</dd>
          <dt><code>3x8/side</code></dt><dd>per side, leg or arm</dd>
          <dt><code>skip</code></dt><dd>not this week</dd>
          <dt>anything else</dt><dd>shown to the client word for word</dd>
        </dl><p class="sub">Percentages use each client’s target max and round up to the nearest 5 lb.</p><p class="sub">Supersets, circuits, EMOMs, intervals, rest, what the client records (weight, reps, time, distance, height), warm-up sets and video links are in each exercise’s <b>Settings</b>.</p></section>
      </div>` : `<div class="empty">Add a day to start.</div>`}`;
}

/* ---- Exercise picker and settings (modal) ---- */
function openModal(html, cls) { $("#modal").innerHTML = `<div class="modal-wrap" data-act="modal-bg"><div class="modal${cls ? " " + cls : ""}" role="dialog" aria-modal="true">${html}</div></div>`; }
function closeModal() { $("#modal").innerHTML = ""; UI.picker = null; UI.editing = null; UI.sess = null; UI.asg = null; }
function pickerHTML(q) {
  const all = allEx();
  const lo = q.trim().toLowerCase();
  const hits = all.filter((m) => !lo || m.name.toLowerCase().includes(lo) || m.muscle.toLowerCase().includes(lo));
  const groups = {}; for (const m of hits) (groups[m.muscle] = groups[m.muscle] || []).push(m);
  let list = ""; for (const mu of LIBR.MUSCLES) if (groups[mu]) list += `<div class="grp">${esc(mu)}</div>` + groups[mu].map((m) => `<button data-act="pick" data-id="${esc(m.id)}"><span>${esc(m.name)}</span><span class="sub">${esc(m.kind)}${!isBuiltIn(m.id) ? " · added by coaches" : ""}</span></button>`).join("");
  for (const mu of Object.keys(groups)) if (!LIBR.MUSCLES.includes(mu)) list += `<div class="grp">${esc(mu)}</div>` + groups[mu].map((m) => `<button data-act="pick" data-id="${esc(m.id)}"><span>${esc(m.name)}</span><span class="sub">${esc(m.kind || "")}${!isBuiltIn(m.id) ? " · added by coaches" : ""}</span></button>`).join("");
  const exact = all.some((m) => m.name.toLowerCase() === lo);
  return list + (lo && !exact ? `<div class="grp">New exercise</div><div style="padding:12px" class="form2">
      <label class="f">Name<input class="in" id="nx-name" value="${esc(q.trim())}"></label>
      <label class="f">Muscle / category<input class="in" id="nx-muscle" value="Strongman" list="muscles"><datalist id="muscles">${[...LIBR.MUSCLES, "Strongman", "Mobility", "Warm-up"].map((x) => `<option value="${x}">`).join("")}</datalist></label>
      <label class="f">Equipment<input class="in" id="nx-kind" value="strongman" list="kinds"><datalist id="kinds">${[...new Set([...LIBR.KINDS, "strongman", "kettlebell", "band", "other"])].map((x) => `<option value="${x}">`).join("")}</datalist></label>
      <label class="f">YouTube link (optional)<input class="in" id="nx-video" placeholder="https://youtu.be/…"></label>
      <div class="fields" style="grid-column:1/-1"><span class="sub">Client records:</span>${Object.entries(LIBR.FIELD_NAMES).map(([k, n]) => `<label><input type="checkbox" class="nx-f" value="${k}" ${k === "w" || k === "r" ? "checked" : ""}> ${n}</label>`).join("")}</div>
      <button class="btn primary" data-act="pick-new" style="grid-column:1/-1">Create and add</button></div>` : "");
}
function openPicker(mode, extra) {
  UI.picker = { mode, q: "", ...(extra || {}) };
  const title = { add: "Add exercise", change: "Swap exercise", "sess-swap": "Swap for this workout only", alt: `Approved swap for ${extra && extra.exId ? exMeta(extra.exId).name : ""}` }[mode] || "Change exercise";
  let scope = "";
  if (mode === "change") {
    const p = prog(cur()), src = p && p.clientId && p.from && prog(p.from);
    if (src && src.template) scope = `<div class="cnote"><b>Where should this swap apply?</b><label class="fields"><input type="radio" name="pk-scope" value="client" checked> Only ${esc((client(p.clientId) || {}).name || "this client")}’s program (every week)</label><label class="fields"><input type="radio" name="pk-scope" value="both"> Also the saved program “${esc(src.name)}” (future assignments)</label><span class="sub">For one workout only, open that day from the calendar and use “Swap for this workout”.</span></div>`;
    else if (p && p.template) scope = `<p class="sub">This changes the saved program. Clients who already have a copy keep theirs.</p>`;
    else if (p) scope = `<p class="sub">This changes every week of this program. For one workout only, open that day from the calendar and use “Swap for this workout”.</p>`;
  }
  openModal(`<div class="row"><h2 class="grow">${esc(title)}</h2><button class="btn small ghost" data-act="modal-close">Close</button></div>
    ${scope}<input class="in" id="pick-q" placeholder="Search, or type a new exercise name (e.g. Yoke carry)" autocomplete="off">
    <div class="picklist" id="pick-list">${pickerHTML("")}</div>`);
  setTimeout(() => $("#pick-q")?.focus(), 30);
}
function settingsHTML(p, b) {
  const m = exMeta(b.ex), f = b.fields || defaultFields(b.ex), fm = b.format || {};
  return `<div class="row"><div class="grow"><div class="eyebrow">${esc(m.muscle)} · ${esc(m.kind)}</div><h2>${esc(m.name)}</h2></div><button class="btn small ghost" data-act="modal-close">Done</button></div>
    <div class="form2">
      <label class="f">Superset / circuit letter<input class="in" id="s-group" maxlength="2" value="${esc(b.group || "")}" placeholder="e.g. A (same letter on neighbors)"></label>
      <label class="f">Rest after ${b.group ? "each round" : "each set"} (m:ss)<input class="in" id="s-rest" value="${b.rest ? mmss(b.rest).replace(/^(\d+)s$/, "0:$1") : ""}" placeholder="e.g. 2:00"></label>
      <label class="f" style="grid-column:1/-1">Coaching cues for every week (clients see this; **bold** works)<textarea class="in" id="s-note" rows="3" placeholder="e.g. 3 count pause on your chest. **Big drive** up and out of the bottom.">${esc(b.note || "")}</textarea></label>
      <label class="f" style="grid-column:1/-1">Video link (YouTube)<input class="in" id="s-video" value="${esc(b.video || "")}" placeholder="https://youtu.be/… — plays in the client’s exercise guide"></label>
    </div>
    <div class="fields"><span class="sub">Client records:</span>${Object.entries(LIBR.FIELD_NAMES).map(([k, n]) => `<label><input type="checkbox" class="s-f" value="${k}" ${f.includes(k) ? "checked" : ""}> ${n}</label>`).join("")}</div>
    <div class="form2">
      <label class="f">Format<select class="in" id="s-fmt"><option value="">Regular sets</option><option value="emom" ${fm.t === "emom" ? "selected" : ""}>EMOM</option><option value="interval" ${fm.t === "interval" ? "selected" : ""}>Intervals</option></select></label>
      <span></span>
      ${fm.t === "emom" ? `<label class="f">Every (m:ss)<input class="in" id="s-every" value="${mmss(fm.every || 60).replace(/^(\d+)s$/, "0:$1")}"></label><label class="f">Rounds<input class="in" id="s-rounds" type="number" min="1" value="${fm.rounds || 10}"></label>` : ""}
      ${fm.t === "interval" ? `<label class="f">Work (m:ss)<input class="in" id="s-work" value="${mmss(fm.work || 40).replace(/^(\d+)s$/, "0:$1")}"></label><label class="f">Rest (m:ss)<input class="in" id="s-irest" value="${mmss(fm.rest || 20).replace(/^(\d+)s$/, "0:$1")}"></label><label class="f">Rounds<input class="in" id="s-rounds" type="number" min="1" value="${fm.rounds || 8}"></label>` : ""}
    </div>
    <label class="fields"><input type="checkbox" id="s-warm" ${b.warmupSets || (b.warmup && !/^\s*(none|no|off|skip)\s*$/i.test(b.warmup)) ? "checked" : ""}> Add warm-up sets before this lift (the client app fills them in from the working weight)</label>
    <label class="f">Warm-up for this lift <span class="sub">(optional; blank uses the <a href="#settings">gym default</a>)</span><input class="in" id="s-wu" value="${esc(b.warmup || "")}" placeholder="start 95 · or 95x5, 105x5, 115x3 · or bar x5, 50%x5, 75%x3 · or none"></label>
    <div class="sub" id="s-wu-pv">${wuPreview(p, b)}</div>
    <div class="row"><button class="btn small" data-act="ex-change">Swap exercise…</button><span class="grow"></span><span class="sub">Changes save as you go.</span></div>`;
}
// What the warm-up would be for this client's first week of this lift.
function wuPreview(p, b, text) {
  const custom = text ?? b.warmup ?? "", pw = P.parseWarmup(custom);
  if (pw && pw.kind === "bad") return `Couldn’t read “${esc(pw.text)}”. Write sets like 95x5, bar x5 or 50%x5, separated by commas.`;
  const c = client(p.clientId), m = c && c.maxes && c.maxes[b.ex], max = m ? P.targetOf(m, "lb") : 0;
  const rx = P.parsePrescription((b.weeks || []).find((x) => x && x.trim()) || ""), g = (rx.groups || []).find((x) => x.load);
  const work = g && g.load.t === "pct" && max ? P.pctOf(max, g.load.v, "lb") : g && g.load.t === "lb" ? g.load.v : 0;
  if (!work) return pw && pw.kind === "list" && pw.steps.every((x) => typeof x.w === "number") ? `Warm-up: ${wuText(P.warmupPlan({ work: 0, custom, def: db.warmupDefault }))}` : "The app works out the weights from the working weight on the day.";
  return `Week 1 at ${fmtW(work)}${max ? ` (max ${fmtW(max)})` : ""}, 45 lb bar: ${esc(wuText(P.warmupPlan({ work, bar: 45, max, step: 5, def: db.warmupDefault, custom, lift: exMeta(b.ex).name })))}`;
}
function openSettings(bi) { UI.editing = bi; const p = prog(cur()), b = p.days[UI.day].blocks[bi]; openModal(settingsHTML(p, b)); }
const cur = () => (location.hash.match(/^#program-(.+)$/) || [])[1];

/* ================= Events ================= */
let undoSnap = null, removedProg = null, deletedEx = null;
// Move one week's session of a program to another date (null puts it back on its usual day).
function moveSession(drag, date) {
  const [pid, ws, did] = String(drag || "").split("|"), w = +ws, pr = db.programs.find((x) => x.id === pid);
  const dd = pr && pr.days.find((x) => x.id === did); if (!dd) return;
  const usual = P.dayDate(pr, w, dd), key = P.moveKey(w, dd);
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
  if ((P.movedDate(pr, w, dd) || usual) === (date || usual)) return;
  undoSnap = clone(pr); pr.moves = { ...(pr.moves || {}) };
  if (!date || date === usual) delete pr.moves[key]; else pr.moves[key] = date;
  if (!Object.keys(pr.moves).length) delete pr.moves;
  if (pr.schedule === "dated") fixDatedStart(pr);
  save(); route();
  toast(date || usual ? `Moved ${dd.name} (week ${w + 1}) to ${dateLabel(date || usual)}.` : `Took ${dd.name} (week ${w + 1}) off the calendar.`, { act: "undo", label: "Undo" });
}
/* ---- One scheduled workout: the exact sets and weights this client will get, editable for that day ---- */
const BAR = 45;
// Text for one load or rep target, written the way the program cells are typed (so it reads back the same).
const loadTok = (L) => { if (!L) return ""; const v = L.vMax ? `${L.v}-${L.vMax}` : `${L.v}`; return L.t === "pct" ? `${v}%` : L.t === "lb" ? v : L.t === "kg" ? `${v} kg` : L.t === "top" ? `${L.v}% of todays top` : L.t === "rpe" ? `RPE ${v}` : loadTok2(L); };
const loadTok2 = (L) => L.t === "band" ? `${L.v.toLowerCase()} band` : L.t === "rir" ? `RIR ${L.v}` : L.t === "bw" ? "bw" : "";
const repTok = (g) => (g.amrap && !g.reps ? "AMRAP" : g.amrap ? `${g.reps}+` : g.repsMax ? `${g.reps}-${g.repsMax}` : `${g.reps}`) + (g.per ? `/${g.per}` : "");
const SKIPC = /^(skip|off|none|n\/a|-+|—)$/i, NOWU = /^\s*(none|no|off|skip)\s*$/i;
// One exercise in a scheduled workout: the warm-up and every working set, each with editable reps and weight.
function setsFor(text, ex, c, b, p, bi) {
  const t = String(text || "").trim(), w = UI.sess ? +UI.sess.split("|")[1] : 0;
  if (!t) return `<div class="ss sub">Nothing for this exercise this day.</div>`;
  if (SKIPC.test(t)) return `<div class="ss sub">Skipped this day.</div>`;
  const tr = P.parsePrescription(t), rowsTxt = bi != null ? String((b.rows || [])[w] || "").trim() : "";
  const asText = tr.errors.length || tr.loose || !tr.groups.length, tw = asText ? P.textWarmup(t, tr.groups) : null; // "Warm up: 4x5" in the text (still the warm-up after the sets were edited)
  const r = rowsTxt ? P.parsePrescription(rowsTxt) : tw ? { ...tr, groups: tw.groups } : tr;
  const max = c && c.maxes && c.maxes[ex] ? P.targetOf(c.maxes[ex], UNITS) : 0;
  const editable = bi != null && r.groups.every((g) => !g.time && !g.dist && !g.capped && !g.build), band = exMeta(ex).kind === "band" || (exMeta(ex).fields || []).includes("b");
  const rows = []; let n = 0, top = 0, missingMax = false;
  for (const g of r.groups) {
    const reps = g.capped ? `AMRAP in ${mmss(g.time)}` : g.time ? mmss(g.time) : g.dist ? `${g.dist} ${g.distUnit || ""}` : g.amrap ? (g.reps ? `${g.reps}+ reps` : "as many reps as possible") : `${g.reps}${g.repsMax ? "–" + g.repsMax : ""} rep${g.reps === 1 && !g.repsMax ? "" : "s"}`;
    let wt = "", calc = "", hint = "", L = g.load;
    const pv = L && L.vMax ? `${L.v}–${L.vMax}` : L ? `${L.v}` : "";
    if (L && L.t === "pct") { if (max) { const x = P.pctOf(max, L.v, UNITS), x2 = L.vMax ? P.pctOf(max, L.vMax, UNITS) : 0; calc = x2 ? `${x}-${x2}` : x; wt = `<b>${x}${x2 ? "–" + x2 : ""} lb</b> <span class="sub">(${pv}% of ${max})</span>`; hint = `${pv}% of ${max}`; top = Math.max(top, x); } else { wt = `${pv}% <span class="flagtxt">— no max set</span>`; hint = `${pv}% · no max`; missingMax = true; } }
    else if (L && (L.t === "lb" || L.t === "kg")) { calc = L.vMax ? `${L.v}-${L.vMax}` : L.v; wt = `<b>${pv} ${L.t}</b>`; top = Math.max(top, L.t === "lb" ? L.v : 0); hint = max && L.t === "lb" ? `${Math.round((L.v / max) * 100)}${L.vMax ? "–" + Math.round((L.vMax / max) * 100) : ""}% of ${max}` : ""; }
    else if (L && L.t === "top") { wt = `${L.v}% of the day’s top set`; hint = wt; }
    else if (L && L.t === "rpe") { wt = `RPE ${pv}`; hint = wt; }
    else if (L && L.t === "bw") { wt = "bodyweight"; hint = wt; }
    else if (L) { wt = esc(P.loadText(L, UNITS) || ""); hint = wt; }
    if (g.build) wt = `build to a heavy ${g.reps === 1 ? "single" : g.reps === 2 ? "double" : g.reps === 3 ? "triple" : g.reps + "-rep set"}`;
    for (let i = 0; i < (g.sets || 1); i++) {
      n++;
      rows.push(editable
        ? `<div class="ssr ed" data-row="${bi}" data-load="${esc(loadTok(L))}" data-calc="${calc}" data-label="${i === 0 && g.label ? esc(g.label) : ""}"><span class="sub num">Set ${n}</span>
            <span><input class="in num ss-in" data-ss="r" value="${esc(g.reps || g.amrap ? repTok(g) : "")}" placeholder="reps" aria-label="Set ${n} reps" size="4"> reps</span>
            <span>${band ? `<input class="in ss-in wide" data-ss="band" list="bandlist" value="${esc(L && L.t === "band" ? L.v : "")}" placeholder="e.g. Green + Thin Orange" aria-label="Set ${n} band(s)"></span><span hidden>` : ""}<input class="in num ss-in wide" data-ss="w" value="${calc}" placeholder="${esc(L && !calc ? (L.t === "rpe" ? "RPE " + pv : L.t === "top" ? L.v + "% top" : L.t === "pct" ? L.v + "%" : "") : "weight")}" aria-label="Set ${n} weight" size="5"> lb ${hint ? `<span class="sub">${esc(hint)}</span>` : ""}${i === 0 && g.label ? ` <span class="sub">(${esc(g.label)})</span>` : ""}</span>
            <button class="icon ss-x" data-act="ss-del" title="Remove this set" aria-label="Remove set ${n}">×</button></div>`
        : `<div class="ssr"><span class="sub num">Set ${n}</span><span>${reps}${g.per ? " each " + esc(g.per) : ""}</span><span>${wt}</span></div>`);
    }
  }
  // Warm-up: this day's own list if a coach set one, else the lift's setting / gym default.
  let wuHTML = "";
  if (bi != null && editable) {
    const ownWu = String((b.wu || [])[w] || "").trim(), dayWu = ownWu || (tw ? tw.warmup : ""), on = dayWu ? !NOWU.test(dayWu) : !!(b.warmupSets || (b.warmup && !NOWU.test(b.warmup)));
    const plan = on && top ? P.warmupPlan({ work: top, bar: BAR, max, step: 5, def: db.warmupDefault, custom: dayWu || b.warmup, lift: exMeta(ex).name }) : on && ownWu ? P.warmupPlan({ work: 0, custom: ownWu }) : [];
    wuHTML = `<div class="wu-box"><div class="row"><label class="sub" style="display:flex;gap:6px;align-items:center"><input type="checkbox" class="wu-on" data-row="${bi}" ${on ? "checked" : ""}> <b>Warm-up sets</b></label><span class="grow"></span>${ownWu ? `<button class="btn small ghost" data-act="wu-auto" data-row="${bi}">Back to automatic</button>` : on ? `<span class="sub">${tw ? `from your text (${esc(tw.warmup)}), ` : "automatic, "}up to ${top ? top + " lb" : "the working weight"} · ${BAR} lb bar</span>` : ""}</div>
      ${on ? plan.map((x, k) => `<div class="ssr wu ed-wu" data-row="${bi}"><span class="sub num">W${k + 1}</span><span><input class="in num wu-in" data-wu="r" value="${x.r}" size="4"> reps</span><span><input class="in num wu-in" data-wu="w" inputmode="decimal" value="${x.w}" size="5"> lb${max ? ` <span class="sub">${Math.round((x.w / max) * 100)}%</span>` : ""}</span><button class="icon ss-x" data-act="wu-del" title="Remove this warm-up set">×</button></div>`).join("") + `<button class="btn small ghost" data-act="wu-add" data-row="${bi}">+ Warm-up set</button>${!plan.length && !top ? `<span class="sub"> Needs a working weight to work them out.</span>` : ""}` : ""}</div>`;
  } else if (bi == null || !editable) {
    const wu = b && (b.warmupSets || (b.warmup && !NOWU.test(b.warmup))) && top ? P.warmupPlan({ work: top, bar: BAR, max, step: 5, def: db.warmupDefault, custom: b.warmup, lift: exMeta(ex).name }) : [];
    if (wu.length) wuHTML = `<div class="ssr wu"><span class="sub">Warm-up</span><span class="num">${esc(wu.map((x) => `${x.r} @ ${x.w}`).join(", "))}</span><span class="sub">${BAR} lb bar</span></div>`;
  }
  const head = asText && editable ? `<div class="sub">The client reads your text above as written.${rowsTxt ? ` These sets are what their app logs for this day <button class="btn small ghost" data-act="ss-reset" data-row="${bi}">Use the sets from the text</button>` : " Below is what their app sets up to log; change any number, or remove sets that aren’t working sets."}</div>`
    : asText ? `<div class="sub">Shown to the client as written. Change the line above to change these.</div>`
    : editable ? `<div class="sub">Change any set’s reps or weight; a range works for either (5-7 reps, 185-205 lb). A weight you type replaces the % for that set${max ? "; the % of their max shows beside it" : ""}.</div>` : "";
  return `<div class="ss">${head}${wuHTML}<div class="ss-work">${rows.join("") || `<div class="sub">Logs 1 set.</div>`}${editable ? `<button class="btn small ghost" data-act="ss-add" data-row="${bi}">+ Set</button>` : ""}</div>${missingMax ? `<div class="flagtxt">Add their max for this lift (Maxes, on their page) so the app can work out the weight.</div>` : ""}</div>`;
}
// Turn the edited set rows back into a line, e.g. "1x3 @ 200 (top set), 3x4 @ 75%, tempo 3010".
function rowsToLine(bi, oldText) {
  const r = P.parsePrescription(oldText || ""), parts = [];
  for (const row of document.querySelectorAll(`.ssr.ed[data-row="${bi}"]`)) {
    const rIn = row.querySelector('[data-ss="r"]').value.trim(), wIn = row.querySelector('[data-ss="w"]').value.trim(), bandEl = row.querySelector('[data-ss="band"]');
    const reps = /^(\d+(\+|\s*-\s*\d+)?|amrap)(\/\w+)?$/i.test(rIn) ? rIn.replace(/\s+/g, "") : "1";
    const wr = wIn.replace(/\s+/g, "").replace(/–/g, "-"), mr = wr.match(/^(\d+(?:\.\d+)?)(?:-(\d+(?:\.\d+)?))?$/);
    const typed = mr && +mr[1] > 0 ? (mr[2] && +mr[2] > +mr[1] ? `${+mr[1]}-${+mr[2]}` : String(+mr[1])) : "";
    const load = bandEl ? (P.bandText(bandEl.value) ? P.bandLabel(bandEl.value).toLowerCase() : (/band$/i.test(row.dataset.load) ? "" : row.dataset.load)) : typed && typed !== String(row.dataset.calc).replace(/\s+/g, "") ? typed : row.dataset.load; // blank or unchanged keeps the program's %, RPE…
    const last = parts[parts.length - 1], label = row.dataset.label;
    if (last && last.reps === reps && last.load === load && !label) last.n++;
    else parts.push({ n: 1, reps, load, label });
  }
  const line = parts.map((x) => `${x.n}x${x.reps}${x.load ? " @ " + x.load : ""}${x.label ? ` (${x.label})` : ""}`);
  if (line.length && r.tempo) line.push(`tempo ${r.tempo}`); if (line.length && r.pause) line.push(`pause ${r.pause}`);
  return line.join(", ");
}
const wuToLine = (bi) => [...document.querySelectorAll(`.ed-wu[data-row="${bi}"]`)].map((row) => { const w = +row.querySelector('[data-wu="w"]').value, r = Math.round(+row.querySelector('[data-wu="r"]').value) || 5; return w >= 0 && isFinite(w) ? `${w}x${r}` : ""; }).filter(Boolean).join(", ") || "none";
// The block being edited in the open workout box, plus helpers to save its day's sets or warm-up and redraw it.
function sessBlock(bi) { const [pid, ws, did] = UI.sess.split("|"), p2 = prog(pid), day2 = p2 && p2.days.find((x) => x.id === did); return day2 ? { p2, w: +ws, b: day2.blocks[bi] } : {}; }
function sessSaveSets(bi) {
  const { p2, w, b } = sessBlock(bi); if (!b) return;
  const cell = (b.weeks || [])[w] || "", tr = P.parsePrescription(cell), asText = tr.errors.length || tr.loose || !tr.groups.length;
  const line = rowsToLine(bi, (b.rows || [])[w] || cell);
  if (asText) { // keep the coach's words, but put the new set numbers into the text so what the client reads matches
    const nt = setsIntoText(cell, line);
    b.weeks = b.weeks || []; while (b.weeks.length < p2.weeks) b.weeks.push(""); b.weeks[w] = nt;
    if (b.rows) { b.rows[w] = ""; if (!b.rows.some(Boolean)) delete b.rows; }
    const inp = document.querySelector(`[data-sess="${bi}"]`); if (inp) inp.value = nt;
  } else { b.weeks = b.weeks || []; while (b.weeks.length < p2.weeks) b.weeks.push(""); b.weeks[w] = line; const inp = document.querySelector(`[data-sess="${bi}"]`); if (inp) inp.value = line; }
  save(); sessRedraw(bi);
}
// Swap the sets written inside a coach's text (e.g. "3 x 5-7 @65%") for the edited ones; the "Warm up: 4x5" part stays.
function setsIntoText(text, line) {
  const re = /(\d+)\s*[x×]\s*(\d+\s*[-–]\s*\d+|\d+\s*\+|\d+)(?![a-z0-9:])(?:\s*@\s*(?:[0-9][0-9.]*\s*(?:[-–]\s*[0-9][0-9.]*)?\s*%?(?:\s*(?:lbs?|kg))?|rpe\s*\d+(?:\.\d+)?(?:\s*[-–]\s*\d+(?:\.\d+)?)?))?(?:\s*\([^)]*\))?/gi;
  const spans = []; let m;
  while ((m = re.exec(text))) { if (/warm\s*-?\s*ups?\s*[:\-–]?\s*$/i.test(text.slice(Math.max(0, m.index - 14), m.index))) continue; spans.push([m.index, m.index + m[0].length]); }
  if (!line) line = "1x1";
  if (!spans.length) return `${text.trim()} ${line}`.trim();
  let out = text.slice(0, spans[0][0]) + line, at = spans[0][1];
  for (let i = 1; i < spans.length; i++) { out += text.slice(at, spans[i][0]).replace(/[\s,;]+$/, ""); at = spans[i][1]; }
  return out + text.slice(at);
}
function sessSaveWu(bi, text) { const { w, b } = sessBlock(bi); if (!b) return; b.wu = b.wu || []; if (text == null) { b.wu[w] = ""; if (!b.wu.some(Boolean)) delete b.wu; } else b.wu[w] = text; save(); sessRedraw(bi); }
function sessRedraw(bi) { const { p2, w, b } = sessBlock(bi); const box = $("#ss-" + bi); if (box && b) box.innerHTML = setsFor((b.weeks || [])[w] || "", b.ex, client(p2.clientId), b, p2, bi); }
function sessionHTML(drag) {
  const [pid, ws, did] = drag.split("|"), w = +ws, p = prog(pid), day = p && p.days.find((x) => x.id === did); if (!day) return "";
  const c = client(p.clientId), cday = (P.compile(p).weeks[w] || { days: [] }).days.find((x) => x.id === did), date = cday && cday.date;
  const labels = groupLabels(day.blocks);
  const inDay = (b) => { const c = ((b.weeks || [])[w] || "").trim(); return c && !/^(skip|off|none|n\/a|-+|—)$/i.test(c); };
  const hidden = day.blocks.filter((b) => !inDay(b)).length;
  const box = (b, bi) => {
    const cell = (b.weeks || [])[w] || "", sw = b.exw && b.exw[w] && b.exw[w] !== b.ex ? b.exw[w] : null, m = exMeta(sw || b.ex), lab = labels[bi];
    return `<div class="sess-ex${cell.trim() ? "" : " off"}"><div class="row"><b class="grow">${lab ? `<span class="glabel">${esc(lab.label)}</span> ` : ""}${esc(m.name)}${sw ? ` <span class="sub">(instead of ${esc(exMeta(b.ex).name)})</span>` : ""}</b>${b.rest ? `<span class="sub">rest ${mmss(b.rest)}</span>` : ""}${sw ? `<button class="btn small ghost" data-act="sess-unswap" data-bi="${bi}">Undo swap</button>` : ""}<button class="btn small ghost" data-act="sess-swap" data-bi="${bi}" title="Do a different exercise on this day only">⇄ Swap for this workout</button></div>
      ${exHistBox(p.clientId, sw || b.ex)}
      <textarea class="in sess-line" data-sess="${bi}" rows="4" placeholder="e.g. 3x5 @80% · 4x8 @135 · 3x10 @RPE8 · blank = not this day">${esc(cell)}</textarea>
      <div id="ss-${bi}">${setsFor(cell, b.ex, c, b, p, bi)}</div></div>`;
  };
  const rows = day.blocks.map((b, bi) => (inDay(b) ? box(b, bi) : "")).join(""), others = day.blocks.map((b, bi) => (inDay(b) ? "" : box(b, bi))).join("");
  return `<div class="row"><div class="grow"><div class="eyebrow">${esc(c ? c.name : "")}${date ? " · " + esc(dateLabel(date)) : ""}</div><h2>Week ${w + 1} · ${esc(day.name || "Workout")}</h2></div><button class="btn small ghost" data-act="modal-close">Done</button></div>
    <p class="sub">What ${esc(c ? c.name : "the client")} will see, with weights worked out from their maxes. Change any line and it updates for <b>this day only</b> (week ${w + 1} of “${esc(p.name)}”). Changes save as you type.</p>
    ${day.note ? `<div class="cnote">${P.richText(day.note)}</div>` : ""}${day.warmup ? `<div class="cnote"><b>Warm-up:</b> ${P.richText(day.warmup)}</div>` : ""}
    <div class="sess">${rows || `<div class="empty">No exercises are programmed for this day in week ${w + 1}.${hidden ? " Open the list below to fill one in, or remove this workout from the calendar." : ""}</div>`}</div>
    <datalist id="bandlist">${(db.bands || []).map((x) => `<option value="${esc(x)}">`).join("")}</datalist>
    ${hidden ? `<details class="sess-more" id="sess-more" ${UI.sessAll ? "open" : ""}><summary>${hidden} other exercise${hidden === 1 ? "" : "s"} in “${esc(day.name || "this day")}” that ${hidden === 1 ? "isn’t" : "aren’t"} programmed for week ${w + 1}</summary><div class="sess">${others}</div></details>` : ""}
    ${day.cooldown ? `<div class="cnote"><b>Cool-down:</b> ${P.richText(day.cooldown)}</div>` : ""}
    <div class="row sess-foot"><label class="f">Date<input class="in" type="date" id="mv-date" value="${date || ""}" data-drag="${esc(drag)}"></label><button class="btn" data-act="mv-save">Move to this date</button><button class="btn danger" data-act="mv-off">Remove from calendar</button><span class="grow"></span><a class="btn small ghost" href="#program-${p.id}" data-act="sess-prog" data-d="${p.days.indexOf(day)}" data-w="${w}" style="text-decoration:none">Open the whole program</a></div>`;
}
// Open the client app as this client sees it: the program their app would pick, their maxes and logged workouts.
const appProgram = (cid) => P.pickProgram(programsOf(cid), todayISO()); // the program the client's app shows
function previewApp(cid) {
  const c = client(cid), today = todayISO(), progs = programsOf(cid);
  const pick = appProgram(cid);
  const maxes = {}; for (const [ex, m] of Object.entries(c.maxes || {})) { const o = {}; for (const k of ["rm5", "rm1", "target"]) if (m[k] > 0) o[k] = +m[k]; maxes[ex] = o; }
  const asApp = (pr) => { const used = new Set(pr.days.flatMap((d) => d.blocks.flatMap((b) => [b.ex, ...Object.values(b.exw || {})]))), alts = Object.fromEntries([...used].filter((id) => ((db.alts || {})[id] || []).length).map((id) => [id, db.alts[id]])); for (const xs of Object.values(alts)) for (const x of xs) used.add(x); const o = { ...clone(pr), alts, _at: pr._at, warmupDefault: db.warmupDefault, bands: db.bands, exercises: Object.fromEntries(Object.entries(db.custom).filter(([id]) => used.has(id))), maxes, sample: false, cloud: true }; delete o.clientId; delete o.template; return o; };
  const program = pick ? asApp(pick) : null, programs = progs.map(asApp); // the app lists every program; this one opens first
  const workouts = logsOf(cid).map((l) => { const w = { ...l }; delete w.clientId; return w; });
  try { localStorage.setItem("ppc1.preview", JSON.stringify({ name: c.name, units: "lb", program, programs, workouts })); } catch { toast("Couldn’t open the preview in this browser."); return; }
  const win = window.open(new URL("../app/?preview=1#workout", location.href).href, "_blank");
  if (!win) toast("Your browser blocked the new tab. Allow pop-ups for this site and try again.");
  else if (!pick) toast(`${c.name} has no program yet, so their app shows the sample program.`);
}
function fixDatedStart(pr) { const ds = Object.values(pr.moves || {}).filter((v) => /^\d{4}-\d{2}-\d{2}$/.test(v)).sort(); if (ds.length) pr.startDate = ds[0]; }
// Take one session off a client's calendar (and out of their app). Logged workouts are never touched.
function removeSession(drag) {
  const [pid, ws, did] = String(drag || "").split("|"), w = +ws, pr = db.programs.find((x) => x.id === pid);
  const dd = pr && pr.days.find((x) => x.id === did); if (!dd) return;
  undoSnap = clone(pr); pr.moves = { ...(pr.moves || {}) };
  const key = P.moveKey(w, dd); if (pr.schedule === "dated") delete pr.moves[key]; else pr.moves[key] = "off";
  if (!Object.keys(pr.moves).length) delete pr.moves;
  if (pr.schedule === "dated") fixDatedStart(pr);
  save(); route();
  toast(`Removed ${dd.name} (week ${w + 1}) from the calendar.`, { act: "undo", label: "Undo" });
}

/* ---- Add workouts to a client's calendar (pick a program, tick workouts, pick days) ---- */
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const hasWorkout = (p, w, day) => P.dayActive(day, w);
/* ---- Assign program: pick workouts from a program grid, choose how they fall on the client's calendar, check the whole
   calendar, then assign. Always makes a new client copy (so a program can be repeated); the source never changes. ---- */
const nextMonday = () => { const n = new Date(); n.setDate(n.getDate() + ((8 - n.getDay()) % 7 || 7)); return iso(n); };
const activeKeys = (p) => { const out = []; for (let w = 0; w < p.weeks; w++) for (const d of p.days) if (hasWorkout(p, w, d)) out.push(w + ":" + d.id); return out; };
function asgDefaults(A, p) {
  const set = p.days.map((d) => d.weekday).filter((x) => x != null), used = p.days.filter((d) => activeKeys(p).some((k) => k.endsWith(":" + d.id)));
  const spread = P.spreadWeekdays(used.length || p.days.length);
  A.wds = set.length ? [...new Set(set)] : spread.slice();
  A.dayWd = {}; let i = 0; for (const d of p.days) A.dayWd[d.id] = d.weekday != null ? d.weekday : spread[Math.min(i++, spread.length - 1)];
  A.adj = [];
}
function asgOpen({ cid, src, keys, start } = {}) {
  const pick = !cid; if (!cid) { if (!db.clients.length) { toast("Add a client first."); return; } cid = db.clients[0].id; }
  const tpls = db.programs.filter((p) => p.template), own = programsOf(cid);
  const p = (src && prog(src)) || tpls[0] || own[own.length - 1]; if (!p) { toast("Make or import a program first."); return; }
  const A = { cid, pick, src: p.id, sel: new Set(keys || []), anchor: null, start: start || nextMonday(), mode: "days", weekBreak: true, cascade: false };
  asgDefaults(A, p); UI.asg = A;
  openModal(`<div id="asg">${asgHTML()}</div>`, "xl");
}
function asgItems() {
  const A = UI.asg, p = prog(A.src); if (!p) return [];
  return activeKeys(p).filter((k) => A.sel.has(k)).map((k) => { const [w, did] = k.split(":"); return { k, w: +w, did, day: p.days.find((d) => d.id === did) }; });
}
const asgPlan = () => { const A = UI.asg; return P.assignDates({ items: asgItems(), start: A.start, mode: A.mode, wds: A.wds, dayWd: A.dayWd, weekBreak: A.weekBreak, adj: A.adj }); };
// What's already on the client's calendar, by date (scheduled workouts and logged ones).
function asgExisting(cid) {
  const m = {}, add = (d, x) => { (m[d] = m[d] || []).push(x); };
  for (const s of scheduledFor(cid)) add(s.date, { name: s.day.name, p: s.p.name });
  for (const l of logsOf(cid)) add(l.date.slice(0, 10), { name: l.name || "Workout", logged: true });
  return m;
}
function asgWarnings(plan, existing) {
  const today = todayISO(), byDate = {}, out = [];
  for (const x of plan) if (x.date) (byDate[x.date] = byDate[x.date] || []).push(x);
  for (const [d, xs] of Object.entries(byDate)) {
    const ex = existing[d] || [], why = [];
    if (xs.length > 1) why.push(`${xs.length} new workouts`);
    if (ex.some((e) => e.logged)) why.push("already trained that day");
    else if (ex.length) why.push(`already has ${ex.map((e) => e.name).join(", ")}`);
    if (d < today) why.push("in the past");
    if (why.length) out.push({ date: d, why: why.join(" · ") });
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : 1));
}
const wdShort = (i) => P.WEEKDAYS[i].slice(0, 3);
function asgGridHTML(p) {
  const A = UI.asg, cols = p.days.filter((d) => activeKeys(p).some((k) => k.endsWith(":" + d.id)));
  const rows = []; for (let w = 0; w < p.weeks; w++) {
    const ks = cols.filter((d) => hasWorkout(p, w, d)).map((d) => w + ":" + d.id); if (!ks.length) continue;
    const all = ks.every((k) => A.sel.has(k));
    rows.push(`<tr><th><button class="asg-wk${all ? " on" : ""}" data-act="asg-week" data-w="${w}" aria-pressed="${all}" title="Select all of week ${w + 1}">Week ${w + 1}</button></th>${cols.map((d) => {
      const k = w + ":" + d.id; if (!hasWorkout(p, w, d)) return `<td class="asg-off">–</td>`;
      const names = (d.blocks || []).filter((b) => P.dayActive({ blocks: [b] }, w)).map((b) => exMeta(b.ex).name);
      return `<td><button class="asg-cell${A.sel.has(k) ? " on" : ""}" data-act="asg-cell" data-k="${k}" role="checkbox" aria-checked="${A.sel.has(k)}" title="${esc(names.join(", "))}"><b>${esc(d.name || "Workout")}</b><span class="sub">${esc(names.slice(0, 2).join(", "))}${names.length > 2 ? ` +${names.length - 2}` : ""}</span></button></td>`;
    }).join("")}</tr>`);
  }
  return `<table><thead><tr><th></th>${cols.map((d) => `<th><button class="asg-col" data-act="asg-col" data-d="${d.id}" title="Select ${esc(d.name)} in every week">${esc(d.name || "Workout")}</button></th>`).join("")}</tr></thead><tbody>${rows.join("") || `<tr><td class="empty">This program has no workouts yet.</td></tr>`}</tbody></table>`;
}
function asgCalHTML(plan, existing, warn) {
  const A = UI.asg, dated = plan.filter((x) => x.date); if (!dated.length) return `<div class="empty">Pick workouts on the left${A.mode === "days" && !A.wds.length ? " and at least one training day" : ""} to see them on ${esc(client(A.cid).name)}’s calendar.</div>`;
  const ds = dated.map((x) => x.date).sort(), first = ds[0], last = ds[ds.length - 1], bad = new Set(warn.map((x) => x.date)), today = todayISO();
  const train = new Set(A.mode === "days" ? A.wds : []), byDate = {};
  for (const x of dated) (byDate[x.date] = byDate[x.date] || []).push(x);
  const months = []; let y = +first.slice(0, 4), m = +first.slice(5, 7) - 1;
  while (y < +last.slice(0, 4) || (y === +last.slice(0, 4) && m <= +last.slice(5, 7) - 1)) {
    const f = new Date(y, m, 1), st = new Date(f); st.setDate(1 - ((f.getDay() + 6) % 7)); const cells = [];
    for (let i = 0; i < 42; i++) {
      const d = new Date(st); d.setDate(st.getDate() + i); const k = iso(d), inM = d.getMonth() === m; if (i >= 35 && !inM) break;
      if (!inM) { cells.push(`<div class="acell out"></div>`); continue; }
      const span = k >= first && k <= last;
      cells.push(`<div class="acell${span && train.has(d.getDay()) ? " train" : ""}${bad.has(k) ? " warn" : ""}${k === today ? " today" : ""}" data-date="${k}"><span class="an">${d.getDate()}</span>
        ${(existing[k] || []).map((e) => `<div class="aex${e.logged ? " logged" : ""}" title="${esc(e.p ? e.p + ": " : "")}${esc(e.name)}${e.logged ? " (logged)" : ""}">${esc(e.name)}</div>`).join("")}
        ${(byDate[k] || []).map((x) => `<div class="aw" draggable="true" data-adrag="${x.k}" title="Drag to another day"><b>W${x.w + 1} · ${esc(x.day.name || "Workout")}</b><span class="anudge"><button data-act="asg-nudge" data-k="${x.k}" data-d="-1" aria-label="W${x.w + 1} ${esc(x.day.name)} a day earlier">‹</button><button data-act="asg-nudge" data-k="${x.k}" data-d="1" aria-label="W${x.w + 1} ${esc(x.day.name)} a day later">›</button></span></div>`).join("")}</div>`);
    }
    months.push(`<div class="amonth"><h3>${f.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</h3><div class="acal">${["M", "T", "W", "T", "F", "S", "S"].map((x) => `<div class="adow">${x}</div>`).join("")}${cells.join("")}</div></div>`);
    if (++m > 11) { m = 0; y++; }
  }
  return months.join("");
}
function asgHTML() {
  const A = UI.asg, c = client(A.cid), p = prog(A.src), own = programsOf(A.cid), tpls = db.programs.filter((x) => x.template);
  const plan = asgPlan(), dated = plan.filter((x) => x.date), existing = asgExisting(A.cid), warn = asgWarnings(plan, existing);
  const ds = dated.map((x) => x.date).sort(), n = plan.length, total = activeKeys(p).length;
  const cols = p.days.filter((d) => activeKeys(p).some((k) => k.endsWith(":" + d.id)));
  const pattern = A.mode === "days"
    ? `<div class="asg-wds" role="group" aria-label="Training days">${[1, 2, 3, 4, 5, 6, 0].map((i) => `<button class="btn small${A.wds.includes(i) ? " on" : ""}" data-act="asg-wd" data-i="${i}" aria-pressed="${A.wds.includes(i)}">${wdShort(i)}</button>`).join("")}</div>
       <label class="asg-chk"><input type="checkbox" id="asg-break" ${A.weekBreak ? "checked" : ""}> Each program week starts a new calendar week</label>`
    : `<div class="asg-daywd">${cols.map((d) => `<label>${esc(d.name || "Workout")}<select class="in" data-asgwd="${d.id}">${[1, 2, 3, 4, 5, 6, 0].map((i) => `<option value="${i}" ${A.dayWd[d.id] === i ? "selected" : ""}>${wdShort(i)}</option>`).join("")}</select></label>`).join("")}</div>`;
  const same = (cols.some((d, i) => cols.some((e, j) => j > i && A.dayWd[d.id] === A.dayWd[e.id])));
  return `<div class="asg-top">
      <div class="grow"><div class="eyebrow">Assign program</div><h2>${A.pick ? `<select class="in asg-client" id="asg-client" aria-label="Client">${db.clients.map((x) => `<option value="${x.id}" ${x.id === A.cid ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select>` : esc(c.name)}</h2></div>
      <button class="btn small ghost" data-act="modal-close">Close</button></div>
    <div class="asg-controls">
      <div class="f asg-prog"><label for="asg-q">Program</label><input class="in" id="asg-q" type="search" autocomplete="off" spellcheck="false" placeholder="Type to search programs" value="${esc(p.name)}" role="combobox" aria-expanded="false" aria-controls="asg-res"><div class="asg-res" id="asg-res" role="listbox" hidden></div></div>
      <label class="f">First workout on or after<input class="in" type="date" id="asg-start" value="${esc(A.start)}"></label>
      <div class="f"><span>Schedule</span><div class="seg" role="group" aria-label="How to schedule"><button class="btn small${A.mode === "days" ? " on" : ""}" data-act="asg-mode" data-m="days" aria-pressed="${A.mode === "days"}">Client’s training days</button><button class="btn small${A.mode === "spacing" ? " on" : ""}" data-act="asg-mode" data-m="spacing" aria-pressed="${A.mode === "spacing"}">Keep program spacing</button></div></div>
      <div class="f asg-pattern"><span>${A.mode === "days" ? "Trains on" : "Each program day falls on"}</span>${pattern}</div>
    </div>
    <p class="sub asg-help">${A.mode === "days" ? "Workouts go on these days in program order, so rest days come from the gaps between them. Weeks you don’t pick are skipped." : `Program week 1 starts the week of the first workout; later weeks keep their place, so weeks you don’t pick stay as gaps.${same ? " <b>Two days share a weekday.</b>" : ""}`}</p>
    <div class="asg-body">
      <div class="asg-left"><div class="row"><b class="grow">${n} of ${total} workouts</b><button class="btn small" data-act="asg-all">All</button><button class="btn small ghost" data-act="asg-none" ${n ? "" : "disabled"}>Clear</button></div>
        <p class="sub">Click workouts, a week, or a day name. Shift-click selects a range.</p>
        <div class="asg-grid">${asgGridHTML(p)}</div></div>
      <div class="asg-right"><div class="row"><b class="grow">${esc(c.name)}’s calendar</b><span class="sub"><span class="aw key">New</span> <span class="aex key">Already there</span></span></div>
        <div class="row asg-adj"><label class="asg-chk"><input type="checkbox" id="asg-cascade" ${A.cascade ? "checked" : ""}> Moving one moves all later ones too</label>${A.adj.length ? `<span class="grow"></span><span class="sub">${A.adj.length} change${A.adj.length === 1 ? "" : "s"} by hand</span><button class="btn small ghost" data-act="asg-reset">Undo changes</button>` : ""}</div>
        <div class="asg-cal">${asgCalHTML(plan, existing, warn)}</div></div>
    </div>
    <div class="asg-foot">
      <div class="grow">${dated.length ? `<b>${dated.length} workout${dated.length === 1 ? "" : "s"}</b> · ${esc(dateLabel(ds[0]))} – ${esc(dateLabel(ds[ds.length - 1]))}` : `<b>Nothing picked yet</b>`}
        ${warn.length ? `<details class="asg-warn"><summary>⚠ ${warn.length} day${warn.length === 1 ? "" : "s"} to check</summary>${warn.map((x) => `<div>${esc(dateLabel(x.date))}: ${esc(x.why)}</div>`).join("")}</details>` : ""}
        <div class="sub">Makes a new copy of “${esc(p.name)}” for ${esc(c.name)} with every prescription and note. “${esc(p.name)}” itself doesn’t change.</div></div>
      <button class="btn primary" data-act="asg-yes" ${dated.length && dated.length === n ? "" : "disabled"}>Assign ${dated.length || ""} workout${dated.length === 1 ? "" : "s"}</button>
    </div>`;
}
// Program search boxes (type to find a program): every typed word must be in the name. Each box is set up here by its
// input's id: the groups it lists, the name shown when it isn't being typed in, and what picking one does.
const PS = {
  "asg-q": { groups: () => [["Saved programs", db.programs.filter((x) => x.template)], [`${client(UI.asg.cid).name}’s programs`, programsOf(UI.asg.cid)]], current: () => (prog(UI.asg.src) || {}).name || "", pick: (id) => asgPick(id), on: () => !!UI.asg },
  "tpl-q": { groups: () => [["Saved programs", db.programs.filter((x) => x.template)]], current: () => "", on: () => true,
    pick: (id, el) => { const src = prog(id), cid = el.dataset.c; if (!src || !cid) return; const np = clone(src); np.id = pid(); np.clientId = cid; np.template = false; np.coach = me().name; delete np._at; db.programs.push(np); save(); UI.day = 0; location.hash = "#program-" + np.id; toast("Copied. Set the start date and adjust anything for this client."); } },
};
const psState = {};
function psResults(qid, q) {
  const words = String(q || "").toLowerCase().split(/\s+/).filter(Boolean), hit = (x) => words.every((w) => (x.name || "").toLowerCase().includes(w));
  const groups = PS[qid].groups().map(([h, xs]) => [h, xs.filter(hit)]).filter((g) => g[1].length);
  const ids = groups.flatMap((g) => g[1].map((x) => x.id)); psState[qid] = { hi: 0 };
  return groups.map(([h, xs]) => `<div class="asg-rh">${esc(h)}</div>${xs.map((x) => `<button type="button" class="asg-ri${x.id === ids[0] ? " hi" : ""}" data-act="ps-pick" data-q="${qid}" data-id="${x.id}" role="option"><b>${esc(x.name)}</b><span class="sub">${x.weeks} wk · ${x.days.length} day${x.days.length === 1 ? "" : "s"}</span></button>`).join("")}`).join("") || `<div class="asg-rh">No program matches “${esc(q)}”</div>`;
}
const psRes = (i) => i && i.parentElement.querySelector(".asg-res");
function psShow(i) { const r = psRes(i); if (!r) return; r.innerHTML = psResults(i.id, i.value === PS[i.id].current() ? "" : i.value); r.hidden = false; i.setAttribute("aria-expanded", "true"); }
function psHide(i) { const r = psRes(i); if (r) r.hidden = true; if (i) { i.setAttribute("aria-expanded", "false"); if (document.activeElement !== i) i.value = PS[i.id].current(); } }
const psBox = (t) => t && t.id && PS[t.id] && PS[t.id].on() ? t : null;
document.addEventListener("focusin", (ev) => { const i = psBox(ev.target); if (i) { i.select(); psShow(i); } });
document.addEventListener("focusout", (ev) => { const i = psBox(ev.target); if (i) setTimeout(() => { if (document.activeElement !== i) psHide(i); }, 150); });
document.addEventListener("mousedown", (ev) => { if (ev.target.closest && ev.target.closest(".asg-res")) ev.preventDefault(); }); // keep the search box focused while picking
document.addEventListener("input", (ev) => { const i = psBox(ev.target); if (i) psShow(i); });
document.addEventListener("keydown", (ev) => {
  const i = psBox(ev.target); if (!i) return;
  const r = psRes(i), items = r ? [...r.querySelectorAll(".asg-ri")] : [], st = psState[i.id] || (psState[i.id] = { hi: 0 });
  if (ev.key === "Escape") { ev.stopImmediatePropagation(); ev.preventDefault(); i.value = PS[i.id].current(); i.blur(); psHide(i); return; }
  if (ev.key === "ArrowDown" || ev.key === "ArrowUp") { ev.preventDefault(); if (r.hidden) psShow(i); const its = [...r.querySelectorAll(".asg-ri")]; if (!its.length) return; st.hi = (st.hi + (ev.key === "ArrowDown" ? 1 : -1) + its.length) % its.length; its.forEach((x, k) => x.classList.toggle("hi", k === st.hi)); its[st.hi].scrollIntoView({ block: "nearest" }); return; }
  if (ev.key === "Enter") { ev.preventDefault(); const id = items[st.hi] && items[st.hi].dataset.id; if (id) PS[i.id].pick(id, i); }
}, true);
function asgPick(id) { const A = UI.asg; if (!prog(id)) return; if (id !== A.src) { A.src = id; A.sel = new Set(); A.anchor = null; asgDefaults(A, prog(id)); } asgRedraw(); }
function asgRedraw() { const el = $("#asg"); if (el) keepScroll(() => { el.innerHTML = asgHTML(); }); }
let asgUndoId = null;
function asgApply() {
  const A = UI.asg, src = prog(A.src), plan = asgPlan(); if (!src || !plan.length || plan.some((x) => !x.date)) return;
  const t = clone(src); delete t._at; t.id = pid(); t.clientId = A.cid; t.template = false; t.from = src.template ? src.id : src.from || src.id; t.coach = me().name;
  const names = new Set(programsOf(A.cid).map((x) => x.name)); let nm = src.name, i = 2; while (names.has(nm)) nm = `${src.name} (${i++})`; t.name = nm;
  t.schedule = "dated"; t.moves = Object.fromEntries(plan.map((x) => [x.k, x.date])); fixDatedStart(t);
  db.programs.push(t); save(); asgUndoId = t.id;
  closeModal(); UI.asg = null; UI.clientTab = "calendar"; UI.calMonth = t.startDate.slice(0, 7);
  if (location.hash !== "#client-" + A.cid) location.hash = "#client-" + A.cid; else route();
  toast(`Assigned ${plan.length} workout${plan.length === 1 ? "" : "s"} to ${client(A.cid).name} as “${nm}”.`, { act: "asg-undo", label: "Undo" });
}
function asgSelect(k, shift) {
  const A = UI.asg, all = activeKeys(prog(A.src));
  if (shift && A.anchor && all.includes(A.anchor)) { const [i, j] = [all.indexOf(A.anchor), all.indexOf(k)].sort((a, b) => a - b), on = A.sel.has(A.anchor); for (const x of all.slice(i, j + 1)) on ? A.sel.add(x) : A.sel.delete(x); }
  else if (A.sel.has(k)) A.sel.delete(k); else A.sel.add(k);
  A.anchor = k;
}
function asgToggle(keys) { const A = UI.asg, on = !keys.every((k) => A.sel.has(k)); for (const k of keys) on ? A.sel.add(k) : A.sel.delete(k); }
function asgNudge(k, days) {
  const A = UI.asg, last = A.adj[A.adj.length - 1];
  if (last && last.k === k && last.after === A.cascade) { last.days += days; if (!last.days) A.adj.pop(); } else A.adj.push({ k, days, after: A.cascade });
}
// QA-027 interim fix: redrawing the list kept jumping it back to the top. Scroll positions are kept now.
function keepScroll(fn) {
  const boxes = [...document.querySelectorAll(".modal, .cp-grid, .asg-grid, .asg-cal, .mgw-list")].map((el) => [el.className, el.scrollTop, el.scrollLeft]), y = window.scrollY;
  fn();
  for (const [cls, top, left] of boxes) { const el = document.querySelector("." + cls.split(" ")[0]); if (el) { el.scrollTop = top; el.scrollLeft = left; } }
  window.scrollTo(window.scrollX, y);
}
/* ---- QA-027: copy workouts from a saved program, paste them on a client's calendar, move several at once ---- */
// The copied workouts (program + "week:day" keys in program order) stay until something else is copied, even across pages.
const CLIP_KEY = "ppc.clip";
const getClip = () => { try { const c = JSON.parse(localStorage.getItem(CLIP_KEY)); return c && prog(c.src) ? c : null; } catch { return null; } };
const setClip = (c) => { try { if (c) localStorage.setItem(CLIP_KEY, JSON.stringify(c)); else localStorage.removeItem(CLIP_KEY); } catch {} };
function copyOpen(srcId) { UI.copy = { src: srcId, sel: new Set() }; openModal(`<div id="copy">${copyHTML()}</div>`); }
function copyHTML() {
  const C = UI.copy, p = prog(C.src); if (!p) return "";
  const cols = p.days, cell = (w, day) => {
    const k = w + ":" + day.id; if (!hasWorkout(p, w, day)) return `<td class="cp-off" aria-label="No workout">–</td>`;
    const names = (day.blocks || []).filter((b) => P.dayActive({ blocks: [b] }, w)).map((b) => exMeta(b.ex).name);
    return `<td><label class="cp-cell${C.sel.has(k) ? " on" : ""}"><input type="checkbox" data-act="cp-day" data-k="${k}" ${C.sel.has(k) ? "checked" : ""}><b>${esc(day.name)}</b><span class="sub">${esc(names.slice(0, 3).join(", "))}${names.length > 3 ? ` +${names.length - 3}` : ""}</span></label></td>`;
  };
  const rows = Array.from({ length: p.weeks }, (_, w) => `<tr><th><label class="cp-wk"><input type="checkbox" data-act="cp-week" data-w="${w}" ${cols.every((d) => !hasWorkout(p, w, d) || C.sel.has(w + ":" + d.id)) && cols.some((d) => hasWorkout(p, w, d)) ? "checked" : ""}> Week ${w + 1}</label></th>${cols.map((d) => cell(w, d)).join("")}</tr>`).join("");
  return `<div class="row"><div class="grow"><div class="eyebrow">Copy workouts</div><h2>${esc(p.name)}</h2></div><button class="btn small ghost" data-act="modal-close">Close</button></div>
    <p class="sub">Tick any workouts, from any weeks. Then open a client’s calendar and paste them where you want them. “${esc(p.name)}” itself doesn’t change.</p>
    <div class="cp-grid"><table><thead><tr><th></th>${cols.map((d) => `<th>${esc(d.name)}${d.weekday != null ? `<span class="sub">${P.WEEKDAYS[d.weekday].slice(0, 3)}</span>` : ""}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table></div>
    <div class="row"><button class="btn small ghost" data-act="cp-clear" ${C.sel.size ? "" : "disabled"}>Clear</button><span class="grow"></span><button class="btn primary" data-act="cp-copy" ${C.sel.size ? "" : "disabled"}>Copy ${C.sel.size || ""} selected</button></div>`;
}
function copyRedraw() { const el = $("#copy"); if (el) keepScroll(() => { el.innerHTML = copyHTML(); }); }
const orderedKeys = (p, sel) => { const out = []; for (let w = 0; w < p.weeks; w++) for (const d of p.days) if (sel.has(w + ":" + d.id)) out.push(w + ":" + d.id); return out; };
const addDays = (isoDate, n) => { const d = new Date(isoDate + "T12:00:00"); d.setDate(d.getDate() + n); return iso(d); };
// Move: select scheduled (not yet logged) workouts on the calendar and shift them together, keeping their spacing.
function moveOpen(cid) {
  const keys = [...(UI.calSel || [])], sched = scheduledFor(cid), rows = keys.map((k) => { const [pid, ws, did] = k.split("|"), s = sched.find((x) => x.p.id === pid && x.w === +ws && x.day.id === did); return s ? { k, from: s.date, name: `${s.day.name} · week ${s.w + 1}` } : null; }).filter(Boolean).sort((a, b) => (a.from < b.from ? -1 : 1));
  if (!rows.length) { toast("Tick the workouts to move first."); return; }
  UI.move = { cid, rows, start: rows[0].from };
  openModal(`<div id="mvm">${moveHTML()}</div>`);
}
function moveHTML() {
  const M = UI.move, d0 = M.rows[0].from, shift = Math.round((Date.parse(M.start + "T12:00:00") - Date.parse(d0 + "T12:00:00")) / 864e5);
  return `<div class="row"><div class="grow"><div class="eyebrow">Move ${M.rows.length} workout${M.rows.length === 1 ? "" : "s"}</div><h2>${esc(client(M.cid).name)}</h2></div><button class="btn small ghost" data-act="modal-close">Cancel</button></div>
    <label class="f">New date for the first one<input class="in" type="date" id="mv-start" value="${M.start}"></label>
    <p class="sub">The rest keep their spacing${shift ? ` (each moves ${Math.abs(shift)} day${Math.abs(shift) === 1 ? "" : "s"} ${shift > 0 ? "later" : "earlier"})` : ""}. They’re moved, not copied, and nothing logged changes.</p>
    <div class="pv-list">${M.rows.map((r) => `<div class="pv-row"><span class="grow">${esc(r.name)}</span><span class="sub">${esc(dateLabel(r.from + "T12:00:00"))}</span><span aria-hidden="true">→</span><b>${esc(dateLabel(addDays(r.from, shift) + "T12:00:00"))}</b></div>`).join("")}</div>
    <div class="row"><span class="grow"></span><button class="btn primary" data-act="move-yes" ${shift ? "" : "disabled"}>Move ${M.rows.length} workout${M.rows.length === 1 ? "" : "s"}</button></div>`;
}
let undoMany = null;
function moveApply() {
  const M = UI.move, shift = Math.round((Date.parse(M.start + "T12:00:00") - Date.parse(M.rows[0].from + "T12:00:00")) / 864e5); if (!shift) return;
  const touched = new Map();
  for (const r of M.rows) {
    const [pid, ws, did] = r.k.split("|"), w = +ws, pr = db.programs.find((x) => x.id === pid), dd = pr && pr.days.find((x) => x.id === did); if (!dd) continue;
    if (!touched.has(pid)) touched.set(pid, clone(pr));
    pr.moves = { ...(pr.moves || {}) }; const key = P.moveKey(w, dd), usual = P.dayDate(pr, w, dd), to = addDays(r.from, shift);
    if (pr.schedule !== "dated" && to === usual) delete pr.moves[key]; else pr.moves[key] = to;
    if (!Object.keys(pr.moves).length) delete pr.moves;
  }
  for (const pid of touched.keys()) { const pr = db.programs.find((x) => x.id === pid); if (pr.schedule === "dated") fixDatedStart(pr); }
  undoMany = [...touched.values()]; save();
  closeModal(); UI.move = null; UI.calSel = new Set(); UI.calSelMode = false; UI.calMonth = addDays(M.rows[0].from, shift).slice(0, 7); route();
  toast(`Moved ${M.rows.length} workout${M.rows.length === 1 ? "" : "s"}.`, { act: "undo-many", label: "Undo" });
}
document.addEventListener("input", (ev) => {
  if (ev.target.id === "mgw-q" && UI.mgw) { UI.mgw.q = ev.target.value; mgwRedraw(); return; }
  if (ev.target.id === "mv-start" && UI.move && /^\d{4}-\d{2}-\d{2}$/.test(ev.target.value)) { UI.move.start = ev.target.value; const el = $("#mvm"); if (el) keepScroll(() => { el.innerHTML = moveHTML(); }); return; }
});
document.addEventListener("input", (ev) => {
  if (ev.target.id && ev.target.id.startsWith("wc-") && UI.cmtOpen) MS.drafts["w:" + UI.cmtOpen] = ev.target.value;
  if (ev.target.id === "tpl-q") { UI.tplQ = ev.target.value; filterTemplates(); }
  else if (ev.target.id === "c-q") { UI.cQ = ev.target.value; filterClients(); }
});
document.addEventListener("change", (ev) => { if (ev.target.id === "cf-coach") { UI.cCoach = ev.target.value; filterClients(); } });
document.addEventListener("toggle", (ev) => { const hk = ev.target && ev.target.dataset && ev.target.dataset.hk; if (hk) { if (ev.target.open) histOpen.add(hk); else histOpen.delete(hk); } }, true);
document.addEventListener("toggle", (ev) => { if (ev.target && ev.target.id === "mg-panel") UI.mgOpen = ev.target.open; }, true);
document.addEventListener("toggle", (ev) => { if (ev.target && ev.target.id === "sess-more") UI.sessAll = ev.target.open; }, true); // keep "other exercises" open or shut between workouts
// Drag and drop on the client calendar.
let dragKey = null;
document.addEventListener("dragstart", (ev) => { const el = ev.target.closest && ev.target.closest("[data-drag]"); if (!el) return; dragKey = el.dataset.drag; ev.dataTransfer.effectAllowed = "move"; try { ev.dataTransfer.setData("text/plain", dragKey); } catch {} el.classList.add("dragging"); });
document.addEventListener("dragend", () => { dragKey = null; document.querySelectorAll(".dragging,.drop-on").forEach((x) => x.classList.remove("dragging", "drop-on")); });
document.addEventListener("dragover", (ev) => { if (!dragKey) return; const cell = ev.target.closest && ev.target.closest(".cday[data-date]"); if (!cell) return; ev.preventDefault(); ev.dataTransfer.dropEffect = "move";
  document.querySelectorAll(".drop-on").forEach((x) => x !== cell && x.classList.remove("drop-on")); cell.classList.add("drop-on"); });
document.addEventListener("drop", (ev) => { if (!dragKey) return; const cell = ev.target.closest && ev.target.closest(".cday[data-date]"); if (!cell) return; ev.preventDefault(); const k = dragKey; dragKey = null; moveSession(k, cell.dataset.date); });
// Assign workspace: drag a new workout to another day in the preview (only that one moves, or all later ones too).
let asgDrag = null;
document.addEventListener("dragstart", (ev) => { const el = ev.target.closest && ev.target.closest("[data-adrag]"); if (!el || !UI.asg) return; asgDrag = { k: el.dataset.adrag, from: el.closest(".acell").dataset.date }; try { ev.dataTransfer.setData("text/plain", asgDrag.k); } catch {} ev.dataTransfer.effectAllowed = "move"; });
document.addEventListener("dragover", (ev) => { if (!asgDrag) return; const cell = ev.target.closest && ev.target.closest(".acell[data-date]"); if (!cell) return; ev.preventDefault();
  document.querySelectorAll(".acell.drop-on").forEach((x) => x !== cell && x.classList.remove("drop-on")); cell.classList.add("drop-on"); });
document.addEventListener("drop", (ev) => { if (!asgDrag) return; const cell = ev.target.closest && ev.target.closest(".acell[data-date]"); const d = asgDrag; asgDrag = null; if (!cell || !UI.asg) return; ev.preventDefault();
  const n = Math.round((Date.parse(cell.dataset.date + "T12:00:00Z") - Date.parse(d.from + "T12:00:00Z")) / 864e5); if (n) { asgNudge(d.k, n); asgRedraw(); } });
document.addEventListener("dragend", () => { asgDrag = null; document.querySelectorAll(".acell.drop-on").forEach((x) => x.classList.remove("drop-on")); });
document.addEventListener("click", (ev) => {
  const t = ev.target.closest("[data-act]"); if (!t) return;
  const a = t.dataset.act;
  if (a === "modal-bg" && (ev.target !== t || UI.asg)) return; // the assign workspace only closes with its Close button or Esc
  const p = cur() ? prog(cur()) : null, day = p ? p.days[UI.day] : null;
  switch (a) {
    case "cal-view": try { localStorage.setItem("ppc.calView", t.dataset.v); } catch {} route(); break;
    case "wc-open": UI.cmtOpen = t.dataset.l; keepScroll(() => route()); setTimeout(() => { const ta = document.getElementById("wc-" + t.dataset.l); if (ta) ta.focus(); }, 0); break;
    case "wc-cancel": UI.cmtOpen = null; keepScroll(() => route()); break;
    case "wc-send": sendWorkoutComment(t.dataset.l); break;
    case "invite-open": UI.invite = t.dataset.c; route(); setTimeout(() => $("#inv-email")?.focus(), 0); break;
    case "invite-close": UI.invite = null; route(); break;
    case "client-new": UI.confirm = "client-new"; route(); setTimeout(() => $("#nc-name")?.focus(), 0); break;
    case "open-conv": UI.clientTab = "messages"; if (location.hash === "#client-" + t.dataset.c) route(); break;
    case "cm-send": sendCoachMessage(t.dataset.c); break;
    case "copy-link": navigator.clipboard.writeText(appLink()).then(() => toast("Link copied."), () => toast(appLink())); break;
    case "signout": Cloud.signOut().then(() => location.reload()); break;
    case "reload": location.reload(); break;
    case "cancel": UI.confirm = null; route(); break;
    case "reset-sample": db = seed(); save(); UI.confirm = null; renderTop(); route(); toast("Sample data reset."); break;
    case "prog-new": { const np = newProgram(t.dataset.c); UI.day = 0; location.hash = "#program-" + np.id; break; }
    case "prog-dup": UI.confirm = "dup:" + t.dataset.id; route(); break;
    case "preview-app": previewApp(t.dataset.c); break;
    case "an-new": AN.edit = {}; drawAnn(); $("#an-title")?.focus(); break;
    case "an-edit": AN.edit = { id: t.dataset.id }; AN.del = null; drawAnn(); break;
    case "an-cancel": AN.edit = null; drawAnn(); break;
    case "an-del": AN.del = t.dataset.id; drawAnn(); break;
    case "an-del-no": AN.del = null; drawAnn(); break;
    case "an-del-yes": Cloud.client().from("announcements").delete().eq("id", t.dataset.id).then((r) => { AN.del = null; if (r.error) toast("Not removed: " + Cloud.friendly(r.error)); else toast("Announcement removed."); loadAnn(); }); break;
    case "coach-rm": UI.confirm = "uncoach:" + t.dataset.e; loadCoachList(); break;
    case "coach-rm-no": UI.confirm = null; loadCoachList(); break;
    case "coach-rm-yes": coachListChange(t.dataset.e, false); break;
    case "coach-owner": coachOwner(t.dataset.e, t.dataset.v === "1"); break;
    case "show-archived": UI.showArchived = !UI.showArchived; route(); break;
    case "client-archive": UI.confirm = "archive:" + t.dataset.c; route(); break;
    case "client-archive-yes": case "client-unarchive": {
      if (db.cloud && db.noArchive) { toast("Archiving needs the database update first: run supabase/update-owners-archive.sql in Supabase’s SQL Editor."); UI.confirm = null; route(); break; }
      const c = client(t.dataset.c); c.archived = a === "client-archive-yes"; UI.confirm = null; save();
      if (c.archived) { UI.showArchived = false; location.hash = "#clients"; toast(`${c.name} archived. Find them under Archived on the Clients page.`); } else { UI.showArchived = false; route(); toast(`${c.name} is back in the Clients list.`); }
      break; }
    case "sched-open": asgOpen({ cid: t.dataset.c, src: t.dataset.src }); break;
    case "asg-cell": asgSelect(t.dataset.k, ev.shiftKey); asgRedraw(); break;
    case "asg-week": { const p2 = prog(UI.asg.src); asgToggle(activeKeys(p2).filter((k) => k.split(":")[0] === t.dataset.w)); asgRedraw(); break; }
    case "asg-col": { const p2 = prog(UI.asg.src); asgToggle(activeKeys(p2).filter((k) => k.split(":")[1] === t.dataset.d)); asgRedraw(); break; }
    case "asg-all": activeKeys(prog(UI.asg.src)).forEach((k) => UI.asg.sel.add(k)); asgRedraw(); break;
    case "asg-none": UI.asg.sel.clear(); asgRedraw(); break;
    case "asg-mode": UI.asg.mode = t.dataset.m; asgRedraw(); break;
    case "asg-wd": { const i = +t.dataset.i, w = UI.asg.wds; UI.asg.wds = w.includes(i) ? w.filter((x) => x !== i) : [...w, i]; asgRedraw(); break; }
    case "asg-nudge": asgNudge(t.dataset.k, +t.dataset.d); asgRedraw(); break;
    case "asg-reset": UI.asg.adj = []; asgRedraw(); break;
    case "asg-yes": asgApply(); break;
    case "ps-pick": { const i = document.getElementById(t.dataset.q); if (PS[t.dataset.q]) PS[t.dataset.q].pick(t.dataset.id, i); break; }
    case "asg-undo": { const i = db.programs.findIndex((x) => x.id === asgUndoId); if (i >= 0) { db.programs.splice(i, 1); save(); route(); } asgUndoId = null; $("#toast").hidden = true; break; }
    case "cp-open": copyOpen(t.dataset.src); break;
    case "cp-day": { const k = t.dataset.k; if (t.checked) UI.copy.sel.add(k); else UI.copy.sel.delete(k); copyRedraw(); break; }
    case "cp-week": { const w = +t.dataset.w, p2 = prog(UI.copy.src); for (const d of p2.days) if (hasWorkout(p2, w, d)) { const k = w + ":" + d.id; if (t.checked) UI.copy.sel.add(k); else UI.copy.sel.delete(k); } copyRedraw(); break; }
    case "cp-clear": UI.copy.sel.clear(); copyRedraw(); break;
    case "cp-copy": { const p2 = prog(UI.copy.src), keys = orderedKeys(p2, UI.copy.sel); setClip({ src: p2.id, keys }); closeModal(); UI.copy = null;
      toast(`Copied ${keys.length} workout${keys.length === 1 ? "" : "s"} from “${p2.name}”. Open a client’s calendar and press Paste on the day the first one should go.`); if (/^#client-/.test(location.hash)) route(); break; }
    case "clip-clear": setClip(null); route(); break;
    case "cal-paste": { const clip = getClip(); if (!clip) { toast("Copy some workouts from a saved program first."); break; } asgOpen({ cid: t.dataset.c, src: clip.src, keys: clip.keys, start: t.dataset.d }); break; }
    case "cal-select": UI.calSelMode = !UI.calSelMode; UI.calSel = new Set(); keepScroll(() => route()); break;
    case "cal-sel": { ev.preventDefault(); const k = t.dataset.k; UI.calSel = UI.calSel || new Set(); if (UI.calSel.has(k)) UI.calSel.delete(k); else UI.calSel.add(k); keepScroll(() => route()); break; }
    case "move-open": moveOpen(t.dataset.c); break;
    case "move-yes": moveApply(); break;
    case "undo-many": if (undoMany) { for (const snap of undoMany) { const i = db.programs.findIndex((x) => x.id === snap.id); if (i >= 0) db.programs[i] = snap; } undoMany = null; save(); route(); $("#toast").hidden = true; } break;
    case "ex-new": newExerciseModal(); break;
    case "ex-export": { // every exercise with where it came from and how many programs use it (for tidying the list)
      const uses = {}; for (const p of db.programs) for (const d of p.days || []) for (const b of d.blocks || []) (uses[b.ex] = uses[b.ex] || new Set()).add(p.id);
      const list = allEx(true).map((m) => ({ id: m.id, name: m.name, muscle: m.muscle || "", kind: m.kind || "", source: isBuiltIn(m.id) ? (db.custom[m.id] ? "gym (edited)" : "gym") : "added", deleted: !!m.deleted,
        video: videoOf(m) || "", hasGuide: !!guideFor(m.id), fields: m.fields || null, programs: uses[m.id] ? uses[m.id].size : 0 }));
      const blob = new Blob([JSON.stringify({ app: "powerplant-exercises", v: 1, at: new Date().toISOString(), count: list.length, exercises: list }, null, 1)], { type: "application/json" });
      const url = URL.createObjectURL(blob), el = document.createElement("a"); el.href = url; el.download = `power-plant-exercises-${todayISO()}.json`; document.body.appendChild(el); el.click(); el.remove(); setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast(`Downloaded ${list.length} exercises.`); break; }
    case "ex-open": openExercise(t.dataset.id); break;
    case "mg-open": mergeOpen(t.dataset.ids.split(",")); break;
    case "mgw-toggle": { if (t.tagName === "BUTTON") ev.preventDefault(); const W = UI.mgw, x = t.dataset.x; if (W.sel.has(x)) W.sel.delete(x); else W.sel.add(x); mgwRedraw(); break; }
    case "mgw-show": { const d = $("#mgw"); if (d) { d.open = true; d.scrollIntoView({ block: "start", behavior: "smooth" }); setTimeout(() => $("#mgw-q")?.focus(), 300); } break; }
    case "mgw-go": { const W = UI.mgw; if (W && W.sel.size) mergeOpen([W.id, ...W.sel], W.id); break; }
    case "mg-keep": UI.merge.keep = t.dataset.id; mergeDefaults(); mergeRedraw(); break;
    case "mg-pick": UI.merge.pick[t.dataset.f] = t.dataset.id; mergeRedraw(); break;
    case "mg-go": mergeApply(); break;
    case "up-go": upCreate(); break;
    case "up-undo": { const L = UI.upLast; if (!L) break; const i = db.programs.findIndex((x) => x.id === L.id); if (i >= 0) db.programs.splice(i, 1);
      for (const id of L.made) if (!exUses(id).length) delete db.custom[id]; UI.upLast = null; save(); location.hash = "#templates"; route(); toast("Upload undone."); break; }
    case "tc-open": tcOpen(t.dataset.c); break;
    case "tc-reset": UI.tc.log = null; tcRedraw(); break;
    case "tc-all": UI.tcAll = !UI.tcAll; tcRedraw(); break;
    case "tc-go": t.disabled = true; t.textContent = "Importing…"; tcImport(); break;
    case "tc-remove": if (UI.confirm !== "tc-rm") { UI.confirm = "tc-rm"; t.textContent = "Tap again to remove them"; break; } UI.confirm = null; tcRemove(UI.tc.cid); break;
    case "tc-undo": if (UI.tcLast) tcRemove(UI.tcLast.cid, UI.tcLast.ids, UI.tcLast.made); UI.tcLast = null; $("#toast").hidden = true; break;
    case "mg-undo": if (db.merges && db.merges[0]) mergeUndo(db.merges[0].key); $("#toast").hidden = true; break;
    case "mg-undo-key": mergeUndo(t.dataset.key); break;
    case "ex-create": { const v = readExForm(); if (!v) break;
      const clash = allEx(true).find((m) => m.name.toLowerCase() === v.name.toLowerCase());
      if (clash && clash.deleted) { toast(`“${clash.name}” was deleted. Restore it from the Deleted filter.`); break; }
      if (clash) { toast(`“${clash.name}” is already in the list.`); break; }
      const id = "c_" + v.name.toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(0, 30) + "_" + Math.random().toString(36).slice(2, 5);
      db.custom[id] = { id, track: "wr", ...v }; if (!v.guide) delete db.custom[id].guide; save(); closeModal(); route(); toast(`Added “${v.name}”.`); break; }
    case "ex-save": { const id = t.dataset.id, v = readExForm(); if (!v) break;
      const clash = allEx(true).find((m) => m.id !== id && m.name.toLowerCase() === v.name.toLowerCase());
      if (clash) { toast(`Another exercise is already called “${clash.name}”.`); break; }
      if (isBuiltIn(id)) { // keep only what differs from the gym's original
        const l = LIB[id], o = { id };
        if (v.name !== l.name) o.name = v.name; if (v.muscle !== l.muscle) o.muscle = v.muscle; if (v.kind !== l.kind) o.kind = v.kind;
        if (v.video !== (GYMV[id] || "")) o.video = v.video; if (v.fields.join() !== defaultFields(id).join() || (db.custom[id] && db.custom[id].fields)) o.fields = v.fields;
        if (o.fields && o.fields.join() === (LIBR.TRACK_FIELDS[l.track || "wr"] || ["w", "r"]).join()) delete o.fields;
        if (!sameGuide(v.guide, baseGuide(id))) o.guide = v.guide || { m: ["", ""], s: [], c: [], x: [], n: "" };
        if (Object.keys(o).length > 1) db.custom[id] = o; else delete db.custom[id];
      } else { db.custom[id] = { ...db.custom[id], ...v }; if (!v.guide) delete db.custom[id].guide; }
      save(); closeModal(); route(); toast("Saved."); break; }
    case "ex-reset": delete db.custom[t.dataset.id]; save(); closeModal(); route(); toast("Back to the gym’s original."); break;
    case "ex-del": { const id = t.dataset.id; if (exUses(id).length) break;
      deletedEx = db.custom[id] ? clone(db.custom[id]) : { id, _none: true };
      if (isBuiltIn(id)) db.custom[id] = { ...(db.custom[id] || {}), id, deleted: true }; else delete db.custom[id];
      save(); closeModal(); route(); toast(`Deleted “${exMeta(id).name}”.`, { act: "ex-undel", label: "Undo" }); break; }
    case "ex-restore": { const id = t.dataset.id, c = db.custom[id]; if (!c) break; delete c.deleted; if (Object.keys(c).length <= 1) delete db.custom[id];
      save(); route(); toast(`Restored “${exMeta(id).name}”.`); break; }
    case "ex-undel": if (deletedEx) { if (deletedEx._none) delete db.custom[deletedEx.id]; else db.custom[deletedEx.id] = deletedEx; deletedEx = null; save(); route(); $("#toast").hidden = true; } break;
    case "prog-rm": UI.confirm = "rm:" + t.dataset.id; route(); break;
    case "prog-rm-yes": { const i = db.programs.findIndex((x) => x.id === t.dataset.id); if (i < 0) break;
      removedProg = db.programs[i]; db.programs.splice(i, 1); UI.confirm = null; save(); route();
      toast(`Removed “${removedProg.name}”.`, { act: "prog-restore", label: "Undo" }); break; }
    case "prog-end": UI.confirm = "end:" + t.dataset.id; route(); break;
    case "prog-end-yes": { const pr = prog(t.dataset.id); if (!pr) break; undoSnap = clone(pr); pr.ended = todayISO(); UI.confirm = null; save(); route(); toast(`Ended “${pr.name}”. Its upcoming workouts are off the calendar and app; history is kept.`, { act: "undo", label: "Undo" }); break; }
    case "prog-reopen": { const pr = prog(t.dataset.id); if (!pr) break; undoSnap = clone(pr); delete pr.ended; save(); route(); toast(`Reopened “${pr.name}”.`, { act: "undo", label: "Undo" }); break; }
    case "prog-restore": if (removedProg) { db.programs.push(removedProg); removedProg = null; save(); route(); $("#toast").hidden = true; } break;
    case "ss-del": { const row = t.closest(".ssr"), bi = +row.dataset.row; row.remove(); sessSaveSets(bi); break; }
    case "ss-add": { const bi = +t.dataset.row, rows = document.querySelectorAll(`.ssr.ed[data-row="${bi}"]`), last = rows[rows.length - 1];
      if (last) { const cp = last.cloneNode(true); cp.dataset.label = ""; last.after(cp); } else { const { b } = sessBlock(bi); b.rows = b.rows || []; } sessSaveSets(bi); break; }
    case "ss-reset": { const bi = +t.dataset.row, { w, b } = sessBlock(bi); if (b && b.rows) { b.rows[w] = ""; if (!b.rows.some(Boolean)) delete b.rows; save(); sessRedraw(bi); } break; }
    case "wu-del": { const row = t.closest(".ssr"), bi = +row.dataset.row; row.remove(); sessSaveWu(bi, wuToLine(bi)); break; }
    case "wu-add": { // add a warm-up in the biggest gap below the working weight, keeping them in order
      const bi = +t.dataset.row, cur = [...document.querySelectorAll(`.ed-wu[data-row="${bi}"]`)].map((row) => ({ w: +row.querySelector('[data-wu="w"]').value || 0, r: Math.round(+row.querySelector('[data-wu="r"]').value) || 5 }));
      const work = Math.max(0, ...[...document.querySelectorAll(`.ssr.ed[data-row="${bi}"] [data-ss="w"]`)].map((x) => parseFloat(x.value) || 0));
      const pts = [BAR, ...cur.map((x) => x.w), ...(work ? [work] : [])].sort((x, y) => x - y); let best = null;
      for (let k = 1; k < pts.length; k++) { const gap = pts[k] - pts[k - 1]; if (gap >= 10 && (!best || gap > best.gap)) best = { gap, w: Math.ceil((pts[k - 1] + gap / 2) / 5) * 5 }; }
      const nw = best ? best.w : cur.length ? cur[cur.length - 1].w : BAR, list = [...cur, { w: nw, r: best && work && nw > work * 0.8 ? 2 : 3 }].sort((x, y) => x.w - y.w);
      sessSaveWu(bi, list.map((x) => `${x.w}x${x.r}`).join(", "));
      if (!best && cur.length) toast("Added a copy of the last warm-up; change its weight or reps.");
      break; }
    case "wu-auto": sessSaveWu(+t.dataset.row, null); break;
    case "wk-open": UI.sess = t.dataset.drag; openModal(`<div id="sess-box">${sessionHTML(t.dataset.drag)}</div>`); break;
    case "sess-prog": UI.day = +t.dataset.d; UI.previewWeek = +t.dataset.w; closeModal(); break;
    case "log-open": { const l = db.logs.find((x) => x.id === t.dataset.l); if (l) openModal(`<div class="row"><h2 class="grow">Logged workout</h2><button class="btn small ghost" data-act="modal-close">Close</button></div>${logCardHTML(l)}`); break; }
    case "wk-move": { const [pid, w, did] = t.dataset.drag.split("|"), pr = prog(pid); if (!pr) break;
      const dd = pr.days.find((x) => x.id === did); if (!dd) break;
      const cur = P.movedDate(pr, +w, dd) || P.dayDate(pr, +w, dd);
      openModal(`<div class="row"><h2 class="grow">Move or remove ${esc(dd.name)} · week ${+w + 1}</h2><button class="btn small ghost" data-act="modal-close">Close</button></div>
        <p class="sub">Only this week’s ${esc(dd.name)} moves. The client sees it on the new date in their app. You can also drag workouts on the calendar.</p>
        <label class="f">New date<input class="in" type="date" id="mv-date" value="${cur}" data-drag="${esc(t.dataset.drag)}"></label>
        <div class="row"><button class="btn primary" data-act="mv-save">Move</button><button class="btn danger" data-act="mv-off">Remove from calendar</button>${P.movedDate(pr, +w, dd) && P.dayDate(pr, +w, dd) ? `<button class="btn" data-act="mv-reset">Put back on ${esc(dateLabel(P.dayDate(pr, +w, dd)))}</button>` : ""}</div>`);
      break; }
    case "mv-off": { const inp = $("#mv-date"); removeSession(inp.dataset.drag); closeModal(); break; }
    case "wk-off": ev.stopPropagation(); removeSession(t.dataset.drag); break;
    case "mv-save": case "mv-reset": { const inp = $("#mv-date"); moveSession(inp.dataset.drag, a === "mv-reset" ? null : inp.value); closeModal(); break; }
    case "dup-yes": {
      const src = prog(t.dataset.id), np = clone(src), to = $("#dup-to").value; np.id = pid(); np.coach = me().name; delete np.moves;
      if (to === "__tpl") { np.clientId = null; np.template = true; np.name = src.name; } else { np.clientId = to; np.template = false; np.name = src.template ? src.name : src.name + " (copy)";
        if (np.schedule !== "weekly") { np.schedule = "weekly"; const n = new Date(); n.setDate(n.getDate() + ((8 - n.getDay()) % 7 || 7)); np.startDate = iso(n); } } // so it lands on their calendar
      db.programs.push(np); save(); UI.confirm = null; location.hash = "#program-" + np.id; toast(to === "__tpl" ? "Saved to Saved programs." : `Copied to ${client(np.clientId).name}. Set the start date and adjust anything for them.`); break;
    }
    case "save-tpl": { const np = clone(p); np.id = pid(); delete np.moves; np.clientId = null; np.template = true; db.programs.push(np); save(); route(); toast(`“${p.name}” added to Saved programs.`); break; }
    case "tpl-new": { const np = newProgram(null); np.template = true; np.name = "New saved program"; save(); UI.day = 0; location.hash = "#program-" + np.id; break; }
    case "day-copy": UI.confirm = "day-copy"; route(); break;
    case "day-copy-yes": { const dest = prog($("#daycopy-to").value); if (!dest) break; const nd = clone(day); nd.id = uid("d"); nd.blocks.forEach((b) => { b.id = uid("b"); b.weeks = (b.weeks || []).slice(0, dest.weeks); while (b.weeks.length < dest.weeks) b.weeks.push(""); }); dest.days.push(nd); save(); UI.confirm = null; route(); toast(`Copied ${day.name} into “${dest.name}”.`); break; }
    case "ctab": UI.clientTab = t.dataset.t; route(); break;
    case "cal-move": { const [y, m] = (UI.calMonth || todayISO().slice(0, 7)).split("-").map(Number), d = new Date(y, m - 1 + +t.dataset.d, 1); UI.calMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; route(); break; }
    case "cal-today": UI.calMonth = null; route(); break;
    case "daynote": { const cid = t.dataset.c, d = t.dataset.d, cur = (db.dayNotes[cid] || {})[d] || "";
      openModal(`<div class="row"><h2 class="grow">Private note · ${dateLabel(d)}</h2><button class="btn small ghost" data-act="modal-close">Close</button></div><p class="sub">Only coaches see this. The client never does.</p><textarea class="in" id="dn-text" rows="5" data-c="${cid}" data-d="${d}" placeholder="e.g. Check in about the knee; deload if it’s still sore.">${esc(cur)}</textarea><div class="row"><button class="btn primary" data-act="dn-save">Save</button>${cur ? `<button class="btn ghost danger" data-act="dn-del">Delete note</button>` : ""}</div>`); setTimeout(() => $("#dn-text")?.focus(), 30); break; }
    case "dn-save": case "dn-del": { const ta = $("#dn-text"), cid = ta.dataset.c, d = ta.dataset.d, v = a === "dn-del" ? "" : ta.value.trim(); db.dayNotes[cid] = db.dayNotes[cid] || {}; if (v) db.dayNotes[cid][d] = v; else delete db.dayNotes[cid][d]; save(); closeModal(); route(); break; }
    case "max-approve": { const c = client(t.dataset.c), m = c.maxes[t.dataset.ex]; if (m && m.pending) { m.target = m.pending.suggested; m.rm5 = Math.max(m.rm5 || 0, m.pending.rm5); delete m.pending; save(); route(); toast(`${exMeta(t.dataset.ex).name} target max is now ${m.target}.${db.cloud ? ` ${c.name}’s app picks it up on its own.` : ` Download the program again for ${c.name}.`}`); } break; }
    case "max-dismiss": { const c = client(t.dataset.c), m = c.maxes[t.dataset.ex]; if (m) { delete m.pending; save(); route(); } break; }
    case "max-rm": { const c = client(t.dataset.c); delete c.maxes[t.dataset.ex]; save(); route(); break; }
    case "mx-save-tpl": { const c = client(t.dataset.c), name = prompt("Name this group of maxes", "Group " + (db.maxTemplates.length + 1)); if (name) { db.maxTemplates.push({ id: uid("mt"), name: name.slice(0, 60), lifts: Object.keys(c.maxes) }); save(); route(); toast("Max group saved."); } break; }
    case "day": UI.day = +t.dataset.i; UI.confirm = null; route(); break;
    case "day-add": p.days.push({ id: uid("d"), name: `Day ${p.days.length + 1}`, weekday: null, note: "", warmup: "", blocks: [] }); UI.day = p.days.length - 1; save(); route(); break;
    case "day-rm": UI.confirm = "day-rm"; route(); break;
    case "day-rm-yes": undoSnap = clone(p); p.days.splice(UI.day, 1); UI.day = 0; UI.confirm = null; save(); route(); toast("Day deleted.", { act: "undo", label: "Undo" }); break;
    case "copy-col": { const w = +t.dataset.w; undoSnap = clone(p); for (const b of day.blocks) { b.weeks = b.weeks || []; b.weeks[w] = b.weeks[w - 1] || ""; } save(); route(); toast(`Copied week ${w} into week ${w + 1} for ${day.name}.`, { act: "undo", label: "Undo" }); break; }
    case "undo": if (undoSnap) { const i = db.programs.findIndex((x) => x.id === undoSnap.id); if (i >= 0) db.programs[i] = undoSnap; undoSnap = null; save(); route(); $("#toast").hidden = true; } break;
    case "b-add": openPicker("add"); break;
    case "b-up": case "b-down": { const i = +t.dataset.b, j = a === "b-up" ? i - 1 : i + 1; [day.blocks[i], day.blocks[j]] = [day.blocks[j], day.blocks[i]]; save(); route(); break; }
    case "b-rm": undoSnap = clone(p); day.blocks.splice(+t.dataset.b, 1); save(); route(); toast("Exercise removed.", { act: "undo", label: "Undo" }); break;
    case "ex-settings": openSettings(+t.dataset.b); break;
    case "ex-change": { const bi = UI.editing; openPicker("change"); UI.picker.bi = bi; break; }
    case "sess-swap": { const drag = UI.sess; if (!drag) break; openPicker("sess-swap", { drag, bi: +t.dataset.bi }); break; }
    case "sess-unswap": { const drag = UI.sess, [spid, sws, sdid] = drag.split("|"), sp = prog(spid), sd = sp && sp.days.find((x) => x.id === sdid), b = sd && sd.blocks[+t.dataset.bi]; if (!b || !b.exw) break;
      delete b.exw[sws]; if (!Object.keys(b.exw).length) delete b.exw; save(); route(); $("#sess-box").innerHTML = sessionHTML(drag); toast("Swap undone."); break; }
    case "wur-filter": WUR.filter = t.dataset.f; route(); break;
    case "wur-more": { const sg = t.dataset.sig; WUR.open.has(sg) ? WUR.open.delete(sg) : WUR.open.add(sg); keepScroll(() => route()); break; }
    case "wur-set": { const sg = t.closest(".wur").dataset.sig; wurSet(sg, { v: t.dataset.v || null }); keepScroll(() => route()); if (t.dataset.v && WUR.filter === "todo") toast("Saved. Moved to Reviewed."); break; }
    case "alt-add": openPicker("alt", { exId: t.dataset.id }); break;
    case "alt-rm": { const id = t.dataset.id; db.alts = db.alts || {}; db.alts[id] = (db.alts[id] || []).filter((x) => x !== t.dataset.x); if (!db.alts[id].length) delete db.alts[id]; save(); $("#alts-box").innerHTML = altsHTML(id); break; }
    case "modal-close": case "modal-bg": closeModal(); route(); break;
    case "pick": case "pick-new": {
      let id = t.dataset.id;
      if (a === "pick-new") {
        const name = ($("#nx-name").value || "").trim(); if (!name) break;
        id = "c_" + name.toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(0, 30) + "_" + Math.random().toString(36).slice(2, 5);
        const fields = [...document.querySelectorAll(".nx-f:checked")].map((x) => x.value);
        db.custom[id] = { id, name, muscle: $("#nx-muscle").value.trim() || "Other", kind: $("#nx-kind").value.trim() || "other", track: "wr", fields: fields.length ? fields : ["w", "r"], video: $("#nx-video").value.trim() };
      }
      const pk = UI.picker;
      if (pk.mode === "alt") { const k = pk.exId; if (id === k) { toast("That’s the same exercise."); break; } db.alts = db.alts || {}; db.alts[k] = [...new Set([...(db.alts[k] || []), id])]; save(); closeModal(); openExercise(k); setTimeout(() => $("#alts-box")?.scrollIntoView({ block: "center" }), 30); toast(`${exMeta(id).name} added as a swap.`); break; }
      if (pk.mode === "sess-swap") {
        const [spid, sws, sdid] = pk.drag.split("|"), sp = prog(spid), sd = sp && sp.days.find((x) => x.id === sdid), b = sd && sd.blocks[pk.bi]; if (!b) break;
        if (id === b.ex) delete (b.exw || {})[sws]; else b.exw = { ...(b.exw || {}), [sws]: id };
        if (b.exw && !Object.keys(b.exw).length) delete b.exw;
        save(); closeModal(); route(); UI.sess = pk.drag; openModal(`<div id="sess-box">${sessionHTML(pk.drag)}</div>`); toast(`Swapped for week ${+sws + 1} only.`); break;
      }
      if (pk.mode === "change") {
        const old = day.blocks[pk.bi].ex, both = document.querySelector('input[name="pk-scope"]:checked')?.value === "both";
        if (both) { const src = prog(p.from), sb = src && src.days.flatMap((x) => x.blocks).find((x) => x.id === day.blocks[pk.bi].id && x.ex === old); if (sb) { sb.ex = id; sb.fields = db.custom[id] && db.custom[id].fields || null; if (db.custom[id] && db.custom[id].video) sb.video = db.custom[id].video; } else toast("Couldn’t find it in the saved program, so only this client’s copy changed."); }
      }
      if (pk.mode === "change") { const b = day.blocks[pk.bi]; b.ex = id; b.fields = db.custom[id] && db.custom[id].fields || null; if (db.custom[id] && db.custom[id].video && !b.video) b.video = db.custom[id].video; save(); closeModal(); route(); openSettings(pk.bi); break; }
      const nb = { id: uid("b"), ex: id, group: null, rest: 0, note: "", video: (db.custom[id] && db.custom[id].video) || "", fields: (db.custom[id] && db.custom[id].fields) || null, format: null, warmupSets: false, weeks: Array(p.weeks).fill("") };
      day.blocks.push(nb); save(); closeModal(); route();
      setTimeout(() => document.querySelector(`[data-cell="${day.blocks.length - 1}:0"]`)?.focus(), 0);
      break;
    }
    case "download": {
      const c = client(p.clientId), used = new Set(p.days.flatMap((d) => d.blocks.map((b) => b.ex)));
      const out = { ...clone(p), warmupDefault: db.warmupDefault, bands: db.bands, maxes: c ? clone(c.maxes) : {}, exercises: Object.fromEntries(Object.entries(db.custom).filter(([id]) => used.has(id))) };
      for (const m of Object.values(out.maxes)) delete m.pending;
      const blob = new Blob([JSON.stringify(out, null, 1)], { type: "application/json" }), url = URL.createObjectURL(blob);
      const el = document.createElement("a"); el.href = url; el.download = `${p.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.json`; document.body.appendChild(el); el.click(); el.remove(); setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast("Saved. In the client app: Profile → Load a program file."); break;
    }
  }
});
document.addEventListener("input", (ev) => {
  const t = ev.target, p = cur() ? prog(cur()) : null;
  if (t.dataset.cell && p) {
    const [bi, w] = t.dataset.cell.split(":").map(Number), b = p.days[UI.day].blocks[bi];
    b.weeks = b.weeks || []; b.weeks[w] = t.value; save();
    t.parentElement.querySelector(".pv").outerHTML = cellPreview(t.value, b.ex, p);
    t.parentElement.classList.toggle("off", !t.value.trim());
    return;
  }
  if (t.dataset.sess != null && UI.sess) { // edit one exercise for one scheduled day
    const [pid, ws, did] = UI.sess.split("|"), p2 = prog(pid), day2 = p2 && p2.days.find((x) => x.id === did), b = day2 && day2.blocks[+t.dataset.sess]; if (!b) return;
    b.weeks = b.weeks || []; while (b.weeks.length < p2.weeks) b.weeks.push(""); b.weeks[+ws] = t.value; save();
    sessRedraw(+t.dataset.sess);
    t.closest(".sess-ex").classList.toggle("off", !t.value.trim()); return;
  }
  if (t.id === "ex-q") { UI.exQ = t.value; $("#ex-list").innerHTML = exListHTML(); return; }
  if (t.id === "pick-q" && UI.picker) { UI.picker.q = t.value; $("#pick-list").innerHTML = pickerHTML(t.value); return; }
  if (t.id === "cnotes") { client(t.dataset.c).notes = t.value; save(); return; }
  if (t.id === "cm-body") { MS.drafts[t.dataset.c] = t.value; return; }
  if (t.id === "cm-loom") { MS.loom[t.dataset.c] = t.value; return; }
  if (p && ["p-name", "d-name", "d-note", "d-warm", "d-cool"].includes(t.id)) {
    if (t.id === "p-name") p.name = t.value; else p.days[UI.day][{ "d-name": "name", "d-note": "note", "d-warm": "warmup", "d-cool": "cooldown" }[t.id]] = t.value;
    save(); if (t.id === "d-name") document.querySelector(`.dtab[aria-pressed="true"]`).lastChild.textContent = t.value; return;
  }
  if (UI.editing != null && p && ["s-group", "s-rest", "s-note", "s-video", "s-every", "s-rounds", "s-work", "s-irest", "s-wu"].includes(t.id)) {
    applySettings(p);
    if (t.id === "s-wu") { const b = p.days[UI.day].blocks[UI.editing], pv = $("#s-wu-pv"), cb = $("#s-warm"); if (pv) pv.innerHTML = wuPreview(p, b, t.value); if (cb && b.warmupSets) cb.checked = true; }
  }
});
document.addEventListener("change", (ev) => {
  if (ev.target.classList && ev.target.classList.contains("up-file") && ev.target.files[0]) { const f = ev.target.files[0]; ev.target.value = ""; upLoad(f); return; }
  if (ev.target.classList && ev.target.classList.contains("up-m") && UI.up) { const v = ev.target.value.trim(), hit = allEx().find((x) => x.name === v); UI.up.map[ev.target.dataset.n] = hit ? hit.id : ""; if (v && !hit) toast("Not in the exercise list, so it’ll be added as a new exercise."); upRedraw(); return; }
  if (ev.target.id === "tc-file" && ev.target.files[0]) { ev.target.files[0].text().then(tcLoad); return; }
  if (ev.target.classList && ev.target.classList.contains("tc-m") && UI.tc) { const v = ev.target.value.trim(), hit = allEx().find((x) => x.name === v); UI.tc.map[ev.target.dataset.n] = hit ? hit.id : ""; if (v && !hit) toast("Not in the list, so it’ll be added as a new exercise."); UI.tcExOpen = true; tcRedraw(); return; }
  if (ev.target.classList && ev.target.classList.contains("wur-note")) { wurSet(ev.target.dataset.sig, { note: ev.target.value.trim() }); toast("Note saved."); return; }
  const t = ev.target, p = cur() ? prog(cur()) : null;
  if (t.id === "me") { if (db.cloud) return; db.me = t.value; save(); route(); return; }
  if (UI.asg && t.id === "asg-client") { UI.asg.cid = t.value; asgRedraw(); return; }
  if (UI.asg && t.id === "asg-start") { if (/^\d{4}-\d{2}-\d{2}$/.test(t.value)) { UI.asg.start = t.value; asgRedraw(); } return; }
  if (UI.asg && t.id === "asg-break") { UI.asg.weekBreak = t.checked; asgRedraw(); return; }
  if (UI.asg && t.id === "asg-cascade") { UI.asg.cascade = t.checked; return; }
  if (UI.asg && t.dataset.asgwd) { UI.asg.dayWd[t.dataset.asgwd] = +t.value; asgRedraw(); return; }
  if (t.classList && t.classList.contains("ss-in") && UI.sess) { sessSaveSets(+t.closest(".ssr").dataset.row); return; }
  if (t.classList && t.classList.contains("wu-in") && UI.sess) { const bi = +t.closest(".ssr").dataset.row; sessSaveWu(bi, wuToLine(bi)); return; }
  if (t.classList && t.classList.contains("wu-on") && UI.sess) { const bi = +t.dataset.row, { b } = sessBlock(bi);
    if (!t.checked) sessSaveWu(bi, "none"); else if (b.warmupSets || (b.warmup && !NOWU.test(b.warmup)) || P.textWarmup((b.weeks || [])[sessBlock(bi).w], [])) sessSaveWu(bi, null); else { // switch on for this day: start from the gym's automatic warm-up for the heaviest set
      const ws = [...document.querySelectorAll(`.ssr.ed[data-row="${bi}"] [data-ss="w"]`)].map((x) => +x.value || 0), top = Math.max(0, ...ws), c2 = client(sessBlock(bi).p2.clientId), m = c2 && c2.maxes[b.ex] ? P.targetOf(c2.maxes[b.ex], UNITS) : 0;
      const plan = top ? P.warmupPlan({ work: top, bar: BAR, max: m, step: 5, def: db.warmupDefault, lift: exMeta(b.ex).name }) : [];
      sessSaveWu(bi, plan.length ? plan.map((x) => `${x.w}x${x.r}`).join(", ") : `${BAR}x5`); } return; }
  if (t.id === "ex-f") { UI.exF = t.value; $("#ex-list").innerHTML = exListHTML(); return; }
  if (t.id === "bands") { const list = [...new Set(t.value.split(/[,\n]+/).map((x) => x.trim()).filter(Boolean).map((x) => x.replace(/\b\w/g, (ch) => ch.toUpperCase())))]; if (!list.length) { toast("List at least one band."); route(); return; } db.bands = list; save(); route(); toast("Band colours saved. Clients get them with their program."); return; }
  if (["wu-reps", "wu-at", "wu-heavy"].includes(t.id)) {
    db.warmupDefault = P.warmupDefaultOf({ reps: $("#wu-reps").value, heavyAt: +$("#wu-at").value, heavyReps: $("#wu-heavy").value });
    save(); route(); toast("Warm-up default saved. Clients get it the next time their app loads."); return;
  }
  if (t.id === "c-coach") { client(t.dataset.c).coachId = t.value || null; save(); return; }
  if (t.id === "c-remote") { client(t.dataset.c).remote = t.value === "1"; save(); return; }
  if (t.dataset.mx) { const [cid, ex, f] = t.dataset.mx.split("|"), c = client(cid), v = parseFloat(t.value); c.maxes[ex] = c.maxes[ex] || {}; if (isFinite(v) && v > 0) c.maxes[ex][f] = v; else delete c.maxes[ex][f]; save(); route(); return; }
  if (t.id === "mx-add" && t.value.trim()) { // match the typed or picked name to an exercise
    const q = t.value.trim().toLowerCase(), all = allEx(), m = all.find((x) => x.name.toLowerCase() === q) || (all.filter((x) => x.name.toLowerCase().includes(q)).length === 1 ? all.find((x) => x.name.toLowerCase().includes(q)) : null);
    if (!m) { const n = all.filter((x) => x.name.toLowerCase().includes(q)).length; toast(n ? `${n} exercises match “${t.value.trim()}”. Pick one from the list as you type.` : `No exercise matches “${t.value.trim()}”.`); return; }
    client(t.dataset.c).maxes[m.id] = client(t.dataset.c).maxes[m.id] || {}; save(); route(); toast(`Tracking ${m.name}.`); return;
  }
  if (t.id === "mx-tpl" && t.value) { const c = client(t.dataset.c), tp = db.maxTemplates.find((x) => x.id === t.value); for (const id of tp.lifts) c.maxes[id] = c.maxes[id] || {}; save(); route(); return; }
  if (t.id === "feed-flag") { UI.feedFlagged = t.checked; route(); return; }
  if (t.id === "tplfile") {
    // A file of saved programs made from another coaching app (e.g. the TrueCoach import). Adding the same file twice adds nothing new.
    const f = t.files && t.files[0]; if (!f) return;
    f.text().then((txt) => {
      const d = JSON.parse(txt); if (!d || d.app !== "powerplant-templates" || !Array.isArray(d.programs)) throw new Error("bad");
      const key = (p) => p.source ? `${p.source.from}:${p.source.programId}:${p.source.part || 1}` : null;
      const have = new Set(db.programs.map(key).filter(Boolean)); let n = 0, ex = 0;
      for (const [id, e] of Object.entries(d.custom || {})) if (!db.custom[id] && !LIB[id]) { db.custom[id] = e; ex++; }
      for (const p of d.programs) {
        if (p.v !== 2 || !Array.isArray(p.days) || have.has(key(p))) continue;
        db.programs.push({ ...p, id: pid(), template: true, clientId: null }); n++;
      }
      save(); route(); toast(n || ex ? `Added ${n} saved program${n === 1 ? "" : "s"} and ${ex} exercise${ex === 1 ? "" : "s"}.` : "Everything in that file is already here.");
    }).catch(() => toast("That isn’t a saved-programs file."));
    t.value = "";
    return;
  }
  if (t.id === "logfile") {
    const f = t.files && t.files[0], cid = t.dataset.c; if (!f) return;
    f.text().then((txt) => {
      const d = JSON.parse(txt); if (!d || d.app !== "powerplant-log" || !Array.isArray(d.workouts)) throw new Error("bad");
      const have = new Set(db.logs.map((l) => l.id)), c = client(cid); let n = 0, maxes = 0;
      for (const w of d.workouts) {
        if (have.has(w.id)) continue; n++;
        db.logs.push({ ...w, clientId: cid, exercises: (w.exercises || []).map((e) => ({ ...e, sets: e.sets || [] })) });
        for (const m of w.maxes || []) { const cur = c.maxes[m.ex] = c.maxes[m.ex] || {}; if (!(cur.rm5 >= m.rm5)) { const before = P.targetOf(cur, UNITS); if (!cur.target && before) cur.target = before; /* the program keeps its weights until a coach approves */ cur.rm5 = m.rm5; if (m.suggested > P.targetOf(cur, UNITS) || !cur.target) cur.pending = { rm5: m.rm5, suggested: m.suggested, at: w.date }; maxes++; } }
      }
      save(); route(); toast(n ? `Loaded ${n} new workout${n === 1 ? "" : "s"}${maxes ? ` and ${maxes} new 5RM${maxes === 1 ? "" : "s"} to review` : ""}.` : "Nothing new in that file.");
    }).catch(() => toast("That isn’t a workouts file from the Power Plant app."));
    return;
  }
  if (UI.editing != null && p && (t.classList.contains("s-f") || ["s-fmt", "s-warm"].includes(t.id))) { applySettings(p); if (t.id === "s-fmt") openSettings(UI.editing); return; }
  if (!p) return;
  if (t.id === "p-weeks") { const n = Math.max(1, Math.min(16, Math.round(+t.value || 1))); p.weeks = n; for (const d of p.days) for (const b of d.blocks) { b.weeks = b.weeks || []; while (b.weeks.length < n) b.weeks.push(""); } save(); route(); }
  else if (t.id === "p-sched") { p.schedule = t.value; save(); route(); }
  else if (t.id === "p-start") { p.startDate = t.value; save(); route(); }
  else if (t.id === "d-wd") { p.days[UI.day].weekday = t.value === "" ? null : +t.value; save(); route(); }
  else if (t.id === "pv-week") { UI.previewWeek = +t.value; route(); }
  else if (t.dataset.cell || ["d-note", "d-warm", "d-cool", "p-name"].includes(t.id)) { const pv = $("#pv"); if (pv) pv.innerHTML = previewHTML(p, p.days[UI.day]); } // refresh only the client preview, keep focus
});
function applySettings(p) {
  const b = p.days[UI.day].blocks[UI.editing]; if (!b) return;
  b.group = ($("#s-group").value || "").trim().toUpperCase() || null;
  b.rest = parseTime($("#s-rest").value);
  b.note = $("#s-note").value.trim();
  b.video = $("#s-video").value.trim();
  const f = [...document.querySelectorAll(".s-f:checked")].map((x) => x.value);
  const def = defaultFields(b.ex); b.fields = f.length && f.join() !== def.join() ? f : null;
  const fmt = $("#s-fmt").value;
  b.format = fmt === "emom" ? { t: "emom", every: parseTime($("#s-every")?.value) || 60, rounds: +($("#s-rounds")?.value) || 10 }
    : fmt === "interval" ? { t: "interval", work: parseTime($("#s-work")?.value) || 40, rest: parseTime($("#s-irest")?.value) || 20, rounds: +($("#s-rounds")?.value) || 8 } : null;
  b.warmup = $("#s-wu").value.trim(); if (!b.warmup) delete b.warmup;
  b.warmupSets = $("#s-warm").checked || !!(b.warmup && !/^\s*(none|no|off|skip)\s*$/i.test(b.warmup));
  save();
}
// QA-032: create a client with no sign-up, and invite them to the app later (server function "clients").
async function clientsFn(body) {
  const { data, error } = await Cloud.client().functions.invoke("clients", { body });
  if (error) { let msg = error.message; try { const j = await error.context.json(); if (j && j.error) msg = j.error; } catch {} throw new Error(msg); }
  if (data && data.error) throw new Error(data.error);
  return data;
}
async function reloadData() { try { db = await loadCloud(); snap = hashRows(rowsOf(db)); loadedAt = Date.now(); } catch {} renderTop(); }
document.addEventListener("submit", (ev) => {
  if (ev.target.id === "newclient-cloud") {
    ev.preventDefault(); const go = $("#ncc-go"), err = $("#ncc-err"), name = $("#ncc-name").value.trim();
    if (!name) { err.textContent = "Give them a name."; return; }
    go.disabled = true; go.textContent = "Adding…"; err.textContent = "";
    clientsFn({ action: "create", name, email: $("#ncc-email").value.trim(), coach_id: $("#ncc-coach").value, remote: $("#ncc-remote").value === "1" })
      .then(async (r) => { UI.confirm = null; await reloadData(); location.hash = "#client-" + r.id; route(); toast(`${name} added. Add workouts to their calendar or coach a session; they don’t need to do anything.`); })
      .catch((e) => { go.disabled = false; go.textContent = "Add client"; err.textContent = e.message || "Couldn’t add the client."; });
    return;
  }
  if (ev.target.id === "invite-form") {
    ev.preventDefault(); const cid = ev.target.dataset.c, go = $("#inv-go"), msg = $("#inv-msg"), email = $("#inv-email").value.trim();
    go.disabled = true; go.textContent = "Sending…";
    clientsFn({ action: "invite", client_id: cid, email, redirect: appLink() })
      .then(async (r) => { UI.invite = null; await reloadData(); route(); toast(`Invite sent to ${r.email}. They set a password from the email, then sign in to the app.`); })
      .catch((e) => { go.disabled = false; go.textContent = "Send invite"; msg.textContent = e.message || "Couldn’t send the invite."; });
    return;
  }
  if (ev.target.id === "an-form") { ev.preventDefault(); saveAnn(ev.target); return; }
  if (ev.target.id === "coach-add") { ev.preventDefault(); const v = $("#coach-email").value.trim().toLowerCase(); if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) { coachListChange(v, true); $("#coach-email").value = ""; } else toast("Enter an email address."); return; }
  if (ev.target.id !== "newclient") return; ev.preventDefault();
  const name = $("#nc-name").value.trim(); if (!name) return;
  const c = { id: uid("k"), name, email: $("#nc-email").value.trim(), coachId: $("#nc-coach").value, remote: $("#nc-remote").value === "1", notes: "" };
  db.clients.push(c); save(); UI.confirm = null; location.hash = "#client-" + c.id;
});
document.addEventListener("keydown", (ev) => { if (ev.key === "Escape" && $("#modal").innerHTML) { closeModal(); route(); } });
window.addEventListener("hashchange", () => { UI.confirm = null; closeModal(); route(); window.scrollTo(0, 0); });

boot();

/* ---- Every dropdown can be searched: each <select> gets a text box in front of it. Typing filters its options
   (every word must match), arrows + Enter or a click picks one. The select stays underneath (hidden) and gets the
   value and a "change" event, so everything that listens to it works as before. ---- */
(function searchableSelects() {
  let open = null; // { sel, inp, items, hi }
  const pop = document.createElement("div"); pop.className = "ss-pop"; pop.setAttribute("role", "listbox"); pop.hidden = true; document.body.appendChild(pop);
  const label = (sel) => { const o = sel.options[sel.selectedIndex]; return o && o.value !== "" ? o.textContent.trim() : ""; };
  const holder = (sel) => { const o = sel.options[sel.selectedIndex]; return o && o.value === "" ? o.textContent.trim() : "Type to search"; };
  function sync(sel) { const inp = sel._ss; if (!inp) return; inp.value = label(sel); inp.placeholder = holder(sel); inp.disabled = sel.disabled; inp.title = sel.title || ""; }
  function enhance(sel) {
    if (sel._ss || sel.multiple || sel.dataset.plain != null) return;
    const inp = document.createElement("input");
    inp.type = "text"; inp.className = sel.className + " ss-in"; inp.autocomplete = "off"; inp.spellcheck = false;
    inp.setAttribute("role", "combobox"); inp.setAttribute("aria-expanded", "false"); inp.setAttribute("aria-autocomplete", "list");
    const al = sel.getAttribute("aria-label"); if (al) inp.setAttribute("aria-label", al);
    if (sel.getAttribute("style")) inp.setAttribute("style", sel.getAttribute("style"));
    sel._ss = inp; inp._sel = sel; sel.classList.add("ss-hidden"); sel.tabIndex = -1; sel.setAttribute("aria-hidden", "true");
    sel.parentNode.insertBefore(inp, sel); sync(sel);
  }
  const scan = (root) => { if (root.querySelectorAll) root.querySelectorAll("select").forEach(enhance); };
  new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1) { if (n.tagName === "SELECT") enhance(n); else scan(n); } }).observe(document.body, { childList: true, subtree: true });
  scan(document);
  function show(inp, q) {
    const sel = inp._sel, words = String(q || "").toLowerCase().split(/\s+/).filter(Boolean), items = []; let html = "";
    const hit = (o) => !o.disabled && words.every((w) => o.textContent.toLowerCase().includes(w));
    for (const node of sel.children) {
      const opts = node.tagName === "OPTGROUP" ? [...node.children].filter(hit) : hit(node) ? [node] : [];
      if (!opts.length) continue;
      if (node.tagName === "OPTGROUP") html += `<div class="asg-rh">${esc(node.label)}</div>`;
      for (const o of opts) { html += `<button type="button" class="asg-ri${o.selected ? " cur" : ""}" data-i="${o.index}" role="option"><span>${esc(o.textContent.trim())}</span></button>`; items.push(o.index); }
    }
    pop.innerHTML = html || `<div class="asg-rh">Nothing matches “${esc(q)}”</div>`;
    const cur = items.indexOf(sel.selectedIndex);
    open = { sel, inp, items, hi: words.length ? 0 : Math.max(0, cur) }; mark();
    const r = inp.getBoundingClientRect(), below = innerHeight - r.bottom;
    pop.style.left = Math.max(8, Math.min(r.left, innerWidth - Math.max(r.width, 220) - 8)) + "px"; pop.style.minWidth = r.width + "px";
    if (below < 240 && r.top > below) { pop.style.top = ""; pop.style.bottom = innerHeight - r.top + 4 + "px"; pop.style.maxHeight = Math.min(360, r.top - 12) + "px"; }
    else { pop.style.bottom = ""; pop.style.top = r.bottom + 4 + "px"; pop.style.maxHeight = Math.min(360, below - 12) + "px"; }
    pop.hidden = false; inp.setAttribute("aria-expanded", "true");
  }
  function mark() { const bs = pop.querySelectorAll(".asg-ri"); bs.forEach((x, k) => x.classList.toggle("hi", k === open.hi)); if (bs[open.hi]) bs[open.hi].scrollIntoView({ block: "nearest" }); }
  function hide() { if (!open) return; const { sel, inp } = open; open = null; pop.hidden = true; inp.setAttribute("aria-expanded", "false"); if (document.activeElement !== inp) sync(sel); }
  function pick(i) {
    const { sel, inp } = open; hide();
    if (sel.selectedIndex !== i) { sel.selectedIndex = i; sel.dispatchEvent(new Event("input", { bubbles: true })); sel.dispatchEvent(new Event("change", { bubbles: true })); }
    if (sel.isConnected) { sync(sel); inp.blur(); }
  }
  document.addEventListener("focusin", (ev) => { const inp = ev.target; if (inp._sel) { sync(inp._sel); inp.select(); show(inp, ""); } });
  document.addEventListener("focusout", (ev) => { const inp = ev.target; if (inp._sel) setTimeout(() => { if (document.activeElement !== inp) { if (open && open.inp === inp) hide(); sync(inp._sel); } }, 150); });
  document.addEventListener("input", (ev) => { if (ev.target._sel) { ev.stopImmediatePropagation(); show(ev.target, ev.target.value); } }, true);
  document.addEventListener("change", (ev) => { if (ev.target._sel) ev.stopImmediatePropagation(); else if (ev.target._ss) sync(ev.target); }, true); // the text box's own change isn't the select's
  pop.addEventListener("mousedown", (ev) => ev.preventDefault());
  pop.addEventListener("click", (ev) => { const b = ev.target.closest(".asg-ri"); if (b && open) pick(+b.dataset.i); });
  document.addEventListener("keydown", (ev) => {
    const inp = ev.target; if (!inp._sel) return;
    if (ev.key === "Escape") { if (open) { ev.stopImmediatePropagation(); ev.preventDefault(); hide(); sync(inp._sel); inp.select(); } return; }
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") { ev.preventDefault(); if (!open) { show(inp, ""); return; } if (!open.items.length) return; open.hi = (open.hi + (ev.key === "ArrowDown" ? 1 : -1) + open.items.length) % open.items.length; mark(); return; }
    if (ev.key === "Enter") { ev.preventDefault(); if (open && open.items.length) pick(open.items[open.hi]); }
    if (ev.key === "Tab" && open) hide();
  }, true);
  addEventListener("resize", hide);
  document.addEventListener("scroll", (ev) => { if (open && !pop.contains(ev.target)) hide(); }, true);
})();
/* ---- Warm-up review: real prescriptions grouped by their shape, so a coach can check how warm-up and working
   sets are read before any new rule is applied. Nothing here changes a program; decisions are only recorded. ---- */
const WUR = { filter: "todo", open: new Set() };
function wurLine(raw) {
  const s = raw.replace(/^[\s\-–•*]+/, "").trim(); if (!s) return null;
  let m;
  if ((m = s.match(/^warm\s*-?\s*ups?(?:\s*sets?)?\s*[:\-–]?\s*(.*)$/i))) return { k: "WU", rest: m[1], raw: s };
  if ((m = s.match(/^working(?:\s*sets?)?\s*[:\-–]\s*(.*)$/i)) || (m = s.match(/^working(?:\s*sets?)?\s*$/i))) return { k: "WORK", rest: m[1] || "", raw: s };
  if ((m = s.match(/^work(?:ing)?\s+up\s+to\b([^:]*):\s*(.*)$/i))) return { k: "UPTO", rest: m[2], label: m[1].trim(), raw: s };
  if ((m = s.match(/^(\d+(?:\s*[-–]\s*\d+)?)\s*[x×]\s*\(?[0-9a-z]/i))) {
    const at = s.indexOf("@"), load = at < 0 ? "" : s.slice(at + 1).trim();
    let t = "set";
    if (at >= 0 && !load) t = "set@blank";
    else if (/light|empty|bar\b/i.test(load)) t = "set@light";
    else if (/progressive/i.test(s)) t = "set-progressive";
    else if (/%/.test(load)) t = "set@%";
    else if (/rm\b|today/i.test(load)) t = "set@RM";
    else if (/rpe|rir/i.test(load)) t = "set@RPE";
    else if (/\d\s*(lb|kg|#)?\s*$/i.test(load)) t = "set@weight";
    else if (load) t = "set@words";
    return { k: t, raw: s, set: true, loaded: /^set@(%|RM|RPE|weight)$/.test(t) };
  }
  return { k: "text", raw: s };
}
function wurLines(cell) {
  const out = [];
  for (const raw of String(cell).split(/\n+/)) {
    const L = wurLine(raw); if (!L) continue;
    out.push(L);
    if ((L.k === "WU" || L.k === "WORK" || L.k === "UPTO") && L.rest) { const R = wurLine(L.rest); if (R && R.set) { R.inline = true; out.push(R); } }
  }
  return out;
}
const WUR_LABEL = { WU: "Warm-up:", WORK: "Working:", UPTO: "Work up to:", "set": "N×N", "set@blank": "N×N @ (blank)", "set@light": "N×N @ light/empty", "set-progressive": "N×N progressive", "set@RM": "N×N @ RM", "set@%": "N×N @ %", "set@RPE": "N×N @ RPE", "set@weight": "N×N @ weight", "set@words": "N×N @ words" };
function wurSig(lines) {
  const ks = []; for (const L of lines) { if (L.k === "text") continue; const k = L.k; if (ks.length && ks[ks.length - 1].k === k) ks[ks.length - 1].n++; else ks.push({ k, n: 1 }); }
  return ks.map((x) => WUR_LABEL[x.k] || x.k).join(" → "); // repeats count once, so 3 or 4 warm-up lines are the same pattern
}
// Which cells to review: anything that names a warm-up or working sets, works up to something, or has sets with a blank/light load
function wurRelevant(lines, cell) { return lines.some((L) => ["WU", "WORK", "UPTO", "set@blank", "set@light", "set-progressive"].includes(L.k)) || !!P.textWarmup(cell, []); }
// How the app reads it today (same steps as compile)
function wurCurrent(cell) {
  const rx = P.parsePrescription(cell), asText = rx.errors.length || rx.loose, tw = asText ? P.textWarmup(cell, rx.groups) : null;
  return { warm: tw ? tw.warmup : "", work: (tw ? tw.groups : rx.groups).map((g) => P.groupText(g)), shownAsText: !!asText };
}
// The proposed reading: lines under "Warm-up" are warm-up until "Working"; blank/light/progressive sets before the
// first loaded set are warm-up; "Work up to" sets with a load are working, blank ones warm-up.
function wurProposed(lines) {
  let mode = null, seenLoaded = false; const warm = [], work = [], flags = [];
  for (const L of lines) {
    if (L.k === "WU") { mode = "wu"; continue; } if (L.k === "WORK") { mode = "work"; continue; } if (L.k === "UPTO") { mode = "upto"; continue; }
    if (!L.set) continue;
    const easy = ["set@blank", "set@light", "set-progressive"].includes(L.k);
    let role;
    if (mode === "wu") role = "warm";
    else if (mode === "work") role = "work";
    else if (mode === "upto") role = easy ? "warm" : "work";
    else role = easy && !seenLoaded ? "warm" : "work";
    if (role === "work" && easy && L.k !== "set-progressive") flags.push(`“${L.raw}” has no weight but reads as working`);
    if (role === "warm" && L.loaded) flags.push(`“${L.raw}” has a load but reads as warm-up`);
    if (L.loaded) seenLoaded = true;
    (role === "warm" ? warm : work).push(L.raw);
  }
  if (!work.length) flags.push("No working sets found");
  const workTxt = work.map((t) => { const r = P.parsePrescription(t); return r.groups.length && !r.errors.length ? r.groups.map((g) => P.groupText(g)).join(" · ") : `“${t}” (as written)`; });
  return { warm, work: workTxt, flags };
}
function wurGroups() {
  const by = new Map();
  for (const p of db.programs) for (const d of p.days || []) for (const b of d.blocks || []) (b.weeks || []).forEach((cell, w) => {
    if (typeof cell !== "string" || !cell.trim()) return;
    const lines = wurLines(cell); if (!wurRelevant(lines, cell)) return;
    const sig = wurSig(lines) || "(warm-up named in a sentence)";
    let g = by.get(sig); if (!g) by.set(sig, (g = { sig, n: 0, ex: new Map(), progs: new Set() }));
    g.n++; g.progs.add(p.id);
    const key = cell.trim(); let e = g.ex.get(key); if (!e) g.ex.set(key, (e = { cell: key, lines, n: 0, where: [] })); e.n++;
    if (e.where.length < 3) e.where.push(`${p.name}${p.clientId && client(p.clientId) ? " · " + client(p.clientId).name : p.clientId ? "" : " (saved)"} · ${exMeta(b.ex).name} · wk ${w + 1}`);
  });
  return [...by.values()].sort((a, b) => b.n - a.n);
}
const WUR_V = { proposed: "Proposed reading is right", current: "Current reading is right", rule: "Needs another rule" };
function wurCardHTML(g, i) {
  const dec = (db.wuReview || {})[g.sig] || {}, exs = [...g.ex.values()].sort((a, b) => b.n - a.n), all = WUR.open.has(g.sig), shown = all ? exs.slice(0, 40) : exs.slice(0, 3);
  const diff = (c, pr) => !!c.warm !== pr.warm.length > 0 || c.work.join("|") !== pr.work.join("|"); // highlight where the two readings differ
  return `<section class="panel wur${dec.v ? " done" : ""}" data-sig="${esc(g.sig)}">
    <div class="row"><div class="grow"><div class="eyebrow">Pattern ${i + 1} · ${g.n} cell${g.n === 1 ? "" : "s"} · ${g.ex.size} different text${g.ex.size === 1 ? "" : "s"} · ${g.progs.size} program${g.progs.size === 1 ? "" : "s"}</div><h3 class="wur-sig">${esc(g.sig)}</h3></div>${dec.v ? `<span class="pill accent">${esc(WUR_V[dec.v])}</span>` : ""}</div>
    ${shown.map((e) => { const c = wurCurrent(e.cell), pr = wurProposed(e.lines); return `<div class="wur-ex">
      <div><div class="dw-k">Coach wrote${e.n > 1 ? ` · ${e.n} times` : ""}</div><pre class="wur-raw">${esc(e.cell)}</pre><div class="sub">${e.where.map(esc).join("<br>")}</div></div>
      <div><div class="dw-k">Read today</div><div><b>Warm-up:</b> ${c.warm ? esc(c.warm) : `<span class="sub">none</span>`}</div><div><b>Working:</b> ${c.work.length ? c.work.map(esc).join(" · ") : `<span class="sub">none</span>`}</div>${c.shownAsText ? `<div class="sub">Client sees the text as written</div>` : ""}</div>
      <div${diff(c, pr) ? ` class="wur-chg"` : ""}><div class="dw-k">Proposed</div><div><b>Warm-up:</b> ${pr.warm.length ? pr.warm.map(esc).join(" · ") : `<span class="sub">none</span>`}</div><div><b>Working:</b> ${pr.work.length ? pr.work.map(esc).join(" · ") : `<span class="sub">none</span>`}</div>${pr.flags.map((f) => `<div class="flag pain">${esc(f)}</div>`).join("")}</div>
    </div>`; }).join("")}
    ${exs.length > 3 ? `<button class="btn small ghost" data-act="wur-more" data-sig="${esc(g.sig)}">${all ? "Show fewer" : `Show all ${Math.min(exs.length, 40)}${exs.length > 40 ? " of " + exs.length : ""} examples`}</button>` : ""}
    <div class="row wur-dec">${Object.entries(WUR_V).map(([k, t]) => `<button class="btn small${dec.v === k ? " primary" : ""}" data-act="wur-set" data-v="${k}" aria-pressed="${dec.v === k}">${t}</button>`).join("")}${dec.v ? `<button class="btn small ghost" data-act="wur-set" data-v="">Clear</button>` : ""}</div>
    <input class="in wur-note" data-sig="${esc(g.sig)}" placeholder="Note (e.g. lines after “Work up to” are warm-ups except the last)" value="${esc(dec.note || "")}">
    ${dec.by ? `<div class="sub">${esc(dec.by)} · ${esc(dec.at || "")}</div>` : ""}
  </section>`;
}
// Why a client's program shows nothing on their calendar (and in their app), in plain words, or "" when it does.
function whyEmpty(p) {
  if (p.ended || p.schedule === "flexible") return "";
  if (P.compile(p).weeks.some((w) => w.days.length)) return "";
  const filled = (p.days || []).some((d) => (d.blocks || []).some((b) => (b.weeks || []).some((c) => String(c || "").trim())));
  if (!filled) return "No exercises are filled in yet, so nothing is on the calendar. Type sets into the weeks below (e.g. 3x10).";
  if (p.schedule === "dated") return "This program is set to “On dates picked on the calendar”, but no dates are picked yet, so nothing shows on the calendar. Change Schedule to “On set days of the week” (and pick each day’s weekday), or use “+ Assign program” on the client page to place the workouts.";
  if (!p.startDate) return "There’s no start date, so nothing is on the calendar. Pick a start date above.";
  return "Nothing lands on the calendar yet. Check the start date and each day’s weekday.";
}
function whyEmptyHTML(p) { const w = whyEmpty(p); return w ? `<div class="why-empty">${esc(w)}</div>` : ""; }
function renderWarmups() {
  setNav("settings");
  const gs = wurGroups(), rv = db.wuReview || {}, done = gs.filter((g) => rv[g.sig] && rv[g.sig].v).length, cells = gs.reduce((s, g) => s + g.n, 0);
  const list = gs.map((g, i) => ({ g, i })).filter(({ g }) => WUR.filter === "all" || (WUR.filter === "done") === !!(rv[g.sig] && rv[g.sig].v));
  $("#view").innerHTML = `<div class="row"><h1 class="grow">Warm-up review</h1><a class="btn small ghost" href="#settings">Back to settings</a></div>
    <p class="sub" style="max-width:820px">Every prescription that mentions warm-ups, working sets, “work up to”, or sets with no weight, grouped by shape (numbers and coaching cues are ignored, so “Warmup: 4x5 progressive / Working: 3x5 @ 80%” and “Warm-up: 3x8 progressive / Working: 2x8 @ 70%” are one pattern). For each pattern, compare how the app reads it today with the proposed reading and pick which is right. <b>Nothing changes in any program or app yet</b>; your answers decide which rules get built.</p>
    <div class="row"><span class="sub grow">${gs.length} patterns · ${cells} cells · <b>${done} reviewed</b></span>${[["todo", "To review"], ["done", "Reviewed"], ["all", "All"]].map(([k, t]) => `<button class="btn small${WUR.filter === k ? " primary" : ""}" data-act="wur-filter" data-f="${k}">${t}</button>`).join("")}</div>
    ${list.length ? list.map(({ g, i }) => wurCardHTML(g, i)).join("") : `<div class="empty">${WUR.filter === "todo" ? "All patterns reviewed. 🎉" : "Nothing here yet."}</div>`}`;
}
function wurSet(sig, patch) {
  db.wuReview = db.wuReview || {}; const cur = db.wuReview[sig] || {};
  const nx = { ...cur, ...patch, by: me().name, at: todayISO() }; if (!nx.v && !nx.note) delete db.wuReview[sig]; else db.wuReview[sig] = nx; save();
}
/* ---- TrueCoach history import: a client's TrueCoach workout log (.txt) → their workout history here ---- */
const TC = window.PPTrueCoach;
const tcNorm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const tcHash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };
function tcMatch(name) {
  const n = tcNorm(name), all = allEx().filter((x) => x.kind !== "question");
  const hit = all.find((x) => tcNorm(x.name) === n) || all.find((x) => tcNorm(x.name) === n.replace(/s$/, "") || tcNorm(x.name).replace(/s$/, "") === n);
  return hit ? hit.id : "";
}
function tcOpen(cid) { UI.tc = { cid, log: null, err: "", map: {} }; openModal(`<div id="tc-box">${tcBodyHTML()}</div>`); }
function tcRedraw() { const el = $("#tc-box"); if (el) keepScroll(() => { el.innerHTML = tcBodyHTML(); }); }
const tcImported = (cid) => db.logs.filter((l) => l.clientId === cid && l.source === "truecoach");
function tcSetsText(sets, units) {
  const one = (x) => (x.s ? P.mmss(x.s) : x.w ? `${x.r || "?"} @ ${fmtW(x.w)}` : `${x.r} reps`);
  const w = sets.filter((x) => x.t === "w"), n = sets.filter((x) => x.t !== "w");
  return [w.length ? `<span class="sub">warm-up ${esc(P.groupSets(w.map(one)).join(", "))}</span>` : "", esc(P.groupSets(n.map(one)).join(", "))].filter(Boolean).join(" · ") + (units === "kg" && sets.some((x) => x.w) ? " kg" : "");
}
function tcBodyHTML() {
  const T = UI.tc; if (!T) return ""; const c = client(T.cid), had = tcImported(T.cid);
  const top = `<div class="row"><h2 class="grow">Import TrueCoach history · ${esc(c.name)}</h2><button class="btn small ghost" data-act="modal-close">Close</button></div>`;
  const undo = had.length ? `<div class="cnote row"><span class="grow">${had.length} workout${had.length === 1 ? "" : "s"} from TrueCoach already imported for ${esc(c.name)}. Importing the same file again updates them (no duplicates).</span><button class="btn small danger" data-act="tc-remove">Remove imported history</button></div>` : "";
  if (!T.log) return `${top}${undo}
    <p class="sub">In TrueCoach, download the client’s <b>workout log</b> (a .txt file) and pick it here. You’ll see what will come over before anything is saved.</p>
    <input class="in" type="file" id="tc-file" accept=".txt,text/plain">${T.err ? `<p class="flag pain">${esc(T.err)}</p>` : ""}`;
  const L = T.log, done = L.workouts.filter((w) => w.status === "completed"), missed = L.workouts.length - done.length;
  const names = new Map(); for (const w of done) for (const e of w.exercises) if (e.result) names.set(e.name, (names.get(e.name) || 0) + 1);
  const plan = tcPlan(), nEx = plan.reduce((s, w) => s + w.exercises.length, 0), withSets = plan.reduce((s, w) => s + w.exercises.filter((e) => e.sets.length).length, 0);
  const noRes = done.reduce((s, w) => s + w.exercises.filter((e) => !e.result).length, 0), newEx = [...names.keys()].filter((n) => !T.map[n]).length;
  const mism = L.name && tcNorm(L.name) !== tcNorm(c.name);
  return `${top}${undo}
    ${mism ? `<div class="why-empty"><b>Check the name:</b> this file is for “${esc(L.name)}”, and you’re importing into ${esc(c.name)}.</div>` : ""}
    <p><b>${plan.length} workouts to import</b>, ${esc(tcRange(plan.map((w) => w.src.date)))}. <span class="sub">${done.length} were completed in TrueCoach${done.length > plan.length ? ` (${done.length - plan.length} with nothing written are left out)` : ""}${missed ? `; ${missed} missed ones are left out` : ""}.</span><br>
      <span class="sub">${nEx} exercise entries: ${withSets} with sets read from what ${esc(c.name)} wrote, ${nEx - withSets} kept as a note only. ${noRes} with nothing written are left out. What they wrote is always kept as the exercise note, and TrueCoach’s prescription shows as the plan.</span></p>
    <details class="panel" ${UI.tcExOpen ? "open" : ""} id="tc-ex"><summary><b>Exercises (${names.size})</b> <span class="sub">${names.size - newEx} matched to your list${newEx ? `, ${newEx} will be added as new exercises` : ""}. Change any match below.</span></summary>
      <datalist id="tc-exlist">${allEx().filter((x) => x.kind !== "question").sort((a, b) => a.name.localeCompare(b.name)).map((x) => `<option value="${esc(x.name)}">`).join("")}</datalist>
      <div class="tc-map">${[...names.entries()].sort((a, b) => b[1] - a[1]).map(([n, k]) => `<div class="tc-row"><span><b>${esc(n)}</b> <span class="sub">×${k}</span></span><span>→</span><input class="in tc-m" list="tc-exlist" data-n="${esc(n)}" value="${esc(T.map[n] ? exMeta(T.map[n]).name : "")}" placeholder="New exercise: ${esc(n)}"></div>`).join("")}</div>
    </details>
    <h3>Preview</h3>
    <div class="tc-prev">${plan.slice(0, UI.tcAll ? 400 : 6).map((w) => `<div class="tc-w"><div class="eyebrow">${esc(dateLabel(w.src.date))} · ${esc(w.src.title)}</div>
      ${w.exercises.map((e) => `<div class="tc-e"><span><b>${esc(e.name)}</b>${e.isNew ? ` <span class="pill">new</span>` : ""}</span><span>${e.sets.length ? tcSetsText(e.sets, w.units) : `<span class="sub">note only</span>`}${e.how === "as-rx" ? ` <span class="sub">(as prescribed)</span>` : e.how === "weight" ? ` <span class="sub">(weight for the planned sets)</span>` : ""}</span><span class="sub tc-raw">${esc(e.result)}</span></div>`).join("")}</div>`).join("")}</div>
    ${plan.length > 6 ? `<button class="btn small ghost" data-act="tc-all">${UI.tcAll ? "Show fewer" : `Show all ${plan.length}`}</button>` : ""}
    <div class="row" style="margin-top:12px"><button class="btn ghost" data-act="tc-reset">Pick another file</button><span class="grow"></span><button class="btn primary" data-act="tc-go" ${plan.length ? "" : "disabled"}>Import ${plan.length} workout${plan.length === 1 ? "" : "s"}</button></div>`;
}
function tcRange(dates) {
  const d = [...dates].sort(); if (!d.length) return "";
  const f = (x) => new Date(x + "T12:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  return d.length === 1 ? f(d[0]) : `${f(d[0])} to ${f(d[d.length - 1])}`;
}
function tcPlan() {
  const T = UI.tc, c = client(T.cid), units = (c && c.units) || "lb";
  return T.log.workouts.filter((w) => w.status === "completed").sort((a, b) => a.date.localeCompare(b.date)).map((w) => ({ src: w, units, exercises: w.exercises.filter((e) => e.result).map((e) => {
    const r = TC.parseResult(e.result, e.rx), id = T.map[e.name] || "";
    return { ...e, ...r, exId: id, isNew: !id, name: id ? exMeta(id).name : e.name };
  }) })).filter((w) => w.exercises.length);
}
function tcLoad(text) {
  const T = UI.tc; let L; try { L = TC.parseLog(text); } catch (e) { L = null; }
  if (!L || !L.workouts.length) { T.err = "That doesn’t look like a TrueCoach workout log. Pick the .txt file TrueCoach gives you for a client’s workout history."; tcRedraw(); return; }
  T.log = L; T.err = ""; T.map = {};
  for (const w of L.workouts) for (const e of w.exercises) if (!(e.name in T.map)) T.map[e.name] = tcMatch(e.name);
  tcRedraw();
}
async function tcImport() {
  const T = UI.tc, cid = T.cid, plan = tcPlan(), made = [];
  const logs = plan.map((w) => {
    const exercises = w.exercises.map((e) => {
      let id = e.exId;
      if (!id) { // a new exercise, added to the gym's list once (shared by every workout that uses it)
        id = "tcn_" + e.name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40);
        if (!db.custom[id] || db.custom[id].deleted) { db.custom[id] = { id, name: e.name, muscle: "Other", kind: "other", track: "wr", fields: ["w", "r"] }; made.push(id); }
      }
      const m = exMeta(id), used = new Set(e.sets.flatMap((x) => Object.keys(x).filter((k) => ["w", "r", "s"].includes(k))));
      const fields = used.size ? ["w", "r", "s"].filter((k) => used.has(k) || (k === "r" && used.has("w"))) : m.fields || ["w", "r"];
      return { ex: id, name: m.name, kind: m.kind || "other", muscle: m.muscle || "Other", track: m.track || "wr", fields, group: /\d/.test(e.label) ? e.label[0] : null, sets: e.sets, note: e.result,
        rx: { ex: id, note: "", rest: 0, sets: 0, text: e.rx || "", group: null, pause: "", tempo: "", video: "", fields, format: null, groups: [], warmup: "", warmupSets: false } };
    });
    const volume = Math.round(exercises.reduce((s, e) => s + e.sets.filter((x) => x.t !== "w").reduce((a, x) => a + (x.w || 0) * (x.r || 0), 0), 0));
    return { v: 3, id: "tc" + tcHash(cid + "|" + w.src.date + "|" + w.src.title), date: new Date(w.src.date + "T12:00:00").toISOString(), name: w.src.title, note: "", source: "truecoach",
      units: w.units, volume, minutes: 0, routine: null, maxes: [], exercises, clientId: cid };
  });
  const seen = new Set(); for (const l of logs) { while (seen.has(l.id)) l.id += "x"; seen.add(l.id); } // two workouts with the same date and title
  if (db.cloud) {
    for (let i = 0; i < logs.length; i += 200) {
      const { error } = await Cloud.client().from("workouts").upsert(logs.slice(i, i + 200).map(logRow));
      if (error) { toast("Import stopped: " + Cloud.friendly(error) + (i ? ` (${i} workouts were saved; importing again finishes it without duplicates)` : "")); return; }
    }
  }
  const ids = new Set(logs.map((l) => l.id)); db.logs = db.logs.filter((l) => !ids.has(l.id)).concat(logs);
  save(); closeModal(); route();
  toast(`Imported ${logs.length} workouts from TrueCoach${made.length ? ` and added ${made.length} exercises` : ""}.`, { act: "tc-undo", label: "Undo", data: cid });
  UI.tcLast = { cid, ids: [...ids], made };
}
async function tcRemove(cid, ids, made) {
  const gone = ids ? new Set(ids) : new Set(tcImported(cid).map((l) => l.id));
  if (db.cloud && gone.size) { const all = [...gone]; for (let i = 0; i < all.length; i += 200) { const { error } = await Cloud.client().from("workouts").delete().in("id", all.slice(i, i + 200)); if (error) { toast("Couldn’t remove them: " + Cloud.friendly(error)); return; } } }
  db.logs = db.logs.filter((l) => !gone.has(l.id));
  for (const id of made || []) if (!db.logs.some((l) => (l.exercises || []).some((e) => e.ex === id)) && !exUses(id).length) delete db.custom[id];
  save(); closeModal(); route(); toast(`Removed ${gone.size} imported workout${gone.size === 1 ? "" : "s"}.`);
}
/* ---- Upload program: the PPG Program Upload Template (.xlsx or .csv) → a saved program, after a preview ---- */
const SH = window.PPSheet;
function upMatch(name) {
  const n = tcNorm(name); if (!n) return "";
  const live = allEx().filter((x) => x.kind !== "question"), hit = live.find((x) => tcNorm(x.name) === n);
  if (hit) return hit.id;
  const gone = allEx(true).find((x) => x.deleted && x.mergedInto && tcNorm(x.name) === n); // merged away: use the exercise it was merged into
  return gone && !exMeta(gone.mergedInto).deleted ? gone.mergedInto : "";
}
async function upLoad(file) {
  let rows;
  try {
    if (/\.xlsx$/i.test(file.name)) {
      const sheets = await SH.readXlsx(await file.arrayBuffer());
      const sh = sheets.find((x) => tcNorm(x.name) === "program") || sheets[0]; if (!sh) throw new Error("empty");
      rows = sh.rows;
    } else if (/\.(xls|numbers|ods)$/i.test(file.name)) { toast("Save it as .xlsx or .csv first (File → Download → Microsoft Excel or CSV)."); return; }
    else rows = SH.parseCSV(await file.text());
  } catch (e) { toast("Couldn’t read that file. Upload the template as .xlsx or .csv."); return; }
  const res = SH.readProgram(rows, P), map = {};
  for (const n of res.exercises || []) if (!(n in map)) map[n] = upMatch(n);
  UI.up = { file: file.name, res, map, open: {} };
  openModal(`<div id="up-box">${upBodyHTML()}</div>`);
}
function upRedraw() { const el = $("#up-box"); if (el) keepScroll(() => { el.innerHTML = upBodyHTML(); }); }
function upBodyHTML() {
  const U = UI.up; if (!U) return ""; const { res } = U, pr = res.program;
  const top = `<div class="row"><div class="grow"><div class="eyebrow">Upload program · ${esc(U.file)}</div><h2>${esc(pr && pr.name ? pr.name : "Check your spreadsheet")}</h2></div><button class="btn small ghost" data-act="modal-close">Close</button></div>`;
  const list = (xs, cls) => `<ul class="up-list ${cls}">${xs.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`;
  if (res.errors.length) return `${top}<div class="up-bad"><b>${res.errors.length} thing${res.errors.length === 1 ? "" : "s"} to fix before this can be uploaded:</b>${list(res.errors, "")}</div>
    ${res.warnings.length ? `<p class="sub"><b>Also check:</b></p>${list(res.warnings, "sub")}` : ""}
    <p class="sub">Fix them in the spreadsheet, save, and upload it again. Nothing has been saved.</p>
    <div class="row"><label class="btn primary" style="cursor:pointer">Upload the fixed file<input type="file" class="up-file" accept=".xlsx,.csv,.tsv,.txt" hidden></label></div>`;
  const names = [...new Set(res.exercises)], miss = names.filter((n) => !U.map[n]), nEx = pr.days.reduce((a, d) => a + d.blocks.length, 0);
  const unread = pr.days.flatMap((d) => d.blocks.flatMap((b) => (b.unread || []).map((u) => ({ ...u, ex: b.exName }))));
  const wdName = (w) => (w == null ? "" : P.WEEKDAYS[w]);
  return `${top}
    <p><b>${pr.weeks} week${pr.weeks === 1 ? "" : "s"} · ${pr.days.length} day${pr.days.length === 1 ? "" : "s"} · ${nEx} exercise rows</b> <span class="sub">· ${pr.schedule === "flexible" ? "in order, any day" : "on days of the week"}${pr.startDate ? " · starts " + esc(dateLabel(pr.startDate)) : ""}</span></p>
    ${res.warnings.length ? `<div class="up-warn"><b>Check ${res.warnings.length === 1 ? "this" : `these ${res.warnings.length}`}</b> (it can still be uploaded):${list(res.warnings, "")}</div>` : ""}
    <details class="panel" ${miss.length ? "open" : ""}><summary><b>Exercises</b> <span class="sub">${names.length - miss.length} of ${names.length} found in your exercise list${miss.length ? `; <b>${miss.length} not found</b>` : ""}</span></summary>
      ${miss.length ? `<p class="sub">Pick the exercise each one should be, or leave it blank to add it to the exercise list as a new exercise (equipment “other”; you can edit or merge it later on the Exercises page).</p>` : ""}
      <datalist id="up-exlist">${allEx().filter((x) => x.kind !== "question").sort((a, b) => a.name.localeCompare(b.name)).map((x) => `<option value="${esc(x.name)}">`).join("")}</datalist>
      <div class="tc-map">${[...miss, ...names.filter((n) => U.map[n])].map((n) => `<div class="tc-row"><span><b>${esc(n)}</b>${U.map[n] ? "" : ` <span class="pill warn">not found</span>`}</span><span>→</span><input class="in up-m" list="up-exlist" data-n="${esc(n)}" value="${esc(U.map[n] ? exMeta(U.map[n]).name : "")}" placeholder="New exercise: ${esc(n)}"></div>`).join("")}</div>
    </details>
    ${unread.length ? `<details class="panel"><summary><b>${unread.length} week cell${unread.length === 1 ? "" : "s"} shown to clients as written</b> <span class="sub">the app can’t read sets from them, so clients log their own sets</span></summary>
      ${list(unread.map((u) => `${u.ref} · ${u.ex}, week ${u.w}: “${u.text}”${u.bits && u.bits.length ? ` (not understood: ${u.bits.map((x) => `“${x}”`).join(", ")})` : ""}`), "sub")}</details>` : ""}
    <h3>Preview</h3>
    ${pr.days.map((d, di) => { const labels = groupLabels(d.blocks); return `<div class="up-day"><div class="row"><b class="grow">Day ${di + 1} · ${esc(d.name)}</b><span class="sub">${esc(wdName(d.weekday) || (pr.schedule === "weekly" ? "weekday picked automatically" : ""))}</span></div>
      ${d.warmup ? `<div class="sub"><b>Warm-up:</b> ${esc(d.warmup)}</div>` : ""}${d.note ? `<div class="sub"><b>Note:</b> ${esc(d.note)}</div>` : ""}${d.cooldown ? `<div class="sub"><b>Cool-down:</b> ${esc(d.cooldown)}</div>` : ""}
      <div class="up-grid" style="grid-template-columns:minmax(150px,1.4fr) repeat(${Math.min(pr.weeks, 4)},minmax(90px,1fr))"><span class="sub">Exercise</span>${Array.from({ length: Math.min(pr.weeks, 4) }, (_, w) => `<span class="sub">Week ${w + 1}</span>`).join("")}
      ${d.blocks.map((b, bi) => `<span>${labels[bi] ? `<span class="glabel">${esc(labels[bi].label)}</span> ` : ""}${esc(U.map[b.exName] ? exMeta(U.map[b.exName]).name : b.exName)}${b.rest ? ` <span class="sub">· rest ${P.mmss(b.rest)}</span>` : ""}${b.format ? ` <span class="sub">· ${esc(P.formatText(b.format))}</span>` : ""}${b.warmupSets ? ` <span class="sub">· warm-up sets${b.warmup ? " " + esc(b.warmup) : ""}</span>` : ""}${b.note ? `<br><span class="sub">${esc(b.note)}</span>` : ""}</span>${b.weeks.slice(0, 4).map((c, w) => `<span class="up-cell${(b.unread || []).some((u) => u.w === w + 1) ? " raw" : ""}">${esc(c) || `<span class="sub">–</span>`}</span>`).join("")}`).join("")}</div></div>`; }).join("")}
    ${pr.weeks > 4 ? `<p class="sub">Weeks 5–${pr.weeks} aren’t shown here; you’ll see every week in the program editor after uploading.</p>` : ""}
    <div class="row" style="margin-top:12px"><label class="btn ghost" style="cursor:pointer">Pick another file<input type="file" class="up-file" accept=".xlsx,.csv,.tsv,.txt" hidden></label><span class="grow"></span><button class="btn primary" data-act="up-go">Create saved program</button></div>`;
}
function upCreate() {
  const U = UI.up, pr = U.res.program, made = [];
  const idFor = (name, fields) => {
    if (U.map[name]) return U.map[name];
    let id = "c_" + name.toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(0, 30) + "_" + Math.random().toString(36).slice(2, 5);
    db.custom[id] = { id, name, muscle: "Other", kind: "other", track: "wr", fields: fields || ["w", "r"] }; made.push(id); U.map[name] = id; return id;
  };
  const p = { v: 2, id: pid(), clientId: null, template: true, coach: me().name, name: pr.name, weeks: pr.weeks, schedule: pr.schedule, startDate: pr.startDate || nextMonday(), notes: "", weekNotes: pr.weekNotes || [],
    days: pr.days.map((d) => ({ id: uid("d"), name: d.name, weekday: d.weekday, note: d.note, warmup: d.warmup, cooldown: d.cooldown, blocks: d.blocks.map((b) => {
      const ex = idFor(b.exName, b.fields), c = db.custom[ex] || {}, fields = b.fields && b.fields.join() !== defaultFields(ex).join() ? b.fields : null;
      return { id: uid("b"), ex, group: b.group, rest: b.rest, note: b.note, video: b.video || c.video || "", fields, format: b.format, warmupSets: b.warmupSets, ...(b.warmup ? { warmup: b.warmup } : {}), weeks: b.weeks.slice() };
    }) })) };
  if (!p.weekNotes.some(Boolean)) p.weekNotes = [];
  db.programs.push(p); save(); closeModal(); UI.up = null; UI.day = 0; UI.upLast = { id: p.id, made };
  location.hash = "#program-" + p.id;
  toast(`Created “${p.name}”${made.length ? ` and added ${made.length} new exercise${made.length === 1 ? "" : "s"}` : ""}. Check it below.`, { act: "up-undo", label: "Undo" });
}
})();
