// A stand-in MIDI keyboard for the demo, in the Dev tools: one knob, two pads, a few keys.
// It only sends messages, as a window event "sc-midi" {device, kind, channel, num, value 0..127};
// a layout that knows about MIDI devices listens. Hardware would send the same.
(() => {
  const device = "Dev Keyboard";
  const box = document.createElement("div");
  box.id = "devkbd";
  box.innerHTML = `<div class="dk-head"><b>Dev keyboard</b><span id="dk-last"></span><button id="dk-plug">Plug in</button></div>
    <div class="dk-row">
      <div class="dk-knob" title="Knob (CC 21): drag up and down, or wheel"><i></i></div>
      <div class="dk-pad" data-num="36" title="Pad 1 (channel 10, note 36)">1</div>
      <div class="dk-pad" data-num="37" title="Pad 2 (channel 10, note 37)">2</div>
    </div>
    <div class="dk-keys">${[60, 62, 64, 65, 67, 69, 71].map((n, i) => `<div class="dk-key" data-num="${n}">${"CDEFGAB"[i]}</div>`).join("")}</div>`;
  const mic = document.createElement("div");
  mic.id = "devmic";
  mic.innerHTML = `<div class="dk-head"><b>Dev Microphone</b><button class="dm-signal" disabled>Start signal</button><button class="dm-plug">Plug in</button></div>`;
  document.getElementById("layout-pick").after(box, mic);
  const micPlug = mic.querySelector(".dm-plug"), micSignal = mic.querySelector(".dm-signal");
  let micPlugged = false, micActive = false;
  function drawMic() {
    micPlug.textContent = micPlugged ? "Unplug" : "Plug in";
    micSignal.textContent = micActive ? "Stop signal" : "Start signal";
    micSignal.disabled = !micPlugged;
  }
  function showMic() {
    drawMic();
    dispatchEvent(new CustomEvent("sc-mic", { detail: { plugged: micPlugged, active: micActive } }));
  }
  micPlug.onclick = () => { micPlugged = !micPlugged; micActive = false; showMic(); };
  micSignal.onclick = () => { micActive = !micActive; showMic(); };
  const $ = (s) => box.querySelector(s);
  let plugged = false, knob = 64;
  const emit = (msg) => {
    $("#dk-last").textContent = msg.kind === "plug" ? "" : msg.kind === "cc" ? `CC ${msg.num} = ${msg.value}` : `note ${msg.num} ${msg.value ? "on" : "off"}`;
    dispatchEvent(new CustomEvent("sc-midi", { detail: { device, ...msg } }));
  };
  const plug = (on) => { plugged = on; $("#dk-plug").textContent = on ? "Unplug" : "Plug in"; emit({ kind: "plug", value: on }); };
  addEventListener("sc-demo-hardware-ready", () => {
    plugged = micPlugged = true;
    $("#dk-plug").textContent = "Unplug";
    drawMic();
  });
  const send = (msg) => { if (!plugged) plug(true); emit(msg); };
  $("#dk-plug").onclick = (e) => { e.currentTarget.blur(); plug(!plugged); };
  // Keys and pads: down until the button is let go.
  box.querySelectorAll(".dk-key, .dk-pad").forEach((el) => el.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    const msg = { kind: "note", channel: el.classList.contains("dk-pad") ? 10 : 1, num: +el.dataset.num };
    el.classList.add("down");
    send({ ...msg, value: 100 });
    addEventListener("mouseup", () => { el.classList.remove("down"); send({ ...msg, value: 0 }); }, { once: true });
  }));
  const turn = (v) => {
    v = Math.round(Math.max(0, Math.min(127, v)));
    if (v === knob && plugged) return;
    knob = v;
    $(".dk-knob i").style.transform = `rotate(${(v / 127) * 270 - 135}deg)`;
    send({ kind: "cc", channel: 1, num: 21, value: v });
  };
  $(".dk-knob").addEventListener("wheel", (e) => { e.preventDefault(); turn(knob + (e.deltaY < 0 ? 4 : -4)); });
  $(".dk-knob").addEventListener("mousedown", (e) => {
    e.preventDefault(); e.stopPropagation();
    const y = e.clientY, from = knob, move = (ev) => turn(from + (y - ev.clientY));
    addEventListener("mousemove", move);
    addEventListener("mouseup", () => removeEventListener("mousemove", move), { once: true });
  });
  $(".dk-knob i").style.transform = "rotate(1deg)";
})();
