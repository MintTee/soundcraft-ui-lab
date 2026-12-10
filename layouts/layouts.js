// Layouts the demo can show. Each one is a folder in layouts/ with its own
// ui.js and styles.css; data.js and core.js (session and engine model) are shared.
// "baseline" follows today's SoundCraft UI: new ideas go in their own layout.
// "by" lists the contributors' GitHub names.
// Add a layout with: tools/new-layout.sh <new-id> "<name>" "<your-github-name>" [<copy-from-id>]
window.SC_LAYOUTS = [
  { id: "baseline", name: "Baseline (today's UI)", by: ["MintTee"] },
  { id: "opinionated", name: "SoundCraft Opinionated", by: ["MintTee"] },
  { id: "nodes", name: "SoundCraft Nodes", by: ["MintTee"] },
];
