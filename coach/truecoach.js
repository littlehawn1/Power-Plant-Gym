/* Power Plant: reads a TrueCoach "workout log" export (the .txt TrueCoach gives per client) so a coach can bring a
   client's history over. Pure parsing, no page or database code: the dashboard shows a preview and does the saving.

   The export looks like:
     Workout Log: Name / Start Date / End Date, then workouts split by "-----":
       Sunday October 15, 2023
       Title: W2D1 - Deadlift Day
       Status: completed            (or missed)
       Warmup: …                    (optional, the day's warm-up)
       A) Exercise name: prescription (can run on for several lines)
          client's result            (first line indented 3 spaces, later lines not)
       Cooldown: …
*/
(() => {
"use strict";
const MONTHS = { january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12 };
const pad = (n) => String(n).padStart(2, "0");

function parseLog(text) {
  text = String(text || "").replace(/\r\n?/g, "\n");
  const head = text.match(/^Workout Log:\s*(.+)$/m);
  const out = { name: head ? head[1].trim() : "", workouts: [] };
  for (const chunk of text.split(/\n-{5,}\s*\n/)) {
    const m = chunk.match(/^\s*(?:\w+day)\s+([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})\s*\nTitle:\s*(.*)\nStatus:\s*(\w+)/m);
    if (!m || !MONTHS[m[1].toLowerCase()]) continue;
    const date = `${m[3]}-${pad(MONTHS[m[1].toLowerCase()])}-${pad(m[2])}`;
    const w = { date, title: m[4].trim(), status: m[5].toLowerCase(), warmup: "", cooldown: "", exercises: [] };
    let cur = null, where = null;
    for (const line of chunk.slice(m.index + m[0].length).split("\n")) {
      const h = line.match(/^([A-Z]\d{0,2})\)\s+(.*)$/);
      if (h) {
        const c = h[2].indexOf(":"); // "Name: prescription"; a name can't hold ": " in TrueCoach's export
        cur = { label: h[1], name: (c >= 0 ? h[2].slice(0, c) : h[2]).replace(/\s+/g, " ").trim(), rx: [c >= 0 ? h[2].slice(c + 1).trim() : ""], result: [], inResult: false };
        w.exercises.push(cur); where = null; continue;
      }
      if (!cur && /^Warm\s*-?\s*up:/i.test(line)) { w.warmup = line.replace(/^Warm\s*-?\s*up:\s*/i, "").trim(); continue; }
      if (/^Cool\s*-?\s*down:/i.test(line)) { w.cooldown = line.replace(/^Cool\s*-?\s*down:\s*/i, "").trim(); cur = null; where = "cool"; continue; }
      if (!cur || where === "cool") continue;
      if (!cur.inResult && /^ {3}\S/.test(line)) { cur.inResult = true; cur.result.push(line.trim()); continue; }
      (cur.inResult ? cur.result : cur.rx).push(line);
    }
    for (const e of w.exercises) { e.rx = e.rx.join("\n").replace(/\n{3,}/g, "\n\n").trim(); e.result = e.result.join("\n").replace(/\n{3,}/g, "\n\n").trim(); delete e.inResult; }
    out.workouts.push(w);
  }
  return out;
}

// One set written by a client, e.g. "5@65", "3x8@5", "3 x 8 @ 7.5 lb", "2x4@@ 115", "1 x 10 no weight", "3x30s", "3x10/side"
const SET_AT = /(?:(\d+)\s*[x×*]\s*)?(\d+)(?:\s*[-–]\s*\d+)?\s*(?:reps?)?\s*(?:@+|w(?=\s*\d))\s*([\d]+(?:\.\d+)?)\s*(#|lbs?|kg|kb)?/gi;
const SET_PLAIN = /^(\d+)\s*[x×*]\s*(\d+)(?:\s*[-–]\s*\d+)?\s*(s|sec|secs|seconds|min|mins|minutes)?(?![a-z])(.*)$/i;
const AS_RX = /^(did\s+)?(it\s+)?(program\s+|sets?\s+|reps?\s+)?(as\s+(noted|written|prescribed|instructed|programmed|planned)|done|complete[d]?|finished|instructions|yes|✓|✔)\b/i;
const WEIGHT_ONLY = /^@?\s*([\d]+(?:\.\d+)?)\s*(#|lbs?|kg|kb|pounds?)?\s*(?:db|dbs|kb|each|ea)?\s*$/i;

function rxSets(rx) {
  // the working sets of a prescription ("3x10", "Working: 1x4-6 @ 70% of 5RM"): sets × reps, a weight only when written in lb/kg
  const sets = []; let mode = null;
  for (const raw of String(rx || "").split("\n")) {
    const line = raw.replace(/^[\s\-–•*]+/, "").trim(); if (!line) continue;
    if (/^warm\s*-?\s*ups?(\s*sets?)?\s*:?/i.test(line)) { mode = "w"; continue; }
    if (/^working(\s*sets?)?\s*:?/i.test(line)) { mode = "n"; const rest = line.replace(/^working(\s*sets?)?\s*:?\s*/i, ""); if (!rest) continue; }
    if (mode === "w") continue;
    const m = line.replace(/^working(\s*sets?)?\s*:?\s*/i, "").match(/^(\d+)\s*[x×*]\s*(\d+)(?:\s*[-–]\s*\d+)?(?:\s*(s|sec|secs|seconds)\b)?(?:[^@]*@\s*([\d.]+)\s*(lbs?|kg|#)\b)?/i);
    if (!m || +m[1] > 20) continue;
    for (let i = 0; i < +m[1]; i++) sets.push(m[3] ? { t: "n", s: +m[2] } : { t: "n", r: +m[2], ...(m[4] ? { w: +m[4] } : {}) });
  }
  return sets;
}

// What the client wrote → sets. Returns { sets, how, left } where how is "sets" | "as-rx" | "weight" | "none" and
// left holds the lines that weren't sets (kept as the exercise's note so nothing is lost).
function parseResult(result, rx) {
  const lines = String(result || "").split("\n").map((x) => x.trim()).filter(Boolean);
  const sets = [], left = []; let mode = "n", how = "none";
  for (let line of lines) {
    let m;
    if ((m = line.match(/^warm\s*-?\s*ups?(?:\s*sets?)?\s*:?\s*(.*)$/i))) { mode = "w"; line = m[1]; if (!line) continue; }
    if ((m = line.match(/^working(?:\s*sets?)?\s*:?\s*(.*)$/i))) { mode = "n"; line = m[1]; if (!line) continue; }
    if (/progressive/i.test(line) && !/@/.test(line)) continue; // "Warm-up: 4x5 progressive" copied from the plan
    const found = [...line.matchAll(SET_AT)];
    if (found.length) {
      for (const f of found) { const n = f[1] ? Math.min(+f[1], 20) : 1; for (let i = 0; i < n; i++) sets.push({ t: mode, r: +f[2], w: +f[3] }); }
      const rest = line.replace(SET_AT, "").replace(/[,;]/g, " ").trim(); if (rest && /[a-z]{3}/i.test(rest)) left.push(line);
      how = "sets"; continue;
    }
    if ((m = line.match(SET_PLAIN)) && +m[1] <= 20) {
      const unit = (m[3] || "").toLowerCase(), v = +m[2];
      for (let i = 0; i < +m[1]; i++) sets.push(unit ? { t: mode, s: /^m/.test(unit) ? v * 60 : v } : { t: mode, r: v });
      if (m[4] && /[a-z]{3}/i.test(m[4])) left.push(line);
      how = "sets"; continue;
    }
    if ((m = line.match(/^(\d+)\s*(reps?)?$/i)) && lines.length === 1 && rxSets(rx).length) { // "8" = reps for each planned set
      for (const s of rxSets(rx)) sets.push({ ...s, r: +m[1] }); how = "sets"; continue;
    }
    if ((m = line.match(WEIGHT_ONLY)) && !sets.length) { // "7.5" or "5#": that weight for the planned sets
      const base = rxSets(rx); if (base.length) { for (const s of base) sets.push({ ...s, w: +m[1] }); how = "weight"; continue; }
    }
    if (AS_RX.test(line) && !sets.length) { const base = rxSets(rx); if (base.length) { sets.push(...base); how = "as-rx"; } left.push(line); continue; }
    left.push(line);
  }
  return { sets, how: sets.length ? how : "none", left };
}

const api = { parseLog, parseResult, rxSets };
if (typeof window !== "undefined") window.PPTrueCoach = api;
if (typeof module !== "undefined") module.exports = api;
})();
