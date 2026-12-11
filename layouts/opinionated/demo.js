// SoundCraft Opinionated: the demo song, grown until a graph is worth having, then turned into one.
// Not an undo step.
(() => {
  const undo = S.undo.length, tracks = S.session.tracks, named = (n) => tracks.find((t) => t.name === n);
  if (!named("Kick") || !named("Verb")) return Mixer.build();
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
      mixer: { volume: 0, pan: [0], mute: false, solo: false, input: kind === "Aux" ? name : "In 1", output: "Out 1-2", automation: "Read", inserts: Array(5).fill(null), sends: Array(5).fill(null) } };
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
  Mixer.build();
  const connectInput = (node, track) => Core.dispatch("graph.connect", {
    from: node, to: Mixer.rootOf(named(track).id).id,
  }, "demo setup");
  for (const [device, track] of [["Dev Keyboard", "Keys"], ["Lead Keyboard", "Lead"]]) {
    const { node } = Core.dispatch("midi.input", { device, kind: "plug", value: true }, "demo setup");
    connectInput(node, track);
  }
  for (const track of ["Kick", "Snare", "Hats", "Toms", "Overheads", "Vox"]) {
    const device = track === "Vox" ? "Dev Microphone" : `${track} Mic`;
    const { node } = Core.dispatch("graph.mic_input", { device, plugged: true, active: false }, "demo setup");
    connectInput(node, track);
  }
  dispatchEvent(new Event("sc-demo-hardware-ready"));
  const seedCurve = (target, param, name, arrangement, clip, local) => {
    const { node } = Core.dispatch("graph.automate", { node: target.id, param }, "demo setup");
    Mixer.node(node).name = name;
    Core.dispatch("graph.automation_points", { node, points: arrangement }, "demo setup");
    if (clip) Core.dispatch("graph.automation_points", { node, clip: clip.id, points: local }, "demo setup");
  };
  const points = (pairs, span = bar) => pairs.map(([time, v, c = 0]) => ({ t: Math.round(time * span), v, c }));
  const master = named2("Master 1");
  const songEnd = Math.max(...S.session.tracks.flatMap((t) => t.clips.map((c) => c.start + c.length)));
  seedCurve(Mixer.faderOf(Mixer.rootOf(master.id).id), "level", "Master outro fade",
    points([[0, master.mixer.volume], [songEnd / bar - 4, master.mixer.volume, 0.3], [songEnd / bar, -60]]));
  const lead = named2("Lead");
  const leadClip = lead.clips.find((c) => c.kind === "Midi");
  const instrument = Mixer.line(Mixer.rootOf(lead.id).id).nodes.find((n) => n.type === "instrument");
  seedCurve(instrument, "Cutoff", "Lead clip sweep", points([[0, 62]]), leadClip,
    points([[0, 24, 0.25], [0.5, 96, -0.2], [1, 38]], leadClip.length));
  S.undo.length = undo;
  S.edit.selectedTracks = new Set(); // so that the dock opens with every fader
})();
render();
