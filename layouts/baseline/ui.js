// UI layer: renders Core.state plus its own view state, and turns every click or key into
// Core.dispatch(id, params, source). Nothing here makes sound.
"use strict";

const $ = (s, r = document) => r.querySelector(s);
const h = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k === "style" && typeof v === "object") Object.assign(e.style, v);
    else if (v !== false && v != null) e.setAttribute(k === "cls" ? "class" : k, v === true ? "" : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(c));
  return e;
};
const d = (id, p = {}, src = "click") => Core.dispatch(id, p, src);
const S = Core.state;
const rgb = (c, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
const HEIGHTS = { Micro: 26, Mini: 44, Small: 64, Medium: 96, Large: 140, Jumbo: 200 };

// ---- UI-only state (layout, not session) ----
const V = { window: "edit", left: true, right: true, bottom: "midi", floats: [], dialog: null, filter: "", debug: true, scrollX: 0 };

const sc = (s) => s && s.replace(/Cmd/g, "Ctrl");
const stub = (title, id) => { V.dialog = { title, id }; return { dialog: title }; };
const float = (kind, title) => {
  V.floats = V.floats.filter((f) => f.kind !== kind);
  V.floats.push({ kind, title, x: 40 + V.floats.length * 30, y: 60 + V.floats.length * 30 });
  return { opened: kind };
};
Core.registerUi({
  "window.mix": () => { V.window = "mix"; return { window: "mix" }; },
  "window.edit": () => { V.window = "edit"; return { window: "edit" }; },
  "window.toggle_mix_edit": () => { V.window = V.window === "edit" ? "mix" : "edit"; return { window: V.window }; },
  "window.midi_editor": () => tab("midi"),
  "window.memory_locations": () => tab("memory"),
  "window.undo_history": () => tab("history"),
  "window.clip_list": () => { V.right = !V.right; return { open: V.right }; },
  "window.track_list": () => { V.left = !V.left; return { open: V.left }; },
  "window.system_usage": () => float("usage", "System Usage"),
  "window.big_counter": () => float("counter", "Big Counter"),
  "window.about": () => stub("About SoundCraft", "window.about"),
  "window.close": () => { V.floats.pop(); return {}; },
  "window.hide_floating": () => { V.floats = []; return {}; },
  "ui.dock.reset": () => { V.left = V.right = true; V.bottom = "midi"; return {}; },
  "demo.dock.toggle": ({ side }) => { V[side] = !V[side]; return { [side]: V[side] }; },
  "demo.clip_filter": ({ text }) => { V.filter = text; return { text }; },
  "demo.debug.toggle": () => { V.debug = !V.debug; return { open: V.debug }; },
  "demo.plugin_window": ({ track, slot, plugin }) => (plugin ? float("plugin", `${track} · ${plugin}`) : stub(`Insert ${"ABCDE"[slot]} on ${track}: plug-in menu`, "demo.plugin_window")),
  "demo.stub": ({ title }) => stub(title, "demo.stub"),
});
function tab(t) { V.bottom = V.bottom === t ? null : t; return { bottom: V.bottom }; }

// ---------------- menu bar ----------------
let openMenu = null;
function checked(id) {
  return ({ "window.edit": V.window === "edit", "window.mix": V.window === "mix", "window.clip_list": V.right,
    "window.midi_editor": V.bottom === "midi", "window.memory_locations": V.bottom === "memory", "window.undo_history": V.bottom === "history",
    "window.track_list": V.left, "options.loop_playback": S.transport.loop, "options.countoff": S.transport.countoff, "edit.snap_to_grid": S.edit.gridOn })[id];
}
const APP_MENU = { label: "SoundCraft", items: [
  { label: "About SoundCraft", id: "window.about" }, { label: "Check for Updates…", id: "app.checkForUpdates" },
  { label: "Preferences...", id: "setup.preferences" }, { label: "Quit", id: "app.quit", shortcut: "Cmd+Q" }] };
function renderMenubar() {
  const bar = $("#menubar");
  bar.replaceChildren(...[APP_MENU, ...SC_MENUS].map((m) => {
    const t = h("span", { cls: "menu-title" + (openMenu === m.label ? " open" : "") }, m.label);
    t.onmousedown = (e) => { e.stopPropagation(); openMenu === m.label ? closeMenus() : showMenu(m, t); };
    t.onmouseenter = () => { if (openMenu && openMenu !== m.label) showMenu(m, t); };
    return t;
  }), h("span", { cls: "title" }, `${S.session.name}  —  ${V.window === "edit" ? "Edit" : "Mix"}`));
}
function closeMenus() { document.querySelectorAll(".menu-pop").forEach((p) => p.remove()); openMenu = null; renderMenubar(); }
function showMenu(m, anchor) {
  closeMenus();
  openMenu = m.label;
  renderMenubar();
  const r = [...document.querySelectorAll(".menu-title")].find((x) => x.textContent === m.label).getBoundingClientRect();
  popup(m.items, r.left, r.bottom, 0);
}
function popup(items, x, y, depth) {
  document.querySelectorAll(".menu-pop").forEach((p) => { if (+p.dataset.depth >= depth) p.remove(); });
  const pop = h("div", { cls: "menu-pop", "data-depth": depth });
  for (const it of items) {
    const sub = !!it.items;
    const row = h("div", { cls: "menu-item" + (it.disabled ? " disabled" : "") },
      (it.on ?? checked(it.id)) ? h("span", { cls: "check" }, "✓") : null, it.label,
      sub ? h("span", { cls: "arrow" }, "▸") : it.shortcut ? h("span", { cls: "sc" }, sc(it.shortcut)) : null);
    row.onmouseenter = () => {
      pop.querySelectorAll(".active").forEach((a) => a.classList.remove("active"));
      if (sub) { row.classList.add("active"); const rr = row.getBoundingClientRect(); popup(it.items, rr.right - 2, rr.top - 5, depth + 1); }
      else document.querySelectorAll(".menu-pop").forEach((p) => { if (+p.dataset.depth > depth) p.remove(); });
    };
    row.onmousedown = (e) => e.stopPropagation();
    if (!sub && !it.disabled) row.onclick = () => {
      closeMenus();
      if (it.run) return it.run();
      const r = d(it.id, {}, "menu");
      if (r && r.note === "not mocked in demo" && /(\.\.\.|…)$/.test(it.label)) { V.dialog = { title: it.label.replace(/(\.\.\.|…)$/, ""), id: it.id }; render(); }
    };
    pop.append(row);
  }
  document.body.append(pop);
  pop.style.left = Math.min(x, innerWidth - pop.offsetWidth - 4) + "px";
  pop.style.top = Math.max(0, Math.min(y, innerHeight - pop.offsetHeight - 4)) + "px";
}
document.addEventListener("mousedown", () => { if (openMenu) closeMenus(); });
// A dropdown: list the choices under the clicked control, tick the current one.
function choose(ev, values, current, pick, label = (v) => v) {
  ev.stopPropagation();
  closeMenus();
  openMenu = "dropdown";
  const r = ev.currentTarget.getBoundingClientRect();
  popup(values.map((v) => ({ label: label(v), on: v === current, run: () => pick(v) })), r.left, r.bottom, 0);
}
const GRIDS = ["1/4 note", "1/8 note", "1/16 note", "1/32 note"];
const gridTicks = (g) => "0|0|" + 3840 / +g.split("/")[1].split(" ")[0];
const NUDGES = ["0:00.010", "0:00.100", "0:00.500", "0:01.000", "0:05.000"];

// ---------------- toolbar ----------------
const ICON = {
  zoom: '<circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5 15 15"/>',
  trim: '<path d="M5 2v12h3M11 2v12H8"/>',
  selector: '<path d="M8 2v12M5 2h6M5 14h6"/>',
  grabber: '<path d="M5 9V4.5a1 1 0 0 1 2 0V8m0-4.5a1 1 0 0 1 2 0V8m0-3a1 1 0 0 1 2 0v3m0-1.5a1 1 0 0 1 2 0V10c0 3-2 5-5 5s-4-2-5-4L3 8.5a1 1 0 0 1 2-.5"/>',
  scrubber: '<path d="M3 6h3l4-3v10l-4-3H3z"/><path d="M12 5.5a3.5 3.5 0 0 1 0 5"/>',
  pencil: '<path d="M3 13l1-4 7-7 3 3-7 7z"/>',
  smart: '<path d="M2 3h12M8 3v10M5 13h6"/><path d="M2 8h3"/>',
  loop: '<path d="M4 5h7a3 3 0 0 1 0 6H5a3 3 0 0 1 0-6"/>',
  stop: '<rect x="4" y="4" width="8" height="8"/>',
  play: '<path d="M4 3l9 5-9 5z"/>',
  rec: '<circle cx="8" cy="8" r="5"/>',
  rtz: '<path d="M4 3v10M13 3 6 8l7 5z"/>', rew: '<path d="M8 3 2 8l6 5zM15 3 9 8l6 5z"/>',
  ffw: '<path d="M8 3l6 5-6 5zM1 3l6 5-6 5z"/>', end: '<path d="M12 3v10M3 3l7 5-7 5z"/>',
};
const icon = (n) => { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"); s.setAttribute("viewBox", "0 0 16 16"); s.innerHTML = ICON[n]; return s; };
const tbtn = (content, id, p, on, cls = "", title) => h("button", { cls: `tbtn ${cls}${on ? " on" : ""}`, title: title || id, onclick: () => d(id, p, "toolbar") }, content);
function counterParts() {
  const at = S.transport.playing ? S.transport.playhead : S.edit.selection.start;
  const bb = Core.barsBeats(at);
  const fmt = (s) => { const b = Core.barsBeats(s); return `${b.bar}| ${b.beat}| ${String(b.ticks).padStart(3, "0")}`; };
  const len = S.edit.selection.end - S.edit.selection.start;
  const lb = len / Core.samplesPerBeat();
  return { main: `${bb.bar}| ${bb.beat}| ${String(bb.ticks).padStart(3, "0")}`, sub: Math.round(at), start: fmt(S.edit.selection.start), end: fmt(S.edit.selection.end),
    len: `${Math.floor(lb / 4)}| ${Math.floor(lb % 4)}| ${String(Math.floor((lb % 1) * 960)).padStart(3, "0")}` };
}
function renderToolbar() {
  const e = S.edit, t = S.transport, c = counterParts();
  const mode = (m) => h("button", { cls: "mode-btn" + (e.mode === m ? " on" : ""), onclick: () => d("edit.mode", { mode: m.toLowerCase() }, "toolbar") }, m.toUpperCase());
  const tool = (n, label) => tbtn(icon(n), "edit.tool", { tool: n }, e.tool.toLowerCase() === n, "", label);
  $("#toolbar").replaceChildren(
    h("div", { cls: "tgroup" }, h("div", { cls: "mode-grid" }, mode("Shuffle"), mode("Spot"), mode("Slip"), mode("Grid"))),
    h("div", { cls: "tgroup col" },
      h("div", { cls: "row" }, tbtn("−", "view.zoom_out"), tbtn("∿", "view.zoom_fit", {}, false, "", "Fill window with session"), tbtn("+", "view.zoom_in"), tbtn(icon("zoom"), "view.zoom_to_selection")),
      h("div", { cls: "row" }, ...[1, 2, 3, 4, 5].map((n) => tbtn(String(n), "view.zoom_preset", { preset: n }, false, "small")))),
    h("div", { cls: "tgroup col" },
      h("div", { cls: "row" }, tool("zoom", "Zoomer"), tool("trim", "Trim"), tool("selector", "Selector"), tool("grabber", "Grabber"), tool("scrubber", "Scrubber"), tool("pencil", "Pencil")),
      h("div", { cls: "row" }, tool("smart", "Smart Tool"),
        tbtn("⇥", "options.tab_to_transient", {}, false, "small"), tbtn("⛓", "options.link_timeline_edit", {}, true, "small"),
        tbtn("≡", "options.link_track_edit", {}, false, "small"), tbtn("♪", "options.mirrored_midi", {}, false, "small"),
        tbtn("▸|", "options.insertion_follows_playback", {}, true, "small"), tbtn("a-z", "options.keyboard_focus", {}, true, "small"))),
    h("div", { cls: "lcd", onclick: () => d("view.main_counter", { format: "min_secs" }, "toolbar") },
      h("div", { cls: "big", id: "lcd-main" }, c.main),
      h("div", { cls: "sel" }, h("span", { cls: "lbl" }, "Start"), h("span", { id: "lcd-start" }, c.start), h("span", { cls: "lbl" }, "End"), h("span", {}, c.end), h("span", { cls: "lbl" }, "Length"), h("span", {}, c.len)),
      h("div", { cls: "sub" }, h("span", { cls: "lbl" }, "Sub"), h("span", { id: "lcd-sub" }, `${c.sub} ▾`)),
      h("div", { cls: "saved" }, S.dirty ? "modified · audio on" : "saved · audio on")),
    h("div", { cls: "gridbox" },
      h("span", {}, h("button", { cls: "pill" + (e.gridOn ? "" : " off"), onclick: () => d("edit.snap_to_grid", {}, "toolbar") }, "Grid"), " ♪"),
      h("span", { style: { cursor: "pointer" }, onclick: (ev) => choose(ev, GRIDS, e.grid, (v) => d("view.grid", { value: v }, "toolbar"), (v) => `${v}  (${gridTicks(v)})`) }, gridTicks(e.grid) + " ▾"),
      h("span", { style: { color: "var(--text)", fontFamily: "var(--font)" } }, "Nudge"),
      h("span", { style: { cursor: "pointer" }, onclick: (ev) => choose(ev, NUDGES, e.nudge, (v) => d("view.nudge", { value: v }, "toolbar")) }, e.nudge + " ▾")),
    h("div", { cls: "tgroup col transport" },
      h("div", { cls: "row" }, tbtn(icon("loop"), "options.loop_playback", {}, t.loop), tbtn(icon("stop"), "transport.stop", {}, false, "stop"),
        tbtn(icon("play"), "transport.play", {}, t.playing, "play"), tbtn(icon("rec"), "transport.record", {}, t.recording, "rec")),
      h("div", { cls: "row" }, tbtn(icon("rtz"), "transport.rtz"), tbtn(icon("rew"), "transport.rewind"), tbtn(icon("ffw"), "transport.fast_forward"), tbtn(icon("end"), "transport.go_to_end"))),
    h("div", { cls: "meterbox" },
      h("button", { cls: "pill" + (t.countoff ? "" : " off"), onclick: () => d("options.countoff", {}, "toolbar") }, t.countoff ? "Count On" : "Count Off"), h("span", {}, "2 bars"),
      h("span", { cls: "lbl" }, "Meter"), h("span", {}, S.session.meter.join("/")),
      h("span", { cls: "lbl" }, "Tempo"), h("span", {}, `♩ ${S.session.bpm.toFixed(4)}`)),
    h("div", { cls: "vu" }, h("i"), h("i")));
}

// ---------------- left dock ----------------
function renderLeft() {
  const el = $("#left");
  if (!V.left) { el.replaceChildren(h("div", { cls: "collapse", onclick: () => d("demo.dock.toggle", { side: "left" }) }, "»")); return; }
  el.replaceChildren(
    h("div", { cls: "collapse", onclick: () => d("demo.dock.toggle", { side: "left" }) }, "«"),
    h("div", {}, h("span", { cls: "dock-tab" }, "Tracks and Groups")),
    h("h4", {}, "TRACKS", h("button", { cls: "tbtn", title: "New Tracks…", onclick: () => d("ui.new_tracks_dialog", {}, "tracks list") && stub("New Tracks", "ui.new_tracks_dialog") }, "+")),
    h("div", { cls: "list" }, ...S.session.tracks.map((t) => h("div", {
      cls: "list-row" + (S.edit.selectedTracks.has(t.id) ? " sel" : "") + (t.hidden ? " hidden-track" : ""),
      onclick: () => d("edit.select", { tracks: [t.id] }, "tracks list"),
    }, h("span", { cls: "dot" + (t.hidden ? " off" : ""), title: "Show/hide", onclick: (e) => { e.stopPropagation(); d("track.hide", { tracks: [t.id], hidden: !t.hidden }, "tracks list"); } }),
      h("span", { cls: "chip", style: { background: rgb(t.color) } }), t.name))),
    h("div", { cls: "groups" }, h("h4", {}, "GROUPS"), h("div", { cls: "list-row" }, "<ALL>")));
}

// ---------------- right dock (clip list) ----------------
function renderRight() {
  const el = $("#right");
  if (V.window === "mix") { el.style.display = "none"; return; }
  el.style.display = "";
  if (!V.right) { el.replaceChildren(h("div", { cls: "collapse", onclick: () => d("demo.dock.toggle", { side: "right" }) }, "«")); return; }
  const f = V.filter.toLowerCase();
  const audio = S.session.tracks.filter((t) => t.kind === "Audio");
  const rows = [
    ...audio.map((t) => ({ name: `${t.name} (${t.format === "Stereo" ? 2 : 1}ch)`, src: true, color: [120, 120, 120] })),
    ...S.session.tracks.flatMap((t) => t.clips.map((c) => ({ name: c.name, color: t.color, id: c.id, track: t.id }))),
  ].filter((r) => r.name.toLowerCase().includes(f));
  const search = h("input", { cls: "search", placeholder: "🔍 Find clips", value: V.filter });
  search.oninput = () => d("demo.clip_filter", { text: search.value }, "clip list");
  el.replaceChildren(
    h("div", { cls: "collapse", onclick: () => d("demo.dock.toggle", { side: "right" }) }, "»"),
    h("div", {}, h("span", { cls: "dock-tab" }, "Clips")), h("h4", {}, "CLIPS"), search,
    h("div", { cls: "list" }, ...rows.map((r) => h("div", {
      cls: "list-row" + (r.id && S.edit.selectedClips.has(r.id) ? " sel" : ""), style: r.src ? { fontWeight: 700 } : {},
      onclick: () => r.id && d("edit.select", { tracks: [r.track], clips: [r.id] }, "clip list"),
    }, h("span", { cls: "chip-sq", style: { background: rgb(r.color) } }), r.name))));
  if (document.activeElement?.classList?.contains("search") === false && V.focusSearch) search.focus();
}

// ---------------- edit window ----------------
const X0 = 4;
const sx = (s) => X0 + (s - V.scrollX) / S.view.samplesPerPx;
const xs = (x) => (x - X0) * S.view.samplesPerPx + V.scrollX;
function renderEdit() {
  const el = $("#center");
  el.className = "edit";
  const spBar = Core.samplesPerBar();
  const width = el.clientWidth - 150 || 1000;
  const lastBar = Math.ceil(xs(width) / spBar) + 1;
  const pxBar = spBar / S.view.samplesPerPx;
  const barStep = Math.max(1, 2 ** Math.ceil(Math.log2(55 / pxBar)));
  const secStep = [1, 2, 5, 10, 15, 30, 60].find((s) => (s * Core.SR) / S.view.samplesPerPx > 80) || 60;
  const bars = [], secs = [], grid = [];
  for (let b = 0; b <= lastBar; b++) {
    const x = sx(b * spBar);
    if (b % barStep === 0) bars.push(h("div", { cls: "tick", style: { left: x + "px" } }, String(b + 1)));
    grid.push(h("div", { cls: "gridline" + (b % barStep === 0 ? " bar" : ""), style: { left: x + "px" } }));
  }
  for (let s = 0; s * Core.SR < xs(width); s += secStep) secs.push(h("div", { cls: "tick", style: { left: sx(s * Core.SR) + "px" } }, Core.minSecs(s * Core.SR).replace(/\.000$/, "").replace(/^0:/, s >= 60 ? "1:" : "0:")));
  const sel = S.edit.selection;
  const rulerClick = (e) => { const x = e.offsetX; d("edit.select", { start: Math.round(xs(x)), end: Math.round(xs(x)) }, "ruler"); };
  const lanes = h("div", { cls: "ruler-lanes", onclick: rulerClick },
    h("div", { cls: "ruler-lane" }, ...bars), h("div", { cls: "ruler-lane" }, ...secs),
    h("div", { cls: "ruler-lane" }, h("div", { cls: "lane-fill", style: { background: "var(--tempo-bar)", left: sx(0) + "px" } }, String(S.session.bpm))),
    h("div", { cls: "ruler-lane" }, h("div", { cls: "lane-fill", style: { background: "var(--meter-bar)", left: sx(0) + "px" } }, S.session.meter.join("/"))),
    h("div", { cls: "ruler-lane" }, ...S.session.markers.map((m, i) => h("span", { cls: "marker", style: { left: sx(m.start) + "px" }, title: "Recall memory location",
      onclick: (e) => { e.stopPropagation(); d("markers.recall", { number: i + 1 }, "marker ruler"); } }, m.name))),
    h("div", { cls: "ph-arrow", id: "ph-arrow", style: { left: sx(S.transport.playhead) + "px" } }));
  const rulers = h("div", { cls: "rulers" },
    h("div", { cls: "ruler-labels" }, h("div", { cls: "views" }, h("span", { onclick: () => d("demo.stub", { title: "Ruler views menu" }, "rulers") }, "Views ▾"), h("span", {}, "Bars|Beats")),
      h("div", {}, "Min:Secs"), h("div", {}, "Tempo"), h("div", {}, "Meter"), h("div", {}, "Markers")), lanes);
  const tracks = h("div", { cls: "tracks-scroll", id: "tracks-scroll" }, ...S.session.tracks.filter((t) => !t.hidden).map((t) => trackRow(t, grid)));
  const total = Core.sessionEnd() * 1.3;
  const thumb = h("div", { cls: "thumb", style: { left: 150 + (V.scrollX / total) * width + "px", width: Math.max(30, (xs(width) - V.scrollX) / total * width) + "px" } });
  el.replaceChildren(rulers, tracks, h("div", { cls: "hscroll" }, thumb));
  tracks.scrollTop = V.scrollY || 0;
  tracks.onscroll = () => { V.scrollY = tracks.scrollTop; };
  el.onwheel = (e) => {
    if (e.ctrlKey) { e.preventDefault(); d(e.deltaY < 0 ? "view.zoom_in" : "view.zoom_out", {}, "wheel"); return; }
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) { e.preventDefault(); V.scrollX = Math.max(0, V.scrollX + (e.deltaX || e.deltaY) * S.view.samplesPerPx); render(); }
  };
  drawClips();
}
function headerButtons(t) {
  const m = t.mixer, k = t.kind;
  const hb = (cls, txt, id, on) => h("span", { cls: `hb ${cls}${on ? " on" : ""}`, title: id, onclick: (e) => { e.stopPropagation(); d(id, { tracks: [t.id] }, "track header"); } }, txt);
  const canRec = k === "Audio" || k === "Instrument";
  return h("div", { cls: "btns" }, canRec ? hb("rec", "", "mix.record_arm", m.arm) : h("span", { cls: "hb blank" }), canRec ? hb("inp", "I", "mix.input_monitor", m.inputMon) : h("span", { cls: "hb blank" }),
    hb("solo", "S", "mix.solo", m.solo), hb("mute", "M", "mix.mute", m.mute));
}
const AUTO = ["Off", "Read", "Touch", "Latch", "Write", "Trim"];
const nextAuto = (m) => AUTO[(AUTO.indexOf(m) + 1) % AUTO.length].toLowerCase();
function trackRow(t, grid) {
  const ht = HEIGHTS[t.height] || 96;
  const views = t.kind === "Instrument" ? ["notes", "blocks", "volume"] : t.kind === "Audio" ? ["waveform", "blocks", "volume"] : ["volume", "pan", "mute"];
  const head = h("div", { cls: "track-head", style: { height: ht + "px" } },
    h("div", { cls: "strip", style: { background: rgb(t.color) }, onclick: (ev) => choose(ev, Object.keys(HEIGHTS), t.height, (v) => d("track.height", { tracks: [t.id], height: v.toLowerCase() }, "track header")) }, "▾", "⤡"),
    h("div", { cls: "body" },
      h("div", { cls: "name", onclick: () => d("edit.select", { tracks: [t.id] }, "track header") }, t.name),
      headerButtons(t),
      ht >= 64 ? h("div", { cls: "dd", onclick: (ev) => choose(ev, views, t.view, (v) => d("track.view", { tracks: [t.id], view: v }, "track header")) }, t.view) : null,
      ht >= 90 ? h("div", { cls: "dyn" }, h("span", { cls: "dd", style: { flex: "0 0 18px", padding: 0 }, onclick: () => d("demo.stub", { title: "Track menu" }, "track header") }, "✱"),
        h("span", { cls: "dd", onclick: () => d("demo.stub", { title: "Elastic audio menu" }, "track header") }, "dyn"),
        h("span", { cls: "dd green", onclick: (ev) => choose(ev, AUTO, t.mixer.automation, (v) => d("mix.automation_mode", { tracks: [t.id], mode: v.toLowerCase() }, "track header"), (v) => v.toLowerCase()) }, t.mixer.automation.toLowerCase())) : null));
  const sel = S.edit.selection;
  const lane = h("div", { cls: "lane", "data-tool": S.edit.tool, style: { height: ht + "px" } }, ...grid.map((g) => g.cloneNode()),
    h("div", { cls: "meterstrip" }));
  if (S.edit.selectedTracks.has(t.id) && sel.end > sel.start) lane.append(h("div", { cls: "selrange", style: { left: sx(sel.start) + "px", width: (sel.end - sel.start) / S.view.samplesPerPx + "px" } }));
  if (S.edit.selectedTracks.has(t.id) && sel.end === sel.start) lane.append(h("div", { cls: "insertion", style: { left: sx(sel.start) + "px" } }));
  if (t.view === "volume" || !t.clips.length) {
    const y = 0.3 + (-t.mixer.volume / 60) * 0.7;
    lane.append(h("span", { cls: "autolabel" }, t.view), h("div", { cls: "auto-line", style: { top: y * ht + "px" } }));
  } else {
    for (const c of t.clips) {
      const clip = h("div", { cls: "clip" + (S.edit.selectedClips.has(c.id) ? " sel" : ""), "data-clip": c.id, "data-track": t.id,
        style: { left: sx(c.start) + "px", width: c.length / S.view.samplesPerPx + "px", background: rgb(t.color.map((v) => v * 0.35)) },
        // The pointer shows what a drag will do; in Smart, that depends on the half.
        onmousemove: S.edit.tool === "Smart" ? (e) => {
          const r = e.currentTarget.getBoundingClientRect();
          e.currentTarget.style.cursor = e.clientY > r.top + r.height / 2 ? "grab" : "text";
        } : null,
        onmousedown: (e) => {
          const r = e.currentTarget.getBoundingClientRect(), lower = e.clientY > r.top + r.height / 2;
          // Smart tool: the upper half selects time (lane handler), the lower half grabs the clip.
          if (S.edit.tool === "Selector" || (S.edit.tool === "Smart" && !lower)) return;
          if (!["Grabber", "Smart", "Trim"].includes(S.edit.tool)) return;
          e.stopPropagation();
          const keep = S.edit.selectedClips.has(c.id) ? [...S.edit.selectedClips] : [c.id];
          d("edit.select", { tracks: [t.id], clips: keep, start: c.start, end: c.start + c.length }, "clip");
          if (S.edit.tool !== "Trim") grabDrag(e, keep, c);
        } },
        h("span", { cls: "cname" }, c.name), h("canvas"));
      lane.append(clip);
    }
  }
  lane.append(h("div", { cls: "playhead", style: { left: sx(S.transport.playhead) + "px", display: S.transport.playing ? "" : "none" } }));
  lane.onmousedown = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const x0 = e.clientX, a0 = Math.round(xs(x0 - lane.getBoundingClientRect().left)), view0 = [V.scrollX, $("#tracks-scroll").scrollTop];
    const before = { tracks: S.edit.selectedTracks, sel: S.edit.selection };
    let moved = false, end = a0, ids = [t.id];
    // Every track between the one the drag began on and the one under the pointer.
    const span = (y) => {
      const vis = S.session.tracks.filter((x) => !x.hidden), rows = [...document.querySelectorAll("#tracks-scroll .track")];
      const i = rows.findIndex((r) => y < r.getBoundingClientRect().bottom), to = i < 0 ? rows.length - 1 : i, from = vis.findIndex((x) => x.id === t.id);
      return vis.slice(Math.min(from, to), Math.max(from, to) + 1).map((x) => x.id);
    };
    const drag = (ev) => {
      const a = pan.area(), x = Math.min(a.right, Math.max(a.left, ev.clientX)); // past an edge, the selection ends there
      end = Math.max(0, Math.round(xs(x - a.left)));
      ids = span(Math.min(a.bottom - 1, Math.max(a.top, ev.clientY)));
      S.edit.selectedTracks = new Set(ids); S.edit.selection = { start: Math.min(a0, end), end: Math.max(a0, end) };
      render();
    };
    const pan = editPan(x0, e.clientY, drag);
    const move = (ev) => { if (!moved && Math.abs(ev.clientX - x0) < 3 && Math.abs(ev.clientY - e.clientY) < 3) return; moved = true; pan.track(ev); drag(ev); };
    const finish = (commit) => {
      removeEventListener("mousemove", move); removeEventListener("mouseup", up); removeEventListener("keydown", key, true);
      pan.stop();
      if (!commit) { S.edit.selectedTracks = before.tracks; S.edit.selection = before.sel; V.scrollX = view0[0]; V.scrollY = view0[1]; return render(); }
      d("edit.select", { tracks: ids, clips: [], start: moved ? Math.min(a0, end) : a0, end: moved ? Math.max(a0, end) : a0 }, "timeline");
    };
    const up = () => finish(true);
    const key = (ev) => { if (ev.key === "Escape") { ev.stopPropagation(); ev.preventDefault(); finish(false); } };
    addEventListener("mousemove", move); addEventListener("mouseup", up); addEventListener("keydown", key, true);
  };
  return h("div", { cls: "track" + (S.edit.selectedTracks.has(t.id) ? " sel" : "") }, head, lane);
}

// Auto-pan while a selection is dragged: within PAN_ZONE px of an edge, or beyond it,
// the view scrolls, faster in proportion to how far in the pointer is.
const PAN_ZONE = 32, PAN_GAIN = 12, PAN_MAX = 150; // px, px/s per px of depth, deepest px
function autoPan(x0, y0, area, pan) {
  let ev = null, frame = 0, last = 0;
  // An edge only pulls once the pointer has moved towards it, so a drag that starts there is safe.
  const depth = (p, from, lo, hi) => (p > hi - PAN_ZONE && p > from ? Math.min(PAN_MAX, p - hi + PAN_ZONE) : p < lo + PAN_ZONE && p < from ? -Math.min(PAN_MAX, lo + PAN_ZONE - p) : 0);
  const step = (now) => {
    // Panels can be wider than the frame: the edge that pulls is the one on screen.
    const a = area(), app = $(".app").getBoundingClientRect(); a.right = Math.min(a.right, app.right); a.bottom = Math.min(a.bottom, app.bottom);
    const dx = depth(ev.clientX, x0, a.left, a.right), dy = depth(ev.clientY, y0, a.top, a.bottom);
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    frame = dx || dy ? requestAnimationFrame(step) : 0;
    if (dx || dy) pan(dx * PAN_GAIN * dt, dy * PAN_GAIN * dt, ev);
  };
  return {
    track(e) { ev = e; if (!frame) { last = performance.now(); frame = requestAnimationFrame(step); } },
    stop() { cancelAnimationFrame(frame); frame = 0; },
  };
}
// Panning in the edit window: redraw for time, scroll for tracks. Selection drags use it.
function editPan(x0, y0, drag, redrawn) {
  let rest = 0;
  const sc = () => $("#tracks-scroll");
  const area = () => { const s = sc(), b = s.getBoundingClientRect(); return { left: s.querySelector(".lane").getBoundingClientRect().left, right: b.left + s.clientWidth, top: b.top, bottom: b.bottom }; };
  const pan = autoPan(x0, y0, area, (dx, dy, ev) => {
    const y = sc().scrollTop + dy + rest, whole = Math.trunc(y); rest = y - whole; // keep slow speeds moving
    const x = Math.max(0, V.scrollX + dx * S.view.samplesPerPx);
    V.scrollY = whole;
    if (x !== V.scrollX) { V.scrollX = x; render(); redrawn?.(); }
    sc().scrollTop = whole; V.scrollY = sc().scrollTop;
    drag(ev);
  });
  return { ...pan, area };
}

// Grabber drag: move the clips, across tracks of the same kind; Escape cancels.
function grabDrag(e, ids, c) {
  e.preventDefault();
  const vis = S.session.tracks.filter((x) => !x.hidden), x0 = e.clientX, y0 = e.clientY;
  const [t0] = Core.findClip(c.id), row0 = vis.indexOf(t0);
  const g = Core.samplesPerBeat() * 4 / +S.edit.grid.split("/")[1].split(" ")[0];
  const snap = (v) => Math.round(S.edit.gridOn ? Math.round(v / g) * g : v);
  const rows = () => [...document.querySelectorAll("#tracks-scroll .track")];
  const find = () => ids.map((id) => document.querySelector(`.clip[data-clip="${id}"]`)).filter(Boolean);
  let els = find();
  let scroller = $("#tracks-scroll");
  const view0 = [V.scrollX, scroller.scrollTop], from = V.scrollX;
  let moved = false, by = 0, shift = 0, ok = true;
  const move = (ev) => {
    if (!moved && Math.abs(ev.clientX - x0) < 3 && Math.abs(ev.clientY - y0) < 3) return;
    moved = true;
    pan.track(ev); drag(ev);
  };
  const drag = (ev) => {
    scroller.classList.add("moving");
    by = Math.max(snap(c.start + (ev.clientX - x0) * S.view.samplesPerPx + V.scrollX - from) - c.start, -Math.min(...ids.map((id) => Core.findClip(id)[1].start)));
    const rs = rows(), y = Math.min(pan.area().bottom - 1, Math.max(pan.area().top, ev.clientY)), i = rs.findIndex((r) => y < r.getBoundingClientRect().bottom), row = i < 0 ? rs.length - 1 : i;
    shift = row - row0;
    ok = ids.every((id) => { const [ct] = Core.findClip(id), to = vis[vis.indexOf(ct) + shift]; return to && to.kind === ct.kind; });
    const dy = ok ? rs[row].getBoundingClientRect().top - rs[row0].getBoundingClientRect().top : 0;
    els.forEach((el) => { el.style.transform = `translate(${by / S.view.samplesPerPx}px, ${dy}px)`; el.classList.toggle("bad", !ok); });
  };
  const end = (commit) => {
    removeEventListener("mousemove", move); removeEventListener("mouseup", up); removeEventListener("keydown", key, true);
    pan.stop();
    scroller.classList.remove("moving");
    els.forEach((el) => { el.style.transform = ""; el.classList.remove("bad"); });
    if (!ok) shift = 0;
    if (!commit) { V.scrollX = view0[0]; V.scrollY = view0[1]; }
    if (!commit || !moved || (by === 0 && shift === 0)) return render();
    const r = d("edit.move_clips", { clips: ids, by, ...(shift ? { track: vis[row0 + shift].id } : {}) }, "grabber");
    if (r.ok === false) return render();
    // The selection follows the clips.
    const spans = ids.map((id) => Core.findClip(id));
    d("edit.select", { tracks: [...new Set(spans.map(([ct]) => ct.id))], clips: ids, start: Math.min(...spans.map(([, x]) => x.start)), end: Math.max(...spans.map(([, x]) => x.start + x.length)) }, "grabber");
  };
  const pan = editPan(x0, y0, (ev) => drag(ev), () => { scroller = $("#tracks-scroll"); els = find(); });
  const up = () => end(true);
  const key = (ev) => { if (ev.key === "Escape") { ev.stopPropagation(); ev.preventDefault(); end(false); } };
  addEventListener("mousemove", move); addEventListener("mouseup", up); addEventListener("keydown", key, true);
}

// Fake waveforms: a pattern per track name, seeded so it is the same every frame.
function rand(i) { const x = Math.sin(i * 12.9898) * 43758.5453; return x - Math.floor(x); }
function env(name, s) {
  const beat = s / Core.samplesPerBeat(), f = beat % 1, b = Math.floor(beat);
  switch (name) {
    case "Kick": return Math.exp(-f * 9) * 0.95;
    case "Snare": return b % 2 === 1 ? Math.exp(-f * 7) * 0.8 : Math.exp(-((beat * 2) % 1) * 14) * 0.25 * (rand(b) > 0.5);
    case "Hats": return Math.exp(-((beat * 4) % 1) * 6) * 0.7;
    case "Bass": return ((beat * 2) % 1) < 0.8 ? 0.55 + 0.35 * rand(Math.floor(beat * 2)) : 0.05;
    default: return 0.22 + 0.06 * Math.sin(beat);
  }
}
function drawClips() {
  document.querySelectorAll(".clip").forEach((el) => {
    const t = S.session.tracks.find((x) => x.id === +el.dataset.track), c = t.clips.find((x) => x.id === +el.dataset.clip);
    const cv = el.querySelector("canvas"), w = Math.max(1, el.clientWidth), ht = el.clientHeight;
    cv.width = w; cv.height = ht;
    const g = cv.getContext("2d");
    g.fillStyle = g.strokeStyle = rgb(t.color.map((v) => Math.min(255, v + 40)));
    if (c.kind === "Midi") {
      const ps = c.notes.map((n) => n[0]), lo = Math.min(...ps) - 1, hi = Math.max(...ps) + 1;
      const tickPx = Core.samplesPerBeat() / 960 / S.view.samplesPerPx, rowH = Math.max(2, (ht - 16) / (hi - lo + 1));
      for (const [p, st, len] of c.notes) g.fillRect(st * tickPx, 14 + (hi - p) * rowH, Math.max(2, len * tickPx - 1), Math.max(2, rowH - 2));
      return;
    }
    const chans = t.format === "Stereo" ? 2 : 1, ch = (ht - 14) / chans;
    for (let k = 0; k < chans; k++) {
      const mid = 14 + ch * k + ch / 2;
      for (let x = 0; x < w; x++) {
        const s = c.start + x * S.view.samplesPerPx;
        const a = env(t.name, s) * (0.6 + 0.4 * rand(Math.floor(s / 200) + k)) * ch / 2;
        g.fillRect(x, mid - a, 1, Math.max(1, a * 2));
      }
    }
  });
}

// ---------------- bottom dock ----------------
function midiTrack() {
  return S.session.tracks.find((t) => S.edit.selectedTracks.has(t.id) && t.kind === "Instrument") || S.session.tracks.find((t) => t.kind === "Instrument");
}
// Drag the top edge of the bottom panel to share the height with the Edit window.
// Double-click restores the default; Escape cancels the drag.
const clampBottom = (px) => Math.round(Math.max(120, Math.min(px, $("#bottom").parentElement.clientHeight - 140)));
function splitDown(e) {
  if (e.button !== 0) return;
  e.preventDefault(); e.stopPropagation();
  if (e.detail === 2) { V.bottomH = null; return render(); }
  const y0 = e.clientY, h0 = $("#bottom").offsetHeight, before = V.bottomH;
  const move = (ev) => { if (Math.abs(ev.clientY - y0) < 3 && V.bottomH === before) return; V.bottomH = clampBottom(h0 + y0 - ev.clientY); render(); };
  const end = (commit) => {
    removeEventListener("mousemove", move); removeEventListener("mouseup", up); removeEventListener("keydown", key, true);
    document.body.style.cursor = "";
    if (!commit) { V.bottomH = before; render(); }
  };
  const up = () => end(true);
  const key = (ev) => { if (ev.key === "Escape") { ev.stopPropagation(); ev.preventDefault(); end(false); } };
  document.body.style.cursor = "ns-resize";
  addEventListener("mousemove", move); addEventListener("mouseup", up); addEventListener("keydown", key, true);
}
function renderBottom() {
  const el = $("#bottom");
  el.classList.toggle("closed", !V.bottom || V.window === "mix");
  if (!V.bottom) return;
  el.style.height = V.bottomH && V.window !== "mix" ? clampBottom(V.bottomH) + "px" : "";
  const split = h("div", { cls: "split", title: "Drag to resize, double-click to reset", onmousedown: splitDown });
  const title = { midi: "MIDI Editor", memory: "Memory Locations", history: "Undo History" }[V.bottom];
  let tools, content;
  if (V.bottom === "midi") {
    const t = midiTrack(), c = t?.clips[0];
    const b = (label, id, p) => tbtn(label, id, p, false, "", id);
    tools = [h("b", {}, "MIDI EDITOR"), h("span", { cls: "info" }, `${t.name} · ${c ? c.notes.length : 0} notes · 0 selected · Pencil: add · drag: move/select`),
      b("Reverse Notes", "midi.reverse"), b("Invert Pitches", "midi.invert"), b("Double Length", "midi.double_length"), b("Halve Length", "midi.halve_length"),
      b("Quantize", "event.quantize"), b("Vel +10", "event.change_velocity", { delta: 10 }), b("Vel −10", "event.change_velocity", { delta: -10 }), b("Legato", "event.change_duration")];
    content = h("canvas", { id: "roll" });
  } else if (V.bottom === "memory") {
    tools = [h("b", {}, "MEMORY LOCATIONS"), h("span", { cls: "info" }, ""), tbtn("+ New", "markers.add")];
    content = h("table", { cls: "ptable" }, h("tr", {}, h("th", {}, "#"), h("th", {}, "Name"), h("th", {}, "Location"), h("th", {}, "Min:Secs")),
      ...S.session.markers.map((m, i) => h("tr", { style: { cursor: "pointer" }, onclick: () => d("markers.recall", { number: i + 1 }, "memory locations") },
        h("td", {}, String(i + 1)), h("td", {}, m.name), h("td", {}, (({ bar, beat, ticks }) => `${bar}| ${beat}| ${String(ticks).padStart(3, "0")}`)(Core.barsBeats(m.start))), h("td", {}, Core.minSecs(m.start)))));
  } else {
    tools = [h("b", {}, "UNDO HISTORY"), h("span", { cls: "info" }, `${S.undo.length} steps`), tbtn("Undo", "edit.undo"), tbtn("Redo", "edit.redo")];
    content = h("table", { cls: "ptable" }, h("tr", {}, h("th", {}, "#"), h("th", {}, "Operation")),
      ...S.undo.map((u, i) => h("tr", { cls: i === S.undo.length - 1 ? "cur" : "" }, h("td", {}, String(i + 1)), h("td", {}, u.label))),
      ...[...S.redo].reverse().map((u) => h("tr", { cls: "undone" }, h("td", {}, "–"), h("td", {}, u.label))));
  }
  el.replaceChildren(split, h("div", { cls: "doctab" }, title), h("div", { cls: "mtools" }, ...tools), h("div", { cls: "content" }, content));
  if (V.bottom === "midi") drawRoll();
}
function drawRoll() {
  const cv = $("#roll"), box = cv.parentElement;
  const W = box.clientWidth, H = box.clientHeight;
  cv.width = W; cv.height = H;
  const g = cv.getContext("2d"), t = midiTrack(), c = t?.clips[0];
  if (!c) return;
  const velH = 70, kb = 50, rollH = H - velH, lo = 36, hi = 74, rowH = rollH / (hi - lo + 1);
  const tickPx = (W - kb) / (960 * 4 * 8);
  for (let p = lo; p <= hi; p++) {
    const y = (hi - p) * rowH, black = [1, 3, 6, 8, 10].includes(p % 12);
    g.fillStyle = black ? "#222" : "#2a2a2a"; g.fillRect(kb, y, W - kb, rowH);
    g.fillStyle = black ? "#111" : "#eee"; g.fillRect(0, y + 0.5, kb - 2, rowH - 1);
    if (p % 12 === 0) { g.fillStyle = "#111"; g.font = "9px sans-serif"; g.fillText(`C${p / 12 - 2}`, kb - 16, y + rowH - 1); }
  }
  for (let q = 0; q <= 32; q++) { g.fillStyle = q % 4 ? "#333" : "#4a4a4a"; g.fillRect(kb + q * 960 * tickPx, 0, 1, rollH); }
  const col = rgb(t.color.map((v) => Math.min(255, v + 30)));
  g.fillStyle = "#1f1f1f"; g.fillRect(kb, rollH, W - kb, velH);
  g.fillStyle = "#aaa"; g.font = "11px sans-serif"; g.fillText("Velocity", 4, rollH + velH / 2);
  g.fillStyle = col;
  for (const [p, st, len, vel] of c.notes) {
    const x = kb + st * tickPx;
    if (x > W) continue;
    if (p >= lo && p <= hi) g.fillRect(x, (hi - p) * rowH + 2, Math.max(3, len * tickPx - 2), rowH - 4);
    const vh = (vel / 127) * (velH - 8);
    g.fillRect(x, rollH + velH - vh, 2, vh);
    g.beginPath(); g.arc(x + 1, rollH + velH - vh, 2.5, 0, 7); g.fill();
  }
}

// ---------------- mix window ----------------
const DB_MARKS = [[12, 0], [6, 0.12], [0, 0.25], [-5, 0.35], [-10, 0.45], [-15, 0.56], [-20, 0.66], [-30, 0.78], [-40, 0.82], [-60, 0.86], [-144, 1]];
function dbToPos(db) {
  for (let i = 1; i < DB_MARKS.length; i++) {
    const [d1, p1] = DB_MARKS[i - 1], [d2, p2] = DB_MARKS[i];
    if (db >= d2) return p1 + ((d1 - db) / (d1 - d2)) * (p2 - p1);
  }
  return 1;
}
function posToDb(p) {
  for (let i = 1; i < DB_MARKS.length; i++) {
    const [d1, p1] = DB_MARKS[i - 1], [d2, p2] = DB_MARKS[i];
    if (p <= p2) return d1 - ((p - p1) / (p2 - p1)) * (d1 - d2);
  }
  return -144;
}
const panText = (v) => (Math.abs(v) < 0.005 ? "0" : v < 0 ? `<${Math.round(-v * 100)}` : `${Math.round(v * 100)}>`);
function knob(t, idx) {
  const v = t.mixer.pan[idx] ?? 0, ang = -135 + (v + 1) * 135;
  const svg = `<svg viewBox="0 0 34 34"><circle cx="17" cy="17" r="13" fill="#1a1a1a" stroke="#555"/>${t.mixer.pan.length > 1 ? `<path d="M17 4a13 13 0 0 1 0 26" stroke="#3fbf6a" stroke-width="2" fill="none" transform="rotate(${idx ? 0 : 180} 17 17)"/>` : ""}<line x1="17" y1="17" x2="17" y2="6" stroke="#eee" stroke-width="2" transform="rotate(${ang} 17 17)"/></svg>`;
  const k = h("div", { cls: "knob", title: "Drag up/down: mix.pan" }, h("div", {}), h("span", { cls: "v" }, panText(v)));
  k.firstChild.innerHTML = svg;
  k.onmousedown = (e) => drag(e, (dy, first) => d("mix.pan", { tracks: [t.id], index: idx, pan: Math.round(Math.max(-1, Math.min(1, v - dy / 100)) * 100) / 100, merge: !first }, "mix strip"));
  return k;
}
function drag(e, fn) {
  e.preventDefault();
  const y0 = e.clientY; let first = true;
  const mv = (ev) => { fn(ev.clientY - y0, first); first = false; };
  const up = () => { removeEventListener("mousemove", mv); removeEventListener("mouseup", up); };
  addEventListener("mousemove", mv); addEventListener("mouseup", up);
}
function strip(t) {
  const m = t.mixer, k = t.kind;
  const hb = (cls, txt, id, on) => h("span", { cls: `hb ${cls}${on ? " on" : ""}`, title: id, onclick: () => d(id, { tracks: [t.id] }, "mix strip") }, txt);
  const fader = h("div", { cls: "fader", title: "Drag: mix.volume" }, h("div", { cls: "track-slot" }),
    h("div", { cls: "scale" }, ...[12, 6, 0, -5, -10, -15, -20, -30, -40, -60].map((db) => h("span", { style: { top: dbToPos(db) * 100 + "%" } }, String(Math.abs(db))))),
    h("div", { cls: "cap", style: { top: dbToPos(m.volume) * 100 + "%" } }));
  fader.onmousedown = (e) => {
    const r = fader.getBoundingClientRect(), p0 = dbToPos(m.volume);
    drag(e, (dy, first) => d("mix.volume", { tracks: [t.id], db: Math.round(posToDb(Math.min(1, Math.max(0, p0 + dy / r.height))) * 10) / 10, merge: !first }, "mix strip"));
  };
  const canRec = k === "Audio" || k === "Instrument";
  const kindLabel = { Audio: "audio", Instrument: "inst", Aux: "aux", Master: "master" }[k] || k;
  return h("div", { cls: "strip" + (S.edit.selectedTracks.has(t.id) ? " sel" : "") },
    h("div", { cls: "box" }, h("div", { cls: "bt" }, "INSERTS A-E"), ...m.inserts.map((p, i) => h("div", { cls: "slot" + (p ? "" : " empty"), onclick: () => d("demo.plugin_window", { track: t.name, slot: i, plugin: p }, "mix strip") }, p ? h("span", { cls: "p" }, p) : null))),
    h("div", { cls: "box" }, h("div", { cls: "bt" }, "SENDS A-E"), ...m.sends.map((s, i) => h("div", { cls: "slot send", onclick: () => d("demo.stub", { title: `Send ${"abcde"[i]} on ${t.name}` }, "mix strip") }, h("span", { cls: "letter" }, "abcde"[i]), s ? h("span", { cls: "p" }, s) : null))),
    h("div", { cls: "box io" }, h("div", { cls: "bt" }, "I / O"),
      k !== "Master" ? h("div", { cls: "dd", onclick: () => d("demo.stub", { title: `Input of ${t.name}` }, "mix strip") }, m.input === "None" || !m.input ? "All MIDI" : m.input) : null,
      h("div", { cls: "dd", onclick: () => d("demo.stub", { title: `Output of ${t.name}` }, "mix strip") }, m.output),
      h("div", { cls: "dd green", onclick: (ev) => choose(ev, AUTO, m.automation, (v) => d("mix.automation_mode", { tracks: [t.id], mode: v.toLowerCase() }, "mix strip"), (v) => v.toLowerCase()) }, "auto " + m.automation.toLowerCase())),
    h("div", { cls: "dd", style: { fontWeight: 400, color: "var(--text-dim)" }, onclick: () => d("demo.stub", { title: "Mix group" }, "mix strip") }, "no group"),
    h("div", { cls: "knobs" }, ...m.pan.map((_, i) => knob(t, i))),
    h("div", { cls: "sbtns" }, canRec ? hb("inp", "I", "mix.input_monitor", m.inputMon) : h("span"), canRec ? hb("rec", "", "mix.record_arm", m.arm) : h("span"),
      hb("solo", "S", "mix.solo", m.solo), hb("mute", "M", "mix.mute", m.mute)),
    h("div", { cls: "fader-area" }, fader, h("div", { cls: "mtr" }, ...m.pan.map(() => h("i")))),
    h("div", { cls: "vol" }, m.volume.toFixed(1)), h("div", { cls: "kind" }, kindLabel),
    h("div", { cls: "nameplate", onclick: () => d("edit.select", { tracks: [t.id] }, "mix strip") }, t.name),
    h("div", { cls: "colorbar", style: { background: rgb(t.color) } }));
}
function renderMix() {
  const el = $("#center");
  el.className = "mixer";
  el.onwheel = null;
  el.replaceChildren(...S.session.tracks.filter((t) => !t.hidden).map(strip));
}

// ---------------- floats, dialog, tabs, status ----------------
function renderFloats() {
  const root = $("#floats");
  root.replaceChildren(...V.floats.map((f, i) => {
    let body;
    if (f.kind === "usage") body = h("div", { cls: "fbody" }, `UI frame time: ${(10 + Math.random() * 6).toFixed(1)} ms (fake)`, h("br"), "Audio: none (UI demo)", h("br"),
      "Audio load: 0.0%", h("br"), "Late callbacks (dropouts): 0", h("br"), `Active plugin instances: ${S.session.tracks.reduce((n, t) => n + t.mixer.inserts.filter(Boolean).length, 0)}`, h("br"),
      `Tracks: ${S.session.tracks.length}`, h("br"), `Undo steps: ${S.undo.length}`);
    else if (f.kind === "counter") body = h("div", { cls: "bigcounter", id: "big-counter" }, counterParts().main);
    else body = h("div", { cls: "fbody" }, "Plug-in window not mocked yet.");
    const head = h("div", { cls: "fhead" }, f.title, h("span", { cls: "x", onclick: () => { V.floats.splice(i, 1); d("window.close", {}, "float ×"); } }, "×"));
    const win = h("div", { cls: "float", style: { left: f.x + "px", top: f.y + "px" } }, head, body);
    head.onmousedown = (e) => {
      const ox = e.clientX - f.x, oy = e.clientY - f.y;
      const mv = (ev) => { f.x = ev.clientX - ox; f.y = ev.clientY - oy; win.style.left = f.x + "px"; win.style.top = f.y + "px"; };
      const up = () => { removeEventListener("mousemove", mv); removeEventListener("mouseup", up); };
      addEventListener("mousemove", mv); addEventListener("mouseup", up);
    };
    return win;
  }), V.dialog ? h("div", { cls: "scrim", onclick: (e) => { if (e.target.classList.contains("scrim")) closeDialog(); } },
    h("div", { cls: "dialog" }, h("h3", {}, V.dialog.title), h("div", { cls: "db" }, `Dialog not mocked yet (from ${V.dialog.id}).`, h("br"), "Draft its design here later."),
      h("div", { cls: "df" }, h("button", { cls: "tbtn", onclick: closeDialog }, "Cancel"), h("button", { cls: "tbtn on", onclick: closeDialog }, "OK")))) : ""); // not null: replaceChildren would print it
}
function closeDialog() { V.dialog = null; d("demo.dialog.close", {}, "dialog"); }
Core.registerUi({ "demo.dialog.close": () => ({}) });
function renderTabs() {
  const tabs = [["midi", "MIDI EDITOR", "window.midi_editor"], ["memory", "MEMORY LOCATIONS", "window.memory_locations"], ["history", "UNDO HISTORY", "window.undo_history"]];
  $("#tabs").replaceChildren(...tabs.map(([k, l, id]) => h("span", { cls: "tab" + (V.bottom === k && V.window === "edit" ? " on" : ""), onclick: () => d(id, {}, "dock tabs") }, l)));
  $("#status").replaceChildren(`${S.session.name} · ${S.session.sampleRate} Hz · 24-bit · ${S.session.tracks.length} tracks · UI demo, no audio`,
    h("span", { cls: "spacer" }), h("span", { cls: "dbg-toggle", onclick: () => d("demo.debug.toggle", {}, "status bar") }, "Debug (Ctrl+D)"));
}

// ---------------- render loop ----------------
function render() {
  renderMenubar(); renderToolbar(); renderLeft(); renderRight();
  $("#main").className = "main" + (V.window === "mix" ? " mix" : "") + (V.left ? "" : " left-closed") + (V.right || V.window === "mix" ? "" : " right-closed");
  if (V.window === "edit") renderEdit(); else renderMix();
  renderBottom(); renderTabs(); renderFloats();
  $("#debug").classList.toggle("closed", !V.debug);
}
function tick() {
  const c = counterParts();
  $("#lcd-main") && ($("#lcd-main").textContent = c.main);
  $("#lcd-sub") && ($("#lcd-sub").textContent = `${c.sub} ▾`);
  $("#big-counter") && ($("#big-counter").textContent = c.main);
  const x = sx(S.transport.playhead) + "px";
  document.querySelectorAll(".playhead").forEach((p) => { p.style.left = x; p.style.display = ""; });
  $("#ph-arrow") && ($("#ph-arrow").style.left = x);
}
Core.on((kind) => {
  if (kind === "tick") return tick();
  const search = document.activeElement?.classList.contains("search");
  render();
  if (search) { const s = $(".search"); s.focus(); s.setSelectionRange(s.value.length, s.value.length); }
});

// ---------------- debug log ----------------
const logEl = $("#debug-log");
let lastEntry = null;
const short = (o) => { const s = JSON.stringify(o); return s.length > 90 ? s.slice(0, 87) + "…" : s; };
Core.onLog((e) => {
  if ($("#dbg-pause").checked) return;
  const same = lastEntry && lastEntry.id === e.id && lastEntry.source === e.source && e.time - lastEntry.time < 600;
  const cls = { engine: "i", ui: "s", demo: "n" }[e.layer];
  const p = { ...e.params }; delete p.merge;
  // Follow new entries only when already at the end: scrolling up to read stays put.
  const atEnd = logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight < 8;
  const line = h("div", { cls: "e" }, h("span", { cls: "t" }, e.time.toTimeString().slice(0, 8) + "." + String(e.time.getMilliseconds()).padStart(3, "0")), " ",
    h("span", { cls: "s" }, `[${e.source}]`), " ", h("span", { cls }, e.id), " ", h("span", { cls: "p" }, short(p)), " → ",
    h("span", { cls: "r" + (e.handled ? "" : " miss") }, (e.handled ? `${e.by}: ` : "") + short(e.result)),
    same ? h("span", { cls: "t" }, ` ×${(lastEntry.count || 1) + 1}`) : null);
  if (same) { lastEntry.el.replaceWith(line); e.count = (lastEntry.count || 1) + 1; } else e.count = 1;
  e.el = line; lastEntry = e;
  if (!same) logEl.append(line);
  if (atEnd) logEl.scrollTop = logEl.scrollHeight;
});
$("#dbg-clear").onclick = () => { logEl.replaceChildren(); lastEntry = null; };
$("#dbg-close").onclick = () => d("demo.debug.toggle", {}, "debug box");
$("#debug-head").onmousedown = (e) => {
  if (e.target.closest("button,label")) return;
  const box = $("#debug"), r = box.getBoundingClientRect(), ox = e.clientX - r.left, oy = e.clientY - r.top;
  const mv = (ev) => Object.assign(box.style, { left: ev.clientX - ox + "px", top: ev.clientY - oy + "px", right: "auto", bottom: "auto" });
  const up = () => { removeEventListener("mousemove", mv); removeEventListener("mouseup", up); };
  addEventListener("mousemove", mv); addEventListener("mouseup", up);
};

// ---------------- keys ----------------
const KEYS = {
  " ": ["transport.toggle"], Home: ["transport.rtz"], End: ["transport.go_to_end"],
  F1: ["edit.mode", { mode: "shuffle" }], F2: ["edit.mode", { mode: "slip" }], F3: ["edit.mode", { mode: "spot" }], F4: ["edit.mode", { mode: "grid" }],
  F5: ["edit.tool", { tool: "zoom" }], F6: ["edit.tool", { tool: "trim" }], F7: ["edit.tool", { tool: "selector" }], F8: ["edit.tool", { tool: "grabber" }], F9: ["edit.tool", { tool: "scrubber" }],
  "C-=": ["window.toggle_mix_edit"], "C-z": ["edit.undo"], "C-S-Z": ["edit.redo"], "C-a": ["edit.select_all"], "C-]": ["view.zoom_in"], "C-[": ["view.zoom_out"],
  "C-d": ["demo.debug.toggle"], "C-w": ["window.close"],
};
addEventListener("keydown", (e) => {
  if (e.target.tagName === "INPUT") { if (e.key === "Escape") e.target.blur(); return; }
  if (e.key === "Escape") {
    e.preventDefault();
    if (openMenu) closeMenus();
    else if (V.dialog) closeDialog();
    else if (V.floats.length) d("window.close", {}, "key Escape");
    return;
  }
  const k = (e.ctrlKey || e.metaKey ? "C-" : "") + (e.shiftKey && (e.ctrlKey || e.metaKey) ? "S-" : "") + e.key;
  const m = KEYS[k] || KEYS[e.key.length > 1 || !e.ctrlKey ? e.key : ""];
  if (!m || (!KEYS[k] && (e.ctrlKey || e.metaKey))) return;
  e.preventDefault();
  d(m[0], m[1] || {}, "key " + k.replace(" ", "Space"));
});
addEventListener("resize", () => render());
render();
