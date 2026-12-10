// SoundCraft Opinionated: the Mix window is a node graph (where sound goes and what happens to
// it) plus a fader dock (how loud). Cables are sound only: a bus (or "sum") is a node with
// several inputs. Frames are the Edit window's groups (folders): linked controls, no sound. Loaded after ui.js, whose renderMix, renderBottom,
// renderTabs and drawMeters it replaces.

const G = { pos: {}, zoom: 1, pan: { x: 24, y: 44 }, fit: true, sum: false, allSends: true, panel: null, open: new Set() };
// Demo parameters per block, with the value they rest at.
const PARAMS = { Comp: { Threshold: -18, Ratio: 4, Makeup: 0 }, EQ7: { "Low gain": 0, "3 kHz gain": 0, "High gain": 0 }, Gate: { Threshold: -40 },
  Chorus: { Depth: 40, Mix: 50 }, Reverb: { Decay: 2.4, Mix: 30 }, Plate: { Decay: 1.8, Mix: 100 }, Delay: { Feedback: 30, Mix: 100 }, Saturator: { Drive: 6 },
  gain: { Level: 0 }, pan: { Position: 0 } };
const KEYED = new Set(["Comp", "Gate", "Limiter"]); // plug-ins with a sidechain input
const SPEEDS = { Fast: [0.9, 0.25], Medium: [0.6, 0.1], Slow: [0.3, 0.04] }; // attack, release per frame
const paramsOf = (b) => PARAMS[b.type === "plugin" ? b.plugin : b.type] || { Mix: 100 };
const keyed = (b) => b.type === "plugin" && KEYED.has(b.plugin);
// Followers with their live links: tracks and blocks may have been deleted.
const followers = () => (S.session.mods || []).filter((f) => byId(f.source)).map((f) => ({ f, links: f.targets.map((x, i) => {
  const t = byId(x.track), b = t && Core.chainOf(t).find((y) => y.id === x.block);
  return b && mixTracks().includes(t) ? { ...x, i, t, b } : null;
}).filter(Boolean) }));
const ENV = new Map(); // follower id -> its level now // UI state: not in the session, not undoable
const PLUGS = ["EQ7", "Comp", "Gate", "DeEsser", "Reverb", "Delay", "Saturator", "Limiter"];
const MAIN_OUT = "Out 1-2";

const mixTracks = () => S.session.tracks.filter((t) => !t.hidden && t.kind !== "Folder");
const byId = (id) => S.session.tracks.find((t) => t.id === id);
const master = () => mixTracks().find((t) => t.kind === "Master");
const busNamed = (name) => mixTracks().find((t) => t.kind === "Aux" && t.mixer.input === name);
const parentOf = (t) => (t.kind === "Master" || t.mixer.output === MAIN_OUT ? null : busNamed(t.mixer.output));
const toMain = (t) => t.kind !== "Master" && t.mixer.output === MAIN_OUT; // an output may be unplugged ("none")
const membersOf = (bus) => mixTracks().filter((t) => parentOf(t) === bus);
const groups = () => S.session.tracks.filter((t) => t.kind === "Folder");
const groupOf = (t) => t.folder && byId(t.folder);
const groupMates = (f) => mixTracks().filter((t) => t.folder === f.id);
// The tracks a control acts on: the whole group when it links the mix.
const linked = (t) => (groupOf(t)?.link.mix ? groupMates(groupOf(t)).map((x) => x.id) : [t.id]);
const word = () => (G.sum ? "sum" : "bus");
const sendsOf = (t) => t.mixer.sends.map((send, slot) => (send && busNamed(send.bus) ? { slot, send, bus: busNamed(send.bus) } : null)).filter(Boolean);
const isReturn = (t) => t.kind === "Aux" && !membersOf(t).length && mixTracks().some((x) => sendsOf(x).some((s) => s.bus === t));
const hex = (t) => `rgb(${t.color.join(",")})`;
const dbText = (db) => (db <= -89.5 ? "-∞" : (db > 0 ? "+" : "") + db.toFixed(1));
const selected = (t) => S.edit.selectedTracks.has(t.id);
const select = (ids, add) => d("edit.select", { tracks: add ? [...new Set([...S.edit.selectedTracks, ...ids])] : ids }, "mix graph");

// The Edit window's row order; a bus stands where its first track is.
const row = (t) => (t.kind === "Aux" && membersOf(t).length ? Math.min(...membersOf(t).map(row)) : S.session.tracks.indexOf(t));
const byRow = (list) => [...list].sort((a, b) => row(a) - row(b));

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
  el.oncontextmenu = (e) => e.preventDefault();
  const world = h("div", { cls: "gworld", id: "gworld" });
  const wires = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  wires.setAttribute("class", "gwires"); wires.id = "gwires";
  const hits = document.createElementNS("http://www.w3.org/2000/svg", "svg"); // under the nodes: wide, unseen cables to click
  hits.setAttribute("class", "gwires ghits"); hits.id = "ghits";
  world.append(hits, ...mixTracks().map(node), ...followers().map(followerNode), ...vcas().map(vcaNode), wires);
  const tbtnG = (label, title, run, on) => h("button", { cls: "tbtn" + (on ? " on" : ""), title, onmousedown: (e) => e.stopPropagation(), onclick: run }, label);
  const W = word()[0].toUpperCase() + word().slice(1);
  el.replaceChildren(world, h("div", { cls: "gbar" },
    tbtnG(`${W} from selection`, `Put the selected tracks in a new ${word()} (G)`, () => groupSelection("mix graph button")),
    tbtnG("Group selection", "Link the selected tracks (Ctrl+G): no sound changes", () => linkSelection("mix graph button")),
    tbtnG("VCA from selection", "One gain that offsets the selected faders", () => { d("demo.vca_add", { tracks: [...S.edit.selectedTracks] }, "mix graph button"); if (G.panel) pin("v:" + vcas().at(-1).id, true); }),
    tbtnG("Tidy", "Place every node automatically again (T)", () => d("demo.graph_tidy", {}, "mix graph button")),
    tbtnG("All sends", "Show every send cable. Off: only those of the hovered or selected node", () => d("demo.graph_sends", {}, "mix graph button"), G.allSends),
    tbtnG(`Naming: ${W}`, "Call summing nodes Bus or Sum", () => d("demo.graph_naming", {}, "mix graph button")),
    h("span", { cls: "ghint" }, "Solid cables: sound. Dotted: control. ◢ is a gain: wheel it, drag it onto the panel · Drag ● onto a plug-in for a sidechain or follower")));
  layout(world);
  placeWorld();
  drawWires();
  timeline();
  // After the dock has taken its height: show the whole graph.
  if (G.fit) requestAnimationFrame(() => { if (G.fit && V.window === "mix") { G.fit = false; fitGraph(); } });
};
function fitGraph() {
  const nodes = [...document.querySelectorAll("#gworld > .gnode, #gworld > .gfol")];
  if (!nodes.length) return;
  const w = Math.max(...nodes.map((n) => n.offsetLeft + n.offsetWidth)), t = Math.min(...nodes.map((n) => n.offsetTop)) - 18, b = Math.max(...nodes.map((n) => n.offsetTop + n.offsetHeight));
  const el = $("#center");
  G.zoom = Math.max(0.6, Math.min(1.2, (el.clientWidth - 48) / w, (el.clientHeight - 56) / (b - t)));
  G.pan = { x: 24, y: 44 - t * G.zoom };
  placeWorld();
}

const withFader = (t, chips) => {
  chips.splice(Core.faderAt(t), 0, gainChip("t:" + t.id, { cls: "fader", down: (e) => chipDown(e, t, null) }));
  return chips;
};
function node(t) {
  const sum = t.kind === "Aux" && membersOf(t).length > 0, bus = t.kind === "Aux" || t.kind === "Master";
  const off = (b) => b.bypass || (t.mixer.bypass && b.type === "plugin");
  const chip = (b) => h("span", { cls: "gchip " + b.type + (off(b) ? " off" : "") + (b.key && byId(b.key) ? " keyed" : ""), "data-block": b.id,
    title: (b.key && byId(b.key) ? `Sidechain from ${byId(b.key).name} · ` : "") + "Click: parameters · drag: reorder or move · double-click: open · right-click: more",
    onmousedown: (e) => chipDown(e, t, b), oncontextmenu: (e) => chipMenu(e, t, b) }, b.key && byId(b.key) ? h("i", { cls: "gkeyi" }, h("i", off(b) ? {} : { "data-gr": b.key })) : null, b.name);
  // Parameter pills: those a follower drives, and all of an opened block's.
  const links = followers().flatMap(({ f, links }) => links.filter((x) => x.t === t).map((x) => ({ ...x, f })));
  const pills = Core.chainOf(t).flatMap((b) => Object.entries(paramsOf(b)).map(([param, base]) => {
    const on = links.filter((x) => x.b === b && x.param === param);
    if (!on.length && !G.open.has(t.id + ":" + b.id)) return null;
    return h("span", { cls: "gparam" + (on.length ? " driven" : ""), "data-block": b.id, "data-param": param, title: `${b.name} · ${param}` + (on.length ? " · right-click: amount, remove" : " · drop a cable here"),
      oncontextmenu: (e) => (on.length ? linkMenu(e, on[0].f, on[0].i) : e.preventDefault()), onmousedown: (e) => e.stopPropagation() },
      `${b.name} ${param} `, h("b", on.length ? { "data-val": on.map((x) => x.f.id + ":" + x.amount).join(","), "data-base": base } : {}, String(base)));
  })).filter(Boolean);
  const port = (cls, title, down) => h("span", { cls, title, onmousedown: down });
  const hover = (on) => () => { G.hover = on ? t.id : null; showSends(); };
  return h("div", { cls: "gnode" + (bus ? " bus" : "") + (sum ? " sum" : "") + (selected(t) ? " sel" : "") + (t.mixer.mute ? " muted" : ""), "data-node": t.id,
    "data-id": t.id, "data-drop": bus ? t.id : null, onmousedown: (e) => nodeDown(e, t), onmouseenter: hover(true), onmouseleave: hover(false) },
    h("div", { cls: "grow" }, h("div", { cls: "ghead", style: { borderColor: hex(t) } }, sum ? h("b", { cls: "gsigma", title: `Adds its inputs (${word()})` }, "Σ") : null, h("span", { cls: "gname" }, t.name),
      sum ? h("span", { cls: "gtag" }, word()) : null, h("div", { cls: "btns mini", onmousedown: (e) => e.stopPropagation(), ondblclick: (e) => e.stopPropagation() }, ...smb(t, "mix graph")),
      h("span", { cls: "gmeter", "data-g": t.id }, h("i"))),
    h("div", { cls: "gchain" }, ...withFader(t, Core.chainOf(t).map((b) => (b.type === "gain"
        ? gainChip(`g:${t.id}:${b.id}`, { cls: b.type + (b.bypass ? " off" : ""), label: b.name + " ", down: (e) => chipDown(e, t, b), attrs: { "data-block": b.id } }) : chip(b)))),
      h("span", { cls: "gadd", title: "Add a block", onmousedown: (e) => e.stopPropagation(), onclick: (e) => addMenu(e, t) }, "+"))),
    pills.length ? h("div", { cls: "gparams" }, ...pills) : null,
    t.kind === "Master" ? null : port("gout" + (parentOf(t) || toMain(t) ? "" : " open"), `Output: drag to a ${word()} or to the Master. Drop on empty space: Master`, (e) => wireDown(e, t, "out")),
    t.kind === "Master" ? null : port("gsend" + (sendsOf(t).length ? " used" : ""), `Send: drag to a ${word()}`, (e) => wireDown(e, t, "send")));
}

// Solo, Mute and Bypass, on a node and on its strip: the Edit window's S and M.
const bypassBtn = (on, click) => h("span", { cls: "hb byp" + (on ? " on" : ""), title: "Bypass: skip the plug-ins. Shift-click: all tracks", onclick: click }, "B");
const bypass = (e, ids, on, src) => d("track.bypass_inserts", { tracks: e.shiftKey ? mixTracks().map((t) => t.id) : ids, bypass: !on }, src);
const smb = (t, src) => [
  h("span", { cls: "hb solo" + (t.mixer.solo ? " on" : ""), title: "Solo: this one alone. Shift-click: add to the soloed ones", onclick: (e) => soloClick(e, linked(t), src) }, "S"),
  h("span", { cls: "hb mute" + (t.mixer.mute ? " on" : ""), title: "Mute", onclick: () => d("mix.mute", { tracks: linked(t) }, src) }, "M"),
  bypassBtn(t.mixer.bypass, (e) => bypass(e, [t.id], t.mixer.bypass, src)),
];

// ---------------- gains ----------------
// Every level is a gain with a key: "t:track" (its fader), "s:track:slot" (a send),
// "g:track:block" (a gain block), "v:vca". Chips in the graph and strips in the panel share it.
const vcas = () => S.session.vcas || [];
function gainOf(key) {
  const [kind, a, b] = key.split(":");
  if (kind === "v") {
    const v = vcas().find((x) => x.id === +a);
    return v && { kind, key, v, title: "VCA " + v.id, sub: `${v.targets.length} faders`, color: "#e0b050", db: v.db,
      set: (db) => d("demo.vca_level", { vca: v.id, db }, "gain") };
  }
  const t = byId(+a);
  if (!t) return null;
  const base = { kind, key, t, title: t.name, color: hex(t) };
  if (kind === "t") return { ...base, db: t.mixer.volume, invert: t.mixer.invert,
    // In a linked group the others move by the same amount; Ctrl moves this one alone.
    set: (db, alone) => { const ids = alone ? [t.id] : linked(t); d("mix.volume", ids.length > 1 ? { tracks: ids, delta_db: +(db - Math.max(-90, t.mixer.volume)).toFixed(1) } : { tracks: ids, db }, "gain"); },
    flip: () => d("mix.phase_invert", { tracks: [t.id], value: !t.mixer.invert }, "gain") };
  if (kind === "s") {
    const x = sendsOf(t).find((y) => y.slot === +b);
    const level = (p) => d("mix.send_level", { track: t.id, slot: +b, ...p }, "gain");
    return x && { ...base, send: x.send, bus: x.bus, sub: "→ " + x.bus.name, db: x.send.db, invert: x.send.invert,
      set: (db) => level({ db }), flip: () => level({ invert: !x.send.invert }), level };
  }
  const block = Core.chainOf(t).find((y) => y.id === +b);
  const change = (p) => d("chain.set", { track: t.id, block: +b, ...p }, "gain");
  return block && { ...base, block, sub: block.name, db: block.value ?? 0, invert: block.invert, set: (value) => change({ value }), flip: () => change({ invert: !block.invert }), change };
}
const bumpGain = (g, by, alone) => g.set(+Math.max(-90, Math.min(12, Math.max(-90, g.db) + by)).toFixed(1), alone);
const typeGain = (g) => valueBox(`${g.title} ${g.sub || "fader"} (dB)`, dbText(g.db), (v) => (Number.isFinite(parseFloat(v)) ? (g.set(Math.max(-90, Math.min(12, parseFloat(v)))), { ok: true }) : { ok: false }));
const defaultPanel = () => {
  const m = master(), keys = [];
  const take = (t) => { byRow(membersOf(t)).forEach(take); keys.push("t:" + t.id); };
  byRow(mixTracks().filter((t) => t !== m && !parentOf(t))).forEach(take);
  return [...keys, ...(m ? ["t:" + m.id] : []), ...vcas().map((v) => "v:" + v.id)];
};
const panelKeys = () => (G.panel || defaultPanel()).filter(gainOf);
function pin(key, on) {
  const keys = panelKeys();
  G.panel = on ? [...keys.filter((k) => k !== key), key] : keys.filter((k) => k !== key);
  render();
  if (on) $(".gstrips").scrollLeft = 1e6; // the new strip is the last one
}
function gainMenu(e, key) {
  e.preventDefault(); e.stopPropagation(); closeMenus(); openMenu = "dropdown";
  const g = gainOf(key), item = (label, run, on = false) => ({ label, on, run }), pinned = panelKeys().includes(key);
  popup([...[0, -6, -12, -18].map((db) => item(`${db} dB`, () => g.set(db), g.db === db)), item("Type a level…", () => typeGain(g)),
    g.flip ? item("Flip polarity (ø)", g.flip, !!g.invert) : null,
    g.send ? item("Pre-fader", () => g.level({ pre_fader: !g.send.pre_fader }), !!g.send.pre_fader) : null,
    g.send ? item("Mute", () => g.level({ mute: !g.send.mute }), !!g.send.mute) : null,
    g.block ? item(g.block.bypass ? "Enable" : "Bypass", () => g.change({ bypass: !g.block.bypass })) : null,
    item(pinned ? "Remove from panel" : "Add to panel", () => pin(key, !pinned)),
    g.send ? item("Remove send", () => d("mix.send_remove", { track: g.t.id, slot: +key.split(":")[2] }, "gain menu")) : null,
    g.block ? item("Remove", () => d("chain.remove", { track: g.t.id, block: g.block.id }, "gain menu")) : null,
    g.v ? item("Remove VCA", () => d("demo.vca_remove", { vca: g.v.id }, "gain menu")) : null].filter(Boolean), e.clientX, e.clientY, 0);
}
const gainText = (g) => `◢ ${dbText(g.db)}${g.invert ? " ø" : ""}${g.send?.pre_fader ? " pre" : ""}`;
// The chip of a gain: wheel for the level, double-click to type, right-click for the rest.
function gainChip(key, { cls = "", label = "", down, attrs = {} } = {}) {
  const g = gainOf(key);
  return h("span", { cls: `gchip ggain ${cls}${g.invert ? " inv" : ""}`, "data-gain": key, ...attrs,
    title: `${g.title} ${g.sub || "fader"} · wheel: level · double-click: type · drag onto the panel · right-click: more`,
    onwheel: (e) => { e.preventDefault(); e.stopPropagation(); bumpGain(gainOf(key), e.deltaY < 0 ? 0.5 : -0.5, e.ctrlKey); },
    oncontextmenu: (e) => gainMenu(e, key),
    onmousedown: down || ((e) => { if (e.button !== 0) return; e.stopPropagation(); closeMenus(); if (e.detail === 2) return typeGain(gainOf(key)); dragToPanel(e, key); }) }, label + gainText(g));
}
const overPanel = (ev) => !!document.elementFromPoint(ev.clientX, ev.clientY)?.closest("#bottom.gdock");
function dragToPanel(e, key) {
  let last = e;
  follow(e, (dx, dy, ev) => { last = ev; if (overPanel(ev)) showPos(ev, "Add to the panel", "Escape cancels"); else hidePos(); $("#bottom").classList.toggle("drop", overPanel(ev)); },
    (ok, moved) => { hidePos(); $("#bottom").classList.remove("drop"); if (ok && moved && overPanel(last)) pin(key, true); });
}
function vcaNode(v) {
  return h("div", { cls: "gfol gvca", "data-id": "v" + v.id, "data-vca": v.id, title: "VCA: drag its ● onto tracks to add or remove them", onmousedown: (e) => vcaDown(e, v), oncontextmenu: (e) => gainMenu(e, "v:" + v.id) },
    h("div", { cls: "grow" }, h("div", { cls: "ghead" }, h("span", { cls: "gname" }, "VCA " + v.id), gainChip("v:" + v.id))),
    h("div", { cls: "gfsub" }, `${v.targets.length} faders`),
    h("span", { cls: "gout", title: "Drag onto a track to add or remove it", onmousedown: (e) => vcaWire(e, v) }));
}
function vcaDown(e, v) {
  if (e.button !== 0) return;
  e.stopPropagation(); closeMenus();
  const el = e.currentTarget, x = el.offsetLeft, y = el.offsetTop;
  follow(e, (dx, dy) => { el.style.left = x + dx / G.zoom + "px"; el.style.top = y + dy / G.zoom + "px"; drawCables(); },
    (ok, moved) => { if (!moved) return; if (ok) G.pos["v" + v.id] = { x: el.offsetLeft, y: el.offsetTop }; render(); });
}
function vcaWire(e, v) {
  if (e.button !== 0) return;
  e.stopPropagation(); e.preventDefault(); closeMenus();
  const from = anchor(e.currentTarget, "right");
  let wire = null, to = null;
  follow(e, (dx, dy, ev) => {
    const n = document.elementFromPoint(ev.clientX, ev.clientY)?.closest("#gworld .gnode");
    to = n ? byId(+n.dataset.node) : null;
    wire?.remove(); wire = path(from, toWorld(ev.clientX, ev.clientY), { class: "gctl rubber" });
    highlight(to);
    showPos(ev, to ? `${v.targets.includes(to.id) ? "Remove" : "Add"} ${to.name}` : "Drop on a track", "Escape cancels");
  }, (ok, moved) => { hidePos(); wire?.remove(); highlight(null); if (ok && moved && to) d("demo.vca_link", { vca: v.id, track: to.id }, "mix graph drag"); });
}

// A follower: a track's level, turned into a control value for the parameters it is wired to.
function followerNode({ f, links }) {
  const src = byId(f.source);
  return h("div", { cls: "gfol" + (f.off ? " off" : ""), "data-id": "f" + f.id, "data-fol": f.id, title: "Follower: drag its ● onto a parameter · right-click: speed, remove", onmousedown: (e) => followerDown(e, f), oncontextmenu: (e) => followerMenu(e, f) },
    h("div", { cls: "grow" }, h("div", { cls: "ghead" }, h("span", { cls: "gname" }, "Follower"), h("span", { cls: "gtag" }, f.speed),
      h("div", { cls: "btns mini", onmousedown: (e) => e.stopPropagation() }, h("span", { cls: "hb byp" + (f.off ? " on" : ""), title: "Bypass: stop driving its parameters", onclick: () => d("mod.set", { follower: f.id, bypass: !f.off }, "mix graph") }, "B")),
      h("span", { cls: "gmeter", "data-env": f.id }, h("i")))),
    h("div", { cls: "gfsub" }, `of ${src.name} · ${links.length} link${links.length === 1 ? "" : "s"}`),
    h("span", { cls: "gout", title: "Drag onto a parameter or a plug-in", onmousedown: (e) => wireDown(e, null, "mod", f) }));
}

// Columns by signal depth: tracks, then each level of sum, then the effect returns, then the
// Master. Tracks that share a sum are neighbours; a sum or a return sits level with its inputs.
// A node that was dragged stays where it was put.
function layout(world) {
  const m = master(), all = mixTracks().filter((t) => t !== m);
  const el = (t) => world.querySelector(`:scope > [data-id="${t.id}"]`);
  const fols = followers();
  const sumDepth = (t) => (membersOf(t).length ? 1 + Math.max(...membersOf(t).map(sumDepth)) : 0);
  const ret = 1 + Math.max(0, ...all.map(sumDepth));
  const depth = (t) => (membersOf(t).length ? sumDepth(t) : isReturn(t) ? ret : 0);
  // Leaves in tree order.
  const order = [];
  const walk = (t) => (membersOf(t).length ? byRow(membersOf(t)).forEach(walk) : order.push(t));
  byRow(all.filter((t) => !parentOf(t))).forEach(walk);
  const cols = [order.filter((t) => !isReturn(t))];
  for (let i = 1; i <= ret; i++) cols[i] = all.filter((t) => depth(t) === i);
  cols[ret + 1] = m ? [m] : [];
  // Followers have their own column, after the tracks and level with their source, so that their
  // cables run forwards to the sums.
  const stand = new Map(fols.map(({ f }) => [{ id: "f" + f.id }, byId(f.source)]));
  for (const v of vcas()) stand.set({ id: "v" + v.id }, byId(v.targets[0]));
  cols.splice(1, 0, [...stand.keys()]);
  const mid = new Map();
  const inputs = (t) => all.filter((x) => (t === m ? toMain(x) : parentOf(x) === t || sendsOf(x).some((y) => y.bus === t)));
  const wanted = (t) => { if (stand.has(t)) return mid.get(stand.get(t)?.id) ?? 0; const v = inputs(t).map((x) => mid.get(x.id)).filter((y) => y !== undefined); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0; };
  let x = 0;
  cols.forEach((col, i) => {
    let y = 18, wide = 0, last = null;
    const list = i ? [...col].sort((a, b) => wanted(a) - wanted(b)) : col;
    for (const t of list) {
      const n = el(t);
      // A wider gap between groups, for the frame and its name.
      if (!i && last) y += last.folder !== t.folder ? 26 : parentOf(last) !== parentOf(t) ? 14 : 0;
      if (i) y = Math.max(y, wanted(t) - n.offsetHeight / 2);
      const p = G.pos[t.id] || { x, y };
      n.style.left = p.x + "px"; n.style.top = p.y + "px";
      mid.set(t.id, p.y + n.offsetHeight / 2);
      wide = Math.max(wide, n.offsetWidth);
      y += n.offsetHeight + (i ? 14 : 5);
      last = t;
    }
    if (col.length) x += wide + 110;
  });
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
  p.setAttribute("d", curve(a, b));
  for (const [k, v] of Object.entries(attrs)) p.setAttribute(k, v);
  $("#gwires").append(p);
  return p;
}
const dropEl = (t) => $(`#gworld .gnode[data-node="${t.id}"]`);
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
function drawWires() { drawCables(); drawFrames(); }
function drawCables() {
  const svg = $("#gwires");
  if (!svg) return;
  svg.replaceChildren();
  $("#ghits").replaceChildren();
  $("#gworld").querySelectorAll(".gcgain").forEach((x) => x.remove());
  const taken = [];
  for (const t of mixTracks()) {
    const to = parentOf(t) || (toMain(t) ? master() : null);
    if (to) {
      const a = anchor(dropEl(t), "right"), b = anchor(dropEl(to), "left");
      path(a, b, { class: "gwire", "data-src": t.id, "stroke-width": width(t.mixer.volume) });
      path(a, b, { class: "gpulse" }); // shown while the cable before it carries sound
      hit(a, b, `${t.name} → ${to.name}`, () => d("track.output", { tracks: [t.id], output: "none" }, "cable double-click"));
    }
    for (const { slot, send, bus } of sendsOf(t)) {
      // Pre-fader: the cable leaves before the fader chip. Otherwise after the whole chain.
      let from = anchor(dropEl(t).querySelector(".gsend"), "right");
      if (send.pre_fader) {
        const r = dropEl(t).querySelector(".gchip.fader").getBoundingClientRect();
        from = toWorld(r.left, r.bottom);
      }
      const to2 = anchor(dropEl(bus), "left"), key = `s:${t.id}:${slot}`;
      const line = path(from, to2, { class: "gwire send" + (send.mute ? " muted" : ""), "data-src": t.id, "data-dst": bus.id, "data-send": slot, "stroke-width": width(send.db) });
      const h2 = hit(from, to2, `${t.name} → ${bus.name} ${dbText(send.db)} dB · right-click: more`,
        () => d("mix.send_remove", { track: t.id, slot }, "cable double-click"), (e) => gainMenu(e, key));
      Object.assign(h2.dataset, { send: slot, src: t.id, dst: bus.id });
      path(from, to2, { class: "gpulse" });
      const chipEl = gainChip(key, { cls: "gcgain" + (send.mute ? " off" : ""), attrs: { "data-src": t.id, "data-dst": bus.id } });
      // Along the cable, at the first place where it does not cover another gain.
      const spots = [0.5, 0.4, 0.6, 0.3, 0.7, 0.2].map((f) => line.getPointAtLength(line.getTotalLength() * f));
      const at = spots.find((p) => !taken.some((q) => Math.abs(q.x - p.x) < 62 && Math.abs(q.y - p.y) < 17)) || spots[0];
      taken.push(at);
      chipEl.style.left = at.x + "px"; chipEl.style.top = at.y + "px";
      $("#gworld").append(chipEl);
    }
  }
  for (const v of vcas()) {
    const el = $(`#gworld .gvca[data-vca="${v.id}"]`);
    if (!el) continue;
    for (const id of v.targets) {
      const t = byId(id);
      if (!t || !mixTracks().includes(t)) continue;
      const a = anchor(el.querySelector(".gout"), "right"), r = dropEl(t).querySelector(".gchip.fader").getBoundingClientRect(), z = toWorld(r.left + r.width / 2, r.bottom);
      path(a, z, { class: "gctl vca", "data-a": id });
      hit(a, z, `VCA ${v.id} → ${t.name}`, () => d("demo.vca_link", { vca: v.id, track: id }, "cable double-click"));
    }
  }
  // Sidechains (audio into a detector) and follower links (control).
  for (const t of mixTracks()) for (const b of Core.chainOf(t)) {
    const src = b.key && byId(b.key), chipEl = dropEl(t).querySelector(`.gchip[data-block="${b.id}"]`);
    if (!src || !mixTracks().includes(src)) continue;
    const a = anchor(dropEl(src), "right"), z = anchor(chipEl, "left");
    path(a, z, { class: "gkey", "data-a": src.id, "data-b": t.id });
    hit(a, z, `Sidechain ${src.name} → ${t.name} ${b.name}`, () => d("mix.sidechain", { track: t.id, block: b.id, source: null }, "cable double-click"));
  }
  for (const { f, links } of followers()) {
    const fol = $(`#gworld .gfol[data-fol="${f.id}"]`);
    if (!fol) continue;
    const a = anchor(dropEl(byId(f.source)), "right"), z = anchor(fol, "left");
    path(a, z, { class: "gctl", "data-a": f.source });
    hit(a, z, `${byId(f.source).name} → follower`, () => d("mod.remove", { follower: f.id }, "cable double-click"));
    for (const x of links) {
      const pill = dropEl(x.t).querySelector(`.gparam[data-block="${x.b.id}"][data-param="${x.param}"]`);
      const from = anchor(fol, "right"), end = anchor(pill, "left");
      path(from, end, { class: "gctl link", "data-a": f.source, "data-b": x.t.id });
      hit(from, end, `Follower → ${x.b.name} ${x.param} · right-click: amount`, () => d("mod.set", { follower: f.id, target: x.i, amount: null }, "cable double-click"), (e) => linkMenu(e, f, x.i));
    }
  }
  showSends();
}
// Send cables cross everything: only those of the hovered or selected node show.
function showSends() {
  const on = (id) => id === G.hover || S.edit.selectedTracks.has(id);
  document.querySelectorAll("#gwires .gwire.send").forEach((p) => p.classList.toggle("hot", G.allSends || on(+p.dataset.src) || on(+p.dataset.dst)));
  document.querySelectorAll("#gworld .gcgain").forEach((p) => p.classList.toggle("hidden", !(G.allSends || on(+p.dataset.src) || on(+p.dataset.dst))));
  document.querySelectorAll("#ghits [data-send]").forEach((p) => p.classList.toggle("off", !(G.allSends || on(+p.dataset.src) || on(+p.dataset.dst))));
  document.querySelectorAll("#gwires :is(.gkey, .gctl)").forEach((p) => p.classList.toggle("hot", on(+p.dataset.a) || on(+p.dataset.b)));
}
// A group is framed around its neighbouring members, once for each cluster of them.
function drawFrames(skip = []) {
  const world = $("#gworld");
  world.querySelectorAll(".gframe").forEach((x) => x.remove());
  const rect = (n) => { const l = n.offsetLeft, t = n.offsetTop; return { l, t, r: l + n.offsetWidth, b: t + n.offsetHeight }; };
  const nodes = [...world.querySelectorAll(":scope > .gnode")].map((n) => ({ id: +n.dataset.node, ...rect(n) })).filter((n) => !skip.includes(n.id));
  for (const f of groups()) {
    const ids = groupMates(f).map((t) => t.id), runs = [];
    for (const n of nodes.filter((x) => ids.includes(x.id)).sort((a, b) => a.t - b.t)) {
      const run = runs.find((q) => n.l < q.r && n.r > q.l && n.t - q.b < 30 && !nodes.some((o) => !ids.includes(o.id) && o.l < q.r && o.r > q.l && o.t < n.t && o.b > q.b));
      if (run) Object.assign(run, { l: Math.min(run.l, n.l), r: Math.max(run.r, n.r), b: Math.max(run.b, n.b) });
      else runs.push({ ...n });
    }
    world.prepend(...runs.map((q) => h("div", { cls: "gframe", "data-group": f.id, style: { left: q.l - 6 + "px", top: q.t - 18 + "px", width: q.r - q.l + 12 + "px", height: q.b - q.t + 24 + "px", borderColor: hex(f) } },
      h("span", { cls: "gframe-name", title: "Group: linked controls, no sound. Click: select · drag: move · right-click: more", onmousedown: (e) => frameDown(e, f), oncontextmenu: (e) => groupMenu(e, f) }, f.name))));
  }
}
function frameDown(e, f) {
  if (e.button !== 0) return e.stopPropagation();
  const mates = groupMates(f);
  select(mates.map((t) => t.id), e.shiftKey || e.ctrlKey);
  nodeDown({ button: 0, clientX: e.clientX, clientY: e.clientY, stopPropagation: () => e.stopPropagation() }, byId(mates[0].id));
}

// ---------------- gestures ----------------
// The bus (or Master) under the pointer that `ids` may be routed to.
function dropAt(ev, ids) {
  for (const el of document.elementsFromPoint(ev.clientX, ev.clientY)) {
    const hit = el.closest?.("#gworld [data-drop]");
    if (hit && !ids.includes(+hit.dataset.drop) && !ids.some((id) => hit.closest(`[data-id="${id}"]`))) return byId(+hit.dataset.drop);
  }
  return null;
}
function highlight(t) {
  document.querySelectorAll("#gworld .drop").forEach((x) => x.classList.remove("drop"));
  if (t) dropEl(t).classList.add("drop");
}
// Drag a node: onto a sum (or the Master) routes it there, into a group's frame adds it to the
// group, away from its group's frame takes it out. Otherwise it only moves.
function nodeDown(e, t) {
  if (e.button !== 0) return;
  e.stopPropagation(); closeMenus();
  const add = e.shiftKey || e.ctrlKey || e.metaKey;
  if (add) return select(selected(t) ? [...S.edit.selectedTracks].filter((id) => id !== t.id) : [...S.edit.selectedTracks, t.id]);
  const keep = selected(t);
  if (!keep) select([t.id]);
  // Selecting re-renders: look the elements up again.
  const ids = keep ? [...S.edit.selectedTracks] : [t.id];
  const moving = ids.map((id) => ({ id, el: $(`#gworld [data-id="${id}"]`) })).filter((x) => x.el);
  const start = moving.map((x) => ({ x: x.el.offsetLeft, y: x.el.offsetTop }));
  let target = null, group = null, left = [], last = e, framed = false;
  follow(e, (dx, dy, ev) => {
    last = ev;
    // The frames as they are without the dragged nodes: where a drop would join or leave.
    if (!framed) { drawFrames(moving.map((x) => x.id)); framed = true; }
    moving.forEach((x, i) => { x.el.style.left = start[i].x + dx / G.zoom + "px"; x.el.style.top = start[i].y + dy / G.zoom + "px"; x.el.classList.add("dragging"); });
    const frames = [...document.querySelectorAll("#gworld .gframe")];
    const inside = (f, pad) => { const r = f.getBoundingClientRect(); return ev.clientX > r.left - pad && ev.clientX < r.right + pad && ev.clientY > r.top - pad && ev.clientY < r.bottom + pad; };
    target = t.kind === "Master" ? null : dropAt(ev, moving.map((x) => x.id));
    const frame = target ? null : frames.find((f) => inside(f, 0));
    group = frame && moving.some((x) => byId(x.id).folder !== +frame.dataset.group && byId(x.id).kind !== "Master") ? byId(+frame.dataset.group) : null;
    left = target || group ? [] : moving.map((x) => x.id).filter((id) => { const own = frames.filter((f) => +f.dataset.group === byId(id).folder); return own.length && !own.some((f) => inside(f, 40)); });
    highlight(target);
    frames.forEach((f) => f.classList.toggle("drop", !!group && +f.dataset.group === group.id));
    // Cables follow, without redrawing the frames.
    drawCables();
    if (S.transport.playing) drawMeters();
    const say = target ? [`→ ${target.name}`, "Release to route"] : group ? [`Join group ${group.name}`, "Linked controls, no sound change"] : left.length ? ["Leave group", "Routing stays"] : null;
    if (say) showPos(ev, ...say); else hidePos();
  }, (ok, moved) => {
    hidePos();
    if (!moved) { if (keep && ids.length > 1) select([t.id]); return; }
    if (!ok) return render();
    const dx = (last.clientX - e.clientX) / G.zoom, dy = (last.clientY - e.clientY) / G.zoom;
    if (target) {
      const tracks = moving.map((x) => x.id).filter((id) => parentOf(byId(id)) !== target && !(target.kind === "Master" && !parentOf(byId(id))));
      moving.forEach((x) => delete G.pos[x.id]);
      if (tracks.length) return d("track.output", { tracks, output: target.kind === "Master" ? "main" : target.id }, "mix graph drag");
      return render();
    }
    if (group) {
      moving.forEach((x) => delete G.pos[x.id]);
      return d("track.move", { tracks: moving.map((x) => x.id), before: groupMates(group)[0].id }, "mix graph drag");
    }
    moving.forEach((x, i) => { G.pos[x.id] = { x: start[i].x + dx, y: start[i].y + dy }; });
    if (left.length) return d("track.remove_from_folder", { tracks: left }, "mix graph drag");
    render();
  });
}
// Drag from a port: "out" sets the output, "send" adds a send.
function wireDown(e, t, kind, fol) {
  if (e.button !== 0) return;
  e.stopPropagation(); e.preventDefault(); closeMenus();
  const from = anchor(e.currentTarget, "right");
  let last = e;
  let target = null, wire = null, over = false, control = null;
  const linkAt = (to, b, param) => {
    const f = followers().find((x) => (fol ? x.f.id === fol.id : x.f.source === t.id)), x = f?.links.find((l) => l.t === to && l.b === b && l.param === param);
    return x && { follower: f.f.id, target: x.i };
  };
  // Whether the drag draws a connection that is already there: releasing then removes it.
  const there = () => (control ? (control.param ? !!linkAt(control.to, control.b, control.param) : kind === "out" && keyed(control.b) && control.b.key === t.id)
    : !target ? false : kind === "send" ? sendsOf(t).some((x) => x.bus === target) : target.kind === "Master" ? toMain(t) : parentOf(t) === target);
  const marked = () => document.querySelectorAll("#gworld .aim").forEach((x) => x.classList.remove("aim"));
  // A parameter, or a plug-in: what an output (sidechain, follower) or a follower may drive.
  const aim = (ev) => {
    for (const el of document.elementsFromPoint(ev.clientX, ev.clientY)) {
      const hit = el.closest?.("#gworld .gparam, #gworld .gchip"), nodeEl = hit?.closest(".gnode");
      if (!nodeEl) continue;
      const to = byId(+nodeEl.dataset.node), b = Core.chainOf(to).find((x) => x.id === +hit.dataset.block);
      return to === t ? null : { el: hit, to, b, param: hit.dataset.param };
    }
    return null;
  };
  follow(e, (dx, dy, ev) => {
    control = kind === "send" ? null : aim(ev);
    marked(); control?.el.classList.add("aim");
    target = control || kind === "mod" ? null : dropAt(ev, [t.id]);
    if (kind === "send" && target?.kind === "Master") target = null;
    over = !!ev.target.closest?.("#center");
    last = ev;
    wire?.remove();
    wire = path(from, toWorld(ev.clientX, ev.clientY), { class: kind === "mod" || (control && !keyed(control.b)) ? "gctl rubber" : "gwire rubber", "stroke-width": 2 });
    highlight(target);
    const what = control ? (control.param ? `Follow → ${control.b.name} ${control.param}` : kind === "out" && keyed(control.b) ? `Sidechain → ${control.to.name} ${control.b.name}` : `Follow → a parameter of ${control.b.name}`)
      : kind === "mod" ? "Drop on a parameter or a plug-in" : target ? `${kind === "send" ? "Send" : "Output"} → ${target.name}` : kind === "send" ? "Drop on a bus" : "→ Master";
    showPos(ev, there() ? "Remove this connection" : what, "Escape cancels");
  }, (ok, moved) => {
    hidePos(); wire?.remove(); highlight(null); marked();
    if (!ok || !moved) return;
    if (control) {
      const { to, b, param } = control, link = (p) => {
        const had = linkAt(to, b, p);
        return had ? d("mod.set", { ...had, amount: null }, "mix graph drag") : d("mod.connect", { ...(fol ? { follower: fol.id } : { source: t.id }), track: to.id, block: b.id, param: p }, "mix graph drag");
      };
      if (param) return link(param);
      if (kind === "out" && keyed(b)) return d("mix.sidechain", { track: to.id, block: b.id, source: b.key === t.id ? null : t.id }, "mix graph drag");
      closeMenus(); openMenu = "dropdown";
      return popup(Object.keys(paramsOf(b)).map((p) => ({ label: `${b.name} ${p}`, on: false, run: () => link(p) })), last.clientX, last.clientY, 0);
    }
    if (kind === "mod") return;
    if (kind === "send") {
      const had = target && sendsOf(t).find((x) => x.bus === target);
      if (had) d("mix.send_remove", { track: t.id, slot: had.slot }, "mix graph drag");
      else if (target) d("mix.send", { track: t.id, bus: target.id }, "mix graph drag");
      return;
    }
    if (!target && !over) return;
    d("track.output", { tracks: [t.id], output: target && there() ? "none" : !target || target.kind === "Master" ? "main" : target.id }, "mix graph drag");
  });
}
// Drag a block within its chain or into another one; the fader (b = null) only within its own.
// Gains may also be dropped on the panel.
function chipDown(e, t, b) {
  if (e.button !== 0) return;
  e.stopPropagation(); closeMenus();
  const key = !b ? "t:" + t.id : b.type === "gain" ? `g:${t.id}:${b.id}` : null;
  if (e.detail === 2) return key ? typeGain(gainOf(key)) : b.type === "plugin" ? d("demo.plugin_window", { track: t.name, plugin: b.plugin }, "mix graph") : null;
  const el = e.currentTarget, mark = h("span", { cls: "gmark" });
  let to = null, panel = false;
  follow(e, (dx, dy, ev) => {
    el.classList.add("dragging");
    mark.remove(); to = null;
    panel = !!key && overPanel(ev);
    $("#bottom").classList.toggle("drop", panel);
    if (panel) return showPos(ev, "Add to the panel", "Escape cancels");
    const over = document.elementFromPoint(ev.clientX, ev.clientY)?.closest("#gworld .gnode");
    if (!over || (!b && +over.dataset.node !== t.id)) return hidePos();
    const chain = over.querySelector(".gchain"), chips = [...chain.querySelectorAll(".gchip")].filter((c) => c !== el);
    const next = chips.find((c) => { const r = c.getBoundingClientRect(); return ev.clientX < r.left + r.width / 2; });
    chain.insertBefore(mark, next || chain.querySelector(".gadd"));
    // The new order, the fader as "F" and the dragged chip as "D".
    const seq = chips.map((c) => (c.classList.contains("fader") ? "F" : +c.dataset.block));
    seq.splice(next ? chips.indexOf(next) : chips.length, 0, b ? "D" : "F");
    const blocks = seq.filter((x) => x !== "F"), first = seq.slice(seq.indexOf("F") + 1)[0];
    to = { track: +over.dataset.node, index: blocks.indexOf("D"), before: first === "D" ? "moved" : first ?? null };
    showPos(ev, `${b ? b.name : "Fader"} → ${byId(to.track).name}`, "Escape cancels");
  }, (ok, moved) => {
    hidePos(); mark.remove(); el.classList.remove("dragging"); $("#bottom").classList.remove("drop");
    if (ok && !moved) {
      if (b?.type !== "plugin") return;
      const k = t.id + ":" + b.id;
      if (!G.open.delete(k)) G.open.add(k);
      return render();
    }
    if (!ok) return;
    if (panel) return pin(key, true);
    if (!to) return;
    const was = Core.faderAt(t), before = to.before;
    if (!b) return Core.chainOf(t)[was]?.id !== before && (was < t.chain.length || before !== null) ? d("demo.fader_move", { track: t.id, before }, "mix graph drag") : null;
    if (to.track !== t.id) return d("chain.transfer", { from: t.id, block: b.id, track: to.track, index: to.index, faderBefore: before }, "mix graph drag");
    d("chain.move", { track: t.id, block: b.id, to: to.index, faderBefore: before }, "mix graph drag");
  });
}
// Empty space: drag to move the canvas (middle drag too). Shift or Ctrl+drag: selection box.
function canvasDown(e) {
  closeMenus();
  if (e.target.closest(".gbar") || e.button > 1) return;
  const add = e.shiftKey || e.ctrlKey || e.metaKey;
  if (e.button === 1 || !add) {
    e.preventDefault();
    const x = G.pan.x, y = G.pan.y, el = $("#center");
    return follow(e, (dx, dy) => { el.classList.add("panning"); G.pan.x = x + dx; G.pan.y = y + dy; placeWorld(); }, (ok, moved) => {
      el.classList.remove("panning");
      if (!ok) { G.pan = { x, y }; placeWorld(); } else if (!moved && e.button === 0) select([]);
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
    const ids = [...document.querySelectorAll("#gworld .gnode")].filter((n) => { const c = n.getBoundingClientRect(); return c.left < r.r && c.right > r.l && c.top < r.b && c.bottom > r.t; })
      .map((n) => +n.dataset.node);
    select(ids, true);
  });
}

// ---------------- menus and commands ----------------
function addMenu(e, t) {
  e.stopPropagation(); closeMenus(); openMenu = "dropdown";
  const add = (label, p) => ({ label, on: false, run: () => d("chain.add", { track: t.id, ...p }, "mix graph") });
  popup([...PLUGS.map((plugin) => add(plugin, { type: "plugin", plugin })), ...["gain", "pan", "mute"].map((type) => add(type[0].toUpperCase() + type.slice(1), { type }))], e.clientX, e.clientY, 0);
}
function chipMenu(e, t, b) {
  e.preventDefault(); e.stopPropagation(); closeMenus(); openMenu = "dropdown";
  const run = (label, id, p = {}) => ({ label, on: false, run: () => d(id, { track: t.id, block: b.id, ...p }, "mix graph menu") });
  const others = mixTracks().filter((x) => x !== t && x.kind !== "Master");
  const from = (id, extra) => others.map((x) => ({ label: x.name, on: b.key === x.id && id === "mix.sidechain", run: () => d(id, { track: t.id, block: b.id, source: x.id, ...extra }, "mix graph menu") }));
  popup([run(b.bypass ? "Enable" : "Bypass", "chain.set", { bypass: !b.bypass }), run("Duplicate", "chain.duplicate"), run("Remove", "chain.remove"),
    keyed(b) ? { label: "Sidechain from", items: from("mix.sidechain") } : null,
    keyed(b) && b.key ? run("Remove sidechain", "mix.sidechain", { source: null }) : null,
    { label: "Follow a track", items: Object.keys(paramsOf(b)).map((param) => ({ label: param, items: from("mod.connect", { param }) })) }].filter(Boolean), e.clientX, e.clientY, 0);
}
function linkMenu(e, f, i) {
  e.preventDefault(); e.stopPropagation(); closeMenus(); openMenu = "dropdown";
  const set = (amount) => d("mod.set", { follower: f.id, target: i, amount }, "follower link menu");
  popup([...[-12, -6, -3, 3, 6, 12].map((v) => ({ label: `${v < 0 ? "Duck" : "Boost"} by ${Math.abs(v)}`, on: f.targets[i].amount === v, run: () => set(v) })),
    { label: "Remove link", on: false, run: () => set(null) }], e.clientX, e.clientY, 0);
}
function followerMenu(e, f) {
  e.preventDefault(); e.stopPropagation(); closeMenus(); openMenu = "dropdown";
  popup([...Object.keys(SPEEDS).map((speed) => ({ label: speed + " response", on: f.speed === speed, run: () => d("mod.set", { follower: f.id, speed }, "follower menu") })),
    { label: "Remove follower", on: false, run: () => d("mod.remove", { follower: f.id }, "follower menu") }], e.clientX, e.clientY, 0);
}
function followerDown(e, f) {
  if (e.button !== 0) return;
  e.stopPropagation(); closeMenus();
  const el = e.currentTarget, x = el.offsetLeft, y = el.offsetTop;
  follow(e, (dx, dy) => { el.style.left = x + dx / G.zoom + "px"; el.style.top = y + dy / G.zoom + "px"; drawCables(); },
    (ok, moved) => { if (!moved) return; if (ok) G.pos["f" + f.id] = { x: el.offsetLeft, y: el.offsetTop }; render(); });
}
function groupSelection(src) {
  const tracks = [...S.edit.selectedTracks].filter((id) => !["Master", "Folder", undefined].includes(byId(id)?.kind));
  if (!tracks.length) return;
  // A sum and its inputs both selected: take the sum only.
  const outer = tracks.filter((id) => { for (let p = parentOf(byId(id)); p; p = parentOf(p)) if (tracks.includes(p.id)) return false; return true; });
  outer.forEach((id) => delete G.pos[id]);
  d("mix.group_to_bus", { tracks: outer }, src);
}
function linkSelection(src) {
  const tracks = [...S.edit.selectedTracks].filter((id) => !["Master", "Folder", undefined].includes(byId(id)?.kind));
  if (tracks.length) { tracks.forEach((id) => delete G.pos[id]); d("track.move_to_new_folder", { tracks }, src); }
}
function groupMenu(e, f) {
  e.preventDefault(); e.stopPropagation(); closeMenus(); openMenu = "dropdown";
  const ids = groupMates(f).map((t) => t.id);
  popup([{ label: "Link faders, Solo and Mute", on: f.link.mix, run: () => d("track.group_modify", { group: f.id, mix: !f.link.mix }, "group menu") },
    { label: "Rename…", on: false, run: () => valueBox("group name", f.name, (v) => d("track.group_modify", { group: f.id, name: v.trim() }, "group menu")) },
    { label: `Add these tracks into a new ${word()}`, on: false, run: () => { select(ids); groupSelection("group menu"); } },
    { label: "Ungroup", on: false, run: () => d("track.ungroup", { group: f.id }, "group menu") }], e.clientX, e.clientY, 0);
}
Core.registerUi({
  "demo.graph_tidy": () => { G.pos = {}; G.fit = true; return {}; },
  "demo.graph_naming": () => { G.sum = !G.sum; return { naming: word() }; },
  "demo.graph_sends": () => { G.allSends = !G.allSends; return { all_sends: G.allSends }; },
});
addEventListener("keydown", (e) => {
  if (V.window !== "mix" || e.ctrlKey || e.metaKey || e.altKey || /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) return;
  const k = e.key.toLowerCase();
  if (k === "g") { e.preventDefault(); groupSelection("key G"); }
  if (k === "t") { e.preventDefault(); d("demo.graph_tidy", {}, "key T"); }
});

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
  $("#toolbar").append(h("div", { cls: "gtl" }, h("div", { cls: "gtl-bars" }, ...bars), lane, names), edit);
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
};

// ---------------- fader dock ----------------
// The selected tracks (a bus brings its members), or everything. The Master is always last.
const POS = (db) => ((db + 90) / 102) ** 2.3; // fader taper: 0 dB at 75 % of the travel
const DB = (pos) => Math.max(-90, Math.min(12, pos ** (1 / 2.3) * 102 - 90));
function dockStrip(key) {
  const g = gainOf(key), main = g.kind === "t" ? g.t : null, db = Math.max(-90, g.db);
  const knob = h("span", { cls: "gknob", style: { bottom: POS(db) * 100 + "%" } }), readout = h("span", { cls: "gdb", title: "Click to type a level", onclick: () => typeGain(g) }, dbText(db));
  const fader = h("div", { cls: "gfader", title: "Drag (Shift: fine, Ctrl: leave the group still) · double-click: 0 dB · wheel: 0.5 dB", onmousedown: (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    if (e.detail === 2) return g.set(0, e.ctrlKey);
    const travel = e.currentTarget.clientHeight, from = POS(db);
    let to = db;
    follow(e, (dx, dy) => {
      to = DB(Math.max(0, Math.min(1, from - dy / travel * (SHIFT ? 0.25 : 1))));
      knob.style.bottom = POS(to) * 100 + "%"; readout.textContent = dbText(to);
      if (main) document.querySelectorAll(`#gwires .gwire:not(.send)[data-src="${main.id}"]`).forEach((p) => p.setAttribute("stroke-width", width(to)));
    }, (ok, moved) => { if (!moved) return; if (ok) g.set(+to.toFixed(1), FREE); else render(); });
  }, onwheel: (e) => { e.preventDefault(); bumpGain(g, e.deltaY < 0 ? 0.5 : -0.5, e.ctrlKey); } },
    h("span", { cls: "gzero", style: { bottom: POS(0) * 100 + "%" } }), knob);
  const hb = (cls, text, on, title, click) => h("span", { cls: `hb ${cls}${on ? " on" : ""}`, title, onclick: click }, text);
  const buttons = main ? smb(main, "fader dock")
    : g.send ? [hb("mute", "M", g.send.mute, "Mute this send", () => g.level({ mute: !g.send.mute })), hb("byp", "pre", g.send.pre_fader, "Pre-fader", () => g.level({ pre_fader: !g.send.pre_fader }))]
    : g.block ? [hb("byp", "B", g.block.bypass, "Bypass", () => g.change({ bypass: !g.block.bypass }))] : [];
  const pans = main ? main.mixer.pan.map((value, index) => h("input", { type: "range", min: -1, max: 1, step: 0.05, value, title: main.mixer.pan.length > 1 ? `Pan ${index ? "right" : "left"} channel` : "Pan",
    onchange: (e) => d("mix.pan", { tracks: [main.id], pan: +e.target.value, index }, "fader dock") })) : [];
  return h("div", { cls: "gstrip" + (main && selected(main) ? " sel" : "") + (main?.kind === "Master" ? " master-strip" : "") + (main ? "" : " other"), "data-strip": key, oncontextmenu: (e) => gainMenu(e, key) },
    h("span", { cls: "gx", title: "Remove from the panel", onclick: () => pin(key, false) }, "×"),
    h("div", { cls: "gsname", style: { borderColor: g.color }, title: g.title, onclick: (e) => g.t && select([g.t.id], e.shiftKey || e.ctrlKey) }, g.title),
    h("div", { cls: "btns mini" }, ...buttons),
    h("div", { cls: "gtop" }, ...pans, g.sub ? h("span", { cls: "gtag" }, g.sub) : null),
    h("div", { cls: "gfrow" }, fader, main ? h("span", { cls: "gvmeter", "data-g": main.id }, h("i")) : null),
    h("div", { cls: "gread" }, readout, g.flip ? h("span", { cls: "ginv" + (g.invert ? " on" : ""), title: "Flip polarity", onclick: g.flip }, "ø") : null));
}
// A group's own strip: its fader offsets every member (like a VCA).
function groupStrip(f) {
  const mates = groupMates(f), ids = mates.map((t) => t.id), db = f.trim || 0;
  const knob = h("span", { cls: "gknob", style: { bottom: POS(db) * 100 + "%" } }), readout = h("span", { cls: "gdb" }, dbText(db));
  const set = (v) => d("mix.group_trim", { group: f.id, db: +v.toFixed(1) }, "fader dock");
  const fader = h("div", { cls: "gfader", title: "Offsets every track of the group · double-click: 0 dB", onmousedown: (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    if (e.detail === 2) return set(0);
    const travel = e.currentTarget.clientHeight, from = POS(db);
    let to = db;
    follow(e, (dx, dy) => {
      to = DB(Math.max(0, Math.min(1, from - dy / travel * (SHIFT ? 0.25 : 1))));
      knob.style.bottom = POS(to) * 100 + "%"; readout.textContent = dbText(to);
    }, (ok, moved) => { if (!moved) return; if (ok) set(to); else render(); });
  } }, h("span", { cls: "gzero", style: { bottom: POS(0) * 100 + "%" } }), knob);
  const btn = (cls, text, on, click) => h("span", { cls: `hb ${cls}${on ? " on" : ""}`, onclick: click }, text);
  return h("div", { cls: "gstrip group", style: { borderColor: hex(f) } },
    h("div", { cls: "gsname", style: { borderColor: hex(f) }, title: "Group " + f.name, onclick: () => select(ids) }, f.name),
    h("div", { cls: "btns mini" }, btn("solo", "S", mates.every((t) => t.mixer.solo), (e) => soloClick(e, ids, "fader dock")), btn("mute", "M", mates.every((t) => t.mixer.mute), () => d("mix.mute", { tracks: ids }, "fader dock")), bypassBtn(mates.every((t) => t.mixer.bypass), (e) => bypass(e, ids, mates.every((t) => t.mixer.bypass), "fader dock"))),
    h("div", { cls: "gtop" }, h("span", { cls: "gtag" }, "group"),
      h("button", { cls: "tbtn", title: "Group automation, in the Edit window", onclick: () => { d("window.edit", {}, "fader dock"); d("demo.automation_editor", { track: f.id }, "fader dock"); } }, "Auto")),
    h("div", { cls: "gfrow" }, fader), readout);
}
// A group's strip follows its last member shown.
function dockStrips() {
  const keys = panelKeys(), shown = keys.map((k) => (k[0] === "t" ? byId(+k.slice(2)) : null));
  return keys.flatMap((key, i) => {
    const f = shown[i] && groupOf(shown[i]);
    return f && f.link.mix && !shown.slice(i + 1).some((x) => x?.folder === f.id) ? [dockStrip(key), groupStrip(f)] : [dockStrip(key)];
  });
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
  el.replaceChildren(h("div", { cls: "gsplit", title: "Drag to resize the faders, double-click to reset", onmousedown: dockSplit }),
    h("div", { cls: "gdock-head" }, h("b", {}, "Faders"), h("span", {}, G.panel ? "your selection · drag any ◢ here" : "all track faders · drag any ◢ here"),
      G.panel ? h("button", { cls: "tbtn", title: "Back to every track fader", onclick: () => { G.panel = null; render(); } }, "All track faders") : null),
    h("div", { cls: "gstrips" }, ...dockStrips()));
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

// ---------------- meters: nodes, dock and cables follow the signal ----------------
const sendGain = (t, send) => (send.mute ? 0 : 10 ** (send.db / 40) / (send.pre_fader ? Math.max(0.05, Math.min(1.3, 10 ** (t.mixer.volume / 40))) : 1));
function signal(t, levels) {
  if (levels.has(t.id)) return levels.get(t.id);
  levels.set(t.id, 0);
  let level;
  if (t.kind === "Aux" || t.kind === "Master") {
    let sum = 0;
    for (const x of mixTracks()) {
      if (x === t) continue;
      if (t.kind === "Master" ? toMain(x) : parentOf(x) === t) sum += signal(x, levels) ** 2;
      for (const s of sendsOf(x)) if (s.bus === t) sum += (signal(x, levels) * sendGain(x, s.send)) ** 2;
    }
    level = t.mixer.mute ? 0 : Math.sqrt(sum) * 0.72 * Math.min(1.3, 10 ** (t.mixer.volume / 40));
  } else level = trackLevel(t, S.transport.playhead);
  // A keyed compressor ducks the track while its source sounds.
  for (const b of Core.chainOf(t)) if (b.key && b.plugin === "Comp" && !b.bypass && byId(b.key)) level *= 1 - 0.65 * Math.min(1, signal(byId(b.key), levels));
  levels.set(t.id, level);
  return level;
}
const baseMeters = drawMeters;
drawMeters = function () {
  baseMeters();
  if (V.window !== "mix") return;
  const levels = new Map(), live = S.transport.playing || SCRUB;
  mixTracks().forEach((t) => signal(t, levels));
  document.querySelectorAll("[data-g]").forEach((m) => {
    const key = m.className + m.dataset.g, shown = live ? Math.max(levels.get(+m.dataset.g) || 0, (HELD.get(key) || 0) * 0.88) : 0;
    HELD.set(key, shown);
    m.firstChild.style[m.classList.contains("gmeter") ? "width" : "height"] = Math.min(1, shown) * 100 + "%";
  });
  // Gain reduction on keyed chips; follower envelopes and the values they move.
  document.querySelectorAll("[data-gr]").forEach((x) => { x.style.height = (live ? Math.min(1, levels.get(+x.dataset.gr) || 0) * 100 : 0) + "%"; });
  for (const { f } of followers()) {
    const on = live && !f.off, to = on ? Math.min(1, levels.get(f.source) || 0) : 0, now = ENV.get(f.id) || 0, [a, r] = SPEEDS[f.speed];
    ENV.set(f.id, on ? now + (to - now) * (to > now ? a : r) : 0);
    const m = $(`[data-env="${f.id}"]`);
    if (m) m.firstChild.style.width = ENV.get(f.id) * 100 + "%";
  }
  document.querySelectorAll("[data-val]").forEach((x) => {
    const moved = x.dataset.val.split(",").reduce((n, l) => { const [id, amount] = l.split(":").map(Number); return n + amount * (ENV.get(id) || 0); }, 0);
    x.textContent = moved ? (+x.dataset.base + moved).toFixed(1) : x.dataset.base;
  });
  document.querySelectorAll("#gwires :is(.gkey, .gctl)").forEach((p) => p.classList.toggle("flow", live && (levels.get(+p.dataset.a) || 0) > 0.02));
  document.querySelectorAll("#gwires .gwire:not(.rubber)").forEach((p) => {
    const t = byId(+p.dataset.src), send = p.dataset.send === undefined ? null : t.mixer.sends[+p.dataset.send];
    const v = live ? (levels.get(t.id) || 0) * (send ? sendGain(t, send) : 1) : 0;
    // Grey and still when silent; flowing, brighter green with level, red when clipping.
    p.classList.toggle("flow", v > 0.01);
    p.style.stroke = v <= 0.01 ? "" : v > 1 ? "#ff4d4d" : `hsl(140 ${40 + 50 * v}% ${30 + 40 * v}%)`;
  });
};

// ---------------- demo content ----------------
// The demo session is too small to show what a graph is for: grow it into a small song with
// nested buses and effect returns. Not an undo step. Opinionated layout only.
(() => {
  const undo = S.undo.length, tracks = S.session.tracks, named = (n) => tracks.find((t) => t.name === n);
  if (!named("Kick") || !named("Verb")) return;
  const bar = Core.samplesPerBar();
  let id = Math.max(...tracks.flatMap((t) => [t.id, ...t.clips.map((c) => c.id)]));
  const chain = (name, plugins, set = {}) => {
    const m = named(name).mixer;
    m.inserts = Array.from({ length: 5 }, (_, i) => plugins[i] ?? null);
    Object.assign(m, set);
    delete named(name).chain;
  };
  const add = (name, before, kind, color, spans) => {
    const t = { id: ++id, name, kind, format: "Mono", color, view: kind === "Aux" ? "volume" : "waveform", height: "Medium",
      clips: spans.map(([from, to]) => ({ id: ++id, name, start: Math.round(from * bar), length: Math.round((to - from) * bar), kind: "Audio" })),
      mixer: { volume: 0, pan: [0], mute: false, solo: false, input: kind === "Aux" ? name : "In 1", output: MAIN_OUT, automation: "Read", inserts: Array(5).fill(null), sends: Array(5).fill(null) } };
    tracks.splice(tracks.indexOf(named(before)), 0, t);
    return t;
  };
  const drum = [222, 150, 72], gtr = [190, 110, 60], vox = [200, 90, 140], fx = [110, 130, 150];
  add("Toms", "Bass", "Audio", drum, [[8, 9], [12, 13], [20, 21]]);
  add("Overheads", "Bass", "Audio", drum, [[0, 24]]);
  add("Gtr L", "Verb", "Audio", gtr, [[4, 12], [12, 20]]);
  add("Gtr R", "Verb", "Audio", gtr, [[4, 12], [12, 20]]);
  add("Vox", "Verb", "Audio", vox, [[4, 11], [12, 19]]);
  add("Double", "Verb", "Audio", vox, [[12, 19]]);
  add("Harm Hi", "Verb", "Audio", vox, [[12, 19]]);
  add("Harm Lo", "Verb", "Audio", vox, [[12, 19]]);
  add("Delay", "Master 1", "Aux", fx, []);
  add("Smash", "Master 1", "Aux", fx, []);
  chain("Kick", ["EQ7", "Comp"]);
  chain("Snare", ["Gate", "EQ7", "Comp"], { volume: -4 });
  chain("Hats", ["EQ7"]);
  chain("Toms", ["Gate", "EQ7"], { volume: -7, pan: [0.25] });
  chain("Overheads", ["EQ7"], { volume: -11 });
  chain("Gtr L", ["Amp", "EQ7"], { volume: -9, pan: [-0.8] });
  chain("Gtr R", ["Amp", "EQ7"], { volume: -9, pan: [0.8] });
  chain("Vox", ["EQ7", "DeEsser", "Comp"], { volume: -3 });
  chain("Double", ["EQ7", "Comp"], { volume: -12 });
  chain("Harm Hi", ["EQ7"], { volume: -14, pan: [-0.5] });
  chain("Harm Lo", ["EQ7"], { volume: -14, pan: [0.5] });
  chain("Delay", ["Delay", "EQ7"], { volume: -6 });
  chain("Smash", ["Comp", "Saturator"], { volume: -10 });
  const bus = (name, members, plugins, volume = 0) => {
    Core.dispatch("mix.group_to_bus", { tracks: members, name }, "demo setup");
    chain(name, plugins, { volume });
  };
  bus("Drums", ["Kick", "Snare", "Hats", "Toms", "Overheads"], ["Comp", "Saturator"], -1);
  bus("Guitars", ["Gtr L", "Gtr R"], ["EQ7", "Comp"], -2);
  bus("Synths", ["Pad", "Keys", "Lead"], ["EQ7"], -3);
  bus("BVs", ["Harm Hi", "Harm Lo"], ["EQ7", "Comp"]);
  bus("Vocals", ["Vox", "Double", "BVs"], ["Comp", "EQ7"]);
  [["Snare", "Verb", -14], ["Toms", "Verb", -16], ["Keys", "Verb", -18], ["Lead", "Verb", -12], ["Lead", "Delay", -16],
    ["Vox", "Verb", -13], ["Vox", "Delay", -15], ["BVs", "Verb", -10], ["Gtr R", "Delay", -20], ["Drums", "Smash", -9], ["Bass", "Smash", -18]]
    .forEach(([from, to, db]) => Core.dispatch("mix.send", { track: named(from).id, bus: named(to).id, level_db: db }, "demo setup"));
  // Groups are the Edit window's folders: linked controls, no sound.
  [["Kit", ["Kick", "Snare", "Hats", "Toms", "Overheads"]], ["Gtr pair", ["Gtr L", "Gtr R"]], ["Harmonies", ["Harm Hi", "Harm Lo"]]]
    .forEach(([name, list]) => Core.dispatch("track.move_to_new_folder", { tracks: list.map((n) => named(n)?.id ?? S.session.tracks.find((t) => t.name === n).id), name }, "demo setup"));
  // A sidechain and a follower: the kick ducks the bass; the voice clears room in the guitars and synths.
  const block = (name, plugin) => Core.chainOf(named2(name)).find((b) => b.plugin === plugin)?.id;
  const named2 = (n) => S.session.tracks.find((t) => t.name === n);
  Core.dispatch("mix.sidechain", { track: named2("Bass").id, block: block("Bass", "Comp"), source: named2("Kick").id }, "demo setup");
  ["Guitars", "Synths"].forEach((n) => Core.dispatch("mod.connect", { source: named2("Vox").id, track: named2(n).id, block: block(n, "EQ7"), param: "3 kHz gain", amount: -6 }, "demo setup"));
  S.undo.length = undo;
  S.edit.selectedTracks = new Set(); // so that the dock opens with every fader
})();
render();
