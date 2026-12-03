/*
 * Pontes OSINT presentation film.
 *
 * One frame clock (30 fps). Every element is a track evaluated from the frame
 * number, so any frame can be drawn in any order: the page plays by itself in
 * a browser and the capture seeks deterministically
 * (scripts/media/render-film.mjs).
 *
 * Motion follows the motion-design skill (presets/motion-tokens.ts):
 *  - enter (.22,1,.36,1)  words rise 0.16em over 370 ms, no fade;
 *  - snap  (.65,.05,.1,1) camera, lockup and letters; no overshoot;
 *  - exit  (.5,0,.75,0)   267 ms exits to the cut distance;
 *  - cut at the peak of the exit, entry with matched speed
 *    (exponential decay, tau = 4.7 frames); never a crossfade;
 *  - holds drift slowly; the last shot never stops.
 *
 * API: window.__film = { ready, fps, length, seek(frame) }.
 * URL parameters: ?frame=N shows a still frame; ?cut=preview plays the
 * shorter cut used for the README preview.
 */
(function () {
  "use strict";

  /* ------------------------------------------------------------------ */
  /* Curves and tokens                                                   */
  /* ------------------------------------------------------------------ */

  const FPS = 30;
  const FRAME_MS = 1000 / FPS;

  /** Cubic bezier (x1,y1,x2,y2) -> 0..1 function (Newton + bisection). */
  function cubicBezier(x1, y1, x2, y2) {
    const cx = 3 * x1;
    const bx = 3 * (x2 - x1) - cx;
    const ax = 1 - cx - bx;
    const cy = 3 * y1;
    const by = 3 * (y2 - y1) - cy;
    const ay = 1 - cy - by;
    const sampleX = (t) => ((ax * t + bx) * t + cx) * t;
    const sampleY = (t) => ((ay * t + by) * t + cy) * t;
    const slopeX = (t) => (3 * ax * t + 2 * bx) * t + cx;
    function solveX(x) {
      let t = x;
      for (let i = 0; i < 8; i++) {
        const err = sampleX(t) - x;
        if (Math.abs(err) < 1e-7) return t;
        const d = slopeX(t);
        if (Math.abs(d) < 1e-6) break;
        t -= err / d;
      }
      let lo = 0;
      let hi = 1;
      t = x;
      for (let i = 0; i < 60; i++) {
        const v = sampleX(t);
        if (Math.abs(v - x) < 1e-7) break;
        if (x > v) lo = t;
        else hi = t;
        t = (lo + hi) / 2;
      }
      return t;
    }
    return (p) => (p <= 0 ? 0 : p >= 1 ? 1 : sampleY(solveX(p)));
  }

  const ease = {
    linear: (p) => p,
    /** Entries that appear at full opacity and settle. */
    enter: cubicBezier(0.22, 1, 0.36, 1),
    /** Snap family: camera, lockup, letters. Peak speed at ~40%. */
    snap: cubicBezier(0.65, 0.05, 0.1, 1),
    /** Exits: pure ease-in; the end is the peak speed (slope 4). */
    exit: cubicBezier(0.5, 0, 0.75, 0),
    /** Icon that grows after the cut (logo-and-brand). */
    outCubic: cubicBezier(0.33, 1, 0.68, 1),
    /** Block fades (easeOutExpo family). */
    grow: cubicBezier(0.16, 1, 0.3, 1),
  };

  /** Durations in frames, from the ms tokens. */
  const dur = {
    rise: 370 / FRAME_MS, // 11.1
    exitCut: Math.round(267 / FRAME_MS), // 8
  };

  const stagger = {
    letter: 44 / FRAME_MS, // 1.32
    tight: 2, // 67 ms
    word: 3, // 100 ms
  };

  const STAGE_H = 1080;
  /** Text exit to the cut: travel.exit (0.045 of the height). */
  const TEXT_EXIT = 0.045 * STAGE_H;
  /** Scene exit to the cut: matchCut.cutPx (20 px at 540p). */
  const CUT_PX = 40;
  /** Speed at the cut: the end of the ease-in has slope 4. */
  const CUT_SPEED = (4 * CUT_PX) / dur.exitCut; // 20 px/frame
  /** Matched-speed entry: exponential decay. */
  const TAU = 4.7;
  const ENTRY_TAUS = 5;
  const ENTRY_D = CUT_SPEED * TAU * (1 - Math.exp(-ENTRY_TAUS));
  /** Hold drift: drift.float (10 px/s at 540p), capped at held.maxPx. */
  const DRIFT = (10 * (STAGE_H / 540)) / FPS;
  const DRIFT_MAX = 12 * (STAGE_H / 540);
  /** Slow camera push during holds: ~x1.03 every 1.8 s. */
  const CAM_DRIFT = 0.03 / 54;

  /** Lockup (patterns/tokens.ts, letters). */
  const LOCK = {
    iconScaleFrom: 1.22,
    iconScale: 12,
    iconSlideDelay: 3.5,
    iconSlide: 19,
    lettersDelay: 5,
    letterOpacity: 551 / FRAME_MS,
    letterSlide: 1034 / FRAME_MS,
    trackSpread: 0.08,
  };

  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

  /** [frame, value, curve] -> value at frame f (timeline-scene.tsx). */
  function evalKeys(keys, f) {
    if (f <= keys[0][0]) return keys[0][1];
    for (let i = 1; i < keys.length; i++) {
      const [f1, v1, e] = keys[i];
      const [f0, v0] = keys[i - 1];
      if (f <= f1) {
        const fn = e || ease.linear;
        return v0 + (v1 - v0) * fn(f1 === f0 ? 1 : (f - f0) / (f1 - f0));
      }
    }
    return keys[keys.length - 1][1];
  }

  /** Visible in [from, to): the cut hides it on the cut frame itself. */
  const inCut = (f, from, to) => f >= from && f < to;

  /** WordRise: remaining offset of one word (px). */
  function riseY(t, d) {
    if (t <= 0) return d;
    if (t >= dur.rise) return 0;
    return d * (1 - ease.enter(t / dur.rise));
  }

  /** Exit: exit tween to the cut distance, then keeps the peak speed. */
  function exitY(t, d) {
    if (t <= 0) return 0;
    if (t <= dur.exitCut) return -d * ease.exit(t / dur.exitCut);
    return -d - ((4 * d) / dur.exitCut) * (t - dur.exitCut);
  }

  /** Matched entry: starts at the cut speed and decays to rest. */
  function entryY(t) {
    if (t >= ENTRY_TAUS * TAU) return 0;
    if (t <= 0) return ENTRY_D;
    const p = (1 - Math.exp(-t / TAU)) / (1 - Math.exp(-ENTRY_TAUS));
    return ENTRY_D * (1 - p);
  }

  /** Hold drift: rises slowly and stops at the cap. */
  const driftY = (t) => (t <= 0 ? 0 : -Math.min(DRIFT_MAX, DRIFT * t));

  /* ------------------------------------------------------------------ */
  /* Camera inside the window                                            */
  /* ------------------------------------------------------------------ */

  // The 2880x1800 screenshot fills 1600x1000 at z = 1. The visible part of
  // the window runs from the top of the lens (290 + 34 bar) to the stage edge.
  const IMG_W = 1600;
  const IMG_H = 1000;
  const VIEW_H = STAGE_H - (290 + 34);
  /** Margin below so the 40 px exit never reveals what is out of bounds. */
  const VIEW_H_EXIT = VIEW_H + CUT_PX + 8;

  /**
   * View rectangle in fitted-image px: {L, T, W}. cx/cy are the wanted
   * centre (0..1); the rectangle is clamped inside the image and above maxY
   * (fraction of the height) when a scene asks for it.
   */
  function shot(cx, cy, z, maxY) {
    const W = IMG_W / z;
    const Hv = VIEW_H / z;
    const bottom = Math.min(IMG_H, (maxY == null ? 1 : maxY) * IMG_H);
    let L = cx * IMG_W - W / 2;
    let T = cy * IMG_H - Hv / 2;
    L = Math.min(Math.max(L, 0), IMG_W - W);
    T = Math.max(0, Math.min(T, bottom - VIEW_H_EXIT / z));
    return { L, T, W };
  }

  /** Opening shot: top aligned, centred horizontally. */
  const establish = (z, maxY) => shot(0.5, 0, z || 1, maxY);

  /** View rectangle from its left, right and top edges (fitted-image px). */
  const box = (L, R, T) => ({ L, T, W: R - L });

  /**
   * Camera keys from beats: the scene opens on `from`; each [at, rect,
   * frames] moves to rect from `at` to `at + frames` (snap) and holds there.
   * A held rect is one object, so hold keys can be told from moves.
   */
  function beats(from, list) {
    const keys = [[0, from]];
    let cur = from;
    for (const [at, rect, frames] of list) {
      keys.push([at, cur], [at + frames, rect, ease.snap]);
      cur = rect;
    }
    return keys;
  }

  /**
   * Scenes with an anchor reach each beat rect exactly: the hold push has
   * already narrowed the view by d(f) when the camera arrives at frame f, so
   * the key is widened by d(f) about the anchor. From there the view narrows
   * about the anchor, which sits where the framing has the most room.
   */
  function settle(keys, anchor) {
    const [ax, ay] = anchor;
    let reach = 0;
    return keys.map((k, i) => {
      if (i === 0 || k[1] !== keys[i - 1][1]) reach = k[0];
      const g = CAM_DRIFT * reach;
      const { L, T, W } = k[1];
      const H = (VIEW_H * W) / IMG_W;
      return [k[0], { L: L - W * g * ax, T: T - H * g * ay, W: W * (1 + g) }, k[2]];
    });
  }

  /** Camera: interpolates L, T and W with the same curve (a scale about a
   *  fixed point plus a translation), then applies the slow hold push about
   *  the scene's anchor (the view centre by default). The view never leaves
   *  the image. */
  function camera(keys, t, anchor) {
    const [ax, ay] = anchor || [0.5, 0.5];
    const L = evalKeys(keys.map((k) => [k[0], k[1].L, k[2]]), t);
    const T = evalKeys(keys.map((k) => [k[0], k[1].T, k[2]]), t);
    const W = evalKeys(keys.map((k) => [k[0], k[1].W, k[2]]), t);
    const d = 1 + CAM_DRIFT * Math.max(0, t);
    const W2 = W / d;
    const H = (VIEW_H * W) / IMG_W;
    const H2 = (VIEW_H * W2) / IMG_W;
    const L2 = Math.min(Math.max(L + (W - W2) * ax, 0), IMG_W - W2);
    const T2 = Math.min(Math.max(T + (H - H2) * ay, 0), IMG_H - H2);
    return { L: L2, T: T2, z: IMG_W / W2 };
  }

  /* ------------------------------------------------------------------ */
  /* Script                                                              */
  /* ------------------------------------------------------------------ */

  // Frames relative to the start of each scene. Push: snap, 27 frames
  // (~900 ms; zooms stay at or below x1.8, where 27 frames keep the zoom
  // speed of the skill's reference push). Pans: snap, timed by the distance
  // relative to the view (skill: 15-25% -> ~800 ms, 35-45% -> 900-1100 ms).
  // Scenes with an anchor give each beat as box(left, right, top) in
  // fitted-image px: edges sit in gutters of the screenshot, so no word is
  // cut, and holds stay under ~1.5 s, so the hold push (x1.03 per 1.8 s)
  // keeps them there. Screenshots are 2880 px wide: up to x1.8 nothing is
  // upscaled.
  const PUSH_AT = 22;
  const PUSH = 27;

  const ALL_FEATURES = [
    {
      id: "investigacao",
      len: 150,
      section: "Investigações",
      title: "Investigue com propósito.",
      sub: "Registre o porquê de cada caso.",
      // Title, Propósito and Resumo, past the sidebar.
      anchor: [0, 0],
      cam: beats(establish(1), [[PUSH_AT, box(252, 1193, 0), PUSH]]),
    },
    {
      id: "perfil",
      len: 156,
      section: "Perfis",
      title: "Fonte, data, confiança e status.",
      sub: "{fact}Fato, {claim}alegação, {inference}inferência ou {hypothesis}hipótese.",
      // Shape, label, value, source, confidence and date stay in view: the
      // attributes, then a pan of ~21% of the view height (24 frames) down
      // to the relations.
      anchor: [0.5, 0.4],
      cam: beats(establish(1), [
        [PUSH_AT, box(250, 1400, 240), PUSH],
        [76, box(250, 1400, 352), 24],
      ]),
    },
    {
      id: "canvas",
      len: 150,
      section: "Canvas",
      title: "Um mapa de relações.",
      sub: "Cada ligação mostra relação e status.",
      // Ana Exemplo with every labelled link and the right-hand nodes whole.
      anchor: [0.5, 0.5],
      cam: beats(establish(1), [[PUSH_AT, box(600, 1600, 222), PUSH]]),
    },
    {
      id: "evidencias",
      len: 156,
      section: "Evidências",
      title: "Cofre endereçado por SHA-256.",
      sub: "Hash e data de coleta imutáveis.",
      // The list and the detail panel, then a pan of ~61% of the view
      // height (34 frames) to the provenance rows: collected date, file,
      // format, SHA-256 and the verify button.
      anchor: [0.35, 0.5],
      cam: beats(establish(1), [
        [PUSH_AT, box(490, 1600, 103.5), PUSH],
        [78, box(490, 1600, 422), 34],
      ]),
    },
    {
      id: "ferramentas",
      len: 168,
      section: "Ferramentas",
      title: "Busca por nome de usuário.",
      sub: "Bloqueios viram resultado, nunca são contornados.",
      // The footer of this screen credits an outside data source: every
      // framing, exits included, stays above it (y 658). The establishing
      // shot starts past the sidebar; then the tabs and the first results,
      // and a pan of ~27% of the view height (26 frames) down to the
      // limited, blocked and captcha rows.
      anchor: [0.3, 0.5],
      cam: beats(box(252, 1600, 0), [
        [PUSH_AT, box(252, 1155, 95), PUSH],
        [92, box(252, 1155, 209), 26],
      ]),
    },
    {
      id: "agente",
      len: 168,
      section: "Agente",
      title: "O agente propõe. Você aprova.",
      sub: "Só você promove a fato.",
      // Beat 1: "Promover a fato" with the status going from claim to fact.
      // Beat 2: the agent's text and the Aprovar / Rejeitar buttons. Pan of
      // ~42% of the view height: 31 frames.
      cam: [
        [0, establish(1)],
        [PUSH_AT, establish(1)],
        [PUSH_AT + PUSH, shot(1, 0.34, 1.8), ease.snap],
        [88, shot(1, 0.34, 1.8)],
        [88 + 31, shot(1, 0.515, 1.8), ease.snap],
      ],
    },
    {
      id: "revisao",
      len: 150,
      section: "Revisão",
      title: "Ferramenta e agente propõem. Você decide.",
      sub: "Aceitar não muda o status.",
      // One push: the "Aceitar não muda o status" note, an agent proposal and
      // a tool proposal whose status stays "Alegação".
      cam: [
        [0, establish(1)],
        [PUSH_AT, establish(1)],
        [PUSH_AT + PUSH, shot(0.482, 0.268, 1.45), ease.snap],
      ],
    },
    {
      id: "relatorio",
      len: 150,
      section: "Relatórios",
      title: "Relatórios com citações.",
      sub: "Exporte em PDF, HTML e Markdown.",
      // The editor only, without the side panels: title, Exportar /
      // Finalizar, the outline and the entity card with its sources, then a
      // pan of one view height (36 frames) to the cited sections.
      anchor: [0.5, 0.6],
      cam: beats(establish(1), [
        [PUSH_AT, box(251, 1258, 8), PUSH],
        [84, box(251, 1258, 480), 36],
      ]),
    },
  ];
  for (const s of ALL_FEATURES) if (s.anchor) s.cam = settle(s.cam, s.anchor);

  // ?cut=preview builds the shorter cut used for the README preview: the
  // same scenes, renumbered; the window still enters with the first scene
  // and leaves with the last one.
  const PREVIEW_SCENES = ["perfil", "canvas", "evidencias", "agente", "relatorio"];
  const CUT = new URLSearchParams(location.search).get("cut");
  const FEATURES =
    CUT === "preview" ? ALL_FEATURES.filter((s) => PREVIEW_SCENES.includes(s.id)) : ALL_FEATURES;

  const OPEN_LEN = 130;
  const END_LEN = 186;
  /** Slow push-in of the opening and the end card (x1.06 over ~5 s). */
  const PUSH_RATE = 0.06 / 150;

  // Absolute timeline.
  let cursor = OPEN_LEN;
  for (const [i, s] of FEATURES.entries()) {
    s.eyebrow = `${String(i + 1).padStart(2, "0")} · ${s.section}`;
    s.start = cursor;
    s.end = cursor + s.len;
    cursor = s.end;
  }
  const END_START = cursor;
  const LENGTH = END_START + END_LEN;
  const LENS_FROM = FEATURES[0].start;
  const LENS_TO = FEATURES[FEATURES.length - 1].end;

  /* ------------------------------------------------------------------ */
  /* DOM                                                                 */
  /* ------------------------------------------------------------------ */

  const ICON_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" aria-hidden="true">' +
    '<rect width="64" height="64" rx="14" fill="#141413"/>' +
    '<rect x=".5" y=".5" width="63" height="63" rx="13.5" fill="none" stroke="#ecebe8" stroke-opacity=".16"/>' +
    '<path d="M14 42 C 20 22, 44 22, 50 42" fill="none" stroke="#ecebe8" stroke-width="4" stroke-linecap="round"/>' +
    '<line x1="32" y1="27" x2="32" y2="42" stroke="#ecebe8" stroke-width="3" stroke-linecap="round" opacity=".55"/>' +
    '<circle cx="14" cy="42" r="5" fill="#ecebe8"/>' +
    '<circle cx="50" cy="42" r="5" fill="#ecebe8"/>' +
    "</svg>";

  function el(tag, cls, parent, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    if (parent) parent.appendChild(n);
    return n;
  }

  /** Splits into words (.w). "{fact}Fato," gets the status shape. */
  function words(parent, text) {
    const parts = text.split(" ");
    return parts.map((raw, i) => {
      const w = el("span", "w", parent);
      const m = /^\{(\w+)\}(.*)$/.exec(raw);
      if (m) {
        el("span", "mk " + m[1], w);
        w.appendChild(document.createTextNode(m[2]));
      } else {
        w.textContent = raw;
      }
      if (i < parts.length - 1) w.appendChild(document.createTextNode(" "));
      return w;
    });
  }

  function lockup(parent, letterSpans) {
    const row = el("div", "lockup", parent);
    const icon = el("span", "icon", row);
    icon.innerHTML = ICON_SVG;
    const mark = el("span", "mark", row);
    mark.setAttribute("aria-label", "Pontes OSINT");
    const chars = [];
    const add = (str, dim) => {
      for (const c of str) {
        const s = el("span", letterSpans ? "ch" + (dim ? " dim" : "") : dim ? "dim" : "", mark, c);
        if (letterSpans && c !== " ") chars.push(s);
      }
    };
    if (letterSpans) {
      add("Pontes", false);
      add(" ", false);
      add("OSINT", true);
    } else {
      el("span", "", mark, "Pontes ");
      el("span", "dim", mark, "OSINT");
    }
    return { row, icon, mark, chars };
  }

  const stage = document.querySelector("[data-stage]");
  const fit = stage.parentElement;
  const tracks = [];

  // --- Opening ---------------------------------------------------------
  const openLayer = el("div", "layer center open", stage);
  const openLock = lockup(openLayer, true);
  const promise = el("div", "line promise", openLayer);
  const promiseWords = words(promise, "Local e pessoal, roda na sua máquina.");
  let lockShift = 0;

  tracks.push((f) => {
    const on = inCut(f, 0, OPEN_LEN);
    openLayer.style.visibility = on ? "visible" : "hidden";
    if (!on) return;
    const e = OPEN_LEN;
    // Once the letters land, the whole card pushes in slowly up to the cut,
    // under the exits too: the text drift stops at its cap, the push does not.
    openLayer.style.transform = `scale(${1 + PUSH_RATE * Math.max(0, f - 30)})`;
    const drift = driftY(f - 30);
    openLock.row.style.transform = `translateY(${drift + exitY(f - (e - 10), TEXT_EXIT)}px)`;

    // Icon: grows after the cut, holds, shrinks x1.22 -> 1 and slides.
    const r = 18; // start of the reveal
    const scale = evalKeys(
      [
        [0, 0.3],
        [LOCK.iconScale, LOCK.iconScaleFrom, ease.outCubic],
        [r, LOCK.iconScaleFrom],
        [r + LOCK.iconScale, 1, ease.snap],
      ],
      f,
    );
    const slideFrom = r + LOCK.iconSlideDelay;
    const x = evalKeys(
      [
        [slideFrom, lockShift],
        [slideFrom + LOCK.iconSlide, 0, ease.snap],
      ],
      f,
    );
    openLock.icon.style.transform = `translateX(${x}px) scale(${scale})`;

    // Letters: fade + slide from the right, 44 ms apart, tracking tightens.
    openLock.chars.forEach((c, i) => {
      const t = f - (r + LOCK.lettersDelay + i * stagger.letter);
      const from = lockShift * (1 + LOCK.trackSpread * i);
      c.style.opacity = String(ease.snap(clamp01(t / LOCK.letterOpacity)));
      c.style.transform = `translateX(${from * (1 - ease.snap(clamp01(t / LOCK.letterSlide)))}px)`;
    });

    // The promise rides the tail of the letter reveal: 90 frames on screen.
    const mount = 32;
    promise.style.visibility = f >= mount ? "inherit" : "hidden";
    promise.style.transform = `translateY(${driftY(f - mount) + exitY(f - (e - 8), TEXT_EXIT)}px)`;
    promiseWords.forEach((w, i) => {
      w.style.transform = `translateY(${riseY(f - (mount + i * stagger.tight), 0.16 * 40)}px)`;
    });
  });

  // --- Window and headers -------------------------------------------------
  const lens = el("div", "lens", stage);
  const bar = el("div", "lens-bar", lens);
  const lensTitle = el("div", "lens-title", bar);
  lensTitle.innerHTML = ICON_SVG;
  el("span", "", lensTitle, "Pontes OSINT");
  const ctl = el("div", "lens-ctl", bar);
  el("i", "min", ctl);
  el("i", "max", ctl);
  el("i", "close", ctl);
  const view = el("div", "lens-view", lens);

  tracks.push((f) => {
    const on = inCut(f, LENS_FROM, LENS_TO);
    lens.style.visibility = on ? "visible" : "hidden";
    if (!on) return;
    const y = entryY(f - LENS_FROM) + exitY(f - (LENS_TO - dur.exitCut), CUT_PX);
    lens.style.transform = `translateY(${y}px)`;
  });

  const images = [];
  const pads = [];

  FEATURES.forEach((s, idx) => {
    const first = idx === 0;
    const last = idx === FEATURES.length - 1;

    // Inside the window a scene enters ENTRY_D px below its place, under a
    // fixed window bar. The pad above the screenshot repeats its top row, so
    // the gap the entry opens is app background, never an empty band.
    const shotBox = el("div", "shot", view);
    const pad = el("canvas", "pad", shotBox);
    const img = el("img", "", shotBox);
    img.alt = "";
    img.decoding = "sync";
    img.src = `../../../docs/media/screenshots/${s.id}.webp`;
    images.push(img);
    pads.push([pad, img]);

    tracks.push((f) => {
      const on = inCut(f, s.start, s.end);
      shotBox.style.visibility = on ? "inherit" : "hidden";
      if (!on) return;
      const t = f - s.start;
      // The first scene enters with the window; the last one leaves with it.
      const y = (first ? 0 : entryY(t)) + (last ? 0 : exitY(f - (s.end - dur.exitCut), CUT_PX));
      const c = camera(s.cam, t, s.anchor);
      shotBox.style.transform = `translate(${-c.L * c.z}px, ${-c.T * c.z + y}px) scale(${c.z})`;
    });

    const hdr = el("div", "layer hdr", stage);
    const eyebrow = el("div", "line eyebrow", hdr);
    const ew = words(eyebrow, s.eyebrow);
    const title = el("div", "line title", hdr);
    const tw = words(title, s.title);
    const sub = el("div", "line sub", hdr);
    const sw = words(sub, s.sub);

    // Title: 3 frames between words up to 3 words; tighter above that so the
    // whole title lands in ~500-600 ms.
    const tStep = tw.length <= 3 ? stagger.word : stagger.tight;
    const tStart = 1;
    const subMount = tStart + (tw.length - 1) * tStep + 3;
    const lines = [
      { node: eyebrow, ws: ew, mount: 0, step: stagger.tight, rise: 0.16 * 24, exitAt: 12 },
      { node: title, ws: tw, mount: tStart, step: tStep, rise: 0.16 * 72, exitAt: 10 },
      { node: sub, ws: sw, mount: subMount, step: stagger.tight, rise: 0.16 * 34, exitAt: 8 },
    ];

    tracks.push((f) => {
      const on = inCut(f, s.start, s.end);
      hdr.style.visibility = on ? "visible" : "hidden";
      if (!on) return;
      const t = f - s.start;
      for (const ln of lines) {
        ln.node.style.visibility = t >= ln.mount ? "inherit" : "hidden";
        const y = driftY(t - ln.mount) + exitY(f - (s.end - ln.exitAt), TEXT_EXIT);
        ln.node.style.transform = `translateY(${y}px)`;
        ln.ws.forEach((w, i) => {
          w.style.transform = `translateY(${riseY(t - (ln.mount + i * ln.step), ln.rise)}px)`;
        });
      }
    });
  });

  // --- End card -------------------------------------------------------------
  const endLayer = el("div", "layer end", stage);
  const endBox = el("div", "center", endLayer);
  lockup(endBox, false);
  const headline = el("div", "headline", endBox);
  const h1 = el("div", "line", headline);
  const h1w = words(h1, "Local-first.");
  const h2 = el("div", "line", headline);
  const h2w = words(h2, "Sem conta, sem nuvem.");
  const tagline = el("div", "line tagline", endBox);
  const tgw = words(tagline, "Nada sai da máquina sem você saber.");
  const url = el("div", "line url", endBox);
  const urlw = words(url, "github.com/TomazMPP/pontesosint");

  // The pill is a block: it fades in (grow) and rises 24 px (enter); its
  // words rise inside it 3 frames later.
  const PILL = { at: 30, fade: 9, rise: 15, from: 24 };
  const endLines = [
    { node: h1, ws: h1w, mount: 0, step: stagger.word, rise: 0.25 * 112 },
    { node: h2, ws: h2w, mount: 2, step: stagger.tight, rise: 0.16 * 112 },
    { node: tagline, ws: tgw, mount: 14, step: stagger.tight, rise: 0.16 * 38 },
    { node: url, ws: urlw, mount: PILL.at, words: PILL.at + 3, step: stagger.tight, rise: 0.16 * 32 },
  ];
  // The lockup arrives with the cut; the final push-in starts once everything
  // has settled and runs to the last frame.
  const PUSH_IN_FROM = 36;

  tracks.push((f) => {
    const on = inCut(f, END_START, LENGTH);
    endLayer.style.visibility = on ? "visible" : "hidden";
    if (!on) return;
    const t = f - END_START;
    const push = 1 + PUSH_RATE * Math.max(0, t - PUSH_IN_FROM);
    endBox.style.transform = `translateY(${entryY(t)}px) scale(${push})`;
    for (const ln of endLines) {
      ln.node.style.visibility = t >= ln.mount ? "inherit" : "hidden";
      const at = ln.words == null ? ln.mount : ln.words;
      ln.ws.forEach((w, i) => {
        w.style.transform = `translateY(${riseY(t - (at + i * ln.step), ln.rise)}px)`;
      });
    }
    const p = t - PILL.at;
    url.style.opacity = String(ease.grow(clamp01(p / PILL.fade)));
    url.style.transform = `translateY(${PILL.from * (1 - ease.enter(clamp01(p / PILL.rise)))}px)`;
  });

  /* ------------------------------------------------------------------ */
  /* Clock                                                               */
  /* ------------------------------------------------------------------ */

  let current = -1;
  let playing = false;
  let t0 = 0;
  let raf = 0;

  function render(f) {
    current = f;
    for (const tr of tracks) tr(f);
  }

  function tick(now) {
    if (!playing) return;
    const f = Math.floor((now - t0) / FRAME_MS) % LENGTH;
    if (f !== current) render(f);
    raf = requestAnimationFrame(tick);
  }

  function play(from) {
    playing = true;
    t0 = performance.now() - (from || 0) * FRAME_MS;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(tick);
  }

  function seek(frame) {
    playing = false;
    cancelAnimationFrame(raf);
    const f = Math.max(0, Math.min(LENGTH - 1, Math.round(Number(frame) || 0)));
    render(f);
    return f;
  }

  function fitStage() {
    const s = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
    if (Math.abs(s - 1) < 1e-3) {
      fit.style.transform = "";
      return;
    }
    const x = (window.innerWidth - 1920 * s) / 2;
    const y = (window.innerHeight - 1080 * s) / 2;
    fit.style.transform = `translate(${x}px, ${y}px) scale(${s})`;
  }

  const film = {
    ready: false,
    error: null,
    fps: FPS,
    length: LENGTH,
    seek,
    /** Start and end of each scene, for validation. */
    scenes: [{ id: "abertura", start: 0, end: OPEN_LEN }]
      .concat(FEATURES.map((s) => ({ id: s.id, start: s.start, end: s.end })))
      .concat([{ id: "fecho", start: END_START, end: LENGTH }]),
  };
  window.__film = film;

  async function init() {
    fitStage();
    window.addEventListener("resize", fitStage);
    try {
      await Promise.all([
        document.fonts.load('620 72px "Inter Variable"', "Ação"),
        document.fonts.load('500 24px "JetBrains Mono Variable"', "0123"),
      ]);
      await document.fonts.ready;
      await Promise.all(images.map((img) => img.decode()));
      // Pads: row 2 of each screenshot, stretched upwards (see .pad).
      for (const [pad, img] of pads) {
        pad.width = img.naturalWidth;
        pad.height = 1;
        pad.getContext("2d").drawImage(img, 0, 2, img.naturalWidth, 1, 0, 0, img.naturalWidth, 1);
      }
    } catch (err) {
      film.error = String(err && err.message ? err.message : err);
    }
    if (!document.fonts.check('620 72px "Inter Variable"')) {
      film.error = film.error || "Inter Variable não carregou";
    }

    // The icon starts at the centre of the lockup: half the gap + the mark.
    const gap = openLock.mark.offsetLeft - (openLock.icon.offsetLeft + openLock.icon.offsetWidth);
    lockShift = (gap + openLock.mark.offsetWidth) / 2;

    const params = new URLSearchParams(location.search);
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (params.has("frame")) seek(params.get("frame"));
    else if (reduced) seek(LENGTH - 1);
    else render(0);
    film.ready = true;
    // Under automation (navigator.webdriver) the capture drives the clock.
    if (!params.has("frame") && !reduced && !navigator.webdriver) play(0);

    stage.addEventListener("click", () => {
      if (playing) seek(current);
      else play(current);
    });
  }

  init();
})();
