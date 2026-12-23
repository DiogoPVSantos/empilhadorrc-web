// Tradução de Tests/FakeFirmwareTests.swift (4 testes) + DemoLink.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { FakeFirmware, DemoLink } from "../js/demo.js";
import { FakeTimers } from "./fakes.js";

describe("FakeFirmwareTests", () => {
  test("comandos dos motores", () => {
    const fw = new FakeFirmware();
    assert.deepEqual(fw.handle("MotorB, 120"), ["OK: MotorB = 120"]);
    assert.deepEqual(fw.handle("motora -255"), ["OK: MotorA = -255"]);
    assert.deepEqual(fw.handle("MotorB, 300"), ["ERROR: MotorB range is -255..255."]);
    assert.deepEqual(fw.handle("MotorB, abc"), ["ERROR: MotorB requires an integer."]);
  });

  test("servos remapeados como no firmware", () => {
    const fw = new FakeFirmware();
    assert.deepEqual(fw.handle("ServoA, 0"), ["OK: ServoA = 80"]);
    assert.deepEqual(fw.handle("ServoA, 90"), ["OK: ServoA = 95"]);
    assert.deepEqual(fw.handle("ServoA, 180"), ["OK: ServoA = 110"]);
    assert.deepEqual(fw.handle("ServoB, 90"), ["OK: ServoB = 90"]);
    assert.deepEqual(fw.handle("ServoB, 180"), ["OK: ServoB = 120"]);
    assert.deepEqual(fw.handle("ServoB, 181"), ["ERROR: ServoB range is 0..180."]);
  });

  test("comandos simples", () => {
    const fw = new FakeFirmware();
    assert.deepEqual(fw.handle("PING"), ["OK: PING"]);
    assert.deepEqual(fw.handle("PING 1"), ["ERROR: PING takes no argument."]);
    assert.deepEqual(fw.handle("BUZZER"), ["OK: Buzzer"]);
    assert.deepEqual(fw.handle("XYZ"), ["ERROR: Unknown command."]);
    assert.deepEqual(fw.handle("   "), []);
    assert.equal(fw.handle("HELP").length, 10);
  });

  test("STOP e STATUS", () => {
    const fw = new FakeFirmware();
    fw.handle("MotorB, 50");
    fw.handle("ServoB, 0");
    assert.deepEqual(fw.handle("STOP"), ["OK: Motors stopped."]);
    assert.deepEqual(fw.handle("STATUS"), [
      "MotorA: 0", "MotorB: 0", "ServoA: 90", "ServoB: 60", "BLE Connected: YES", "Watchdog: ARMED",
    ]);
  });
});

describe("DemoLink", () => {
  function make() {
    const timers = new FakeTimers();
    const link = new DemoLink({ now: () => timers.now / 1000, setTimeout: timers.setTimeout });
    const states = [];
    const received = [];
    link.onStateChange = (s) => states.push(s.kind);
    link.onReceive = (bytes) => received.push(new TextDecoder().decode(bytes));
    return { timers, link, states, received };
  }

  test("liga em ~1,1 s: a procurar → a ligar → ligado", () => {
    const { timers, link, states } = make();
    link.connect();
    timers.advance(1200);
    assert.deepEqual(states, ["scanning", "connecting", "connected"]);
    assert.equal(link.canSend, true);
  });

  test("responde uma notificação por linha, sem \\n", () => {
    const { timers, link, received } = make();
    link.connect();
    timers.advance(1200);
    link.write("PING\nMotorB, 10\n", false);
    timers.advance(100);
    assert.deepEqual(received, ["OK: PING", "OK: MotorB = 10"]);
  });

  test("o BUZZER atrasa ~0,9 s o que vem a seguir", () => {
    const { timers, link, received } = make();
    link.connect();
    timers.advance(1200);
    link.write("BUZZER\n", false);
    link.write("PING\n", false);
    timers.advance(800);
    assert.deepEqual(received, []);
    timers.advance(300);
    assert.deepEqual(received, ["OK: Buzzer", "OK: PING"]);
  });

  test("desligado não responde a nada", () => {
    const { timers, link, received } = make();
    link.connect();
    timers.advance(1200);
    link.write("PING\n", false);
    link.disconnect();
    timers.advance(500);
    assert.deepEqual(received, []);
    assert.equal(link.state.kind, "disconnected");
  });
});
