// SoundCraft Opinionated: the Mix window is a node graph (where sound goes and what happens to
// it) plus a fader dock (how loud). Loaded after ui.js, whose renderMix, renderBottom,
// renderTabs and drawMeters it replaces.

const G = { pos: {}, zoom: 1, pan: { x: 24, y: 44 }, fit: true }; // UI state: not in the session, not undoable
const PLUGS = ["EQ7", "Comp", "Gate", "DeEsser", "Reverb", "Delay", "Saturator", "Limiter"];
const MAIN_OUT = "Out 1-2";

const mixTracks = () => S.session.tracks.filter((t) => !t.hidden && t.kind !== "Folder");
const byId = (id) => S.session.tracks.find((t) => t.id === id);
const master = () => mixTracks().find((t) => t.kind === "Master");
const busNamed = (name) => mixTracks().find((t) => t.kind === "Aux" && t.mixer.input === name);
const parentOf = (t) => (t.kind === "Master" || t.mixer.output === MAIN_OUT ? null : busNamed(t.mixer.output));
const membersOf = (bus) => mixTracks().filter((t) => parentOf(t) === bus);
// The node a track is drawn in: itself, or the outermost bus box around it.
const topOf = (t) => (parentOf(t) ? topOf(parentOf(t)) : t);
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
  const tops = byRow(mixTracks().filter((t) => !parentOf(t)));
  world.append(...tops.map(box), wires);
  const tbtnG = (label, title, run) => h("button", { cls: "tbtn", title, onmousedown: (e) => e.stopPropagation(), onclick: run }, label);
  el.replaceChildren(world, h("div", { cls: "gbar" },
    tbtnG("Bus from selection", "Put the selected tracks in a new bus (G)", () => groupSelection("mix graph button")),
    tbtnG("Tidy", "Place every node automatically again (T)", () => d("demo.graph_tidy", {}, "mix graph button")),
    h("span", { cls: "ghint" }, "Drag empty space to move, Shift-drag to select · drag a track onto a bus · ● output, ◆ send · wheel pans, Ctrl+wheel zooms")));
  layout(world, tops);
  placeWorld();
  drawWires();
  // After the dock has taken its height: show the whole graph.
  if (G.fit) requestAnimationFrame(() => { if (G.fit && V.window === "mix") { G.fit = false; fitGraph(); } });
};
function fitGraph() {
  const nodes = [...document.querySelectorAll("#gworld > .gnode, #gworld > .gbox")];
  if (!nodes.length) return;
  const w = Math.max(...nodes.map((n) => n.offsetLeft + n.offsetWidth)), t = Math.min(...nodes.map((n) => n.offsetTop)), b = Math.max(...nodes.map((n) => n.offsetTop + n.offsetHeight));
  const el = $("#center");
  G.zoom = Math.max(0.6, Math.min(1.2, (el.clientWidth - 48) / w, (el.clientHeight - 56) / (b - t)));
  G.pan = { x: 24, y: 44 - t * G.zoom };
  placeWorld();
}

// A bus with members is a box around them, its own strip at the right; anything else is a node.
function box(t) {
  const inside = t.kind === "Aux" ? membersOf(t) : [];
  if (!inside.length) return node(t);
  return h("div", { cls: "gbox", "data-id": t.id, "data-drop": t.id, style: { borderColor: hex(t) } },
    h("div", { cls: "gbox-title", onmousedown: (e) => nodeDown(e, t) }, t.name),
    h("div", { cls: "gbox-body" }, h("div", { cls: "gbox-in" }, ...inside.map(box)), node(t, true)));
}

function node(t, own) {
  const bus = t.kind === "Aux" || t.kind === "Master";
  const chip = (b) => h("span", { cls: "gchip " + b.type + (b.bypass ? " off" : ""), "data-block": b.id, title: "Drag to reorder or move to another track · double-click: open · right-click: more",
    onmousedown: (e) => chipDown(e, t, b), oncontextmenu: (e) => chipMenu(e, t, b) }, b.name);
  const port = (cls, title, down) => h("span", { cls, title, onmousedown: down });
  return h("div", { cls: "gnode" + (bus ? " bus" : "") + (own ? " own" : "") + (selected(t) ? " sel" : "") + (t.mixer.mute ? " muted" : ""), "data-node": t.id,
    "data-id": own ? null : t.id, "data-drop": bus ? t.id : null, onmousedown: (e) => nodeDown(e, t) },
    h("div", { cls: "ghead", style: { borderColor: hex(t) } }, h("span", { cls: "gname" }, t.name), t.mixer.solo ? h("b", { cls: "gsolo" }, "S") : null, t.mixer.mute ? h("b", { cls: "gmute" }, "M") : null,
      h("span", { cls: "gmeter", "data-g": t.id }, h("i"))),
    h("div", { cls: "gchain" }, ...Core.chainOf(t).map(chip),
      h("span", { cls: "gadd", title: "Add a block", onmousedown: (e) => e.stopPropagation(), onclick: (e) => addMenu(e, t) }, "+")),
    t.kind === "Master" ? null : port("gout", "Output: drag to a bus or to the Master. Drop on empty space: Master", (e) => wireDown(e, t, "out")),
    t.kind === "Master" ? null : port("gsend", "Send: drag to a bus", (e) => wireDown(e, t, "send")));
}

// Columns by signal depth: tracks and buses, then effect returns, then the Master. A node that
// was dragged stays where it was put.
function layout(world, tops) {
  const m = master(), cols = [tops.filter((t) => t !== m && !isReturn(t)), tops.filter((t) => t !== m && isReturn(t)), m ? [m] : []];
  const el = (t) => world.querySelector(`:scope > [data-id="${t.id}"]`);
  let x = 0, tall = 0;
  cols.forEach((col, i) => {
    let y = 0, wide = 0;
    for (const t of col) {
      const n = el(t);
      if (i === 2) y = Math.max(0, tall / 2 - n.offsetHeight / 2);
      const p = G.pos[t.id] || { x, y };
      n.style.left = p.x + "px"; n.style.top = p.y + "px";
      wide = Math.max(wide, n.offsetWidth);
      y += n.offsetHeight + 12;
    }
    tall = Math.max(tall, y);
    if (col.length) x += wide + 120;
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
const dropEl = (t) => $(`#gworld .gbox[data-drop="${t.id}"]`) || $(`#gworld .gnode[data-node="${t.id}"]`);
// Output cables join top-level nodes only: inside a box, being there is the routing.
function drawWires() {
  const svg = $("#gwires");
  if (!svg) return;
  svg.replaceChildren();
  const m = master();
  for (const t of mixTracks()) {
    if (t !== m && !parentOf(t) && m) {
      path(anchor(dropEl(t), "right"), anchor(dropEl(m), "left"), { class: "gwire", "data-src": t.id, "stroke-width": width(t.mixer.volume) });
    }
    for (const { slot, send, bus } of sendsOf(t)) {
      const hot = selected(t) || selected(bus);
      const p = path(anchor($(`#gworld .gnode[data-node="${t.id}"] .gsend`), "right"), anchor(dropEl(bus), "left"),
        { class: "gwire send" + (hot ? " hot" : ""), "data-src": t.id, "data-send": slot, "stroke-width": width(send.db) });
      p.addEventListener("contextmenu", (e) => sendMenu(e, t, slot, bus));
      p.addEventListener("mousedown", (e) => e.stopPropagation());
      const title = document.createElementNS("http://www.w3.org/2000/svg", "title");
      title.textContent = `${t.name} → ${bus.name} ${dbText(send.db)} dB · right-click: level, remove`;
      p.append(title);
    }
  }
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
// Drag a node or a box: onto a bus routes it there; out of its box takes it back to the Master.
// Elsewhere it only moves.
function nodeDown(e, t) {
  if (e.button !== 0) return;
  e.stopPropagation(); closeMenus();
  const add = e.shiftKey || e.ctrlKey || e.metaKey;
  if (add) return select(selected(t) ? [...S.edit.selectedTracks].filter((id) => id !== t.id) : [...S.edit.selectedTracks, t.id]);
  const keep = selected(t);
  if (!keep) select([t.id]);
  // Selecting re-renders: look the elements up again.
  const ids = (keep ? [...S.edit.selectedTracks] : [t.id]).filter((id) => byId(id)?.kind !== "Folder");
  const moving = ids.map((id) => ({ id, el: $(`#gworld [data-id="${id}"]`) })).filter((x) => x.el && !ids.some((o) => o !== x.id && x.el.closest(`[data-id="${o}"]`)));
  const start = moving.map((x) => toWorld(x.el.getBoundingClientRect().left, x.el.getBoundingClientRect().top));
  let target = null, last = e;
  follow(e, (dx, dy, ev) => {
    last = ev;
    moving.forEach((x) => { x.el.style.transform = `translate(${dx / G.zoom}px, ${dy / G.zoom}px)`; x.el.classList.add("dragging"); });
    drawWires();
    if (S.transport.playing) drawMeters();
    target = t.kind === "Master" ? null : dropAt(ev, moving.map((x) => x.id));
    highlight(target);
    if (target) showPos(ev, "→ " + target.name, "Release to route"); else hidePos();
  }, (ok, moved) => {
    hidePos();
    if (!moved) { if (keep && ids.length > 1) select([t.id]); return; }
    if (!ok) return render();
    const dx = (last.clientX - e.clientX) / G.zoom, dy = (last.clientY - e.clientY) / G.zoom;
    const pin = (list) => list.forEach((x) => { const i = moving.indexOf(x); G.pos[x.id] = { x: start[i].x + dx, y: start[i].y + dy }; });
    if (target) {
      const tracks = moving.map((x) => x.id).filter((id) => parentOf(byId(id)) !== target && !(target.kind === "Master" && !parentOf(byId(id))));
      moving.forEach((x) => delete G.pos[x.id]);
      if (tracks.length) return d("track.output", { tracks, output: target.kind === "Master" ? "main" : target.id }, "mix graph drag");
      return render();
    }
    // Released outside its box: out of the bus.
    const leaving = moving.filter((x) => {
      const p = parentOf(byId(x.id));
      if (!p) return false;
      const r = dropEl(p).getBoundingClientRect();
      return last.clientX < r.left || last.clientX > r.right || last.clientY < r.top || last.clientY > r.bottom;
    });
    pin(moving.filter((x) => leaving.includes(x) || !parentOf(byId(x.id))));
    if (leaving.length) return d("track.output", { tracks: leaving.map((x) => x.id), output: "main" }, "mix graph drag");
    render();
  });
}
// Drag from a port: "out" sets the output, "send" adds a send.
function wireDown(e, t, kind) {
  if (e.button !== 0) return;
  e.stopPropagation(); e.preventDefault(); closeMenus();
  const from = anchor(e.currentTarget, "right");
  let target = null, wire = null, over = false;
  follow(e, (dx, dy, ev) => {
    target = dropAt(ev, [t.id]);
    if (kind === "send" && target?.kind === "Master") target = null;
    over = !!ev.target.closest?.("#center");
    wire?.remove();
    wire = path(from, toWorld(ev.clientX, ev.clientY), { class: "gwire rubber", "stroke-width": 2 });
    highlight(target);
    showPos(ev, target ? `${kind === "send" ? "Send" : "Output"} → ${target.name}` : kind === "send" ? "Drop on a bus" : "→ Master", "Escape cancels");
  }, (ok, moved) => {
    hidePos(); wire?.remove(); highlight(null);
    if (!ok || !moved) return;
    if (kind === "send") { if (target) d("mix.send", { track: t.id, bus: target.id }, "mix graph drag"); return; }
    if (!target && !over) return;
    d("track.output", { tracks: [t.id], output: !target || target.kind === "Master" ? "main" : target.id }, "mix graph drag");
  });
}
// Drag a plug-in within its chain or into another one.
function chipDown(e, t, b) {
  if (e.button !== 0) return;
  e.stopPropagation(); closeMenus();
  if (e.detail === 2) return b.type === "plugin" ? d("demo.plugin_window", { track: t.name, plugin: b.plugin }, "mix graph") : null;
  const el = e.currentTarget, mark = h("span", { cls: "gmark" });
  let to = null;
  follow(e, (dx, dy, ev) => {
    el.classList.add("dragging");
    mark.remove(); to = null;
    const over = document.elementFromPoint(ev.clientX, ev.clientY)?.closest("#gworld .gnode");
    if (!over) return hidePos();
    const chain = over.querySelector(".gchain"), chips = [...chain.querySelectorAll(".gchip")];
    const next = chips.find((c) => { const r = c.getBoundingClientRect(); return ev.clientX < r.left + r.width / 2; });
    chain.insertBefore(mark, next || chain.querySelector(".gadd"));
    to = { track: +over.dataset.node, index: next ? chips.indexOf(next) : chips.length };
    showPos(ev, `${b.name} → ${byId(to.track).name}`, "Escape cancels");
  }, (ok, moved) => {
    hidePos(); mark.remove(); el.classList.remove("dragging");
    if (!ok || !moved || !to) return;
    if (to.track !== t.id) return d("chain.transfer", { from: t.id, block: b.id, track: to.track, index: to.index }, "mix graph drag");
    const i = t.chain.findIndex((x) => x.id === b.id), at = to.index > i ? to.index - 1 : to.index;
    if (at !== i) d("chain.move", { track: t.id, block: b.id, to: at }, "mix graph drag");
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
  popup([run(b.bypass ? "Enable" : "Bypass", "chain.set", { bypass: !b.bypass }), run("Duplicate", "chain.duplicate"), run("Remove", "chain.remove")], e.clientX, e.clientY, 0);
}
function sendMenu(e, t, slot, bus) {
  e.preventDefault(); e.stopPropagation(); closeMenus(); openMenu = "dropdown";
  popup([...[0, -6, -12, -18, -24].map((db) => ({ label: `Send to ${bus.name}: ${db} dB`, on: t.mixer.sends[slot].db === db, run: () => d("mix.send_level", { track: t.id, slot, db }, "send menu") })),
    { label: "Remove send", on: false, run: () => d("mix.send_remove", { track: t.id, slot }, "send menu") }], e.clientX, e.clientY, 0);
}
function groupSelection(src) {
  const tracks = [...S.edit.selectedTracks].filter((id) => !["Master", "Folder", undefined].includes(byId(id)?.kind));
  if (!tracks.length) return;
  // A bus box and its members both selected: group the box only.
  const outer = tracks.filter((id) => { for (let p = parentOf(byId(id)); p; p = parentOf(p)) if (tracks.includes(p.id)) return false; return true; });
  outer.forEach((id) => delete G.pos[id]);
  d("mix.group_to_bus", { tracks: outer }, src);
}
Core.registerUi({ "demo.graph_tidy": () => { G.pos = {}; G.fit = true; return {}; } });
addEventListener("keydown", (e) => {
  if (V.window !== "mix" || e.ctrlKey || e.metaKey || e.altKey || /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) return;
  const k = e.key.toLowerCase();
  if (k === "g") { e.preventDefault(); groupSelection("key G"); }
  if (k === "t") { e.preventDefault(); d("demo.graph_tidy", {}, "key T"); }
});

// ---------------- fader dock ----------------
// The selected tracks (a bus brings its members), or everything. The Master is always last.
function dockTracks() {
  const m = master(), picked = new Set();
  const take = (t) => { byRow(membersOf(t)).forEach(take); picked.add(t); };
  byRow(mixTracks().filter((t) => selected(t) && t !== m)).forEach(take);
  if (!picked.size) byRow(mixTracks().filter((t) => t !== m && !parentOf(t))).forEach(take);
  return [...picked, m].filter(Boolean);
}
const POS = (db) => ((db + 90) / 102) ** 2.3; // fader taper: 0 dB at 75 % of the travel
const DB = (pos) => Math.max(-90, Math.min(12, pos ** (1 / 2.3) * 102 - 90));
const MASTER_ONLY = (t) => t.kind === "Master";
function dockStrip(t) {
  const m = t.mixer, db = Math.max(-90, m.volume);
  const knob = h("span", { cls: "gknob", style: { bottom: POS(db) * 100 + "%" } }), readout = h("span", { cls: "gdb" }, dbText(db));
  const set = (v) => d("mix.volume", { tracks: [t.id], db: +v.toFixed(1) }, "fader dock");
  const fader = h("div", { cls: "gfader", title: "Drag (Ctrl: fine) · double-click: 0 dB · wheel: 0.5 dB", onmousedown: (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    if (e.detail === 2) return set(0);
    const travel = e.currentTarget.clientHeight, from = POS(db);
    let to = db;
    follow(e, (dx, dy) => {
      to = DB(Math.max(0, Math.min(1, from - dy / travel * (FREE ? 0.25 : 1))));
      knob.style.bottom = POS(to) * 100 + "%"; readout.textContent = dbText(to);
      document.querySelectorAll(`#gwires .gwire:not(.send)[data-src="${t.id}"]`).forEach((p) => p.setAttribute("stroke-width", width(to)));
    }, (ok, moved) => { if (!moved) return; if (ok) set(to); else render(); });
  }, onwheel: (e) => { e.preventDefault(); set(Math.max(-90, db + (e.deltaY < 0 ? 0.5 : -0.5))); } },
    h("span", { cls: "gzero", style: { bottom: POS(0) * 100 + "%" } }), knob);
  const btn = (cls, text, on, click) => h("span", { cls: `hb ${cls}${on ? " on" : ""}`, onclick: click }, text);
  const range = (min, max, value, title, commit) => h("input", { type: "range", min, max, step: max > 1 ? 1 : 0.05, value, title, onchange: (e) => commit(+e.target.value) });
  return h("div", { cls: "gstrip" + (selected(t) ? " sel" : "") + (MASTER_ONLY(t) ? " master-strip" : "") },
    h("div", { cls: "gsname", style: { borderColor: hex(t) }, title: t.name, onclick: (e) => select([t.id], e.shiftKey || e.ctrlKey) }, t.name),
    h("div", { cls: "btns" }, btn("solo", "S", m.solo, (e) => soloClick(e, [t.id], "fader dock")), btn("mute", "M", m.mute, () => d("mix.mute", { tracks: [t.id] }, "fader dock"))),
    h("div", { cls: "gtop" }, ...m.pan.map((value, index) => range(-1, 1, value, m.pan.length > 1 ? `Pan ${index ? "right" : "left"} channel` : "Pan", (pan) => d("mix.pan", { tracks: [t.id], pan, index }, "fader dock"))),
    ...sendsOf(t).map(({ slot, send, bus }) => h("label", { cls: "gsendrow" }, h("span", {}, `→${bus.name} ${Math.round(send.db)}`),
      range(-60, 12, send.db, `Send to ${bus.name} (dB)`, (v) => d("mix.send_level", { track: t.id, slot, db: v }, "fader dock"))))),
    h("div", { cls: "gfrow" }, fader, h("span", { cls: "gvmeter", "data-g": t.id }, h("i"))),
    readout);
}
const baseBottom = renderBottom;
renderBottom = function () {
  const el = $("#bottom");
  if (V.window !== "mix") { el.classList.remove("gdock"); return baseBottom(); }
  el.className = "bottom gdock";
  el.style.height = "";
  const tracks = dockTracks(), all = !mixTracks().some((t) => selected(t) && t.kind !== "Master");
  el.replaceChildren(h("div", { cls: "gdock-head" }, h("b", {}, "Faders"), h("span", {}, all ? "all tracks · select nodes to narrow" : "selection")),
    h("div", { cls: "gstrips" }, ...tracks.map(dockStrip)));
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
function signal(t, levels) {
  if (levels.has(t.id)) return levels.get(t.id);
  levels.set(t.id, 0);
  let level;
  if (t.kind === "Aux" || t.kind === "Master") {
    let sum = 0;
    for (const x of mixTracks()) {
      if (x === t) continue;
      if (t.kind === "Master" ? x.kind !== "Master" && !parentOf(x) : parentOf(x) === t) sum += signal(x, levels) ** 2;
      for (const s of sendsOf(x)) if (s.bus === t) sum += (signal(x, levels) * 10 ** (s.send.db / 40)) ** 2;
    }
    level = t.mixer.mute ? 0 : Math.sqrt(sum) * 0.72 * Math.min(1.3, 10 ** (t.mixer.volume / 40));
  } else level = trackLevel(t, S.transport.playhead);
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
  document.querySelectorAll("#gwires .gwire:not(.rubber)").forEach((p) => {
    const t = byId(+p.dataset.src), send = p.dataset.send === undefined ? null : t.mixer.sends[+p.dataset.send];
    const v = live ? (levels.get(t.id) || 0) * (send ? 10 ** (send.db / 40) : 1) : 0;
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
  S.undo.length = undo;
  S.edit.selectedTracks = new Set(); // so that the dock opens with every fader
})();
render();
