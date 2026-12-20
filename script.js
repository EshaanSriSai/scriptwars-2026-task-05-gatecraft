const STORAGE_KEY = "gatecraft_circuit_v1";
const GRID_SNAP = 20;
const MAX_HISTORY = 30;
const TIMING_SAMPLES = 48;

const GATE_INPUT_COUNTS = {
  INPUT: 0,
  CLOCK: 0,
  LED: 1,
  NOT: 1,
  AND: 2,
  OR: 2,
  XOR: 2,
  NOR: 2
};

const GATE_HAS_OUTPUT = {
  INPUT: true,
  CLOCK: true,
  LED: false,
  NOT: true,
  AND: true,
  OR: true,
  XOR: true,
  NOR: true
};

// Core Circuit State
let gates = []; // { id, type, label, x, y, value, inputCount, hasOutput }
let wires = []; // { id, fromGateId, toGateId, toPinIndex, value }
let nextIdCounter = 1;
let tickCount = 0;

// Interaction & Sim State
let selectedOutGateId = null;
let isPlaying = false;
let simTimer = null;
let ticksPerSecond = 4;

// Undo / Redo Stacks
let undoStack = [];
let redoStack = [];

// Timing Diagram History: gateId -> array of 0/1 values
const timingHistory = new Map();

// DOM References
const boardEl = document.getElementById("board");
const wireLayerEl = document.getElementById("wire-layer");
const gateLayerEl = document.getElementById("gate-layer");
const tickDisplayEl = document.getElementById("tick-display");
const statusTextEl = document.getElementById("status-text");
const speedSlider = document.getElementById("speed-slider");
const speedLabel = document.getElementById("speed-label");
const playBtn = document.getElementById("play-btn");
const pauseBtn = document.getElementById("pause-btn");
const stepBtn = document.getElementById("step-btn");
const undoBtn = document.getElementById("undo-btn");
const redoBtn = document.getElementById("redo-btn");
const timingCanvas = document.getElementById("timing-canvas");
const tCtx = timingCanvas.getContext("2d");

function setStatus(msg) {
  statusTextEl.textContent = msg;
}

function generateId(prefix) {
  return `${prefix}-${nextIdCounter++}`;
}

function snap(val) {
  return Math.round(val / GRID_SNAP) * GRID_SNAP;
}

// Recompute nextIdCounter after importing JSON so new IDs never clash
function syncNextIdCounter() {
  let maxNum = 0;
  for (const g of gates) {
    const match = String(g.id).match(/(\d+)$/);
    if (match) maxNum = Math.max(maxNum, Number(match[1]));
  }
  for (const w of wires) {
    const match = String(w.id).match(/(\d+)$/);
    if (match) maxNum = Math.max(maxNum, Number(match[1]));
  }
  nextIdCounter = maxNum + 1;
}

// History helpers
function snapshotState() {
  return JSON.stringify({ gates, wires, tickCount });
}

function pushUndo() {
  undoStack.push(snapshotState());
  if (undoStack.length > MAX_HISTORY) undoStack.shift();
  redoStack = [];
  updateHistoryButtons();
}

function updateHistoryButtons() {
  undoBtn.disabled = undoStack.length === 0;
  redoBtn.disabled = redoStack.length === 0;
}

function restoreSnapshot(raw) {
  const parsed = JSON.parse(raw);
  gates = parsed.gates || [];
  wires = parsed.wires || [];
  tickCount = parsed.tickCount || 0;
  selectedOutGateId = null;
  syncNextIdCounter();
  saveToLocalStorage();
  renderAll();
}

function saveToLocalStorage() {
  try {
    localStorage.setItem(STORAGE_KEY, snapshotState());
  } catch {
    // Ignore quota errors
  }
}

// Pure boolean evaluation for a single gate
function evaluateGate(type, inputs, currentValue) {
  switch (type) {
    case "INPUT":
      return currentValue ? 1 : 0;
    case "CLOCK":
      return currentValue ? 0 : 1; // Toggle every tick
    case "LED":
      return inputs[0] ? 1 : 0;
    case "NOT":
      return inputs[0] ? 0 : 1;
    case "AND":
      return inputs[0] && inputs[1] ? 1 : 0;
    case "OR":
      return inputs[0] || inputs[1] ? 1 : 0;
    case "XOR":
      return (inputs[0] ? 1 : 0) ^ (inputs[1] ? 1 : 0);
    case "NOR":
      return inputs[0] || inputs[1] ? 0 : 1;
    default:
      return 0;
  }
}

// Double-buffered feedback-safe simulation step
function stepSimulation() {
  tickCount += 1;

  // Phase 1: READ all inputs from PREVIOUS tick's wire values into nextGateStates
  const nextGateStates = new Map();
  for (const gate of gates) {
    const inputCount = GATE_INPUT_COUNTS[gate.type] ?? 0;
    const inputs = [];
    for (let i = 0; i < inputCount; i += 1) {
      const incoming = wires.find((w) => w.toGateId === gate.id && w.toPinIndex === i);
      inputs.push(incoming ? incoming.value : 0);
    }
    const nextVal = evaluateGate(gate.type, inputs, gate.value);
    nextGateStates.set(gate.id, nextVal);
  }

  // Phase 2: COMMIT new gate outputs & propagate to wires simultaneously
  for (const gate of gates) {
    gate.value = nextGateStates.get(gate.id) ?? 0;
  }
  for (const wire of wires) {
    wire.value = nextGateStates.get(wire.fromGateId) ?? 0;
  }

  // Record LED & CLOCK signals for the timing diagram
  for (const gate of gates) {
    if (gate.type === "LED" || gate.type === "CLOCK") {
      if (!timingHistory.has(gate.id)) {
        timingHistory.set(gate.id, []);
      }
      const arr = timingHistory.get(gate.id);
      arr.push(gate.value);
      if (arr.length > TIMING_SAMPLES) arr.shift();
    }
  }

  tickDisplayEl.textContent = `TICK: ${tickCount}`;
  saveToLocalStorage();
  renderStatesOnly();
  drawTimingDiagram();
}

// Add / Delete Gates & Wires
function addGate(type, x = 120, y = 120, customLabel = null) {
  pushUndo();
  const id = generateId("g");
  gates.push({
    id,
    type,
    label: customLabel || `${type}_${id.split("-")[1]}`,
    x: snap(x),
    y: snap(y),
    value: 0,
    inputCount: GATE_INPUT_COUNTS[type] ?? 0,
    hasOutput: GATE_HAS_OUTPUT[type] ?? false
  });
  saveToLocalStorage();
  renderAll();
  setStatus(`Placed ${type} gate (${id}).`);
}

function deleteGate(gateId) {
  pushUndo();
  const beforeWires = wires.length;
  // Cleanly remove gate AND every wire attached to it (as source or target)
  gates = gates.filter((g) => g.id !== gateId);
  wires = wires.filter((w) => w.fromGateId !== gateId && w.toGateId !== gateId);
  timingHistory.delete(gateId);
  if (selectedOutGateId === gateId) selectedOutGateId = null;

  const removedWires = beforeWires - wires.length;
  saveToLocalStorage();
  renderAll();
  drawTimingDiagram();
  setStatus(`Deleted gate ${gateId} and ${removedWires} attached wire(s).`);
}

function deleteWire(wireId) {
  pushUndo();
  wires = wires.filter((w) => w.id !== wireId);
  saveToLocalStorage();
  renderAll();
  setStatus(`Deleted wire ${wireId}.`);
}

function connectWire(fromGateId, toGateId, toPinIndex) {
  if (fromGateId === toGateId) {
    setStatus("Connect to a different gate's input pin (or use a 2-gate loop like SR-Latch).");
    return;
  }
  pushUndo();
  // One incoming wire per input pin
  wires = wires.filter((w) => !(w.toGateId === toGateId && w.toPinIndex === toPinIndex));
  const sourceGate = gates.find((g) => g.id === fromGateId);
  wires.push({
    id: generateId("w"),
    fromGateId,
    toGateId,
    toPinIndex,
    value: sourceGate ? sourceGate.value : 0
  });
  saveToLocalStorage();
  renderAll();
  setStatus(`Wired ${fromGateId} → ${toGateId} (in ${toPinIndex}).`);
}

// Rendering
function getPinPosition(gate, isOutput, pinIndex = 0) {
  const gateWidth = 112;
  const gateHeight = 66;
  if (isOutput) {
    return { x: gate.x + gateWidth, y: gate.y + gateHeight / 2 };
  }
  const count = gate.inputCount || 1;
  const spacing = gateHeight / (count + 1);
  return { x: gate.x, y: gate.y + spacing * (pinIndex + 1) };
}

function renderWires() {
  wireLayerEl.replaceChildren();
  const svgNS = "http://www.w3.org/2000/svg";

  for (const wire of wires) {
    const fromGate = gates.find((g) => g.id === wire.fromGateId);
    const toGate = gates.find((g) => g.id === wire.toGateId);
    if (!fromGate || !toGate) continue;

    const p1 = getPinPosition(fromGate, true, 0);
    const p2 = getPinPosition(toGate, false, wire.toPinIndex);
    const dx = Math.max(40, Math.abs(p2.x - p1.x) * 0.5);

    const path = document.createElementNS(svgNS, "path");
    path.setAttribute(
      "d",
      `M ${p1.x} ${p1.y} C ${p1.x + dx} ${p1.y}, ${p2.x - dx} ${p2.y}, ${p2.x} ${p2.y}`
    );
    path.setAttribute("class", `wire-path ${wire.value ? "high" : ""}`);
    path.dataset.wireId = wire.id;
    path.addEventListener("click", (e) => {
      e.stopPropagation();
      deleteWire(wire.id);
    });
    wireLayerEl.appendChild(path);
  }
}

function renderGates() {
  gateLayerEl.replaceChildren();

  for (const gate of gates) {
    const el = document.createElement("div");
    el.className = `gate type-${gate.type} ${gate.value ? "is-high" : ""}`;
    el.dataset.gateId = gate.id;
    el.style.left = `${gate.x}px`;
    el.style.top = `${gate.y}px`;

    // Header
    const header = document.createElement("div");
    header.className = "gate-header";
    const title = document.createElement("span");
    title.textContent = gate.label;
    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "gate-del";
    delBtn.textContent = "×";
    delBtn.title = "Delete gate and attached wires";
    delBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      deleteGate(gate.id);
    });
    header.append(title, delBtn);

    // Body
    const body = document.createElement("div");
    body.className = "gate-body";
    if (gate.type === "LED") {
      const bulb = document.createElement("div");
      bulb.className = "led-bulb";
      body.appendChild(bulb);
    } else if (gate.type === "INPUT") {
      body.textContent = gate.value ? "1 (HIGH)" : "0 (LOW)";
      body.addEventListener("click", (e) => {
        e.stopPropagation();
        gate.value = gate.value ? 0 : 1;
        // Immediate visual update on source pin & connected wires on next tick or play
        saveToLocalStorage();
        renderStatesOnly();
        setStatus(`Toggled ${gate.label} to ${gate.value}.`);
      });
    } else if (gate.type === "CLOCK") {
      body.textContent = gate.value ? "CLK: 1" : "CLK: 0";
    } else {
      body.textContent = gate.type;
    }

    el.append(header, body);

    // Input pins (left)
    const count = gate.inputCount || 0;
    const spacing = 66 / (count + 1);
    for (let i = 0; i < count; i += 1) {
      const pin = document.createElement("div");
      const incoming = wires.find((w) => w.toGateId === gate.id && w.toPinIndex === i);
      pin.className = `pin in ${incoming && incoming.value ? "high" : ""}`;
      pin.style.top = `${spacing * (i + 1)}px`;
      pin.title = `Input ${i} (${gate.id})`;
      pin.addEventListener("click", (e) => {
        e.stopPropagation();
        if (selectedOutGateId) {
          connectWire(selectedOutGateId, gate.id, i);
          selectedOutGateId = null;
          renderAll();
        }
      });
      el.appendChild(pin);
    }

    // Output pin (right)
    if (gate.hasOutput) {
      const outPin = document.createElement("div");
      outPin.className = `pin out ${gate.value ? "high" : ""} ${selectedOutGateId === gate.id ? "selected" : ""}`;
      outPin.style.top = "33px";
      outPin.title = `Output (${gate.id})`;
      outPin.addEventListener("click", (e) => {
        e.stopPropagation();
        selectedOutGateId = selectedOutGateId === gate.id ? null : gate.id;
        renderAll();
        setStatus(
          selectedOutGateId
            ? `Selected output of ${gate.label}. Now click an input pin.`
            : "Wire selection cancelled."
        );
      });
      el.appendChild(outPin);
    }

    // Dragging
    el.addEventListener("pointerdown", (e) => {
      if (e.target.closest(".pin") || e.target.closest(".gate-del") || (gate.type === "INPUT" && e.target.closest(".gate-body"))) {
        return;
      }
      e.preventDefault();
      const startX = e.clientX;
      const startY = e.clientY;
      const origX = gate.x;
      const origY = gate.y;

      function onMove(ev) {
        gate.x = Math.max(0, snap(origX + (ev.clientX - startX)));
        gate.y = Math.max(0, snap(origY + (ev.clientY - startY)));
        el.style.left = `${gate.x}px`;
        el.style.top = `${gate.y}px`;
        renderWires();
      }

      function onUp() {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        saveToLocalStorage();
      }

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    });

    gateLayerEl.appendChild(el);
  }
}

function renderStatesOnly() {
  renderGates();
  renderWires();
}

function renderAll() {
  tickDisplayEl.textContent = `TICK: ${tickCount}`;
  renderGates();
  renderWires();
  updateHistoryButtons();
}

// Live square-wave timing diagram
function drawTimingDiagram() {
  const w = timingCanvas.width;
  const h = timingCanvas.height;
  tCtx.clearRect(0, 0, w, h);

  const tracked = gates.filter((g) => g.type === "LED" || g.type === "CLOCK").slice(0, 3);
  if (tracked.length === 0) {
    tCtx.fillStyle = "#64748b";
    tCtx.font = "12px monospace";
    tCtx.fillText("Place a CLOCK or LED gate and step/play simulation to view square waves.", 14, h / 2 + 4);
    return;
  }

  const laneHeight = h / tracked.length;
  const colors = ["#a3e635", "#38bdf8", "#facc15"];

  tracked.forEach((gate, idx) => {
    const samples = timingHistory.get(gate.id) || [gate.value];
    const top = idx * laneHeight + 6;
    const bottom = (idx + 1) * laneHeight - 6;

    tCtx.fillStyle = colors[idx % colors.length];
    tCtx.font = "bold 11px monospace";
    tCtx.fillText(`${gate.label}`, 8, top + 11);

    const startX = 95;
    const stepW = (w - startX - 10) / (TIMING_SAMPLES - 1);

    tCtx.strokeStyle = colors[idx % colors.length];
    tCtx.lineWidth = 2;
    tCtx.beginPath();
    samples.forEach((val, i) => {
      const x = startX + i * stepW;
      const y = val ? top : bottom;
      if (i === 0) {
        tCtx.moveTo(x, y);
      } else {
        const prevY = samples[i - 1] ? top : bottom;
        if (prevY !== y) tCtx.lineTo(x, prevY);
        tCtx.lineTo(x, y);
      }
    });
    tCtx.stroke();
  });
}

// Presets
function loadSRLatchPreset() {
  pushUndo();
  gates = [
    { id: "g-1", type: "INPUT", label: "RESET (R)", x: 80, y: 120, value: 0, inputCount: 0, hasOutput: true },
    { id: "g-2", type: "INPUT", label: "SET (S)", x: 80, y: 340, value: 1, inputCount: 0, hasOutput: true },
    { id: "g-3", type: "NOR", label: "NOR_TOP", x: 320, y: 140, value: 0, inputCount: 2, hasOutput: true },
    { id: "g-4", type: "NOR", label: "NOR_BOT", x: 320, y: 320, value: 0, inputCount: 2, hasOutput: true },
    { id: "g-5", type: "LED", label: "Q", x: 560, y: 140, value: 0, inputCount: 1, hasOutput: false },
    { id: "g-6", type: "LED", label: "Q_BAR", x: 560, y: 320, value: 0, inputCount: 1, hasOutput: false }
  ];
  wires = [
    { id: "w-1", fromGateId: "g-1", toGateId: "g-3", toPinIndex: 0, value: 0 },
    { id: "w-2", fromGateId: "g-4", toGateId: "g-3", toPinIndex: 1, value: 0 },
    { id: "w-3", fromGateId: "g-3", toGateId: "g-4", toPinIndex: 0, value: 0 },
    { id: "w-4", fromGateId: "g-2", toGateId: "g-4", toPinIndex: 1, value: 1 },
    { id: "w-5", fromGateId: "g-3", toGateId: "g-5", toPinIndex: 0, value: 0 },
    { id: "w-6", fromGateId: "g-4", toGateId: "g-6", toPinIndex: 0, value: 0 }
  ];
  tickCount = 0;
  timingHistory.clear();
  syncNextIdCounter();
  saveToLocalStorage();
  renderAll();
  drawTimingDiagram();
  setStatus("Loaded SR-Latch feedback preset! Press Play or Step to simulate.");
}

function loadHalfAdderPreset() {
  pushUndo();
  gates = [
    { id: "g-1", type: "INPUT", label: "A", x: 80, y: 120, value: 1, inputCount: 0, hasOutput: true },
    { id: "g-2", type: "INPUT", label: "B", x: 80, y: 280, value: 1, inputCount: 0, hasOutput: true },
    { id: "g-3", type: "XOR", label: "XOR_SUM", x: 320, y: 120, value: 0, inputCount: 2, hasOutput: true },
    { id: "g-4", type: "AND", label: "AND_CARRY", x: 320, y: 280, value: 0, inputCount: 2, hasOutput: true },
    { id: "g-5", type: "LED", label: "SUM", x: 560, y: 120, value: 0, inputCount: 1, hasOutput: false },
    { id: "g-6", type: "LED", label: "CARRY", x: 560, y: 280, value: 0, inputCount: 1, hasOutput: false }
  ];
  wires = [
    { id: "w-1", fromGateId: "g-1", toGateId: "g-3", toPinIndex: 0, value: 1 },
    { id: "w-2", fromGateId: "g-2", toGateId: "g-3", toPinIndex: 1, value: 1 },
    { id: "w-3", fromGateId: "g-1", toGateId: "g-4", toPinIndex: 0, value: 1 },
    { id: "w-4", fromGateId: "g-2", toGateId: "g-4", toPinIndex: 1, value: 1 },
    { id: "w-5", fromGateId: "g-3", toGateId: "g-5", toPinIndex: 0, value: 0 },
    { id: "w-6", fromGateId: "g-4", toGateId: "g-6", toPinIndex: 0, value: 0 }
  ];
  tickCount = 0;
  timingHistory.clear();
  syncNextIdCounter();
  saveToLocalStorage();
  renderAll();
  drawTimingDiagram();
  setStatus("Loaded Half Adder preset! Toggle A/B and press Play or Step.");
}

// Playback controls
function startSimulation() {
  if (isPlaying) return;
  isPlaying = true;
  simTimer = setInterval(stepSimulation, Math.max(40, Math.round(1000 / ticksPerSecond)));
  setStatus(`Simulation running at ${ticksPerSecond} Hz.`);
}

function pauseSimulation() {
  isPlaying = false;
  if (simTimer) {
    clearInterval(simTimer);
    simTimer = null;
  }
  setStatus("Simulation paused.");
}

playBtn.addEventListener("click", startSimulation);
pauseBtn.addEventListener("click", pauseSimulation);
stepBtn.addEventListener("click", stepSimulation);

speedSlider.addEventListener("input", () => {
  ticksPerSecond = Number(speedSlider.value);
  speedLabel.textContent = String(ticksPerSecond);
  if (isPlaying) {
    pauseSimulation();
    startSimulation();
  }
});

// Component buttons
document.querySelectorAll(".comp-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const type = btn.dataset.type;
    const offset = (gates.length % 6) * 40;
    addGate(type, 100 + offset, 100 + offset);
  });
});

// Preset buttons
document.getElementById("preset-sr-btn").addEventListener("click", loadSRLatchPreset);
document.getElementById("preset-ha-btn").addEventListener("click", loadHalfAdderPreset);

// Undo / Redo
undoBtn.addEventListener("click", () => {
  if (!undoStack.length) return;
  redoStack.push(snapshotState());
  restoreSnapshot(undoStack.pop());
  setStatus("Undid last change.");
});

redoBtn.addEventListener("click", () => {
  if (!redoStack.length) return;
  undoStack.push(snapshotState());
  restoreSnapshot(redoStack.pop());
  setStatus("Redid change.");
});

// Export / Import JSON
document.getElementById("export-btn").addEventListener("click", () => {
  const blob = new Blob([snapshotState()], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "gatecraft-circuit.json";
  a.click();
  URL.revokeObjectURL(url);
  setStatus("Exported gatecraft-circuit.json.");
});

document.getElementById("import-input").addEventListener("change", (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(String(reader.result));
      if (!Array.isArray(parsed.gates) || !Array.isArray(parsed.wires)) {
        throw new Error("Invalid schema");
      }
      pushUndo();
      gates = parsed.gates;
      wires = parsed.wires;
      tickCount = Number(parsed.tickCount) || 0;
      timingHistory.clear();
      syncNextIdCounter();
      saveToLocalStorage();
      renderAll();
      drawTimingDiagram();
      setStatus(`Imported ${gates.length} gate(s) and ${wires.length} wire(s).`);
    } catch {
      setStatus("Failed to import JSON: invalid circuit file.");
    }
  };
  reader.readAsText(file);
  e.target.value = "";
});

// Clear board
document.getElementById("clear-btn").addEventListener("click", () => {
  pauseSimulation();
  pushUndo();
  gates = [];
  wires = [];
  tickCount = 0;
  selectedOutGateId = null;
  timingHistory.clear();
  saveToLocalStorage();
  renderAll();
  drawTimingDiagram();
  setStatus("Board cleared.");
});

// Cancel wire selection when clicking empty board
boardEl.addEventListener("click", () => {
  if (selectedOutGateId) {
    selectedOutGateId = null;
    renderAll();
  }
});

// Init from localStorage or load SR-Latch preset by default
(function init() {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed.gates) && parsed.gates.length > 0) {
        restoreSnapshot(raw);
        drawTimingDiagram();
        setStatus("Restored saved circuit from localStorage.");
        return;
      }
    } catch {
      // Fallback to preset
    }
  }
  loadSRLatchPreset();
})();
