#!/usr/bin/env python3
"""Build ui-demo/data.js from SoundCraft facts.

Inputs (all in this folder unless given):
  midnight-groove.scraft  session saved from `soundcraft --demo` (session.save_as)
  cat.jsonl               control-channel replies to engine.parity and engine.commands
  ../../soundcraft/crates/engine/catalog/menus.txt   the menu catalog
  ../../soundcraft/crates/ui-egui/src/menus.rs       UI_COMMANDS (UI-layer ids)

Run: python3 -I tools/gen_data.py   (from ui-demo/)
"""
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent / "soundcraft"

PLUGIN_SHORT = {
    "eq_7band": "EQ7", "compressor": "Comp", "saturator": "Satur", "chorus": "Chorus",
    "plate_reverb": "Plate", "limiter": "Max", "maximizer": "Max",
}


def slug(s):
    return re.sub(r"[^a-z0-9]+", "_", s.lower()).strip("_")


def menus():
    lines = [l.strip() for l in (REPO / "crates/engine/catalog/menus.txt").read_text().splitlines() if l.strip()]
    replies = [json.loads(l) for l in (HERE / "cat.jsonl").read_text().splitlines() if l.strip()]
    missing = set(replies[0]["result"]["missing"])
    cmds = replies[1]["result"]
    by_path = {}
    for c in cmds:
        menu = c.get("menu")
        if menu:
            menu = menu if isinstance(menu, list) else [menu]
            by_path.setdefault(" > ".join(menu + [c["label"]]), c)
    ui = {}
    src = (REPO / "crates/ui-egui/src/menus.rs").read_text()
    for m in re.finditer(r'\("([\w.]+)", "([^"]*)", "([^"]*)", (None|Some\("([^"]*)"\))\)', src):
        if m.group(3):
            ui.setdefault(m.group(3), (m.group(1), m.group(5)))
    root = []
    for path in lines:
        parts = path.split(" > ")
        level = root
        for p in parts[:-1]:
            node = next((n for n in level if n["label"] == p and "items" in n), None)
            if node is None:
                node = {"label": p, "items": []}
                level.append(node)
            level = node["items"]
        c = by_path.get(path)
        if c:
            cid, sc, en = c["id"], c.get("shortcut"), c.get("enabled", True)
        elif path in ui:
            cid, sc = ui[path]
            en = True
        else:
            cid, sc, en = "menu." + slug(path), None, True
        item = {"label": parts[-1], "id": cid}
        if sc:
            item["shortcut"] = sc
        if path in missing or not en:
            item["disabled"] = True
        level.append(item)
    return root


def session():
    d = json.loads((HERE / "midnight-groove.scraft").read_text())
    busses = {b["id"]: b["name"] for b in d["busses"]}
    tracks = []
    for t in d["tracks"]:
        pl = t["playlists"][t.get("active_playlist", 0)]
        clips = []
        for c in pl["clips"]:
            kind = next(iter(c["content"]))
            clip = {"id": c["id"], "name": c["name"], "start": c["start"], "length": c["length"], "kind": kind}
            if kind == "Midi":
                clip["notes"] = [[n["pitch"], n["start"], n["length"], n["velocity"]]
                                 for n in c["content"]["Midi"]["sequence"]["notes"]]
            clips.append(clip)
        mx = t["mixer"]
        inp = mx.get("input")
        if isinstance(inp, dict):
            k, v = next(iter(inp.items()))
            inp = busses.get(v, str(v)) if k == "Bus" else v
        sends = []
        for s in mx.get("sends") or []:
            if s is None:
                sends.append(None)
            else:
                tgt = s.get("target") or s.get("bus")
                if isinstance(tgt, dict):
                    tgt = next(iter(tgt.values()))
                sends.append(busses.get(tgt, str(tgt)))
        tracks.append({
            "id": t["id"], "name": t["name"], "kind": t["kind"], "format": t.get("format"),
            "color": t["color"], "view": t.get("view"), "height": t.get("height"),
            "clips": clips,
            "mixer": {
                "volume": mx["volume_db"], "pan": mx["pan"], "mute": mx["mute"], "solo": mx["solo"],
                "input": inp or ("All MIDI" if t["kind"] == "Instrument" else None),
                "output": "Out 1-2", "automation": mx.get("automation_mode", "Read"),
                "inserts": [PLUGIN_SHORT.get(i["plugin"], i["plugin"]) if i else None for i in mx["inserts"][:5]],
                "sends": sends[:5],
            },
        })
    return {
        "name": "Midnight Groove", "sampleRate": d["sample_rate"], "bitDepth": d["bit_depth"],
        "bpm": d["tempo"]["tempos"][0]["bpm"],
        "meter": [d["tempo"]["meters"][0]["numerator"], d["tempo"]["meters"][0]["denominator"]],
        "markers": [{"id": m["id"], "name": m["name"], "start": m["start"]} for m in d["markers"]],
        "tracks": tracks,
        "edit": {"tool": d["edit"]["tool"], "mode": d["edit"]["edit_mode"], "selectedTracks": d["edit"]["selected_tracks"]},
    }


def command_ids():
    replies = [json.loads(l) for l in (HERE / "cat.jsonl").read_text().splitlines() if l.strip()]
    src = (REPO / "crates/ui-egui/src/menus.rs").read_text()
    ui = {m.group(1) for m in re.finditer(r'^\s*\("([\w.]+)", "', src, re.M)}
    ui |= {c["id"] for c in replies[1]["result"] if c["id"].startswith(("ui.", "window."))}
    engine = {c["id"] for c in replies[1]["result"]} - ui
    return {"engine": sorted(engine), "ui": sorted(ui)}


out = HERE.parent / "data.js"
s, m = session(), menus()
out.write_text("// Generated by tools/gen_data.py. Do not edit by hand.\n"
               f"window.SC_SESSION = {json.dumps(s, separators=(',', ':'))};\n"
               f"window.SC_MENUS = {json.dumps(m, separators=(',', ':'))};\n"
               f"window.SC_COMMAND_IDS = {json.dumps(command_ids(), separators=(',', ':'))};\n")
print(out, out.stat().st_size, "bytes;", len(s["tracks"]), "tracks;", sum(1 for _ in m), "menus", file=sys.stderr)
