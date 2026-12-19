/* Power Plant: "Upload program" — a coach's spreadsheet (the PPG Program Upload Template) → a saved program.
   Reads .csv/.tsv text, or an .xlsx workbook (the "Program" tab, else the first tab) with no outside library:
   an .xlsx is a zip of XML files, unzipped with the browser's DecompressionStream.

   Layout of the Program tab (the template's exact headings; case, spaces and punctuation don't matter):
     Settings rows at the top, label in column A and value in column B:
       Program Name (required) · Weeks · Schedule ("Days of the week" | "In order, any day") · Start Date
     Then one heading row that starts with "Day", then one row per exercise, in order:
       Day (required, 1, 2, 3…)  Day Name  Weekday  Day Warm-up  Day Cool-down  Day Note
       Group  Exercise (required)  Rest  Coaching Cues  Video Link  Warm-up Sets  Warm-up Scheme
       Records  Format  Every / Work  Interval Rest  Rounds  Week 1 … Week 16
     A row with "Week Notes" in the Day column holds a note per week (shown to the client on that week's first workout).
   Day details (name, weekday, warm-up, cool-down, note) are read from the first row of that day that has them.
   Week cells use the app's prescription shorthand (see program.js); anything else is shown to the client as written. */
(() => {
"use strict";

/* ---------- CSV ---------- */
function parseCSV(text) {
  text = String(text || "").replace(/^\uFEFF/, "");
  const first = text.split(/\r?\n/, 1)[0] || "";
  const count = (c) => (first.match(new RegExp("\\" + c, "g")) || []).length;
  const sep = count("\t") > Math.max(count(","), count(";")) ? "\t" : count(";") > count(",") ? ";" : ",";
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; continue; }
    if (ch === '"' && cell === "") q = true;
    else if (ch === sep) { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += ch;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

/* ---------- XLSX (zip + XML) ---------- */
async function unzip(buf) {
  const dv = new DataView(buf), u8 = new Uint8Array(buf), files = {};
  let eocd = -1; for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("not a zip");
  const n = dv.getUint16(eocd + 10, true); let p = dv.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  for (let k = 0; k < n; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nlen)); p += 46 + nlen + xlen + clen;
    const lstart = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true), data = u8.subarray(lstart, lstart + csize);
    files[name] = { method, data };
  }
  return {
    has: (name) => !!files[name],
    async text(name) {
      const f = files[name]; if (!f) return null;
      if (f.method === 0) return dec.decode(f.data);
      const ds = new DecompressionStream("deflate-raw"), out = new Response(new Blob([f.data]).stream().pipeThrough(ds));
      return dec.decode(await out.arrayBuffer());
    },
  };
}
const xmlDoc = (s) => new DOMParser().parseFromString(s, "application/xml");
const byTag = (el, tag) => [...el.getElementsByTagName(tag)];
const colIndex = (ref) => { const m = String(ref).match(/^([A-Z]+)/); let n = 0; for (const c of m ? m[1] : "A") n = n * 26 + (c.charCodeAt(0) - 64); return n - 1; };
async function readXlsx(buf) {
  const z = await unzip(buf);
  const wb = xmlDoc(await z.text("xl/workbook.xml")), rels = xmlDoc(await z.text("xl/_rels/workbook.xml.rels") || "<r/>");
  const target = {}; for (const r of byTag(rels, "Relationship")) target[r.getAttribute("Id")] = r.getAttribute("Target");
  const sst = z.has("xl/sharedStrings.xml") ? byTag(xmlDoc(await z.text("xl/sharedStrings.xml")), "si").map((si) => byTag(si, "t").map((t) => t.textContent).join("")) : [];
  const sheets = [];
  for (const s of byTag(wb, "sheet")) {
    const rid = s.getAttribute("r:id") || s.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id");
    let path = target[rid] || ""; path = path.startsWith("/") ? path.slice(1) : "xl/" + path.replace(/^\.\//, "");
    const x = await z.text(path); if (!x) continue;
    const rows = [];
    for (const r of byTag(xmlDoc(x), "row")) {
      const ri = (+r.getAttribute("r") || rows.length + 1) - 1, row = rows[ri] = rows[ri] || [];
      for (const c of byTag(r, "c")) {
        const t = c.getAttribute("t"), v = byTag(c, "v")[0], is = byTag(c, "is")[0];
        let val = t === "s" ? sst[+(v && v.textContent)] : t === "inlineStr" ? (is ? byTag(is, "t").map((e) => e.textContent).join("") : "") : t === "b" ? (v && v.textContent === "1" ? "TRUE" : "FALSE") : v ? v.textContent : "";
        row[colIndex(c.getAttribute("r"))] = val == null ? "" : String(val);
      }
    }
    for (let i = 0; i < rows.length; i++) { rows[i] = rows[i] || []; for (let j = 0; j < rows[i].length; j++) if (rows[i][j] == null) rows[i][j] = ""; }
    sheets.push({ name: s.getAttribute("name"), rows });
  }
  return sheets;
}

/* ---------- the template's columns ---------- */
const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
const COLS = {
  day: ["day", "daynumber", "day#"], dayName: ["dayname"], weekday: ["weekday", "dayoftheweek"], dayWarmup: ["daywarmup"], dayCooldown: ["daycooldown"], dayNote: ["daynote", "daynotes"],
  group: ["group", "supersetcircuit", "supersetgroup"], exercise: ["exercise", "exercisename"], rest: ["rest"], cues: ["coachingcues", "cues", "coachingnotes"], video: ["videolink", "video"],
  warmupSets: ["warmupsets"], warmupScheme: ["warmupscheme"], records: ["records", "clientrecords"], format: ["format"], every: ["everywork", "every", "work"], irest: ["intervalrest"], rounds: ["rounds"],
};
const COL_OF = {}; for (const [k, names] of Object.entries(COLS)) for (const n of names) COL_OF[n] = k;
const WEEKDAYS = { sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, wednesday: 3, thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6 };
const RECORDS = { weight: "w", bandcolour: "b", bandcolor: "b", band: "b", reps: "r", time: "s", distance: "d", height: "h" };
const MAX_WEEKS = 16;
const cellRef = (r, c) => { let s = "", n = c + 1; while (n) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s + (r + 1); };
const parseTime = (v) => { const s = String(v || "").trim().toLowerCase(); if (!s) return 0; let m;
  if ((m = s.match(/^0?\.\d+$/))) { // a spreadsheet turned "2:00" into a clock time (part of a day): 2:00 reads as 2 hours, so whole hours mean minutes
    const sec = Math.round(+s * 86400); return sec >= 3600 && sec % 60 === 0 ? sec / 60 : sec; }
  if ((m = s.match(/^(\d+):(\d{1,2})$/))) return +m[1] * 60 + +m[2];
  if ((m = s.match(/^(\d+(?:\.\d+)?)\s*(s|sec|secs|seconds?)?$/))) return Math.round(+m[1]);
  if ((m = s.match(/^(\d+(?:\.\d+)?)\s*(m|min|mins|minutes?)$/))) return Math.round(+m[1] * 60);

  return NaN; };
function parseDate(v) {
  const s = String(v || "").trim(); let m; if (!s) return "";
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  if ((m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/))) { const y = m[3].length === 2 ? "20" + m[3] : m[3]; return `${y}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`; } // US month/day/year
  if (/^\d{5}(\.\d+)?$/.test(s)) { const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(+s) * 864e5); return d.toISOString().slice(0, 10); } // spreadsheet date number
  return null;
}

/* rows (array of arrays of strings) → { program, errors, warnings, exercises } ; P = PPProgram */
function readProgram(rows, P) {
  const errors = [], warnings = [], s = (v) => String(v == null ? "" : v).trim();
  const hdr = rows.findIndex((r) => norm(r[0]) === "day" || norm(r[0]) === "daynumber");
  if (hdr < 0) return { errors: ["Couldn’t find the heading row. The row with the column headings must start with “Day” in column A (as in the template)."], warnings, program: null };
  const settings = {};
  for (let i = 0; i < hdr; i++) { const k = norm(rows[i][0]); if (k) settings[k] = { v: s(rows[i][1]), ref: cellRef(i, 1) }; }
  const name = settings.programname ? settings.programname.v : "";
  if (!name) errors.push("Program Name is empty. Put the name in cell B1 (next to “Program Name”).");
  // columns
  const col = {}, weekCol = {}, unknown = [];
  rows[hdr].forEach((h, c) => {
    const n = norm(h); if (!n) return;
    let m; if ((m = n.match(/^(?:week|wk)(\d+)$/))) { const w = +m[1]; if (w < 1 || w > MAX_WEEKS) errors.push(`Column “${s(h)}” (${cellRef(hdr, c)}): weeks go from Week 1 to Week ${MAX_WEEKS}.`); else weekCol[w] = c; return; }
    if (COL_OF[n]) { if (col[COL_OF[n]] != null) errors.push(`Two columns are called “${s(h)}”. Delete one.`); col[COL_OF[n]] = c; return; }
    unknown.push(s(h));
  });
  if (unknown.length) warnings.push(`Ignored column${unknown.length === 1 ? "" : "s"} the upload doesn’t use: ${unknown.map((x) => `“${x}”`).join(", ")}.`);
  if (col.day == null) errors.push("There’s no “Day” column.");
  if (col.exercise == null) errors.push("There’s no “Exercise” column.");
  const wkNums = Object.keys(weekCol).map(Number).sort((a, b) => a - b);
  if (!wkNums.length) errors.push("There are no week columns. The headings should be “Week 1”, “Week 2” and so on.");
  if (col.day == null || col.exercise == null || !wkNums.length) return { errors, warnings, program: null }; // can't read the rows without these
  const get = (r, k) => (col[k] == null ? "" : s(r[col[k]]));
  // weeks
  let lastUsed = 0; for (let i = hdr + 1; i < rows.length; i++) for (const w of wkNums) if (s(rows[i][weekCol[w]])) lastUsed = Math.max(lastUsed, w);
  let weeks = lastUsed;
  if (settings.weeks && settings.weeks.v) {
    const n = Math.round(+settings.weeks.v);
    if (!(n >= 1 && n <= MAX_WEEKS)) errors.push(`Weeks (${settings.weeks.ref}) must be a number from 1 to ${MAX_WEEKS}.`);
    else { if (n < lastUsed) warnings.push(`Weeks is ${n}, but there are prescriptions up to Week ${lastUsed}. Weeks after ${n} are left out.`); weeks = n; }
  }
  if (!weeks) errors.push("Every week cell is empty. Fill in at least Week 1.");
  // schedule and start date
  let schedule = "weekly";
  if (settings.schedule && settings.schedule.v) {
    const v = norm(settings.schedule.v);
    if (/daysoftheweek|weekly|setdays/.test(v)) schedule = "weekly";
    else if (/inorder|anyday|flexible/.test(v)) schedule = "flexible";
    else errors.push(`Schedule (${settings.schedule.ref}) must be “Days of the week” or “In order, any day”.`);
  }
  let startDate = "";
  if (settings.startdate && settings.startdate.v) { startDate = parseDate(settings.startdate.v); if (startDate === null) { errors.push(`Start Date (${settings.startdate.ref}) isn’t a date. Use YYYY-MM-DD, e.g. 2027-01-04.`); startDate = ""; } }
  // rows → days and blocks
  const days = new Map(), weekNotes = [], exercises = [];
  const dayField = (d, key, v, ref, label) => { if (!v) return; if (d[key] == null || d[key] === "") d[key] = v; else if (d[key] !== v) warnings.push(`${label} for Day ${d.n} is different in ${ref}; the first one (“${d[key]}”) is used.`); };
  for (let i = hdr + 1; i < rows.length; i++) {
    const r = rows[i]; if (!r || r.every((x) => !s(x))) continue;
    const dayRaw = get(r, "day"), ex = get(r, "exercise"), ref = (k) => cellRef(i, col[k]);
    if (/^weeknotes?$/.test(norm(dayRaw))) { for (const w of wkNums) if (w <= weeks && s(r[weekCol[w]])) weekNotes[w - 1] = s(r[weekCol[w]]); continue; }
    if (!dayRaw && !ex) { if (wkNums.some((w) => s(r[weekCol[w]]))) errors.push(`Row ${i + 1} has prescriptions but no Day or Exercise.`); continue; }
    const dn = +dayRaw;
    if (!dayRaw) { errors.push(`Row ${i + 1} (“${ex}”) has no Day number (${ref("day")}).`); continue; }
    if (!(Number.isInteger(dn) && dn >= 1 && dn <= 14)) { errors.push(`Day “${dayRaw}” (${ref("day")}) must be a whole number: 1, 2, 3…`); continue; }
    let d = days.get(dn); if (!d) days.set(dn, (d = { n: dn, name: "", weekday: null, warmup: "", cooldown: "", note: "", blocks: [] }));
    dayField(d, "name", get(r, "dayName"), ref("dayName"), "Day Name");
    const wdRaw = get(r, "weekday");
    if (wdRaw) { const wd = WEEKDAYS[norm(wdRaw)]; if (wd == null) errors.push(`Weekday “${wdRaw}” (${ref("weekday")}) isn’t a day of the week. Use Mon, Tue, Wed, Thu, Fri, Sat or Sun.`); else if (d.weekday == null) d.weekday = wd; else if (d.weekday !== wd) warnings.push(`Weekday for Day ${dn} is different in ${ref("weekday")}; the first one is used.`); }
    dayField(d, "warmup", get(r, "dayWarmup"), ref("dayWarmup"), "Day Warm-up");
    dayField(d, "cooldown", get(r, "dayCooldown"), ref("dayCooldown"), "Day Cool-down");
    dayField(d, "note", get(r, "dayNote"), ref("dayNote"), "Day Note");
    if (!ex) { if (wkNums.some((w) => s(r[weekCol[w]]))) errors.push(`Row ${i + 1} has prescriptions but no Exercise (${ref("exercise")}).`); continue; } // a row with only day details is fine
    const b = { row: i + 1, exName: ex, group: null, rest: 0, note: get(r, "cues"), video: get(r, "video"), fields: null, format: null, warmupSets: false, weeks: [] };
    const g = get(r, "group"); if (g) { if (!/^[a-z]{1,2}$/i.test(g)) errors.push(`Group “${g}” (${ref("group")}) must be a letter like A or B (the same letter on exercises done back to back).`); else b.group = g.toUpperCase(); }
    const rest = get(r, "rest"); if (rest) { const t = parseTime(rest); if (!(t >= 0)) errors.push(`Rest “${rest}” (${ref("rest")}) isn’t a time. Use m:ss like 2:00, or seconds like 90.`); else b.rest = t; }
    if (b.video && !/^https?:\/\//i.test(b.video)) warnings.push(`Video Link in ${ref("video")} doesn’t start with https://, so it may not play.`);
    const ws = norm(get(r, "warmupSets")), scheme = get(r, "warmupScheme");
    if (ws && !/^(yes|y|true|no|n|false)$/.test(ws)) errors.push(`Warm-up Sets “${get(r, "warmupSets")}” (${ref("warmupSets")}) must be Yes or No.`);
    if (scheme) b.warmup = scheme;
    b.warmupSets = /^(yes|y|true)$/.test(ws) || !!(scheme && !/^\s*(none|no|off|skip)\s*$/i.test(scheme));
    if (scheme && P.parseWarmup && (!P.parseWarmup(scheme) || P.parseWarmup(scheme).kind === "bad")) warnings.push(`Warm-up Scheme “${scheme}” (${ref("warmupScheme")}) isn’t in a form the app can work out, so the gym default warm-up is used.`);
    const rec = get(r, "records");
    if (rec) { const f = []; for (const part of rec.split(/[,+/&]| and /i)) { const k = RECORDS[norm(part)]; if (!norm(part)) continue; if (!k) errors.push(`Records “${rec}” (${ref("records")}): “${part.trim()}” isn’t one of Weight, Band Colour, Reps, Time, Distance, Height.`); else if (!f.includes(k)) f.push(k); } if (f.length) b.fields = f; }
    const fmt = norm(get(r, "format")), every = get(r, "every"), ir = get(r, "irest"), rounds = get(r, "rounds");
    if (fmt && !/^(regular|regularsets|sets|emom|interval|intervals)$/.test(fmt)) errors.push(`Format “${get(r, "format")}” (${ref("format")}) must be Regular, EMOM or Intervals.`);
    else if (fmt === "emom") { const e = every ? parseTime(every) : 60; const n = rounds ? Math.round(+rounds) : 10; if (!(e > 0)) errors.push(`Every / Work “${every}” (${ref("every")}) isn’t a time.`); if (!(n > 0)) errors.push(`Rounds “${rounds}” (${ref("rounds")}) must be a number.`); b.format = { t: "emom", every: e || 60, rounds: n || 10 }; }
    else if (/^interval/.test(fmt)) { const w = every ? parseTime(every) : 40, rs = ir ? parseTime(ir) : 20, n = rounds ? Math.round(+rounds) : 8; if (!(w > 0)) errors.push(`Every / Work “${every}” (${ref("every")}) isn’t a time.`); if (!(rs >= 0)) errors.push(`Interval Rest “${ir}” (${ref("irest")}) isn’t a time.`); if (!(n > 0)) errors.push(`Rounds “${rounds}” (${ref("rounds")}) must be a number.`); b.format = { t: "interval", work: w || 40, rest: rs >= 0 ? rs : 20, rounds: n || 8 }; }
    else if (every || ir || rounds) warnings.push(`Row ${i + 1}: Every / Work, Interval Rest and Rounds are only used when Format is EMOM or Intervals.`);
    for (let w = 1; w <= weeks; w++) {
      const c = weekCol[w], v = c == null ? "" : s(r[c]); b.weeks.push(v);
      if (v && !/^(skip|off|none|n\/a|-+|—)$/i.test(v)) { const rx = P.parsePrescription(v); if (rx.errors.length || !rx.groups.length) b.unread = (b.unread || []).concat({ w, ref: cellRef(i, c), text: v, bits: rx.errors }); }
    }
    if (!b.weeks.some((v) => v)) warnings.push(`“${ex}” (row ${i + 1}) has no prescription in any week, so clients never see it.`);
    d.blocks.push(b); exercises.push(ex);
  }
  if (!days.size) errors.push("No exercises found under the heading row.");
  // groups: a letter should be on neighbouring rows, and on at least two
  for (const d of days.values()) {
    const seen = {}; d.blocks.forEach((b, k) => { if (!b.group) return; (seen[b.group] = seen[b.group] || []).push(k); });
    for (const [g, ks] of Object.entries(seen)) {
      if (ks.length === 1) warnings.push(`Day ${d.n}: Group ${g} is only on “${d.blocks[ks[0]].exName}”. A superset or circuit needs the same letter on two or more exercises in a row.`);
      else if (ks[ks.length - 1] - ks[0] !== ks.length - 1) warnings.push(`Day ${d.n}: the Group ${g} exercises aren’t next to each other. Put them on neighbouring rows so they run back to back.`);
    }
  }
  const nums = [...days.keys()].sort((a, b) => a - b);
  if (nums.length && nums.some((n, i) => n !== i + 1)) warnings.push(`Day numbers skip (${nums.join(", ")}). Days are kept in this order and renumbered 1–${nums.length}.`);
  const program = { name, weeks, schedule, startDate, weekNotes: weekNotes.length ? Array.from({ length: weeks }, (_, i) => weekNotes[i] || "") : [],
    days: nums.map((n, i) => { const d = days.get(n); return { ...d, name: d.name || `Day ${i + 1}` }; }) };
  return { errors, warnings, program, exercises };
}

const api = { parseCSV, readXlsx, readProgram, parseTime, parseDate, COLS };
if (typeof window !== "undefined") window.PPSheet = api;
if (typeof module !== "undefined") module.exports = api;
})();
