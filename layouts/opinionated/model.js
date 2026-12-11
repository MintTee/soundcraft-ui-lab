// SoundCraft Opinionated: the mixer as one graph of nodes and cables. No screen code here: what is
// connected to what, every parameter's value and every signal's level. The UI reads it and sends
// commands; node positions are the UI's business. Demo only: the engine has tracks, inserts and
// sends instead. The Edit window still reads tracks, so each command ends by writing the graph
// back onto them (project) after taking in what other commands changed there (absorb).
const Mixer = (() => {
  const S = Core.state, MAIN = "Out 1-2";
  const PLUGINS = { EQ7: { "Low gain": 0, "3 kHz gain": 0, "High gain": 0 }, Comp: { Threshold: -18, Ratio: 4, Makeup: 0 }, Gate: { Threshold: -40 },
    DeEsser: { Threshold: -24 }, Reverb: {}, Delay: {}, Saturator: { Drive: 6 }, Limiter: { Ceiling: -1 }, Amp: { Drive: 12 } };
  // Instruments turn notes into sound. Same-named knobs survive a replacement.
  const INSTRUMENTS = { "Poly Synth": { Cutoff: 70, Resonance: 20, Glide: 0 }, "E-Piano": { Tone: 50, Tremolo: 30 }, Sampler: { Cutoff: 100, Pitch: 0 } };
  const RANGES = { Cutoff: [0, 100, "%"], Resonance: [0, 100, "%"], Glide: [0, 100, "%"], Tone: [0, 100, "%"], Tremolo: [0, 100, "%"], Pitch: [-24, 24, ""], level: [-90, 12, "dB"], pan: [-1, 1, "pan"], position: [0, 100, "%"], amount: [0, 100, "%"], muted: [0, 1, "on"],
    attack: [1, 500, "ms"], release: [10, 2000, "ms"], quiet: [-90, 100, ""], loud: [-90, 100, ""], Threshold: [-60, 0, "dB"], Ratio: [1, 20, ":1"],
    Makeup: [0, 24, "dB"], "Low gain": [-12, 12, "dB"], "3 kHz gain": [-12, 12, "dB"], "High gain": [-12, 12, "dB"], Drive: [0, 24, "dB"], Ceiling: [-12, 0, "dB"] };
  // primary: the parameter shown on the node, and the one the Edit window automates.
  const TYPES = {
    track: { name: "Track", ins: ["in"], out: "sound", root: true },
    bus: { name: "Bus", ins: ["in"], out: "sound", root: true },
    master: { name: "Master", ins: ["in"], root: true },
    gain: { name: "Gain", ins: ["in"], out: "sound", acts: true, params: { level: 0 }, primary: "level" },
    pan: { name: "Pan", ins: ["in"], out: "sound", acts: true, params: { pan: 0 }, primary: "pan" },
    mute: { name: "Mute", ins: ["in"], out: "sound", acts: true, params: { muted: 0 }, primary: "muted" },
    polarity: { name: "Polarity", ins: ["in"], out: "sound", acts: true, params: {}, primary: "amount" },
    monitor: { name: "Input Monitor", ins: ["in"], out: "sound", acts: true, params: {}, primary: "amount" },
    mic: { name: "Dev Microphone", ins: [], out: "sound", params: {} },
    device: { name: "MIDI device", ins: [], out: "notes", params: {} },
    instrument: { name: "Instrument", ins: ["in"], takes: "notes", out: "sound", acts: true, params: {}, primary: "amount" },
    plugin: { ins: ["in"], out: "sound", acts: true, params: {}, primary: "amount" },
    crossfader: { name: "Crossfader", ins: ["a", "b"], out: "sound", acts: true, params: { position: 50 }, primary: "position" },
    envelope: { name: "Envelope", ins: ["in"], out: "control", acts: true, params: { attack: 10, release: 150, quiet: 0, loud: -12 } },
    automation: { name: "Automation", ins: [], out: "control", acts: true, params: {} },
  };
  const INLINE = new Set(["gain", "pan", "mute", "polarity", "plugin", "instrument"]); // what can sit in a track's line

  // ---------------- queries ----------------
  const g = () => S.session.graph;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const node = (id) => g().nodes.find((n) => n.id === id);
  const trackOf = (n) => (n && n.track !== undefined ? S.session.tracks.find((t) => t.id === n.track) : null);
  const rootOf = (trackId) => g().nodes.find((n) => n.track === trackId);
  // Three kinds of signal: notes, sound and control. An instrument track sends notes.
  const notesTrack = (t) => t?.kind === "Instrument" || t?.kind === "Midi";
  const outOf = (n) => (n.type === "track" && notesTrack(trackOf(n)) ? "notes" : n.type === "master" ? "sound" : n.type === "monitor" ? n.signal : TYPES[n.type].out); // the Master feeds its own line
  const inOf = (n) => (TYPES[n.type].ins.length ? (n.type === "track" || n.type === "monitor" ? outOf(n) : TYPES[n.type].takes || "sound") : null);
  const isNotes = (c) => !c.param && outOf(node(c.from)) === "notes";
  const fits = (a, b) => !!outOf(a) && outOf(a) === inOf(b);
  // soundIn and soundOut are what flows along a line: note cables too.
  const soundIn = (id) => g().cables.filter((c) => c.to === id && !c.param);
  const soundOut = (id) => g().cables.filter((c) => c.from === id && !c.param);
  const mainOut = (id) => soundOut(id).find((c) => !c.branch); // the line a track follows; the others are copies
  const drivers = (id, param) => g().cables.filter((c) => c.to === id && c.param === param);
  const drives = (id, param) => g().cables.filter((c) => c.from === id && c.fromParam === param);
  const range = (n, param) => RANGES[param] || [0, 100, ""];
  const params = (n) => [...(TYPES[n.type].acts ? ["amount"] : []), ...Object.keys(n.params)];
  const label = (n) => trackOf(n)?.name || n.name;
  // Mute and Solo belong to tracks and buses; every other node is bypassed instead.
  const muted = (n) => !!trackOf(n)?.mixer.mute;
  const soloed = (n) => !!trackOf(n)?.mixer.solo;
  function reaches(a, b, seen = new Set()) {
    if (a === b) return true;
    if (seen.has(a)) return false;
    seen.add(a);
    return g().cables.some((c) => c.from === a && reaches(c.to, b, seen));
  }
  // The gain that carries a copy of a node's output into a bus: a row of that bus's stack.
  const rowInto = (from, bus) => soundOut(from).filter((c) => c.branch).map((c) => node(c.to)).find((n) => n.type === "gain" && soundOut(n.id).some((c) => c.to === bus));
  // The straight line after a root: up to the first node that adds signals, or another root.
  function line(rootId) {
    const nodes = [];
    let exit = mainOut(rootId);
    while (exit) {
      const n = node(exit.to);
      if (!INLINE.has(n.type) || (n.type !== "instrument" && soundIn(n.id).length !== 1)) break;
      nodes.push(n);
      exit = mainOut(n.id);
    }
    return { nodes, exit };
  }
  // Where a track's sound starts: its instrument, or the track itself.
  const head = (r) => (outOf(r) === "notes" ? line(r.id).nodes.find((n) => n.type === "instrument") : r);
  const onLine = (n) => g().nodes.some((r) => TYPES[r.type].root && line(r.id).nodes.includes(n));
  const faderOf = (rootId) => [...line(rootId).nodes].reverse().find((n) => n.type === "gain");
  const faderTrack = (n) => g().nodes.find((r) => TYPES[r.type].root && faderOf(r.id) === n);
  // The track or bus a node belongs to: walk back up its first input.
  function owner(n, seen = new Set()) {
    if (!n || TYPES[n.type].root) return n;
    if (seen.has(n.id)) return null;
    seen.add(n.id);
    const up = soundIn(n.id)[0]?.from ?? g().cables.find((c) => c.from === n.id && c.param)?.to;
    return up === undefined ? null : owner(node(up), seen);
  }

  // ---------------- values and levels ----------------
  const ENVS = new Map(); // envelope node -> how loud it hears now, 0..1
  function curve(points, at, span, stepped) {
    const i = points.findIndex((p) => p.t > at);
    if (i === 0) return points[0].v;
    if (i < 0) return points[points.length - 1].v;
    const a = points[i - 1], b = points[i];
    const u = (at - a.t) / (b.t - a.t);
    return stepped ? a.v : a.v + (b.v - a.v) * u + (a.c || 0) * 2 * u * (1 - u) * span;
  }
  // Apply automation in cable order, then apply the other drivers
  // (a percentage is scaled, a level or a pan is added to).
  function value(n, param, at = S.transport.playhead) {
    const [lo, hi, unit] = range(n, param);
    let v = param === "amount" ? n.amount : n.params[param];
    const ds = drivers(n.id, param).map((c) => ({ c, s: node(c.from) }));
    for (const { c, s } of ds) {
      if (s.type !== "automation" || c.fromParam) continue;
      const clip = S.session.tracks.flatMap((t) => t.clips).find((clip) =>
        clip.automation?.[s.id]?.length && at >= clip.start && at < clip.start + clip.length);
      const points = clip ? clip.automation[s.id] : s.points;
      if (!points.length) continue;
      const time = clip ? at - clip.start : at;
      const scale = unit === "pan" ? 100 : 1;
      const next = curve(points, time, (hi - lo) * scale, unit === "on") / scale;
      v += (next - v) * s.amount / 100;
    }
    for (const { c, s } of ds) {
      if (s.type === "device" || (s.type === "automation" && !c.fromParam)) continue; // a device writes the value itself
      let x, amount = 1;
      if (s.type === "envelope" && !c.fromParam) { x = s.params.quiet + (s.params.loud - s.params.quiet) * (ENVS.get(s.id) || 0); amount = s.amount / 100; }
      else {
        x = value(s, c.fromParam, at);
        const [from, to, other] = range(s, c.fromParam);
        if (other !== unit) { const k = (x - from) / (to - from); x = unit === "%" ? k * 100 : unit === "pan" ? k * 2 - 1 : 20 * Math.log10(Math.max(k, 1e-5)); }
      }
      if (unit === "%") v *= 1 - amount * (1 - x / 100); else v += amount * x;
    }
    return clamp(v, lo, hi);
  }
  // Solo keeps what passes through the soloed nodes: cables on the way to them, or on from them.
  function soloSets() {
    const picked = g().nodes.filter(soloed);
    if (!picked.length) return null;
    const walk = (from, to) => {
      const set = new Set(picked.map((n) => n.id));
      for (const id of set) for (const c of g().cables) if (!c.param && c[from] === id) set.add(c[to]);
      return set;
    };
    return { up: walk("to", "from"), down: walk("from", "to") };
  }
  // The level at every node's output. source(track) is what the track's clips sound like.
  function levels(source, live) {
    const out = new Map(), solo = soloSets(), at = S.transport.playhead;
    const open = (c) => !solo || (solo.up.has(c.from) && solo.up.has(c.to)) || (solo.down.has(c.from) && solo.down.has(c.to));
    const visit = (id) => {
      if (out.has(id)) return out.get(id);
      out.set(id, 0);
      const n = node(id), act = TYPES[n.type].acts ? value(n, "amount", at) / 100 : 1;
      const port = (p) => Math.sqrt(soundIn(id).filter((c) => c.port === p && !c.mute && (n.type === "envelope" || open(c))).reduce((s, c) => s + visit(c.from) ** 2, 0));
      let l;
      if (n.type === "device") l = n.held.length ? 0.8 : 0;
      else if (n.type === "mic") l = n.active ? 0.6 : 0;
      else if (n.type === "track") {
        const t = trackOf(n), clips = source(t), input = port("in");
        l = notesTrack(t) ? Math.max(clips, input) : Math.hypot(clips, input);
      }
      else if (n.type === "monitor") l = port("in") * (n.signal === "notes" ? Number(act > 0) : act);
      else if (n.type === "crossfader") { const k = value(n, "position", at) / 100 * act; l = port("a") * (1 - k) + port("b") * k; }
      else l = port("in") * (n.type === "instrument" ? act : 1);
      if (n.type === "gain") l *= 10 ** (value(n, "level", at) * act / 40);
      if (n.type === "mute" && value(n, "muted", at) >= 0.5) l *= 1 - act;
      if (n.type === "bus" || n.type === "master") l *= 0.9;
      l = muted(n) ? 0 : Math.min(1.5, l);
      out.set(id, l);
      return l;
    };
    g().nodes.filter((n) => n.type !== "automation").forEach((n) => visit(n.id));
    for (const n of g().nodes.filter((x) => x.type === "envelope")) {
      const to = Math.min(1, out.get(n.id) || 0), now = ENVS.get(n.id) || 0;
      ENVS.set(n.id, live ? now + (to - now) * Math.min(1, 40 / n.params[to > now ? "attack" : "release"]) : 0);
    }
    return out;
  }
  const envelope = (id) => ENVS.get(id) || 0;

  // ---------------- building blocks ----------------
  function make(type, plugin, extra = {}) {
    const t = TYPES[type];
    const n = { id: ++g().seq, type, plugin, name: plugin || t.name, amount: 100, params: { ...(type === "plugin" ? PLUGINS[plugin] : type === "instrument" ? INSTRUMENTS[plugin] : t.params) }, ...(type === "automation" ? { points: [] } : {}), ...extra };
    g().nodes.push(n);
    return n;
  }
  const cable = (from, to, extra = {}) => { const c = { id: ++g().seq, from, to, ...(extra.param ? {} : { port: "in" }), ...extra }; g().cables.push(c); return c; };
  const drop = (c) => { g().cables = g().cables.filter((x) => x !== c); };
  const forget = (id) => { g().cables = g().cables.filter((c) => c.from !== id && c.to !== id); g().nodes = g().nodes.filter((n) => n.id !== id); };
  const inPort = (n) => TYPES[n.type].ins[0];
  // Into the line right after p, and before n.
  function insertAfter(x, p) {
    const c = mainOut(p.id);
    if (c) { cable(x.id, c.to, { port: c.port }); c.to = x.id; c.port = inPort(x); } else cable(p.id, x.id, { port: inPort(x) });
  }
  function insertBefore(x, n) {
    soundIn(n.id).forEach((c) => { c.to = x.id; c.port = inPort(x); });
    cable(x.id, n.id, { port: inPort(n) });
  }
  function insertOn(x, c) { cable(x.id, c.to, { port: c.port }); c.to = x.id; c.port = inPort(x); }
  // Take a node out of its line and join what was before it to what came after.
  function extract(x) {
    const ins = soundIn(x.id), outs = soundOut(x.id), main = outs.find((c) => !c.branch) || outs[0];
    const before = ins[0];
    ins.forEach((c) => { if (main) { c.to = main.to; c.port = main.port; } else drop(c); });
    outs.forEach((c) => { if (c !== main && before) cable(before.from, c.to, { port: c.port, branch: true }); drop(c); });
  }
  const copy = (x) => make(x.type, x.plugin, { name: x.name, params: { ...x.params }, amount: x.amount });

  // ---------------- MIDI devices ----------------
  // A device node starts with its notes only; a knob or pad appears the first time it is touched.
  // What it learnt (order, names) is its profile, remembered per device.
  const paramName = (n, p) => (n.type !== "device" ? p : n.names[p] || (p.startsWith("cc") ? "CC " + p.slice(2) : "Pad " + p.slice(3)));
  const profile = (n) => ({ device: n.device, controls: n.controls.map((c) => ({ key: c.key, kind: c.kind, name: paramName(n, c.key) })) });
  const remember = (n) => { try { localStorage.setItem("sc-midi-profile:" + n.device, JSON.stringify(profile(n))); } catch (e) {} };
  function newDevice(name) {
    let known = [];
    try { known = JSON.parse(localStorage.getItem("sc-midi-profile:" + name)).controls; } catch (e) {}
    return make("device", undefined, { name, device: name, held: [], controls: known.map((c) => ({ key: c.key, kind: c.kind })),
      names: Object.fromEntries(known.map((c) => [c.key, c.name])), params: Object.fromEntries(known.map((c) => [c.key, 0])) });
  }
  // A control sets the value, between the cable's min and max. A level follows a fader's travel.
  const travel = (db) => 10 ** ((db - 12) / 40), fromTravel = (k) => Math.max(-90, 40 * Math.log10(Math.max(k, 1e-9)) + 12);
  const stored = (n, p) => (p === "amount" ? n.amount : n.params[p]);
  const ends = (c, n) => { const [lo, hi] = range(n, c.param); return [c.min ?? lo, c.max ?? hi]; };
  function valueAt(c, n, k) {
    const [a, b] = ends(c, n);
    return c.param === "level" ? fromTravel(travel(a) + (travel(b) - travel(a)) * k) : a + (b - a) * k;
  }
  function placeOf(c, n) {
    const [a, b] = ends(c, n), v = stored(n, c.param);
    return clamp(c.param === "level" ? (travel(v) - travel(a)) / (travel(b) - travel(a)) : (v - a) / (b - a || 1), 0, 1);
  }
  function write(n, param, v) {
    v = clamp(v, ...range(n, param).slice(0, 2));
    if (param !== "amount") n.params[param] = v;
    else { if (v === 0) n.was = n.amount || n.was; n.amount = v; }
  }
  // Where a knob must pass before it takes hold again (0..1), so that nothing jumps.
  function waits(c) {
    const n = node(c.to);
    return n && c.sent !== undefined && c.sent === stored(n, c.param) ? null : n && params(n).includes(c.param) ? placeOf(c, n) : null;
  }
  function turn(c, k, last) {
    const n = node(c.to);
    if (!n || !params(n).includes(c.param)) return;
    const here = placeOf(c, n);
    if (waits(c) !== null && Math.abs(k - here) > 0.03 && (last - here) * (k - here) > 0) return;
    write(n, c.param, valueAt(c, n, k));
    c.sent = stored(n, c.param);
  }
  function press(c, down) {
    const n = node(c.to);
    if (!n || !params(n).includes(c.param)) return;
    const [a, b] = ends(c, n);
    if (c.mode === "hold") write(n, c.param, down ? b : a);
    else if (!down) return;
    else if (c.param === "amount" && c.min === undefined && c.max === undefined) write(n, c.param, n.amount ? 0 : n.was || 100); // bypass and back
    else write(n, c.param, stored(n, c.param) > (a + b) / 2 ? a : b);
  }
  // One message: {device, kind: "note" | "cc" | "plug", channel, num, value 0..127}. Pads are channel 10.
  function receive(p) {
    let n = g().nodes.find((x) => x.type === "device" && x.device === p.device);
    const created = !n;
    if (!n) n = newDevice(p.device);
    const done = { node: n.id, created };
    n.unplugged = p.kind === "plug" && !p.value;
    if (p.kind === "plug") { n.held = []; return done; }
    const pad = p.kind === "note" && p.channel === 10, key = p.kind === "cc" ? "cc" + p.num : pad ? "pad" + p.num : null;
    const note = p.channel * 128 + p.num;
    const hold = (on) => { n.held = n.held.filter((x) => x !== note).concat(on ? [note] : []); };
    if (!key) { hold(p.value > 0); return done; }
    let c = n.controls.find((x) => x.key === key);
    if (!c) {
      c = { key, kind: pad ? "pad" : "knob" };
      n.controls.push(c);
      n.params[key] = 0;
      remember(n);
    }
    const links = drives(n.id, key), k = p.value / 127, last = (n.last?.[key] ?? k);
    n.last = { ...n.last, [key]: k };
    n.params[key] = Math.round(k * 100);
    n.touched = { key, at: Date.now() };
    if (!pad) links.forEach((x) => turn(x, k, last));
    else if (links.length) { hold(false); links.forEach((x) => press(x, p.value > 0)); }
    else hold(p.value > 0); // a pad nobody listens to plays its note
    return done;
  }

  // ---------------- the tracks, as the Edit window reads them ----------------
  const keyOf = (t, n, param) => (param === "level" && faderOf(rootOf(t.id).id) === n ? "volume" : "b" + n.id + (param === TYPES[n.type].primary ? "" : ":" + param));
  // "b12" or "b12:Threshold" -> the node and parameter.
  function target(t, key) {
    if (key === "volume") { const f = faderOf(rootOf(t.id).id); return f && { n: f, param: "level" }; }
    const [id, param] = key.slice(1).split(":"), n = key[0] === "b" && node(+id);
    return n ? { n, param: param || TYPES[n.type].primary } : null;
  }
  const automationLinks = (id) => g().cables.filter((c) => c.to === id && c.param && !c.fromParam && node(c.from).type === "automation");
  // The Edit window continues to edit the original curve when the stack is reordered.
  const automationOf = (n, param) => {
    const link = automationLinks(n.id).filter((c) => c.param === param).sort((a, b) => a.id - b.id)[0];
    return link && node(link.from);
  };
  function automate(n, param, layer = false) {
    const existing = automationOf(n, param);
    if (existing && !layer) return existing;
    const a = make("automation");
    if (existing) {
      const names = new Set(automationLinks(n.id).map((c) => node(c.from).name));
      let i = 2;
      while (names.has(`Automation ${i}`)) i++;
      a.name = `Automation ${i}`;
    }
    cable(a.id, n.id, { param });
    return a;
  }
  // The value of a block as the Edit window writes it: pan in -100..100.
  const editValue = (n) => (n.type === "pan" ? n.params.pan * 100 : TYPES[n.type].primary === "amount" ? n.amount : n.params[TYPES[n.type].primary]);
  // A block for the Edit window, also for a node that is not on the track's line.
  function block(id) {
    const [nid, param] = String(id).split(":"), n = node(+nid);
    if (!n) return null;
    if (!param || param === TYPES[n.type].primary) return { id: n.id, type: ["polarity", "instrument"].includes(n.type) || !INLINE.has(n.type) ? "plugin" : n.type, plugin: n.type === "polarity" ? "Polarity" : n.plugin, name: n.name, bypass: n.amount === 0, value: INLINE.has(n.type) ? editValue(n) : n.params[TYPES[n.type].primary] ?? n.amount };
    const unit = range(n, param)[2];
    return { id: nid + ":" + param, type: unit === "pan" ? "pan" : unit === "%" ? "plugin" : "gain", name: `${n.name} ${param}`, value: param === "amount" ? n.amount : n.params[param] };
  }
  function newRoot(t, to) {
    const type = t.kind === "Aux" ? "bus" : t.kind === "Master" ? "master" : "track";
    const r = make(type, undefined, { track: t.id });
    if (type !== "master") {
      const f = make("gain", undefined, { params: { level: t.mixer.volume } });
      let from = r;
      if (notesTrack(t)) { from = make("instrument", Object.keys(INSTRUMENTS)[0]); cable(r.id, from.id); }
      cable(from.id, f.id);
      if (to) cable(f.id, to.id);
    }
    return r;
  }
  const busByInput = (name) => g().nodes.find((n) => n.type === "bus" && trackOf(n)?.mixer.input === name);
  const exitFor = (output) => (output === MAIN ? g().nodes.find((n) => n.type === "master") : busByInput(output));
  // Every track has its node; a deleted track takes its line with it.
  function reconcile() {
    for (const r of g().nodes.filter((n) => n.track !== undefined && !trackOf(n))) { line(r.id).nodes.forEach((n) => forget(n.id)); forget(r.id); }
    const missing = S.session.tracks.filter((t) => t.kind !== "Folder" && !rootOf(t.id));
    missing.sort((a, b) => ["Master", "Aux"].indexOf(b.kind) - ["Master", "Aux"].indexOf(a.kind)).forEach((t) => newRoot(t, exitFor(t.mixer.output)));
  }
  // What other commands changed on the tracks since project() wrote them.
  function absorb() {
    for (const t of S.session.tracks) {
      const seen = g().shadow[t.id], r = rootOf(t.id);
      if (!seen || !r) continue;
      const top = head(r);
      if (!top) continue; // its notes go nowhere: no sound to change
      const fader = () => faderOf(r.id) || (insertAfter(make("gain"), line(r.id).nodes.at(-1) || r), faderOf(r.id));
      if (t.mixer.volume !== seen.volume) fader().params.level = t.mixer.volume;
      if (!!t.mixer.invert !== seen.invert) {
        const flips = line(r.id).nodes.filter((n) => n.type === "polarity");
        if (!t.mixer.invert) flips.forEach((n) => { extract(n); forget(n.id); });
        else if (flips.length) flips[0].amount = 100;
        else insertAfter(make("polarity"), top);
      }
      if (JSON.stringify(t.mixer.pan) !== seen.pan) {
        let p = line(r.id).nodes.find((n) => n.type === "pan");
        if (!p) { p = make("pan"); insertAfter(p, top); }
        p.params.pan = t.mixer.pan[0];
      }
      if (t.mixer.output !== seen.output && r.type !== "master") {
        const { nodes, exit } = line(r.id), tail = nodes.at(-1) || r, to = exitFor(t.mixer.output);
        if (exit) { if (to) exit.to = to.id; else drop(exit); } else if (to) cable(tail.id, to.id);
      }
      for (const key of new Set([...Object.keys(t.auto || {}), ...Object.keys(seen.auto)])) {
        const now = t.auto?.[key] || [];
        if ((key !== "volume" && key[0] !== "b") || JSON.stringify(now) === JSON.stringify(seen.auto[key] || [])) continue;
        const to = target(t, key);
        if (to && (now.length || automationOf(to.n, to.param))) automate(to.n, to.param).points = structuredClone(now);
      }
    }
  }
  function project() {
    const primary = new Map();
    for (const c of g().cables) {
      if (!c.param || c.fromParam) continue;
      const a = node(c.from), n = node(c.to);
      if (a.type !== "automation" || !params(n).includes(c.param)) continue;
      const key = `${n.id}:${c.param}`;
      const current = primary.get(key);
      if (!current || c.id < current.id) primary.set(key, { id: c.id, a, n, param: c.param });
    }
    g().shadow = {};
    for (const t of S.session.tracks) {
      const r = rootOf(t.id);
      if (!r) continue;
      const { nodes, exit } = line(r.id), fader = faderOf(r.id), at = nodes.indexOf(fader), to = exit && node(exit.to);
      t.chain = nodes.filter((n) => n !== fader && n.type !== "instrument").map((n) => block(n.id));
      t.mixer.faderBefore = at < 0 ? null : nodes[at + 1]?.id ?? null;
      t.mixer.volume = fader ? fader.params.level : 0;
      t.mixer.invert = nodes.some((n) => n.type === "polarity" && n.amount > 0);
      const pan = nodes.find((n) => n.type === "pan");
      if (pan) t.mixer.pan = t.mixer.pan.map((v, i) => (i ? v : pan.params.pan));
      const plugs = nodes.filter((n) => n.type === "plugin").map((n) => n.plugin);
      t.mixer.inserts = Array.from({ length: Math.max(5, plugs.length) }, (_, i) => plugs[i] ?? null);
      t.mixer.sends = t.mixer.sends.map(() => null);
      if (r.type !== "master") t.mixer.output = to?.type === "master" ? MAIN : to?.type === "bus" ? trackOf(to).mixer.input : "none";
      const auto = Object.fromEntries(Object.entries(t.auto || {}).filter(([k]) => k !== "volume" && k[0] !== "b"));
      for (const x of primary.values()) if (x.a.points.length && owner(x.n) === r) auto[keyOf(t, x.n, x.param)] = structuredClone(x.a.points);
      t.auto = auto;
      g().shadow[t.id] = { volume: t.mixer.volume, invert: t.mixer.invert, pan: JSON.stringify(t.mixer.pan), output: t.mixer.output, auto: structuredClone(auto) };
    }
  }
  const sync = () => { if (!g()) return; reconcile(); absorb(); project(); };
  Core.derive(sync);

  // Build the graph from the session's inserts, faders, sends, sidechains and followers.
  function build() {
    const tracks = S.session.tracks.filter((t) => t.kind !== "Folder"), mods = S.session.mods || [];
    const old = tracks.map((t) => ({ t, blocks: Core.chainOf(t).map((b) => ({ ...b })), sends: t.mixer.sends.filter(Boolean), auto: t.auto || {} }));
    S.session.graph = { seq: 0, nodes: [], cables: [], shadow: {} };
    const ids = new Map(), faders = new Map();
    tracks.forEach((t) => make(t.kind === "Aux" ? "bus" : t.kind === "Master" ? "master" : "track", undefined, { track: t.id }));
    for (const { t, blocks } of old) {
      let last = rootOf(t.id);
      const add = (n) => { cable(last.id, n.id); last = n; return n; };
      if (notesTrack(t)) add(make("instrument", t.instrument || Object.keys(INSTRUMENTS)[0]));
      for (const b of blocks) {
        const n = add(make(b.type, b.plugin, { amount: b.bypass ? 0 : 100 }));
        if (b.type === "gain") n.params.level = b.value || 0;
        ids.set(t.id + ":" + b.id, n);
      }
      if (t.mixer.pan.length === 1 && t.mixer.pan[0]) add(make("pan", undefined, { params: { pan: t.mixer.pan[0] } }));
      if (t.mixer.invert) add(make("polarity"));
      faders.set(t.id, add(make("gain", undefined, { params: { level: t.mixer.volume } })));
      const to = t.kind !== "Master" && exitFor(t.mixer.output);
      if (to) cable(faders.get(t.id).id, to.id);
    }
    for (const { t, sends } of old) for (const s of sends) {
      const bus = busByInput(s.bus);
      if (!bus) continue; // a send to a bus no track listens on is silent
      const gain = make("gain", undefined, { params: { level: s.db } });
      cable(faders.get(t.id).id, gain.id, { branch: true });
      cable(gain.id, bus.id);
    }
    const listen = (trackId) => { const n = make("envelope"); cable(rootOf(trackId).id, n.id, { branch: true }); return n; };
    for (const { t, blocks } of old) for (const b of blocks) if (b.key && rootOf(b.key)) {
      const env = listen(b.key);
      env.params.loud = -9;
      cable(env.id, faders.get(t.id).id, { param: "level" });
    }
    for (const f of mods) {
      const env = listen(f.source);
      env.params.loud = f.targets[0]?.amount ?? -6;
      for (const x of f.targets) { const n = ids.get(x.track + ":" + x.block); if (n) cable(env.id, n.id, { param: x.param }); }
    }
    delete S.session.mods;
    for (const { t, auto } of old) for (const [key, points] of Object.entries(auto)) {
      const n = key === "volume" ? faders.get(t.id) : ids.get(t.id + ":" + key.slice(1));
      if (n && points.length) automate(n, key === "volume" ? "level" : TYPES[n.type].primary).points = structuredClone(points);
    }
    project();
  }

  // ---------------- commands ----------------
  const fail = (note) => ({ ok: false, note });
  Core.extend(({ H, snapshot }) => {
    const step = (label, edit) => { snapshot(label); return edit() || {}; };
    const several = (p) => p.nodes.map(node).filter(Boolean);
    function connect(p) {
      const a = node(p.from), b = node(p.to);
      if (!a || !b) return fail("no such node");
      if (p.param) {
        if (b.type === "device" || !params(b).includes(p.param)) return fail("no such parameter");
        if (!p.fromParam && TYPES[a.type].out !== "control") return fail("a sound drives a parameter through an envelope");
        const had = drivers(b.id, p.param).find((c) => c.from === a.id && c.fromParam === p.fromParam);
        if (had) return step("Unlink", () => drop(had));
        if (reaches(b.id, a.id)) return fail("would feed back");
        return step("Link", () => {
          // One control per parameter: the new one takes over.
          if (a.type === "device") drivers(b.id, p.param).filter((c) => node(c.from).type === "device").forEach(drop);
          if (a.type === "envelope" && !p.fromParam && !g().cables.some((c) => c.from === a.id && c.param))
            Object.assign(a.params, range(b, p.param)[2] === "%" ? { quiet: 0, loud: 100 } : { quiet: 0, loud: -12 });
          cable(a.id, b.id, { param: p.param, fromParam: p.fromParam });
        });
      }
      if (!fits(a, b)) return fail("connect matching audio or MIDI ports");
      const port = p.port || TYPES[b.type].ins.find((q) => !soundIn(b.id).some((c) => c.port === q)) || inPort(b);
      if (!TYPES[b.type].ins.includes(port)) return fail("no such input port");
      const had = soundOut(a.id).find((c) => c.to === b.id && c.port === port);
      if (had) return step("Disconnect", () => drop(had));
      // A copy into a bus gets its own level; drawing it again takes that level out.
      const copying = b.type === "bus" && mainOut(a.id), row = copying && rowInto(a.id, b.id);
      if (row) return step("Disconnect", () => { forget(row.id); g().nodes.filter((n) => n.type === "automation" && !g().cables.some((c) => c.from === n.id)).forEach((n) => forget(n.id)); });
      if (reaches(b.id, a.id)) return fail("would feed back");
      if (copying) return step("Connect", () => {
        const level = make("gain", undefined, { params: { level: -12 } });
        cable(a.id, level.id, { branch: true });
        cable(level.id, b.id);
        return { node: level.id };
      });
      return step("Connect", () => { cable(a.id, b.id, { port, branch: b.type === "envelope" || !!mainOut(a.id) }); });
    }
    // Run an edit that rewires lines; take it back if it would make a loop.
    function guarded(label, edit) {
      const before = structuredClone(g());
      snapshot(label);
      edit();
      const loop = g().cables.some((c) => reaches(c.to, c.from));
      if (loop || g().cables.some((c) => !c.param && !fits(node(c.from), node(c.to)))) { S.session.graph = before; S.undo.pop(); return fail(loop ? "would feed back" : "wrong kind of signal there"); }
      return {};
    }
    function add(p) {
      if (p.type === "track" || p.type === "bus") {
        return step("New " + p.type, () => {
          const tracks = S.session.tracks, kind = p.type === "bus" ? "Aux" : p.notes ? "Instrument" : "Audio";
          const id = Math.max(...tracks.flatMap((t) => [t.id, ...t.clips.map((c) => c.id)])) + 1;
          let n = 1;
          const base = p.notes ? "Inst" : TYPES[p.type].name;
          while (tracks.some((t) => t.name === `${base} ${n}`)) n++;
          const name = `${base} ${n}`;
          tracks.splice(tracks.findIndex((t) => t.kind === "Master"), 0, { id, name, kind, format: "Mono", color: [110, 130, 150], view: kind === "Aux" ? "volume" : "waveform", height: "Medium", clips: [],
            mixer: { volume: 0, pan: [0], mute: false, solo: false, input: kind === "Aux" ? name : "In 1", output: MAIN, automation: "Read", inserts: Array(5).fill(null), sends: Array(5).fill(null) } });
          return { node: newRoot(tracks.find((t) => t.id === id), exitFor(MAIN)).id };
        });
      }
      if (!TYPES[p.type]) return fail("no such node type");
      if (p.type === "monitor") {
        const c = g().cables.find((x) => x.id === p.cable && !x.param);
        if (!c) return fail("choose an audio or MIDI cable");
        return step("Insert Input Monitor", () => {
          const n = make("monitor", undefined, { signal: outOf(node(c.from)) });
          insertOn(n, c);
          return { node: n.id };
        });
      }
      // Optionally straight into a line: after a node, or into a cable.
      return step("Add Node", () => {
        const n = make(p.type, p.plugin), joins = INLINE.has(n.type) || n.type === "crossfader", c = g().cables.find((x) => x.id === p.cable && !x.param), after = node(p.after);
        if (joins && c && !isNotes(c) && n.type !== "instrument") insertOn(n, c);
        else if (n.type === "instrument" && after && outOf(after) === "notes") {
          // Another instrument on the same notes is a layer: it goes where the track's sound goes.
          const first = !mainOut(after.id), to = !first && line(after.id).exit;
          cable(after.id, n.id, { branch: !first });
          if (to) cable(n.id, to.to);
        } else if (joins && after && n.type !== "instrument" && outOf(after) === "sound") insertAfter(n, after);
        return { node: n.id };
      });
    }
    function remove(p) {
      const list = several(p).filter((n) => n.type !== "master" && n.type !== "track");
      if (!list.length) return fail("tracks are removed in the Edit window");
      if (list.some((n) => n.type === "instrument" && onLine(n))) return fail("a track keeps its instrument: replace or bypass it");
      return step("Remove Node", () => {
        for (const n of list) {
          if (n.type === "bus") S.session.tracks = S.session.tracks.filter((t) => t.id !== n.track);
          if (n.type !== "instrument") extract(n);
          forget(n.id);
        }
        g().nodes.filter((n) => n.type === "automation" && !g().cables.some((c) => c.from === n.id)).forEach((n) => forget(n.id));
      });
    }
    function move(p) {
      const x = node(p.node), other = p.cable ? g().cables.find((c) => c.id === p.cable) : node(p.before ?? p.after);
      if (!x || !INLINE.has(x.type) && x.type !== "crossfader" || x.type === "instrument" || !other || other === x) return fail("nothing to move");
      if (p.cable && (other.from === x.id || other.to === x.id || other.param)) return fail("already there");
      return guarded("Move Node", () => {
        extract(x);
        if (p.cable) insertOn(x, other); else if (p.before !== undefined) insertBefore(x, other); else insertAfter(x, other);
      });
    }
    // Send a root's whole line somewhere else: its last node's output moves.
    function route(p) {
      const r = node(p.from), to = node(p.to);
      if (!r || !to || !TYPES[to.type].ins.length) return fail("nowhere to route");
      const { nodes, exit } = line(r.id), tail = nodes.at(-1) || r;
      if (!fits(tail, to)) return fail("wrong kind of signal there");
      if (reaches(to.id, tail.id)) return fail("would feed back");
      return step("Route", () => { if (exit) { exit.to = to.id; exit.port = inPort(to); } else cable(tail.id, to.id, { port: inPort(to) }); });
    }
    // The Edit window's chain commands, on the track's line.
    const chain = (p, label, edit) => {
      const [t] = [S.session.tracks.find((x) => x.id === p.track || x.name === p.track)];
      if (!t) return fail("no track");
      if (t.frozen) return fail("frozen");
      return step(label, () => ({ track: t.id, ...edit(rootOf(t.id), line(rootOf(t.id).id).nodes, faderOf(rootOf(t.id).id)) }));
    };
    return {
      "graph.add": add,
      "graph.remove": remove,
      "graph.extract": (p) => { const x = node(p.node); return x && !TYPES[x.type].root && x.type !== "instrument" ? step("Take Out", () => { extract(x); }) : fail("a track stays on its line"); },
      "graph.move": move,
      "graph.route": route,
      // What a device sends is playing, not editing: no undo step.
      "midi.input": receive,
      "graph.mic_input": (p) => {
        const device = p.device ?? TYPES.mic.name;
        let n = g().nodes.find((x) => x.type === "mic" && (x.device ?? TYPES.mic.name) === device);
        const created = !n;
        if (!n) n = make("mic", undefined, { device, name: device });
        n.unplugged = !p.plugged;
        n.active = p.plugged && p.active;
        return { node: n.id, created };
      },
      "midi.rename": (p) => { const n = node(p.node); return n?.type === "device" ? step("Rename Control", () => { n.names[p.key] = p.name; remember(n); }) : fail("not a device"); },
      "midi.reorder": (p) => {
        const n = node(p.node), c = n?.controls?.find((x) => x.key === p.key);
        return c ? step("Move Control", () => { const at = n.controls.findIndex((x) => x.key === p.to); n.controls.splice(n.controls.indexOf(c), 1); n.controls.splice(at, 0, c); remember(n); }) : fail("no such control");
      },
      // min and max in the parameter's unit (null: the whole range); mode "toggle" or "hold" for a pad.
      "midi.link": (p) => {
        const c = g().cables.find((x) => x.id === p.cable && x.param);
        if (!c) return fail("no such link");
        return step("Change Link", () => { for (const k of ["min", "max", "mode"]) if (k in p) { if (p[k] === null) delete c[k]; else c[k] = p[k]; } delete c.sent; });
      },
      "graph.replace": (p) => {
        const n = node(p.node);
        if (n?.type !== "instrument" || !INSTRUMENTS[p.plugin]) return fail("not an instrument");
        return step("Replace Instrument", () => {
          n.params = Object.fromEntries(Object.entries(INSTRUMENTS[p.plugin]).map(([k, v]) => [k, n.params[k] ?? v]));
          Object.assign(n, { plugin: p.plugin, name: p.plugin });
          return { node: n.id };
        });
      },
      "graph.connect": connect,
      "graph.disconnect": (p) => { const c = g().cables.find((x) => x.id === p.cable); return c ? step("Disconnect", () => drop(c)) : fail("no such cable"); },
      // A sound onto a parameter: an envelope listens and drives it.
      "graph.listen": (p) => {
        const a = node(p.from), b = node(p.to);
        if (!a || !b || outOf(a) !== "sound") return fail("only sound can be followed");
        if (reaches(b.id, a.id)) return fail("would feed back");
        return step("Listen", () => {
          const env = make("envelope");
          cable(a.id, env.id, { branch: true });
          if (range(b, p.param)[2] === "%") Object.assign(env.params, { quiet: 0, loud: 100 });
          cable(env.id, b.id, { param: p.param });
          return { node: env.id };
        });
      },
      "graph.set": (p) => {
        const n = node(p.node);
        if (!n || !params(n).includes(p.param)) return fail("no such parameter");
        return step("Change " + p.param, () => {
          { const v = clamp(p.value, ...range(n, p.param).slice(0, 2)); if (p.param === "amount") { if (v === 0) n.was = p.was || n.amount || n.was; n.amount = v; } else n.params[p.param] = v; }
          return { node: n.id, value: p.value };
        });
      },
      "graph.bypass": (p) => {
        const list = several(p).filter((n) => TYPES[n.type].acts);
        if (!list.length) return fail("nothing to bypass");
        return step("Bypass", () => {
          const on = p.value ?? !list.every((n) => n.amount === 0);
          list.forEach((n) => { if (on) { n.was = n.amount || n.was; n.amount = 0; } else if (!n.amount) n.amount = n.was || 100; });
          return { value: on };
        });
      },
      "graph.mute": (p) => { const n = node(p.node), t = trackOf(n); return t ? step("Mute", () => { t.mixer.mute = !t.mixer.mute; }) : fail("only tracks and buses mute"); },
      // A muted cable carries nothing; it keeps its place and the levels around it.
      "graph.cable_mute": (p) => { const c = g().cables.find((x) => x.id === p.cable && !x.param); return c ? step("Mute Cable", () => { c.mute = !c.mute; return { muted: c.mute }; }) : fail("no such sound cable"); },
      "graph.solo": (p) => {
        const n = node(p.node), t = trackOf(n);
        if (!t) return fail("only tracks and buses solo");
        return step("Solo", () => {
          const on = !soloed(n) || (p.exclusive && g().nodes.some((x) => x !== n && soloed(x)));
          if (p.exclusive) g().nodes.forEach((x) => { if (trackOf(x)) trackOf(x).mixer.solo = false; });
          t.mixer.solo = on;
        });
      },
      "graph.automation_points": (p) => {
        const a = node(p.node), clip = p.clip === undefined ? null : S.session.tracks.flatMap((t) => t.clips).find((c) => c.id === p.clip);
        if (a?.type !== "automation" || (p.clip !== undefined && !clip)) return fail("automation source unavailable");
        const points = p.points.map(({ t, v, c }) => ({ t: Math.round(t), v, c: c || 0 })).sort((x, y) => x.t - y.t);
        return step(p.label || "Edit Automation", () => {
          if (clip) clip.automation = { ...clip.automation, [a.id]: points };
          else a.points = points;
        });
      },
      "graph.automate": (p) => {
        const n = node(p.node);
        return n && params(n).includes(p.param) ? step("Automate", () => ({ node: automate(n, p.param, p.layer).id })) : fail("no such parameter");
      },
      "graph.automation_order": (p) => {
        const c = g().cables.find((c) => c.id === p.cable);
        if (!c) return fail("no such automation");
        const links = automationLinks(c.to), from = links.indexOf(c);
        const relative = links.find((link) => link.id === p.relative);
        if (from < 0 || !relative) return fail("choose another automation on the same node");
        if (c === relative) return {};
        const reordered = links.filter((link) => link !== c);
        reordered.splice(reordered.indexOf(relative) + Number(!!p.after), 0, c);
        if (reordered.every((link, index) => link === links[index])) return {};
        return step("Reorder Automation", () => {
          const selected = new Set(links);
          let index = 0;
          g().cables = g().cables.map((link) => selected.has(link) ? reordered[index++] : link);
        });
      },
      // A new bus for these nodes' lines.
      "graph.bus": (p) => {
        const tails = several(p).map((n) => { const r = owner(n); return r && r.type !== "master" ? r : null; }).filter(Boolean);
        if (!tails.length) return fail("select tracks or buses");
        const made = add({ type: "bus" });
        for (const r of new Set(tails)) { const { nodes, exit } = line(r.id), tail = nodes.at(-1) || r; if (exit) { exit.to = made.node; exit.port = "in"; } else cable(tail.id, made.node); }
        return made;
      },
      "chain.add": (p) => chain(p, "Add Block", (r, nodes, fader) => {
        const x = make(p.type, p.plugin);
        insertAfter(x, fader && nodes.at(-1) === fader ? nodes.at(-2) || r : nodes.at(-1) || r);
        return { block: x.id };
      }),
      "chain.remove": (p) => chain(p, "Remove Block", () => { const x = node(p.block); if (x) { extract(x); forget(x.id); } }),
      "chain.duplicate": (p) => chain(p, "Duplicate Block", () => { const x = node(p.block), y = copy(x); insertAfter(y, x); return { block: y.id }; }),
      "chain.move": (p) => chain(p, "Move Block", (r, nodes, fader) => {
        const x = node(p.block), at = nodes.indexOf(fader), after = at < 0 ? null : nodes[at + 1];
        const first = nodes.filter((n) => n.type === "instrument"), order = nodes.filter((n) => n !== x && n !== fader && n.type !== "instrument");
        order.splice(p.to, 0, x);
        order.unshift(...first);
        // The fader stays before the same block; if that block moved, before the one that followed it.
        if (fader) { const next = after === x ? nodes[at + 2] : after, i = next ? order.indexOf(next) : -1; order.splice(i < 0 ? order.length : i, 0, fader); }
        const exit = line(r.id).exit, mains = [r, ...nodes].slice(0, nodes.length).map((n) => mainOut(n.id)), seq = [r, ...order];
        mains.forEach((c, i) => { c.from = seq[i].id; c.to = seq[i + 1].id; });
        if (exit) exit.from = seq.at(-1).id;
        return { block: x.id };
      }),
      "chain.set": (p) => chain(p, "Change Block", () => {
        const [id, param] = String(p.block).split(":"), x = node(+id);
        if (p.name) x.name = p.name;
        if (p.bypass !== undefined) { if (p.bypass) { x.was = x.amount || x.was; x.amount = 0; } else x.amount = x.was || 100; }
        if (p.value !== undefined) {
          const key = param || TYPES[x.type].primary;
          const v = clamp(x.type === "pan" ? p.value / 100 : p.value, ...range(x, key).slice(0, 2));
          if (key === "amount") x.amount = v; else x.params[key] = v;
        }
        return { block: p.block };
      }),
    };
  });

  return { paramName, profile, waits, outOf, inOf, isNotes, fits, onLine, INSTRUMENTS: Object.keys(INSTRUMENTS), PLUGINS: Object.keys(PLUGINS), TYPES, INLINE, build, node, trackOf, rootOf, soundIn, soundOut, mainOut, drivers, drives, range, params, label, muted, soloed,
    reaches, rowInto, line, faderOf, faderTrack, owner, value, levels, envelope, block, keyOf, automationOf, automationLinks };
})();
