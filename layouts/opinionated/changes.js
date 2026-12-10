// What this layout changes from the baseline (today's SoundCraft).
// Shown in the "Changes from baseline" window (Ctrl+Shift+D). Add an entry
// with every feature or UI change; newest last.
window.SC_CHANGES = [
  { area: "Tools", title: "One Edit tool",
    detail: "Replaces Smart, Selector, Grabber and Trim. F6 picks it. Scrubber and Pencil stay; the Zoom tool is gone (see Zoom)." },
  { area: "Selection", title: "One selection for time and clips",
    detail: "A selected clip is its time range on its track, drawn above the clips. Click a clip: select it. Click inside the selection or on empty space: insertion point. Drag empty space: time selection, across tracks." },
  { area: "Clips", title: "Move clips",
    detail: "Drag inside a selection of whole clips, or drag a clip's name bar (even unselected). Moves snap to the grid, can change to a track of the same kind, and overwrite what they land on. Escape cancels." },
  { area: "Clips", title: "Trim at clip edges",
    detail: "'[' and ']' brackets show at clip edges on hover; drag to trim. Stops at neighbouring clips." },
  { area: "Clips", title: "Shared edge of touching clips",
    detail: "Within 3 px of where two clips meet, '] [' shows; drag to trim one and extend the other (demo-only edit.trim_junction)." },
  { area: "Tracks", title: "Resize by dragging; smallest = folded",
    detail: "Drag a track's bottom edge (22 to 400 px, soft snaps). The height menu is gone. At 22 px the track folds to one row: name, Solo, Mute. A selected track's drag resizes all selected tracks." },
  { area: "Tracks", title: "Multi-track selection on names",
    detail: "Click: one track. Ctrl+click: add or remove. Shift+click: range. After a click on a name, Ctrl+A selects all tracks." },
  { area: "Tracks", title: "No Tracks and Groups panel",
    detail: "Hidden tracks leave a striped divider in place ('▸ 1 hidden: Hats'); click it to show them. 'hide' shows on a header on hover." },
  { area: "Tracks", title: "Folders are groups",
    detail: "Ctrl+G puts the selected tracks in a folder. Edit and Mix toggles say what it links; with Edit on, a selection on one track covers the group. The folder lane sums up its clips. 'out' and 'ungroup' on hover." },
  { area: "Panels", title: "No clip panel; Files tab in the bottom dock",
    detail: "The right-hand clip list is gone (the timeline gains its width). Imported files sit in a FILES tab next to MIDI Editor: drag one onto an audio track, or 'Place on selected track' at the insertion point. Clips are found with Ctrl+K / Ctrl+F." },
  { area: "Search", title: "Search everything (Ctrl+K)",
    detail: "A box in the middle of the menu bar opens one search for actions (every menu command, with its path and shortcut), clips, tracks, markers, files and help. Prefixes: > actions, @ clips, # tracks, ! markers, ? help. Ctrl+F opens it on clips; matches light up on the timeline. Enter goes to the clip (selects it, scrolls to it, unhides its track); Alt+Enter selects every matching clip. Window > Search opens it too." },
  { area: "Zoom", title: "Mouse zoom, no zoom tools",
    detail: "The toolbar's zoom buttons, zoom presets 1-5 and the Zoom tool (F5) are gone. Ctrl+wheel or a trackpad pinch zooms smoothly around the pointer. On the rulers: drag up/down to zoom, sideways to scroll, double-click to fit the session; a click still moves the playhead. Ctrl+[ / Ctrl+] and Ctrl+0 (fit) stay as keys." },
];
