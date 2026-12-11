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
// Note commands act on the MIDI Editor's clip: its selected notes, or all of them.
const NOTE_COMMANDS = new Set(["midi.reverse", "midi.invert", "midi.double_length", "midi.halve_length", "event.quantize", "event.change_velocity", "event.change_duration"]);
function noteScope() {
  const pc = V.bottom === "midi" && midiClip();
  if (!pc) return {};
  return { clip: pc[1].id, ...(MX.clip === pc[1].id && MX.sel.size ? { only: [...MX.sel] } : {}) };
}
const d = (id, p = {}, src = "click") => Core.dispatch(id, NOTE_COMMANDS.has(id) ? { ...p, ...noteScope() } : p, src);
const S = Core.state;
S.transport.oneCursor = true;
S.transport.playhead = S.edit.selection.start;
const rgb = (c, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
const HEIGHTS = { Micro: 26, Mini: 44, Small: 64, Medium: 96, Large: 140, Jumbo: 200 };

// ---- UI-only state (layout, not session) ----
const V = { gridMode: "auto", unit: "min:sec", song: false, tcRuler: false, window: "edit", left: true, right: true, bottom: "midi", floats: [], dialog: null, filter: "", debug: true, changes: true, scrollX: 0 };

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
  "demo.files_tab": () => tab("files"),
  // The automation editor shares the bottom panel. Asking again for the shown track closes it.
  "demo.automation_editor": ({ track } = {}) => {
    V.graphAuto = null;
    if (V.bottom === "automation" && (track === undefined || V.autoTrack === track)) V.bottom = null;
    else {
      V.bottom = "automation";
      if (track !== undefined) { V.autoTrack = track; S.edit.selectedTracks = new Set([track]); }
    }
    return { bottom: V.bottom, track: V.autoTrack };
  },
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
  "demo.changes.toggle": () => { V.changes = !V.changes; return { open: V.changes }; },
  "demo.plugin_window": ({ track, slot, plugin }) => (plugin ? float("plugin", `${track} · ${plugin}`) : stub(`Insert ${"ABCDE"[slot]} on ${track}: plug-in menu`, "demo.plugin_window")),
  "demo.stub": ({ title }) => stub(title, "demo.stub"),
  "demo.time_unit": () => { V.unit = UNITS[(UNITS.indexOf(V.unit) + 1) % UNITS.length]; return { unit: V.unit }; },
  "demo.meter_mode": (p) => { V.meterMode = p.mode; return { meter_mode: p.mode }; },
  "demo.song_lane": () => { V.song = !V.song; return { song_lane: V.song }; },
  "demo.timecode_ruler": () => { V.tcRuler = !V.tcRuler; return { timecode_ruler: V.tcRuler }; },
  "demo.grid_mode": ({ mode }) => { V.gridMode = mode; return { grid: mode }; },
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
// Modes this layout does not have (see changes.js): drop their menu entries.
const GONE = new Set(["tab_to_transient", "link_timeline_edit", "link_track_edit", "mirrored_midi", "insertion_follows_playback", "keyboard_focus", "automation_follows_edit", "loop_playback"].map((x) => "options." + x).concat("edit.snap_to_grid", "track.make_inactive"));
const prune = (items) => { for (let i = items.length - 1; i >= 0; i--) if (GONE.has(items[i].id)) items.splice(i, 1); else if (items[i].items) prune(items[i].items); };
prune([APP_MENU, ...SC_MENUS]);
function renderMenubar() {
  const bar = $("#menubar");
  bar.replaceChildren(...[APP_MENU, ...SC_MENUS].map((m) => {
    const t = h("span", { cls: "menu-title" + (openMenu === m.label ? " open" : "") }, m.label);
    t.onmousedown = (e) => { e.stopPropagation(); openMenu === m.label ? closeMenus() : showMenu(m, t); };
    t.onmouseenter = () => { if (openMenu && openMenu !== m.label) showMenu(m, t); };
    return t;
  }), h("span", { cls: "omni-slot" }, h("button", { cls: "omni", title: "Search everything (Ctrl+K)", onclick: () => openPalette("") },
    h("span", { cls: "omni-icon" }, "⌕"), h("span", { cls: "omni-text" }, `Search ${S.session.name}: actions, clips, tracks, help…`), h("kbd", {}, "Ctrl+K"))));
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
// The grid follows the zoom: the finest step still wide enough to aim at. The rulers draw it.
// A ruler right-click picks triplets or a fixed value. Steps are in beats (quarter notes).
const GRID_MODES = ["auto", "triplet", "1 bar", "1/4", "1/8", "1/16", "1/8T", "1/16T"];
const GRID_NAMES = { auto: "Auto (follows zoom)", triplet: "Auto triplets" };
const GRID_MIN_PX = 14;
function gridBeats(beatPx) {
  const m = V.gridMode, bar = S.session.meter[0];
  if (m === "1 bar") return bar;
  if (m !== "auto" && m !== "triplet") return 4 / parseInt(m.split("/")[1], 10) * (m.endsWith("T") ? 2 / 3 : 1);
  const steps = [...(m === "auto" ? [1 / 8, 1 / 4, 1 / 2, 1] : [1 / 6, 1 / 3, 2 / 3]), ...[1, 2, 4, 8, 16, 32, 64].map((n) => n * bar)];
  return steps.find((x) => x * beatPx >= GRID_MIN_PX) ?? 64 * bar;
}

// ---------------- toolbar ----------------
const ICON = {
  zoom: '<circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5 15 15"/>',
  trim: '<path d="M5 2v12h3M11 2v12H8"/>',
  selector: '<path d="M8 2v12M5 2h6M5 14h6"/>',
  grabber: '<path d="M5 9V4.5a1 1 0 0 1 2 0V8m0-4.5a1 1 0 0 1 2 0V8m0-3a1 1 0 0 1 2 0v3m0-1.5a1 1 0 0 1 2 0V10c0 3-2 5-5 5s-4-2-5-4L3 8.5a1 1 0 0 1 2-.5"/>',
  scrubber: '<path d="M3 6h3l4-3v10l-4-3H3z"/><path d="M12 5.5a3.5 3.5 0 0 1 0 5"/>',
  pencil: '<path d="M3 13l1-4 7-7 3 3-7 7z"/>',
  smart: '<path d="M2 3h12M8 3v10M5 13h6"/><path d="M2 8h3"/>',
  metro: '<path d="M6 2h4l2 12H4zM8 11l5-8"/>',
  pointer: '<path d="M4 2v11l3-3 2 5 2-1-2-5h4z"/>',
  loop: '<path d="M4 5h7a3 3 0 0 1 0 6H5a3 3 0 0 1 0-6"/>',
  stop: '<rect x="4" y="4" width="8" height="8"/>',
  play: '<path d="M4 3l9 5-9 5z"/>',
  rec: '<circle cx="8" cy="8" r="5"/>',
  rtz: '<path d="M4 3v10M13 3 6 8l7 5z"/>', rew: '<path d="M8 3 2 8l6 5zM15 3 9 8l6 5z"/>',
  ffw: '<path d="M8 3l6 5-6 5zM1 3l6 5-6 5z"/>', end: '<path d="M12 3v10M3 3l7 5-7 5z"/>',
};
const icon = (n) => { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"); s.setAttribute("viewBox", "0 0 16 16"); s.innerHTML = ICON[n]; return s; };
const tbtn = (content, id, p, on, cls = "", title) => h("button", { cls: `tbtn ${cls}${on ? " on" : ""}`, title: title || id, onclick: () => d(id, p, "toolbar") }, content);
// The second clock: one unit at a time, switched by a click. Timecode at 30 fps, Feet+Frames at 24 fps.
const UNITS = ["min:sec", "samples", "timecode", "feet+frames"];
const two = (n) => String(Math.floor(n)).padStart(2, "0");
const timecode = (s) => { const sec = s / Core.SR; return `${two(sec / 3600)}:${two(sec / 60 % 60)}:${two(sec % 60)}:${two(sec % 1 * 30)}`; };
function timeText(s) {
  if (V.unit === "samples") return String(Math.round(s));
  if (V.unit === "timecode") return timecode(s);
  if (V.unit === "feet+frames") { const f = Math.floor(s / Core.SR * 24); return `${Math.floor(f / 16)}+${two(f % 16)}`; }
  return Core.minSecs(s);
}
const tempoPoints = () => S.session.tempo || [{ t: 0, v: S.session.bpm, c: 0 }];
const meterFlags = () => [...(S.session.flags || []).some((f) => f.kind === "meter" && f.bar === 0) ? [] : [{ id: 0, kind: "meter", bar: 0, text: S.session.meter.join("/") }], ...(S.session.flags || [])];
function counterParts() {
  const at = S.transport.playing ? S.transport.playhead : S.edit.selection.start;
  const bb = Core.barsBeats(at);
  const fmt = (s) => { const b = Core.barsBeats(s); return `${b.bar}| ${b.beat}| ${String(b.ticks).padStart(3, "0")}`; };
  const len = S.edit.selection.end - S.edit.selection.start;
  const lb = len / Core.samplesPerBeat();
  return { time: timeText(at), main: `${bb.bar}| ${bb.beat}| ${String(bb.ticks).padStart(3, "0")}`, sub: Math.round(at), start: fmt(S.edit.selection.start), end: fmt(S.edit.selection.end),
    len: `${Math.floor(lb / 4)}| ${Math.floor(lb % 4)}| ${String(Math.floor((lb % 1) * 960)).padStart(3, "0")}` };
}
function renderToolbar() {
  const e = S.edit, t = S.transport, c = counterParts(), ranged = e.selection.end > e.selection.start;
  const countMenu = (ev) => { ev.preventDefault(); choose(ev, [1, 2, 4, 0], t.countoff ? t.countoffBars : 0, (n) => (n ? d("options.countoff_bars", { bars: n }, "toolbar") : d("options.countoff", { value: false }, "toolbar")), (n) => (n ? `Count-in: ${n} bar${n > 1 ? "s" : ""}` : "No count-in")); };
  const song = (value) => h("span", { cls: "edit-value", title: "Click: show or hide the Song lane", onclick: () => d("demo.song_lane", {}, "toolbar") }, value);
  const meter = meterFlags().filter((f) => f.kind === "meter" && f.bar <= Core.barsBeats(S.edit.selection.start).bar - 1).sort((a, b) => a.bar - b.bar).pop();
  $("#toolbar").replaceChildren(
    h("div", { cls: "lcd", title: "Double-click to type a position (Enter)", ondblclick: () => positionBox() },
      h("div", {}, h("div", { cls: "big", id: "lcd-main" }, c.main), h("div", { cls: "time", id: "lcd-time", title: V.unit + ". Click: next unit", onclick: (ev) => { ev.stopPropagation(); d("demo.time_unit", {}, "counter"); }, ondblclick: (ev) => ev.stopPropagation() }, c.time)),
      ranged ? h("div", { cls: "sel" }, h("span", { cls: "lbl" }, "End"), h("span", {}, c.end), h("span", { cls: "lbl" }, "Length"), h("span", {}, c.len)) : null),
    h("div", { cls: "tgroup transport" }, tbtn(icon("rtz"), "transport.rtz", {}, false, "", "Return to start (Home)"),
      tbtn(icon(t.playing ? "stop" : "play"), "transport.toggle_edit", {}, t.playing, "play", "Play the selection / stop (Space)"),
      tbtn(icon("rec"), "transport.record", {}, t.recording, "rec"),
      tbtn(icon("loop"), "transport.loop_selection", {}, !!t.run?.loop, "", "Loop the selection (Shift+Space)"),
      h("button", { cls: "tbtn metro" + (t.countoff ? " on" : ""), title: "Count-in before recording. Right-click: bars", onclick: () => d("options.countoff", {}, "toolbar"), oncontextmenu: countMenu }, icon("metro"), t.countoff ? ` ${t.countoffBars}` : ""),
      h("button", { cls: "tbtn caret", title: "Count-in bars", onclick: countMenu }, "▾")),
    h("div", { cls: "meterbox" },
      h("span", { cls: "lbl" }, "Tempo"), song(String(+curveAt(tempoPoints(), S.edit.selection.start, S.session.bpm, 180).toFixed(1))),
      h("span", { cls: "lbl" }, "Meter"), song(meter?.text || S.session.meter.join("/"))));
}
// A one-field box for the tempo and the meter.
function valueBox(title, value, apply) {
  const input = h("input", { value, spellcheck: "false" });
  const box = h("div", { cls: "posbox" }, h("label", {}, "Set " + title), input);
  const close = () => { input.onblur = null; box.remove(); };
  input.onblur = close;
  input.onkeydown = (e) => {
    e.stopPropagation();
    if (e.key === "Escape") return close();
    if (e.key !== "Enter") return;
    const r = apply(input.value);
    if (r.ok === false) return input.classList.add("bad");
    close();
  };
  document.body.append(box);
  input.focus(); input.select();
}

// ---------------- left dock ----------------
// Opinionated: no Tracks and Groups panel. Track headers, folders and the
// "hidden" dividers in the edit window do its work.
function renderLeft() {
  V.left = false;
  $("#left").replaceChildren();
}

// ---------------- right dock (clip list) ----------------
// Opinionated: no clip panel. Files are a bottom-dock tab; clips are found with Ctrl+K / Ctrl+F.
function renderRight() {
  V.right = false;
  $("#right").replaceChildren();
  $("#right").style.display = V.window === "mix" ? "none" : "";
}

// ---------------- edit window ----------------
const X0 = 4;
const sx = (s) => X0 + (s - V.scrollX) / S.view.samplesPerPx;
const xs = (x) => (x - X0) * S.view.samplesPerPx + V.scrollX;
function renderEdit() {
  const el = $("#center");
  el.className = "edit";
  const spBar = Core.samplesPerBar();
  const width = el.clientWidth - 176 || 1000;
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
  for (let s = 0; s * Core.SR < xs(width); s += secStep) secs.push(h("div", { cls: "tick", style: { left: sx(s * Core.SR) + "px" } }, timecode(s * Core.SR)));
  const beat = Core.samplesPerBeat(), step = gridBeats(beat / S.view.samplesPerPx), barBeats = S.session.meter[0];
  const labels = beat / S.view.samplesPerPx >= 40;
  for (let i = Math.floor(xs(0) / beat / step); i * step * beat < xs(width); i++) {
    const at = i * step, inBar = ((at % barBeats) + barBeats) % barBeats, onBar = inBar < 1e-6 || barBeats - inBar < 1e-6;
    if (onBar || step >= barBeats) continue;
    const x = sx(at * beat), onBeat = Math.abs(at - Math.round(at)) < 1e-6;
    bars.push(h("div", { cls: "tick sub" + (onBeat ? " beat" : ""), style: { left: x + "px" } }, labels && onBeat ? `${Math.floor(at / barBeats) + 1}.${Math.round(inBar) + 1}` : ""));
    grid.push(h("div", { cls: "gridline minor", style: { left: x + "px" } }));
  }
  const sel = S.edit.selection;
  const rulerClick = (e) => { const x = e.clientX - e.currentTarget.getBoundingClientRect().left; d("edit.select", { start: Math.round(xs(x)), end: Math.round(xs(x)) }, "ruler"); };
  const lanes = h("div", { cls: "ruler-lanes", title: "Click: move the cursor. Drag up/down: zoom. Drag sideways: scroll. Double-click: fit the session. Right-click: grid",
    // A click redraws the rulers, so a double-click is read from the click count, not dblclick.
    onclick: (e) => {
      if (V.rulerDragged) { V.rulerDragged = false; return; }
      if (e.detail === 2) { V.scrollX = 0; d("view.zoom_fit", { width_px: ($("#center").clientWidth || 1150) - 150 }, "ruler double-click"); }
      else rulerClick(e);
    }, onmousedown: rulerDown, oncontextmenu: (e) => {
      e.preventDefault(); closeMenus(); openMenu = "dropdown";
      popup([...GRID_MODES.map((m) => ({ label: "Grid: " + (GRID_NAMES[m] || m), on: V.gridMode === m, run: () => d("demo.grid_mode", { mode: m }, "ruler menu") })),
        { label: "Timecode ruler", on: V.tcRuler, run: () => d("demo.timecode_ruler", {}, "ruler menu") },
        { label: "Song lane", on: V.song, run: () => d("demo.song_lane", {}, "ruler menu") }], e.clientX, e.clientY, 0);
    } },
    h("div", { cls: "ruler-lane bars-lane" }, ...bars, ...S.session.markers.map(markerFlag)),
    V.tcRuler ? h("div", { cls: "ruler-lane" }, ...secs) : null,
    V.song ? songLane() : null,
    S.transport.run?.loop ? h("div", { cls: "loop-brace", style: { left: sx(S.transport.run.loop.start) + "px", width: sx(S.transport.run.loop.end) - sx(S.transport.run.loop.start) + "px" } }) : null,
    h("div", { cls: "ph-arrow", id: "ph-arrow", style: { left: sx(S.transport.playhead) + "px" } }));
  const rulers = h("div", { cls: "rulers" },
    h("div", { cls: "ruler-labels" }, h("div", { cls: "bars-label" }, "Bars|Beats"), V.tcRuler ? h("div", {}, "Timecode") : null, V.song ? h("div", { cls: "song-label" }, "Song") : null), lanes);
  const tracks = h("div", { cls: "tracks-scroll", id: "tracks-scroll" }, ...trackRows(grid));
  mmTime = minimap(false, timeMap, "Arrangement: drag the box to scroll, its edges to zoom, wheel to zoom");
  mmTracks = minimap(true, trackMap, "Tracks: drag the box to scroll, its edges to resize all tracks, wheel to resize");
  mmTime.append(h("i", { cls: "mmhead" }));
  el.classList.add("has-master");
  const strip = h("div", { cls: "sections" });
  el.replaceChildren(masterMeter(), rulers, tracks, mmTracks);
  $("#toolbar").append(h("div", { cls: "mmcol" }, mmTime, strip)); // the overview takes the rest of the toolbar
  const total = timeMap.get().total, ms = S.session.markers;
  strip.append(...ms.map((m, i) => h("div", { cls: "section", title: m.name + ". Click: go there. Double-click: select the section",
    style: { left: m.start / total * 100 + "%", width: `calc(${((ms[i + 1]?.start ?? Core.sessionEnd()) - m.start) / total * 100}% - 3px)` },
    onmousedown: (e) => {
      if (e.button !== 0) return;
      if (e.detail === 2) return selectSection(m, false);
      V.scrollX = Math.max(0, m.start - laneEl().clientWidth * S.view.samplesPerPx * 0.1);
      d("markers.recall", { number: i + 1 }, "overview section");
    } }, m.name)));
  // Alt held: scrub, whatever is under the pointer (clip, trim edge, gain line, curve).
  // Capture phase, so no other gesture sees the press. Track headers keep their own.
  tracks.addEventListener("mousedown", (e) => { if (e.button === 0 && e.altKey && e.clientX >= $(".ruler-lanes").getBoundingClientRect().left) scrub(e, "Alt-drag on tracks"); }, true);
  tracks.scrollTop = V.scrollY || 0;
  tracks.onscroll = () => { V.scrollY = tracks.scrollTop; mmTracks.paint(); };
  el.onwheel = (e) => {
    // Ctrl+Shift+wheel: all tracks one height step up or down.
    if ((e.ctrlKey || e.metaKey) && e.shiftKey) {
      e.preventDefault();
      return wheelHeights((e.deltaY || e.deltaX) * (e.deltaMode ? 20 : 1), "Ctrl+Shift+wheel", e.clientY);
    }
    // Ctrl+wheel or a trackpad pinch: smooth zoom around the pointer.
    if (e.ctrlKey || e.metaKey) { e.preventDefault(); zoomAround(e.clientX, Math.exp(e.deltaY * (e.deltaMode ? 0.05 : 0.002)), "wheel"); return; }
    // Wheel: sideways. Shift+wheel: up and down (some browsers report it as deltaX).
    e.preventDefault();
    const unit = e.deltaMode ? 20 : 1;
    if (e.shiftKey) { tracks.scrollTop += (e.deltaY || e.deltaX) * unit; return; }
    V.scrollX = Math.max(0, V.scrollX + (e.deltaX || e.deltaY) * unit * S.view.samplesPerPx);
    render();
  };
  drawClips();
  drawSelection();
  applyFindHighlight();
  mmTime.paint(); mmTracks.paint();
  overviewHead();
}

// ---- Opinionated: one selection for time and clips ----
// Selecting a clip selects its time range on its track. Drag empty space or an
// unselected area: new time selection, across tracks. Drag inside a selection that
// holds only whole clips: move them. Drag a clip's name bar: move that clip at once.
// Click a clip: select it; click inside the selection or on empty space: insertion point.
let dragging = false;
const folderOf = (t) => t.folder && S.session.tracks.find((x) => x.id === t.folder);
const members = (f) => S.session.tracks.filter((x) => x.folder === f.id);
const shown = (t) => !t.hidden && !(folderOf(t) && !folderOf(t).open);
const visTracks = () => S.session.tracks.filter(shown);
// A folder links its tracks: with Edit on, selecting on one selects on all of them.
function withGroups(ids) {
  const out = new Set(ids);
  for (const id of ids) {
    const t = S.session.tracks.find((x) => x.id === id), f = t && (t.kind === "Folder" ? t : folderOf(t));
    if (f && f.link.edit) [f, ...members(f)].forEach((x) => out.add(x.id));
  }
  return [...out];
}
const gridSamples = () => gridBeats(Core.samplesPerBeat() / S.view.samplesPerPx) * Core.samplesPerBeat();
// Magnetic snapping: within REACH px, a position is pulled to a clip edge, a marker, the
// playhead or a grid line. Ctrl moves freely.
const REACH = 8;
let FREE = false, SHIFT = false;
for (const type of ["mousedown", "mousemove", "mouseup", "dragover", "drop", "keydown", "keyup"]) addEventListener(type, (e) => { FREE = e.ctrlKey || e.metaKey; SHIFT = e.shiftKey; }, true);
const gridReach = () => Math.min(REACH * S.view.samplesPerPx, gridSamples() / 3); // never every position
function magnets(skip) {
  const out = [0, S.transport.playhead, ...S.session.markers.map((m) => m.start)];
  for (const t of visTracks()) for (const c of t.clips) if (!skip.includes(c.id)) out.push(c.start, c.start + c.length);
  return out;
}
// The smallest of the candidate corrections, if one is within reach.
const nearest = (list, reach) => list.reduce((best, x) => (Math.abs(x) <= reach && (best === null || Math.abs(x) < Math.abs(best)) ? x : best), null);
function snap(v, skip = []) {
  if (FREE) return Math.round(v);
  const edge = nearest(magnets(skip).map((m) => m - v), REACH * S.view.samplesPerPx);
  const line = S.edit.gridOn ? nearest([Math.round(v / gridSamples()) * gridSamples() - v], gridReach()) : null;
  return Math.round(v + (edge ?? line ?? 0));
}
// A move of `by`: either end of the block can catch an edge; its start a grid line; or the move
// is a whole number of grid steps, so an off-grid clip keeps its offset.
function snapBy(by, a, b, skip) {
  if (FREE) return Math.round(by);
  const edge = nearest(magnets(skip).flatMap((m) => [m - a - by, m - b - by]), REACH * S.view.samplesPerPx);
  const g = gridSamples();
  const line = S.edit.gridOn ? nearest([Math.round((a + by) / g) * g - a - by, Math.round(by / g) * g - by], gridReach()) : null;
  return Math.round(by + (edge ?? line ?? 0));
}
// ---- Position readout beside the pointer while dragging. ----
const posText = (s) => { const { bar, beat, ticks } = Core.barsBeats(s); return `${bar}|${beat}|${String(ticks).padStart(3, "0")} · ${Core.minSecs(s)}`; };
function showPos(ev, text, hint) {
  const tag = $("#postag") || document.body.appendChild(h("div", { id: "postag" }));
  tag.replaceChildren(text, ...(hint ? [h("small", {}, hint)] : []));
  Object.assign(tag.style, { left: Math.min(ev.clientX + 14, innerWidth - tag.offsetWidth - 4) + "px", top: ev.clientY - 28 + "px" });
}
const hidePos = () => $("#postag")?.remove();
addEventListener("mouseup", hidePos, true);
addEventListener("keydown", (e) => { if (e.key === "Escape") hidePos(); }, true);
// ---- Typed position: Enter, or double-click Start in the counter. ----
// "bar|beat|ticks" (beat and ticks optional), "m:ss.mmm", "hh:mm:ss:ff" or seconds as "12.5s".
function parsePos(text) {
  const s = text.trim();
  let m;
  if ((m = s.match(/^(\d+)(?:[| ]+(\d+))?(?:[| ]+(\d+))?$/))) return Math.round((m[1] - 1) * Core.samplesPerBar() + ((m[2] || 1) - 1 + (m[3] || 0) / 960) * Core.samplesPerBeat());
  if ((m = s.match(/^(\d+):(\d+):(\d+):(\d+)$/))) return Math.round((m[1] * 3600 + +m[2] * 60 + +m[3] + m[4] / 30) * Core.SR);
  if ((m = s.match(/^(\d+):(\d+(?:\.\d+)?)$/))) return Math.round((m[1] * 60 + +m[2]) * Core.SR);
  if ((m = s.match(/^(\d+(?:\.\d+)?)s$/))) return Math.round(m[1] * Core.SR);
  return null;
}
function positionBox() {
  const ids = [...S.edit.selectedClips].filter((id) => Core.findClip(id)), sel = { ...S.edit.selection };
  const now = ids.length ? Math.min(...ids.map((id) => Core.findClip(id)[1].start)) : sel.start;
  const { bar, beat, ticks } = Core.barsBeats(now);
  const input = h("input", { value: `${bar}|${beat}|${String(ticks).padStart(3, "0")}`, spellcheck: "false" });
  const box = h("div", { cls: "posbox" }, h("label", {}, ids.length ? (ids.length > 1 ? `Move ${ids.length} clips to` : "Move clip to") : "Go to"), input,
    h("small", {}, "bar|beat|ticks · m:ss.mmm · hh:mm:ss:ff · 12.5s"));
  const close = () => { input.onblur = null; box.remove(); };
  input.onblur = close;
  input.onkeydown = (e) => {
    e.stopPropagation();
    if (e.key === "Escape") return close();
    if (e.key !== "Enter") return;
    const to = parsePos(input.value);
    if (to === null || to < 0) return input.classList.add("bad");
    close();
    if (!ids.length) return selectRange([...S.edit.selectedTracks], to, to + sel.end - sel.start, "typed position");
    if (to === now) return;
    const r = d("edit.move_clips", { clips: ids, by: to - now }, "typed position");
    if (r.ok === false) return;
    const spans = ids.map((id) => Core.findClip(id));
    selectRange([...new Set(spans.map(([t]) => t.id))], Math.min(...spans.map(([, c]) => c.start)), Math.max(...spans.map(([, c]) => c.start + c.length)), "typed position");
  };
  document.body.append(box);
  input.focus(); input.select();
}
// ---- Delete leaves a gap; Shift+Delete closes it. ----
function deleteSelection(ripple, src) {
  const { start, end } = S.edit.selection, ids = [...S.edit.selectedClips].filter((id) => Core.findClip(id));
  const inRange = end > start ? wholeClips([...S.edit.selectedTracks], start, end).whole : [];
  // Search can select clips that no single range covers; then each clip is its own range.
  const loose = ids.length && ids.some((id) => !inRange.includes(id));
  const ranges = loose ? ids.map((id) => { const [t, c] = Core.findClip(id); return { track: t.id, start: c.start, end: c.start + c.length }; })
    : [...S.edit.selectedTracks].map((track) => ({ track, start, end }));
  if (!ranges.some((r) => r.end > r.start)) return false;
  d("edit.clear", { ranges, ripple }, src);
  return true;
}
const laneAt = (e, lane) => Math.max(0, xs(e.clientX - lane.getBoundingClientRect().left));
function wholeClips(trackIds, a, b) {
  const whole = []; let partial = false;
  for (const t of visTracks()) if (trackIds.includes(t.id)) for (const c of t.clips) {
    const ca = c.start, cb = c.start + c.length;
    if (ca >= a && cb <= b) whole.push(c.id); else if (ca < b && cb > a) partial = true;
  }
  return { whole, partial };
}
function setSelection(trackIds, a, b) {
  trackIds = withGroups(trackIds);
  S.edit.selectedTracks = new Set(trackIds);
  S.edit.selection = { start: a, end: b };
  S.edit.selectedClips = new Set(b > a ? wholeClips(trackIds, a, b).whole : []);
}
function selectRange(trackIds, a, b, src) {
  trackIds = withGroups(trackIds);
  d("edit.select", { tracks: trackIds, clips: b > a ? wholeClips(trackIds, a, b).whole : [], start: a, end: b }, src);
}
// The clips a drag at `at` on track t would move, or null.
function movableAt(t, at) {
  const sel = S.edit.selection;
  if (!S.edit.selectedTracks.has(t.id) || sel.end <= sel.start || at < sel.start || at > sel.end) return null;
  const w = wholeClips([...S.edit.selectedTracks], sel.start, sel.end);
  return w.whole.length && !w.partial ? w.whole : null;
}
function rowAt(y) {
  const rows = [...document.querySelectorAll("#tracks-scroll .track")];
  const i = rows.findIndex((r) => y < r.getBoundingClientRect().bottom);
  return i < 0 ? rows.length - 1 : i;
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
// While clips are dragged, where they were stays behind: greyed, with its limits dashed on top.
function showOrigins(ids) {
  document.querySelectorAll(".origin, .origin-edge").forEach((x) => x.remove());
  for (const id of ids) {
    const found = Core.findClip(id);
    const lane = found && document.querySelector(`#tracks-scroll .track[data-track="${found[0].id}"] .lane`);
    if (!lane) continue;
    const [t, c] = found, w = c.length / S.view.samplesPerPx, at = { left: sx(c.start) + "px", width: w + "px" };
    const cv = h("canvas");
    lane.insertBefore(h("div", { cls: "origin", style: at }, cv), lane.querySelector(".clip"));
    lane.append(h("div", { cls: "origin-edge", style: at }));
    paintClip(cv, t, c, Math.max(1, Math.min(16000, Math.round(w))), lane.clientHeight - 2);
  }
}
// The dragged clip as it would be from a to b: its content redrawn to match.
function previewClip(el, t, c, a, b) {
  const w = (b - a) / S.view.samplesPerPx, cut = (a - c.start) / (Core.samplesPerBeat() / 960);
  el.style.left = sx(a) + "px"; el.style.width = w + "px";
  const view = { ...c, start: a, length: b - a, notes: c.notes?.map((n) => [n[0], n[1] - cut, n[2], n[3]]).filter((n) => n[1] + n[2] > 0) };
  paintClip(el.querySelector("canvas"), t, view, Math.max(1, Math.min(16000, Math.round(w))), el.clientHeight);
}
// Drag a clip edge: trim it. Stops at the neighbouring clips; snaps to the grid.
function trimDown(e, t, el, left) {
  const [, c] = Core.findClip(+el.dataset.clip), x0 = e.clientX;
  const a0 = c.start, b0 = c.start + c.length, minLen = Math.max(1, Math.round(4 * S.view.samplesPerPx));
  const lo = Math.max(0, ...t.clips.filter((o) => o !== c && o.start + o.length <= a0).map((o) => o.start + o.length));
  const hi = Math.min(Infinity, ...t.clips.filter((o) => o !== c && o.start >= b0).map((o) => o.start));
  const wasSelected = S.edit.selectedClips.has(c.id) && S.edit.selection.start === a0 && S.edit.selection.end === b0;
  let a = a0, b = b0;
  dragging = true;
  el.classList.add("trimming", left ? "tl" : "tr");
  showOrigins([c.id]);
  const move = (ev) => {
    const dv = (ev.clientX - x0) * S.view.samplesPerPx;
    if (left) a = Math.min(Math.max(snap(a0 + dv, [c.id]), lo), b0 - minLen);
    else b = Math.max(Math.min(snap(b0 + dv, [c.id]), hi), a0 + minLen);
    showPos(ev, posText(left ? a : b));
    previewClip(el, t, c, a, b);
  };
  const end = (commit) => {
    removeEventListener("mousemove", move); removeEventListener("mouseup", up); removeEventListener("keydown", key, true);
    dragging = false;
    if (!commit || (a === a0 && b === b0)) return render();
    d("edit.trim_clip", { clip: c.id, ...(left ? { start: a } : { end: b }) }, "clip edge");
    if (wasSelected) selectRange([t.id], a, b, "clip edge");
  };
  const up = () => end(true);
  const key = (ev) => { if (ev.key === "Escape") { ev.stopPropagation(); ev.preventDefault(); end(false); } };
  addEventListener("mousemove", move); addEventListener("mouseup", up); addEventListener("keydown", key, true);
}
// Two touching clips: the pointer within 3 px of their shared edge picks both ("][").
function jointAt(e, t, lane) {
  const px = e.clientX - lane.getBoundingClientRect().left;
  for (let i = 1; i < t.clips.length; i++) {
    const l = t.clips[i - 1], r = t.clips[i];
    if (l.start + l.length === r.start && Math.abs(sx(r.start) - px) <= 3) return [l, r];
  }
  return null;
}
// Drag the shared edge: one clip gets shorter, the other longer.
function jointDown(e, t, lane, [l, r]) {
  const x0 = e.clientX, j0 = r.start, rEnd = r.start + r.length, minLen = Math.max(1, Math.round(4 * S.view.samplesPerPx));
  const le = lane.querySelector(`.clip[data-clip="${l.id}"]`), re = lane.querySelector(`.clip[data-clip="${r.id}"]`);
  const mark = lane.querySelector(".joint");
  showOrigins([l.id, r.id]);
  let j = j0;
  dragging = true;
  const move = (ev) => {
    j = Math.min(Math.max(snap(j0 + (ev.clientX - x0) * S.view.samplesPerPx, [l.id, r.id]), l.start + minLen), rEnd - minLen);
    showPos(ev, posText(j));
    previewClip(le, t, l, l.start, j); previewClip(re, t, r, j, rEnd);
    if (mark) mark.style.left = sx(j) + "px";
  };
  const end = (commit) => {
    removeEventListener("mousemove", move); removeEventListener("mouseup", up); removeEventListener("keydown", key, true);
    dragging = false;
    if (!commit || j === j0) return render();
    d("edit.trim_junction", { left: l.id, right: r.id, at: j }, "clip edge");
  };
  const up = () => end(true);
  const key = (ev) => { if (ev.key === "Escape") { ev.stopPropagation(); ev.preventDefault(); end(false); } };
  addEventListener("mousemove", move); addEventListener("mouseup", up); addEventListener("keydown", key, true);
}
function drawSelection() {
  const sel = S.edit.selection;
  document.querySelectorAll("#tracks-scroll .track").forEach((row) => {
    const lane = row.querySelector(".lane"), on = S.edit.selectedTracks.has(+row.dataset.track);
    lane.querySelectorAll(".selrange, .insertion").forEach((x) => x.remove());
    row.classList.toggle("sel", on);
    if (!on) return;
    if (sel.end > sel.start) lane.append(h("div", { cls: "selrange", style: { left: sx(sel.start) + "px", width: (sel.end - sel.start) / S.view.samplesPerPx + "px" } }));
    else lane.append(h("div", { cls: "insertion", style: { left: sx(sel.start) + "px" } }));
  });
  document.querySelectorAll("#tracks-scroll .clip").forEach((el) => el.classList.toggle("sel", S.edit.selectedClips.has(+el.dataset.clip)));
}
// Today's tools that the Edit pointer replaces.
S.edit.tool = "Pointer"; // the only tool left: no tool buttons, the gestures do the rest
function laneDown(e, t, lane) {
  if (e.button !== 0) return;
  e.preventDefault();
  V.trackFocus = false; MX.focus = false;
  const j = jointAt(e, t, lane);
  if (j) return jointDown(e, t, lane, j);
  const gainEl = e.target.closest(".clip");
  if (e.target.closest(".trim")) return trimDown(e, t, e.target.closest(".clip"), e.target.classList.contains("l"));
  const vis = visTracks(), row0 = vis.indexOf(t), at0 = laneAt(e, lane), x0 = e.clientX, y0 = e.clientY;
  const clipEl = e.target.closest(".clip"), clipId = clipEl ? +clipEl.dataset.clip : null;
  if (e.detail === 2 && clipId === null && t.kind === "Instrument") { // double-click on empty space: a one-bar clip
    const bar = Core.samplesPerBar();
    return newMidiClip(t.id, Math.floor(at0 / bar) * bar, null, "double-click");
  }
  const covered = movableAt(t, at0);
  const moving = e.target.closest(".cbar") ? (covered && covered.includes(clipId) ? covered : [clipId]) : covered;
  const before = { tracks: [...S.edit.selectedTracks], sel: { ...S.edit.selection }, clips: new Set(S.edit.selectedClips) };
  let scroller = $("#tracks-scroll");
  const view0 = [V.scrollX, scroller.scrollTop];
  let moved = false, by = 0, shift = 0, ok = true, restY = 0;
  let insert = null, lastEv = null, cutHead = false; // cutHead: a plain drop loses its start // insert: {at, side, tracks} while Shift pushes
  let els = moving ? moving.map((id) => document.querySelector(`.clip[data-clip="${id}"]`)) : [];
  const first = moving ? Core.findClip(moving[0]) : null;
  dragging = true;
  // The view while panning: redraw for time, then find the new elements.
  const redrawAt = (x, y) => {
    V.scrollY = y;
    if (x !== V.scrollX) {
      V.scrollX = x; render();
      scroller = $("#tracks-scroll");
      lane = scroller.querySelector(`.track[data-track="${t.id}"] .lane`);
      if (moving) els = moving.map((id) => document.querySelector(`.clip[data-clip="${id}"]`));
    }
    scroller.scrollTop = y; V.scrollY = scroller.scrollTop;
  };
  const area = () => { const b = scroller.getBoundingClientRect(); return { left: lane.getBoundingClientRect().left, right: b.left + scroller.clientWidth, top: b.top, bottom: b.bottom }; };
  const pan = autoPan(x0, y0, area, (dx, dy, ev) => {
    const y = scroller.scrollTop + dy + restY, whole = Math.trunc(y); restY = y - whole; // keep slow speeds moving
    redrawAt(Math.max(0, V.scrollX + dx * S.view.samplesPerPx), whole);
    drag(ev);
  });
  const move = (ev) => {
    if (!moved && Math.abs(ev.clientX - x0) < 3 && Math.abs(ev.clientY - y0) < 3) return;
    moved = true;
    pan.track(ev); drag(ev);
  };
  const drag = (ev) => {
    lastEv = ev;
    // Past an edge, the drag follows what is visible there.
    const a = area(), p = { clientX: Math.min(a.right, Math.max(a.left, ev.clientX)), clientY: Math.min(a.bottom - 1, Math.max(a.top, ev.clientY)) };
    const at = laneAt(p, lane), row = rowAt(p.clientY);
    if (moving) {
      scroller.classList.add("moving");
      showOrigins(moving);
      const spans = moving.map((id) => Core.findClip(id)[1]);
      const from = Math.min(...spans.map((c) => c.start)), to = Math.max(...spans.map((c) => c.start + c.length));
      by = Math.max(snapBy(at - at0, from, to, moving), -from);
      shift = row - vis.indexOf(first[0]);
      ok = moving.every((id) => { const [ct] = Core.findClip(id), to = vis[vis.indexOf(ct) + shift]; return to && to.kind === ct.kind; });
      const rows = document.querySelectorAll("#tracks-scroll .track");
      const dy = ok ? rows[row].getBoundingClientRect().top - rows[vis.indexOf(first[0])].getBoundingClientRect().top : 0;
      // Over the start or end of a clip (its outer quarter): land flush before or after it.
      // With Shift the edge is a seam, and the pointer's side of it says which clips move:
      // left of the line, all those before it; right, all those after. Ctrl: none of this.
      const px = p.clientX - lane.getBoundingClientRect().left;
      let spot = null; // {edge, side, c}: side "start" puts the block before the edge
      if (ok && !FREE) for (const c of vis[row].clips) {
        if (moving.includes(c.id)) continue;
        const l = sx(c.start), r = sx(c.start + c.length), zone = Math.min((r - l) / 4, 40);
        if (SHIFT) for (const edge of [c.start, c.start + c.length]) { // reaches both sides of the line
          const off = px - sx(edge);
          if (Math.abs(off) < zone && (!spot || Math.abs(off) < spot.off)) spot = { c, edge, side: off < 0 ? "start" : "end", off: Math.abs(off) };
        } else if (px >= l && px < r && (px - l < zone || r - px <= zone)) spot = px - l < zone ? { c, edge: c.start, side: "start" } : { c, edge: c.start + c.length, side: "end" };
      }
      insert = null; cutHead = false;
      let note = "", room = null;
      const dest = moving.map((id) => vis[vis.indexOf(Core.findClip(id)[0]) + shift]);
      if (spot) {
        const { edge } = spot;
        by = spot.side === "start" ? edge - to : edge - from;
        note = `${spot.side === "start" ? "Before" : "After"} ${spot.c.name}`;
        if (SHIFT) {
          const tracks = withGroups(dest.map((t) => t.id));
          room = Core.roomFor(S.session.tracks.filter((t) => tracks.includes(t.id)), moving, edge, spot.side, to - from);
          insert = { at: edge, side: spot.side, tracks };
          by = room.pos - from;
          note = room.cut ? `← Push all before · ⚠ ${Core.minSecs(room.cut)} cut at the start${room.gone ? `, ${room.gone} clip${room.gone > 1 ? "s" : ""} removed` : ""}`
            : !room.need ? "Room enough" : room.dir > 0 ? "Push all after →" : "← Push all before";
        }
        const lost = -(from + by); // before a start with no room: the head is cut off
        if (!SHIFT && lost > 0) {
          const gone = moving.filter((id) => { const c = Core.findClip(id)[1]; return c.start + c.length + by <= 0; }).length;
          cutHead = true;
          note += ` · ⚠ ${Core.minSecs(lost)} cut at the start${gone ? `, ${gone} clip${gone > 1 ? "s" : ""} removed` : ""}`;
        }
        note += " · ";
      }
      showInsert(insert, room, moving);
      if (cutHead) for (const t of dest) document.querySelector(`#tracks-scroll .track[data-track="${t.id}"] .lane`)?.append(h("div", { cls: "cut-bar", style: { left: sx(0) + "px" } }));
      showCovered(ok && !insert ? moving.map((id, i) => ({ track: dest[i].id, c: Core.findClip(id)[1] })) : [], by, moving);
      els.forEach((el) => { el.style.transform = `translate(${by / S.view.samplesPerPx}px, ${dy}px)`; el.classList.toggle("bad", !ok); });
      els.forEach((el, i) => trimView(el, Core.findClip(moving[i])[1].start + by));
      lane.style.cursor = "grabbing";
      showPos(ev, note + posText(Math.max(0, from + by)), FREE ? "Snapping off" : "Ctrl: no snapping" + (spot && !SHIFT ? " · Shift: make room" : ""));
      $("#postag").classList.toggle("warn", cutHead || !!room?.cut);
    } else {
      const lo = Math.min(row0, row), hi = Math.max(row0, row);
      const a1 = snap(Math.min(at0, at)), b1 = snap(Math.max(at0, at));
      setSelection(vis.slice(lo, hi + 1).map((x) => x.id), a1, b1);
      drawSelection();
      showPos(ev, `${posText(a1)}  →  ${posText(b1)}`);
    }
  };
  const end = (commit) => {
    removeEventListener("mousemove", move); removeEventListener("mouseup", up); removeEventListener("keydown", key, true); removeEventListener("keyup", key, true);
    dragging = false;
    pan.stop();
    scroller.classList.remove("moving");
    els.forEach((el) => { el.style.transform = ""; el.style.clipPath = ""; el.classList.remove("bad"); });
    showInsert(null);
    showCovered([]);
    showOrigins([]);
    if (!commit) {
      S.edit.selectedTracks = new Set(before.tracks); S.edit.selection = before.sel; S.edit.selectedClips = before.clips;
      V.scrollX = view0[0]; V.scrollY = view0[1];
      return render();
    }
    if (!moved) {
      // Click: an unselected clip selects it; elsewhere places the insertion point.
      if (clipId !== null && !S.edit.selectedClips.has(clipId)) { const [, c] = Core.findClip(clipId); selectRange([t.id], c.start, c.start + c.length, "clip"); }
      else selectRange([t.id], snap(at0), snap(at0), "timeline");
    } else if (moving) {
      if (!ok) shift = 0;
      if (by === 0 && shift === 0 && !insert?.tracks) return render();
      const dest = shift ? { track: vis[vis.indexOf(first[0]) + shift].id } : {};
      const r = insert ? d("edit.insert_clips", { clips: moving, ...insert, ...dest }, "timeline, Shift on a clip end")
        : d("edit.move_clips", { clips: moving, by, ...dest, ...(cutHead ? { cut: true } : {}) }, "timeline");
      if (r.ok === false) return render();
      const spans = moving.map((id) => Core.findClip(id)).filter(Boolean); // a cut can remove one
      if (!spans.length) return;
      selectRange([...new Set(spans.map(([ct]) => ct.id))], Math.min(...spans.map(([, c]) => c.start)), Math.max(...spans.map(([, c]) => c.start + c.length)), "timeline");
    } else {
      const sel = S.edit.selection;
      selectRange([...S.edit.selectedTracks], sel.start, sel.end, "timeline");
    }
  };
  const up = () => end(true);
  const key = (ev) => {
    if (ev.key === "Escape") { ev.stopPropagation(); ev.preventDefault(); return end(false); }
    // Shift or Ctrl pressed or released with the pointer still.
    if ((ev.key === "Shift" || ev.key === "Control") && moved && moving) drag(lastEv);
  };
  addEventListener("mousemove", move); addEventListener("mouseup", up); addEventListener("keydown", key, true); addEventListener("keyup", key, true);
}
// Hide the part of a previewed clip that a cut would remove (lanes do not clip while moving).
const trimView = (el, start) => { const over = Math.max(0, sx(0), 0) - sx(start); el.style.clipPath = over > 0 ? `inset(0 0 0 ${over}px)` : ""; };
// The insert bar on each pushed track, with the clips on that side stepping aside.
function showInsert(ins, room, moving) {
  document.querySelectorAll(".insert-bar, .cut-bar").forEach((x) => x.remove());
  document.querySelectorAll("#tracks-scroll .clip.pushed").forEach((el) => { el.classList.remove("pushed"); el.style.transform = ""; el.style.clipPath = ""; });
  if (!ins) return;
  for (const id of ins.tracks) {
    const lane = document.querySelector(`#tracks-scroll .track[data-track="${id}"] .lane`);
    if (!lane) continue;
    lane.append(h("div", { cls: "insert-bar", style: { left: sx(ins.at) + "px" } }));
    if (room.cut) lane.append(h("div", { cls: "cut-bar", title: "Cut off here", style: { left: sx(0) + "px" } }));
    for (const c of S.session.tracks.find((t) => t.id === id).clips) {
      if (!room.need || moving.includes(c.id) || (room.dir > 0 ? c.start < ins.at : c.start >= ins.at)) continue;
      const el = lane.querySelector(`.clip[data-clip="${c.id}"]`);
      el.classList.add("pushed"); el.style.transform = `translateX(${room.dir * room.need / S.view.samplesPerPx}px)`;
      trimView(el, c.start + room.dir * room.need);
    }
  }
}
// Hatch what a plain drop would overwrite. `placed`: the moving clips and their target tracks.
function showCovered(placed, by, moving) {
  document.querySelectorAll(".covered").forEach((x) => x.remove());
  for (const { track, c } of placed) {
    const lane = document.querySelector(`#tracks-scroll .track[data-track="${track}"] .lane`);
    for (const o of S.session.tracks.find((t) => t.id === track).clips) {
      const a = Math.max(o.start, c.start + by), b = Math.min(o.start + o.length, c.start + by + c.length);
      if (!lane || moving.includes(o.id) || b <= a) continue;
      lane.append(h("div", { cls: "covered", style: { left: sx(a) + "px", width: (b - a) / S.view.samplesPerPx + "px" } }));
    }
  }
}
// Height in pixels: the dragged height, or the preset. The smallest height (22 px)
// is the folded state: one row with the name, Solo and Mute.
const FOLDED = 22;
const trackHeight = (t) => t.heightPx ?? HEIGHTS[t.height] ?? 96;
const SNAPS = [FOLDED, 44, 64, 96, 140, 200];
const SMALL = 40, MEDIUM = 64, LARGE = 120; // header tiers, in px
// The height that suits a track's content: its pitch range, its waveform, or its tracks.
function fitHeight(t) {
  if (t.kind === "Folder") return Math.max(44, 6 + members(t).length * 8);
  const pitches = t.clips.flatMap((c) => (c.notes || []).map((n) => n[0]));
  if (pitches.length) return Math.min(200, Math.max(MEDIUM, (Math.max(...pitches) - Math.min(...pitches) + 1) * 5 + 18));
  return t.clips.length ? 96 : MEDIUM;
}
// All visible tracks, the same height, filling the window.
function fitAll(src) {
  const sc = $("#tracks-scroll"), vis = visTracks();
  if (!sc || !vis.length) return;
  const lanes = [...sc.querySelectorAll(".auto-row")].reduce((n, r) => n + r.offsetHeight, 0);
  const px = Math.min(400, Math.max(FOLDED, Math.floor((sc.clientHeight - lanes) / vis.length) - 1));
  V.scrollY = 0;
  setHeights(vis.map((t) => [t, px]), src);
  render();
}
// ---- Reorder: drag the grip. A selected track takes the other selected ones with it. ----
function grip(t) {
  return h("div", { cls: "strip grip", style: { background: rgb(t.color) }, title: "Drag to reorder (Alt+Up / Alt+Down)", onmousedown: (e) => gripDown(e, t) }, "⠿");
}
function gripDown(e, t) {
  if (e.button !== 0) return;
  e.preventDefault(); e.stopPropagation();
  const ids = S.edit.selectedTracks.has(t.id) ? [...S.edit.selectedTracks] : [t.id];
  const sc = $("#tracks-scroll"), line = h("div", { cls: "drop-line" });
  let before = null;
  dragging = true;
  follow(e, (dx, dy, ev) => {
    const box = sc.getBoundingClientRect();
    if (ev.clientY < box.top + 20) sc.scrollTop -= 8;
    else if (ev.clientY > box.bottom - 20) sc.scrollTop += 8;
    const rows = [...sc.querySelectorAll(".track")];
    const row = rows.find((r) => { const b = r.getBoundingClientRect(); return ev.clientY < b.top + b.height / 2; });
    before = row ? +row.dataset.track : null;
    const last = rows[rows.length - 1];
    line.style.top = (row ? row.offsetTop : last.offsetTop + last.offsetHeight) - 1 + "px";
    line.classList.toggle("join", !!row?.classList.contains("member"));
    sc.append(line);
  }, (ok, moved) => {
    dragging = false;
    line.remove();
    if (ok && moved) d("track.move", { tracks: ids, before }, "track grip");
    else if (ok) trackClick(e, t);
  });
}
function moveSelected(dir) {
  const vis = visTracks(), sel = S.edit.selectedTracks;
  const at = vis.map((t, i) => (sel.has(t.id) || sel.has(t.folder) ? i : -1)).filter((i) => i >= 0);
  if (!at.length) return;
  const first = at[0], last = at[at.length - 1];
  if (dir < 0 ? first === 0 : last === vis.length - 1) return;
  d("track.move", { tracks: [...sel], before: dir < 0 ? vis[first - 1].id : vis[last + 2]?.id ?? null }, "key Alt+Arrow");
}
// Drag the bottom edge of a track to resize it; on a selected track, all selected
// tracks follow. Snaps softly to SNAPS (within 6 px). Escape cancels.
function resizeDown(e, t) {
  e.preventDefault(); e.stopPropagation();
  const ids = S.edit.selectedTracks.has(t.id) ? [...S.edit.selectedTracks] : [t.id];
  // A click redraws the track, so the double-click is read from the click count.
  if (e.detail === 2) return setHeights(visTracks().filter((x) => ids.includes(x.id)).map((x) => [x, fitHeight(x)]), "fit to content");
  const rows = ids.map((id) => document.querySelector(`#tracks-scroll .track[data-track="${id}"]`)).filter(Boolean);
  const h0 = trackHeight(t), y0 = e.clientY;
  let hNew = h0;
  dragging = true;
  const set = (px) => rows.forEach((r) => r.querySelectorAll(".track-head, .lane").forEach((x) => { x.style.height = px + "px"; }));
  const move = (ev) => {
    hNew = Math.min(400, Math.max(FOLDED, h0 + ev.clientY - y0));
    const near = SNAPS.find((v) => Math.abs(v - hNew) <= 6);
    if (near) hNew = near;
    set(hNew);
  };
  const end = (commit) => {
    removeEventListener("mousemove", move); removeEventListener("mouseup", up); removeEventListener("keydown", key, true);
    dragging = false;
    if (!commit || hNew === h0) return render();
    d("track.height", { tracks: ids, height: hNew }, "track edge");
  };
  const up = () => end(true);
  const key = (ev) => { if (ev.key === "Escape") { ev.stopPropagation(); ev.preventDefault(); end(false); } };
  addEventListener("mousemove", move); addEventListener("mouseup", up); addEventListener("keydown", key, true);
}
// A folder row: open/close, the group's links (Edit, Mix), Solo and Mute for all its
// tracks, and a lane that sums up their clips (one thin bar per track).
function folderRow(f, grid) {
  const ht = trackHeight(f), ms = members(f).filter((x) => !x.hidden);
  const pill = (key, label) => h("span", { cls: "link" + (f.link[key] ? " on" : ""), title: `${label} linked across the group`,
    onclick: () => d("track.group_modify", { group: f.id, [key]: !f.link[key] }, "folder header") }, label);
  const head = h("div", { cls: "track-head folder-head", style: { height: ht + "px" } },
    grip(f),
    h("div", { cls: "body" + (ht <= FOLDED ? " folded" : "") },
      h("div", { cls: "namerow" },
        h("span", { cls: "fold", title: f.open ? "Close the folder" : "Open the folder", onclick: () => d("track.folder_toggle", { track: f.id }, "folder header") }, f.open ? "▾" : "▸"),
        h("div", { cls: "name", onclick: () => selectRange([f.id], S.edit.selection.start, S.edit.selection.end, "folder header") }, f.name),
        h("span", { cls: "hidebtn", title: "Delete the group; its tracks stay", onclick: () => d("track.ungroup", { group: f.id }, "folder header") }, "ungroup"),
        ht < 40 ? headerButtons(f, true) : null),
      ht >= 40 ? h("div", { cls: "btns" }, pill("edit", "Edit"), pill("mix", "Mix"), headerButtons(f, true)) : null));
  const lane = h("div", { cls: "lane folder-lane", style: { height: ht + "px" } }, ...grid.map((g) => g.cloneNode()));
  const bh = Math.max(2, (ht - 6) / Math.max(1, ms.length));
  ms.forEach((m, i) => m.clips.forEach((c) => lane.append(h("div", { cls: "sum",
    style: { left: sx(c.start) + "px", width: c.length / S.view.samplesPerPx + "px", top: 3 + i * bh + "px", height: Math.max(2, bh - 1) + "px", background: rgb(m.color, 0.8) } }))));
  lane.onmousedown = (e) => laneDown(e, f, lane);
  return h("div", { cls: "track folder" + (S.edit.selectedTracks.has(f.id) ? " sel" : ""), "data-track": f.id }, head, lane,
    h("div", { cls: "resize", title: "Drag to resize. Double-click: fit", onmousedown: (e) => resizeDown(e, f) }));
}
// Track rows, with a thin divider where hidden tracks sit; click it to show them again.
function trackRows(grid) {
  const out = [];
  let hidden = [];
  const flush = () => {
    if (!hidden.length) return;
    const ids = hidden.map((x) => x.id), names = hidden.map((x) => x.name).join(", ");
    out.push(h("div", { cls: "hidden-row", title: "Show " + names, onclick: () => d("track.hide", { tracks: ids, hidden: false }, "hidden divider") },
      h("span", {}, `▸ ${ids.length} hidden: ${names}`)));
    hidden = [];
  };
  for (const t of S.session.tracks) {
    if (folderOf(t) && !folderOf(t).open) continue; // inside a closed folder
    if (t.hidden) { hidden.push(t); continue; }
    flush();
    out.push(trackRow(t, grid));
  }
  flush();
  return out;
}
// Track selection from the headers: click selects one, Ctrl adds or removes,
// Shift selects the range from the last clicked track. Ctrl+A then selects all tracks.
function trackClick(e, t) {
  V.trackFocus = true;
  const vis = visTracks().map((x) => x.id);
  let ids;
  if (e.ctrlKey || e.metaKey) {
    const s = new Set(S.edit.selectedTracks);
    if (s.has(t.id)) s.delete(t.id); else s.add(t.id);
    ids = [...s]; V.trackAnchor = t.id;
  } else if (e.shiftKey && vis.includes(V.trackAnchor)) {
    const a = vis.indexOf(V.trackAnchor), b = vis.indexOf(t.id);
    ids = vis.slice(Math.min(a, b), Math.max(a, b) + 1);
  } else { ids = [t.id]; V.trackAnchor = t.id; }
  d("edit.select", { tracks: ids }, "track header");
}
// Zoom around a screen x: the sample under the pointer stays under it.
function zoomAround(clientX, factor, src) {
  const lane = document.querySelector("#tracks-scroll .lane") || $(".ruler-lanes");
  const px = clientX - lane.getBoundingClientRect().left, at = xs(px);
  const spp = Math.min(40000, Math.max(20, S.view.samplesPerPx * factor));
  V.scrollX = Math.max(0, at - (px - X0) * spp);
  d("view.zoom_to", { samples_per_px: Math.round(spp) }, src);
}
// ---- Minimaps ----
// One strip per zoom axis, in place of scroll bars: the whole content, with a box on
// what is in view. Drag the box to scroll, drag its edges to zoom, click outside to
// jump there, wheel to zoom. m: get() -> {lo, hi, total} along the axis; start() ->
// set(lo, hi, how) for one drag (how: "pan", "lo" or "hi"), with an optional
// done(ok); wheel(k, u): zoom by k (> 1 = out), centred on the position u under the
// pointer; draw(g, w, h, total).
function minimap(vertical, m, title) {
  const cv = h("canvas"), box = h("div", { cls: "mmview" });
  const el = h("div", { cls: "minimap " + (vertical ? "v" : "h"), title }, cv, box);
  const len = () => (vertical ? el.clientHeight : el.clientWidth) || 1;
  const pos = (e) => (vertical ? e.clientY - el.getBoundingClientRect().top : e.clientX - el.getBoundingClientRect().left);
  const span = (v) => { const a = v.lo / v.total * len(), b = v.hi / v.total * len(); return [a, Math.max(b, a + 4)]; };
  const hit = (p, v) => {
    const [a, b] = span(v), z = Math.min(6, (b - a) / 3);
    return p < a - 3 || p > b + 3 ? "out" : p < a + z ? "lo" : p > b - z ? "hi" : "pan";
  };
  const showBox = (v) => {
    const [a, b] = span(v), st = box.style;
    if (vertical) { st.top = a + "px"; st.height = b - a + "px"; } else { st.left = a + "px"; st.width = b - a + "px"; }
  };
  el.paint = () => {
    const w = el.clientWidth, ht = el.clientHeight, v = m.get();
    if (!w || !v) return;
    cv.width = w; cv.height = ht;
    m.draw(cv.getContext("2d"), w, ht, v.total);
    showBox(v);
  };
  el.onmousemove = (e) => {
    const v = m.get();
    if (!v || e.buttons) return;
    const how = hit(pos(e), v);
    el.style.cursor = how === "pan" ? "grab" : how === "out" ? "pointer" : vertical ? "ns-resize" : "ew-resize";
  };
  el.onwheel = (e) => {
    e.preventDefault(); e.stopPropagation();
    const v = m.get();
    if (v) m.wheel(Math.exp((e.deltaY || e.deltaX) * (e.deltaMode ? 0.05 : 0.002)), pos(e) / len() * v.total, v.total);
  };
  el.onmousedown = (e) => {
    let v = m.get();
    if (e.button !== 0 || !v) return;
    e.preventDefault(); e.stopPropagation();
    const total = v.total, n = len();
    let how = hit(pos(e), v);
    const set = m.start();
    const shown = (lo, hi, k) => { set(lo, hi, k); const now = m.get(); showBox({ lo: now.lo, hi: now.hi, total }); };
    if (how === "out") {
      const size = v.hi - v.lo, lo = Math.min(total - size, Math.max(0, pos(e) / n * total - size / 2));
      shown(lo, lo + size, "pan"); v = { lo, hi: lo + size, total }; how = "pan";
    }
    const { lo, hi } = v, min = total / n * 4;
    follow(e, (dx, dy) => {
      const du = (vertical ? dy : dx) / n * total;
      if (how === "pan") { const a = Math.min(Math.max(0, total - (hi - lo)), Math.max(0, lo + du)); shown(a, a + hi - lo, how); }
      else if (how === "lo") shown(Math.max(0, Math.min(hi - min, lo + du)), hi, how);
      else shown(lo, Math.max(lo + min, hi + du), how);
    }, (ok) => {
      if (!ok) set(lo, hi, how);
      set.done?.(ok);
      el.isConnected && el.paint();
    });
  };
  return el;
}
const SPP_MIN = 20, SPP_MAX = 40000;
// Track heights move along SNAPS: one step per bump, each track from its own height.
const nearLevel = (px) => SNAPS.reduce((best, v, i) => (Math.abs(v - px) < Math.abs(SNAPS[best] - px) ? i : best), 0);
function setHeights(pairs, src) {
  const by = new Map();
  for (const [t, px] of pairs) if (px !== trackHeight(t)) by.set(px, [...(by.get(px) || []), t.id]);
  for (const [height, tracks] of by) d("track.height", { tracks, height }, src);
}
function bumpTracks(dir, src, clientY) {
  const row = clientY === undefined ? null : [...document.querySelectorAll("#tracks-scroll .track")].find((r) => r.getBoundingClientRect().bottom > clientY);
  const id = row?.dataset.track, top0 = row?.getBoundingClientRect().top;
  setHeights(visTracks().map((t) => {
    const px = trackHeight(t), next = dir > 0 ? SNAPS.find((v) => v > px) : [...SNAPS].reverse().find((v) => v < px);
    return [t, next ?? px];
  }), src);
  // Keep the track under the pointer where it was.
  const after = id && document.querySelector(`#tracks-scroll .track[data-track="${id}"]`), sc = $("#tracks-scroll");
  if (after && sc) { sc.scrollTop += after.getBoundingClientRect().top - top0; V.scrollY = sc.scrollTop; }
}
let heightWheel = 0; // trackpads send many small deltas: one bump per ~50 px
function wheelHeights(delta, src, clientY) {
  heightWheel += delta;
  if (Math.abs(heightWheel) < 50) return;
  const dir = heightWheel < 0 ? 1 : -1;
  heightWheel = 0;
  bumpTracks(dir, src, clientY);
  return true;
}
// The edit window's minimaps: the arrangement (time) and the tracks (heights).
let mmTime = null, mmTracks = null;
const laneEl = () => document.querySelector("#tracks-scroll .lane") || $(".ruler-lanes");
const timeMap = {
  get() {
    const lo = V.scrollX, hi = lo + laneEl().clientWidth * S.view.samplesPerPx;
    return { lo, hi, total: Math.max(Core.sessionEnd() * 1.15, hi) };
  },
  start: () => (lo, hi, how) => {
    const w = laneEl().clientWidth, spp = Math.min(SPP_MAX, Math.max(SPP_MIN, (hi - lo) / w));
    if (how === "pan" || Math.abs(spp - S.view.samplesPerPx) < 0.5) { V.scrollX = Math.max(0, how === "pan" ? lo : V.scrollX); return render(); }
    V.scrollX = Math.max(0, how === "lo" ? hi - w * spp : lo);
    d("view.zoom_to", { samples_per_px: Math.round(spp) }, "minimap");
  },
  wheel(k, u) {
    const spp = Math.min(SPP_MAX, Math.max(SPP_MIN, S.view.samplesPerPx * k));
    V.scrollX = Math.max(0, u - laneEl().clientWidth * spp / 2);
    d("view.zoom_to", { samples_per_px: Math.round(spp) }, "minimap wheel");
  },
  draw(g, w, ht, total) {
    const rows = visTracks().filter((t) => t.kind !== "Folder"), rh = ht / (rows.length || 1);
    rows.forEach((t, i) => {
      g.fillStyle = rgb(t.color);
      for (const c of t.clips) g.fillRect(c.start / total * w, i * rh, Math.max(1, c.length / total * w - 1), Math.max(1, rh - 1));
    });
    g.fillStyle = "#fff8"; g.fillRect(S.transport.playhead / total * w, 0, 1, ht);
  },
};
const trackMap = {
  get() {
    const sc = $("#tracks-scroll");
    return sc && { lo: sc.scrollTop, hi: sc.scrollTop + sc.clientHeight, total: Math.max(sc.scrollHeight, sc.clientHeight) };
  },
  // Resizing the box scales every track from its height at the start of the drag.
  start() {
    const sc = $("#tracks-scroll"), size0 = sc.clientHeight;
    const from = visTracks().map((t) => [t, trackHeight(t)]);
    let to = null;
    const set = (lo, hi, how) => {
      if (how === "pan") { sc.scrollTop = lo; V.scrollY = sc.scrollTop; return; }
      const k = size0 / (hi - lo);
      to = from.map(([t, px]) => [t, Math.min(400, Math.max(FOLDED, Math.round(px * k)))]);
      for (const [t, px] of to) sc.querySelectorAll(`.track[data-track="${t.id}"] :is(.track-head, .lane)`).forEach((x) => { x.style.height = px + "px"; });
      sc.scrollTop = lo * k; V.scrollY = sc.scrollTop;
      mmTracks.paint();
    };
    set.done = (ok) => { if (to) (ok ? setHeights(to, "minimap") : render()); };
    return set;
  },
  wheel(k, u, total) {
    if (!wheelHeights(Math.log(k) / 0.002, "minimap wheel")) return;
    const sc = $("#tracks-scroll");
    sc.scrollTop = u / total * sc.scrollHeight - sc.clientHeight / 2;
    V.scrollY = sc.scrollTop;
    mmTracks.paint();
  },
  draw(g, w, ht, total) {
    for (const row of $("#tracks-scroll").children) {
      const t = S.session.tracks.find((x) => x.id === +row.dataset.track);
      g.fillStyle = t ? rgb(t.color, t.kind === "Folder" ? 0.4 : 0.85) : "#555";
      g.fillRect(2, row.offsetTop / total * ht, w - 4, Math.max(1, row.offsetHeight / total * ht - 1));
    }
  },
};
// ---- Markers: flags on the bar ruler, sections on the overview, and markers inside clips. ----
function selectSection(m, extend) {
  const next = S.session.markers.find((x) => x.start > m.start);
  let start = m.start, end = next ? next.start : Core.sessionEnd();
  if (extend) { start = Math.min(start, S.edit.selection.start); end = Math.max(end, S.edit.selection.end); }
  const tracks = S.edit.selectedTracks.size ? [...S.edit.selectedTracks] : visTracks().map((t) => t.id);
  d("edit.select", { tracks, clips: [], start, end }, "section");
}
function itemMenu(e, rename, remove) {
  e.preventDefault(); e.stopPropagation(); closeMenus(); openMenu = "dropdown";
  popup([{ label: "Rename…", run: rename }, { label: "Delete", run: remove }], e.clientX, e.clientY, 0);
}
function markerFlag(m, i) {
  const rename = () => valueBox("marker name", m.name, (v) => d("markers.edit", { id: m.id, name: v.trim() }, "ruler"));
  return h("span", { cls: "marker", style: { left: sx(m.start) + "px" }, title: "Click: go there. Drag: move. Double-click: select the section (Shift: extend). Right-click: rename, delete",
    onclick: (e) => e.stopPropagation(),
    oncontextmenu: (e) => itemMenu(e, rename, () => d("markers.delete", { id: m.id }, "ruler")),
    onmousedown: (e) => {
      if (e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();
      const el = e.currentTarget, x0 = e.clientX, dbl = e.detail === 2, shift = e.shiftKey;
      let at = m.start, moved = false;
      follow(e, (dx, dy, ev) => {
        if (!moved && Math.abs(ev.clientX - x0) < 3) return;
        moved = true; at = Math.max(0, snap(m.start + dx * S.view.samplesPerPx));
        el.style.left = sx(at) + "px"; showPos(ev, posText(at));
      }, (ok) => {
        if (!ok) { el.style.left = sx(m.start) + "px"; return; }
        if (moved) d("markers.edit", { id: m.id, start: at }, "ruler drag");
        else if (dbl || shift) selectSection(m, shift);
        else d("markers.recall", { number: i + 1 }, "ruler");
      });
    } }, m.name);
}
function clipMarks(c) {
  return (c.markers || []).filter((m) => m.t >= 0 && m.t < c.length).map((m) => {
    const rename = () => valueBox("clip marker name", m.name, (v) => d("clip.marker_set", { clip: c.id, marker: m.id, name: v.trim() || m.name }, "clip marker"));
    return h("span", { cls: "cmark", style: { left: m.t / S.view.samplesPerPx + "px" }, title: "Clip marker. Double-click: rename. Right-click: delete",
      onmousedown: (e) => { e.stopPropagation(); if (e.button === 0 && e.detail === 2) rename(); },
      ondblclick: (e) => e.stopPropagation(),
      oncontextmenu: (e) => itemMenu(e, rename, () => d("clip.marker_set", { clip: c.id, marker: m.id, name: null }, "clip marker")) }, m.name);
  });
}
let HOVER = null; // the position under the pointer, over a track
addEventListener("mousemove", (e) => { const lane = e.target.closest?.("#tracks-scroll .lane"); HOVER = lane ? xs(e.clientX - lane.getBoundingClientRect().left) : null; });
// M: with clips selected, a marker inside each (under the pointer, else at the cursor, else at the clip start); else a song marker.
function addMarker() {
  const cursor = S.transport.playing ? S.transport.playhead : S.edit.selection.start;
  const clips = [...S.edit.selectedClips].map((id) => Core.findClip(id)?.[1]).filter(Boolean);
  if (!clips.length) return d("markers.add", { at: Math.round(cursor) }, "key M");
  const inside = (c, at) => at !== null && at >= c.start && at < c.start + c.length;
  const under = clips.filter((c) => inside(c, HOVER));
  for (const c of under.length ? under : clips) {
    const at = inside(c, HOVER) ? snap(HOVER) : inside(c, cursor) ? cursor : c.start;
    d("clip.marker_add", { clip: c.id, at: Math.min(c.length - 1, Math.max(0, at - c.start)) }, "key M");
  }
}
// ---- Song lane: the tempo curve, with time signature, key and chord flags on bar lines. ----
function songLane() {
  const lane = h("div", { cls: "ruler-lane song", title: "Tempo: click the line to add a point, drag it, double-click to delete. Right-click: time signature, key or chord at that bar" });
  const spBar = Core.samplesPerBar(), flagBox = (f) => valueBox({ meter: "time signature", key: "key", chord: "chord" }[f.kind], f.text, (v) => d("session.flag_set", { ...f, id: f.id || undefined, text: v }, "song lane"));
  const stop = (e) => e.stopPropagation();
  lane.onclick = stop; lane.ondblclick = stop;
  lane.append(...meterFlags().map((f) => h("span", { cls: "sflag " + f.kind, style: { left: sx(f.bar * spBar) + "px" },
    onmousedown: (e) => { e.stopPropagation(); if (e.button === 0 && e.detail === 2) flagBox(f); },
    oncontextmenu: (e) => itemMenu(e, () => flagBox(f), () => d("session.flag_set", { ...f, text: null }, "song lane")) }, f.text)),
    ...tempoPoints().map((p) => h("span", { cls: "tempo-value", style: { left: sx(p.t) + "px" } }, String(+p.v.toFixed(1)))));
  requestAnimationFrame(() => {
    if (!lane.isConnected) return;
    const cv = makeCurve({ host: lane, kind: "tempo", pts: tempoPoints(), def: S.session.bpm, top: 18, h: lane.clientHeight - 22, width: lane.clientWidth, toX: sx,
      toT: (x) => Math.max(0, Math.round(xs(x))), t0: 0, t1: Core.sessionEnd() * 1.15, commit: (points) => d("session.tempo_curve_set", { points }, "song lane") });
    lane.onmousedown = (e) => {
      e.stopPropagation();
      if (e.button !== 0) return;
      const r = lane.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, hit = cv.hit(x, y);
      if (hit) cv.down(e, x, y, hit);
    };
  });
  lane.oncontextmenu = (e) => {
    e.preventDefault(); e.stopPropagation(); closeMenus(); openMenu = "dropdown";
    const bar = Math.max(0, Math.floor(xs(e.clientX - lane.getBoundingClientRect().left) / spBar));
    popup([["meter", "Time Signature", "7/8"], ["key", "Key", "A minor"], ["chord", "Chord", "Am7"]].map(([kind, name, eg]) => ({ label: `Add ${name} at bar ${bar + 1}…`, run: () => flagBox({ kind, bar, text: eg }) })), e.clientX, e.clientY, 0);
  };
  return lane;
}
// Tab: the next (or previous) clip edge on the selected tracks; with transients, hits and notes.
function tabStops(t, transients) {
  const out = t.clips.flatMap((c) => [c.start, c.start + c.length]);
  if (!transients) return out;
  const beat = Core.samplesPerBeat();
  for (const c of t.clips) {
    if (c.kind === "Midi") out.push(...c.notes.map((n) => c.start + n[1] / 960 * beat));
    else for (let s = Math.ceil(c.start / (beat / 4)) * beat / 4; s < c.start + c.length; s += beat / 4) if (env(t.name, s + 50) - env(t.name, s - 50) > 0.2) out.push(s); // demo waveform
  }
  return out;
}
const nextStop = (list, from, back) => (back ? Math.max(...list.filter((x) => x < from - 1), -Infinity) : Math.min(...list.filter((x) => x > from + 1), Infinity));
Core.registerUi({ "edit.tab": ({ back = false, transients = false } = {}) => {
  const tracks = visTracks().filter((t) => !S.edit.selectedTracks.size || S.edit.selectedTracks.has(t.id));
  const to = nextStop(tracks.flatMap((t) => tabStops(t, transients)), S.edit.selection.start, back);
  if (!Number.isFinite(to)) return { ok: false, note: "no further stop" };
  const at = Math.round(to), span = (($("#center").clientWidth || 1000) - 150) * S.view.samplesPerPx;
  S.edit.selection = { start: at, end: at }; S.edit.selectedClips = new Set();
  if (at < V.scrollX || at > V.scrollX + span) V.scrollX = Math.max(0, at - span / 2);
  return { at };
} });
// ---- MIDI clips: linked copies and copied note attributes. ----
let ATTRS = null;
const midiSelected = () => [...S.edit.selectedClips].filter((id) => Core.findClip(id)?.[1].kind === "Midi");
const pasteAttrs = (what, clips, src) => d("midi.paste_attributes", { from: ATTRS, what, clips }, src);
function clipItems(clips, src) {
  const c = Core.findClip(clips[0])?.[1], none = !c;
  return [
    { label: "Duplicate Linked", disabled: none, run: () => d("clip.duplicate_linked", { clips }, src) },
    { label: "Make Unique", disabled: !c?.link, run: () => d("clip.make_unique", { clips }, src) },
    { label: "Copy Note Attributes", disabled: none, run: () => { ATTRS = structuredClone(c.notes); } },
    ...[["velocity", "Velocity"], ["length", "Lengths"], ["timing", "Timing"], ["all", "All Note Attributes"]]
      .map(([what, name]) => ({ label: "Paste " + name, disabled: none || !ATTRS, run: () => pasteAttrs(what, clips, src) })),
  ];
}
// ", ." move the selected clips by one grid step (Ctrl: 1 ms) and say how far.
let nudgeTag = 0;
function nudge(dir, fine, src) {
  const by = dir * Math.round(fine ? Core.SR / 1000 : gridSamples());
  const ids = [...S.edit.selectedClips].filter((id) => Core.findClip(id)), { start, end } = S.edit.selection;
  let at;
  if (ids.length) {
    if (d("edit.move_clips", { clips: ids, by }, src).ok === false) return;
    const spans = ids.map((id) => Core.findClip(id));
    at = Math.min(...spans.map(([, c]) => c.start));
    selectRange([...new Set(spans.map(([t]) => t.id))], at, Math.max(...spans.map(([, c]) => c.start + c.length)), src);
  } else {
    at = Math.max(0, start + by);
    d("edit.select", { start: at, end: at + end - start }, src);
  }
  const el = (ids.length && document.querySelector(`.clip[data-clip="${ids[0]}"]`)) || $("#ph-arrow"), r = el.getBoundingClientRect();
  showPos({ clientX: r.left, clientY: r.top + 20 }, posText(at), `${dir > 0 ? "+" : "−"}${fine ? "1 ms" : "1 grid step"}`);
  clearTimeout(nudgeTag); nudgeTag = setTimeout(() => $("#postag")?.remove(), 900);
}
// Drag on the rulers: up/down zooms around where the drag started, sideways scrolls.
// Scrub: the playhead follows the pointer (the real app plays the audio under it). Alt-drag on
// the rulers or the tracks scrubs, and so does dragging the playhead.
function scrub(e, src) {
  e.preventDefault(); e.stopPropagation();
  const lane = $(".ruler-lanes"), at = (ev) => Math.max(0, Math.round(xs(ev.clientX - lane.getBoundingClientRect().left)));
  const arrow = $("#ph-arrow");
  arrow?.classList.add("scrubbing");
  const to = (ev) => { scrubMeters(); S.transport.playhead = at(ev); tick(); };
  to(e);
  follow(e, (dx, dy, ev) => to(ev), () => {
    endScrubMeters();
    V.rulerDragged = true; setTimeout(() => { V.rulerDragged = false; }, 0);
    d("transport.locate", { at: S.transport.playhead }, "scrub (" + src + ")");
  });
}
function rulerDown(e) {
  if (e.button !== 0 || e.target.closest(".marker")) return;
  if (e.target.id === "ph-arrow") return scrub(e, "playhead drag");
  if (e.altKey) return scrub(e, "Alt-drag on rulers");
  const x0 = e.clientX, y0 = e.clientY;
  let lastX = x0, lastY = y0;
  V.rulerDragged = false;
  const move = (ev) => {
    if (!V.rulerDragged && Math.abs(ev.clientX - x0) < 3 && Math.abs(ev.clientY - y0) < 3) return;
    V.rulerDragged = true;
    document.body.style.cursor = "zoom-in";
    const dy = ev.clientY - lastY, dx = ev.clientX - lastX;
    lastX = ev.clientX; lastY = ev.clientY;
    if (dy) zoomAround(x0, Math.exp(-dy * 0.01), "ruler drag");
    if (dx) { V.scrollX = Math.max(0, V.scrollX - dx * S.view.samplesPerPx); render(); }
  };
  // The rulers are redrawn during the drag, so the click that follows may not reach them: reset after it.
  const up = () => { removeEventListener("mousemove", move); removeEventListener("mouseup", up); document.body.style.cursor = ""; setTimeout(() => { V.rulerDragged = false; }, 0); };
  addEventListener("mousemove", move); addEventListener("mouseup", up);
}
// Solo: a click plays this track (or group) alone; Shift-click adds it to, or takes it out
// of, the soloed ones.
const soloClick = (e, ids, src) => d("mix.solo", { tracks: ids, exclusive: !e.shiftKey }, src);
const hasAuto = (t) => Object.values(t.auto || {}).some((p) => p.length);
const autoShown = (t) => V.bottom === "automation" && autoTrack()?.id === t.id; // follows the selection
const autoButton = (t) => h("span", { cls: "hb auto" + (autoShown(t) ? " on" : "") + (writes(t) ? " armed" : "") + (hasAuto(t) ? " has" : ""),
  title: writes(t) ? `Automation is in ${t.mixer.automation.toLowerCase()}: fader moves are recorded` : "Show or hide the automation editor" + (hasAuto(t) ? " (this track has automation)" : ""),
  onclick: (e) => { e.stopPropagation(); d("demo.automation_editor", { track: t.id }, "track header"); } }, "Auto");
function recordArmButton(t, source) {
  if (!["Audio", "Instrument", "Midi"].includes(t.kind)) return null;
  const armed = !!t.mixer.arm;
  return h("button", { type: "button", cls: "hb rec" + (armed ? " on" : ""), title: armed ? "Disarm track" : "Arm track",
    "aria-label": "Record arm", "aria-pressed": String(armed),
    onmousedown: (e) => e.stopPropagation(), ondblclick: (e) => e.stopPropagation(),
    onclick: (e) => { e.stopPropagation(); d("mix.record_arm", { tracks: [t.id] }, source); } });
}
function headerButtons(t, mini) {
  const m = t.mixer, k = t.kind;
  // A folder's Solo and Mute act on all its tracks; with its Mix link, so do a member's.
  const f = k === "Folder" ? t : folderOf(t), ms = f ? members(f) : [];
  const group = ms.length && (k === "Folder" || f.link.mix);
  const ids = k === "Folder" ? [t.id, ...ms.map((x) => x.id)] : group ? ms.map((x) => x.id) : [t.id];
  const lit = (key) => (group ? ms.every((x) => x.mixer[key]) : m[key]);
  const hb = (cls, txt, id, on, title = id, click = () => d(id, { tracks: ids }, "track header")) =>
    h("span", { cls: `hb ${cls}${on ? " on" : ""}`, title, onclick: (e) => { e.stopPropagation(); click(e); } }, txt);
  const solo = hb("solo", "S", "mix.solo", lit("solo"), "Solo: this one alone. Shift-click: add to the soloed ones", (e) => soloClick(e, ids, "track header"));
  const mute = hb("mute", "M", "mix.mute", lit("mute"), "Mute");
  return h("div", { cls: "btns" + (mini ? " mini" : "") }, recordArmButton(t, "track header"), solo, mute, autoButton(t));
}
// "Off" is not a mode here: it is the bypass toggle on the automation lane.
const AUTO = ["Read", "Touch", "Latch", "Write"];
const writes = (t) => ["Touch", "Latch", "Write"].includes(t.mixer.automation);
const setAuto = (t, mode, src) => d("mix.automation_mode", { tracks: [t.id], mode: mode.toLowerCase() }, src);
// Right-click on a header: acts on all selected tracks when the clicked one is among them.
function trackMenu(e, t) {
  e.preventDefault(); closeMenus(); openMenu = "dropdown";
  const ids = S.edit.selectedTracks.has(t.id) ? [...S.edit.selectedTracks] : [t.id], n = ids.length > 1 ? ` ${ids.length} Tracks` : "";
  const run = (label, id, p = {}) => ({ label, on: false, run: () => d(id, { tracks: ids, ...p }, "track menu") });
  popup([run((t.frozen ? "Unfreeze" : "Freeze") + n, "track.freeze", { value: !t.frozen }),
    ids.length > 1 ? null : { label: "Rename…", on: false, run: () => valueBox("track name", t.name, (v) => d("track.rename", { track: t.id, name: v.trim() }, "track menu")) },
    ids.length > 1 ? null : { label: "Automation", on: false, run: () => d("demo.automation_editor", { track: t.id }, "track menu") },
    run("Duplicate" + n, "track.duplicate"), run("Hide" + n, "track.hide", { hidden: true }), run("Delete" + n, "track.delete")].filter(Boolean), e.clientX, e.clientY, 0);
}
const nextAuto = (m) => AUTO[(AUTO.indexOf(m) + 1) % AUTO.length].toLowerCase();
function trackRow(t, grid) {
  if (t.kind === "Folder") return folderRow(t, grid);
  const ht = trackHeight(t);
  // Compact headers keep the same track controls. Very short tracks draw clips as plain blocks.
  const head = h("div", { cls: "track-head", style: { height: ht + "px" }, oncontextmenu: (e) => trackMenu(e, t) },
    grip(t),
    h("div", { cls: "body" + (ht <= FOLDED ? " folded" : "") },
      h("div", { cls: "namerow" },
        h("div", { cls: "name", title: "Click: select. Ctrl: add or remove. Shift: range. Then Ctrl+A: all tracks", onclick: (e) => trackClick(e, t) }, t.name),
        t.frozen ? h("span", { cls: "frozen-mark", title: "Frozen. Right-click: unfreeze" }, "❄") : null,
        ht < SMALL ? headerButtons(t, true) : null),
      ht >= MEDIUM ? headerButtons(t) : ht >= SMALL ? headerButtons(t, true) : null));
  head.append(h("div", { cls: "hmeter", "data-track": t.id, title: `Level, ${meterMode()[1]} (fake)` }, h("i")));
  const sel = S.edit.selection;
  const lane = h("div", { cls: "lane", style: { height: ht + "px" } }, ...grid.map((g) => g.cloneNode()));
  if (!t.clips.length) {
    const y = 0.3 + (-t.mixer.volume / 60) * 0.7;
    lane.append(h("span", { cls: "autolabel" }, t.view), h("div", { cls: "auto-line", style: { top: y * ht + "px" } }));
  } else {
    for (const c of t.clips) {
      const clip = h("div", { cls: "clip" + (S.edit.selectedClips.has(c.id) ? " sel" : ""), "data-clip": c.id, "data-track": t.id,
        style: { left: sx(c.start) + "px", width: c.length / S.view.samplesPerPx + "px", background: rgb(t.color.map((v) => v * 0.35)) },
        ondblclick: () => selectRange([t.id], c.start, c.start + c.length, "clip") },
        h("div", { cls: "cbar", title: c.link ? "Linked clip: note edits apply to every copy. Drag to move" : "Drag to move the clip" }, (c.link ? "⛓ " : "") + c.name), h("canvas"), ...clipMarks(c),
        c.length / S.view.samplesPerPx >= 24 ? [h("div", { cls: "trim l", title: "Drag to trim the start" }), h("div", { cls: "trim r", title: "Drag to trim the end" })] : null);
      lane.append(clip);
    }
  }
  lane.append(h("div", { cls: "playhead", style: { left: sx(S.transport.playhead) + "px", display: S.transport.playing ? "" : "none" } }));
  lane.onmousedown = (e) => laneDown(e, t, lane);
  if (t.kind === "Instrument") lane.oncontextmenu = (e) => {
    e.preventDefault(); closeMenus(); openMenu = "dropdown";
    const hit = e.target.closest(".clip");
    if (hit) {
      const id = +hit.dataset.clip, sel = midiSelected();
      return popup(clipItems(sel.includes(id) ? [id, ...sel.filter((x) => x !== id)] : [id], "right-click"), e.clientX, e.clientY, 0);
    }
    const at = snap(laneAt(e, lane)), sel = S.edit.selection, inSel = S.edit.selectedTracks.has(t.id) && sel.end > sel.start && at >= sel.start && at <= sel.end;
    popup([{ label: inSel ? "New MIDI Clip from Selection" : "New MIDI Clip (1 bar)", run: () => (inSel ? newClipsFromSelection("right-click") : newMidiClip(t.id, at, null, "right-click")) }], e.clientX, e.clientY, 0);
  };
  // A file dragged from the Files tab lands where it is dropped (audio tracks only).
  lane.ondragover = (e) => { if (t.kind === "Audio" && e.dataTransfer.types.includes("text/x-sc-source")) { e.preventDefault(); lane.classList.add("drop"); } };
  lane.ondragleave = () => lane.classList.remove("drop");
  lane.ondrop = (e) => { e.preventDefault(); lane.classList.remove("drop"); d("clip.place_source", { source: +e.dataTransfer.getData("text/x-sc-source"), track: t.id, at: snap(laneAt(e, lane)) }, "files drag"); };
  lane.onmousemove = (e) => {
    if (dragging) return;
    const j = jointAt(e, t, lane);
    lane.classList.toggle("joint-on", !!j);
    lane.querySelector(".joint")?.remove();
    if (j) lane.append(h("div", { cls: "joint", style: { left: sx(j[1].start) + "px" } }));
    lane.style.cursor = j ? "col-resize" : e.target.closest(".cbar") ? "grab" : movableAt(t, laneAt(e, lane)) ? "grab" : "";
  };
  lane.onmouseleave = () => { if (!dragging) { lane.classList.remove("joint-on"); lane.querySelector(".joint")?.remove(); } };
  const f = folderOf(t);
  if (f) {
    head.style.boxShadow = `inset 4px 0 0 ${rgb(f.color)}`;
    head.querySelector(".namerow").append(h("span", { cls: "hidebtn", title: `Take out of ${f.name}`, onclick: () => d("track.remove_from_folder", { tracks: [t.id] }, "track header") }, "out"));
  }
  return h("div", { cls: "track" + (S.edit.selectedTracks.has(t.id) ? " sel" : "") + (f ? " member" : "") + (t.frozen ? " frozen" : "") + (ht < SMALL ? " short" : ""), "data-track": t.id }, head, lane,
    h("div", { cls: "resize", title: "Drag to resize; all selected tracks follow. Smallest = folded. Double-click: fit. F: fit all", onmousedown: (e) => resizeDown(e, t) }));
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
    // The tracks the Mix graph adds (graph.js).
    case "Toms": return Math.exp(-((beat * 2) % 1) * 8) * 0.8;
    case "Overheads": return 0.2 + 0.4 * Math.exp(-((beat * 2) % 1) * 5);
    case "Gtr L": case "Gtr R": return Math.exp(-((beat * 2) % 1) * 2) * (0.4 + 0.3 * rand(Math.floor(beat * 2) + name.length));
    case "Vox": case "Double": case "Harm Hi": case "Harm Lo": return b % 8 === 7 ? 0.03 : 0.25 + 0.5 * rand(Math.floor(beat * 3)) * Math.abs(Math.sin(f * 3.1));
    default: return 0.22 + 0.06 * Math.sin(beat);
  }
}
function drawClips() {
  document.querySelectorAll(".clip").forEach((el) => {
    const t = S.session.tracks.find((x) => x.id === +el.dataset.track), c = t.clips.find((x) => x.id === +el.dataset.clip);
    paintClip(el.querySelector("canvas"), t, c, Math.max(1, el.clientWidth), el.clientHeight);
  });
}
function paintClip(cv, t, c, w, ht) {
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
  const title = { automation: "Automation", midi: "MIDI Editor", memory: "Memory Locations", history: "Undo History", files: "Files" }[V.bottom];
  let tools, content;
  if (V.bottom === "automation") content = autoBox();
  else if (V.bottom === "midi") {
    const [t, c] = midiClip() || [midiTrack(), null];
    const b = (label, id, p) => tbtn(label, id, p, false, "", id);
    content = rollBox();
  } else if (V.bottom === "memory") {
    tools = [h("b", {}, "MEMORY LOCATIONS"), h("span", { cls: "info" }, ""), tbtn("+ New", "markers.add")];
    content = h("table", { cls: "ptable" }, h("tr", {}, h("th", {}, "#"), h("th", {}, "Name"), h("th", {}, "Location"), h("th", {}, "Min:Secs")),
      ...S.session.markers.map((m, i) => h("tr", { style: { cursor: "pointer" }, onclick: () => d("markers.recall", { number: i + 1 }, "memory locations") },
        h("td", {}, String(i + 1)), h("td", {}, m.name), h("td", {}, (({ bar, beat, ticks }) => `${bar}| ${beat}| ${String(ticks).padStart(3, "0")}`)(Core.barsBeats(m.start))), h("td", {}, Core.minSecs(m.start)))));
  } else if (V.bottom === "files") {
    // Imported files: drag one onto an audio track, or place it at the insertion point.
    const srcs = Core.sources(), sel = [...S.edit.selectedTracks].map((id) => S.session.tracks.find((t) => t.id === id)).find((t) => t && t.kind === "Audio");
    const unused = srcs.filter((s) => !s.used).length;
    tools = [h("b", {}, "FILES"), h("span", { cls: "info" }, `${srcs.length} files · ${unused} unused · drag a file onto an audio track`),
      h("button", { cls: "tbtn", disabled: !unused, title: "Remove files no clip uses", onclick: () => d("demo.stub", { title: "Clear unused files" }, "files") }, "Clear unused…")];
    content = h("table", { cls: "ptable files" }, h("tr", {}, h("th", {}, "File"), h("th", {}, "Channels"), h("th", {}, "Length"), h("th", {}, "Used"), h("th", {}, "")),
      ...srcs.map((s) => h("tr", { draggable: "true", title: "Drag onto an audio track",
        ondragstart: (e) => { e.dataTransfer.setData("text/x-sc-source", String(s.id)); e.dataTransfer.effectAllowed = "copy"; } },
        h("td", {}, h("b", {}, s.name)), h("td", {}, s.channels + "ch"), h("td", {}, Core.minSecs(s.length)),
        h("td", { cls: s.used ? "" : "unused" }, s.used ? `${s.used} clips` : "unused"),
        h("td", {}, h("button", { cls: "tbtn", disabled: !sel, title: sel ? `At the insertion point on ${sel.name}` : "Select an audio track first",
          onclick: () => d("clip.place_source", { source: s.id, track: sel.id, at: S.edit.selection.start }, "files") }, "Place on selected track")))));
  } else {
    tools = [h("b", {}, "UNDO HISTORY"), h("span", { cls: "info" }, `${S.undo.length} steps`), tbtn("Undo", "edit.undo"), tbtn("Redo", "edit.redo")];
    content = h("table", { cls: "ptable" }, h("tr", {}, h("th", {}, "#"), h("th", {}, "Operation")),
      ...S.undo.map((u, i) => h("tr", { cls: i === S.undo.length - 1 ? "cur" : "" }, h("td", {}, String(i + 1)), h("td", {}, u.label))),
      ...[...S.redo].reverse().map((u) => h("tr", { cls: "undone" }, h("td", {}, "–"), h("td", {}, u.label))));
  }
  const bar = { midi: midiBar, automation: autoBar }[V.bottom];
  el.classList.toggle("midi", !!bar);
  // The editors have one row (tab, what is shown, actions); the other panels a tab row and a tool row.
  const row = bar ? [h("div", { cls: "docrow mtools" }, h("div", { cls: "doctab" }, title), ...bar())]
    : [h("div", { cls: "docrow" }, h("div", { cls: "doctab" }, title)), h("div", { cls: "mtools" }, ...tools)];
  // The panel is rebuilt on every command: keep where its lists were scrolled.
  const kept = el.dataset.panel === V.bottom ? [".content", ".ae-stack"].map((q) => [q, el.querySelector(q)?.scrollTop]) : [];
  el.replaceChildren(split, ...row, h("div", { cls: "content" }, content));
  el.dataset.panel = V.bottom;
  for (const [q, top] of kept) if (top) el.querySelector(q).scrollTop = top;
  if (V.bottom === "midi") drawRoll();
  if (V.bottom === "automation") drawAutoEditor();
}
// ---- Curves without a tool: clip gain lines and automation lanes ----
// Points {t, v, c}: t in samples, v in the curve's unit, c the bend of the segment to the
// next point (-1..1): each segment is a 3-point curve through its ends and a bend handle at
// its middle. Gestures: click the line to add a point; drag a point; drag a segment up/down;
// drag the middle handle to bend; double-click or Alt-click a point to delete it. In an
// automation lane, a drag on empty space draws freehand. One commit per gesture.
const CURVES = { mix: { lo: 0, hi: 100, unit: " %", name: "Mix" }, mute: { lo: 0, hi: 1, unit: "", name: "Mute" }, tempo: { lo: 40, hi: 220 }, volume: { lo: -60, hi: 12, unit: " dB", name: "Volume" }, pan: { lo: -100, hi: 100, unit: "", name: "Pan" }, gain: { lo: -60, hi: 12, unit: " dB", name: "Clip gain" } };
const SVGNS = "http://www.w3.org/2000/svg";
function curveAt(pts, t, def, span) {
  if (!pts.length) return def;
  if (t <= pts[0].t) return pts[0].v;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    if (t <= b.t) { const u = (t - a.t) / Math.max(1, b.t - a.t); return a.v + (b.v - a.v) * u + (a.c || 0) * 4 * u * (1 - u) * span / 2; }
  }
  return pts[pts.length - 1].v;
}
// o: {host, kind, pts, def, top, h, width, toX, toT, t0, t1, commit(pts, label), freehand}
function makeCurve(o) {
  const k = o.range || CURVES[o.kind], span = k.hi - k.lo;
  const y = (v) => o.top + (k.hi - v) / span * o.h, vy = (yy) => Math.min(k.hi, Math.max(k.lo, k.hi - (yy - o.top) / o.h * span));
  const at = (pts, t) => o.kind === "mute" ? ([...pts].reverse().find((p) => p.t <= t) || pts[0])?.v ?? o.def : Math.min(k.hi, Math.max(k.lo, curveAt(pts, t, o.def, span)));
  const svg = document.createElementNS(SVGNS, "svg");
  svg.setAttribute("class", "curve " + o.kind);
  const draw = (pts) => {
    let dd = "";
    const step = o.kind === "mute" ? Math.round : (v) => v; // mute is on or off
    for (let x = 0; x <= o.width + 3; x += 3) dd += `${dd ? "L" : "M"}${x},${y(step(at(pts, o.toT(x)))).toFixed(1)}`;
    const marks = pts.map((p) => `<circle class="pt" cx="${o.toX(p.t)}" cy="${y(p.v)}" r="3"/>`).join("")
      + (o.kind === "mute" ? [] : pts.slice(0, -1)).map((p, i) => { const m = (p.t + pts[i + 1].t) / 2; return `<circle class="bend" cx="${o.toX(m)}" cy="${y(at(pts, m))}" r="2.5"/>`; }).join("");
    svg.innerHTML = `<path d="${dd}"/>${marks}`;
  };
  draw(o.pts);
  o.host.append(svg);
  const hit = (x, yy, pts = o.pts) => {
    for (let i = 0; i < pts.length; i++) if (Math.abs(o.toX(pts[i].t) - x) <= 5 && Math.abs(y(pts[i].v) - yy) <= 5) return { type: "point", i };
    for (let i = 0; o.kind !== "mute" && i < pts.length - 1; i++) { const m = (pts[i].t + pts[i + 1].t) / 2; if (Math.abs(o.toX(m) - x) <= 5 && Math.abs(y(at(pts, m)) - yy) <= 5) return { type: "bend", i }; }
    return Math.abs(yy - y(at(pts, o.toT(x)))) <= 4 ? { type: "line" } : null;
  };
  const down = (e, x, yy, hh) => {
    e.preventDefault(); e.stopPropagation();
    const pts = o.pts.map((p) => ({ ...p }));
    let live = pts;
    const done = (label) => (ok, moved) => { if (ok && moved) o.commit(live, label); else draw(o.pts); };
    if (!hh) { // freehand (automation lanes)
      const drawn = [];
      return follow(e, (dx, dy) => {
        const t = o.toT(x + dx);
        if (!drawn.length || Math.abs(o.toX(drawn[drawn.length - 1].t) - (x + dx)) >= 6) drawn.push({ t, v: vy(yy + dy), c: 0 });
        const lo = Math.min(...drawn.map((p) => p.t)), hi = Math.max(...drawn.map((p) => p.t));
        live = [...pts.filter((p) => p.t < lo || p.t > hi), ...drawn.map((p) => ({ ...p }))].sort((a, b) => a.t - b.t);
        draw(live);
      }, done("Draw Automation"));
    }
    if (hh.type === "point") {
      const i = hh.i;
      if (e.detail === 2) return o.commit(pts.filter((_, j) => j !== i), "Delete Point");
      return follow(e, (dx, dy) => {
        live = pts.map((p) => ({ ...p }));
        const lo = Math.max(o.t0, i ? pts[i - 1].t + 1 : o.t0), hi = Math.min(o.t1, i < pts.length - 1 ? pts[i + 1].t - 1 : o.t1);
        live[i].t = Math.min(hi, Math.max(lo, o.toT(o.toX(pts[i].t) + dx))); live[i].v = vy(y(pts[i].v) + dy);
        draw(live);
      }, done("Move Point"));
    }
    if (hh.type === "bend") {
      const i = hh.i, a = pts[i], b = pts[i + 1], m = (a.t + b.t) / 2, ym = y(at(pts, m));
      return follow(e, (dx, dy) => {
        live = pts.map((p) => ({ ...p }));
        live[i].c = Math.min(1, Math.max(-1, (vy(ym + dy) - (a.v + b.v) / 2) / (span / 2)));
        draw(live);
      }, done("Bend Curve"));
    }
    // On the line: a click adds a point; a drag moves the segment up or down.
    const t = o.toT(x);
    const base = pts.length >= 2 ? pts : [{ t: o.t0, v: at(pts, o.t0), c: 0 }, { t: o.t1, v: at(pts, o.t1), c: 0 }];
    let s = base.findIndex((p, j) => j < base.length - 1 && t >= p.t && t <= base[j + 1].t);
    follow(e, (dx, dy) => {
      live = base.map((p) => ({ ...p }));
      const dv = vy(yy + dy) - vy(yy), idx = s < 0 ? [t < base[0].t ? 0 : base.length - 1] : [s, s + 1];
      idx.forEach((j) => { live[j].v = Math.min(k.hi, Math.max(k.lo, base[j].v + dv)); });
      draw(live);
    }, (ok, moved) => {
      if (!ok) return draw(o.pts);
      if (moved) return o.commit(live, "Move Segment");
      o.commit([...pts, { t, v: at(pts, t), c: 0 }].sort((a, b) => a.t - b.t), "Add Point");
    });
  };
  return { hit, down, draw };
}
// ---- Automation editor: one large curve in the bottom panel ----
// Its time axis is the timeline's (same left edge, width, scroll and zoom). It follows the
// track selection, and shows the track's clips faintly behind the curve.
// The stack left of the curve is the track's signal path, top to bottom; the fader is the last
// block, always there. The editor shows the curve of the block picked in it.
const PICKED = new Map(); // track id -> picked block key ("volume" is the fader)
const KIND = { gain: "volume", pan: "pan", mute: "mute", plugin: "mix" };
const PLUGINS = ["EQ7", "Comp", "Satur", "Chorus", "Plate", "Max"];
const blockKey = (b) => "b" + b.id;
// A node that is not on the track's line (a branch, or another parameter), while it is being edited.
const offBlock = (t) => (V.offNode?.track === t.id && !Core.chainOf(t).some((b) => String(b.id) === V.offNode.key) ? Mixer.block(V.offNode.key) : null);
function picked(t) {
  const b = [...Core.chainOf(t), offBlock(t)].find((x) => x && blockKey(x) === PICKED.get(t.id));
  if (!b) return { key: "volume", kind: "volume", flat: t.mixer.volume };
  return { key: blockKey(b), b, kind: KIND[b.type], flat: b.value ?? (b.type === "plugin" ? 100 : 0) };
}
const TICKS = { volume: [[12, "+12 dB"], [0, "0 dB"], [-12, "-12"], [-24, "-24"], [-36, "-36"], [-48, "-48"], [-60, "-60"]],
  pan: [[100, "100 R"], [50, "50"], [0, "C"], [-50, "50"], [-100, "100 L"]], mute: [[1, "muted"], [0, "playing"]], mix: [[100, "100 %"], [50, "50"], [0, "0"]] };
const AE_PAD = 10; // px above and below the curve's range
function autoTrack() {
  const sel = S.edit.selectedTracks, all = S.session.tracks;
  if (!sel.has(V.autoTrack) && sel.size) V.autoTrack = [...sel][0];
  return all.find((t) => t.id === V.autoTrack) || all[0];
}
const flatText = (kind, v) => (kind === "volume" ? `${v > 0 ? "+" : ""}${(+v).toFixed(1)} dB` : kind === "pan" ? (v ? `${Math.abs(Math.round(v))} ${v > 0 ? "R" : "L"}` : "C")
  : kind === "mute" ? (v ? "muted" : "playing") : Math.round(v) + " %");
function pickBlock(t, key) { PICKED.set(t.id, key); render(); }
// Drag a block up or down to reorder; the fader stays last.
function chipDown(e, t, b) {
  if (e.button !== 0) return;
  e.preventDefault();
  if (t.frozen) return pickBlock(t, blockKey(b));
  const chip = e.currentTarget, others = [...chip.parentElement.querySelectorAll(".blk[data-block]")].filter((x) => x !== chip);
  let to = null;
  follow(e, (dx, dy, ev) => {
    chip.style.transform = `translateY(${dy}px)`; chip.classList.add("dragging");
    to = others.filter((x) => { const r = x.getBoundingClientRect(); return ev.clientY > r.top + r.height / 2; }).length;
  }, (ok, moved) => {
    chip.style.transform = ""; chip.classList.remove("dragging");
    if (!ok) return;
    if (!moved) return pickBlock(t, blockKey(b));
    if (to !== null && to !== Core.chainOf(t).indexOf(b)) d("chain.move", { track: t.id, block: b.id, to }, "chain drag");
  });
}
function chipMenu(e, t, b) {
  e.preventDefault();
  if (t.frozen) return; closeMenus(); openMenu = "dropdown";
  const run = (label, id, p = {}) => ({ label, on: false, run: () => d(id, { track: t.id, block: b.id, ...p }, "chain menu") });
  popup([{ label: "Rename…", on: false, run: () => valueBox("block name", b.name, (v) => d("chain.set", { track: t.id, block: b.id, name: v.trim() || b.name }, "chain menu")) },
    run(b.bypass ? "Enable" : "Bypass", "chain.set", { bypass: !b.bypass }), run("Duplicate", "chain.duplicate"), run("Remove", "chain.remove")], e.clientX, e.clientY, 0);
}
function addBlockItems(t) {
  const add = (label, type, plugin) => ({ label, on: false, run: () => { const r = d("chain.add", { track: t.id, type, plugin }, "chain +"); pickBlock(t, "b" + r.block); } });
  return [add("Gain", "gain"), add("Pan", "pan"), add("Mute", "mute"), ...PLUGINS.map((p) => add("Plug-in: " + p, "plugin", p))];
}
// The picked block's value when it has no curve: drag up/down, double-click to type.
function flatBox(t, at) {
  const { kind, flat, b, key } = at, k = CURVES[kind];
  if (t.auto?.[key]?.length) return h("span", { cls: "flat curved", title: "This block follows its curve" }, "curve");
  if (t.frozen) return h("span", { cls: "flat curved", title: "Frozen" }, flatText(kind, flat));
  const set = (v) => { const value = Math.min(k.hi, Math.max(k.lo, kind === "mute" ? Math.round(v) : Math.round(v * 10) / 10));
    return b ? d("chain.set", { track: t.id, block: b.id, value }, "block value") : d("mix.volume", { tracks: [t.id], db: value }, "block value"); };
  return h("span", { cls: "flat", title: "Value of this block. Drag up or down; double-click to type", ondblclick: () => valueBox((b?.name || "Fader") + " value", String(flat), (v) => (Number.isFinite(+v) ? set(+v) : { ok: false })),
    onmousedown: (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const el = e.currentTarget;
      let v = flat;
      follow(e, (dx, dy) => { v = Math.min(k.hi, Math.max(k.lo, flat - dy * (k.hi - k.lo) / 200)); el.textContent = flatText(kind, kind === "mute" ? Math.round(v) : v); },
        (ok, moved) => { if (ok && moved) set(v); else el.textContent = flatText(kind, flat); });
    } }, flatText(kind, flat));
}
function graphCurve() {
  const view = V.graphAuto;
  if (!view) return null;
  const a = Mixer.node(view.id), n = Mixer.node(view.to);
  if (!a || !n || !Mixer.params(n).includes(view.param) || !Mixer.drivers(n.id, view.param).some((c) => c.from === a.id)) return null;
  const [lo, hi, unit] = Mixer.range(n, view.param), scale = unit === "pan" ? 100 : 1;
  const clips = S.session.tracks.flatMap((t) => t.clips);
  const clip = clips.find((c) => c.id === view.clip);
  const points = clip ? clip.automation?.[a.id] || [] : a.points;
  const frozen = !!Mixer.trackOf(Mixer.owner(n))?.frozen;
  return { view, a, n, clip, clips, points, frozen, range: { lo: lo * scale, hi: hi * scale, unit: unit ? " " + unit : "" },
    kind: unit === "on" ? "mute" : "parameter", def: (view.param === "amount" ? n.amount : n.params[view.param]) * scale };
}
function autoBar() {
  const graph = graphCurve();
  if (graph) {
    const { view, a, n, clip, clips, frozen } = graph;
    const available = clips.filter((c) => c === clip || c.automation?.[a.id]?.length || S.edit.selectedClips.has(c.id));
    const layered = Mixer.automationLinks(n.id).filter((c) => c.param === view.param).length > 1;
    return [h("span", { cls: "info" }, Mixer.label(n) + " · " + view.param + (layered ? " · " + Mixer.label(a) : "")),
      h("button", { cls: "tbtn" + (!clip ? " on" : ""), onclick: () => { delete view.clip; render(); } }, "Arrangement"),
      h("button", { cls: "tbtn" + (clip ? " on" : ""), disabled: !available.length,
        title: available.length ? "Choose a clip for this curve" : "Select a clip in the timeline",
        onclick: (e) => choose(e, available.map((c) => c.id), clip?.id, (id) => { view.clip = id; render(); }, (id) => available.find((c) => c.id === id).name) }, clip ? "Follow clip · " + clip.name : "Follow clip"),
      frozen ? h("span", {}, "Frozen") : null];
  }

  const t = autoTrack();
  if (!t) return [];
  const at = picked(t), off = t.mixer.automation === "Off";
  return [h("span", { cls: "info" }, h("i", { cls: "swatch", style: { background: rgb(t.color) } }), t.name),
    t.frozen ? h("button", { cls: "tbtn thaw", title: "The track is frozen, and so is its automation", onclick: () => d("track.freeze", { tracks: [t.id], value: false }, "automation editor") }, "❄ Frozen · Unfreeze") : null,
    flatBox(t, at),
    h("button", { cls: "tbtn", disabled: !!t.frozen || (t.auto?.[at.key]?.length || 0) < 3, title: "Fit the curve (or the picked stretch) with fewer points", onclick: () => simplifyCurve(t, V.tolerance || "Medium") }, "Simplify"),
    h("button", { cls: "tbtn", title: "Simplify tolerance", onmousedown: (e) => e.stopPropagation(), onclick: (e) => { e.stopPropagation(); choose(e, Object.keys(TOLERANCES), V.tolerance || "Medium", (v) => { V.tolerance = v; render(); }); } }, (V.tolerance || "Medium") + " ▾"),
    h("button", { cls: "tbtn" + (writes(t) ? " armed" : ""), disabled: !!t.frozen, title: "Automation mode (writes to the fader)", onmousedown: (e) => e.stopPropagation(),
      onclick: (e) => { e.stopPropagation(); choose(e, AUTO, t.mixer.automation, (v) => setAuto(t, v, "automation editor"), (v) => v.toLowerCase()); } }, (off ? "read" : t.mixer.automation.toLowerCase()) + " ▾"),
    h("button", { cls: "tbtn bypass" + (off ? " on" : ""), disabled: !!t.frozen, title: "Ignore this track's automation", onclick: () => setAuto(t, off ? "Read" : "Off", "automation editor") }, "⏻")];
}
function stack(t) {
  const at = picked(t);
  const dot = (key) => ((t.auto?.[key] || []).length ? " has" : "");
  const chips = Core.chainOf(t).map((b) => h("button", { cls: `tbtn param blk ${b.type}` + (at.key === blockKey(b) ? " on" : "") + (b.bypass ? " bypassed" : "") + dot(blockKey(b)), "data-block": b.id,
    title: "Click: edit. Drag: reorder. Right-click: rename, bypass, duplicate, remove", onmousedown: (e) => chipDown(e, t, b), oncontextmenu: (e) => chipMenu(e, t, b) }, b.name));
  // The signal goes down: an arrow between each step, with "+ Add" where a new block lands.
  const flow = () => h("span", { cls: "flow" }, "↓");
  const fader = h("button", { cls: "tbtn param blk last" + (at.key === "volume" ? " on" : "") + dot("volume"), title: "The track's volume. Move it along the chain in the mixer", onclick: () => pickBlock(t, "volume") }, "Fader");
  const mid = Core.faderAt(t) < chips.length, off = offBlock(t);
  if (mid) chips.splice(Core.faderAt(t), 0, fader);
  return h("div", { cls: "ae-stack" }, ...chips.flatMap((c) => [c, flow()]),
    h("button", { cls: "tbtn add", disabled: !!t.frozen, title: "Add a block before the fader", onmousedown: (e) => e.stopPropagation(),
      onclick: (e) => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); menuAt(addBlockItems(t), r.right, r.top); } }, "+ Add"),
    ...(mid ? [] : [flow(), fader]),
    ...(off ? [h("span", { cls: "flow", title: "Not on this line" }, "┄"), h("button", { cls: `tbtn param blk ${off.type}` + (at.key === blockKey(off) ? " on" : ""), title: "Elsewhere in the graph", onclick: () => pickBlock(t, blockKey(off)) }, "↳ " + off.name)] : []));
}
// Points picked with the selection box. Tied to the very list they index: any edit or undo
// replaces it, which drops the selection.
let PICKS = null; // { pts, idx: Set }
const picks = (pts) => (PICKS && PICKS.pts === pts ? PICKS.idx : new Set());
// Simplify: fit as few bent segments as stay within the tolerance (a share of the range).
const TOLERANCES = { Fine: 0.01, Medium: 0.03, Coarse: 0.08 };
function simplify(pts, span, tol) {
  const val = (t) => curveAt(pts, t, 0, span);
  const fit = (a, b) => {
    const A = pts[a], B = pts[b], mid = (A.t + B.t) / 2;
    const c = Math.max(-1, Math.min(1, 2 * (val(mid) - (A.v + B.v) / 2) / span));
    const seg = [{ ...A, c }, B], times = [];
    for (let i = 1; i < 32; i++) times.push(A.t + (B.t - A.t) * i / 32);
    for (let i = a + 1; i < b; i++) times.push(pts[i].t);
    const worst = Math.max(0, ...times.map((t) => Math.abs(curveAt(seg, t, 0, span) - val(t))));
    if (b - a < 2) return [{ ...A }];
    if (worst <= tol * span) return [{ ...A, c: +c.toFixed(3) }];
    let split = a + 1, far = -1;
    for (let i = a + 1; i < b; i++) { const e = Math.abs(curveAt(seg, pts[i].t, 0, span) - pts[i].v); if (e > far) { far = e; split = i; } }
    return [...fit(a, split), ...fit(split, b)];
  };
  return pts.length < 3 ? pts : [...fit(0, pts.length - 1), { ...pts[pts.length - 1] }];
}
// The picked stretch when three points or more are picked, else the whole curve.
function simplifyCurve(t, name) {
  const at = picked(t), pts = t.auto?.[at.key] || [], k = CURVES[at.kind], idx = [...picks(pts)].sort((a, b) => a - b);
  const [a, b] = idx.length >= 3 ? [idx[0], idx[idx.length - 1]] : [0, pts.length - 1];
  const part = simplify(pts.slice(a, b + 1), k.hi - k.lo, TOLERANCES[name]);
  d("automation.lane_set", { track: t.id, param: at.key, points: [...pts.slice(0, a), ...part, ...pts.slice(b + 1)], label: "Simplify Curve" }, "automation editor");
}
function deletePicked() {
  const t = autoTrack(), at = t && picked(t), pts = t?.auto?.[at.key], idx = pts && picks(pts);
  if (V.bottom !== "automation" || V.window !== "edit" || t.frozen || !idx?.size) return false;
  d("automation.lane_set", { track: t.id, param: at.key, points: pts.filter((_, i) => !idx.has(i)), label: "Delete Points" }, "automation editor");
  return true;
}
addEventListener("keydown", (e) => {
  if (e.target.closest?.("input")) return;
  const del = (e.key === "Delete" || e.key === "Backspace") && !e.ctrlKey && !e.altKey;
  if (del && deletePicked()) { e.preventDefault(); e.stopImmediatePropagation(); }
  else if (e.key === "Escape" && PICKS && V.bottom === "automation") { PICKS = null; render(); }
}, true);
// Behind a gain curve: the other gain curves, faintly, and their sum where it means something,
// that is between plug-ins (order matters across them).
function drawGains(lane, t, at) {
  const all = [...Core.chainOf(t), { id: 0, type: "gain", fader: true }];
  const gain = (b) => (b.fader ? { pts: t.auto?.volume || [], def: t.mixer.volume } : { pts: t.auto?.[blockKey(b)] || [], def: b.value ?? 0 });
  const mine = all.findIndex((b) => (b.fader ? "volume" : blockKey(b)) === at.key);
  if (mine < 0) return;
  let lo = mine, hi = mine;
  while (lo > 0 && all[lo - 1].type !== "plugin") lo--;
  while (hi < all.length - 1 && all[hi + 1].type !== "plugin") hi++;
  const run = all.slice(lo, hi + 1).filter((b) => b.type === "gain" && !b.bypass), k = CURVES.volume, H = lane.clientHeight - AE_PAD * 2;
  const svg = document.createElementNS(SVGNS, "svg");
  svg.setAttribute("class", "curve gains");
  const path = (cls, f) => {
    let dd = "";
    for (let x = 0; x <= lane.clientWidth + 3; x += 3) dd += `${dd ? "L" : "M"}${x},${(AE_PAD + (k.hi - Math.min(k.hi, Math.max(k.lo, f(Math.max(0, xs(x)))))) / (k.hi - k.lo) * H).toFixed(1)}`;
    const p = document.createElementNS(SVGNS, "path");
    p.setAttribute("class", cls); p.setAttribute("d", dd); svg.append(p);
  };
  const val = (b, s) => { const g = gain(b); return curveAt(g.pts, s, g.def, k.hi - k.lo); };
  all.forEach((b, i) => { if (i !== mine && b.type === "gain" && !b.bypass && gain(b).pts.length) path("other", (s) => val(b, s)); });
  if (run.length > 1 && run.some((b) => gain(b).pts.length || gain(b).def)) path("sum", (s) => run.reduce((n, b) => n + val(b, s), 0));
  lane.append(svg);
}
const autoY = (k, v) => `calc(${AE_PAD}px + (100% - ${AE_PAD * 2}px) * ${(k.hi - v) / (k.hi - k.lo)})`;
function autoBox() {
  const graph = graphCurve();
  if (graph) {
    const k = graph.range, values = graph.kind === "mute" ? [1, 0] : [k.hi, (k.hi + k.lo) / 2, k.lo];
    return h("div", { cls: "autoed" + (graph.frozen ? " frozen" : "") },
      h("div", { cls: "ae-left" }, h("div", { cls: "ae-scale" }, ...values.map((v) => h("span", { style: { top: autoY(k, v) } }, +v.toFixed(2) + k.unit)))),
      h("div", { cls: "lane auto-lane" }, ...values.map((v) => h("div", { cls: "ae-line", style: { top: autoY(k, v) } }))));
  }

  const t = autoTrack();
  if (!t) return h("div", {});
  const param = picked(t).kind, k = CURVES[param];
  return h("div", { cls: "autoed" + (t.mixer.automation === "Off" ? " bypassed" : "") + (t.frozen ? " frozen" : "") },
    h("div", { cls: "ae-left" }, stack(t), h("div", { cls: "ae-scale" }, ...TICKS[param].map(([v, label]) => h("span", { style: { top: autoY(k, v) } }, label)))),
    h("div", { cls: "lane auto-lane" }, ...TICKS[param].map(([v]) => h("div", { cls: "ae-line" + (v === 0 ? " zero" : ""), style: { top: autoY(k, v) } }))));
}
function drawGraphCurve(lane, graph) {
  const { a, clip, points, frozen, kind, range, def } = graph, offset = clip?.start ?? 0;
  const end = clip?.length ?? Infinity, width = lane.clientWidth, height = lane.clientHeight - AE_PAD * 2;
  const toX = (t) => sx(t + offset), toT = (x) => Math.max(0, Math.min(end, Math.round(xs(x) - offset)));
  const options = { host: lane, kind, range, def, top: AE_PAD, h: height, width, t0: 0 };
  if (clip) {
    lane.append(h("div", { cls: "ghost", style: { left: sx(offset) + "px", width: (sx(offset + end) - sx(offset)) + "px" } }, clip.name));
    makeCurve({ ...options, pts: a.points, toX: sx, toT: (x) => Math.max(0, xs(x)), t1: Infinity });
    lane.lastElementChild.classList.add("arrangement-ghost");
  }
  const cv = makeCurve({ ...options, pts: points, toX, toT, t1: end,
    commit: (pts, label) => d("graph.automation_points", { node: a.id, clip: clip?.id, points: kind === "mute" ? pts.map((p) => ({ ...p, v: Math.round(p.v), c: 0 })) : pts, label }, "automation editor") });
  if (clip) lane.lastElementChild.style.clipPath = `inset(0 ${Math.max(0, width - toX(end))}px 0 ${Math.max(0, toX(0))}px)`;
  lane.append(h("div", { cls: "playhead", style: { left: sx(S.transport.playhead) + "px" } }));
  lane.onmousedown = (e) => {
    if (e.button !== 0 || frozen) return;
    const r = lane.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    if (x >= toX(0) && x <= toX(end)) {
      const hit = cv.hit(x, y);
      if (hit || e.shiftKey) return cv.down(e, x, y, hit);
    }
    d("transport.locate", { at: Math.max(0, snap(xs(x))) }, "automation editor");
  };
}

// Runs once the panel is in the page: it needs the ruler's place and the lane's size.
function drawAutoEditor() {
  const box = $("#bottom .autoed"), ruler = $(".ruler-lanes");
  if (!box || !ruler) return;
  const r = ruler.getBoundingClientRect();
  box.style.gridTemplateColumns = `${r.left - box.getBoundingClientRect().left}px ${r.width}px 1fr`;
  const graph = graphCurve();
  if (graph) return drawGraphCurve(box.querySelector(".auto-lane"), graph);
  const t = autoTrack();
  if (!t) return;
  const lane = box.querySelector(".auto-lane"), at0 = picked(t), param = at0.kind, sel = S.edit.selection, spp = S.view.samplesPerPx;
  lane.append(...[...document.querySelectorAll("#tracks-scroll .gridline")].slice(0, 400).filter((g, i, all) => all.findIndex((x) => x.style.left === g.style.left) === i).map((g) => g.cloneNode()));
  if (sel.end > sel.start) lane.append(h("div", { cls: "selrange", style: { left: sx(sel.start) + "px", width: (sel.end - sel.start) / spp + "px" } }));
  for (const c of t.clips || []) {
    const cv = h("canvas"), w = c.length / spp;
    lane.append(h("div", { cls: "ghost", style: { left: sx(c.start) + "px", width: w + "px" } }, h("span", {}, c.name), cv));
    if (sx(c.start) < r.width && sx(c.start) + w > 0) paintClip(cv, t, c, Math.max(1, Math.min(16000, Math.round(w))), cv.clientHeight || lane.clientHeight);
  }
  if (!S.transport.playing && sel.end <= sel.start) lane.append(h("div", { cls: "ae-cursor", style: { left: sx(sel.start) + "px" } }));
  lane.append(h("div", { cls: "playhead", style: { left: sx(S.transport.playhead) + "px", display: S.transport.playing ? "" : "none" } }));
  if (param === "volume") drawGains(lane, t, at0);
  const cv = makeCurve({ host: lane, kind: param, pts: t.auto?.[at0.key] || [], def: at0.flat, top: AE_PAD, h: lane.clientHeight - AE_PAD * 2, width: lane.clientWidth, toX: sx, toT: (x) => Math.max(0, Math.round(xs(x))),
    t0: 0, t1: Infinity, commit: (p, label) => d("automation.lane_set", { track: t.id, param: at0.key, points: param === "mute" ? p.map((q) => ({ ...q, v: Math.round(q.v), c: 0 })) : p, label }, "automation editor") });
  const at = (e) => { const b = lane.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  const k = CURVES[param], yOf = (v) => AE_PAD + (k.hi - v) / (k.hi - k.lo) * (lane.clientHeight - AE_PAD * 2);
  const mark = (idx) => lane.querySelectorAll(".curve:not(.gains) circle.pt").forEach((c, i) => c.classList.toggle("sel", idx.has(i)));
  mark(picks(t.auto?.[at0.key]));
  // Drag one picked point: they all move together. Points they travel over are replaced.
  function movePicked(e, pts, held, grabbed) {
    e.preventDefault();
    const x0 = e.clientX, y0 = e.clientY, mine = pts.filter((_, i) => held.has(i));
    const first = Math.min(...mine.map((p) => p.t)), last = Math.max(...mine.map((p) => p.t));
    const top = Math.max(...mine.map((p) => p.v)), bottom = Math.min(...mine.map((p) => p.v));
    let next = pts, idx = held;
    follow(e, (dx, dy, ev) => {
      const dt = Math.max(-first, snap(grabbed.t + (ev.clientX - x0) * spp) - grabbed.t);
      const dv = Math.min(k.hi - top, Math.max(k.lo - bottom, -(ev.clientY - y0) / (lane.clientHeight - AE_PAD * 2) * (k.hi - k.lo)));
      const moved = mine.map((p) => ({ ...p, t: p.t + dt, v: p.v + dv }));
      const kept = pts.filter((p, i) => !held.has(i) && (p.t < first + dt || p.t > last + dt || (p.t >= first && p.t <= last)));
      next = [...kept, ...moved].sort((a, b) => a.t - b.t);
      idx = new Set(moved.map((p) => next.indexOf(p)));
      cv.draw(next); mark(idx);
      showPos(ev, `${held.size} points · ${posText(grabbed.t + dt)}`);
    }, (ok, wasMoved) => {
      if (!ok || !wasMoved) { cv.draw(pts); return mark(held); }
      d("automation.lane_set", { track: t.id, param: at0.key, points: param === "mute" ? next.map((q) => ({ ...q, v: Math.round(q.v), c: 0 })) : next, label: "Move Points" }, "automation editor");
      PICKS = { pts: t.auto[at0.key], idx };
      render();
    });
  }
  lane.onmousedown = (e) => {
    if (e.button !== 0) return;
    const [x, y] = at(e), hh = t.frozen ? null : cv.hit(x, y);
    if (e.altKey && !hh) return scrub(e, "Alt-drag on automation"); // Alt-click a point deletes it
    // A point or the line: edit it. Empty space: a drag draws a selection box (Shift: draws
    // freehand), and a click places the playhead.
    const pts = t.auto?.[at0.key] || [], held = picks(pts);
    if (hh?.type === "point" && held.size > 1 && held.has(hh.i) && !e.altKey && e.detail < 2) return movePicked(e, pts, held, pts[hh.i]);
    if (hh || (e.shiftKey && !t.frozen)) return cv.down(e, x, y, hh);
    e.preventDefault();
    const band = h("div", { cls: "ae-band" });
    let idx = new Set();
    follow(e, (dx, dy) => {
      if (t.frozen) return;
      const x1 = Math.min(x, x + dx), x2 = Math.max(x, x + dx), y1 = Math.min(y, y + dy), y2 = Math.max(y, y + dy);
      Object.assign(band.style, { left: x1 + "px", top: y1 + "px", width: x2 - x1 + "px", height: y2 - y1 + "px" });
      lane.append(band);
      idx = new Set(pts.map((p, i) => i).filter((i) => { const px = sx(pts[i].t), py = yOf(pts[i].v); return px >= x1 && px <= x2 && py >= y1 && py <= y2; }));
      mark(idx);
    }, (ok, moved) => {
      band.remove();
      if (!ok) return mark(picks(pts));
      if (moved) { PICKS = { pts, idx }; return mark(idx); }
      PICKS = null; mark(new Set());
      const to = Math.max(0, snap(xs(x)));
      if (S.transport.playing) d("transport.locate", { at: to }, "automation editor");
      else selectRange([t.id], to, to, "automation editor");
    });
  };
  lane.onmousemove = (e) => { const hh = t.frozen ? null : cv.hit(...at(e)); lane.style.cursor = !hh ? "crosshair" : hh.type === "line" ? "copy" : "grab"; };
  box.onwheel = (e) => {
    if (e.target.closest(".ae-stack")) return; // a tall stack scrolls
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) return zoomAround(e.clientX, Math.exp(e.deltaY * (e.deltaMode ? 0.05 : 0.002)), "wheel");
    V.scrollX = Math.max(0, V.scrollX + (e.deltaX || e.deltaY) * (e.deltaMode ? 20 : 1) * spp);
    render();
  };
}

// ---- MIDI Editor without tools ----
// Click on empty space adds a note when no note is selected (with a selection, the click
// deselects); keep dragging right to draw its length. Drag a note to move it, its edges to
// trim it, Alt-drag to copy; double-click deletes. Shift-drag (or any drag while notes are
// selected) draws a selection box. Ctrl+C / Ctrl+V / Ctrl+D / Delete / Ctrl+A act on notes
// after a click in the editor. Ctrl+wheel zooms time, Ctrl+Shift+wheel zooms pitch; drag the
// piano keys up/down to zoom pitch.
// Velocity lives in the notes: brighter is louder, and a note at least VEL_TALL px high
// fills up to its velocity; drag that edge. Ctrl-drag any note up/down works at any height.
// Both move all selected notes by the same amount, 1 per pixel. The lane is closed by
// default (V or its button): drag across it to paint; Shift: a ramp.
const MX = { clip: null, sel: new Set(), zx: 0, zy: 12, top: 76, scroll: 0, lastLen: 240, clipboard: null, focus: false, live: null, box: null, velLane: false, tip: null, solo: null, names: { notes: { abc: true, sol: false }, keys: { abc: true, sol: false } } };
// Note names: letters, solfège or both, chosen apart for the notes and the keyboard.
const ABC = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
const SOL = ["Do", "Do♯", "Ré", "Ré♯", "Mi", "Fa", "Fa♯", "Sol", "Sol♯", "La", "La♯", "Si"];
const pitchName = (p, on, octave = true) => [on.abc && ABC[p % 12] + (octave ? Math.floor(p / 12) - 2 : ""), on.sol && SOL[p % 12] + (!on.abc && octave ? Math.floor(p / 12) - 2 : "")].filter(Boolean).join(" ");
function setNames(where, on) { Object.assign(MX.names[where], on); renderBottom(); }
// N cycles off → letters → solfège → both (Shift+N: the keyboard).
function cycleNames(where) { const n = MX.names[where], i = (+n.abc + 2 * +n.sol + 1) % 4; setNames(where, { abc: !!(i & 1), sol: !!(i & 2) }); }
// Note commands, shared by the Transform menu and a right-click on a note.
const noteCmd = (label, id, p = {}) => ({ label, on: false, run: () => d(id, p, "midi editor") });
const transformItems = () => [noteCmd("Reverse Notes", "midi.reverse"), noteCmd("Invert Pitches", "midi.invert"),
  noteCmd("Double Length", "midi.double_length"), noteCmd("Halve Length", "midi.halve_length"), noteCmd("Legato", "event.change_duration"),
  noteCmd("Velocity +10", "event.change_velocity", { delta: 10 }), noteCmd("Velocity −10", "event.change_velocity", { delta: -10 })];
const viewItems = () => [...[["notes", "Notes", "N"], ["keys", "Keys", "Shift+N"]].flatMap(([where, label, key]) => [["abc", "C D E"], ["sol", "Do Ré Mi"]].map(([k, text]) =>
  ({ label: `${label}: ${text}`, on: MX.names[where][k], shortcut: k === "abc" ? key : "", run: () => setNames(where, { [k]: !MX.names[where][k] }) }))),
  { label: "Velocity lane", on: MX.velLane, shortcut: "V", run: toggleVelLane }];
const helpItems = () => ["Click: place the playhead", "Double-click: add or delete a note", "Drag: select, or move and trim notes",
  "Alt-drag: scrub", "Ctrl-drag a note: velocity", "Shift+Alt-drag: copy", "Space: play this clip"].map((label) => ({ label, on: false, disabled: true }));
function menuAt(items, x, y) { closeMenus(); openMenu = "dropdown"; popup(items, x, y, 0); }
function midiBar() {
  const [t, c] = midiClip() || [midiTrack(), null];
  const menu = (text, title, items) => h("button", { cls: "tbtn", title, onmousedown: (e) => e.stopPropagation(),
    onclick: (e) => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); menuAt(items(), r.left, r.bottom); } }, text);
  const info = [t?.name, c && c.name !== t.name ? c.name : null, c && `${c.notes.length} notes`, MX.sel.size ? `${MX.sel.size} selected` : null];
  return [h("span", { cls: "info" }, info.filter(Boolean).join(" · ")),
    h("button", { cls: "tbtn", title: "Play or stop this clip only (Space in the editor)", onclick: togglePlayClip }, S.transport.playing && MX.solo !== null ? "■ Stop" : "▶ This clip"),
    h("button", { cls: "tbtn", title: "Quantize the selected notes, or all of the clip", onclick: () => d("event.quantize", {}, "midi editor") }, "Quantize"),
    menu("Transform ▾", "Change the selected notes, or all of the clip", transformItems),
    menu("View ▾", "Note names and velocity lane", viewItems),
    menu("?", "Mouse and keys in the editor", helpItems)];
}
function rollMenu(e) {
  e.preventDefault();
  const cv = e.currentTarget, r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, pc = midiClip();
  if (!pc || x < KB || y < RUL || y >= cv.height - laneH()) return;
  const i = noteAt(pc[1].notes, x, y);
  if (i < 0) return;
  if (!MX.sel.has(i)) { MX.sel = new Set([i]); MX.focus = true; renderBottom(); }
  menuAt([noteCmd("Quantize", "event.quantize"), ...transformItems()], e.clientX, e.clientY);
}
const KB = 50, VEL_H = 70, RUL = 16, VEL_TALL = 16;
const laneH = () => (MX.velLane ? VEL_H : 0);
const velEdge = (p, vel) => py(p) + 1 + (MX.zy - 2) * (1 - vel / 127);
const onVelEdge = (n, y) => MX.zy >= VEL_TALL && Math.abs(y - velEdge(n[0], n[3])) <= (MX.zy >= 22 ? 3 : 2);
function toggleVelLane() { MX.velLane = !MX.velLane; renderBottom(); drawRoll(); }
const tx = (tick) => KB + (tick - MX.scroll) * MX.zx;
const xt = (x) => (x - KB) / MX.zx + MX.scroll;
const py = (p) => RUL + (MX.top - p) * MX.zy;
const yp = (y) => Math.ceil(MX.top - (y - RUL) / MX.zy);
const gridT = () => Math.round(gridBeats(960 * MX.zx) * 960);
// Magnetic here too. Ctrl at the press drags velocity, so for a free move press it once dragging.
const tickReach = () => Math.min(REACH / MX.zx, gridT() / 3);
const snapT = (t) => (FREE || !S.edit.gridOn ? Math.round(t) : Math.round(t + (nearest([Math.round(t / gridT()) * gridT() - t], tickReach()) ?? 0)));
const floorT = (t) => (S.edit.gridOn && !FREE ? Math.floor(t / gridT()) * gridT() : Math.round(t));
// A move of `dt` ticks by a note starting at s0: onto a grid line, or a whole number of steps.
const snapDt = (dt, s0) => (FREE || !S.edit.gridOn ? Math.round(dt)
  : Math.round(dt + (nearest([Math.round((s0 + dt) / gridT()) * gridT() - s0 - dt, Math.round(dt / gridT()) * gridT() - dt], tickReach()) ?? 0)));
function midiClip() {
  const all = S.session.tracks.flatMap((t) => t.clips.filter((c) => c.kind === "Midi").map((c) => [t, c]));
  return all.find(([, c]) => S.edit.selectedClips.has(c.id)) || all.find(([t]) => t === midiTrack()) || null;
}
function follow(e, move, end) {
  const x0 = e.clientX, y0 = e.clientY;
  let moved = false;
  const mv = (ev) => { if (!moved && Math.abs(ev.clientX - x0) < 3 && Math.abs(ev.clientY - y0) < 3) return; moved = true; move(ev.clientX - x0, ev.clientY - y0, ev); };
  const fin = (ok) => { removeEventListener("mousemove", mv); removeEventListener("mouseup", up); removeEventListener("keydown", key, true); end(ok, moved); };
  const up = () => fin(true);
  const key = (ev) => { if (ev.key === "Escape") { ev.stopPropagation(); ev.preventDefault(); fin(false); } };
  addEventListener("mousemove", mv); addEventListener("mouseup", up); addEventListener("keydown", key, true);
}
// One command per gesture: the whole note list, sorted; the selection follows the notes.
function commitNotes(c, notes, selFlags, label) {
  const order = notes.map((_, i) => i).sort((a, b) => notes[a][1] - notes[b][1] || notes[a][0] - notes[b][0]);
  MX.sel = new Set(order.map((i, k) => (selFlags[i] ? k : -1)).filter((k) => k >= 0));
  MX.live = null;
  d("midi.notes_set", { clip: c.id, notes: order.map((i) => notes[i]), label }, "midi editor");
}
function noteAt(notes, x, y) {
  for (let i = notes.length - 1; i >= 0; i--) {
    const [p, st, len] = notes[i], ny = py(p);
    if (y >= ny && y < ny + MX.zy && x >= tx(st) && x <= tx(st + len)) return i;
  }
  return -1;
}
function drawRoll() {
  const cv = $("#roll"), box = cv.parentElement;
  const W = box.clientWidth, H = box.clientHeight;
  cv.width = W; cv.height = H;
  const g = cv.getContext("2d"), pc = midiClip(), rollH = H - laneH();
  cv.onmousedown = rollDown; cv.onwheel = rollWheel; cv.onmousemove = rollHover; cv.oncontextmenu = rollMenu;
  if (!pc) { g.fillStyle = "#888"; g.font = "13px sans-serif"; g.fillText("No MIDI clip selected. Click here to start one at the playhead.", 20, 30); return; }
  const [t, c] = pc;
  if (MX.clip !== c.id) { // a new clip: fit its pitch range in view
    MX.clip = c.id; MX.sel = new Set(); MX.scroll = 0; MX.zx = 0;
    const ps = c.notes.map((n) => n[0]), lo = Math.min(60, ...ps) - 2, hi = Math.max(72, ...ps) + 2;
    // Notes open tall enough to show their velocity; a wider range scrolls.
    MX.zy = Math.min(20, Math.max(VEL_TALL, (rollH - RUL) / (hi - lo + 1)));
    const rows = (rollH - RUL) / MX.zy, mid = [...ps].sort((a, b) => a - b)[ps.length >> 1] ?? 66;
    MX.top = hi - lo + 1 <= rows ? hi : Math.min(hi, Math.round(mid + rows / 2));
  }
  if (!MX.zx) MX.zx = (W - KB) / (960 * 4 * 8);
  const lenT = Math.round(c.length / Core.samplesPerBeat() * 960);
  for (let p = yp(rollH); p <= MX.top; p++) {
    const y = py(p), black = [1, 3, 6, 8, 10].includes(((p % 12) + 12) % 12);
    const odd = Math.floor(p / 12) % 2;
    g.fillStyle = odd ? (black ? "#2a2a2a" : "#333") : black ? "#212121" : "#292929"; g.fillRect(KB, y, W - KB, MX.zy);
    g.fillStyle = black ? "#111" : odd ? "#eee" : "#d6d6d6"; g.fillRect(0, y + 0.5, KB - 2, MX.zy - 1);
    const name = pitchName(p, MX.names.keys) || (p % 12 === 0 ? `C${p / 12 - 2}` : "");
    if (name && MX.zy >= 9) { g.fillStyle = black ? "#ddd" : "#111"; g.font = "9px sans-serif"; g.textAlign = "right"; g.fillText(name, KB - 4, y + MX.zy / 2 + 3, KB - 5); g.textAlign = "left"; }
  }
  const step = gridT() * Math.max(1, 2 ** Math.ceil(Math.log2(6 / (gridT() * MX.zx))));
  for (let q = Math.floor(MX.scroll / step) * step; tx(q) < W; q += step) { if (tx(q) < KB) continue; g.fillStyle = q % 3840 ? "#333" : "#555"; g.fillRect(tx(q), 0, 1, rollH); }
  for (let p = Math.floor(MX.top / 12) * 12; py(p) + MX.zy < rollH; p -= 12) { // each octave starts above its line
    g.fillStyle = "#707070"; g.fillRect(KB, Math.round(py(p) + MX.zy) - 1, W - KB, 1);
    g.fillStyle = "#333"; g.fillRect(0, Math.round(py(p) + MX.zy) - 1, KB - 2, 1);
  }
  g.fillStyle = "#0008"; g.fillRect(Math.max(KB, tx(lenT)), 0, W, rollH); // after the clip end
  const notes = MX.live || c.notes, col = rgb(t.color.map((v) => Math.min(255, v + 30)));
  if (MX.velLane) {
    g.fillStyle = "#1f1f1f"; g.fillRect(KB, rollH, W - KB, VEL_H);
    g.fillStyle = "#aaa"; g.font = "11px sans-serif"; g.fillText("Velocity", 4, rollH + VEL_H / 2);
  }
  const shade = (vel, k = 1) => { const f = k * (0.35 + 0.65 * vel / 127); return rgb(t.color.map((v) => Math.round(Math.min(255, v + 30) * f))); };
  notes.forEach(([p, st, len, vel], i) => {
    const x = tx(st), sel = MX.sel.has(i);
    if (x > W || tx(st + len) < KB) return;
    if (py(p) + MX.zy > RUL && py(p) < rollH) {
      const nx = Math.max(KB, x), nw = Math.max(3, tx(st + len) - nx - 1), ny = py(p) + 1, nh = MX.zy - 2;
      if (MX.zy >= VEL_TALL) {
        const edge = velEdge(p, vel);
        g.fillStyle = shade(vel, 0.4); g.fillRect(nx, ny, nw, nh);
        g.fillStyle = shade(vel); g.fillRect(nx, edge, nw, ny + nh - edge);
        g.fillStyle = sel ? "#fff" : "#ffffffb0"; g.fillRect(nx, edge - 1, nw, 2);
      } else { g.fillStyle = shade(vel); g.fillRect(nx, ny, nw, nh); }
      if (sel) { g.strokeStyle = "#fff"; g.lineWidth = 1.5; g.strokeRect(nx + 0.75, ny + 0.75, Math.max(1, nw - 1.5), nh - 1.5); }
      if (nh >= 8) noteLabel(g, p, nx, ny, nw, nh);
    }
    if (!MX.velLane) return;
    g.fillStyle = sel ? "#fff" : col;
    const vh = (vel / 127) * (VEL_H - 8);
    if (x >= KB) { g.fillRect(x, rollH + VEL_H - vh, 2, vh); g.beginPath(); g.arc(x + 1, rollH + VEL_H - vh, 2.5, 0, 7); g.fill(); }
  });
  drawRollRuler(g, W);
  const head = toTick(c, S.transport.playhead);
  if (head >= 0 && head <= lenT && tx(head) >= KB) { g.fillStyle = "#ffd75e"; g.fillRect(Math.round(tx(head)), 0, 1, H); }
  if (MX.tip) {
    const [x, y, text] = MX.tip;
    g.font = "11px sans-serif";
    const w = g.measureText(text).width + 8, bx = Math.min(W - w, x + 12), by = Math.max(RUL, y - 20);
    g.fillStyle = "#000d"; g.fillRect(bx, by, w, 16); g.fillStyle = "#fff"; g.fillText(text, bx + 4, by + 12);
  }
  box.closest(".rollwrap").querySelectorAll(".minimap").forEach((x) => x.paint());
  if (MX.box) { const [a, b, x2, y2] = MX.box; g.strokeStyle = "#8cc4ff"; g.fillStyle = "#8cc4ff22"; g.fillRect(a, b, x2 - a, y2 - b); g.strokeRect(a + 0.5, b + 0.5, x2 - a, y2 - b); }
}
// A note's name inside it: the octave goes first when the note is too short, then the text.
function noteLabel(g, p, x, y, w, ht) {
  g.font = `${Math.min(11, ht)}px sans-serif`;
  const text = [pitchName(p, MX.names.notes), pitchName(p, MX.names.notes, false)].find((s) => s && g.measureText(s).width <= w - 4);
  if (!text) return;
  g.lineWidth = 2.5; g.strokeStyle = "#000b"; g.strokeText(text, x + 2, y + ht / 2 + 3.5);
  g.fillStyle = "#fff"; g.fillText(text, x + 2, y + ht / 2 + 3.5);
}
// Bars along the top of the roll (counted from the clip start).
function drawRollRuler(g, W) {
  g.fillStyle = "#333"; g.fillRect(0, 0, W, RUL);
  const beat = 960, every = [beat, 3840, 3840 * 2, 3840 * 4, 3840 * 8, 3840 * 16].find((v) => v * MX.zx >= 40) || 3840 * 32;
  g.font = "10px sans-serif";
  for (let q = Math.floor(MX.scroll / every) * every; tx(q) < W; q += every) {
    if (tx(q) < KB) continue;
    g.fillStyle = "#777"; g.fillRect(tx(q), q % 3840 ? 10 : 3, 1, RUL);
    g.fillStyle = "#ddd"; g.fillText(q % 3840 ? `${Math.floor(q / 3840) + 1}|${(q % 3840) / beat + 1}` : String(q / 3840 + 1), tx(q) + 3, 11);
  }
}
// The roll and its minimaps: the clip (time) and all 128 pitches.
const rollRows = () => $("#roll").height - RUL - laneH(); // px of pitch rows
const rollW = () => $("#roll").width - KB;
const zoomPitch = (zy) => { const rows = rollRows(), mid = MX.top - rows / MX.zy / 2; MX.zy = Math.min(40, Math.max(4, zy)); MX.top = Math.min(127, mid + rows / MX.zy / 2); drawRoll(); };
const zoomTime = (zx) => { const half = rollW() / 2, mid = MX.scroll + half / MX.zx; MX.zx = Math.min(2, Math.max(0.005, zx)); MX.scroll = Math.max(0, mid - half / MX.zx); drawRoll(); };
const clipTicks = (c) => c.length / Core.samplesPerBeat() * 960;
const rollTimeMap = {
  get() {
    const pc = midiClip();
    if (!pc) return null;
    const hi = MX.scroll + rollW() / MX.zx;
    return { lo: MX.scroll, hi, total: Math.max(clipTicks(pc[1]), hi) };
  },
  start: () => (lo, hi, how) => {
    if (how === "pan") MX.scroll = lo;
    else { MX.zx = Math.min(2, Math.max(0.005, rollW() / (hi - lo))); MX.scroll = Math.max(0, how === "lo" ? hi - rollW() / MX.zx : lo); }
    drawRoll();
  },
  wheel(k, u) {
    MX.zx = Math.min(2, Math.max(0.005, MX.zx / k));
    MX.scroll = Math.max(0, u - rollW() / MX.zx / 2);
    drawRoll();
  },
  draw(g, w, ht, total) {
    const [t, c] = midiClip(), notes = MX.live || c.notes, ps = notes.map((n) => n[0]);
    const lo = Math.min(...ps), rh = ht / (Math.max(...ps) - lo + 1);
    g.fillStyle = rgb(t.color.map((v) => Math.min(255, v + 30)));
    for (const [p, st, len] of notes) g.fillRect(st / total * w, ht - (p - lo + 1) * rh, Math.max(1, len / total * w - 1), Math.max(1, rh));
  },
};
// Pitch runs down the strip: unit 0 is the top of note 127.
const rollPitchMap = {
  get() { return midiClip() && { lo: 127 - MX.top, hi: Math.min(128, 127 - MX.top + rollRows() / MX.zy), total: 128 }; },
  start: () => (lo, hi, how) => {
    if (how !== "pan") MX.zy = Math.min(40, Math.max(4, rollRows() / (hi - lo)));
    MX.top = Math.min(127, 127 - (how === "lo" ? hi - rollRows() / MX.zy : lo));
    drawRoll();
  },
  wheel(k, u) {
    MX.zy = Math.min(40, Math.max(4, MX.zy / k));
    MX.top = Math.min(127, 127 - u + rollRows() / MX.zy / 2);
    drawRoll();
  },
  draw(g, w, ht) {
    const [t, c] = midiClip(), used = new Set((MX.live || c.notes).map((n) => n[0])), rh = ht / 128;
    for (let p = 0; p < 128; p++) {
      const y = (127 - p) * rh;
      if (Math.floor(p / 12) % 2) { g.fillStyle = "#333"; g.fillRect(0, y, w, rh + 0.5); }
      g.fillStyle = [1, 3, 6, 8, 10].includes(p % 12) ? "#444" : "#bbb"; g.fillRect(0, y, 7, rh);
      if (used.has(p)) { g.fillStyle = rgb(t.color.map((v) => Math.min(255, v + 30))); g.fillRect(9, y, w - 10, Math.max(1.5, rh)); }
      if (p % 12 === 0) { g.fillStyle = "#999"; g.fillRect(0, y + rh - 0.5, w, 1); }
    }
  },
};
function rollBox() {
  return h("div", { cls: "rollwrap" }, h("div", { cls: "clip-meter", title: `Level of this clip's notes, ${meterMode()[1]} (fake)` }, h("i")), h("div", { cls: "rollhold" }, h("canvas", { id: "roll" })),
    minimap(true, rollPitchMap, "Notes: drag the box to scroll pitches, its edges to zoom, wheel to zoom"), h("div", { cls: "mmlabel" }),
    minimap(false, rollTimeMap, "Clip: drag the box to scroll, its edges to zoom, wheel to zoom"));
}
// New MIDI clips: from a time selection (Enter, right-click, Ctrl+K "New MIDI Clip"), by a
// double-click on an empty instrument lane (one bar), or from the empty MIDI Editor. The new
// clip is selected and opens in the MIDI Editor.
function newMidiClip(trackId, a, b, src) {
  const r = d("midi.new_clip", { track: trackId, start: a, end: b ?? a + Core.samplesPerBar() }, src);
  if (r.ok === false) return r;
  const [t, c] = Core.findClip(r.clip);
  V.bottom = "midi";
  selectRange([t.id], c.start, c.start + c.length, src);
  return r;
}
function newClipsFromSelection(src) {
  const sel = S.edit.selection, ins = visTracks().filter((t) => S.edit.selectedTracks.has(t.id) && t.kind === "Instrument");
  ins.forEach((t) => newMidiClip(t.id, sel.start, sel.end > sel.start ? sel.end : null, src));
  return ins.length > 0;
}
function rollDown(e) {
  if (e.button !== 0) return;
  e.preventDefault();
  MX.focus = true; V.trackFocus = false;
  const pc = midiClip();
  if (!pc) { const t = midiTrack(), bar = Core.samplesPerBar(); return t && newMidiClip(t.id, Math.floor(S.transport.playhead / bar) * bar, null, "midi editor"); }
  const [, c] = pc, cv = e.currentTarget, r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, rollH = cv.height - laneH();
  const notes = c.notes.map((n) => [...n]), redraw = () => drawRoll();
  if (e.altKey && !e.shiftKey && x >= KB) return rollScrub(e, c, r); // Shift+Alt copies notes
  if (y < RUL) { // the ruler: drag up/down zooms time, sideways scrolls, double-click fits the clip
    if (e.detail === 2) { MX.scroll = 0; MX.zx = (cv.width - KB) / Math.max(960, c.length / Core.samplesPerBeat() * 960); return redraw(); }
    const zx0 = MX.zx, t0 = xt(x);
    return follow(e, (dx, dy) => { MX.zx = Math.min(2, Math.max(0.005, zx0 * Math.exp(dy * 0.01))); MX.scroll = Math.max(0, t0 - (x + dx - KB) / MX.zx); redraw(); }, () => {});
  }
  if (x < KB && y < rollH) { // piano keys: drag up/down zooms pitch around the start
    const zy0 = MX.zy, p0 = MX.top - (y - RUL) / zy0;
    return follow(e, (dx, dy) => { MX.zy = Math.min(40, Math.max(4, zy0 * Math.exp(-dy * 0.01))); MX.top = p0 + (y - RUL) / MX.zy; redraw(); }, () => {});
  }
  if (y >= rollH) return velPaint(e, c, notes, x, y, rollH);
  const hit = noteAt(notes, x, y), dbl = e.detail === 2;
  const onTrim = (n) => tx(n[1] + n[2]) - tx(n[1]) > 10 && (x - tx(n[1]) <= 5 || tx(n[1] + n[2]) - x <= 5);
  if (hit >= 0 && (e.ctrlKey || e.metaKey || (!dbl && !e.shiftKey && !e.altKey && onVelEdge(notes[hit], y) && !onTrim(notes[hit])))) return velDrag(e, c, notes, hit, x, y);
  if (hit >= 0 && dbl) return commitNotes(c, notes.filter((_, i) => i !== hit), notes.filter((_, i) => i !== hit).map(() => false), "Delete Note");
  if (hit >= 0) {
    if (e.shiftKey && !e.altKey) { MX.sel.has(hit) ? MX.sel.delete(hit) : MX.sel.add(hit); return redraw(); }
    if (!MX.sel.has(hit)) MX.sel = new Set([hit]);
    const [, st, len] = notes[hit], mode = tx(st + len) - x <= 5 && tx(st + len) - tx(st) > 10 ? "end" : x - tx(st) <= 5 && tx(st + len) - tx(st) > 10 ? "start" : "move";
    const sel = [...MX.sel], copy = e.altKey && e.shiftKey && mode === "move", minLen = Math.max(15, gridT() / 4);
    redraw();
    const view0 = [MX.scroll, MX.top];
    const drag = (ev) => {
      // Distances include what has scrolled past since the drag began.
      const dx = ev.clientX - e.clientX + (MX.scroll - view0[0]) * MX.zx, dy = ev.clientY - e.clientY + (view0[1] - MX.top) * MX.zy;
      const raw = dx / MX.zx, dt = mode === "move" ? snapDt(raw, notes[hit][1]) : raw, out = notes.map((n) => [...n]);
      for (const i of sel) {
        const n = out[i], [p0, s0, l0] = notes[i];
        if (mode === "move") { n[1] = Math.max(0, s0 + dt); n[0] = Math.min(127, Math.max(0, p0 - Math.round(dy / MX.zy))); }
        else if (mode === "end") n[2] = Math.max(minLen, snapT(s0 + l0 + dt) - s0);
        else { const end = s0 + l0; n[1] = Math.max(0, Math.min(end - minLen, snapT(s0 + dt))); n[2] = end - n[1]; }
      }
      showPos(ev, posText(toSample(c, mode === "end" ? out[hit][1] + out[hit][2] : out[hit][1])), FREE ? "Snapping off" : "Ctrl: no snapping");
      MX.live = copy ? [...notes, ...sel.map((i) => out[i])] : out;
      if (copy) MX.sel = new Set(sel.map((_, k) => notes.length + k));
      redraw();
    };
    const pan = rollPan(e, cv, drag);
    return follow(e, (dx, dy, ev) => { pan.track(ev); drag(ev); }, (ok, moved) => {
      pan.stop();
      const live = MX.live; MX.live = null;
      if (!ok) { [MX.scroll, MX.top] = view0; MX.sel = new Set(sel); return redraw(); }
      if (!moved) return rollLocate(c, x);
      if (mode !== "move") MX.lastLen = live[hit][2];
      commitNotes(c, live, live.map((_, i) => MX.sel.has(i)), copy ? "Copy Notes" : mode === "move" ? "Move Notes" : "Trim Notes");
    });
  }
  if (!dbl) { // drag: selection box; click: deselect and put the playhead there
    const keep = e.shiftKey ? new Set(MX.sel) : new Set();
    const view0 = [MX.scroll, MX.top], t0 = xt(x), p0 = MX.top - (y - RUL) / MX.zy; // the corner stays on the music
    const drag = (ev) => {
      const sx0 = tx(t0), sy0 = RUL + (MX.top - p0) * MX.zy;
      const cx = Math.min(cv.width, Math.max(KB, ev.clientX - r.left)), cy = Math.min(rollH, Math.max(RUL, ev.clientY - r.top));
      const a = Math.min(sx0, cx), b = Math.min(sy0, cy), x2 = Math.max(sx0, cx), y2 = Math.max(sy0, cy);
      MX.box = [a, b, x2, y2];
      MX.sel = new Set(keep);
      notes.forEach(([p, st, len], i) => { if (tx(st + len) >= a && tx(st) <= x2 && py(p) + MX.zy >= b && py(p) <= y2) MX.sel.add(i); });
      redraw();
    };
    const pan = rollPan(e, cv, drag);
    return follow(e, (dx, dy, ev) => { pan.track(ev); drag(ev); }, (ok, moved) => { pan.stop(); if (!ok) [MX.scroll, MX.top] = view0; MX.box = null; if (!moved || !ok) MX.sel = keep; if (ok && !moved && !e.shiftKey) return rollLocate(c, x); redraw(); });
  }
  // Double-click: add a note here; keep dragging right to draw its length.
  const st = Math.max(0, floorT(xt(x))), p = Math.min(127, Math.max(0, yp(y)));
  MX.live = [...notes, [p, st, MX.lastLen, 100]];
  redraw();
  follow(e, (dx, dy, ev) => { const n = MX.live[MX.live.length - 1]; n[2] = Math.max(FREE ? 15 : gridT(), snapT(xt(x + dx)) - st); showPos(ev, posText(toSample(c, st + n[2]))); redraw(); }, (ok, moved) => {
    const live = MX.live; MX.live = null;
    if (!ok) return redraw();
    if (moved) MX.lastLen = live[live.length - 1][2];
    commitNotes(c, live, live.map(() => false), "Add Note");
  });
}
function rollPan(e, cv, drag) {
  const area = () => { const b = cv.getBoundingClientRect(); return { left: b.left + KB, right: b.right, top: b.top + RUL, bottom: b.bottom - laneH() }; };
  return autoPan(e.clientX, e.clientY, area, (dx, dy, ev) => {
    MX.scroll = Math.max(0, MX.scroll + dx / MX.zx);
    MX.top = Math.min(127, Math.max(10, MX.top - dy / MX.zy));
    drag(ev);
  });
}
// ---- Playhead and sound in the MIDI Editor ----
// A bare synth so this clip can be heard: a mock of the real engine, nothing more.
let AC = null, voices = [];
function blip(p, vel, after, dur) {
  AC ||= new AudioContext();
  const o = AC.createOscillator(), g = AC.createGain(), t = AC.currentTime + after, end = t + Math.max(0.05, dur), vol = 0.12 * vel / 127;
  o.type = "triangle"; o.frequency.value = 440 * 2 ** ((p - 69) / 12);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.01); g.gain.setValueAtTime(vol, end - 0.02); g.gain.linearRampToValueAtTime(0, end);
  o.connect(g).connect(AC.destination);
  o.onended = () => { voices = voices.filter((v) => v !== o); };
  o.start(t); o.stop(end); voices.push(o);
}
function hush() { voices.forEach((o) => o.stop()); voices = []; }
const toSample = (c, tick) => Math.round(c.start + tick * Core.samplesPerBeat() / 960);
const toTick = (c, sample) => (sample - c.start) / Core.samplesPerBeat() * 960;
function schedule(c, from) {
  hush();
  const sec = 60 / (S.session.bpm * 960), len = clipTicks(c);
  for (const [p, st, ln, vel] of c.notes) {
    const a = Math.max(st, from), b = Math.min(st + ln, len);
    if (b > a) blip(p, vel, (a - from) * sec, (b - a) * sec);
  }
  AC?.resume();
}
// Play this clip only, from the playhead (from its start when the playhead is outside it).
function playClip() {
  const pc = midiClip();
  if (!pc) return;
  const c = pc[1];
  let t = toTick(c, S.transport.playhead);
  if (t < 0 || t >= clipTicks(c) - 1) t = 0;
  schedule(c, t);
  MX.solo = c.id;
  d("transport.play_edit", { from: toSample(c, t) }, "midi editor (this clip only)");
}
const togglePlayClip = () => (S.transport.playing ? d("transport.stop", {}, "midi editor") : playClip());
function endSolo() { MX.solo = null; hush(); }
function rollLocate(c, x) {
  const t = Math.max(0, snapT(xt(x)));
  d("transport.locate", { at: toSample(c, t) }, "midi editor");
  if (MX.solo !== null) schedule(c, t);
}
// Alt-drag: the playhead follows the pointer; notes sound as it crosses them.
function rollScrub(e, c, r) {
  if (S.transport.playing) d("transport.stop", {}, "midi editor");
  let under = new Set();
  const to = (ev) => {
    const t = Math.max(0, xt(Math.max(KB, ev.clientX - r.left))), now = new Set();
    c.notes.forEach(([p, st, ln, vel], i) => { if (t >= st && t < st + ln) { now.add(i); if (!under.has(i)) blip(p, vel, 0, 0.18); } });
    under = now; AC?.resume();
    scrubMeters(midiClip()?.[0].id); S.transport.playhead = toSample(c, t); tick();
  };
  to(e);
  follow(e, (dx, dy, ev) => to(ev), () => { endScrubMeters(); d("transport.locate", { at: S.transport.playhead }, "scrub (MIDI editor)"); });
}
// Drag a note's velocity: the selected notes move together (the note alone if not selected).
function velDrag(e, c, notes, hit, x, y) {
  const before = new Set(MX.sel);
  if (!MX.sel.has(hit)) MX.sel = new Set([hit]);
  const sel = [...MX.sel], out = notes.map((n) => [...n]);
  const show = (dy) => {
    for (const i of sel) out[i][3] = Math.min(127, Math.max(1, notes[i][3] - Math.round(dy)));
    MX.live = out; MX.tip = [x, y + dy, `Velocity ${out[hit][3]}${sel.length > 1 ? ` (${sel.length} notes)` : ""}`]; drawRoll();
  };
  show(0);
  follow(e, (dx, dy) => show(dy), (ok, moved) => {
    MX.live = null; MX.tip = null;
    if (!ok) MX.sel = before;
    if (!ok || !moved) return drawRoll();
    commitNotes(c, out, out.map((_, i) => MX.sel.has(i)), "Change Velocity");
  });
}
function rollHover(e) {
  const pc = midiClip(), cv = e.currentTarget;
  if (!pc || e.buttons) return;
  const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
  const notes = pc[1].notes, i = y < RUL || y >= cv.height - laneH() ? -1 : noteAt(notes, x, y);
  let cur = y < RUL ? "zoom-in" : "";
  if (i >= 0) {
    const [, st, len] = notes[i], wide = tx(st + len) - tx(st) > 10;
    cur = wide && (x - tx(st) <= 5 || tx(st + len) - x <= 5) ? "ew-resize" : e.ctrlKey || e.metaKey || onVelEdge(notes[i], y) ? "ns-resize" : "move";
  }
  cv.style.cursor = cur;
}
function velPaint(e, c, notes, x0, y0, rollH) {
  const velAt = (y) => Math.min(127, Math.max(1, Math.round((rollH + VEL_H - 4 - y) / (VEL_H - 8) * 127)));
  const only = MX.sel.size ? MX.sel : null, out = notes.map((n) => [...n]);
  const paint = (x, y) => {
    if (e.shiftKey) { // ramp from the press to here
      const [a, b] = x < x0 ? [x, x0] : [x0, x];
      out.forEach((n, i) => { const nx = tx(n[1]); if ((!only || only.has(i)) && nx >= a && nx <= b) n[3] = velAt(y0 + (y - y0) * (b === a ? 1 : (nx - x0) / (x - x0 || 1))); });
    } else out.forEach((n, i) => { if ((!only || only.has(i)) && Math.abs(tx(n[1]) - x) <= 3) n[3] = velAt(y); });
    MX.live = out; drawRoll();
  };
  paint(x0, y0);
  let lastX = x0;
  follow(e, (dx, dy) => {
    const x = x0 + dx, y = y0 + dy;
    if (!e.shiftKey) for (let k = Math.min(lastX, x); k <= Math.max(lastX, x); k += 2) paint(k, y); // no gaps when dragging fast
    paint(x, y); lastX = x;
  }, (ok) => { MX.live = null; if (!ok) return drawRoll(); commitNotes(c, out, out.map((_, i) => MX.sel.has(i)), "Change Velocity"); });
}
function rollWheel(e) {
  e.preventDefault();
  const r = e.currentTarget.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, k = Math.exp((e.deltaY || e.deltaX) * (e.deltaMode ? 0.05 : 0.002));
  if ((e.ctrlKey || e.metaKey) && e.shiftKey) { const p0 = MX.top - (y - RUL) / MX.zy; MX.zy = Math.min(40, Math.max(4, MX.zy / k)); MX.top = p0 + (y - RUL) / MX.zy; }
  else if (e.ctrlKey || e.metaKey) { const t0 = xt(x); MX.zx = Math.min(2, Math.max(0.005, MX.zx / k)); MX.scroll = Math.max(0, t0 - (x - KB) / MX.zx); }
  else if (e.shiftKey) MX.top = Math.min(127, Math.max(10, MX.top - Math.sign(e.deltaY || e.deltaX) * 2));
  else MX.scroll = Math.max(0, MX.scroll + (e.deltaX || e.deltaY) * (e.deltaMode ? 20 : 1) / MX.zx);
  drawRoll();
}
// Note keys after a click in the editor.
function rollKey(e) {
  const pc = midiClip();
  if (!MX.focus || V.bottom !== "midi" || !pc) return false;
  const [, c] = pc, ctrl = e.ctrlKey || e.metaKey, notes = c.notes.map((n) => [...n]), sel = [...MX.sel].sort((a, b) => a - b);
  const span = () => { const s = sel.map((i) => notes[i]); return [Math.min(...s.map((n) => n[1])), Math.max(...s.map((n) => n[1] + n[2]))]; };
  if (!ctrl && !e.altKey && !e.shiftKey && e.key === " ") togglePlayClip();
  else if (!e.altKey && ((!ctrl && e.key === "Tab") || (ctrl && (e.key === "ArrowLeft" || e.key === "ArrowRight")))) {
    const back = e.key === "ArrowLeft" || (e.key === "Tab" && e.shiftKey);
    const to = nextStop(notes.flatMap((n) => [n[1], n[1] + n[2]]), toTick(c, S.transport.playhead), back);
    if (Number.isFinite(to)) d("transport.locate", { at: toSample(c, to) }, "midi editor Tab");
  }
  else if (!ctrl && !e.altKey && e.key.toLowerCase() === "v") toggleVelLane();
  else if (!ctrl && !e.altKey && e.key.toLowerCase() === "n") cycleNames(e.shiftKey ? "keys" : "notes");
  else if ((e.key === "Delete" || e.key === "Backspace") && sel.length) { const keep = notes.filter((_, i) => !MX.sel.has(i)); commitNotes(c, keep, keep.map(() => false), "Delete Notes"); }
  else if (ctrl && e.key === "a") { MX.sel = new Set(notes.map((_, i) => i)); drawRoll(); }
  else if (ctrl && e.key === "c" && sel.length) { const [a] = span(); MX.clipboard = sel.map((i) => [notes[i][0], notes[i][1] - a, notes[i][2], notes[i][3]]); }
  else if (ctrl && (e.key === "v" || e.key === "d")) {
    let add, at;
    if (e.key === "d") { if (!sel.length) return true; const [a, b] = span(); add = sel.map((i) => [notes[i][0], notes[i][1] - a, notes[i][2], notes[i][3]]); at = b; }
    else { if (!MX.clipboard) return true; add = MX.clipboard; const ph = Math.round((S.transport.playhead - c.start) / Core.samplesPerBeat() * 960); at = ph >= 0 && ph * Core.samplesPerBeat() / 960 < c.length ? floorT(ph) : 0; }
    const all = [...notes, ...add.map((n) => [n[0], n[1] + at, n[2], n[3]])];
    commitNotes(c, all, all.map((_, i) => i >= notes.length), e.key === "d" ? "Duplicate Notes" : "Paste Notes");
  } else if (e.key === "Escape" && sel.length) { MX.sel = new Set(); drawRoll(); }
  else return false;
  e.preventDefault();
  return true;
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
  const hb = (cls, txt, id, on) => h("span", { cls: `hb ${cls}${on ? " on" : ""}`, title: id, onclick: (e) => (id === "mix.solo" ? soloClick(e, [t.id], "mix strip") : d(id, { tracks: [t.id] }, "mix strip")) }, txt);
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
      h("div", { cls: "dd green", onclick: (ev) => choose(ev, AUTO, m.automation, (v) => setAuto(t, v, "mix strip"), (v) => v.toLowerCase()) }, m.automation === "Off" ? "auto bypassed" : "auto " + m.automation.toLowerCase()),
      k !== "Master" ? h("div", { cls: "dd" + (t.frozen ? " frozen-mark" : ""), title: "Render the track with its plug-ins to save CPU", onclick: () => d("track.freeze", { tracks: [t.id] }, "mix strip") }, t.frozen ? "❄ frozen" : "freeze") : null),
    h("div", { cls: "dd", style: { fontWeight: 400, color: "var(--text-dim)" }, onclick: () => d("demo.stub", { title: "Mix group" }, "mix strip") }, "no group"),
    h("div", { cls: "knobs" }, ...m.pan.map((_, i) => knob(t, i))),
    h("div", { cls: "sbtns" }, canRec ? hb("rec", "", "mix.record_arm", m.arm) : h("span"),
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
  el.replaceChildren(...S.session.tracks.filter((t) => !t.hidden && t.kind !== "Folder").map(strip));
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
    h("div", { cls: "dialog" }, h("h3", {}, V.dialog.title), h("div", { cls: "db" }, ...(V.dialog.body ? [V.dialog.body] : [`Dialog not mocked yet (from ${V.dialog.id}).`, h("br"), "Draft its design here later."])),
      h("div", { cls: "df" }, h("button", { cls: "tbtn", onclick: closeDialog }, "Cancel"), h("button", { cls: "tbtn on", onclick: closeDialog }, "OK")))) : ""); // not null: replaceChildren would print it
}
function closeDialog() { V.dialog = null; d("demo.dialog.close", {}, "dialog"); }
Core.registerUi({ "demo.dialog.close": () => ({}) });
// Demo window: what this layout changes from the baseline (changes.js).
function renderChanges() {
  let el = $("#changes");
  if (!V.changes) { el?.remove(); return; }
  if (el) return; // the list never changes: rebuilding it would lose the scroll position
  el = h("div", { cls: "changes", id: "changes" }); ($("#devtools") || document.body).insertBefore(el, $("#debug"));
  const list = window.SC_CHANGES || [];
  el.replaceChildren(
    h("div", { cls: "ch-head" }, h("b", {}, `Changes from baseline · ${list.length}`), h("span", { style: { flex: 1 } }),
      h("button", { onclick: () => d("demo.changes.toggle", {}, "changes box") }, "×")),
    h("div", { cls: "ch-list" }, ...list.map((c) => h("div", { cls: "ch-item" },
      h("span", { cls: "ch-area" }, c.area), h("b", {}, c.title), h("div", { cls: "ch-detail" }, c.detail), c.reason && h("div", { cls: "ch-reason" }, h("i", {}, "Reason: "), c.reason)))));
}
function renderTabs() {
  const tabs = [["midi", "MIDI EDITOR", "window.midi_editor"], ["automation", "AUTOMATION", "demo.automation_editor"], ["memory", "MEMORY LOCATIONS", "window.memory_locations"], ["history", "UNDO HISTORY", "window.undo_history"], ["files", "FILES", "demo.files_tab"]];
  $("#tabs").replaceChildren(...tabs.map(([k, l, id]) => h("span", { cls: "tab" + (V.bottom === k && V.window === "edit" ? " on" : ""), onclick: () => d(id, {}, "dock tabs") }, l)));
  $("#status").replaceChildren(`${S.session.name} · ${S.session.sampleRate} Hz · 24-bit · ${S.session.tracks.length} tracks · UI demo, no audio`,
    h("span", { cls: "spacer" }), h("span", { cls: "dbg-toggle", onclick: () => d("demo.changes.toggle", {}, "status bar") }, `Changes (${(window.SC_CHANGES || []).length}) (Ctrl+Shift+D)`),
    h("span", { cls: "dbg-toggle", onclick: () => d("demo.debug.toggle", {}, "status bar") }, "Debug (Ctrl+D)"));
}

// ---------------- render loop ----------------
function render() {
  renderMenubar(); renderToolbar(); renderLeft(); renderRight();
  $("#main").className = "main" + (V.window === "mix" ? " mix" : "") + (V.left ? "" : " left-closed") + (V.right || V.window === "mix" ? "" : " right-closed");
  if (V.window === "edit") renderEdit(); else renderMix();
  renderBottom(); renderTabs(); renderFloats();
  $("#debug").classList.toggle("closed", !V.debug);
  renderChanges();
}
// ---- Fake meters: from the demo waveforms and MIDI notes at the playhead, with some jitter. ----
const HELD = new Map(); // last shown level per meter, so that it falls instead of dropping
// A scrub is heard only while the pointer moves, so the meters jump then and fall when it rests.
// `only` limits it to one track (the MIDI Editor scrubs only its own notes).
let SCRUB = null;
function scrubMeters(only) {
  SCRUB ||= { only, timer: setInterval(drawMeters, 50) };
  SCRUB.moved = performance.now();
}
function endScrubMeters() { clearInterval(SCRUB?.timer); SCRUB = null; }
const sounding = () => S.transport.playing || (!!SCRUB && performance.now() - SCRUB.moved < 80);
// The level of one MIDI clip's own notes at `at`.
function noteLevel(c, at) {
  if (at < c.start || at >= c.start + c.length) return 0;
  const tick = (at - c.start) / Core.samplesPerBeat() * 960;
  let level = 0;
  for (const n of c.notes) if (tick >= n[1] && tick < n[1] + n[2]) level = Math.max(level, n[3] / 127 * (1 - 0.4 * (tick - n[1]) / n[2]));
  return level;
}
function trackLevel(t, at) {
  const anySolo = S.session.tracks.some((x) => x.mixer.solo);
  if (!sounding() || (SCRUB?.only ?? t.id) !== t.id || !t.clips || t.mixer.mute || (anySolo && !t.mixer.solo)) return 0;
  if (MX.solo !== null && !t.clips.some((c) => c.id === MX.solo)) return 0;
  const c = t.clips.find((x) => at >= x.start && at < x.start + x.length);
  if (!c) return 0;
  const level = c.kind === "Midi" ? noteLevel(c, at) : env(t.name, at);
  return level * Math.min(1.3, 10 ** (t.mixer.volume / 40)) * (0.85 + 0.3 * Math.random());
}
function showLevel(key, el, level) {
  const shown = S.transport.playing || SCRUB ? Math.max(level, (HELD.get(key) || 0) * 0.88) : 0;
  HELD.set(key, shown);
  el.style.height = Math.min(1, shown) * 100 + "%";
}
function drawMeters() {
  const at = S.transport.playhead, levels = new Map(S.session.tracks.map((t) => [t.id, trackLevel(t, at)]));
  document.querySelectorAll(".hmeter").forEach((m) => showLevel(+m.dataset.track, m.firstChild, levels.get(+m.dataset.track) || 0));
  const sum = Math.sqrt([...levels.values()].reduce((n, x) => n + x * x, 0)) * 0.72;
  document.querySelectorAll(".master i").forEach((bar, i) => {
    const level = sum * (0.92 + 0.16 * Math.random());
    if (level > 1) V.clipped = true;
    showLevel("master" + i, bar, level);
  });
  $(".master .clip-light")?.classList.toggle("on", !!V.clipped);
  // The MIDI Editor's meter: the notes of the clip it shows, whatever the mixer says.
  const bar = $(".clip-meter i"), pc = bar && midiClip();
  if (pc) showLevel("clip" + pc[1].id, bar, sounding() ? noteLevel(pc[1], at) * (0.9 + 0.2 * Math.random()) : 0);
}
// One metering mode for every meter: [id, name, label under the master]. Demo only: the
// levels do not change with it.
const METER_MODES = [["peak", "Sample Peak", "PK"], ["tp", "True Peak", "TP"], ["rms", "RMS", "RMS"], ["avg", "Average", "AVG"], ["vu", "VU", "VU"],
  ["lufs_m", "LUFS Momentary", "LUFS\nM"], ["lufs_s", "LUFS Short-term", "LUFS\nS"], ["lufs_i", "LUFS Integrated", "LUFS\nI"]];
const meterMode = () => METER_MODES.find((m) => m[0] === (V.meterMode || "peak"));
const masterMeter = () => h("div", { cls: "master" },
  h("button", { cls: "clip-light" + (V.clipped ? " on" : ""), title: "Stays on after a clip. Click: clear", onclick: () => { V.clipped = false; render(); } }),
  h("button", { cls: "bars", title: `Master level, ${meterMode()[1]} (fake). Click: metering mode for all meters`,
    onclick: (ev) => choose(ev, METER_MODES.map((m) => m[0]), meterMode()[0], (mode) => d("demo.meter_mode", { mode }, "master meter"), (id) => METER_MODES.find((m) => m[0] === id)[1]) },
    h("div", {}, h("i")), h("div", {}, h("i"))),
  h("span", { cls: "mode" }, meterMode()[2]));
// The playhead on the overview, while playing or scrubbing.
function overviewHead() {
  const el = $(".mmhead");
  if (!el) return;
  el.style.display = S.transport.playing || SCRUB ? "block" : "none";
  el.style.left = S.transport.playhead / timeMap.get().total * 100 + "%";
}
function tick() {
  const c = counterParts();
  $("#lcd-main") && ($("#lcd-main").textContent = c.main);
  $("#lcd-time") && ($("#lcd-time").textContent = c.time);
  $("#big-counter") && ($("#big-counter").textContent = c.main);
  const x = sx(S.transport.playhead) + "px";
  document.querySelectorAll(".playhead").forEach((p) => { p.style.left = x; p.style.display = ""; });
  $("#ph-arrow") && ($("#ph-arrow").style.left = x);
  drawMeters();
  overviewHead();
  if (MX.solo !== null) { // clip-only playback ends with the clip
    const pc = midiClip();
    if (!pc || pc[1].id !== MX.solo || S.transport.playhead >= pc[1].start + pc[1].length) { endSolo(); return d("transport.stop", {}, "midi editor"); }
  }
  if (V.bottom === "midi" && $("#roll")) drawRoll();
}
Core.on((kind) => {
  if (kind === "tick") return tick();
  if (!S.transport.playing) HELD.clear();
  if (MX.solo !== null && !S.transport.playing) endSolo();
  const search = document.activeElement?.classList.contains("search");
  render();
  if (search) { const s = $(".search"); s.focus(); s.setSelectionRange(s.value.length, s.value.length); }
});

// ---------------- search everything (Ctrl+K) ----------------
// One box for actions (every menu command), clips, tracks, markers, files and help.
// Prefixes narrow it: > actions, @ clips, # tracks, ! markers, ? help. Ctrl+F opens it on
// clips (type ">" for actions only). While it is open, matching clips light up on the timeline.
const PAL = { wrap: null, input: null, list: null, items: [], idx: 0, open: false };
const PAL_KINDS = { ">": "action", "@": "clip", "#": "track", "!": "marker", "?": "help" };
const PAL_GROUPS = [["action", "Actions", 6], ["clip", "Clips", 6], ["track", "Tracks", 4], ["marker", "Markers", 3], ["file", "Files", 3], ["help", "Help", 3]];
const PAL_BADGE = { action: "›", clip: "▭", track: "≡", marker: "⚑", file: "♫", help: "?" };
const HELP = () => [
  { title: "Search (Ctrl+K)", detail: "One box for actions, clips, tracks, markers, files and help. Prefixes: > actions, @ clips, # tracks, ! markers, ? help. Ctrl+F opens it on clips. Enter opens the result; on clips, Alt+Enter selects every match." },
  { title: "Keyboard basics", detail: "M marker (inside the selected clip, else on the song) · , / . nudge by a grid step (Ctrl: 1 ms) · Space play the selection / stop · Shift+Space loop · Enter while playing: stop here · Tab / Shift+Tab clip edges · Ctrl+←/→ transients · Ctrl+Z / Ctrl+Shift+Z undo/redo · Ctrl+A select all (all tracks after a click on a track name) · Ctrl+G group tracks in a folder · F6 Edit tool · Ctrl+= edit/mix window · Ctrl+D debug log · Ctrl+Shift+D changes from baseline." },
  ...(window.SC_CHANGES || []).map((c) => ({ title: c.title, detail: c.detail })),
];
function menuLeaves() {
  const out = [];
  const walk = (items, path) => items.forEach((it) => it.items ? walk(it.items, [...path, it.label]) : it.id && out.push({ ...it, path: path.join(" › ") }));
  [APP_MENU, ...SC_MENUS].forEach((m) => walk(m.items, [m.label]));
  for (const it of clipItems(midiSelected(), "search")) out.push({ ...it, id: it.label, path: "Clip (selected MIDI clips)" });
  out.push({ label: "New MIDI Clip", id: "midi.new_clip", path: "Clip (from the time selection, or one bar)", shortcut: "Enter" });
  return out;
}
function paletteQuery() {
  let q = PAL.input.value, kind = null;
  const m = q.match(/^([>@#!?])\s*/);
  if (m) { kind = PAL_KINDS[m[1]]; q = q.slice(m[0].length); }
  return { kind, words: q.toLowerCase().split(/\s+/).filter(Boolean) };
}
const palMatch = (words, ...texts) => {
  const t = texts.join(" ").toLowerCase();
  if (!words.every((w) => t.includes(w))) return -1;
  return words.length && texts[0].toLowerCase().startsWith(words[0]) ? 2 : 1;
};
const clipHits = (words) => S.session.tracks.flatMap((t) => t.clips.filter(() => words.length).map((c) => [t, c])).filter(([t, c]) => palMatch(words, c.name, t.name) >= 0);
function paletteItems() {
  const { kind, words } = paletteQuery(), all = [];
  const add = (k, score, label, sub, run, more = {}) => { if (score >= 0 && (!kind || kind === k)) all.push({ kind: k, score, label, sub, run, ...more }); };
  for (const it of menuLeaves()) add("action", palMatch(words, it.label, it.path), it.label, it.path, () => runCommand(it), { key: sc(it.shortcut || ""), disabled: it.disabled });
  for (const t of S.session.tracks) for (const c of t.clips)
    add("clip", words.length || kind === "clip" ? palMatch(words, c.name, t.name) : -1, c.name, `${t.name} · bar ${Core.barsBeats(c.start).bar} · ${Core.minSecs(c.start)}`, () => gotoClip(t, c));
  for (const t of S.session.tracks)
    add("track", palMatch(words, t.name, t.kind), t.name, t.kind + (t.hidden ? " · hidden" : "") + (folderOf(t) ? ` · in ${folderOf(t).name}` : ""), () => gotoTrack(t));
  for (const t of S.session.tracks) for (const c of t.clips) for (const m of c.markers || []) if (m.t >= 0 && m.t < c.length)
    add("marker", palMatch(words, m.name, c.name, "marker"), m.name, `In ${c.name} · ${Core.minSecs(c.start + m.t)}`, () => { gotoClip(t, c); d("edit.select", { start: c.start + m.t, end: c.start + m.t }, "search"); });
  S.session.markers.forEach((m, i) => add("marker", palMatch(words, m.name, "marker"), m.name, `Marker ${i + 1} · ${Core.minSecs(m.start)}`, () => d("markers.recall", { number: i + 1 }, "search")));
  for (const s of Core.sources()) add("file", palMatch(words, s.name, "file"), s.name, `File · ${s.channels}ch · ${s.used ? s.used + " clips" : "unused"}`, () => { V.bottom = "files"; render(); });
  for (const hl of HELP()) add("help", palMatch(words, hl.title, hl.detail), hl.title, hl.detail, () => { V.dialog = { title: hl.title, id: "help", body: hl.detail }; render(); });
  const out = [];
  for (const [k, name, limit] of PAL_GROUPS) {
    const g = all.filter((x) => x.kind === k).sort((a, b) => b.score - a.score || (a.disabled ? 1 : 0) - (b.disabled ? 1 : 0)).slice(0, kind ? 60 : limit);
    if (g.length) out.push({ header: name }, ...g);
  }
  return out;
}
function runCommand(it) {
  if (it.run) return it.run();
  if (it.id === "midi.new_clip" && newClipsFromSelection("search")) return;
  const r = d(it.id, {}, "search");
  if (r && r.note === "not mocked in demo" && /(\.\.\.|…)$/.test(it.label)) { V.dialog = { title: it.label.replace(/(\.\.\.|…)$/, ""), id: it.id }; render(); }
}
// Show a track: unhide it, open its folder, scroll it into view.
function reveal(t, source = "search") {
  if (t.hidden) d("track.hide", { tracks: [t.id], hidden: false }, source);
  const f = folderOf(t);
  if (f && !f.open) d("track.folder_toggle", { track: f.id, open: true }, source);
  if (V.window !== "edit") d("window.edit", {}, source);
}
const scrollToRow = (t) => document.querySelector(`#tracks-scroll .track[data-track="${t.id}"]`)?.scrollIntoView({ block: "nearest" });
function gotoClip(t, c, source = "search") {
  reveal(t, source);
  const span = (($("#center").clientWidth || 1000) - 150) * S.view.samplesPerPx;
  if (c.start < V.scrollX || c.start + Math.min(c.length, span * 0.8) > V.scrollX + span) V.scrollX = Math.max(0, c.start - span * 0.1);
  selectRange([t.id], c.start, c.start + c.length, source);
  scrollToRow(t);
}
function gotoTrack(t) { reveal(t); d("edit.select", { tracks: [t.id] }, "search"); scrollToRow(t); }
function selectAllHits() {
  const hits = clipHits(paletteQuery().words);
  if (!hits.length) return;
  hits.forEach(([t]) => reveal(t));
  const at = Math.min(...hits.map(([, c]) => c.start));
  d("edit.select", { tracks: [...new Set(hits.map(([t]) => t.id))], clips: hits.map(([, c]) => c.id), start: at, end: at }, "search Alt+Enter");
}
function applyFindHighlight() {
  const scroller = $("#tracks-scroll");
  if (!scroller) return;
  const { kind, words } = PAL.open ? paletteQuery() : { words: [] };
  const on = PAL.open && words.length && (!kind || kind === "clip");
  scroller.classList.toggle("finding", !!on);
  const hits = new Set(on ? clipHits(words).map(([, c]) => c.id) : []);
  scroller.querySelectorAll(".clip").forEach((el) => el.classList.toggle("hit", hits.has(+el.dataset.clip)));
}
function refreshPalette() {
  PAL.items = paletteItems();
  const runnable = PAL.items.map((x, i) => (x.header || x.disabled ? -1 : i)).filter((i) => i >= 0);
  if (!runnable.includes(PAL.idx)) PAL.idx = runnable[0] ?? -1;
  PAL.list.replaceChildren(...(PAL.items.length ? PAL.items.map((x, i) => x.header ? h("div", { cls: "pal-group" }, x.header)
    : h("div", { cls: "pal-row" + (i === PAL.idx ? " on" : "") + (x.disabled ? " disabled" : ""), onmousemove: () => { if (!x.disabled && PAL.idx !== i) { PAL.idx = i; refreshPalette(); } },
      onmousedown: (e) => { e.preventDefault(); if (!x.disabled) palRun(x, e.altKey); } },
      h("span", { cls: "pal-badge " + x.kind }, PAL_BADGE[x.kind]), h("span", { cls: "pal-label" }, x.label), h("span", { cls: "pal-sub" }, x.sub), x.key ? h("kbd", {}, x.key) : null))
    : [h("div", { cls: "pal-empty" }, "No match. Prefixes: > actions  @ clips  # tracks  ! markers  ? help")]));
  PAL.list.querySelector(".pal-row.on")?.scrollIntoView({ block: "nearest" });
  applyFindHighlight();
}
function palRun(x, alt) {
  closePalette();
  if (alt && x.kind === "clip") return selectAllHits();
  x.run();
}
function openPalette(prefix) {
  if (!PAL.wrap) {
    PAL.input = h("input", { cls: "pal-input", spellcheck: "false", placeholder: "Search actions, clips, tracks, markers, files, help…" });
    PAL.list = h("div", { cls: "pal-list" });
    PAL.wrap = h("div", { cls: "pal-wrap", onmousedown: (e) => { if (e.target === PAL.wrap) closePalette(); } },
      h("div", { cls: "palette" }, PAL.input, PAL.list,
        h("div", { cls: "pal-foot" }, "↑↓ move · Enter open · Alt+Enter select all matching clips · Esc close · > actions  @ clips  # tracks  ! markers  ? help")));
    PAL.input.oninput = () => { PAL.idx = 0; refreshPalette(); };
    PAL.input.onkeydown = (e) => {
      const runnable = PAL.items.map((x, i) => (x.header || x.disabled ? -1 : i)).filter((i) => i >= 0);
      const at = runnable.indexOf(PAL.idx);
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        PAL.idx = runnable[(at + (e.key === "ArrowDown" ? 1 : -1) + runnable.length) % runnable.length] ?? -1;
        refreshPalette();
      } else if (e.key === "Enter") {
        e.preventDefault();
        if (e.altKey && clipHits(paletteQuery().words).length) { closePalette(); selectAllHits(); }
        else if (PAL.items[PAL.idx]) palRun(PAL.items[PAL.idx], false);
      } else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closePalette(); }
    };
    document.body.append(PAL.wrap);
  }
  PAL.open = true;
  PAL.wrap.style.display = "";
  PAL.input.value = prefix;
  PAL.idx = 0;
  refreshPalette();
  PAL.input.focus();
  PAL.input.setSelectionRange(prefix.length, prefix.length);
}
function closePalette() {
  if (!PAL.open) return;
  PAL.open = false;
  PAL.wrap.style.display = "none";
  applyFindHighlight();
}
Core.registerUi({ "window.search": () => { setTimeout(() => openPalette(""), 0); return { open: true }; } });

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
  Home: ["transport.rtz"], End: ["transport.go_to_end"],

  "C-=": ["window.toggle_mix_edit"], "C-z": ["edit.undo"], "C-S-Z": ["edit.redo"], "C-a": ["edit.select_all"], "C-]": ["view.zoom_in"], "C-[": ["view.zoom_out"], "C-0": ["view.zoom_fit"],
  "C-d": ["demo.debug.toggle"], "C-S-D": ["demo.changes.toggle"], "C-g": ["track.move_to_new_folder"], "C-w": ["window.close"],
};
addEventListener("keydown", (e) => {
  // Search everything: Ctrl+K; Ctrl+F opens it on clips. (Ctrl+Shift+P is the browser's private window.)
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && (e.key === "k" || e.key === "f")) {
    e.preventDefault();
    openPalette(e.key === "k" ? "" : "@ ");
    return;
  }
  if (e.target.tagName === "INPUT") { if (e.key === "Escape") e.target.blur(); return; }
  if (rollKey(e)) return;
  if (e.key === " " && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault();
    d(e.shiftKey ? "transport.loop_selection" : "transport.toggle_edit", {}, e.shiftKey ? "key Shift+Space" : "key Space");
    return;
  }
  if ((e.key === "," || e.key === ".") && !e.altKey && V.window === "edit" && !openMenu && !V.dialog) {
    e.preventDefault(); nudge(e.key === "." ? 1 : -1, e.ctrlKey || e.metaKey, "key " + (e.ctrlKey ? "Ctrl+" : "") + e.key); return;
  }
  if (e.key.toLowerCase() === "m" && !e.ctrlKey && !e.metaKey && !e.altKey && V.window === "edit" && !openMenu && !V.dialog) { e.preventDefault(); addMarker(); return; }
  if (e.key === "Enter" && S.transport.playing && !openMenu && !V.dialog) { e.preventDefault(); d("transport.stop_here", {}, "key Enter"); return; }
  if (V.window === "edit" && !V.dialog && !e.altKey && !e.metaKey) {
    const hits = e.ctrlKey && !e.shiftKey && (e.key === "ArrowLeft" || e.key === "ArrowRight");
    if (hits || (e.key === "Tab" && !e.ctrlKey)) {
      e.preventDefault();
      d("edit.tab", { back: hits ? e.key === "ArrowLeft" : e.shiftKey, transients: hits }, "key " + (hits ? "Ctrl+" : e.shiftKey ? "Shift+" : "") + e.key);
      return;
    }
  }
  // Enter: with clips selected, type their position; on an empty span, a new MIDI clip; else "go to".
  if (e.key === "Enter" && !e.ctrlKey && !e.altKey && V.window === "edit" && !openMenu && !V.dialog) {
    e.preventDefault();
    if (S.edit.selectedClips.size || !newClipsFromSelection("key Enter")) positionBox();
    return;
  }
  if ((e.key === "Delete" || e.key === "Backspace") && !e.ctrlKey && !e.altKey && V.window === "edit" && deleteSelection(e.shiftKey, "key " + (e.shiftKey ? "Shift+" : "") + e.key)) { e.preventDefault(); return; }
  if (e.key === "Escape") {
    e.preventDefault();
    if (openMenu) closeMenus();
    else if (V.dialog) closeDialog();
    else if (V.floats.length) d("window.close", {}, "key Escape");
    return;
  }
  // After a click on a track name, Ctrl+A selects all tracks (not all clips).
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key === "a" && V.trackFocus) {
    e.preventDefault();
    d("edit.select", { tracks: visTracks().map((x) => x.id) }, "key C-a (tracks)");
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === "ArrowUp" || e.key === "ArrowDown") && V.window === "edit") {
    e.preventDefault(); bumpTracks(e.key === "ArrowUp" ? 1 : -1, "key " + e.key); return;
  }
  if (e.altKey && !e.ctrlKey && (e.key === "ArrowUp" || e.key === "ArrowDown") && V.window === "edit") {
    e.preventDefault(); moveSelected(e.key === "ArrowUp" ? -1 : 1); return;
  }
  if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === "f" && V.window === "edit") { e.preventDefault(); fitAll("key F"); return; }
  const k = (e.ctrlKey || e.metaKey ? "C-" : "") + (e.shiftKey && (e.ctrlKey || e.metaKey) ? "S-" : "") + e.key;
  const m = KEYS[k] || KEYS[e.key.length > 1 || !e.ctrlKey ? e.key : ""];
  if (!m || (!KEYS[k] && (e.ctrlKey || e.metaKey))) return;
  e.preventDefault();
  d(m[0], m[1] || {}, "key " + k.replace(" ", "Space"));
});
addEventListener("resize", () => render());
render();
// The Mix window of this layout: the model (no screen code), the demo song, then the drawing.
for (const file of ["model.js", "demo.js", "route.js", "graph.js"]) document.body.appendChild(Object.assign(document.createElement("script"), { src: document.currentScript.src.replace(/ui\.js.*$/, file), async: false }));

// Test hook: with #t in the address, the window title shows the last command and its
// result, so a scripted check can read it (xdotool getwindowname) instead of a screenshot.
if (location.hash === "#t") Core.onLog((en) => { document.title = `${en.id} ${JSON.stringify(en.params).slice(0, 80)} => ${JSON.stringify(en.result).slice(0, 120)}`; });
