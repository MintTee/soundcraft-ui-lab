// Layouts the demo can show. Each one is a folder in layouts/ with its own
// ui.js and styles.css; data.js and core.js (session and engine model) are shared.
// "baseline" is today's SoundCraft UI: never edit it (its files are read-only).
// Add a layout with: tools/new-layout.sh <new-id> "<name>" [<copy-from-id>]
window.SC_LAYOUTS = [
  { id: "baseline", name: "Baseline (today's UI)" },
  { id: "proposed", name: "Proposed SoundCraft default" },
];
