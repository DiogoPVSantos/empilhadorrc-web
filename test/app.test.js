// AppModel: o que a app nativa faz no AppModel.swift, mais o que é próprio da web.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { AppModel } from "../js/app.js";
import { DemoLink } from "../js/demo.js";
import { Control } from "../js/panel.js";
import { Command } from "../js/protocol.js";
import { ConnectionState } from "../js/connection.js";
import { FakeTimers, settle } from "./fakes.js";

const STOP_20 = ["MotorA, 0\nMotorB, 0\n", "STOP\n"];

/** Ligação falsa: estado à mão, grava as escritas. */
class FakeLink {
  state = ConnectionState.idle;
  canSend = true;
  maxWriteLength = 20;
  writes = [];
  onLog = null; onReceive = null; onStateChange = null; onReadyToSend = null;
  disconnectCalls = 0;
  connect() { this.setState(ConnectionState.connected); }
  disconnect() { this.disconnectCalls++; this.setState(ConnectionState.disconnected(null)); }
  write(text, withResponse) { this.writes.push({ text, withResponse }); }
  setState(s) { this.state = s; this.onStateChange?.(s); }
  get texts() { return this.writes.map((w) => w.text); }
}

class FakeWakeLock {
  active = 0;
  async request() {
    this.active++;
    return { release: async () => { this.active--; } };
  }
}

function make({ demo = false, link = new FakeLink() } = {}) {
  const timers = new FakeTimers();
  const wakeLock = new FakeWakeLock();
  const model = new AppModel({ link, now: () => timers.now / 1000, demo, timers, wakeLock });
  const events = [];
  model.subscribe((what) => events.push(what));
  return { timers, link, model, wakeLock, events };
}

describe("AppModel", () => {
  test("ligado e parado: PING a cada 400 ms", () => {
    const { timers, link, model } = make();
    model.connect();
    timers.advance(1000);
    assert.deepEqual(link.texts, ["PING\n", "PING\n"]);
  });

  test("os faders enviam os valores mapeados", () => {
    const { timers, link, model } = make();
    model.connect();
    model.controls.change(Control.drive, 150);
    timers.advance(50);
    assert.deepEqual(link.texts, ["MotorB, 127\n"]);
  });

  test("página escondida (ou telemóvel na vertical) → STOP, tração e garfo ao centro, nada mais sai", () => {
    const { timers, link, model } = make();
    model.connect();
    model.controls.change(Control.drive, 200);
    model.controls.change(Control.steering, 30);
    model.setActive(false);
    assert.deepEqual(link.texts, STOP_20);
    assert.ok(link.writes.every((w) => w.withResponse));
    assert.equal(model.controls.progress(Control.drive), 100);
    timers.advance(2000);
    assert.deepEqual(link.texts, STOP_20, "nem PING");
  });

  test("ao voltar à página volta a enviar", () => {
    const { timers, link, model } = make();
    model.connect();
    model.setActive(false);
    model.setActive(true);
    timers.advance(400);
    assert.deepEqual(link.texts.slice(2), ["PING\n"]);
  });

  test("STOP: sai logo e recentra tração e garfo, mas não a direção nem a inclinação", () => {
    const { link, model } = make();
    model.connect();
    model.controls.change(Control.drive, 190);
    model.controls.change(Control.lift, 20);
    model.controls.change(Control.steering, 30);
    model.controls.change(Control.tilt, 170);
    model.send(Command.stop);
    assert.deepEqual(link.texts, STOP_20);
    assert.equal(model.controls.progress(Control.drive), 100);
    assert.equal(model.controls.progress(Control.lift), 100);
    assert.equal(model.controls.progress(Control.steering), 30);
    assert.equal(model.controls.progress(Control.tilt), 170);
  });

  test("desligar envia o STOP antes de cortar", () => {
    const { link, model } = make();
    model.connect();
    model.disconnect();
    assert.deepEqual(link.texts, STOP_20);
    assert.equal(link.disconnectCalls, 1);
  });

  test("ligação perdida: não tenta enviar, para o tique e recentra os faders com mola", () => {
    const { timers, link, model } = make();
    model.connect();
    model.controls.change(Control.drive, 200);
    model.controls.change(Control.tilt, 170);
    link.setState(ConnectionState.disconnected("Ligação perdida."));
    timers.advance(2000);
    assert.deepEqual(link.texts, []);
    assert.equal(model.controls.progress(Control.drive), 100);
    assert.equal(model.controls.progress(Control.tilt), 170);
  });

  test("sem ligação, os botões não enviam nada", () => {
    const { timers, link, model } = make();
    model.send(Command.status);
    model.send(Command.stop);
    timers.advance(500);
    assert.deepEqual(link.texts, []);
  });

  test("buzina: 'a buzinar' durante 1 s depois de o BUZZER sair", () => {
    const { timers, model } = make();
    model.connect();
    model.send(Command.buzzer);
    timers.advance(50); // o BUZZER sai no 1.º tique, aos 50 ms
    assert.equal(model.isHonking, true);
    timers.advance(999);
    assert.equal(model.isHonking, true);
    timers.advance(1); // 1000 ms depois do BUZZER
    assert.equal(model.isHonking, false);
  });

  test("ecrã sempre ligado só com ligação e página ativa", async () => {
    const { model, link, wakeLock } = make();
    model.connect();
    await settle();
    assert.equal(wakeLock.active, 1);
    model.setActive(false);
    await settle();
    assert.equal(wakeLock.active, 0);
    model.setActive(true);
    await settle();
    assert.equal(wakeLock.active, 1);
    link.setState(ConnectionState.disconnected(null));
    await settle();
    assert.equal(wakeLock.active, 0);
  });

  test("sem Wake Lock API não dá erro", () => {
    const link = new FakeLink();
    const timers = new FakeTimers();
    const model = new AppModel({ link, now: () => 0, timers, wakeLock: null });
    assert.doesNotThrow(() => model.connect());
  });

  test("respostas recebidas vão para a consola com o filtro da app nativa", () => {
    const { link, model } = make();
    model.connect();
    const enc = (t) => new TextEncoder().encode(t);
    link.onReceive(enc("OK: PING"));
    link.onReceive(enc("OK: MotorB = 10"));
    link.onReceive(enc("OK: MotorB = 20"));
    assert.deepEqual(model.visibleLog.map((e) => e.text), ["OK: MotorB = 20"]);
    model.toggleShowAll();
    assert.deepEqual(model.visibleLog.map((e) => e.text), ["OK: PING", "OK: MotorB = 10", "OK: MotorB = 20"]);
  });

  test("modo demo: liga sozinho, põe os faders na pose e pede o STATUS", () => {
    const timers = new FakeTimers();
    const link = new DemoLink({ now: () => timers.now / 1000, setTimeout: timers.setTimeout });
    const model = new AppModel({ link, now: () => timers.now / 1000, demo: true, timers, wakeLock: null });
    timers.advance(2000);
    assert.equal(model.connected, true);
    assert.equal(model.controls.progress(Control.drive), 160);
    assert.equal(model.controls.progress(Control.tilt), 130);
    const texts = model.log.entries.map((e) => e.text);
    assert.ok(texts.includes("STATUS"));
    assert.ok(texts.includes("Watchdog: ARMED"));
    assert.ok(texts.includes("OK: MotorB = 153"));
  });

  test("modo demo: a pose só se aplica na 1.ª ligação", () => {
    const timers = new FakeTimers();
    const link = new DemoLink({ now: () => timers.now / 1000, setTimeout: timers.setTimeout });
    const model = new AppModel({ link, now: () => timers.now / 1000, demo: true, timers, wakeLock: null });
    timers.advance(2000);
    model.emergencyStop();
    model.disconnect();
    model.connect();
    timers.advance(2000);
    assert.equal(model.connected, true);
    assert.equal(model.controls.progress(Control.drive), 100);
  });
});
