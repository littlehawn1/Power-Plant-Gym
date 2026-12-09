/* QA-021 victory screen: the things a workout's total weight is compared to, each with a cartoon line drawing,
   and the shareable card (a standalone 1080×1350 image, not a screenshot). Used by app.js. */
(function (root) {
  "use strict";
  // lb each (rough, typical). The comparison is always a whole number of things.
  const L = (d) => d; // readability helper for the drawings below
  const THINGS = [
    { key: "bowling", one: "bowling ball", many: "bowling balls", lb: 14, svg: L(`<circle cx="100" cy="88" r="58"/><circle cx="82" cy="62" r="7" class="f"/><circle cx="102" cy="56" r="7" class="f"/><circle cx="96" cy="80" r="8" class="f"/><path d="M60 128 q40 18 80 0" class="thin"/>`) },
    { key: "tire", one: "car tire", many: "car tires", lb: 22, svg: L(`<circle cx="100" cy="85" r="62"/><circle cx="100" cy="85" r="34"/><circle cx="100" cy="85" r="10" class="f"/><path d="M100 23v14M100 133v14M38 85h14M148 85h14M56 41l10 10M134 119l10 10M144 41l-10 10M66 119l-10 10"/>`) },
    { key: "microwave", one: "microwave", many: "microwaves", lb: 35, svg: L(`<rect x="22" y="38" width="156" height="96" rx="12"/><rect x="36" y="52" width="92" height="68" rx="8"/><path d="M48 66l20 0M48 78l34 0" class="thin"/><circle cx="153" cy="66" r="7"/><circle cx="153" cy="92" r="7"/><rect x="143" y="108" width="20" height="10" rx="3"/><path d="M40 134v10M160 134v10"/>`) },
    { key: "dog", one: "golden retriever", many: "golden retrievers", lb: 70, svg: L(`<ellipse cx="112" cy="94" rx="52" ry="26"/><circle cx="52" cy="66" r="22"/><path d="M38 56 q-14 14 -6 32 q8 4 12 -10"/><path d="M30 72 q-12 2 -14 8 q4 8 16 4"/><circle cx="16" cy="80" r="3" class="f"/><circle cx="48" cy="60" r="3.5" class="f"/><path d="M76 116v28M98 118v26M132 118v26M154 112v32"/><path d="M162 86 q22 -8 26 -30"/><path d="M36 84 q8 6 16 2" class="thin"/>`) },
    { key: "washer", one: "washing machine", many: "washing machines", lb: 170, svg: L(`<rect x="44" y="18" width="112" height="132" rx="12"/><path d="M44 46h112"/><circle cx="62" cy="32" r="5" class="f"/><circle cx="80" cy="32" r="5" class="f"/><rect x="112" y="27" width="32" height="10" rx="3"/><circle cx="100" cy="98" r="36"/><circle cx="100" cy="98" r="22" class="thin"/><path d="M84 104 q8 -8 16 0 q8 8 16 0" class="thin"/>`) },
    { key: "fridge", one: "refrigerator", many: "refrigerators", lb: 250, svg: L(`<rect x="58" y="10" width="84" height="140" rx="12"/><path d="M58 62h84"/><path d="M72 26v22M72 78v40"/><path d="M66 150v6M134 150v6"/><circle cx="118" cy="36" r="6" class="f"/><rect x="108" y="88" width="20" height="14" rx="3" class="thin"/>`) },
    { key: "bear", one: "black bear", many: "black bears", lb: 300, svg: L(`<ellipse cx="118" cy="98" rx="54" ry="32"/><circle cx="60" cy="76" r="26"/><circle cx="40" cy="52" r="11"/><circle cx="78" cy="50" r="11"/><path d="M40 84 q-16 4 -18 12 q8 10 26 4"/><circle cx="22" cy="94" r="4" class="f"/><circle cx="56" cy="70" r="4" class="f"/><path d="M78 124v22h16M108 128v18h16M136 128v18h16M162 118v28h16"/><path d="M172 90 l10 -6" class="thin"/>`) },
    { key: "moto", one: "motorcycle", many: "motorcycles", lb: 450, svg: L(`<circle cx="50" cy="112" r="28"/><circle cx="154" cy="112" r="28"/><circle cx="50" cy="112" r="6" class="f"/><circle cx="154" cy="112" r="6" class="f"/><path d="M50 112l30 -40h44l30 40"/><path d="M80 72h-8l-10 -18h-12"/><path d="M96 64h44 q10 0 14 10"/><path d="M124 72l-20 40h-24"/><circle cx="46" cy="50" r="7"/>`) },
    { key: "vending", one: "vending machine", many: "vending machines", lb: 600, svg: L(`<rect x="52" y="10" width="96" height="140" rx="8"/><rect x="62" y="22" width="56" height="88" rx="4"/><path d="M62 44h56M62 66h56M62 88h56" class="thin"/><circle cx="76" cy="34" r="4" class="f"/><circle cx="96" cy="56" r="4" class="f"/><circle cx="80" cy="78" r="4" class="f"/><circle cx="104" cy="100" r="4" class="f"/><rect x="126" y="28" width="14" height="22" rx="3"/><path d="M128 62h10M128 72h10M128 82h10" class="thin"/><rect x="66" y="120" width="68" height="16" rx="4"/>`) },
    { key: "piano", one: "grand piano", many: "grand pianos", lb: 1000, svg: L(`<path d="M28 74 h104 q42 0 42 -24 q0 -22 -34 -22 q-24 0 -40 14 l-72 32 z"/><path d="M28 74 l34 -46" class="thin"/><rect x="28" y="74" width="146" height="24" rx="4"/><path d="M40 74v14M52 74v14M64 74v14M76 74v14M88 74v14M100 74v14M112 74v14M124 74v14M136 74v14M148 74v14M160 74v14" class="thin"/><path d="M40 98v48M162 98v48M100 98v40"/>`) },
    { key: "cow", one: "dairy cow", many: "dairy cows", lb: 1400, svg: L(`<rect x="62" y="56" width="112" height="58" rx="22"/><ellipse cx="44" cy="70" rx="20" ry="24"/><path d="M30 50 l-10 -12M56 50 l8 -14"/><ellipse cx="38" cy="86" rx="12" ry="8" class="thin"/><circle cx="34" cy="64" r="3.5" class="f"/><path d="M84 114v34M106 114v34M140 114v34M162 114v34"/><path d="M174 70 q16 10 10 34"/><ellipse cx="96" cy="76" rx="14" ry="10" class="f"/><ellipse cx="146" cy="88" rx="12" ry="9" class="f"/><path d="M118 114 q6 12 14 0" class="thin"/>`) },
    { key: "pumpkin", one: "giant pumpkin", many: "giant pumpkins", lb: 1500, svg: L(`<ellipse cx="100" cy="96" rx="82" ry="52"/><path d="M100 44 q-34 52 0 104 M100 44 q34 52 0 104 M100 44 q-70 52 -40 102 M100 44 q70 52 40 102" class="thin"/><path d="M100 44 q-2 -20 10 -32 l8 6 q-10 10 -8 26"/><path d="M114 22 q18 -6 26 6" class="thin"/>`) },
    { key: "car", one: "small car", many: "small cars", lb: 2600, svg: L(`<path d="M14 112 v-22 q0 -10 10 -12 l26 -4 l24 -26 q6 -6 16 -6 h44 q10 0 16 8 l18 24 l20 4 q10 2 10 12 v22 z"/><path d="M80 72 l18 -20 h26 v20 z M134 72 v-20 h12 l14 20 z" class="thin"/><circle cx="56" cy="114" r="20"/><circle cx="146" cy="114" r="20"/><circle cx="56" cy="114" r="6" class="f"/><circle cx="146" cy="114" r="6" class="f"/><path d="M176 90h10" class="thin"/>`) },
    { key: "elephant", one: "African elephant", many: "African elephants", lb: 13000, svg: L(`<ellipse cx="118" cy="82" rx="60" ry="42"/><ellipse cx="62" cy="70" rx="30" ry="34"/><path d="M38 84 q-10 30 4 52 q10 4 12 -6 q-12 -18 -2 -40"/><path d="M54 92 q-10 6 -8 16" class="thin"/><circle cx="44" cy="66" r="4" class="f"/><path d="M86 118v30h18v-26M136 120v28h18v-30"/><path d="M178 78 q12 8 8 26"/>`) },
  ];
  function pick(lb) {
    if (!(lb > 0)) return null;
    const fits = THINGS.filter((t) => { const n = Math.round(lb / t.lb); return n >= 2 && n <= 99; });
    if (!fits.length) return null;
    const t = fits[Math.floor(Math.random() * fits.length)], n = Math.round(lb / t.lb);
    return { key: t.key, n, text: `${n} ${n === 1 ? t.one : t.many}` };
  }
  const thing = (key) => THINGS.find((t) => t.key === key) || null;
  // The drawing as a standalone SVG (for the screen and the card). `ink` is the line colour.
  function svg(key, ink, size) {
    const t = thing(key); if (!t) return "";
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 160" width="${size || 200}" height="${Math.round((size || 200) * 0.8)}" role="img" aria-label="${t.one} drawing"><style>*{fill:none;stroke:${ink};stroke-width:7;stroke-linecap:round;stroke-linejoin:round}.thin{stroke-width:4.5}.f{fill:${ink};stroke-width:0}</style>${t.svg}</svg>`;
  }
  const exact = (v) => { const r = Math.round(v * 100) / 100; return r.toLocaleString(undefined, { maximumFractionDigits: 2 }); };

  // The share card: an image made for sharing (portrait 4:5), drawn on a canvas.
  async function card({ title, total, units, cmp, date, brand = "POWER PLANT", footer = "POWER PLANT GYM", logo = null }) {
    const W = 1080, H = 1350, c = document.createElement("canvas"); c.width = W; c.height = H;
    const g = c.getContext("2d"), ORANGE = "#f07521", INK = "#1d1e20", GREY = "#a9abae";
    try { await Promise.all(["800 160px 'Barlow Condensed'", "700 48px Inter", "800 48px Inter"].map((f) => document.fonts.load(f))); } catch {}
    const D = "'Barlow Condensed', 'Arial Narrow', sans-serif", B = "Inter, system-ui, sans-serif";
    // Text is shrunk to fit the card's width, so it never runs off the edge whatever font the phone has.
    const fit = (text, weight, size, fam, maxW) => { let s = size; g.font = `${weight} ${s}px ${fam}`; while (s > 20 && g.measureText(text).width > maxW) { s -= 4; g.font = `${weight} ${s}px ${fam}`; } return s; };
    g.fillStyle = ORANGE; g.fillRect(0, 0, W, H);
    g.fillStyle = INK; g.fillRect(0, H - 170, W, 170); // charcoal band, like the gym wall
    // wordmark: barbell + POWER PLANT
    const bar = (x, y, s) => { g.fillStyle = INK; const r = (a, b, w, h) => { g.beginPath(); g.roundRect(x + a * s, y + b * s, w * s, h * s, 4 * s); g.fill(); };
      r(0, 14, 10, 16); r(10, 2, 14, 40); r(26, 8, 10, 28); r(36, 19, 52, 6); r(88, 8, 10, 28); r(100, 2, 14, 40); r(114, 14, 10, 16); };
    const loadImg = (src) => new Promise((ok) => { const im = new Image(); im.onload = () => ok(im); im.onerror = () => ok(null); im.src = src; });
    const logoImg = logo ? await loadImg(logo) : null;
    // With the gym's logo: it sits on a white badge at the top (its orange would vanish on the orange card) and the rest moves down a little.
    const Y = logoImg ? { big: 400, bigSize: 150, title: 462, total: 612, lifted: 658, art: 694, artW: 440, cmp: 1120 } : { big: 360, bigSize: 190, title: 432, total: 600, lifted: 652, art: 690, artW: 520, cmp: 1150 };
    if (logoImg) {
      const lh = 196, lw = Math.round(lh * logoImg.width / logoImg.height), pw = lw + 36, ph = lh + 28;
      g.fillStyle = "#ffffff"; g.beginPath(); g.roundRect((W - pw) / 2, 22, pw, ph, 26); g.fill();
      g.drawImage(logoImg, (W - lw) / 2, 36, lw, lh);
    } else {
      g.font = `800 64px ${D}`; const wm = g.measureText(brand).width, barW = 124 * 1.2, x0 = (W - (barW + 24 + wm)) / 2;
      bar(x0, 74, 1.2);
      g.fillStyle = INK; g.textAlign = "left"; g.textBaseline = "alphabetic"; g.fillText(brand, x0 + barW + 24, 124);
    }
    g.fillStyle = INK; g.textAlign = "center"; g.textBaseline = "alphabetic";
    fit("NICE WORK!", 800, Y.bigSize, D, W - 120); g.fillText("NICE WORK!", W / 2, Y.big);
    fit(title, 700, 46, B, W - 120); g.fillText(title, W / 2, Y.title);
    if (total) { fit(`${total} ${units}`, 800, logoImg ? 132 : 150, D, W - 120); g.fillText(`${total} ${units}`, W / 2, Y.total); }
    g.font = `700 40px ${B}`; g.fillText(total ? "lifted" : "Workout complete", W / 2, total ? Y.lifted : Y.total - 40);
    if (cmp) {
      const img = new Image(); const blob = new Blob([svg(cmp.key, INK, 520)], { type: "image/svg+xml" }); const url = URL.createObjectURL(blob);
      await new Promise((ok) => { img.onload = ok; img.onerror = ok; img.src = url; });
      try { g.drawImage(img, W / 2 - Y.artW / 2, Y.art, Y.artW, Y.artW * 0.8); } catch {}
      URL.revokeObjectURL(url);
      g.fillStyle = INK; fit(`That’s about ${cmp.text}!`, 800, 58, B, W - 100); g.fillText(`That’s about ${cmp.text}!`, W / 2, Y.cmp);
    }
    g.fillStyle = GREY; g.font = `700 36px ${B}`; g.fillText(date, W / 2, H - 98);
    g.fillStyle = ORANGE; g.font = `800 44px ${D}`; g.fillText(footer, W / 2, H - 44);
    return await new Promise((ok) => c.toBlob(ok, "image/png"));
  }
  root.PPVictory = { THINGS, pick, svg, card, exact };
})(typeof window !== "undefined" ? window : globalThis);
