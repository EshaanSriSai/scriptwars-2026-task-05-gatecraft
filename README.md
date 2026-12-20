# GateCraft (Lite) — Digital Logic Simulator

A pure Vanilla HTML, CSS, and JavaScript interactive digital logic simulator built for **Script Wars 2026 (Task #05)**.

## Features
- **Interactive Fixed-Grid Workspace:** Place, drag (20px grid snap), wire (output pin → input pin), and delete `INPUT`, `CLOCK`, `LED`, `AND`, `OR`, `NOT`, `XOR`, and `NOR` gates.
- **Feedback-Safe Double-Buffered Tick Engine:** Play, Pause, Single-Step, and adjustable tick speed (`1–20 Hz`) capable of simulating stateful feedback loops (like an **SR-Latch**) with zero stack overflows.
- **One-Click Presets:** Includes **SR-Latch (Feedback)** and **Half Adder**.
- **Save / Load JSON & Auto-Save:** Export and import circuits as JSON files, plus automatic `localStorage` persistence.
- **Optional Bonuses Included:** **Clock Pulse** component, **Undo/Redo** stacks, and a live HTML5 Canvas **square-wave Timing Diagram**.

## JSON Schema
```json
{
  "gates": [
    { "id": "g-1", "type": "INPUT", "label": "SET (S)", "x": 80, "y": 340, "value": 1, "inputCount": 0, "hasOutput": true }
  ],
  "wires": [
    { "id": "w-1", "fromGateId": "g-1", "toGateId": "g-3", "toPinIndex": 0, "value": 1 }
  ],
  "tickCount": 4
}
