// Próprio da web: títulos curtos para o ecrã pequeno (iPhone SE).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Control, CONTROLS } from "../js/panel.js";

test("no ecrã pequeno, a tração usa AVANÇAR/RECUAR e os outros o título normal", () => {
  assert.equal(Control.drive.shortTitle, "AVANÇAR/RECUAR");
  for (const control of CONTROLS.filter((c) => c !== Control.drive)) {
    assert.equal(control.shortTitle, control.consoleTitle);
  }
});
