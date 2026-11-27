// Nota Svara: a small polyphonic synthesizer built on the Web Audio API.

const $ = (sel) => document.querySelector(sel);

const MAX_VOICES = 8;
const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

// Computer keyboard layout (physical key codes, so it works on AZERTY/QWERTZ too).
const KEY_MAP = {
  KeyA: 0, KeyW: 1, KeyS: 2, KeyE: 3, KeyD: 4, KeyF: 5, KeyT: 6, KeyG: 7,
  KeyY: 8, KeyH: 9, KeyU: 10, KeyJ: 11, KeyK: 12, KeyO: 13, KeyL: 14,
  KeyP: 15, Semicolon: 16, Quote: 17,
};

const params = {
  wave: "sawtooth",
  detune: 8,
  volume: 0.6,
  attack: 0.012,
  decay: 0.26,
  sustain: 0.55,
  release: 0.42,
  cutoff: 62,
  resonance: 6,
  envAmount: 0.3,
  delayTime: 0.33,
  delayFeedback: 0.35,
  delayMix: 0.22,
  reverbSize: 2.2,
  reverbMix: 0.25,
  arp: false,
  latch: false,
  bpm: 120,
  pattern: "up",
  rate: 2,
  octaves: 1,
};

let octave = 4;
let ctx = null;
let nodes = null;
const voices = []; // active voices, oldest first

// ---------- helpers ----------

const midiToFreq = (m) => 440 * Math.pow(2, (m - 69) / 12);
const noteName = (m) => NOTE_NAMES[m % 12] + (Math.floor(m / 12) - 1);
const cutoffHz = (v) => 40 * Math.pow(2, (v / 100) * Math.log2(18000 / 40));
const fmtHz = (hz) => (hz >= 1000 ? (hz / 1000).toFixed(1) + " kHz" : Math.round(hz) + " Hz");

function makeImpulse(context, seconds) {
  const rate = context.sampleRate;
  const length = Math.max(1, Math.floor(rate * seconds));
  const buffer = context.createBuffer(2, length, rate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      const t = i / length;
      // Noise with an exponential-ish tail; a short pre-delay keeps it airy.
      data[i] = i < rate * 0.01 ? 0 : (Math.random() * 2 - 1) * Math.pow(1 - t, 3.2);
    }
  }
  return buffer;
}

// ---------- audio graph ----------

function startAudio() {
  if (ctx) {
    if (ctx.state === "suspended") ctx.resume();
    return;
  }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) {
    $("#scope-hint").textContent = "This browser has no Web Audio support, so the synth cannot make sound.";
    return;
  }
  ctx = new AC();

  const voiceBus = ctx.createGain();
  const dry = ctx.createGain();
  const master = ctx.createGain();
  const limiter = ctx.createDynamicsCompressor();
  const analyser = ctx.createAnalyser();

  const delaySend = ctx.createGain();
  const delay = ctx.createDelay(2);
  const feedback = ctx.createGain();
  const feedbackTone = ctx.createBiquadFilter();

  const reverbSend = ctx.createGain();
  const convolver = ctx.createConvolver();

  feedbackTone.type = "lowpass";
  feedbackTone.frequency.value = 4500;
  limiter.threshold.value = -10;
  limiter.ratio.value = 12;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.2;
  analyser.fftSize = 2048;
  convolver.buffer = makeImpulse(ctx, params.reverbSize);

  voiceBus.connect(dry).connect(master);
  voiceBus.connect(delaySend).connect(delay);
  delay.connect(feedbackTone).connect(feedback).connect(delay);
  delay.connect(master);
  voiceBus.connect(reverbSend).connect(convolver).connect(master);
  master.connect(limiter).connect(analyser).connect(ctx.destination);

  nodes = { voiceBus, dry, master, delaySend, delay, feedback, reverbSend, convolver, analyser };
  applyGlobalParams();
}

function applyGlobalParams() {
  if (!nodes) return;
  const t = ctx.currentTime;
  nodes.master.gain.setTargetAtTime(params.volume, t, 0.02);
  nodes.delay.delayTime.setTargetAtTime(params.delayTime, t, 0.05);
  nodes.feedback.gain.setTargetAtTime(params.delayFeedback, t, 0.02);
  nodes.delaySend.gain.setTargetAtTime(params.delayMix, t, 0.02);
  nodes.reverbSend.gain.setTargetAtTime(params.reverbMix * 1.4, t, 0.02);
  nodes.dry.gain.setTargetAtTime(1 - params.reverbMix * 0.35, t, 0.02);
}

let reverbTimer = 0;
function rebuildReverb() {
  if (!ctx) return;
  clearTimeout(reverbTimer);
  reverbTimer = setTimeout(() => {
    nodes.convolver.buffer = makeImpulse(ctx, params.reverbSize);
  }, 120);
}

// ---------- voices ----------

class Voice {
  constructor(midi, time) {
    this.midi = midi;
    this.released = false;
    const freq = midiToFreq(midi);

    this.oscA = ctx.createOscillator();
    this.oscB = ctx.createOscillator();
    this.filter = ctx.createBiquadFilter();
    this.vca = ctx.createGain();
    this.mix = ctx.createGain();

    for (const osc of [this.oscA, this.oscB]) {
      osc.type = params.wave;
      osc.frequency.value = freq;
      osc.connect(this.mix);
    }
    this.oscA.detune.value = -params.detune;
    this.oscB.detune.value = params.detune;
    this.mix.gain.value = 0.18;

    this.filter.type = "lowpass";
    this.filter.Q.value = params.resonance;

    this.mix.connect(this.filter).connect(this.vca).connect(nodes.voiceBus);

    const { attack, decay, sustain } = params;
    const g = this.vca.gain;
    g.setValueAtTime(0, time);
    g.linearRampToValueAtTime(1, time + attack + 0.002);
    g.linearRampToValueAtTime(sustain, time + attack + decay + 0.004);

    const base = cutoffHz(params.cutoff);
    const peak = Math.min(18000, base + params.envAmount * (18000 - base) * 0.6);
    const f = this.filter.frequency;
    f.setValueAtTime(base, time);
    f.linearRampToValueAtTime(peak, time + attack + 0.002);
    f.setTargetAtTime(base, time + attack + 0.002, Math.max(0.02, decay / 3));

    this.start = time;
    this.oscA.start(time);
    this.oscB.start(time);
  }

  release(time) {
    if (this.released) return;
    this.released = true;
    const g = this.vca.gain;
    const rel = Math.max(0.01, params.release);
    if (typeof g.cancelAndHoldAtTime === "function") {
      g.cancelAndHoldAtTime(time);
    } else {
      g.cancelScheduledValues(time);
      g.setValueAtTime(g.value, time);
    }
    g.setTargetAtTime(0, time, rel / 4);
    const end = time + rel + 0.1;
    this.oscA.stop(end);
    this.oscB.stop(end);
    this.oscA.onended = () => {
      this.vca.disconnect();
      const i = voices.indexOf(this);
      if (i >= 0) voices.splice(i, 1);
    };
  }

  kill() {
    const t = ctx.currentTime;
    this.released = true;
    this.vca.gain.cancelScheduledValues(t);
    this.vca.gain.setTargetAtTime(0, t, 0.005);
    try {
      this.oscA.stop(t + 0.04);
      this.oscB.stop(t + 0.04);
    } catch {
      /* already stopping */
    }
    const i = voices.indexOf(this);
    if (i >= 0) voices.splice(i, 1);
    setTimeout(() => this.vca.disconnect(), 80);
  }

  updateLive() {
    const t = ctx.currentTime;
    this.oscA.type = params.wave;
    this.oscB.type = params.wave;
    this.oscA.detune.setTargetAtTime(-params.detune, t, 0.02);
    this.oscB.detune.setTargetAtTime(params.detune, t, 0.02);
    this.filter.Q.setTargetAtTime(params.resonance, t, 0.02);
    if (t > this.start + params.attack + 0.01) {
      this.filter.frequency.cancelScheduledValues(t);
      this.filter.frequency.setTargetAtTime(cutoffHz(params.cutoff), t, 0.03);
    }
  }
}

function triggerVoice(midi, time) {
  const live = voices.filter((v) => !v.released);
  if (live.length >= MAX_VOICES) live[0].kill();
  const v = new Voice(midi, time);
  voices.push(v);
  return v;
}

// ---------- note handling (direct + arpeggiator) ----------

const heldDirect = new Map(); // midi -> Voice
let arpNotes = []; // in the order they were played
let physicallyHeld = new Set();

function noteOn(midi) {
  startAudio();
  if (!ctx) return;
  markPowered(true);
  setKeyActive(midi, true);
  if (params.arp) {
    if (params.latch && physicallyHeld.size === 0) {
      for (const n of arpNotes) setKeyActive(n, false);
      arpNotes = [];
      setKeyActive(midi, true);
    }
    physicallyHeld.add(midi);
    if (!arpNotes.includes(midi)) arpNotes.push(midi);
    ensureArpRunning();
    return;
  }
  if (heldDirect.has(midi)) heldDirect.get(midi).release(ctx.currentTime);
  heldDirect.set(midi, triggerVoice(midi, ctx.currentTime));
}

function noteOff(midi) {
  if (!ctx) return;
  physicallyHeld.delete(midi);
  if (params.arp) {
    if (!params.latch) {
      arpNotes = arpNotes.filter((n) => n !== midi);
      setKeyActive(midi, false);
    }
    return;
  }
  setKeyActive(midi, false);
  const v = heldDirect.get(midi);
  if (v) {
    v.release(ctx.currentTime);
    heldDirect.delete(midi);
  }
}

function releaseAllDirect() {
  if (!ctx) return;
  for (const [midi, v] of heldDirect) {
    v.release(ctx.currentTime);
    setKeyActive(midi, false);
  }
  heldDirect.clear();
}

// Arpeggiator: a lookahead scheduler so timing stays tight even when the tab is busy.
let arpTimer = 0;
let arpStep = 0;
let nextStepTime = 0;

function arpSequence() {
  if (!arpNotes.length) return [];
  const base = params.pattern === "order" ? [...arpNotes] : [...arpNotes].sort((a, b) => a - b);
  let seq = [];
  for (let o = 0; o < params.octaves; o++) seq.push(...base.map((n) => n + o * 12));
  if (params.pattern === "down") seq.reverse();
  if (params.pattern === "updown" && seq.length > 2) seq = seq.concat(seq.slice(1, -1).reverse());
  return seq;
}

function ensureArpRunning() {
  if (arpTimer) return;
  arpStep = 0;
  nextStepTime = ctx.currentTime + 0.03;
  arpTimer = setInterval(arpTick, 25);
}

function stopArp() {
  clearInterval(arpTimer);
  arpTimer = 0;
}

function arpTick() {
  if (!params.arp) return stopArp();
  const seq = arpSequence();
  if (!seq.length) {
    stopArp();
    return;
  }
  const stepLen = 60 / params.bpm / params.rate;
  while (nextStepTime < ctx.currentTime + 0.12) {
    const note = params.pattern === "random" ? seq[Math.floor(Math.random() * seq.length)] : seq[arpStep % seq.length];
    const v = triggerVoice(note, nextStepTime);
    v.release(nextStepTime + stepLen * 0.7);
    flashKeyAt(note, nextStepTime);
    arpStep++;
    nextStepTime += stepLen;
  }
}

function flashKeyAt(midi, time) {
  const delayMs = Math.max(0, (time - ctx.currentTime) * 1000);
  setTimeout(() => {
    const el = keyEls.get(midi);
    if (!el) return;
    el.classList.add("arp-hit");
    setTimeout(() => el.classList.remove("arp-hit"), 90);
  }, delayMs);
}

// ---------- on-screen keyboard ----------

const keyboardEl = $("#keyboard");
const keyEls = new Map();
const WHITE_STEPS = [0, 2, 4, 5, 7, 9, 11];
const KEY_LABELS = Object.fromEntries(
  Object.entries(KEY_MAP).map(([code, off]) => [off, code.replace("Key", "").replace("Semicolon", ";").replace("Quote", "'")])
);

function buildKeyboard() {
  keyboardEl.innerHTML = "";
  keyEls.clear();
  const start = (octave + 1) * 12;
  const end = start + 24; // two octaves plus the top C
  const whites = [];
  for (let m = start; m <= end; m++) if (WHITE_STEPS.includes(m % 12)) whites.push(m);
  const whiteWidth = 100 / whites.length;

  for (let m = start; m <= end; m++) {
    const isWhite = WHITE_STEPS.includes(m % 12);
    const el = document.createElement("button");
    el.type = "button";
    el.className = "key " + (isWhite ? "white" : "black");
    el.dataset.midi = m;
    el.tabIndex = -1;
    el.setAttribute("aria-label", noteName(m));
    const label = KEY_LABELS[m - start];
    el.textContent = label ? label.toUpperCase() : "";
    if (!isWhite) {
      const leftWhiteIndex = whites.indexOf(m - 1);
      el.style.left = `${(leftWhiteIndex + 1 - 0.3) * whiteWidth}%`;
      el.style.width = `${whiteWidth * 0.6}%`;
    }
    keyboardEl.appendChild(el);
    keyEls.set(m, el);
  }
  $("#oct-readout").textContent = `Octave ${octave}`;
}

function setKeyActive(midi, on) {
  const el = keyEls.get(midi);
  if (el) el.classList.toggle("active", on);
}

const pointerNotes = new Map(); // pointerId -> midi

function keyFromPoint(x, y) {
  const el = document.elementFromPoint(x, y);
  return el && el.classList.contains("key") ? Number(el.dataset.midi) : null;
}

keyboardEl.addEventListener("pointerdown", (e) => {
  const midi = keyFromPoint(e.clientX, e.clientY);
  if (midi == null) return;
  e.preventDefault();
  keyboardEl.setPointerCapture(e.pointerId);
  pointerNotes.set(e.pointerId, midi);
  noteOn(midi);
});
keyboardEl.addEventListener("pointermove", (e) => {
  if (!pointerNotes.has(e.pointerId)) return;
  const midi = keyFromPoint(e.clientX, e.clientY);
  const prev = pointerNotes.get(e.pointerId);
  if (midi == null || midi === prev) return;
  noteOff(prev);
  pointerNotes.set(e.pointerId, midi);
  noteOn(midi);
});
const endPointer = (e) => {
  if (!pointerNotes.has(e.pointerId)) return;
  noteOff(pointerNotes.get(e.pointerId));
  pointerNotes.delete(e.pointerId);
};
keyboardEl.addEventListener("pointerup", endPointer);
keyboardEl.addEventListener("pointercancel", endPointer);

// Computer keyboard
const downCodes = new Map(); // code -> midi

window.addEventListener("keydown", (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const tag = e.target.tagName;
  if (tag === "SELECT" || tag === "TEXTAREA" || (tag === "INPUT" && e.target.type === "text")) return;
  if (e.code === "KeyZ" || e.code === "KeyX") {
    if (!e.repeat) shiftOctave(e.code === "KeyZ" ? -1 : 1);
    return;
  }
  if (!(e.code in KEY_MAP)) return;
  e.preventDefault();
  if (e.repeat || downCodes.has(e.code)) return;
  const midi = (octave + 1) * 12 + KEY_MAP[e.code];
  downCodes.set(e.code, midi);
  noteOn(midi);
});

window.addEventListener("keyup", (e) => {
  if (!downCodes.has(e.code)) return;
  noteOff(downCodes.get(e.code));
  downCodes.delete(e.code);
});

window.addEventListener("blur", () => {
  for (const midi of downCodes.values()) noteOff(midi);
  downCodes.clear();
});

function shiftOctave(dir) {
  const next = Math.min(7, Math.max(1, octave + dir));
  if (next === octave) return;
  releaseAllDirect();
  for (const midi of downCodes.values()) noteOff(midi);
  downCodes.clear();
  if (!params.latch) arpNotes = [];
  octave = next;
  buildKeyboard();
  for (const n of arpNotes) setKeyActive(n, true);
}

$("#oct-down").addEventListener("click", () => shiftOctave(-1));
$("#oct-up").addEventListener("click", () => shiftOctave(1));

// ---------- controls ----------

function bindRange(id, apply, format) {
  const input = $("#" + id);
  const out = document.querySelector(`output[for="${id}"]`);
  const update = () => {
    const v = Number(input.value);
    apply(v);
    out.textContent = format(v);
    applyGlobalParams();
    for (const voice of voices) if (!voice.released) voice.updateLive();
  };
  input.addEventListener("input", update);
  update();
}

bindRange("detune", (v) => (params.detune = v), (v) => `${v} ct`);
bindRange("volume", (v) => (params.volume = v / 100), (v) => `${v}%`);
bindRange("attack", (v) => (params.attack = v / 1000), (v) => `${v} ms`);
bindRange("decay", (v) => (params.decay = v / 1000), (v) => `${v} ms`);
bindRange("sustain", (v) => (params.sustain = v / 100), (v) => `${v}%`);
bindRange("release", (v) => (params.release = v / 1000), (v) => `${v} ms`);
bindRange("cutoff", (v) => (params.cutoff = v), (v) => fmtHz(cutoffHz(v)));
bindRange("resonance", (v) => (params.resonance = v), (v) => v.toFixed(1));
bindRange("envamt", (v) => (params.envAmount = v / 100), (v) => `${v}%`);
bindRange("dtime", (v) => (params.delayTime = v / 1000), (v) => `${v} ms`);
bindRange("dfb", (v) => (params.delayFeedback = v / 100), (v) => `${v}%`);
bindRange("dmix", (v) => (params.delayMix = v / 100), (v) => `${v}%`);
bindRange("rsize", (v) => {
  params.reverbSize = v / 10;
  rebuildReverb();
}, (v) => `${(v / 10).toFixed(1)} s`);
bindRange("rmix", (v) => (params.reverbMix = v / 100), (v) => `${v}%`);
bindRange("bpm", (v) => (params.bpm = v), (v) => `${v} bpm`);
bindRange("octaves", (v) => (params.octaves = v), (v) => String(v));

document.querySelectorAll('input[name="wave"]').forEach((r) =>
  r.addEventListener("change", () => {
    params.wave = r.value;
    if (ctx) for (const v of voices) if (!v.released) v.updateLive();
  })
);

$("#pattern").addEventListener("change", (e) => (params.pattern = e.target.value));
$("#rate").addEventListener("change", (e) => (params.rate = Number(e.target.value)));

$("#arp-on").addEventListener("change", (e) => {
  params.arp = e.target.checked;
  if (params.arp) {
    // Hand currently held notes over to the arpeggiator.
    arpNotes = [...heldDirect.keys()];
    physicallyHeld = new Set(arpNotes);
    releaseAllDirect();
    for (const n of arpNotes) setKeyActive(n, true);
    if (arpNotes.length && ctx) ensureArpRunning();
  } else {
    stopArp();
    for (const n of arpNotes) setKeyActive(n, false);
    arpNotes = [];
    physicallyHeld.clear();
  }
});

$("#latch").addEventListener("change", (e) => {
  params.latch = e.target.checked;
  if (!params.latch) {
    for (const n of arpNotes) if (!physicallyHeld.has(n)) setKeyActive(n, false);
    arpNotes = arpNotes.filter((n) => physicallyHeld.has(n));
  }
});

// ---------- power ----------

const powerBtn = $("#power");
function markPowered(on) {
  powerBtn.setAttribute("aria-pressed", String(on));
  $("#power-label").textContent = on ? "Power off" : "Power on";
  $("#scope-hint").hidden = on;
}

powerBtn.addEventListener("click", () => {
  if (ctx && ctx.state === "running") {
    releaseAllDirect();
    stopArp();
    ctx.suspend();
    markPowered(false);
    $("#scope-hint").textContent = "Powered down. Press Power on or play a key to wake it.";
  } else {
    startAudio();
    if (ctx) markPowered(true);
  }
});

// ---------- oscilloscope ----------

const scope = $("#scope");
const sctx = scope.getContext("2d");
let scopeData = null;

function resizeScope() {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  scope.width = scope.clientWidth * dpr;
  scope.height = scope.clientHeight * dpr;
}
window.addEventListener("resize", resizeScope);
resizeScope();

function drawScope() {
  const w = scope.width;
  const h = scope.height;
  sctx.fillStyle = "rgba(8, 20, 15, 0.55)";
  sctx.fillRect(0, 0, w, h);

  sctx.strokeStyle = "rgba(125, 255, 184, 0.08)";
  sctx.lineWidth = 1;
  for (let i = 1; i < 8; i++) {
    sctx.beginPath();
    sctx.moveTo((w / 8) * i, 0);
    sctx.lineTo((w / 8) * i, h);
    sctx.stroke();
  }
  sctx.beginPath();
  sctx.moveTo(0, h / 2);
  sctx.lineTo(w, h / 2);
  sctx.stroke();

  sctx.strokeStyle = "#7dffb8";
  sctx.lineWidth = Math.max(1.5, w / 600);
  sctx.shadowColor = "rgba(125, 255, 184, 0.7)";
  sctx.shadowBlur = 8;
  sctx.beginPath();

  if (nodes && ctx.state === "running") {
    const an = nodes.analyser;
    if (!scopeData) scopeData = new Float32Array(an.fftSize);
    an.getFloatTimeDomainData(scopeData);
    // Find a rising zero crossing so the trace stands still.
    let start = 0;
    for (let i = 1; i < scopeData.length / 2; i++) {
      if (scopeData[i - 1] < 0 && scopeData[i] >= 0) {
        start = i;
        break;
      }
    }
    const span = 1024;
    for (let i = 0; i < span; i++) {
      const v = scopeData[start + i] || 0;
      const x = (i / (span - 1)) * w;
      const y = h / 2 - v * h * 0.42;
      if (i === 0) sctx.moveTo(x, y);
      else sctx.lineTo(x, y);
    }
  } else {
    sctx.moveTo(0, h / 2);
    sctx.lineTo(w, h / 2);
  }
  sctx.stroke();
  sctx.shadowBlur = 0;
  requestAnimationFrame(drawScope);
}

buildKeyboard();
requestAnimationFrame(drawScope);
