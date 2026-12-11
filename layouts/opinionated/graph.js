// SoundCraft Opinionated: the Mix window. This file only draws Mixer (model.js) and sends it commands;
// node positions, what is open and what the panel holds are the only things it keeps.
const M = Mixer;
const G = { pos: {}, placed: new Map(), stackOffsets: new Map(), filteredTypes: new Set(), newAt: null, moving: null, zoom: 1, pan: { x: 24, y: 44 }, fit: true, views: [], view: 0, dockDrag: null, open: new Set(), sel: new Set(), dockH: 0 };
const nodeTypes = [
  ["Automation", ["automation"]],
  ["Plug-in effects", ["plugin"]],
  ["Gains", ["gain"]],
  ["Hardware", ["device", "mic"]],
  ["Tracks", ["track"]],
  ["Instruments", ["instrument"]],
  ["Buses and Master", ["bus", "master"]],
  ["Signal tools", ["pan", "mute", "polarity", "monitor", "crossfader", "envelope"]],
];
const compactNode = (el) => el.classList.contains("gcompact");
const gr = () => S.session.graph;
const mixTracks = () => S.session.tracks.filter((t) => !t.hidden && t.kind !== "Folder");
const groups = () => S.session.tracks.filter((t) => t.kind === "Folder");
// The tracks a track's control acts on: the whole group when it links the mix.
const linked = (t) => { const f = t.folder && S.session.tracks.find((x) => x.id === t.folder); return f?.link.mix ? mixTracks().filter((x) => x.folder === f.id).map((x) => x.id) : [t.id]; };
const hex = (t) => `rgb(${t.color.join(",")})`;
const colorOf = (n) => { const t = M.trackOf(M.owner(n)); return t ? hex(t) : "#e0b050"; };
const dbText = (db) => (db <= -89.5 ? "-∞" : (db > 0 ? "+" : "") + db.toFixed(1));
const fmt = (unit, v) => (unit === "dB" ? dbText(v) : unit === "%" ? Math.round(v) + "%" : unit === "pan" ? (Math.abs(v) < 0.005 ? "C" : Math.round(Math.abs(v) * 100) + (v < 0 ? " L" : " R"))
  : unit === ":1" ? v.toFixed(1) + ":1" : unit === "ms" ? Math.round(v) + " ms" : unit === "on" ? (v >= 0.5 ? "muting" : "open") : String(+v.toFixed(1)));
const STEP = { dB: 0.5, "%": 5, pan: 0.05, ":1": 0.5, ms: 10, on: 1, "": 1 };
const base = (n, p) => (p === "amount" ? n.amount : n.params[p]);
const isRoot = (n) => !!M.TYPES[n.type].root;
const isOpenable = (n) => Object.keys(n.params).some((p) => p !== M.TYPES[n.type].primary);

// ---------------- values ----------------
// A track's own fader moves like the Edit window's: its linked group goes with it.
function setParam(n, param, value, alone) {
  const root = param === "level" && M.faderTrack(n);
  if (!root) return d("graph.set", { node: n.id, param, value }, "node");
  const t = M.trackOf(root), ids = alone ? [t.id] : linked(t);
  return d("mix.volume", ids.length > 1 ? { tracks: ids, delta_db: +(value - n.params.level).toFixed(1) } : { tracks: ids, db: value }, "node");
}
function bump(n, p, dir, alone) {
  const [lo, hi, unit] = M.range(n, p);
  setParam(n, p, +Math.max(lo, Math.min(hi, base(n, p) + dir * STEP[unit])).toFixed(2), alone);
}
const typeParam = (n, p) => {
  const scale = M.range(n, p)[2] === "pan" ? 100 : 1;
  valueBox(`${M.label(n)} ${p}`, String(+(base(n, p) * scale).toFixed(2)), (v) => (Number.isFinite(parseFloat(v)) ? (setParam(n, p, parseFloat(v) / scale), { ok: true }) : { ok: false }));
};
// Open the destination's automation directly in the timeline.
function editParam(n, param) {
  const a = M.automationOf(n, param)?.id ?? d("graph.automate", { node: n.id, param }, "automate").node;
  if (a === undefined) return;
  V.graphAuto = { id: a, to: n.id, param };
  V.bottom = "automation";
  d("window.edit", {}, "node");
}
function openNode(n) {
  const type = M.TYPES[n.type];
  if (n.type === "automation") { const c = gr().cables.find((x) => x.from === n.id && x.param); if (c) { V.graphAuto = { id: n.id, to: c.to, param: c.param }; V.bottom = "automation"; d("window.edit", {}, "node"); } return; }
  if (n.type === "plugin" || n.type === "instrument") return d("demo.plugin_window", { track: M.owner(n) ? M.label(M.owner(n)) : "Graph", plugin: n.plugin }, "node");
  if (type.primary) return typeParam(n, type.primary);
}

// ---------------- rows: nodes in line sit side by side, without a cable ----------------
const SNAP = 5; // the gap between them, bridged by a short tick
const canSnapInline = (c) => !c.param && !c.branch && !c.mute && !isRoot(M.node(c.to)) && M.node(c.to).type !== "monitor" && M.node(c.from).type !== "device" && (M.soundIn(c.to).length === 1 || M.node(c.to).type === "instrument");
const snapped = (c) => !G.pos[c.to] && canSnapInline(c);
const nextOf = (id) => { const c = M.mainOut(id); return c && snapped(c) ? c.to : null; };
const rowFrom = (id) => { const ids = [id]; for (let x = nextOf(id); x !== null; x = nextOf(x)) ids.push(x); return ids; };
function rows() {
  const inside = new Set(gr().nodes.map((n) => nextOf(n.id)).filter((x) => x !== null));
  return gr().nodes.filter((n) => !inside.has(n.id)).map((n) => rowFrom(n.id));
}

// ---------------- stacks: copies into a bus, one row per source ----------------
// A gain fed by a copy and feeding one bus. Dragged away (G.pos) it is a free node again.
function stackBus(n, wherever) {
  if (n.type !== "gain" || (!wherever && G.pos[n.id]) || M.drivers(n.id, "amount").length || M.drives(n.id, "amount").length) return null;
  const ins = M.soundIn(n.id), outs = M.soundOut(n.id);
  if (ins.length !== 1 || !ins[0].branch || outs.length !== 1 || outs[0].mute) return null;
  const to = M.node(outs[0].to);
  return to.type === "bus" ? to : null;
}
const sourceName = (n) => M.label(M.owner(n) || n);
const order = (n) => { const t = M.trackOf(M.owner(n)); return t ? S.session.tracks.indexOf(t) : 999; };
const stackOf = (busId) => gr().nodes.filter((n) => stackBus(n)?.id === busId).sort((a, b) => order(a) - order(b));
// A level as a short horizontal fader: drag (Shift: fine), wheel, double-click to type.
function levelBar(n) {
  return h("span", { cls: "glvl", title: "Level. Drag (Shift: fine) · wheel: 0.5 dB · double-click: type",
    onwheel: (e) => { e.preventDefault(); e.stopPropagation(); bump(n, "level", e.deltaY < 0 ? 1 : -1); }, ondblclick: (e) => e.stopPropagation(),
    onmousedown: (e) => {
      e.stopPropagation();
      if (e.button !== 0) return;
      if (e.detail === 2) return typeParam(n, "level");
      const el = e.currentTarget, from = POS(Math.max(-90, n.params.level)); // the same travel at every zoom
      let v = n.params.level;
      follow(e, (dx, dy, ev) => { v = +DB(Math.max(0, Math.min(1, from + dx / (SHIFT ? 900 : 220)))).toFixed(1); el.firstChild.style.width = POS(v) * 100 + "%"; showPos(ev, `${sourceName(n)} ${dbText(v)} dB`, "Escape cancels"); },
        (ok, moved) => { if (!moved) return; hidePos(); if (ok) setParam(n, "level", v); else render(); });
    } }, h("i", { style: { width: POS(Math.max(-90, n.params.level)) * 100 + "%" } }));
}
function rowEl(n, bus) {
  const el = h("div", { cls: "gnode gstacked" + (G.sel.has(n.id) ? " sel" : "") + (n.amount === 0 ? " off" : ""), "data-node": n.id, title: `${sourceName(n)} → ${M.label(bus)} · drag out to free it · right-click: more`,
    onmousedown: (e) => nodeDown(e, n), oncontextmenu: (e) => nodeMenu(e, n) },
    h("span", { cls: "gin", "data-port": "in" }), h("span", { cls: "gname" }, sourceName(n)),
    n.amount < 100 ? h("span", { cls: "gtag" }, Math.round(n.amount) + "%") : null,
    pill(n, "level", "gval"), levelBar(n), h("span", { cls: "gmeter", "data-g": n.id }, h("i")));
  el.style.setProperty("--c", colorOf(n));
  return el;
}

// ---------------- nodes ----------------
const stop = { onmousedown: (e) => e.stopPropagation(), ondblclick: (e) => e.stopPropagation() };
const btn = (cls, text, on, title, click) => h("span", { cls: `hb ${cls}${on ? " on" : ""}`, title, ...stop, onclick: click }, text);
const SOLO = "Solo: only what passes through here. Shift-click: add to the soloed ones";
// Solo and Mute on tracks and buses (the Master only mutes). Other nodes have an amount bar.
const smbOf = (n) => {
  const t = M.trackOf(n);
  return t ? [recordArmButton(t, "node"),
    n.type === "master" ? null : btn("solo", "S", M.soloed(n), SOLO, (e) => soloClick(e, linked(t), "node")),
    btn("mute", "M", M.muted(n), "Mute", () => d("mix.mute", { tracks: linked(t) }, "node"))] : [];
};
// Bypass is amount 0 %; switching back returns each node to the value it had.
function toggle(list, src) {
  const acting = list.filter((x) => M.TYPES[x.type].acts);
  if (acting.length) d("graph.bypass", { nodes: acting.map((x) => x.id), value: !acting.every((x) => x.amount === 0) }, src);
}
// Every parameter on screen is a .gparam: something a cable can start at or end on.
function pill(n, p, cls) {
  const unit = M.range(n, p)[2];
  return h("span", { cls: "gparam" + (cls ? " " + cls : "") + (M.drivers(n.id, p).length ? " driven" : ""), "data-node": n.id, "data-param": p,
    title: `${M.label(n)} · ${p} · wheel, double-click to type · drag onto a parameter to drive it, or onto the panel · right-click: more`,
    onwheel: (e) => { e.preventDefault(); e.stopPropagation(); bump(n, p, e.deltaY < 0 ? 1 : -1, e.ctrlKey); },
    onmousedown: (e) => pillDown(e, n, p), oncontextmenu: (e) => paramMenu(e, n, p) }, cls ? null : p + " ", h("b", { "data-live": n.id + ":" + p }, fmt(unit, base(n, p))));
}
// The amount bar: drag along it; double-click switches between 0 % (bypassed) and the value it had.
let wheeled = null; // the amount before a run of wheel steps: what a double-click brings back
function actBar(n) {
  return h("span", { cls: "gparam gact" + (n.amount < 100 ? " part" : "") + (M.drivers(n.id, "amount").length ? " driven" : ""), "data-node": n.id, "data-param": "amount",
    title: n.type === "monitor" ? "Input level · drag or wheel · double-click to mute or restore" : "Amount. Double-click: bypass and back (Shift: every node) · drag or wheel · right-click: drive, automate, panel",
    onwheel: (e) => {
      e.preventDefault(); e.stopPropagation();
      if (!wheeled || wheeled.id !== n.id || Date.now() - wheeled.at > 800) wheeled = { id: n.id, from: n.amount };
      wheeled.at = Date.now();
      d("graph.set", { node: n.id, param: "amount", value: Math.max(0, Math.min(100, n.amount + (e.deltaY < 0 ? 5 : -5))), was: wheeled.from }, "node");
    },
    oncontextmenu: (e) => paramMenu(e, n, "amount"), ondblclick: (e) => e.stopPropagation(), onmousedown: (e) => {
      e.stopPropagation();
      if (e.button !== 0) return;
      if (e.detail === 2) return toggle(e.shiftKey ? gr().nodes : [n], "node");
      const el = e.currentTarget, r = el.getBoundingClientRect(), at = (ev) => Math.round(Math.max(0, Math.min(100, (ev.clientX - r.left) / r.width * 100)));
      let v = n.amount;
      follow(e, (dx, dy, ev) => { v = at(ev); el.firstChild.style.width = v + "%"; showPos(ev, `Amount ${v} %`, "Escape cancels"); },
        (ok, moved) => { if (!moved) return; hidePos(); if (ok) d("graph.set", { node: n.id, param: "amount", value: v }, "node"); else render(); });
    } }, h("i", { "data-act": n.id, style: { width: n.amount + "%" } }));
}
// ---------------- MIDI devices ----------------
// A control dragged to a parameter is the MIDI learn; dragged onto a sibling, it moves there.
function ctlDown(e, n, c) {
  if (e.button !== 0) return;
  e.stopPropagation(); e.preventDefault(); closeMenus();
  const name = M.paramName(n, c.key);
  rubber(e, anchor(e.currentTarget, "right"), "gctl link", (ev) => {
    const own = under(ev, `#gworld .gctlin[data-node="${n.id}"]`);
    if (own) return own.dataset.param === c.key ? null : { el: own, own: own.dataset.param, say: "Move here" };
    const to = aimAt(ev, n.id);
    return to && { ...to, say: to.pill ? `${name} → ${M.label(M.node(to.id))} ${to.param}` : `${name} → a parameter of ${M.label(M.node(to.id))}` };
  }, (to, ev) => {
    if (!to) return;
    if (to.own) return d("midi.reorder", { node: n.id, key: c.key, to: to.own }, "control drag");
    const link = (param) => d("graph.connect", { from: n.id, fromParam: c.key, to: to.id, param }, "midi learn");
    if (to.pill) link(to.param); else paramChoice(M.node(to.id), ev, link);
  });
}
const renameControl = (n, key) => valueBox("Name of " + M.paramName(n, key), M.paramName(n, key), (v) => (v.trim() ? (d("midi.rename", { node: n.id, key, name: v.trim() }, "device"), { ok: true }) : { ok: false }));
function ctlMenu(e, n, c) {
  e.preventDefault(); e.stopPropagation();
  menu([item("Rename…", () => renameControl(n, c.key)),
    ...M.drives(n.id, c.key).map((l) => item(`Stop driving ${M.label(M.node(l.to))} ${l.param}`, () => d("graph.disconnect", { cable: l.id }, "control menu")))], e.clientX, e.clientY);
}
function exportProfile(n) {
  const a = h("a", { href: URL.createObjectURL(new Blob([JSON.stringify(M.profile(n), null, 2)], { type: "application/json" })), download: n.device + ".midi-profile.json" });
  document.body.append(a); a.click(); a.remove();
}
function ctlEl(n, c) {
  const links = M.drives(n.id, c.key), name = M.paramName(n, c.key), v = n.params[c.key];
  const wait = c.kind === "knob" ? links.map((l) => M.waits(l)).find((x) => x !== null) : undefined;
  const hit = n.touched?.key === c.key && Date.now() - n.touched.at < 600;
  return h("span", { cls: `gparam gctlin ${c.kind}` + (links.length ? " linked" : "") + (hit ? " hit" : ""), "data-node": n.id, "data-param": c.key,
    title: `${name} · drag onto a parameter to control it, onto another control to move it · double-click: rename` + (wait !== undefined ? " · turn past the mark to take hold" : ""),
    onmousedown: (e) => { if (e.button === 0 && e.detail === 2) { e.stopPropagation(); return renameControl(n, c.key); } ctlDown(e, n, c); }, oncontextmenu: (e) => ctlMenu(e, n, c) },
    h("span", { cls: "gcname" }, name), h("b", { "data-live": n.id + ":" + c.key }, String(v)), h("i", { style: { width: v + "%" } }),
    wait !== undefined ? h("em", { style: { left: wait * 100 + "%" } }) : null);
}
function deviceEl(n) {
  return h("div", { cls: "gnode t-device" + (G.sel.has(n.id) ? " sel" : "") + (n.unplugged ? " unplugged" : ""), "data-node": n.id, onmousedown: (e) => nodeDown(e, n), oncontextmenu: (e) => nodeMenu(e, n) },
    h("div", { cls: "ghead" }, h("span", { cls: "gname" }, n.name), n.unplugged ? h("span", { cls: "gtag" }, "unplugged") : n.held.length ? h("span", { cls: "gtag playing" }, "♪") : null),
    n.controls.length ? h("div", { cls: "gctls" }, ...n.controls.map((c) => ctlEl(n, c))) : h("span", { cls: "ghint" }, "touch a knob or pad"),
    h("span", { cls: "gmeter", "data-g": n.id }, h("i")),
    h("span", { cls: "gout notes", title: "Notes: drag onto a MIDI track or instrument", onmousedown: (e) => wireDown(e, n) }));
}
// A new device shows up where you are looking.
function showDevice(r, y) {
  if (V.window !== "mix") return;
  if (r.created && $("#center")) {
    const box = $("#center").getBoundingClientRect();
    G.pos[r.node] = toWorld(box.left + 160, box.top + y); // clear of the buttons along the top
    render();
  }
  drawMeters();
}
addEventListener("sc-midi", (e) => showDevice(d("midi.input", e.detail, "midi"), 90));
addEventListener("sc-mic", (e) => showDevice(d("graph.mic_input", e.detail, "dev microphone"), 160));

// ---------------- nodes ----------------
function automationLink(n) {
  const cables = gr().cables.filter((c) => c.from === n.id && !c.fromParam);
  return cables.length === 1 && cables[0].param ? cables[0] : null;
}
function automationClips(n) {
  return S.session.tracks.flatMap((track) => track.clips
    .filter((clip) => clip.automation?.[n.id]?.length)
    .map((clip) => ({ track, clip })))
    .sort((a, b) => a.clip.start - b.clip.start);
}
function automationClipControl(clips) {
  const stop = (e) => e.stopPropagation();
  if (!clips.length) return null;
  if (clips.length === 1) {
    const [{ track, clip }] = clips;
    return h("button", { cls: "ga-clips", title: `Jump to ${clip.name} on ${track.name}`, onmousedown: stop, ondblclick: stop,
      onclick: () => gotoClip(track, clip, "automation clips") }, clip.name);
  }
  return h("select", { cls: "ga-clips", "aria-label": "Jump to a linked clip", onmousedown: stop, ondblclick: stop,
    onchange: (e) => {
      const selected = clips[e.currentTarget.selectedIndex - 1];
      if (selected) gotoClip(selected.track, selected.clip, "automation clips");
    } },
    h("option", { disabled: true, selected: true }, `${clips.length} linked clips`),
    ...clips.map(({ track, clip }) => h("option", {}, `${clip.name} · ${track.name} · ${barsText(clip.start)}`)));
}
function about(n) {
  if (n.type === "mic") return n.unplugged ? "unplugged" : n.active ? "Signal on" : null;
  if (n.type === "automation") {
    const links = gr().cables.filter((c) => c.from === n.id && c.param && !c.fromParam);
    if (!links.length) return "No target";
    return links.map((c) => {
      const target = M.node(c.to), owner = M.owner(target);
      return `${owner && owner !== target ? M.label(owner) + " · " : ""}${M.label(target)} · ${c.param}`;
    }).join(", ");
  }
  if (n.type === "envelope") { const c = M.soundIn(n.id)[0]; return c ? "of " + M.label(M.owner(M.node(c.from)) || M.node(c.from)) : "no input"; }
  return null;
}
function positionPreviewHead(head) {
  const x = Math.max(1, Math.min(95, S.transport.playhead / Number(head.dataset.duration) * 96));
  head.setAttribute("transform", `translate(${x} 0)`);
}
function automationPreview(n, clips) {
  const link = gr().cables.find((c) => c.from === n.id && c.param && !c.fromParam);
  const target = link && M.node(link.to);
  if (!target || !M.params(target).includes(link.param)) return null;
  const [lo, hi, unit] = M.range(target, link.param);
  const scale = unit === "pan" ? 100 : 1, min = lo * scale, span = (hi - lo) * scale;
  const fallback = base(target, link.param) * scale;
  const duration = Math.max(1, Core.sessionEnd(), n.points.at(-1)?.t ?? 0);
  const svg = document.createElementNS(SVGNS, "svg");
  svg.setAttribute("class", "ga-preview");
  svg.setAttribute("viewBox", "0 0 96 16");
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", clips.length ? "Arrangement and clip automation preview" : "Arrangement automation preview");
  const plot = (points, start, length, cls) => {
    const samples = Math.max(2, Math.ceil(96 * length / duration));
    const coords = Array.from({ length: samples + 1 }, (_, i) => {
      const t = i / samples * length;
      const v = unit === "on" ? (points.findLast((p) => p.t <= t) || points[0]).v : curveAt(points, t, 0, span);
      return [(start + t) / duration * 96, 14 - 12 * Math.min(1, Math.max(0, (v - min) / span))];
    });
    const trace = document.createElementNS(SVGNS, "polyline");
    trace.setAttribute("class", cls);
    trace.setAttribute("points", coords.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(" "));
    svg.append(trace);
  };
  const arrangement = n.points.length ? n.points : [{ t: 0, v: fallback }];
  plot(arrangement, 0, duration, clips.length ? "ga-preview-reference" : "");
  for (const { clip } of clips) plot(clip.automation[n.id], clip.start, clip.length, "ga-preview-clip");
  const head = document.createElementNS(SVGNS, "line");
  head.setAttribute("class", "ga-preview-head");
  head.setAttribute("y2", "16");
  head.dataset.duration = duration;
  positionPreviewHead(head);
  svg.append(head);
  return svg;
}
function nodeEl(n) {
  if (n.type === "device") return deviceEl(n);
  const bus = stackBus(n);
  if (bus) return rowEl(n, bus);
  const type = M.TYPES[n.type], prim = type.primary && type.primary !== "amount" ? type.primary : null, sub = about(n);
  const shown = Object.keys(n.params).filter((p) => p !== prim && (G.open.has(n.id) || M.drivers(n.id, p).length || M.drives(n.id, p).length));
  const out = M.outOf(n), lost = [...new Set(gr().cables.filter((c) => c.to === n.id && c.param && !M.params(n).includes(c.param)).map((c) => c.param))];
  const auto = n.type === "automation";
  const clips = auto ? automationClips(n) : [];
  const fed = n.type === "instrument" && M.soundIn(n.id).some(M.isNotes);
  const el = h("div", { cls: `gnode t-${n.type}` + (n.unplugged ? " unplugged" : "") + (fed ? " fed" : "") + (G.sel.has(n.id) ? " sel" : "") + (M.muted(n) ? " muted" : "") + (type.acts && n.amount === 0 ? " off" : ""), "data-node": n.id,
    title: auto ? `${M.label(n)} · ${sub} · Double-click to edit` : null,
    onmousedown: (e) => nodeDown(e, n), oncontextmenu: (e) => nodeMenu(e, n) },
    ...type.ins.map((port) => h("span", { cls: "gin" + (type.ins.length > 1 ? " " + port : "") + (M.inOf(n) === "notes" ? " notes" : ""), "data-port": port, title: n.type === "track" ? (M.inOf(n) === "notes" ? "MIDI input" : "Audio input") : M.inOf(n) === "notes" ? "Notes in" : type.ins.length > 1 ? "Input " + port.toUpperCase() : "Input" })),
    h("div", { cls: "ghead" }, n.type === "bus" || n.type === "master" ? h("b", { cls: "gsigma", title: "Adds its inputs" }, "Σ") : auto ? h("b", { cls: "ga-badge", title: "Automation" }, "A") : null, h("span", { cls: "gname" }, M.label(n)),
      sub && !auto ? h("span", { cls: "gtag" }, sub) : null, prim ? pill(n, prim, "gval") : null),
    auto ? h("div", { cls: "ga-description" }, sub) : null,
    auto ? automationPreview(n, clips) : null,
    automationClipControl(clips),
    h("div", { cls: "gfoot" }, ...(n.type === "monitor" ? [btn("inp", "I", n.amount > 0, "Toggle input monitoring", () => toggle([n], "node")), M.outOf(n) === "sound" ? actBar(n) : null] : type.acts ? [actBar(n)] : smbOf(n))),
    shown.length || lost.length ? h("div", { cls: "gparams" }, ...shown.map((p) => pill(n, p)),
      ...lost.map((p) => h("span", { cls: "gparam broken", "data-node": n.id, "data-param": p, title: `${n.name} has no ${p}: right-click its cable to remove it` }, p))) : null,
    h("span", { cls: "gmeter", "data-g": n.id }, h("i")),
    type.out ? h("span", { cls: `gout ${out}` + (nextOf(n.id) !== null ? " low" : ""), title: out === "notes" ? "Notes: drag onto a MIDI track, an instrument, or empty space" : out === "sound" ? "Output: drag onto a node (a copy), a parameter (an envelope drives it) or empty space" : "Drag onto a parameter to drive it", onmousedown: (e) => wireDown(e, n) }) : null);
  el.style.setProperty("--c", colorOf(n)); // only tracks, buses and the Master show it
  return el;
}

// ---------------- canvas ----------------
renderMix = function () {
  const el = $("#center");
  el.className = "graph";
  el.onwheel = (e) => {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) zoomGraph(Math.exp(-e.deltaY * 0.0015), e.clientX, e.clientY);
    else { G.pan.x -= e.shiftKey ? e.deltaY : e.deltaX; G.pan.y -= e.shiftKey ? 0 : e.deltaY; placeWorld(); }
  };
  el.onmousedown = canvasDown;
  el.oncontextmenu = (e) => {
    e.preventDefault();
    if (e.target.closest(".gnode, .gslot")) return;
    canvasMenu(e.clientX, e.clientY);
  };
  keepNodePositions();
  const world = h("div", { cls: "gworld", id: "gworld" });
  const svg = (id, cls) => { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"); s.setAttribute("class", cls); s.id = id; return s; };
  const nodes = gr().nodes.map(nodeEl);
  world.append(svg("ghits", "gwires ghits"), ...nodes, svg("gwires", "gwires"));
  el.replaceChildren(world);
  const filtered = nodes.filter((node) => G.filteredTypes.has(M.node(+node.dataset.node).type));
  const expandedHeights = filtered.map((node) => node.offsetHeight);
  filtered.forEach((node, i) => {
    node.dataset.expandedHeight = expandedHeights[i];
    node.classList.add("gcompact");
    node.title = M.label(M.node(+node.dataset.node));
  });
  layout(world);
  placeWorld();
  drawWires();
  timeline();
  // After the dock has taken its height: show the whole graph.
  if (G.fit) requestAnimationFrame(() => { if (G.fit && V.window === "mix") { G.fit = false; fitGraph(); } });
};
function fitGraph() {
  const nodes = [...document.querySelectorAll("#gworld > .gnode")];
  if (!nodes.length) return;
  const lo = (f) => Math.min(...nodes.map(f)), hi = (f) => Math.max(...nodes.map(f));
  const l = lo((n) => n.offsetLeft), t = lo((n) => n.offsetTop) - 18, w = hi((n) => n.offsetLeft + n.offsetWidth) - l, ht = hi((n) => n.offsetTop + n.offsetHeight) - t;
  const el = $("#center");
  G.zoom = Math.max(0.35, Math.min(1, (el.clientWidth - 40) / w, (el.clientHeight - 56) / ht));
  G.pan = { x: 20 - l * G.zoom, y: 46 - t * G.zoom };
  placeWorld();
}
// Keep the full node's vertical slot when its controls are collapsed.
const slotHeight = (el) => Number(el.dataset.expandedHeight) || el.offsetHeight;
const markerInset = (el) => compactNode(el) ? Math.round((slotHeight(el) - el.offsetHeight) / 2) : 0;
const layoutPosition = (el) => ({ x: el.offsetLeft, y: el.offsetTop - markerInset(el) });
const setSlotTop = (el, y) => { el.style.top = y + markerInset(el) + "px"; };
const nodeBox = (el) => ({ l: el.offsetLeft, t: el.offsetTop, r: el.offsetLeft + el.offsetWidth, b: el.offsetTop + el.offsetHeight });
const overlaps = (a, b) => a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t;

// Keep the old row anchors and break any inline join that would move an existing node.
function keepNodePositions(rewired = false) {
  const ids = new Set(gr().nodes.map((n) => n.id));
  const added = gr().nodes.filter((n) => !G.placed.has(n.id));
  if ((!G.placed.size && !G.newAt) || (!rewired && !added.length && ids.size === G.placed.size)) return;
  for (const id of G.placed.keys()) {
    if (!ids.has(id)) {
      delete G.pos[id];
      G.stackOffsets.delete(id);
    }
  }
  if (G.newAt && added.length) G.pos[added[0].id] = { ...G.newAt };
  const previous = new Map(rows().flatMap((ids) => ids.map((id, i) => [id, ids[i - 1]])));
  for (const n of gr().nodes) {
    const old = G.placed.get(n.id);
    if (!old) continue;
    const target = stackBus(n)?.id ?? (!G.pos[n.id] && n.type === "automation" ? automationLink(n)?.to : undefined);
    if (target !== undefined && target === old.target && ids.has(target)) {
      const anchor = G.placed.get(target);
      if (n.type !== "automation") G.stackOffsets.set(n.id, { target, x: old.x - anchor.x, y: old.y - anchor.y });
    } else if (old.target !== undefined || previous.get(n.id) === undefined || previous.get(n.id) !== old.previous) {
      G.pos[n.id] ??= { x: old.x, y: old.y };
      G.stackOffsets.delete(n.id);
    }
  }
}

// Rewiring a cable changes inline neighbors even when the node set is unchanged.
Core.onLog(({ id, params, result }) => {
  if (id !== "graph.move" || result.ok === false) return;
  if (params.cable !== undefined) return keepNodePositions(true);
  if (params.before === undefined && params.after === undefined) return;
  const before = G.pos[params.before];
  delete G.pos[params.node];
  G.stackOffsets.delete(params.node);
  if (before) {
    // When inserting before the head of a manually placed row, anchor its new head.
    G.pos[params.node] = { x: before.x - nodeAt(params.node).offsetWidth - SNAP, y: before.y };
    delete G.pos[params.before];
  }
});

// Columns by how deep in the signal a row is. A row that was dragged stays where it was put.
function layout(world) {
  const els = new Map([...world.querySelectorAll(":scope > .gnode")].map((e) => [+e.dataset.node, e]));
  const attached = new Map();
  for (const c of gr().cables) {
    const n = M.node(c.from), target = M.node(c.to);
    if (n.type !== "automation" || G.pos[n.id] || target.type === "automation" || automationLink(n) !== c) continue;
    const sourceEl = els.get(n.id), targetEl = els.get(target.id);
    // Expand the stack to fit the labels instead of clipping the Automation node.
    if (!compactNode(targetEl)) targetEl.style.minWidth = Math.max(targetEl.offsetWidth, sourceEl.offsetWidth) + "px";
    sourceEl.classList.add("auto-attached");
    attached.set(n.id, target.id);
  }
  const heightAbove = (id) => [...attached].reduce((height, [source, target]) =>
    target === id ? height + slotHeight(els.get(source)) : height, 0);
  const list = rows().filter((ids) => !attached.has(ids[0]) && !stackBus(M.node(ids[0]))).map((ids) => ({ ids, from: new Set(), to: new Set(), head: M.node(ids[0]) }));
  const rowOf = new Map(list.flatMap((r) => r.ids.map((id) => [id, r])));
  for (const r of list) {
    r.lw = r.ids.reduce((n, id) => n + els.get(id).offsetWidth + SNAP, -SNAP);
    r.lh = Math.max(...r.ids.map((id) => slotHeight(els.get(id))));
    // A bus stands to the right of its stack; inputs that are not rows get a slot under it.
    r.stack = (r.head.type === "bus" ? stackOf(r.head.id) : []).map((n) => (rowOf.set(n.id, r), els.get(n.id)));
    if (r.stack.length && M.soundIn(r.head.id).some((c) => !stackBus(M.node(c.from)))) {
      const slot = h("div", { cls: "gslot", "data-bus": r.head.id, title: "Cables that come in from outside the stack" }, h("span", { cls: "gin", "data-port": "in" }), "other inputs");
      world.append(slot);
      r.stack.push(slot);
    }
    r.sw = r.stack.length ? Math.max(...r.stack.map((e) => e.offsetWidth)) : 0;
    r.stack.forEach((e) => { if (!compactNode(e)) e.style.width = r.sw + "px"; });
    r.sh = r.stack.reduce((n, e) => n + slotHeight(e) + heightAbove(+e.dataset.node), 0);
    r.w = r.sw + r.lw;
    r.h = r.stack.length ? Math.max(r.sh, r.lh) : r.lh;
  }
  for (const [id, target] of attached) rowOf.set(id, rowOf.get(target));
  for (const r of list) {
    r.autos = [...attached].filter(([id]) => rowOf.get(id) === r);
    r.ah = Math.max(...r.ids.map(heightAbove));
    r.h += r.ah;
  }
  for (const c of gr().cables) { const a = rowOf.get(c.from), b = rowOf.get(c.to); if (a !== b) { b.from.add(a); a.to.add(b); } }
  const depth = (r, seen = new Set()) => {
    if (r.d !== undefined) return r.d;
    if (seen.has(r)) return 0;
    seen.add(r);
    const v = r.from.size ? 1 + Math.max(...[...r.from].map((x) => depth(x, seen))) : 0;
    seen.delete(r);
    return (r.d = v);
  };
  list.forEach((r) => depth(r));
  // Automation stands just before what it drives; the Master stands last.
  for (const r of list) if (r.head.type === "automation" && r.to.size) r.d = Math.max(0, Math.min(...[...r.to].map((x) => x.d)) - 1);
  const last = Math.max(...list.map((r) => r.d)) + 1;
  for (const r of list) if (r.head.type === "master") r.d = last;
  const place = (r) => { const t = M.trackOf(M.owner(r.head)); return t ? S.session.tracks.indexOf(t) : 999; };
  const mid = (set) => { const v = [...set].map((x) => x.y).filter((y) => y !== undefined); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0; };
  let x = 0;
  for (let i = 0; i <= last; i++) {
    const col = list.filter((r) => r.d === i);
    if (!col.length) continue;
    col.sort(i ? (a, b) => mid(a.from) - mid(b.from) : (a, b) => place(a) - place(b));
    let y = 18;
    for (const r of col) {
      if (i && r.from.size) y = Math.max(y, mid(r.from) - r.h / 2);
      const p = G.pos[r.head.id] || { x: x + r.sw, y: y + r.ah + (r.h - r.ah - r.lh) / 2 };
      let top = p.y + r.lh / 2 - r.sh / 2, at = p.x;
      r.stack.forEach((e, k) => {
        top += heightAbove(+e.dataset.node);
        e.style.left = p.x - e.offsetWidth + "px";
        setSlotTop(e, top);
        e.classList.toggle("first", !k); e.classList.toggle("last", k === r.stack.length - 1);
        top += slotHeight(e);
      });
      if (r.stack.length) els.get(r.head.id).classList.add("stacked");
      r.ids.forEach((id, k) => {
        const n = els.get(id);
        n.style.left = at + "px";
        setSlotTop(n, p.y);
        n.classList.toggle("snapL", k > 0); n.classList.toggle("snapR", k < r.ids.length - 1);
        at += n.offsetWidth + SNAP;
      });
      const offsets = new Map();
      for (const [id, target] of r.autos.toReversed()) {
        const el = els.get(id), to = els.get(target);
        const bottom = offsets.get(target) ?? layoutPosition(to).y;
        if (!compactNode(el) && !compactNode(to)) el.style.width = to.offsetWidth + "px";
        el.style.left = to.offsetLeft + Math.max(0, (to.offsetWidth - el.offsetWidth) / 2) + "px";
        const top = bottom - slotHeight(el);
        setSlotTop(el, top);
        offsets.set(target, top);
      }
      r.y = p.y + r.lh / 2;
      y = Math.max(y + r.h, p.y + Math.max(r.lh, r.sh)) + 20;
    }
    x += Math.max(...col.map((r) => r.w)) + 70;
  }

  const occupied = [];
  // Established rows get first choice of space. Test each member so gaps stay usable.
  list.sort((a, b) => Number(G.placed.has(b.head.id)) - Number(G.placed.has(a.head.id)));
  for (const r of list) {
    const members = [...r.ids.map((id) => els.get(id)), ...r.stack, ...r.autos.map(([id]) => els.get(id))];
    const local = [];
    const anchored = (el) => G.stackOffsets.has(+el.dataset.node);
    for (const el of [...members].sort((a, b) => Number(anchored(b)) - Number(anchored(a)))) {
      const saved = G.stackOffsets.get(+el.dataset.node);
      if (saved) {
        const target = els.get(saved.target);
        el.style.left = target.offsetLeft + saved.x + "px";
        setSlotTop(el, layoutPosition(target).y + saved.y);
      }
      // A new stack member or input slot can land in space reserved by an older member.
      const box = nodeBox(el);
      const above = el.classList.contains("auto-attached");
      let y = box.t;
      let hit;
      while ((hit = local.find((other) => overlaps({ ...box, t: y, b: y + el.offsetHeight }, other)))) {
        y = above ? hit.t - el.offsetHeight : hit.b;
      }
      if (y !== box.t) el.style.top = y + "px";
      local.push(nodeBox(el));
    }
    let dy = 0;
    while (true) {
      let next = dy;
      for (const box of local) {
        const shifted = { ...box, t: box.t + dy, b: box.b + dy };
        for (const other of occupied) {
          if (overlaps(shifted, other)) next = Math.max(next, other.b + Route.GAP - box.t);
        }
      }
      if (next === dy) break;
      dy = next;
    }
    if (dy) {
      for (const el of members) el.style.top = el.offsetTop + dy + "px";
      if (G.pos[r.head.id]) G.pos[r.head.id].y += dy;
    }
    occupied.push(...members.map(nodeBox));
  }
  G.placed = new Map(list.flatMap((r) => [
    ...r.ids.map((id, i) => [id, { ...layoutPosition(els.get(id)), previous: r.ids[i - 1] }]),
    ...r.stack.filter((el) => el.dataset.node).map((el) => [+el.dataset.node, { ...layoutPosition(el), target: r.head.id }]),
    ...r.autos.map(([id, target]) => [id, { ...layoutPosition(els.get(id)), target }]),
  ]));
}
const placeWorld = () => { const w = $("#gworld"); if (w) w.style.transform = `translate(${G.pan.x}px, ${G.pan.y}px) scale(${G.zoom})`; };
function zoomGraph(factor, cx, cy) {
  const r = $("#center").getBoundingClientRect(), z = Math.max(0.35, Math.min(1.8, G.zoom * factor)), k = z / G.zoom;
  G.pan.x = cx - r.left - (cx - r.left - G.pan.x) * k;
  G.pan.y = cy - r.top - (cy - r.top - G.pan.y) * k;
  G.zoom = z;
  placeWorld();
}

// ---------------- cables ----------------
// A screen point in world coordinates.
function toWorld(x, y) {
  const r = $("#gworld").getBoundingClientRect();
  return { x: (x - r.left) / G.zoom, y: (y - r.top) / G.zoom };
}
function anchor(el, side) {
  const r = el.getBoundingClientRect();
  return toWorld(side === "left" ? r.left : r.right, r.top + r.height / 2);
}
const curve = (a, b) => { const k = Math.max(40, Math.abs(b.x - a.x) / 2); return `M${a.x} ${a.y} C${a.x + k} ${a.y} ${b.x - k} ${b.y} ${b.x} ${b.y}`; };
const width = (db) => Math.max(1, Math.min(8, (db + 48) / 8));
function path(a, b, attrs) {
  const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
  p.setAttribute("d", typeof a === "string" ? a : curve(a, b)); // a ready path, or two ends
  for (const [k, v] of Object.entries(attrs)) p.setAttribute(k, v);
  $("#gwires").append(p);
  return p;
}
// What can be clicked on a cable: double-click unplugs it.
function hit(a, b, title, remove, menu) {
  const p = path(a, b, { class: "ghit" });
  $("#ghits").append(p);
  const tip = document.createElementNS("http://www.w3.org/2000/svg", "title");
  tip.textContent = title + " · double-click: remove";
  p.append(tip);
  // detail, not "dblclick": a first click may redraw the cable.
  p.addEventListener("mousedown", (e) => { if (e.button !== 0) return; e.stopPropagation(); if (e.detail === 2) remove(); });
  if (menu) p.addEventListener("contextmenu", menu);
  return p;
}
const nodeAt = (id) => $(`#gworld .gnode[data-node="${id}"]`);
const paramAt = (id, p) => $(`#gworld .gparam[data-node="${id}"][data-param="${p}"]`);
const centre = (el) => { const r = el.getBoundingClientRect(); return toWorld(r.left + r.width / 2, r.top + r.height / 2); };
function drawWires() { drawCables(); drawFrames(); }
// ---- where each cable runs: round the nodes, snapped ones counting as one block ----
const ROUTED = new Map(); // cable id -> its path, kept while nodes are being dragged
const OUT = 11; // how far a cable runs straight out of a port
const slotAt = (bus) => $(`#gworld .gslot[data-bus="${bus}"]`);
const stacked = (id) => nodeAt(id).classList.contains("gstacked");
function rowBoxes() {
  const of = new Map(), list = [];
  const block = (keys, els) => {
    const box = { l: Math.min(...els.map((e) => e.offsetLeft)), t: Math.min(...els.map((e) => e.offsetTop)), r: Math.max(...els.map((e) => e.offsetLeft + e.offsetWidth)), b: Math.max(...els.map((e) => e.offsetTop + e.offsetHeight)) };
    keys.forEach((k) => of.set(k, box));
    list.push(box);
  };
  for (const ids of rows()) if (!stackBus(M.node(ids[0]))) block(ids, ids.map(nodeAt));
  for (const bus of gr().nodes.filter((n) => n.type === "bus")) {
    const stack = stackOf(bus.id), slot = slotAt(bus.id);
    if (stack.length) block([...stack.map((n) => n.id), "slot" + bus.id], [...stack.map((n) => nodeAt(n.id)), slot].filter(Boolean));
  }
  return { list, of };
}
// The first stretch, from a port or a value to open space: its points, port first.
function leadOut(c, a, box) {
  if (stacked(c.from)) return [a, { x: box.l - OUT, y: a.y }];
  const el = nodeAt(c.from);
  if (!el.classList.contains("snapR")) return [a, { x: box.r + OUT, y: a.y }];
  return c.fromParam ? [a, { x: a.x + 2, y: a.y }, { x: a.x + 2, y: box.b + Route.GAP }] : [a, { x: a.x, y: box.b + Route.GAP }];
}
// The last stretch, ending on the input or the value.
function leadIn(c, z, box) {
  if (!nodeAt(c.to).classList.contains("snapL")) return [{ x: box.l - OUT, y: z.y }, z];
  return [{ x: z.x - 3, y: box.b + Route.GAP }, { x: z.x - 3, y: z.y }, z];
}
// With a selection, only what leads to it or comes out of it stays bright. A control cable leaving
// the selected signal is lit, but what it drives is not followed any further.
function litCables() {
  const picked = [...G.sel].filter(M.node), cables = gr().cables;
  if (!picked.length) return () => true;
  const walk = (from, to, follow) => {
    const set = new Set(picked);
    for (const id of set) for (const c of cables) if (c[from] === id && follow(c)) set.add(c[to]);
    return set;
  };
  const up = walk("to", "from", () => true), down = walk("from", "to", (c) => !c.param);
  return (c) => up.has(c.to) || down.has(c.from);
}
function drawCables() {
  const svg = $("#gwires");
  if (!svg) return;
  svg.replaceChildren();
  $("#ghits").replaceChildren();
  const lit = litCables();
  const joins = new Map();
  // Dim cables first, so that the bright ones are drawn over them.
  const cables = gr().cables.filter((c) => {
    const from = nodeAt(c.from), to = nodeAt(c.to);
    if (G.moving?.has(c.from) === G.moving?.has(c.to)) {
      if (c.param && !c.fromParam && from.classList.contains("auto-attached")) return false;
      if (!c.param && nextOf(c.from) === c.to) {
        const a = nodeBox(from), z = nodeBox(to);
        joins.set(c, `M${a.r} ${(a.t + a.b) / 2}L${z.l} ${(z.t + z.b) / 2}`);
        return false;
      }
    }
    return c.param || !stacked(c.from);
  }).sort((a, b) => lit(a) - lit(b));
  // A row's value is reached from its left edge; a direct input of a stacked bus from its slot.
  const direct = (c) => !c.param && slotAt(c.to);
  const value = (el, p, side) => {
    if (compactNode(el)) return anchor(el, el.classList.contains("gstacked") ? "left" : side);
    const at = anchor(paramAt(+el.dataset.node, p), side);
    return el.classList.contains("gstacked") ? { x: el.offsetLeft, y: at.y } : at;
  };
  const port = (el, selector, side) => compactNode(el) ? anchor(el, side) : centre(el.querySelector(selector));
  const ends = cables.map((c) => {
    const from = nodeAt(c.from), to = nodeAt(c.to);
    return { c, a: c.fromParam ? value(from, c.fromParam, "right") : port(from, ".gout", "right"),
      z: c.param ? value(to, c.param, "left") : port(direct(c) || to, `.gin[data-port="${c.port}"]`, "left") };
  });
  let shapes;
  // While dragging, only the dragged nodes' cables follow, as curves; the rest keep their way.
  if (G.moving) shapes = ends.map(({ c, a, z }) => (G.moving.has(c.from) || G.moving.has(c.to) ? curve(a, z) : ROUTED.get(c.id) || curve(a, z)));
  else {
    const { list, of } = rowBoxes();
    const leads = ends.map(({ c, a, z }) => ({ out: leadOut(c, a, of.get(c.from)), into: leadIn(c, z, of.get(direct(c) ? "slot" + c.to : c.to)) }));
    const found = Route.all(list, leads.map((l, i) => ({ from: l.out.at(-1), to: l.into[0], source: ends[i].c.from })));
    ROUTED.clear();
    shapes = ends.map(({ c, a, z }, i) => {
      const d = found[i] ? Route.draw([...leads[i].out, ...found[i], ...leads[i].into]) : curve(a, z);
      ROUTED.set(c.id, d);
      return d;
    });
  }
  const draw = (c, shape, short = false) => {
    const from = M.node(c.from), to = M.node(c.to);
    const kind = !c.param ? (M.isNotes(c) ? "gnote" : to.type === "envelope" ? "gkey" : "gwire") : "gctl" + (c.fromParam ? " link" : from.type === "envelope" ? " env" : "");
    const dim = !lit(c), join = short ? " gjoin" : "";
    const line = path(shape, null, { class: kind + join + (dim ? " dim" : "") + (c.mute ? " muted" : ""),
      "data-src": c.from, "data-cable": c.id, "stroke-width": 2.5 });
    if (short) line.setAttribute("pathLength", "12");
    if (!dim && !c.mute && !c.param && !M.isNotes(c) && to.type !== "envelope") {
      path(shape, null, short ? { class: "gpulse gjoin", pathLength: 12 } : { class: "gpulse" });
    }
    if (short) return;
    const h2 = hit(shape, null, `${M.label(from)}${c.fromParam ? " " + M.paramName(from, c.fromParam) : ""} → ${M.label(to)}${c.param ? " " + c.param : ""}${c.mute ? " (muted)" : ""} · right-click: more`,
      () => d("graph.disconnect", { cable: c.id }, "cable double-click"), (e) => cableMenu(e, c));
    h2.dataset.cable = c.id;
  };
  ends.forEach(({ c }, i) => draw(c, shapes[i]));
  for (const [c, shape] of joins) draw(c, shape, true);
}
// A group is framed around the rows its members start, once for each cluster of them.
function drawFrames() {
  const world = $("#gworld");
  world.querySelectorAll(".gframe").forEach((x) => x.remove());
  for (const f of groups()) {
    const ids = mixTracks().filter((t) => t.folder === f.id).map((t) => M.rootOf(t.id)?.id), runs = [];
    const rects = ids.map(nodeAt).filter(Boolean).map((el) => {
      const row = rowFrom(+el.dataset.node).map(nodeAt);
      return { l: el.offsetLeft, t: el.offsetTop, r: Math.max(...row.map((n) => n.offsetLeft + n.offsetWidth)), b: Math.max(...row.map((n) => n.offsetTop + n.offsetHeight)) };
    }).sort((a, b) => a.t - b.t);
    for (const n of rects) {
      const run = runs.find((q) => n.l < q.r && n.r > q.l && n.t - q.b < 30);
      if (run) Object.assign(run, { l: Math.min(run.l, n.l), r: Math.max(run.r, n.r), b: Math.max(run.b, n.b) });
      else runs.push({ ...n });
    }
    world.prepend(...runs.map((q) => h("div", { cls: "gframe", style: { left: q.l - 6 + "px", top: q.t - 4 + "px", width: q.r - q.l + 12 + "px", height: q.b - q.t + 8 + "px", borderColor: hex(f) } },
      h("span", { cls: "gframe-name", title: "Group: linked controls, no sound. Click: select", onmousedown: (e) => { e.stopPropagation(); G.sel = new Set(ids); selectRoots(); } }, f.name))));
  }
}

// ---------------- gestures ----------------
const selectRoots = () => d("edit.select", { tracks: [...G.sel].map((id) => M.node(id)?.track).filter((t) => t !== undefined) }, "graph");
const under = (ev, sel) => { for (const el of document.elementsFromPoint(ev.clientX, ev.clientY)) { const hit = el.closest?.(sel); if (hit) return hit; } return null; };
const overPanel = (ev) => !!under(ev, "#bottom.gdock");
// Click: select, and show the other parameters. Drag: move the node and what is snapped to it; dropped
// on a node edge it snaps into the row, on a cable it inserts at the drop position.
function nodeDown(e, n) {
  if (e.button !== 0) return;
  e.stopPropagation(); closeMenus();
  if (e.detail === 2) return openNode(n);
  const row = rows().find((r) => r.includes(n.id)), i = row.indexOf(n.id);
  const ids = i === 0 && G.sel.has(n.id) ? [...new Set([...row, ...[...G.sel].filter(M.node).flatMap(rowFrom)])] : row.slice(i);
  // A bus takes its stack along.
  const mine = n.type === "bus" ? stackOf(n.id) : [];
  ids.push(...mine.map((x) => x.id));
  const followers = gr().nodes.filter((source) => nodeAt(source.id).classList.contains("auto-attached") &&
    ids.includes(automationLink(source)?.to) && !ids.includes(source.id));
  ids.push(...followers.map((source) => source.id));
  const moving = [...ids.map(nodeAt), ...(mine.length && slotAt(n.id) ? [slotAt(n.id)] : [])], start = moving.map((el) => ({ x: el.offsetLeft, y: el.offsetTop }));
  const home = stackBus(n, true), autoHome = n.type === "automation" && automationLink(n);
  const wasStacked = stacked(n.id) || moving[0].classList.contains("auto-attached");
  const inline = n.type !== "instrument" && (M.INLINE.has(n.type) || n.type === "crossfader");
  const followerTargets = inline ? moving.slice(1).map((el) => ({ el, rect: el.getBoundingClientRect() })) : [];
  let drop = null;
  const clear = () => document.querySelectorAll("#gworld :is(.drop, .aim)").forEach((x) => x.classList.remove("drop", "aim"));
  const find = (ev) => {
    moving.forEach((el) => el.classList.add("dragging"));
    if (overPanel(ev)) {
      const section = panelSectionAt(ev), selected = G.sel.has(n.id) ? [...G.sel].map(M.node).filter(Boolean) : [n];
      return { say: "Pin to " + section.name, keep: true, run: () => pinMany(selected.map(nodeKey), section) };
    }
    const follower = followerTargets.find(({ rect }) => ev.clientX >= rect.left && ev.clientX <= rect.right &&
      ev.clientY >= rect.top && ev.clientY <= rect.bottom);
    const el = follower?.el ?? document.elementsFromPoint(ev.clientX, ev.clientY).map((x) => x.closest("#gworld .gnode, #gworld .gslot"))
      .find((x) => x && !ids.includes(+x.dataset.node) && !moving.includes(x));
    if (el) {
      const overAuto = el.classList.contains("auto-attached") && automationLink(M.node(+el.dataset.node));
      if (autoHome && autoHome.to === overAuto?.to) {
        const rect = el.getBoundingClientRect();
        const after = ev.clientY >= rect.top + rect.height / 2;
        return { el, say: after ? "Apply after this layer" : "Apply before this layer",
          run: () => d("graph.automation_order", { cable: autoHome.id, relative: overAuto.id, after }, "node drag") };
      }
      if (autoHome && autoHome.to === +el.dataset.node) return { el, say: "Snap above target", run: () => {} };
      // Over a stack (or its bus): a row of that bus goes back in, a row of another moves over.
      const over = el.dataset.bus ? M.node(+el.dataset.bus) : stackBus(M.node(+el.dataset.node));
      const bus = over || (M.node(+el.dataset.node).type === "bus" ? M.node(+el.dataset.node) : null);
      if (home && bus) return bus === home ? { el, say: "Back into the stack", run: () => {} } : { el, say: `Move to ${M.label(bus)}`, run: () => d("graph.route", { from: n.id, to: bus.id }, "node drag") };
      if (over) return null;
      const other = M.node(+el.dataset.node);
      if ((n.type === "track" || n.type === "bus") && (other.type === "bus" || other.type === "master")) return { el, say: `Route → ${M.label(other)}`, run: () => d("graph.route", { from: n.id, to: other.id }, "node drag") };
      if (inline) {
        const rect = follower?.rect ?? el.getBoundingClientRect();
        const before = !isRoot(other) && other.type !== "monitor" && ev.clientX < rect.left + rect.width / 2;
        if (before ? M.fits(n, other) : M.TYPES[other.type].out && M.fits(other, n)) {
          return { el, keep: true, say: `${before ? "Before" : "After"} ${M.label(other)}`,
            run: () => d("graph.move", { node: n.id, [before ? "before" : "after"]: other.id }, "node drag") };
        }
      }
      return null;
    }
    const wire = inline && under(ev, "#ghits [data-cable]");
    if (!wire) return null;
    const point = toWorld(ev.clientX, ev.clientY);
    // Keep the menu's wider hit area, but use a three-screen-pixel target for insertion.
    wire.style.strokeWidth = String(3 / G.zoom);
    const onCable = wire.isPointInStroke(new DOMPoint(point.x, point.y));
    wire.style.strokeWidth = "";
    if (!onCable) return null;
    const c = gr().cables.find((x) => x.id === +wire.dataset.cable);
    return c && !c.param && !M.isNotes(c) && c.from !== n.id && c.to !== n.id ? { say: "Insert into this cable", cable: c.id } : null;
  };
  const obstacles = [...document.querySelectorAll("#gworld > :is(.gnode, .gslot)")].filter((el) => !moving.includes(el)).map(nodeBox);
  const movingBoxes = moving.map(nodeBox);
  let blocked = false;
  follow(e, (dx, dy, ev) => {
    const x = dx / G.zoom, y = dy / G.zoom;
    clear();
    drop = find(ev);
    const onCable = drop?.cable !== undefined;
    const boxes = onCable ? movingBoxes.slice(0, 1) : movingBoxes;
    const fixed = onCable ? [...obstacles, ...movingBoxes.slice(1)] : obstacles;
    blocked = boxes.some((b) => fixed.some((other) => overlaps({ l: b.l + x, r: b.r + x, t: b.t + y, b: b.b + y }, other)));
    if (onCable && blocked) drop = null;
    moving.forEach((el, k) => {
      const stay = blocked || drop?.keep || (onCable && k > 0);
      el.style.left = start[k].x + (stay ? 0 : x) + "px";
      el.style.top = start[k].y + (stay ? 0 : y) + "px";
    });
    drop?.el?.classList.add("drop");
    G.moving = new Set(onCable ? [n.id] : ids);
    drawCables();
    if (drop || blocked) showPos(ev, drop?.say ?? "Space occupied", "Escape cancels"); else hidePos();
  }, (ok, moved) => {
    hidePos(); clear();
    G.moving = null;
    if (ok && !moved) {
      if (e.shiftKey || e.ctrlKey) { if (!G.sel.delete(n.id)) G.sel.add(n.id); }
      else { if (isOpenable(n) && !G.open.delete(n.id)) G.open.add(n.id); G.sel = new Set([n.id]); }
      return selectRoots();
    }
    if (!ok) return render();
    if (drop?.cable !== undefined) {
      const before = G.pos[n.id];
      G.pos[n.id] = layoutPosition(moving[0]);
      const result = d("graph.move", { node: n.id, cable: drop.cable }, "node drag");
      if (result.ok !== false) return;
      if (before) G.pos[n.id] = before;
      else delete G.pos[n.id];
      return render();
    }
    if (drop) {
      if (!drop.keep) {
        delete G.pos[n.id];
        G.stackOffsets.delete(n.id);
      }
      drop.run();
      return render();
    }
    if (blocked) return render();
    G.stackOffsets.delete(n.id);
    // A row only leaves its stack when pulled clearly away.
    if (wasStacked && Math.hypot(moving[0].offsetLeft - start[0].x, moving[0].offsetTop - start[0].y) < 30) return render();
    ids.forEach((id, k) => { if (k === 0 || G.pos[id]) G.pos[id] = layoutPosition(moving[k]); });
    // Automation can reattach immediately above its target.
    if (autoHome) {
      const target = nodeAt(autoHome.to), source = moving[0];
      if (Math.abs(source.offsetLeft - target.offsetLeft) < 6 &&
          Math.abs(layoutPosition(source).y + slotHeight(source) - layoutPosition(target).y) < 6) delete G.pos[n.id];
    }
    render();
  });
}
// A rubber cable from a point; `aim` finds the target, `done` is called on release over one.
function rubber(e, from, cls, aim, done) {
  let wire = null, to = null, last = e;
  const clear = () => document.querySelectorAll("#gworld .aim").forEach((x) => x.classList.remove("aim"));
  follow(e, (dx, dy, ev) => {
    last = ev;
    clear(); to = aim(ev); to?.el?.classList.add("aim");
    wire?.remove(); wire = path(from, toWorld(ev.clientX, ev.clientY), { class: cls + " rubber", "stroke-width": 2 });
    $("#bottom").classList.toggle("drop", !!to?.panel);
    if (to) showPos(ev, to.say, "Escape cancels"); else hidePos();
  }, (ok, moved) => { hidePos(); wire?.remove(); clear(); $("#bottom").classList.remove("drop"); if (ok && moved) done(to, last); });
}
function aimAt(ev, self, sound) {
  const pillEl = under(ev, "#gworld .gparam");
  // A sound dropped anywhere on a row joins the stack; only control cables aim at its level.
  if (pillEl && +pillEl.dataset.node !== self && M.node(+pillEl.dataset.node).type !== "device" && !(sound && pillEl.closest(".gstacked"))) return { el: pillEl, pill: true, id: +pillEl.dataset.node, param: pillEl.dataset.param };
  const port = under(ev, "#gworld .gin"), el = under(ev, "#gworld .gnode, #gworld .gslot");
  if (!el || +el.dataset.node === self) return null;
  // A stack and its slot stand for their bus.
  const bus = el.dataset.bus ? +el.dataset.bus : stackBus(M.node(+el.dataset.node))?.id;
  return bus !== undefined ? (bus === self ? null : { el, id: bus }) : { el, id: +el.dataset.node, port: port?.dataset.port };
}
function paramChoice(n, ev, run) {
  closeMenus(); openMenu = "dropdown";
  popup(M.params(n).map((p) => ({ label: `${M.label(n)} · ${p}`, on: false, run: () => run(p) })), ev.clientX, ev.clientY, 0);
}
// From an output port.
function wireDown(e, n) {
  if (e.button !== 0) return;
  e.stopPropagation(); e.preventDefault(); closeMenus();
  const out = M.outOf(n), control = out === "control", notes = out === "notes";
  rubber(e, centre(e.currentTarget), control ? "gctl" : notes ? "gnote" : "gwire", (ev) => {
    const to = aimAt(ev, n.id, !control);
    if (!to) return under(ev, "#gworld, #center") && !control ? { empty: true, say: notes ? "New instrument…" : "New node…" } : null;
    const other = M.node(to.id);
    if (to.pill && notes) return null;
    if (to.pill) return { ...to, say: `${control ? "Drive" : "Envelope → "} ${M.label(other)} ${to.param}` };
    if (control) return { ...to, say: `Drive a parameter of ${M.label(other)}` };
    return M.fits(n, other) ? { ...to, say: M.soundOut(n.id).some((c) => c.to === other.id) || M.rowInto(n.id, other.id) ? "Remove this connection" : `${n.name} → ${M.label(other)}` } : null;
  }, (to, ev) => {
    if (!to) return;
    if (to.empty) return addMenu(ev.clientX, ev.clientY, notes ? { after: n.id } : { then: (id) => d("graph.connect", { from: n.id, to: id }, "wire drag") });
    if (to.pill) return d(control ? "graph.connect" : "graph.listen", { from: n.id, to: to.id, param: to.param }, "wire drag");
    if (control) return paramChoice(M.node(to.id), ev, (param) => d("graph.connect", { from: n.id, to: to.id, param }, "wire drag"));
    d("graph.connect", { from: n.id, to: to.id, port: to.port }, "wire drag");
  });
}
// From a parameter: onto another one (it follows) or onto the panel.
function pillDown(e, n, p) {
  if (e.button !== 0) return;
  e.stopPropagation(); closeMenus();
  if (e.detail === 2) return typeParam(n, p);
  rubber(e, anchor(e.currentTarget, "right"), "gctl link", (ev) => {
    if (overPanel(ev)) return { panel: panelSectionAt(ev), say: "Pin parameter" };
    const to = aimAt(ev, n.id);
    return to && { ...to, say: to.pill ? `${p} drives ${M.label(M.node(to.id))} ${to.param}` : `Drive a parameter of ${M.label(M.node(to.id))}` };
  }, (to, ev) => {
    if (!to) return;
    if (to.panel) return pinMany([n.id + ":" + p], to.panel);
    const link = (param) => d("graph.connect", { from: n.id, fromParam: p, to: to.id, param }, "parameter drag");
    if (to.pill) link(to.param); else paramChoice(M.node(to.id), ev, link);
  });
}
// Empty space: drag to move the canvas (middle drag too). Shift or Ctrl+drag: selection box.
function canvasDown(e) {
  closeMenus();
  if (e.button > 1) return;
  const add = e.shiftKey || e.ctrlKey || e.metaKey;
  if (e.button === 1 || !add) {
    e.preventDefault();
    const x = G.pan.x, y = G.pan.y, el = $("#center");
    return follow(e, (dx, dy) => { el.classList.add("panning"); G.pan.x = x + dx; G.pan.y = y + dy; placeWorld(); }, (ok, moved) => {
      el.classList.remove("panning");
      if (!ok) { G.pan = { x, y }; placeWorld(); } else if (!moved && e.button === 0) { G.sel.clear(); selectRoots(); }
    });
  }
  const lasso = h("div", { cls: "glasso" });
  let r = null;
  follow(e, (dx, dy, ev) => {
    r = { l: Math.min(e.clientX, ev.clientX), t: Math.min(e.clientY, ev.clientY), r: Math.max(e.clientX, ev.clientX), b: Math.max(e.clientY, ev.clientY) };
    Object.assign(lasso.style, { left: r.l + "px", top: r.t + "px", width: r.r - r.l + "px", height: r.b - r.t + "px" });
    if (!lasso.isConnected) document.body.append(lasso);
  }, (ok, moved) => {
    lasso.remove();
    if (!ok || !moved) return;
    for (const n of document.querySelectorAll("#gworld .gnode")) { const c = n.getBoundingClientRect(); if (c.left < r.r && c.right > r.l && c.top < r.b && c.bottom > r.t) G.sel.add(+n.dataset.node); }
    selectRoots();
  });
}

// ---------------- menus and commands ----------------
const item = (label, run, on = false) => ({ label, on, run });
const instruments = () => M.INSTRUMENTS.map((plugin) => ({ label: plugin + " · Instrument", type: "instrument", plugin }));
const addable = () => [
  ...["gain", "pan", "mute", "polarity", "crossfader"].map((type) => ({ label: M.TYPES[type].name, type })),
  ...M.PLUGINS.map((plugin) => ({ label: plugin + " · Plug-in", type: "plugin", plugin })),
];
const menu = (items, x, y) => { closeMenus(); openMenu = "dropdown"; popup(items.filter(Boolean), x, y, 0); };
function canvasMenu(x, y, keyboard = false) {
  menu([
    item("New node…", () => addMenu(x, y)),
    item("Auto arrange nodes", () => d("demo.graph_tidy", {}, "canvas menu")),
  ], x, y);
  if (!keyboard) return;
  const options = [...document.querySelectorAll(".menu-pop .menu-item")];
  options.forEach((option, i) => {
    option.tabIndex = 0;
    option.setAttribute("role", "button");
    option.onkeydown = (e) => {
      if (e.key === "Enter" || e.key === " ") option.click();
      else if (e.key === "ArrowUp" || e.key === "ArrowDown") options[1 - i].focus();
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
  });
  options[0].focus();
}
function addMenu(x, y, { after, cable, then } = {}) {
  const at = toWorld(x, y);
  const notes = cable ? M.isNotes(cable) : after !== undefined && M.outOf(M.node(after)) === "notes";
  const choices = cable ? [{ label: "Input Monitor", type: "monitor" }, ...(notes ? [] : addable())]
    : notes ? instruments()
    : after !== undefined ? addable()
    : [...addable(), ...instruments(),
      ...["envelope", "automation", "bus"].map((type) => ({ label: M.TYPES[type].name, type })),
      { label: "Audio track", type: "track" }, { label: "Instrument track", type: "track", notes: true }];
  const selected = [...G.sel].filter(M.node);
  if (!cable && after === undefined && !then && selected.some((id) => {
    const owner = M.owner(M.node(id));
    return owner && owner.type !== "master";
  })) choices.push({ label: "Bus from selection", type: "bus", nodes: selected });
  const pick = ({ type, plugin, notes, nodes }) => {
    closeMenus();
    G.newAt = at;
    try {
      const result = nodes ? d("graph.bus", { nodes }, "new node")
        : d("graph.add", { type, plugin, notes, after, cable: cable?.id }, "new node");
      if (result.node) then?.(result.node);
    } finally { G.newAt = null; }
  };
  closeMenus();
  openMenu = "dropdown";
  const search = h("input", { type: "search", placeholder: "Search nodes…", "aria-label": "Search nodes" });
  const results = h("div", { cls: "gnode-options" });
  const pop = h("div", { cls: "menu-pop gnode-picker", "data-depth": 0, onmousedown: (e) => e.stopPropagation() }, search, results);
  const filter = () => {
    const words = search.value.toLowerCase().trim().split(/\s+/);
    const matches = choices.filter(({ label }) => words.every((word) => label.toLowerCase().includes(word)));
    results.replaceChildren(...matches.map((choice) => h("button", { type: "button", cls: "menu-item", onclick: () => pick(choice) }, choice.label)));
    if (!matches.length) results.append(h("div", { cls: "menu-item disabled" }, "No matching nodes"));
  };
  search.addEventListener("input", filter);
  pop.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeMenus(); }
    else if (e.key === "Enter" && e.target === search) { e.preventDefault(); results.querySelector("button")?.click(); }
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const options = [search, ...results.querySelectorAll("button")];
      const next = options.indexOf(document.activeElement) + (e.key === "ArrowDown" ? 1 : -1);
      options[(next + options.length) % options.length].focus();
      e.preventDefault();
    }
  });
  document.body.append(pop);
  filter();
  pop.style.left = Math.max(0, Math.min(x, innerWidth - pop.offsetWidth - 4)) + "px";
  pop.style.top = Math.max(0, Math.min(y, innerHeight - pop.offsetHeight - 4)) + "px";
  search.focus();
}
function automationOrderItems(n) {
  const link = automationLink(n);
  if (!link || G.pos[n.id]) return [];
  const stack = M.automationLinks(link.to).filter((c) => !G.pos[c.from] && automationLink(M.node(c.from)) === c);
  const i = stack.indexOf(link);
  return [
    i > 0 ? item("Apply earlier", () => d("graph.automation_order", { cable: link.id, relative: stack[i - 1].id }, "automation stack")) : null,
    i + 1 < stack.length ? item("Apply later", () => d("graph.automation_order", { cable: link.id, relative: stack[i + 1].id, after: true }, "automation stack")) : null,
  ];
}
const addAutomation = (n, param) => d("graph.automate", { node: n.id, param, layer: true }, "node menu");
function nodeMenu(e, n) {
  e.preventDefault(); e.stopPropagation();
  const type = M.TYPES[n.type], run = (id, p = {}) => () => d(id, { node: n.id, ...p }, "node menu");
  const each = (f, keep = () => true) => M.params(n).filter(keep).map((p) => item(p, () => f(p)));
  menu([
    n.type === "device" ? item("Export profile", () => exportProfile(n)) : null,
    type.acts ? item(n.type === "monitor" ? (n.amount ? "Mute input" : "Restore input") : n.amount === 0 ? "Enable" : "Bypass", () => toggle([n], "node menu")) : null,
    isOpenable(n) ? item("Show every parameter", () => { if (!G.open.delete(n.id)) G.open.add(n.id); render(); }, G.open.has(n.id)) : null,
    stackBus(n) ? item("Amount…", () => typeParam(n, "amount")) : null,
    n.type === "bus" && stackOf(n.id).length ? item("Add the stack to the panel", () => pinMany(stackOf(n.id).map((x) => x.id + ":level"))) : null,
    ["sound", "notes"].includes(M.outOf(n)) ? item("New node…", () => addMenu(e.clientX, e.clientY, { after: n.id })) : null,
    n.type === "instrument" ? { label: "Replace with", items: M.INSTRUMENTS.map((p) => item(p, run("graph.replace", { plugin: p }), p === n.plugin)) } : null,
    item("Pin node to panel", () => pinMany([nodeKey(n)])),
    type.acts ? { label: "Pin parameter to panel", items: each((p) => pin(n.id + ":" + p, true)) } : null,
    type.acts && n.type !== "automation" ? { label: "Automate", items: each((p) => editParam(n, p), () => true) } : null,
    type.acts && n.type !== "automation" ? { label: "Add automation layer", items: each((p) => addAutomation(n, p)) } : null,
    n.type === "automation" ? item("Edit the curve", () => openNode(n)) : null,
    ...(n.type === "automation" ? automationOrderItems(n) : []),
    n.type === "automation" && automationLink(n) && G.pos[n.id] ? item("Snap above target", () => { delete G.pos[n.id]; G.stackOffsets.delete(n.id); render(); }) : null,
    n.type === "automation" && automationLink(n) ? item("Disconnect target", () => d("graph.disconnect", { cable: automationLink(n).id }, "node menu")) : null,
    !isRoot(n) && type.out === "sound" && n.type !== "instrument" ? item("Take out of the line", run("graph.extract")) : null,
    n.type !== "master" && n.type !== "track" && !(n.type === "instrument" && M.onLine(n)) ? item("Remove", () => d("graph.remove", { nodes: [n.id] }, "node menu")) : null,
  ], e.clientX, e.clientY);
}
function paramMenu(e, n, p) {
  e.preventDefault(); e.stopPropagation();
  const key = n.id + ":" + p, pinned = panelKeys().includes(key);
  menu([
    item("Type a value…", () => typeParam(n, p)),
    item(pinned ? "Remove from panel" : "Add to panel", () => pin(key, !pinned)),
    item("Automate (Edit window)", () => editParam(n, p)),
    item("Add automation layer", () => addAutomation(n, p)),
    ...M.drivers(n.id, p).map((c) => item(`Stop ${M.label(M.node(c.from))}${c.fromParam ? " " + M.paramName(M.node(c.from), c.fromParam) : ""} driving it`, () => d("graph.disconnect", { cable: c.id }, "parameter menu"))),
  ], e.clientX, e.clientY);
}
// A hardware link: how far the control takes the parameter, and what a pad does.
function linkItems(c) {
  const from = M.node(c.from), to = M.node(c.to);
  if (!c.param || from.type !== "device") return [];
  const scale = M.range(to, c.param)[2] === "pan" ? 100 : 1;
  const end = (key, label, k) => item(`${label}… (${c[key] === undefined ? +(M.range(to, c.param)[k] * scale) : +(c[key] * scale).toFixed(1)})`, () =>
    valueBox(`${M.label(to)} ${c.param}: ${label}`, String((c[key] ?? M.range(to, c.param)[k]) * scale), (v) => (Number.isFinite(parseFloat(v)) ? (d("midi.link", { cable: c.id, [key]: parseFloat(v) / scale }, "cable menu"), { ok: true }) : { ok: false })));
  const pad = from.controls.find((x) => x.key === c.fromParam)?.kind === "pad";
  return [end("min", "Lowest", 0), end("max", "Highest", 1),
    c.min !== undefined || c.max !== undefined ? item("Whole range", () => d("midi.link", { cable: c.id, min: null, max: null }, "cable menu")) : null,
    ...(pad ? ["toggle", "hold"].map((m) => item(m === "hold" ? "Hold" : "Toggle", () => d("midi.link", { cable: c.id, mode: m }, "cable menu"), (c.mode || "toggle") === m)) : [])];
}
function cableMenu(e, c) {
  e.preventDefault(); e.stopPropagation();
  menu([
    ...linkItems(c),
    c.param ? null : item(c.mute ? "Unmute" : "Mute", () => d("graph.cable_mute", { cable: c.id }, "cable menu")),
    c.param ? null : item("New node…", () => addMenu(e.clientX, e.clientY, { cable: c })),
    item("Remove", () => d("graph.disconnect", { cable: c.id }, "cable menu")),
  ], e.clientX, e.clientY);
}
// Demo only: rejoin existing chains and stacks without changing any cables.
Core.registerUi({ "demo.graph_tidy": () => {
  for (const n of gr().nodes) {
    if (!G.pos[n.id]) continue;
    const inputs = M.soundIn(n.id);
    const inline = inputs.length === 1 && canSnapInline(inputs[0]) && M.mainOut(inputs[0].from) === inputs[0];
    const automation = n.type === "automation" && automationLink(n);
    if (inline || stackBus(n, true) || (automation && M.node(automation.to).type !== "automation")) {
      delete G.pos[n.id];
      G.stackOffsets.delete(n.id);
    }
  }
  return {};
} });
addEventListener("keydown", (e) => {
  if (V.window !== "mix" || openMenu || e.ctrlKey || e.metaKey || /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) return;
  const k = e.key.toLowerCase(), picked = [...G.sel].filter(M.node);
  if (e.altKey) {
    const selected = picked.length === 1 ? M.node(picked[0]) : null;
    if (selected?.type === "automation" && (k === "arrowup" || k === "arrowdown")) {
      automationOrderItems(selected)[k === "arrowup" ? 0 : 1]?.run();
      e.preventDefault();
    }
    return;
  }
  if (k === "contextmenu" || (e.shiftKey && k === "f10")) {
    const canvas = $("#center").getBoundingClientRect();
    canvasMenu(canvas.left + canvas.width / 2, canvas.top + canvas.height / 2, true);
    e.preventDefault();
  }
  if ((k === "delete" || k === "backspace") && picked.length) { e.preventDefault(); e.stopImmediatePropagation(); d("graph.remove", { nodes: picked }, "key Delete"); }
}, true);

function nodeTools(button) {
  const name = "Node editor tools";
  const wasOpen = openMenu === name;
  closeMenus();
  if (wasOpen) return;
  openMenu = name;
  const pop = h("div", { cls: "menu-pop gnode-tools", role: "dialog", "aria-label": name,
    onmousedown: (e) => e.stopPropagation(),
    onkeydown: (e) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      closeMenus();
      $("#gnode-tools-button")?.focus();
    },
  }, h("strong", {}, "View filters"), ...nodeTypes.map(([label, types]) => {
    const input = h("input", { type: "checkbox", checked: !G.filteredTypes.has(types[0]), onchange: (e) => {
      types.forEach((type) => { if (e.target.checked) G.filteredTypes.delete(type); else G.filteredTypes.add(type); });
      render();
    } });
    return h("label", {}, input, label);
  }));
  document.body.append(pop);
  const rect = button.getBoundingClientRect();
  pop.style.left = Math.max(0, Math.min(rect.left, innerWidth - pop.offsetWidth - 4)) + "px";
  pop.style.top = Math.min(rect.bottom, innerHeight - pop.offsetHeight - 4) + "px";
  pop.querySelector("input").focus();
}

// ---------------- timeline, in the toolbar ----------------
// The same playhead and selection as the Edit window: choose what to hear without leaving the mixer.
const songLength = () => Math.max(Core.sessionEnd() * 1.05, S.edit.selection.end);
const pct = (at) => at / songLength() * 100 + "%";
function timeline() {
  const { start, end } = S.edit.selection, loop = S.transport.run?.loop, bar = Core.samplesPerBar(), ms = S.session.markers;
  const span = (cls, a, b) => h("i", { cls, style: { left: pct(a), width: (b - a) / songLength() * 100 + "%" } });
  const bars = [];
  for (let i = 0; i * bar < songLength(); i += 4) bars.push(h("span", { cls: "gbarnum", style: { left: pct(i * bar) } }, String(i + 1)));
  const cv = h("canvas");
  const lane = h("div", { cls: "gtl-lane", title: "Click: put the playhead · drag: select (Ctrl: no snap) · Alt-drag: scrub · double-click: select the section · Space: play · Shift+Space: loop",
    onmousedown: (e) => timeDown(e, lane) }, cv, ...ms.map((m) => h("i", { cls: "gtl-mark", style: { left: pct(m.start) } })),
    end > start ? span("gtl-sel", start, end) : null, loop ? span("gtl-loop", loop.start, loop.end) : null,
    h("i", { cls: "gtl-head", id: "gtl-head", style: { left: pct(S.transport.playhead) } }));
  const names = h("div", { cls: "gtl-names" }, ...ms.map((m, i) => h("span", { style: { left: pct(m.start), width: ((ms[i + 1]?.start ?? songLength()) - m.start) / songLength() * 100 + "%" },
    title: m.name + ". Click: go there. Double-click: select the section. Shift-click: extend", onmousedown: (e) => {
      if (e.button !== 0) return;
      if (e.detail === 2 || e.shiftKey) return timeSection(m, e.shiftKey);
      locate(m.start, "section");
    } }, m.name)));
  const edit = h("button", { cls: "tbtn", title: "Open the Edit window at this selection", onclick: showInEdit }, "Edit ⤢");
  const tools = h("button", { id: "gnode-tools-button", cls: "tbtn", "aria-haspopup": "dialog",
    onmousedown: (e) => e.stopPropagation(), onclick: (e) => nodeTools(e.currentTarget) }, "Node editor tools");
  $("#toolbar").append(h("div", { cls: "gtl" }, h("div", { cls: "gtl-bars" }, ...bars), lane, names), tools, edit);
  // The clips of every track, one thin row each.
  const rows = mixTracks().filter((t) => t.clips.length), g = cv.getContext("2d");
  cv.width = lane.clientWidth; cv.height = lane.clientHeight;
  const rh = cv.height / (rows.length || 1);
  rows.forEach((t, i) => {
    g.fillStyle = hex(t);
    for (const c of t.clips) g.fillRect(c.start / songLength() * cv.width, i * rh, Math.max(1, c.length / songLength() * cv.width - 1), Math.max(1, rh - 0.5));
  });
}
const selectTime = (a, b, src) => d("edit.select", { tracks: [...S.edit.selectedTracks], clips: [], start: a, end: b }, src);
// While playing, a click jumps there; stopped, it puts the cursor there.
const locate = (at, src) => (S.transport.playing ? d("transport.locate", { at }, src) : selectTime(at, at, src));
function timeSection(m, extend) {
  const next = S.session.markers.find((x) => x.start > m.start), { start, end } = S.edit.selection;
  const a = m.start, b = next ? next.start : Core.sessionEnd();
  selectTime(extend ? Math.min(a, start) : a, extend ? Math.max(b, end) : b, "section");
}
function timeDown(e, lane) {
  if (e.button !== 0) return;
  e.preventDefault();
  const r = lane.getBoundingClientRect(), total = songLength(), beat = Core.samplesPerBeat();
  const raw = (ev) => Math.round(Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)) * total);
  // Magnetic: the section starts first, then the beats.
  const at = (ev) => {
    const v = raw(ev);
    if (ev.ctrlKey || ev.metaKey) return v;
    const m = S.session.markers.find((x) => Math.abs(x.start - v) / total * r.width < 7);
    return m ? m.start : Math.round(v / beat) * beat;
  };
  if (e.altKey) {
    const to = (ev) => { scrubMeters(); S.transport.playhead = raw(ev); tick(); };
    to(e);
    return follow(e, (dx, dy, ev) => to(ev), () => { endScrubMeters(); d("transport.locate", { at: S.transport.playhead }, "scrub (mix timeline)"); });
  }
  if (e.detail === 2) {
    const m = [...S.session.markers].reverse().find((x) => x.start <= raw(e));
    return m && timeSection(m, e.shiftKey);
  }
  const { start, end } = S.edit.selection;
  // Shift extends the selection from its far end.
  const from = e.shiftKey ? (Math.abs(raw(e) - start) < Math.abs(raw(e) - end) ? end : start) : at(e);
  const sel = h("i", { cls: "gtl-sel" });
  let to = at(e);
  const show = () => {
    const a = Math.min(from, to), b = Math.max(from, to);
    Object.assign(sel.style, { left: pct(a), width: (b - a) / total * 100 + "%" });
    lane.querySelector(".gtl-sel")?.remove();
    lane.append(sel);
    showPos(e, `${barsText(a)} – ${barsText(b)}`, "Ctrl: no snap · Escape cancels");
  };
  follow(e, (dx, dy, ev) => { to = at(ev); show(); }, (ok, moved) => {
    hidePos();
    if (!ok) return render();
    if (!moved && !e.shiftKey) return locate(from, "mix timeline");
    if (!moved) to = at(e);
    selectTime(Math.min(from, to), Math.max(from, to), "mix timeline");
  });
}
const barsText = (at) => { const p = Core.barsBeats(at); return `${p.bar}|${p.beat}`; };
function showInEdit() {
  if (!S.edit.selectedTracks.size) d("edit.select", { tracks: visTracks().map((t) => t.id) }, "mix timeline");
  V.scrollX = Math.max(0, S.edit.selection.start - 40 * S.view.samplesPerPx);
  d("window.edit", {}, "mix timeline");
}
const baseTick = tick;
tick = function () {
  baseTick();
  const head = $("#gtl-head");
  if (head) head.style.left = pct(S.transport.playhead);
  document.querySelectorAll(".ga-preview-head").forEach(positionPreviewHead);
};

// ---------------- the panel ----------------
// Any parameter, side by side as faders. It starts with every track's fader.
const POS = (db) => ((db + 90) / 102) ** 2.3; // fader taper: 0 dB at 75 % of the travel
const DB = (pos) => Math.max(-90, Math.min(12, pos ** (1 / 2.3) * 102 - 90));
const nodeKey = (n) => n.type === "gain" ? n.id + ":level" : String(n.id);
const parse = (key) => {
  const split = key.indexOf(":"), n = M.node(+(split < 0 ? key : key.slice(0, split)));
  const param = split < 0 ? null : key.slice(split + 1);
  return n && (param === null || M.params(n).includes(param)) ? { n, param } : null;
};
function defaultPanel() {
  const into = (r) => M.line(r.id).exit?.to, keys = [], done = new Set();
  // The Edit window's order; a bus stands where its first input is.
  const roots = gr().nodes.filter(isRoot);
  const row = (r, seen = new Set()) => (seen.has(r) ? Infinity : (seen.add(r), Math.min(r.type === "track" ? S.session.tracks.indexOf(M.trackOf(r)) : Infinity, ...roots.filter((x) => into(x) === r.id).map((x) => row(x, seen)))));
  const at = new Map(roots.map((r) => [r, row(r)]));
  roots.sort((a, b) => at.get(a) - at.get(b));
  const take = (r) => {
    if (done.has(r)) return;
    done.add(r);
    roots.filter((x) => into(x) === r.id).forEach(take);
    const f = M.faderOf(r.id);
    if (f) keys.push(f.id + ":level");
  };
  roots.filter((r) => r.type !== "master" && !roots.some((b) => b.type === "bus" && into(r) === b.id)).forEach(take);
  roots.filter((r) => r.type === "master").forEach(take);
  return keys;
}
const newSection = (name, keys = []) => ({ name, keys });
function seedViews() {
  const root = (name) => {
    const track = S.session.tracks.find((t) => t.name === name);
    return track && M.rootOf(track.id);
  };
  const chain = (name) => { const n = root(name); return n ? M.line(n.id).nodes : []; };
  const synth = chain("Lead").find((n) => n.type === "instrument");
  const sweep = synth && M.automationOf(synth, "Cutoff");
  const plugins = (name) => chain(name).filter((n) => n.type === "plugin");
  const faders = defaultPanel();
  G.views = [
    { name: "All Faders", sections: [newSection("Mixer", faders)], knownFaders: new Set(faders) },
    { name: "Synth FX", sections: [
      newSection("Lead", [synth, sweep].filter(Boolean).map(nodeKey)),
      newSection("Processing", [...plugins("Synths"), ...plugins("Delay")].map(nodeKey)),
    ] },
  ];
}
const dockView = () => G.views[G.view];
const panelKeys = () => dockView().sections.flatMap((section) => section.keys).filter(parse);
const panelSectionAt = (e) => dockView().sections[+under(e, "[data-dock-section]")?.dataset.dockSection] || dockView().sections[0];
function pin(key, on) {
  if (on) return pinMany([key]);
  for (const section of dockView().sections) section.keys = section.keys.filter((k) => k !== key);
  render();
}
function pinMany(keys, section = dockView().sections[0]) {
  const fresh = [...new Set(keys)].filter((key) => parse(key) && !panelKeys().includes(key));
  if (!fresh.length) return;
  section.keys.push(...fresh);
  render();
  $(`[data-dock-section="${dockView().sections.indexOf(section)}"] [data-dock-key]:last-child`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
}
function locatePinned(n) {
  const p = centre(nodeAt(n.id)), box = $("#center");
  G.fit = false;
  G.pan = { x: box.clientWidth / 2 - p.x * G.zoom, y: box.clientHeight / 2 - p.y * G.zoom };
  G.sel = new Set([n.id]);
  selectRoots();
}
function dockDragHandle(key, section) {
  return h("span", { cls: "gdock-grip", title: "Drag to reorder or move to another section", draggable: "true",
    ondragstart: (e) => { G.dockDrag = { key, section }; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", key); },
    ondragend: () => { G.dockDrag = null; } }, "⋮⋮");
}
function dockDrop(e, section, before) {
  if (!G.dockDrag) return;
  e.preventDefault(); e.stopPropagation();
  if (e.type === "dragover") { e.dataTransfer.dropEffect = "move"; return; }
  const { key, section: from } = G.dockDrag;
  G.dockDrag = null;
  if (key === before) return;
  from.keys.splice(from.keys.indexOf(key), 1);
  section.keys.splice(before ? section.keys.indexOf(before) : section.keys.length, 0, key);
  render();
}
function dockCard(key, section) {
  const { n, param } = parse(key);
  const el = param === null ? nodeCard(n) : strip(key);
  el.dataset.dockKey = key;
  el.prepend(dockDragHandle(key, section));
  el.addEventListener("dragover", (e) => dockDrop(e, section, key));
  el.addEventListener("drop", (e) => dockDrop(e, section, key));
  return el;
}
function nodeCard(n) {
  const owner = M.trackOf(M.owner(n)), auto = n.type === "automation";
  const clips = auto ? automationClips(n) : [];
  const controls = auto ? [automationPreview(n, clips), h("span", { cls: "ga-description" }, about(n)), automationClipControl(clips)] : M.params(n).map((param) => {
    const [min, max, unit] = M.range(n, param);
    const value = base(n, param), out = h("output", {}, fmt(unit, value));
    return h("label", { cls: "gdock-control" }, h("span", {}, M.paramName(n, param)), out,
      h("input", { type: "range", min, max, step: STEP[unit], value,
        oninput: (e) => { out.textContent = fmt(unit, +e.currentTarget.value); },
        onchange: (e) => setParam(n, param, +e.currentTarget.value) }));
  });
  const open = auto || n.type === "plugin" || n.type === "instrument";
  return h("div", { cls: "gstrip gdock-node" },
    h("span", { cls: "gx", title: "Remove from view", onclick: () => pin(nodeKey(n), false) }, "×"),
    h("button", { cls: "gsname", title: "Locate in Mix", style: { borderColor: colorOf(n) }, onclick: () => locatePinned(n) }, (auto ? "A · " : "") + M.label(n)),
    owner && owner !== M.trackOf(n) ? h("span", { cls: "gtag" }, owner.name) : null,
    isRoot(n) ? h("div", { cls: "btns mini" }, ...smbOf(n)) : null,
    h("div", { cls: "gdock-controls" }, ...controls),
    open ? h("button", { cls: "tbtn", onclick: () => openNode(n) }, auto ? "Edit curve" : "Open device") : null);
}
function strip(key) {
  const { n, param } = parse(key), root = param === "level" ? M.faderTrack(n) : null, t = root && M.trackOf(root);
  const [lo, hi, unit] = M.range(n, param), db = param === "level";
  const pos = db ? POS : (v) => (v - lo) / (hi - lo), val = db ? DB : (q) => lo + q * (hi - lo);
  const now = Math.max(lo, base(n, param));
  const knob = h("span", { cls: "gknob", style: { bottom: pos(now) * 100 + "%" } }), readout = h("span", { cls: "gdb", title: "Click to type a value", onclick: () => typeParam(n, param) }, fmt(unit, now));
  const fader = h("div", { cls: "gfader", title: "Drag (Shift: fine, Ctrl: leave the group still) · double-click: reset · wheel: one step", onmousedown: (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    if (e.detail === 2) return setParam(n, param, param === "amount" ? 100 : param === "position" ? 50 : Math.max(lo, Math.min(hi, 0)), e.ctrlKey);
    const travel = e.currentTarget.clientHeight, from = pos(now);
    let to = now;
    follow(e, (dx, dy) => {
      to = val(Math.max(0, Math.min(1, from - dy / travel * (SHIFT ? 0.25 : 1))));
      knob.style.bottom = pos(to) * 100 + "%"; readout.textContent = fmt(unit, to);
    }, (ok, moved) => { if (!moved) return; if (ok) setParam(n, param, +to.toFixed(2), FREE); else render(); });
  }, onwheel: (e) => { e.preventDefault(); bump(n, param, e.deltaY < 0 ? 1 : -1, e.ctrlKey); } },
    db ? h("span", { cls: "gzero", style: { bottom: POS(0) * 100 + "%" } }) : null, knob);
  // A track's strip: the track's S and M; B bypasses its plug-ins. Any other: its node's.
  const effects = t ? M.line(root.id).nodes.filter((x) => x !== n && x.type !== "polarity") : [];
  // A track's bar stands for all its effects: double-click only.
  const fx = effects.length ? h("span", { cls: "gact" + (effects.some((x) => x.amount < 100) ? " part" : ""), title: "The track's effects. Double-click: bypass and back (Shift: every track)",
    onmousedown: (e) => { e.stopPropagation(); if (e.button === 0 && e.detail === 2) toggle(e.shiftKey ? gr().nodes.filter((x) => !M.faderTrack(x) && x.type !== "polarity") : effects, "panel"); } }, h("i", { style: { width: Math.max(...effects.map((x) => x.amount)) + "%" } })) : null;
  const buttons = t ? [...smbOf(root), fx] : [actBar(n)];
  const pan = t && effects.find((x) => x.type === "pan");
  const into = !t && stackBus(n, true); // a copy into a bus is named after its source
  return h("div", { cls: "gstrip" + (G.sel.has(n.id) || (root && G.sel.has(root.id)) ? " sel" : "") + (root?.type === "master" ? " master-strip" : "") + (t ? "" : " other") },
    h("span", { cls: "gx", title: "Remove from the panel", onclick: () => pin(key, false) }, "×"),
    h("div", { cls: "gsname", style: { borderColor: colorOf(n) }, title: t ? t.name : `${M.label(M.owner(n) || n)} · ${n.name} ${param}`, onclick: () => locatePinned(n) }, t ? t.name : into ? sourceName(n) : n.name),
    h("div", { cls: "btns mini" }, ...buttons),
    h("div", { cls: "gtop" }, pan ? h("input", { type: "range", min: -1, max: 1, step: 0.05, value: pan.params.pan, title: "Pan", onchange: (e) => d("graph.set", { node: pan.id, param: "pan", value: +e.target.value }, "panel") }) : null,
      t ? null : h("span", { cls: "gtag" }, into && param === "level" ? "→ " + M.label(into) : `${M.owner(n) ? M.label(M.owner(n)) + " " : ""}${param}`)),
    h("div", { cls: "gfrow" }, fader, h("span", { cls: "gvmeter", "data-g": n.id }, h("i"))),
    h("div", { cls: "gread" }, readout));
}
// The dock's top edge: its height against the graph. Dragged faders grow with it.
const clampDock = (px) => Math.round(Math.max(170, Math.min(px, $("#bottom").parentElement.clientHeight - 120)));
function dockSplit(e) {
  if (e.button !== 0) return;
  e.preventDefault();
  const el = $("#bottom"), from = el.offsetHeight, before = G.dockH;
  if (e.detail === 2) { G.dockH = 0; return render(); }
  follow(e, (dx, dy) => { G.dockH = clampDock(from - dy); el.style.height = G.dockH + "px"; }, (ok, moved) => {
    if (!moved) return;
    if (!ok) { G.dockH = before; render(); }
  });
}
const baseBottom = renderBottom;
renderBottom = function () {
  const el = $("#bottom");
  if (V.window !== "mix") { el.classList.remove("gdock"); return baseBottom(); }
  el.className = "bottom gdock";
  el.style.height = G.dockH ? clampDock(G.dockH) + "px" : "";
  const left = $(".gstrips")?.scrollLeft || 0;
  const view = dockView();
  if (view.knownFaders) {
    for (const key of defaultPanel()) {
      if (view.knownFaders.has(key)) continue;
      view.knownFaders.add(key);
      if (!panelKeys().includes(key)) view.sections[0].keys.push(key);
    }
  }
  const rename = (what, current, apply) => valueBox(what, current, (text) => {
    const name = text.trim();
    if (!name) return { ok: false };
    apply(name);
    render();
    return { ok: true };
  });
  const viewMenu = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    menu([
      item("Rename view…", () => rename("View name", view.name, (name) => { view.name = name; })),
      item("Add section…", () => rename("Section name", "", (name) => view.sections.push(newSection(name)))),
      G.view === 0 ? null : item("Remove view", () => { G.views.splice(G.view, 1); G.view = 0; render(); }),
    ], rect.left, rect.bottom);
  };
  el.replaceChildren(h("div", { cls: "gsplit", title: "Drag to resize the dock, double-click to reset", onmousedown: dockSplit }),
    h("div", { cls: "gdock-head" },
      ...G.views.map((v, i) => h("button", { cls: "tbtn" + (i === G.view ? " on" : ""), "aria-pressed": String(i === G.view), onclick: () => { if ($(".gstrips")) $(".gstrips").scrollLeft = 0; G.view = i; render(); } }, v.name)),
      h("button", { cls: "tbtn", title: "New view", onclick: () => rename("View name", "", (name) => { G.view = G.views.push({ name, sections: [newSection("Controls")] }) - 1; }) }, "+"),
      h("button", { cls: "tbtn gdock-options", title: "View options", onclick: viewMenu }, "⋯")),
    h("div", { cls: "gstrips" }, ...view.sections.map((section, i) =>
      h("section", { cls: "gdock-section", "data-dock-section": i, ondragover: (e) => dockDrop(e, section), ondrop: (e) => dockDrop(e, section) },
        h("button", { cls: "gdock-section-name", title: "Section options", onclick: (e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          menu([
            item("Rename section…", () => rename("Section name", section.name, (name) => { section.name = name; })),
            view.sections.length > 1 ? item("Remove section", () => { view.sections.splice(i, 1); render(); }) : null,
          ], rect.left, rect.bottom);
        } }, section.name + " ▾"),
        h("div", { cls: "gdock-cards" }, ...section.keys.filter(parse).map((key) => dockCard(key, section)),
          section.keys.some(parse) ? null : h("span", { cls: "gdock-empty" }, "Drop a node or parameter here"))))));
  $(".gstrips").scrollLeft = left;
};
const baseTabs = renderTabs;
renderTabs = function () {
  baseTabs();
  $("#tabs").append(h("span", { cls: "tab" + (V.window === "mix" ? " on" : ""), title: "Ctrl+=", onclick: () => d("window.toggle_mix_edit", {}, "dock tabs") }, "MIX"));
  // A bottom-panel tab clicked from the graph goes back to the Edit window.
  if (V.window === "mix") $("#tabs").querySelectorAll(".tab:not(:last-child)").forEach((x, i) => x.addEventListener("click", (e) => {
    d("window.edit", {}, "dock tabs");
    // The panel that was already open stays open: the tab's own toggle would close it.
    if (V.bottom === ["midi", "automation", "memory", "history", "files"][i]) { e.stopImmediatePropagation(); render(); }
  }, { capture: true }));
};

// ---------------- meters, live values and cables ----------------
const baseMeters = drawMeters;
drawMeters = function () {
  baseMeters();
  if (V.window !== "mix") return;
  const rolling = !!(S.transport.playing || SCRUB), head = S.transport.playhead;
  const live = rolling || gr().nodes.some((n) => (n.type === "device" && n.held.length) || (n.type === "mic" && n.active));
  // What a track's clips sound like, before anything the graph does to them.
  const levels = M.levels((t) => (rolling ? trackLevel({ ...t, mixer: { ...t.mixer, volume: 0, mute: false, solo: true } }, head) : 0), live);
  document.querySelectorAll("#center [data-g], #bottom [data-g]").forEach((m) => {
    const key = m.className + m.dataset.g, shown = live ? Math.max(levels.get(+m.dataset.g) || 0, (HELD.get(key) || 0) * 0.88) : 0;
    HELD.set(key, shown);
    m.firstChild.style[m.classList.contains("gmeter") ? "width" : "height"] = Math.min(1, shown) * 100 + "%";
  });
  for (const x of document.querySelectorAll("#gworld .driven")) {
    const n = M.node(+x.dataset.node), p = x.dataset.param, v = M.value(n, p);
    if (p === "amount") x.firstChild.style.width = v + "%"; else x.querySelector("b").textContent = fmt(M.range(n, p)[2], v);
    const bar = p === "level" && x.parentElement.querySelector(".glvl i");
    if (bar) bar.style.width = POS(Math.max(-90, v)) * 100 + "%";
  }
  document.querySelectorAll("#gwires :is(.gwire, .gnote, .gkey, .gctl):not(.rubber, .dim, .muted)").forEach((p) => {
    const source = +p.dataset.src;
    const value = p.classList.contains("gctl")
      ? (M.node(source).type === "automation" ? (rolling ? M.node(source).amount / 100 : 0) : M.envelope(source))
      : levels.get(source);
    const v = live ? value || 0 : 0;
    p.classList.toggle("flow", v > 0.01);
    if (p.classList.contains("gwire")) p.style.stroke = v <= 0.01 ? "" : v > 1 ? "#ff4d4d" : `hsl(140 ${40 + 50 * v}% ${30 + 40 * v}%)`;
  });
};
seedViews();
render();
