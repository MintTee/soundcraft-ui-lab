// Fake core: an in-memory session plus a command dispatcher. It stands in for SoundCraft's
// engine (session model, transport, edit settings). No audio. The UI never changes this state
// directly: it calls Core.dispatch(id, params, source), and re-renders when Core emits.
"use strict";

const Core = (() => {
  const SR = SC_SESSION.sampleRate;
  const ENGINE_IDS = new Set(SC_COMMAND_IDS.engine);
  const UI_IDS = new Set(SC_COMMAND_IDS.ui);

  const state = {
    session: structuredClone(SC_SESSION),
    edit: {
      mode: SC_SESSION.edit.mode,          // Shuffle | Slip | Spot | Grid
      tool: SC_SESSION.edit.tool,          // Zoom | Trim | Selector | Grabber | Scrubber | Pencil | Smart
      gridOn: true,
      grid: "1/16 note",
      nudge: "0:01.000",
      selectedTracks: new Set(SC_SESSION.edit.selectedTracks),
      selectedClips: new Set(),
      selection: { start: 443072, end: 443072 },
    },
    transport: { playing: false, recording: false, loop: false, countoff: false, countoffBars: 2, playhead: 0, oneCursor: false, run: null, lastLoop: null },
    view: { samplesPerPx: 1816, scroll: 0, zoomPresets: [400, 900, 1816, 4000, 9000] },
    undo: [],    // {label, before}
    redo: [],
    dirty: false,
  };

  const listeners = new Set();
  const logListeners = new Set();
  const emit = (kind = "all") => listeners.forEach((f) => f(kind));

  // ---- time helpers (fixed tempo and meter, as in the demo session) ----
  const samplesPerBeat = () => (SR * 60) / state.session.bpm;
  const samplesPerBar = () => samplesPerBeat() * state.session.meter[0];
  function barsBeats(s) {
    const all = Math.round((s / samplesPerBeat()) * 960), per = state.session.meter[0];
    const beat = Math.floor(all / 960);
    const bar = Math.floor(beat / per) + 1;
    const b = (beat % per) + 1;
    const ticks = all % 960;
    return { bar, beat: b, ticks };
  }
  function minSecs(s) {
    const t = s / SR;
    const m = Math.floor(t / 60);
    return `${m}:${(t - m * 60).toFixed(3).padStart(6, "0")}`;
  }
  const sessionEnd = () => Math.max(...state.session.tracks.flatMap((t) => t.clips.map((c) => c.start + c.length)), 0);

  // ---- tracks ----
  function trackRefs(p) {
    const tr = state.session.tracks;
    if (!p || !p.tracks) return tr.filter((t) => state.edit.selectedTracks.has(t.id));
    return p.tracks.map((r) => tr.find((t) => t.id === r || t.name === r)).filter(Boolean);
  }
  // Imported files (the demo session has none listed): one per audio track, named after it.
  const sources = () => state.session.tracks.filter((t) => t.kind === "Audio").map((t, i) => ({
    id: 9000 + i, name: t.name, channels: t.format === "Stereo" ? 2 : 1,
    length: Math.max(SR, ...t.clips.map((c) => c.length)),
    used: state.session.tracks.reduce((n, x) => n + x.clips.filter((c) => c.name === t.name).length, 0),
  }));
  const findClip = (id) => state.session.tracks.flatMap((t) => t.clips.map((c) => [t, c])).find(([, c]) => c.id === id);

  // Clip markers are relative to the clip start: when the start moves, they stay on their audio.
  function shiftMarkers(c, by) {
    if (c.markers) c.markers = c.markers.map((m) => ({ ...m, t: m.t - by }));
    if (c.automation) c.automation = Object.fromEntries(Object.entries(c.automation).map(([id, points]) =>
      [id, points.map((point) => ({ ...point, t: point.t - by }))]));
  }
  function snapshot(label) {
    state.undo.push({ label, before: structuredClone(state.session) });
    if (state.undo.length > 64) state.undo.shift();
    state.redo = [];
    state.dirty = true;
  }

  // Where a block of `len` lands next to `at`, and how far the clips on that side must move.
  // Before a start, earlier clips go left. What passes zero is cut off: `cut` is the longest
  // piece lost and `gone` the number of clips lost whole.
  function roomFor(tracks, moving, at, side, len) {
    const others = tracks.flatMap((t) => t.clips.filter((c) => !moving.includes(c.id)));
    const next = Math.min(Infinity, ...others.filter((c) => c.start + c.length > at).map((c) => Math.max(at, c.start)));
    if (side === "end") return { pos: at, dir: 1, need: Math.max(0, at + len - next) };
    const before = others.filter((c) => c.start < at);
    const prevEnd = Math.max(0, ...before.map((c) => Math.min(at, c.start + c.length)));
    const pos = at - len, need = Math.max(0, prevEnd - pos);
    const cut = Math.max(0, -pos, ...before.map((c) => need - c.start));
    // A clip straddling `at` is split there first, so only its left part moves.
    const gone = before.filter((c) => Math.min(at, c.start + c.length) <= need).length;
    return { pos, dir: -1, need, cut, gone };
  }
  // Trim off what lies before the session start; false when nothing of the clip is left.
  function cutAtZero(c) {
    if (c.start < 0) shiftMarkers(c, -c.start);
    const cut = -c.start;
    if (cut <= 0) return true;
    if (cut >= c.length) return false;
    c.start = 0; c.length -= cut;
    if (c.offset !== undefined) c.offset += cut;
    if (c.notes) {
      const tk = Math.round(cut / samplesPerBeat() * 960);
      c.notes = c.notes.filter((n) => n[1] >= tk).map((n) => [n[0], n[1] - tk, ...n.slice(2)]);
    }
    return true;
  }
  // Cut the clip that straddles `at` in two.
  function splitAt(t, at) {
    const c = t.clips.find((x) => x.start < at && x.start + x.length > at);
    if (!c) return;
    const r = structuredClone(c), cut = at - c.start;
    r.id = Math.max(0, ...state.session.tracks.flatMap((x) => x.clips.map((k) => k.id))) + 1;
    shiftMarkers(r, cut);
    r.start = at; r.length = c.length - cut; c.length = cut;
    if (r.offset !== undefined) r.offset += cut;
    if (r.notes) {
      const tk = Math.round(cut / samplesPerBeat() * 960);
      r.notes = r.notes.filter((n) => n[1] >= tk).map((n) => [n[0], n[1] - tk, ...n.slice(2)]);
      c.notes = c.notes.filter((n) => n[1] < tk);
    }
    delete r.link; delete c.link;
    t.clips.splice(t.clips.indexOf(c) + 1, 0, r);
  }

  // ---- command handlers (ids follow SoundCraft's; see SC_COMMAND_IDS) ----
  const H = {
    "edit.mode": ({ mode }) => { state.edit.mode = cap(mode); return { mode: state.edit.mode }; },
    "edit.tool": ({ tool }) => { state.edit.tool = cap(tool); return { tool: state.edit.tool }; },
    "edit.snap_to_grid": ({ value } = {}) => { state.edit.gridOn = value ?? !state.edit.gridOn; return { value: state.edit.gridOn }; },
    "edit.select": (p = {}) => {
      if (p.tracks) state.edit.selectedTracks = new Set(trackRefs(p).map((t) => t.id));
      if (p.clips) state.edit.selectedClips = new Set(p.clips);
      if (p.start !== undefined) state.edit.selection = { start: p.start, end: p.end ?? p.start };
      return { tracks: [...state.edit.selectedTracks], clips: [...state.edit.selectedClips] };
    },
    // {clips?, by?, to?, track?}: track is where the first clip's track goes; the others keep their distance.
    "edit.move_clips": (p = {}) => {
      const ids = p.clips ?? [...state.edit.selectedClips];
      const items = ids.map(findClip).filter(Boolean);
      if (!items.length) return { ok: false, note: "no clips" };
      const vis = state.session.tracks.filter((t) => !t.hidden);
      const [t0, c0] = items[0];
      let by = p.to !== undefined ? Math.round(p.to) - c0.start : Math.round(p.by || 0);
      if (!p.cut) by = Math.max(by, -Math.min(...items.map(([, c]) => c.start))); // p.cut (demo only): trim at zero instead
      const shift = p.track !== undefined ? vis.indexOf(trackRefs({ tracks: [p.track] })[0]) - vis.indexOf(t0) : 0;
      const dest = items.map(([t, c]) => [t, c, vis[vis.indexOf(t) + shift]]);
      if (dest.some(([t, , to]) => !to || to.kind !== t.kind)) return { ok: false, note: "no track of the same kind there" };
      snapshot("Move Clips");
      if (state.transport.oneCursor && !state.session.graph) followAutomation(dest, by);
      for (const [t, c, to] of dest) {
        c.start += by;
        if (to !== t) { t.clips.splice(t.clips.indexOf(c), 1); to.clips.push(c); }
      }
      if (p.cut) for (const [, m, to] of dest) if (!cutAtZero(m)) to.clips.splice(to.clips.indexOf(m), 1);
      // The moved clips overwrite what they land on: covered clips go, the others are trimmed or split.
      let nextId = Math.max(0, ...state.session.tracks.flatMap((t) => t.clips.map((c) => c.id))) + 1;
      for (const [, m, to] of dest) {
        if (!to.clips.includes(m)) continue; // cut away whole
        const a = m.start, b = m.start + m.length, out = [];
        for (const c of to.clips) {
          const ca = c.start, cb = c.start + c.length;
          if (ids.includes(c.id) || cb <= a || ca >= b) { out.push(c); continue; }
          if (ca < a) out.push({ ...structuredClone(c), length: a - ca });
          if (cb > b) {
            const r = structuredClone(c);
            r.id = ca < a ? nextId++ : c.id;
            if (r.offset !== undefined) r.offset += b - ca;
            shiftMarkers(r, b - ca);
            r.start = b; r.length = cb - b;
            out.push(r);
          }
        }
        to.clips = out;
      }
      dest.forEach(([, , to]) => to.clips.sort((a, b) => a.start - b.start));
      return { clips: ids, by, track: dest[0][2].id };
    },
    // Demo only: put clips after a clip's end (side "end") or before a clip's start (side
    // "start") and move the clips on that side out of the way. `tracks` are further tracks (a
    // group) that move by the same amount, so they stay in time.
    "edit.insert_clips": (p = {}) => {
      const items = (p.clips || []).map(findClip).filter(Boolean);
      if (!items.length) return { ok: false, note: "no clips" };
      const vis = state.session.tracks.filter((t) => !t.hidden), [t0] = items[0];
      const shift = p.track !== undefined ? vis.indexOf(trackRefs({ tracks: [p.track] })[0]) - vis.indexOf(t0) : 0;
      const dest = items.map(([t, c]) => [t, c, vis[vis.indexOf(t) + shift]]);
      if (dest.some(([t, , to]) => !to || to.kind !== t.kind)) return { ok: false, note: "no track of the same kind there" };
      const at = Math.max(0, Math.round(p.at)), from = Math.min(...items.map(([, c]) => c.start));
      const len = Math.max(...items.map(([, c]) => c.start + c.length)) - from;
      const push = [...new Set([...dest.map(([, , to]) => to), ...(p.tracks ? trackRefs(p) : [])])];
      const room = roomFor(push, p.clips, at, p.side, len);
      snapshot("Insert Clips");
      for (const [t, c] of dest) t.clips.splice(t.clips.indexOf(c), 1);
      if (room.need) for (const t of push) {
        splitAt(t, at);
        for (const c of t.clips) {
          if (room.dir > 0 && c.start >= at) c.start += room.need;
          if (room.dir < 0 && c.start < at) c.start -= room.need;
        }
      }
      for (const [, c, to] of dest) { c.start += room.pos - from; to.clips.push(c); to.clips.sort((a, b) => a.start - b.start); }
      if (room.cut) for (const t of push) t.clips = t.clips.filter(cutAtZero);
      return { clips: p.clips, at: room.pos, side: p.side, pushed: room.dir * room.need };
    },
    // {ranges: [{track, start, end}], ripple?}: delete what is in each range; ripple closes the gap.
    "edit.clear": (p = {}) => {
      const ranges = (p.ranges || []).filter((r) => r.end > r.start);
      if (!ranges.length) return { ok: false, note: "nothing selected" };
      snapshot(p.ripple ? "Delete and Close Gap" : "Delete");
      for (const r of [...ranges].sort((a, b) => b.start - a.start)) { // right to left: earlier ranges stay put
        const [t] = trackRefs({ tracks: [r.track] });
        splitAt(t, r.start); splitAt(t, r.end);
        t.clips = t.clips.filter((c) => c.start < r.start || c.start >= r.end);
        if (p.ripple) for (const c of t.clips) if (c.start >= r.end) c.start -= r.end - r.start;
      }
      state.edit.selectedClips = new Set();
      return { ranges: ranges.length, ripple: !!p.ripple };
    },
    // {clip, start?, end?}: new edges in samples.
    "edit.trim_clip": (p = {}) => {
      const [, c] = findClip(p.clip) || [];
      if (!c) return { ok: false, note: "no such clip" };
      const a = Math.round(p.start ?? c.start), b = Math.round(p.end ?? c.start + c.length);
      if (a < 0 || b <= a) return { ok: false, note: "bad edges" };
      snapshot("Trim Clip");
      if (c.offset !== undefined) c.offset += a - c.start;
      shiftMarkers(c, a - c.start);
      c.start = a; c.length = b - a;
      return { clip: c.id, start: a, end: b };
    },
    // Demo only (no engine command yet): move the edge two touching clips share, as one undo step.
    "edit.trim_junction": (p = {}) => {
      const [, l] = findClip(p.left) || [], [, r] = findClip(p.right) || [];
      if (!l || !r || l.start + l.length !== r.start) return { ok: false, note: "clips do not touch" };
      const at = Math.round(p.at);
      if (at <= l.start || at >= r.start + r.length) return { ok: false, note: "edge out of range" };
      snapshot("Trim Clips");
      const end = r.start + r.length;
      if (r.offset !== undefined) r.offset += at - r.start;
      shiftMarkers(r, at - r.start);
      l.length = at - l.start; r.start = at; r.length = end - at;
      return { left: l.id, right: r.id, at };
    },
    // {source, track, at?}: put a whole imported file on an audio track (at: samples).
    "clip.place_source": (p = {}) => {
      const src = sources().find((x) => x.id === p.source || x.name === p.source);
      const [t] = trackRefs({ tracks: [p.track] });
      if (!src || !t || t.kind !== "Audio") return { ok: false, note: "needs a file and an audio track" };
      snapshot("Place File");
      const id = Math.max(...state.session.tracks.flatMap((x) => [x.id, ...x.clips.map((c) => c.id)])) + 1;
      const c = { id, name: src.name, start: Math.max(0, Math.round(p.at ?? state.edit.selection.start)), length: src.length, kind: "Audio" };
      t.clips.push(c); t.clips.sort((a, b) => a.start - b.start);
      return { clip: id, track: t.id };
    },
    "edit.select_none": () => { state.edit.selectedClips.clear(); return {}; },
    "edit.select_all": () => {
      state.edit.selectedClips = new Set(state.session.tracks.flatMap((t) => t.clips.map((c) => c.id)));
      state.edit.selection = { start: 0, end: sessionEnd() };
      return { clips: state.edit.selectedClips.size };
    },
    "edit.undo": () => {
      const u = state.undo.pop();
      if (!u) return { ok: false, note: "nothing to undo" };
      state.redo.push({ label: u.label, before: structuredClone(state.session) });
      state.session = u.before;
      return { undone: u.label };
    },
    "edit.redo": () => {
      const r = state.redo.pop();
      if (!r) return { ok: false, note: "nothing to redo" };
      state.undo.push({ label: r.label, before: structuredClone(state.session) });
      state.session = r.before;
      return { redone: r.label };
    },
    "view.zoom_in": () => zoom(state.view.samplesPerPx / 1.5),
    "view.zoom_out": () => zoom(state.view.samplesPerPx * 1.5),
    // Demo only: set the zoom to any level (mouse zoom is continuous).
    "view.zoom_to": ({ samples_per_px }) => zoom(samples_per_px),
    "view.zoom_preset": ({ preset }) => zoom(state.view.zoomPresets[preset - 1]),
    "view.zoom_fit": ({ width_px = 1000 } = {}) => zoom(sessionEnd() / width_px),
    "view.zoom_to_selection": ({ width_px = 1000 } = {}) => {
      const { start, end } = state.edit.selection;
      return end > start ? zoom((end - start) / width_px) : { ok: false, note: "no selection" };
    },
    // Demo only.
    "session.tempo_set": ({ bpm }) => { if (!(bpm >= 20 && bpm <= 400)) return { ok: false, note: "tempo: 20 to 400" }; snapshot("Tempo"); state.session.bpm = bpm; return { bpm }; },
    "session.meter_set": ({ meter }) => { if (!(meter?.[0] >= 1 && meter[0] <= 32 && meter[1] === 4)) return { ok: false, note: "the demo counts bars in x/4 only" }; snapshot("Meter"); state.session.meter = meter; return { meter }; },
    "options.countoff_bars": ({ bars }) => { state.transport.countoffBars = bars; state.transport.countoff = true; return { bars }; },
    "view.grid": ({ value }) => { state.edit.grid = value; return { value }; },
    "view.nudge": ({ value }) => { state.edit.nudge = value; return { value }; },

    "transport.toggle": () => (state.transport.playing ? H["transport.stop"]() : H["transport.play"]()),
    "transport.play": () => { state.transport.playing = true; startClock(); return { playing: true }; },
    "transport.stop": () => { state.transport.run = null; state.transport.playing = false; state.transport.recording = false; return { playing: false }; },
    // Demo only. Play the edit selection once, or on from a bare cursor ({from}: from there).
    "transport.play_edit": ({ from } = {}) => {
      const { start, end } = state.edit.selection, a = from ?? start;
      state.transport.run = { end: from === undefined && end > start ? end : null, loop: null };
      state.transport.playhead = a; state.transport.playing = true; startClock();
      return { playing: true, from: a, end: state.transport.run.end };
    },
    "transport.toggle_edit": () => (state.transport.playing ? H["transport.stop"]() : H["transport.play_edit"]()),
    // Demo only. Loop the selection (without one, the last loop). The range is fixed until stop.
    "transport.loop_selection": () => {
      const { start, end } = state.edit.selection, r = end > start ? { start, end } : state.transport.lastLoop;
      if (!r) return { ok: false, note: "no selection and no earlier loop" };
      state.transport.lastLoop = r; state.transport.run = { end: null, loop: r }; state.transport.playhead = r.start;
      if (!state.transport.playing) { state.transport.playing = true; startClock(); }
      return { loop: r };
    },
    // Demo only. Stop, and leave the cursor where playback was.
    "transport.stop_here": () => {
      if (!state.transport.playing) return { ok: false, note: "not playing" };
      const at = Math.round(state.transport.playhead);
      state.edit.selection = { start: at, end: at };
      H["transport.stop"]();
      return { at };
    },
    // Demo only. Linked MIDI clips share their notes.
    "clip.duplicate_linked": (p = {}) => {
      const [t, c] = findClip((p.clips ?? [...state.edit.selectedClips])[0]) || [];
      if (!c || c.kind !== "Midi") return { ok: false, note: "select a MIDI clip" };
      snapshot("Duplicate Linked");
      let at = c.start + c.length;
      for (const o of [...t.clips].sort((a, b) => a.start - b.start)) if (o.start < at + c.length && o.start + o.length > at) at = o.start + o.length;
      const all = state.session.tracks.flatMap((x) => [x.id, ...x.clips.map((k) => k.id)]), id = Math.max(...all) + 1;
      c.link = c.link ?? c.id;
      t.clips.push({ ...structuredClone(c), id, start: at }); t.clips.sort((a, b) => a.start - b.start);
      return { clip: id, at, link: c.link };
    },
    "clip.make_unique": (p = {}) => {
      const cs = (p.clips ?? [...state.edit.selectedClips]).map(findClip).filter((x) => x && x[1].link);
      if (!cs.length) return { ok: false, note: "no linked clip selected" };
      snapshot("Make Unique");
      for (const [, c] of cs) delete c.link;
      return { clips: cs.map(([, c]) => c.id) };
    },
    // Demo only. {from: notes, what: velocity|length|timing|all, clips}: note by note in time
    // order, the source pattern repeating. Timing is each note's offset from the 1/16 grid.
    "midi.paste_attributes": (p = {}) => {
      const cs = (p.clips ?? [...state.edit.selectedClips]).map(findClip).filter((x) => x && x[1].kind === "Midi").map((x) => x[1]);
      if (!p.from?.length || !cs.length) return { ok: false, note: "copy attributes, then select MIDI clips" };
      snapshot("Paste Note Attributes");
      const has = (k) => p.what === k || p.what === "all", off = (n) => n[1] - Math.round(n[1] / 240) * 240;
      for (const c of cs) {
        c.notes.forEach((n, i) => {
          const s = p.from[i % p.from.length];
          if (has("velocity")) n[3] = s[3];
          if (has("length")) n[2] = s[2];
          if (has("timing")) n[1] = Math.max(0, Math.round(n[1] / 240) * 240 + off(s));
        });
        syncLinked(c);
      }
      return { clips: cs.map((c) => c.id), what: p.what };
    },
    "transport.record": () => {
      state.transport.recording = !state.transport.recording;
      if (state.transport.recording && !state.transport.playing) H["transport.play"]();
      return { recording: state.transport.recording };
    },
    "transport.rtz": () => locate(0),
    "transport.go_to_end": () => locate(sessionEnd()),
    "transport.rewind": ({ seconds = 1 } = {}) => locate(Math.max(0, state.transport.playhead - seconds * SR)),
    "transport.fast_forward": ({ seconds = 1 } = {}) => locate(state.transport.playhead + seconds * SR),
    "transport.locate": ({ at }) => locate(at),
    "options.loop_playback": ({ value } = {}) => { state.transport.loop = value ?? !state.transport.loop; return { value: state.transport.loop }; },
    "options.countoff": ({ value } = {}) => { state.transport.countoff = value ?? !state.transport.countoff; return { value: state.transport.countoff }; },

    "mix.mute": (p) => flag(p, "mute", "Mute"),
    "mix.phase_invert": (p) => flag(p, "invert", "Phase Invert"),
    "demo.fader_move": (p) => {
      const [t] = trackRefs({ tracks: [p.track] });
      if (!t) return { ok: false, note: "no track" };
      snapshot("Move Fader");
      t.mixer.faderBefore = p.before;
      return { track: t.id, before: p.before };
    },
    // VCA (demo only): one gain that offsets several faders; a fader may follow several.
    "demo.vca_add": (p) => {
      const ts = trackRefs(p);
      snapshot("New VCA");
      const list = (state.session.vcas ||= []), id = Math.max(0, ...list.map((v) => v.id)) + 1;
      list.push({ id, db: 0, targets: ts.map((t) => t.id) });
      return { vca: id, tracks: ts.map((t) => t.name) };
    },
    "demo.vca_link": (p) => {
      const v = (state.session.vcas || []).find((x) => x.id === p.vca), [t] = trackRefs({ tracks: [p.track] });
      if (!v || !t) return { ok: false, note: "no VCA or track" };
      snapshot("VCA Link");
      const on = !v.targets.includes(t.id);
      v.targets = on ? [...v.targets, t.id] : v.targets.filter((x) => x !== t.id);
      t.mixer.volume = clamp(t.mixer.volume + (on ? v.db : -v.db), -144, 12);
      return { vca: v.id, track: t.name, on };
    },
    "demo.vca_level": (p) => {
      const v = (state.session.vcas || []).find((x) => x.id === p.vca);
      if (!v) return { ok: false, note: "no VCA" };
      snapshot("VCA Fader");
      const db = clamp(p.db, -144, 12), by = db - v.db;
      v.db = db;
      trackRefs({ tracks: v.targets }).forEach((t) => { t.mixer.volume = clamp(t.mixer.volume + by, -144, 12); });
      return { vca: v.id, db };
    },
    "demo.vca_remove": (p) => {
      if (!state.session.vcas?.some((x) => x.id === p.vca)) return { ok: false, note: "no VCA" };
      snapshot("Remove VCA");
      state.session.vcas = state.session.vcas.filter((x) => x.id !== p.vca);
      return {};
    },
    // Skip a track's plug-ins; each one keeps its own bypass.
    "track.bypass_inserts": (p) => flag({ ...p, value: p.bypass }, "bypass", "Bypass Inserts"),
    // exclusive (demo extension): solo these alone; again on the only soloed ones: clear.
    "mix.solo": (p) => {
      if (!p.exclusive) return flag(p, "solo", "Solo");
      const ts = trackRefs(p), all = state.session.tracks;
      if (!ts.length) return { ok: false, note: "no track" };
      snapshot("Solo");
      const real = ts.filter((t) => t.kind !== "Folder");
      const value = !(real.length ? real : ts).every((t) => t.mixer.solo) || all.some((t) => t.mixer.solo && !ts.includes(t));
      all.forEach((t) => { t.mixer.solo = value && ts.includes(t); });
      return { tracks: ts.map((t) => t.name), value };
    },
    "mix.record_arm": (p) => flag(p, "arm", "Record Enable", false),
    "mix.input_monitor": (p) => flag(p, "inputMon", "Input Monitoring", false),
    "mix.volume": (p) => {
      const ts = trackRefs(p);
      if (!p.merge) snapshot("Volume");
      ts.forEach((t) => { t.mixer.volume = clamp(p.db ?? t.mixer.volume + (p.delta_db || 0), -144, 12); });
      return { db: ts[0]?.mixer.volume };
    },
    "mix.pan": (p) => {
      const ts = trackRefs(p);
      if (!p.merge) snapshot("Pan");
      ts.forEach((t) => { t.mixer.pan[p.index || 0] = clamp(p.pan, -1, 1); });
      return { pan: p.pan };
    },
    "mix.automation_mode": (p) => {
      snapshot("Automation Mode");
      trackRefs(p).forEach((t) => { t.mixer.automation = cap(p.mode); });
      return { mode: p.mode };
    },
    "track.freeze": (p) => {
      const ts = trackRefs(p), on = p.value ?? !ts.every((t) => t.frozen);
      snapshot(on ? "Freeze" : "Unfreeze");
      ts.forEach((t) => { t.frozen = on; });
      return { frozen: on };
    },
    "track.rename": (p) => {
      const t = state.session.tracks.find((x) => x.id === p.track);
      if (!t || !p.name) return { ok: false, note: "a track and a name are required" };
      snapshot("Rename Track"); t.name = p.name;
      return { name: t.name };
    },
    "track.duplicate": (p) => {
      const ts = trackRefs(p), all = state.session.tracks;
      snapshot("Duplicate Track");
      let tid = Math.max(...all.map((t) => t.id)) + 1, cid = Math.max(0, ...all.flatMap((t) => t.clips.map((c) => c.id))) + 1;
      const made = ts.map((t) => {
        const copy = JSON.parse(JSON.stringify(t));
        copy.id = tid++; copy.name = t.name + ".dup"; copy.clips.forEach((c) => { c.id = cid++; });
        all.splice(all.indexOf(t) + 1, 0, copy);
        return copy.id;
      });
      state.edit.selectedTracks = new Set(made);
      return { tracks: made };
    },
    "track.delete": (p) => {
      const gone = new Set(trackRefs(p).map((t) => t.id));
      snapshot("Delete Track");
      state.session.tracks = state.session.tracks.filter((t) => !gone.has(t.id));
      state.edit.selectedTracks = new Set(); state.edit.selectedClips = new Set();
      return { deleted: gone.size };
    },
    "track.view": (p) => { trackRefs(p).forEach((t) => { t.view = p.view; }); return { view: p.view }; },
    "track.hide": (p) => {
      trackRefs(p).forEach((t) => { t.hidden = p.hidden ?? !t.hidden; });
      return {};
    },
    // height: a preset name, or (demo extension) a number of pixels.
    "track.height": (p) => {
      trackRefs(p).forEach((t) => {
        if (typeof p.height === "number") t.heightPx = clamp(Math.round(p.height), 22, 400); // 22 px = folded to one row
        else { t.height = cap(p.height); delete t.heightPx; }
      });
      return { height: p.height };
    },
    // Folders are groups: a Folder track holds member tracks (t.folder = its id) and
    // links them: edit (selection and clip edits) and mix (mute, solo).
    "track.move_to_new_folder": (p = {}) => {
      const ts = trackRefs(p).filter((t) => t.kind !== "Folder");
      if (!ts.length) return { ok: false, note: "no track" };
      snapshot("Move to New Folder");
      const id = Math.max(...state.session.tracks.map((t) => t.id), ...state.session.tracks.flatMap((t) => t.clips.map((c) => c.id))) + 1;
      const mixer = { ...structuredClone(ts[0].mixer), mute: false, solo: false, arm: false, inserts: [null, null, null, null, null], sends: [null, null, null, null, null] };
      const f = { id, name: p.name || "Group " + (state.session.tracks.filter((t) => t.kind === "Folder").length + 1), kind: "Folder", format: "Mono",
        color: ts[0].color, view: "blocks", height: "Mini", clips: [], open: true, link: { edit: true, mix: true }, mixer };
      const at = state.session.tracks.indexOf(ts[0]);
      state.session.tracks = state.session.tracks.filter((t) => !ts.includes(t));
      state.session.tracks.splice(Math.min(at, state.session.tracks.length), 0, f, ...ts);
      ts.forEach((t) => { t.folder = id; });
      return { folder: id, tracks: ts.map((t) => t.id) };
    },
    "track.folder_toggle": (p = {}) => {
      const [f] = trackRefs({ tracks: [p.track] });
      if (!f || f.kind !== "Folder") return { ok: false, note: "not a folder" };
      f.open = p.open ?? !f.open;
      return { open: f.open };
    },
    // {tracks, before: track id or null (the end)}. A folder moves with its tracks. Landing
    // before a folder's member joins that folder, anywhere else leaves it (no nesting).
    "track.move": (p = {}) => {
      const tr = state.session.tracks, ids = new Set(trackRefs(p).map((t) => t.id));
      const moving = tr.filter((t) => ids.has(t.id) || ids.has(t.folder));
      if (!moving.length) return { ok: false, note: "no track" };
      let i = p.before == null ? tr.length : tr.findIndex((t) => t.id === p.before);
      while (i < tr.length && moving.includes(tr[i])) i++;
      const rest = tr.filter((t) => !moving.includes(t));
      let at = i < tr.length ? rest.indexOf(tr[i]) : rest.length, join = rest[at]?.folder;
      if (join && moving.some((t) => t.kind === "Folder")) { at = rest.findIndex((t) => t.id === join); join = undefined; }
      const next = [...rest.slice(0, at), ...moving, ...rest.slice(at)];
      const loose = moving.filter((t) => t.kind !== "Folder" && !moving.some((f) => f.id === t.folder));
      if (next.every((t, k) => t === tr[k]) && loose.every((t) => t.folder === join)) return { ok: false, note: "already there" };
      snapshot("Move Track");
      for (const t of loose) { if (join) t.folder = join; else delete t.folder; }
      state.session.tracks = next.filter((t) => t.kind !== "Folder" || next.some((x) => x.folder === t.id));
      return { tracks: moving.map((t) => t.id) };
    },
    "track.remove_from_folder": (p = {}) => {
      const ts = trackRefs(p).filter((t) => t.folder);
      if (!ts.length) return { ok: false, note: "no track in a folder" };
      snapshot("Remove from Folder");
      for (const t of ts) {
        const fid = t.folder, tr = state.session.tracks;
        delete t.folder;
        tr.splice(tr.indexOf(t), 1);
        const last = tr.reduce((i, x, k) => (x.id === fid || x.folder === fid ? k : i), -1);
        tr.splice(last + 1, 0, t);
        if (!tr.some((x) => x.folder === fid)) state.session.tracks = tr.filter((x) => x.id !== fid);
      }
      return { tracks: ts.map((t) => t.id) };
    },
    "track.ungroup": (p = {}) => {
      const [f] = trackRefs({ tracks: [p.group] });
      if (!f || f.kind !== "Folder") return { ok: false, note: "not a group" };
      snapshot("Delete Group");
      state.session.tracks.forEach((t) => { if (t.folder === f.id) delete t.folder; });
      state.session.tracks = state.session.tracks.filter((t) => t !== f);
      return {};
    },
    "track.group_modify": (p = {}) => {
      const [f] = trackRefs({ tracks: [p.group] });
      if (!f || f.kind !== "Folder") return { ok: false, note: "not a group" };
      if (p.name) f.name = p.name;
      if (p.edit !== undefined) f.link.edit = !!p.edit;
      if (p.mix !== undefined) f.link.mix = !!p.mix;
      return { edit: f.link.edit, mix: f.link.mix };
    },

    "markers.recall": ({ number }) => {
      const m = state.session.markers[number - 1];
      if (!m) return { ok: false, note: "no such marker" };
      state.edit.selection = { start: m.start, end: m.start };
      return locate(m.start);
    },
    "markers.edit": ({ id, name, start }) => {
      const m = state.session.markers.find((x) => x.id === id);
      if (!m) return { ok: false, note: "no such marker" };
      snapshot("Edit Memory Location");
      const t = state.session.markers.find((x) => x.id === id);
      if (name) t.name = name;
      if (start !== undefined) t.start = Math.max(0, Math.round(start));
      state.session.markers.sort((a, b) => a.start - b.start);
      return { id, name: t.name, start: t.start };
    },
    "markers.delete": ({ id }) => {
      if (!state.session.markers.some((x) => x.id === id)) return { ok: false, note: "no such marker" };
      snapshot("Delete Memory Location");
      state.session.markers = state.session.markers.filter((x) => x.id !== id);
      return { id };
    },
    // Demo only: markers inside a clip ({at}: samples from the clip start; name null deletes).
    "clip.marker_add": ({ clip, at, name }) => {
      const [, c] = findClip(clip) || [];
      if (!c || !(at >= 0 && at < c.length)) return { ok: false, note: "not inside a clip" };
      if (c.markers?.some((m) => m.t === Math.round(at))) return { ok: false, note: "there is already a marker here" };
      snapshot("New Clip Marker");
      const all = state.session.tracks.flatMap((t) => t.clips.flatMap((k) => k.markers || []));
      const m = { id: Math.max(0, ...all.map((x) => x.id)) + 1, t: Math.round(at), name: name || `Mark ${(c.markers?.length || 0) + 1}` };
      c.markers = [...(c.markers || []), m];
      return { clip: c.id, marker: m.id, at: m.t };
    },
    "clip.marker_set": ({ clip, marker, name }) => {
      const [, c] = findClip(clip) || [];
      if (!c?.markers?.some((m) => m.id === marker)) return { ok: false, note: "no such clip marker" };
      snapshot(name === null ? "Delete Clip Marker" : "Rename Clip Marker");
      c.markers = name === null ? c.markers.filter((m) => m.id !== marker) : c.markers.map((m) => (m.id === marker ? { ...m, name } : m));
      return { clip, marker };
    },
    // Demo only: the tempo curve. Its first point drives the demo's bar math; later ones are drawn only.
    "session.tempo_curve_set": ({ points }) => {
      if (!points?.length) return { ok: false, note: "the song keeps one tempo point" };
      snapshot("Tempo Curve");
      state.session.tempo = points.map((x) => ({ t: Math.round(x.t), v: +x.v.toFixed(1), c: +(x.c || 0).toFixed(3) }));
      state.session.bpm = state.session.tempo[0].v;
      return { points: points.length };
    },
    // Demo only: time signature, key and chord flags on bar lines. {id?, kind, bar, text}; text null deletes.
    "session.flag_set": ({ id, kind, bar, text }) => {
      if (kind === "meter" && text !== null && !/^\d+\/(1|2|4|8|16)$/.test(text)) return { ok: false, note: "such as 4/4 or 7/8" };
      if (text !== null && !text.trim()) return { ok: false, note: "empty" };
      snapshot("Song Flag");
      const list = (state.session.flags || []).filter((f) => f.id !== id && !(f.kind === kind && f.bar === bar));
      if (text !== null) list.push({ id: id ?? Date.now(), kind, bar, text: text.trim() });
      state.session.flags = list;
      return { kind, bar, text };
    },
    "markers.add": ({ name, at: where } = {}) => {
      snapshot("New Memory Location");
      const at = where ?? state.edit.selection.start;
      const n = state.session.markers.length + 1;
      state.session.markers.push({ id: Math.max(1000, ...state.session.markers.map((x) => x.id)) + 1, name: name || `Marker ${n}`, start: at });
      state.session.markers.sort((a, b) => a.start - b.start);
      return { number: n, at };
    },

    // MIDI editor toolbar (the app sends these through event.* commands)
    "event.change_velocity": (p) => midiEdit("Change Velocity", (n) => { n[3] = clamp(n[3] + p.delta, 1, 127); }, null, p),
    "event.quantize": (p) => midiEdit("Quantize", (n) => { n[1] = Math.round(n[1] / 240) * 240; }, null, p),
    "event.change_duration": (p) => midiEdit("Legato", null, (notes) => {
      notes.sort((a, b) => a[1] - b[1]);
      notes.forEach((n) => {
        const next = notes.find((m) => m[1] > n[1]);
        if (next) n[2] = next[1] - n[1];
      });
    }, p),
    // {clip, notes, label?}: replace a clip's notes in one undo step. The clip grows to the
    // next bar when a note ends after it.
    "midi.notes_set": (p = {}) => {
      const [, c] = findClip(p.clip) || [];
      if (!c || c.kind !== "Midi") return { ok: false, note: "no MIDI clip" };
      snapshot(p.label || "Edit Notes");
      c.notes = p.notes.map((n) => [n[0], Math.max(0, Math.round(n[1])), Math.max(1, Math.round(n[2])), n[3]]).sort((a, b) => a[1] - b[1] || a[0] - b[0]);
      const end = Math.max(0, ...c.notes.map((n) => n[1] + n[2])), spt = samplesPerBeat() / 960;
      if (end * spt > c.length) c.length = Math.ceil(end / (960 * state.session.meter[0])) * 960 * state.session.meter[0] * spt;
      syncLinked(c);
      return { clip: c.id, notes: c.notes.length, length: Math.round(c.length) };
    },
    // {track?, start?, end?, at?}: an empty MIDI clip. Without start/end: the time selection,
    // or one bar at `at` (default: the insertion point).
    "midi.new_clip": (p = {}) => {
      const pick = p.track !== undefined ? trackRefs({ tracks: [p.track] }) : state.session.tracks.filter((t) => state.edit.selectedTracks.has(t.id));
      const t = pick.find((x) => x.kind === "Instrument") || (p.track === undefined && state.session.tracks.find((x) => x.kind === "Instrument"));
      if (!t) return { ok: false, note: "no instrument track" };
      const sel = state.edit.selection, ranged = p.start === undefined && p.at === undefined && sel.end > sel.start;
      const a = Math.max(0, Math.round(p.start ?? p.at ?? sel.start)), b = Math.round(p.end ?? (ranged ? sel.end : a + samplesPerBar()));
      if (b <= a) return { ok: false, note: "empty range" };
      snapshot("New MIDI Clip");
      const id = Math.max(...state.session.tracks.flatMap((x) => [x.id, ...x.clips.map((c) => c.id)])) + 1;
      t.clips.push({ id, name: t.name, start: a, length: b - a, kind: "Midi", notes: [] });
      t.clips.sort((x, y) => x.start - y.start);
      return { clip: id, track: t.id, start: a, end: b };
    },
    // Demo only (SoundCraft edits one point per command): replace a clip's gain points, or a
    // track's automation lane, in one undo step. Points {t, v, c}; c bends the next segment.
    "clip.gain_set": (p = {}) => {
      const [, c] = findClip(p.clip) || [];
      if (!c) return { ok: false, note: "no clip" };
      snapshot(p.label || "Clip Gain");
      c.gain = p.points.map((x) => ({ t: Math.round(x.t), v: +x.v.toFixed(2), c: +(x.c || 0).toFixed(3) })).sort((a, b) => a.t - b.t);
      return { clip: c.id, points: c.gain.length };
    },
    // Demo only: each track has a chain of blocks, in signal order, ahead of its fader. A
    // block's curve is t.auto["b<id>"]; the fader's stays t.auto.volume.
    "chain.add": (p) => withChain(p, "Add Block", (t, chain) => {
      const id = Math.max(0, ...chain.map((b) => b.id)) + 1, base = p.plugin || p.type[0].toUpperCase() + p.type.slice(1);
      const n = chain.filter((b) => b.type === p.type && (p.type !== "plugin" || b.plugin === p.plugin)).length;
      chain.push({ id, type: p.type, plugin: p.plugin, name: n ? `${base} ${n + 1}` : base });
      return id;
    }),
    "chain.remove": (p) => withChain(p, "Remove Block", (t, chain, i) => { chain.splice(i, 1); if (t.mixer.faderBefore === p.block) t.mixer.faderBefore = chain[i]?.id ?? null; if (t.auto) delete t.auto["b" + p.block]; retarget(t.id, p.block); }),
    "chain.move": (p) => withChain(p, "Move Block", (t, chain, i) => {
      const [b] = chain.splice(i, 1);
      if (t.mixer.faderBefore === b.id) t.mixer.faderBefore = chain[i]?.id ?? null;
      chain.splice(p.to, 0, b);
      if (p.faderBefore !== undefined) t.mixer.faderBefore = p.faderBefore === "moved" ? b.id : p.faderBefore;
    }),
    "chain.set": (p) => withChain(p, "Change Block", (t, chain, i) => { for (const k of ["name", "bypass", "value", "invert"]) if (p[k] !== undefined) chain[i][k] = p[k]; }),
    "chain.duplicate": (p) => withChain(p, "Duplicate Block", (t, chain, i) => {
      const id = Math.max(...chain.map((b) => b.id)) + 1;
      chain.splice(i + 1, 0, { ...chain[i], id, name: chain[i].name + " copy" });
      if (t.auto?.["b" + p.block]) t.auto["b" + id] = structuredClone(t.auto["b" + p.block]);
      return id;
    }),
    // ---- Routing (Mix graph). A bus is an Aux track whose input is the bus name; a track
    // whose output is no bus goes to the main output.
    "track.output": (p) => {
      const ts = trackRefs(p).filter((t) => t.kind !== "Master");
      if (!ts.length) return { ok: false, note: "no track" };
      const open = p.output === "main" || p.output === "none", bus = open ? null : busTrack(p.output);
      if (!open && !bus) return { ok: false, note: "no such bus" };
      if (bus && ts.some((t) => feeds(bus, t))) return { ok: false, note: "would feed back" };
      snapshot("Track Output");
      ts.forEach((t) => { t.mixer.output = bus ? bus.mixer.input : p.output === "none" ? "none" : "Out 1-2"; });
      return { tracks: ts.map((t) => t.name), output: p.output };
    },
    "mix.send": (p) => {
      const [t] = trackRefs({ tracks: [p.track] }), bus = busTrack(p.bus);
      if (!t || !bus) return { ok: false, note: "no track or bus" };
      if (feeds(bus, t)) return { ok: false, note: "would feed back" };
      const sends = t.mixer.sends, had = sends.findIndex((x) => x?.bus === bus.mixer.input);
      const slot = p.slot ?? (had >= 0 ? had : sends.findIndex((x) => !x));
      if (slot < 0) return { ok: false, note: "all send slots are in use" };
      snapshot("Send");
      sends[slot] = { bus: bus.mixer.input, db: clamp(p.level_db ?? sends[slot]?.db ?? -12, -144, 12), pre_fader: !!p.pre_fader };
      return { track: t.id, slot, bus: bus.mixer.input };
    },
    "mix.send_level": (p) => {
      const [t] = trackRefs({ tracks: [p.track] }), send = t?.mixer.sends[p.slot];
      if (!send) return { ok: false, note: "empty send slot" };
      snapshot("Send Level");
      if (p.db !== undefined) send.db = clamp(p.db, -144, 12);
      for (const k of ["mute", "pre_fader", "invert"]) if (p[k] !== undefined) send[k] = p[k]; // invert: demo only
      return { track: t.id, slot: p.slot, db: send.db };
    },
    "mix.send_remove": (p) => {
      const [t] = trackRefs({ tracks: [p.track] });
      if (!t?.mixer.sends[p.slot]) return { ok: false, note: "empty send slot" };
      snapshot("Remove Send");
      t.mixer.sends[p.slot] = null;
      return { track: t.id, slot: p.slot };
    },
    // Demo only: a new Aux bus fed by these tracks, in one undo step.
    "mix.group_to_bus": (p) => {
      const ts = trackRefs(p).filter((t) => t.kind !== "Master");
      if (!ts.length) return { ok: false, note: "no track" };
      snapshot("Group to Bus");
      const bus = addBus(p.name);
      const out = ts[0].mixer.output, parent = busTrack(out);
      // Tracks that shared a bus keep it, one level up.
      if (parent && ts.every((t) => t.mixer.output === out)) bus.mixer.output = out;
      ts.forEach((t) => { t.mixer.output = bus.mixer.input; });
      return { bus: bus.id, name: bus.name, tracks: ts.length };
    },
    // Demo only: a group's fader offsets every member, like a VCA. f.trim is the offset.
    "mix.group_trim": (p) => {
      const [f] = trackRefs({ tracks: [p.group] });
      if (!f || f.kind !== "Folder") return { ok: false, note: "not a group" };
      snapshot("Group Fader");
      const db = clamp(p.db, -144, 12), by = db - (f.trim || 0);
      f.trim = db;
      state.session.tracks.filter((t) => t.folder === f.id).forEach((t) => { t.mixer.volume = clamp(t.mixer.volume + by, -144, 12); });
      return { group: f.name, db };
    },
    // ---- Demo only: control links. A sidechain feeds a block's detector (block.key = track id).
    // A follower turns a track's level into a value that moves parameters: session.mods.
    "mix.sidechain": (p) => {
      const [t] = trackRefs({ tracks: [p.track] }), b = t && chainOf(t).find((x) => x.id === p.block);
      if (!b) return { ok: false, note: "no such block" };
      const src = p.source == null ? null : trackRefs({ tracks: [p.source] })[0];
      if (p.source != null && !src) return { ok: false, note: "no source" };
      if (src && feeds(t, src)) return { ok: false, note: "would feed back" };
      snapshot("Sidechain");
      if (src) b.key = src.id; else delete b.key;
      return { track: t.id, block: b.id, source: src?.name ?? null };
    },
    // {source} or {follower}, plus {track, block, param, amount?}.
    "mod.connect": (p) => {
      const mods = state.session.mods || [], [t] = trackRefs({ tracks: [p.track] });
      const src = p.follower ? mods.find((f) => f.id === p.follower)?.source : trackRefs({ tracks: [p.source] })[0]?.id;
      if (!t || src === undefined || !chainOf(t).some((x) => x.id === p.block)) return { ok: false, note: "no source or target" };
      snapshot("Follower Link");
      state.session.mods ||= mods;
      let f = state.session.mods.find((x) => (p.follower ? x.id === p.follower : x.source === src));
      if (!f) state.session.mods.push((f = { id: Math.max(0, ...mods.map((x) => x.id)) + 1, source: src, speed: "Medium", targets: [] }));
      f.targets = f.targets.filter((x) => !(x.track === t.id && x.block === p.block && x.param === p.param));
      f.targets.push({ track: t.id, block: p.block, param: p.param, amount: p.amount ?? -6 });
      return { follower: f.id, source: src, param: p.param };
    },
    // {follower, speed?, source?}; {follower, target, amount?}: amount null removes the link.
    "mod.set": (p) => {
      const mods = state.session.mods || [], f = mods.find((x) => x.id === p.follower);
      if (!f) return { ok: false, note: "no follower" };
      snapshot("Follower");
      if (p.speed) f.speed = p.speed;
      if (p.bypass !== undefined) f.off = p.bypass; // Demo only: followers are not in the engine
      if (p.source !== undefined) f.source = p.source;
      if (p.target !== undefined) { if (p.amount === null) f.targets.splice(p.target, 1); else f.targets[p.target].amount = p.amount; }
      return { follower: f.id, speed: f.speed, links: f.targets.length };
    },
    "mod.remove": (p) => {
      if (!state.session.mods?.some((x) => x.id === p.follower)) return { ok: false, note: "no follower" };
      snapshot("Remove Follower");
      state.session.mods = state.session.mods.filter((x) => x.id !== p.follower);
      return { follower: p.follower };
    },
    // Demo only: move a block to another track's chain, with its curve.
    "chain.transfer": (p) => {
      const [from] = trackRefs({ tracks: [p.from] }), [to] = trackRefs({ tracks: [p.track] });
      const i = from ? chainOf(from).findIndex((b) => b.id === p.block) : -1;
      if (i < 0 || !to || to === from) return { ok: false, note: "no such block" };
      if (from.frozen || to.frozen) return { ok: false, note: "frozen" };
      snapshot("Move Block");
      const [b] = from.chain.splice(i, 1), id = Math.max(0, ...chainOf(to).map((x) => x.id)) + 1;
      if (from.mixer.faderBefore === b.id) from.mixer.faderBefore = from.chain[i]?.id ?? null;
      to.chain.splice(p.index ?? to.chain.length, 0, { ...b, id });
      retarget(from.id, b.id, to.id, id);
      if (p.faderBefore !== undefined) to.mixer.faderBefore = p.faderBefore === "moved" ? id : p.faderBefore;
      if (from.auto?.["b" + b.id]) { to.auto = { ...(to.auto || {}), ["b" + id]: from.auto["b" + b.id] }; delete from.auto["b" + b.id]; }
      [from, to].forEach(syncInserts);
      return { from: from.id, track: to.id, block: id };
    },
    "automation.lane_set": (p = {}) => {
      const [t] = trackRefs({ tracks: [p.track] });
      if (!t) return { ok: false, note: "no track" };
      if (t.frozen) return { ok: false, note: "frozen" };
      snapshot(p.label || "Automation");
      t.auto = { ...(t.auto || {}), [p.param]: p.points.map((x) => ({ t: Math.round(x.t), v: +x.v.toFixed(2), c: +(x.c || 0).toFixed(3) })).sort((a, b) => a.t - b.t) };
      return { track: t.id, param: p.param, points: t.auto[p.param].length };
    },
    "track.automation_lanes": (p = {}) => {
      const ts = trackRefs(p), on = p.open ?? !ts.every((t) => t.lanesOpen);
      ts.forEach((t) => { t.lanesOpen = on; });
      return { open: on };
    },
    "midi.reverse": (p) => midiEdit("Reverse Notes", null, (notes, clip, part) => {
      // All notes mirror within the clip; a selection mirrors within its own span.
      const from = part ? Math.min(...notes.map((n) => n[1])) : 0;
      const to = part ? Math.max(...notes.map((n) => n[1] + n[2])) : clip.length / samplesPerBeat() * 960;
      notes.forEach((n) => { n[1] = Math.max(0, Math.round(from + to - n[1] - n[2])); });
    }, p),
    "midi.invert": (p) => midiEdit("Invert Pitches", null, (notes) => {
      const lo = Math.min(...notes.map((n) => n[0])), hi = Math.max(...notes.map((n) => n[0]));
      notes.forEach((n) => { n[0] = hi - (n[0] - lo); });
    }, p),
    "midi.double_length": (p) => midiEdit("Double Length", (n) => { n[2] *= 2; }, null, p),
    "midi.halve_length": (p) => midiEdit("Halve Length", (n) => { n[2] = Math.max(30, Math.round(n[2] / 2)); }, null, p),
  };

  // p (optional): {clip: the clip to edit, only: indices of its notes}. Without "only", all notes.
  function midiEdit(label, each, all, p = {}) {
    const named = p.clip && state.session.tracks.flatMap((x) => x.clips).find((c) => c.id === p.clip);
    const t = state.session.tracks.find((x) => state.edit.selectedTracks.has(x.id) && x.kind === "Instrument")
      || state.session.tracks.find((x) => x.kind === "Instrument");
    const clip = named || t?.clips.find((c) => c.kind === "Midi");
    if (!clip) return { ok: false, note: "no MIDI clip" };
    snapshot(label);
    const notes = p.only ? p.only.map((i) => clip.notes[i]).filter(Boolean) : clip.notes;
    if (each) notes.forEach(each);
    if (all) all(notes, clip, !!p.only);
    syncLinked(clip);
    return { clip: clip.id, notes: clip.notes.length };
  }

  // Take every moved clip's points out first, so that clips moving onto each other keep theirs.
  function followAutomation(dest, by) {
    const taken = [];
    for (const [t, c, to] of dest) for (const [param, pts] of Object.entries(t.auto || {})) {
      const inside = (x) => x.t >= c.start && x.t < c.start + c.length;
      taken.push([to, param, pts.filter(inside)]);
      t.auto[param] = pts.filter((x) => !inside(x));
    }
    for (const [to, param, pts] of taken) {
      if (!pts.length) continue;
      const a = pts[0].t + by, b = pts[pts.length - 1].t + by;
      to.auto = { ...(to.auto || {}), [param]: [...(to.auto?.[param] || []).filter((x) => x.t < a || x.t > b), ...pts.map((x) => ({ ...x, t: x.t + by }))].sort((x, y) => x.t - y.t) };
    }
  }
  function syncLinked(c) {
    if (!c.link) return;
    for (const o of state.session.tracks.flatMap((t) => t.clips)) if (o !== c && o.link === c.link) { o.notes = structuredClone(c.notes); o.length = c.length; }
  }
  function flag(p, key, label, undoable = true) {
    const ts = trackRefs(p);
    if (!ts.length) return { ok: false, note: "no track" };
    if (undoable) snapshot(label);
    const v = p.value ?? !ts[0].mixer[key];
    ts.forEach((t) => { t.mixer[key] = v; });
    return { tracks: ts.map((t) => t.name), value: v };
  }
  // A track's chain starts as its inserts.
  function chainOf(t) {
    t.chain ||= (t.mixer.inserts || []).filter(Boolean).map((p, i) => ({ id: i + 1, type: "plugin", plugin: p, name: p }));
    return t.chain;
  }
  // The fader sits in the chain, before the block faderBefore (default: at the end).
  function faderAt(t) {
    const i = chainOf(t).findIndex((b) => b.id === t.mixer.faderBefore);
    return i < 0 ? t.chain.length : i;
  }
  function withChain(p, label, edit) {
    const [t] = trackRefs({ tracks: [p.track] });
    if (!t) return { ok: false, note: "no track" };
    if (t.frozen) return { ok: false, note: "frozen" };
    const i = chainOf(t).findIndex((b) => b.id === p.block);
    if (p.block !== undefined && i < 0) return { ok: false, note: "no such block" };
    snapshot(label);
    const block = edit(t, t.chain, i) ?? p.block;
    syncInserts(t);
    return { track: t.id, block };
  }
  // The mix view's inserts follow the plug-in blocks.
  function syncInserts(t) {
    const plugs = t.chain.filter((b) => b.type === "plugin").map((b) => b.plugin);
    t.mixer.inserts = Array.from({ length: Math.max(plugs.length, t.mixer.inserts.length) }, (_, k) => plugs[k] ?? null);
  }
  const busTrack = (ref) => state.session.tracks.find((t) => t.kind === "Aux" && (t.id === ref || t.mixer.input === ref));
  // Whether a's signal reaches b, through outputs and sends (or a is b).
  function feeds(a, b, seen = new Set()) {
    if (a === b) return true;
    if (seen.has(a)) return false;
    seen.add(a);
    return [a.mixer.output, ...a.mixer.sends.map((x) => x?.bus)].some((name) => { const n = name && busTrack(name); return n && feeds(n, b, seen); });
  }
  function addBus(name) {
    const ts = state.session.tracks;
    let n = 1;
    while (!name || ts.some((t) => t.name === name)) name = `Bus ${n++}`;
    const t = { id: Math.max(...ts.flatMap((x) => [x.id, ...x.clips.map((c) => c.id)])) + 1, name, kind: "Aux", format: "Stereo", color: [120, 140, 190], view: "volume", height: "Medium", clips: [],
      mixer: { volume: 0, pan: [0], mute: false, solo: false, input: name, output: "Out 1-2", automation: "Read", inserts: Array(5).fill(null), sends: Array(5).fill(null) } };
    const at = ts.findIndex((x) => x.kind === "Master");
    ts.splice(at < 0 ? ts.length : at, 0, t);
    return t;
  }
  // Follower links stay with their block when it moves; without a new place they go.
  function retarget(track, block, toTrack, toBlock) {
    for (const f of state.session.mods || []) {
      f.targets = f.targets.filter((x) => toTrack !== undefined || x.track !== track || x.block !== block);
      for (const x of f.targets) if (x.track === track && x.block === block) { x.track = toTrack; x.block = toBlock; }
    }
  }
  function zoom(spp) { state.view.samplesPerPx = clamp(spp, 20, 40000); return { samples_per_px: Math.round(state.view.samplesPerPx) }; }
  function locate(at) { state.transport.playhead = Math.max(0, Math.round(at)); return { at: state.transport.playhead }; }
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const cap = (s) => String(s).replace(/(^|\/)\w/g, (m) => m.toUpperCase());

  // Fake clock: moves the playhead only. No audio.
  let last = 0;
  function startClock() {
    last = performance.now();
    const step = (now) => {
      if (!state.transport.playing) return;
      state.transport.playhead += ((now - last) / 1000) * SR;
      last = now;
      const { start, end } = state.edit.selection;
      const run = state.transport.run;
      if (run?.loop) { if (state.transport.playhead >= run.loop.end) state.transport.playhead = run.loop.start; }
      else if (run) { if (run.end !== null && state.transport.playhead >= run.end) { H["transport.stop"](); cursor(); } }
      else if (state.transport.loop && end > start && state.transport.playhead > end) state.transport.playhead = start;
      if (state.transport.playhead > sessionEnd() + SR * 2) state.transport.playing = false;
      emit(state.transport.playing ? "tick" : "all");
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  // ---- dispatch: the only door into the core (and the debug log) ----
  // A layout's model may add (or replace) commands, and bring the session up to date after each one.
  const derived = [];
  const extend = (make) => Object.assign(H, make({ H, snapshot, trackRefs }));
  // UI-layer handlers are registered by ui.js with Core.registerUi.
  const UIH = {};
  function layerOf(id) {
    if (ENGINE_IDS.has(id)) return "engine";
    if (UI_IDS.has(id)) return "ui";
    return "demo";
  }
  const LOCATES = new Set(["transport.locate", "transport.rtz", "transport.go_to_end", "transport.rewind", "transport.fast_forward"]);
  function cursor(id) {
    const t = state.transport;
    if (!t.oneCursor || t.playing) return;
    if (LOCATES.has(id)) state.edit.selection = { start: t.playhead, end: t.playhead };
    else t.playhead = state.edit.selection.start;
  }
  function dispatch(id, params = {}, source = "ui") {
    let result;
    const h = H[id] || UIH[id];
    try {
      result = h ? h(params) ?? {} : { ok: false, note: "not mocked in demo" };
    } catch (e) {
      result = { ok: false, error: String(e) };
    }
    derived.forEach((f) => f(id));
    const entry = { time: new Date(), source, id, params, result, layer: layerOf(id), handled: !!h, by: H[id] ? "core" : UIH[id] ? "ui" : "-" };
    cursor(id);
    logListeners.forEach((f) => f(entry));
    emit();
    return result;
  }

  return {
    state, SR, dispatch, emit,
    on: (f) => listeners.add(f),
    onLog: (f) => logListeners.add(f),
    registerUi: (handlers) => Object.assign(UIH, handlers),
    extend, derive: (f) => derived.push(f),
    has: (id) => !!(H[id] || UIH[id]),
    samplesPerBeat, samplesPerBar, barsBeats, minSecs, sessionEnd, findClip, sources, roomFor, chainOf, faderAt,
  };
})();
