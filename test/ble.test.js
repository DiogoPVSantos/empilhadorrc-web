// BleLink com um Web Bluetooth falso: ligação, uma escrita de cada vez, STOP à frente, desligar.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { BleLink } from "../js/ble.js";
import { NUS } from "../js/connection.js";
import { FakeBluetooth, FakeTimers, settle } from "./fakes.js";

function make(options = {}) {
  const bluetooth = new FakeBluetooth();
  Object.assign(bluetooth, options);
  const timers = new FakeTimers();
  const link = new BleLink({ bluetooth, setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout });
  const states = [];
  const logs = [];
  const received = [];
  let ready = 0;
  link.onStateChange = (s) => states.push(s);
  link.onLog = (text, kind) => logs.push([text, kind]);
  link.onReceive = (bytes) => received.push(new TextDecoder().decode(bytes));
  link.onReadyToSend = () => { ready++; };
  return { bluetooth, timers, link, states, logs, received, ready: () => ready };
}

async function connected(options) {
  const ctx = make(options);
  await ctx.link.connect();
  return ctx;
}

describe("BleLink", () => {
  test("sem Web Bluetooth: indisponível e o Ligar não faz nada", async () => {
    const link = new BleLink({ bluetooth: null });
    assert.equal(link.state.kind, "unsupported");
    await link.connect();
    assert.equal(link.state.kind, "unsupported");
  });

  test("liga ao EmpilhadorRC pelo nome e pede o serviço UART", async () => {
    const { bluetooth, link, states, logs } = await connected();
    assert.deepEqual(bluetooth.lastOptions, { filters: [{ name: "EmpilhadorRC" }], optionalServices: [NUS.service] });
    assert.deepEqual(states.map((s) => s.kind), ["scanning", "connecting", "connected"]);
    assert.equal(link.writeMethod, "withoutResponse");
    assert.ok(logs.some(([t]) => t.includes("writeValueWithoutResponse")));
    assert.ok(logs.some(([t, k]) => t === "Ligado ao EmpilhadorRC." && k === "ok"));
  });

  test("o requestDevice sai no mesmo tique do toque (antes de qualquer await)", () => {
    const { bluetooth, link } = make();
    link.connect(); // sem await
    assert.ok(bluetooth.lastOptions, "requestDevice tem de ser chamado logo");
  });

  test("cancelar a lista de dispositivos volta a 'Ligar'", async () => {
    const { link, logs } = make({ cancelChooser: true });
    await link.connect();
    assert.equal(link.state.kind, "idle");
    assert.deepEqual(logs.at(-1), ["Procura cancelada.", "info"]);
  });

  test("sem writeValueWithoutResponse usa writeValue e regista-o", async () => {
    const { bluetooth, link, logs } = await connected({ hasWithoutResponse: false });
    assert.equal(link.writeMethod, "withResponse");
    assert.ok(logs.some(([t]) => t.includes("com resposta")));
    link.write("PING\n", false);
    assert.deepEqual(bluetooth.writes, [{ text: "PING\n", withResponse: true }]);
  });

  test("uma escrita de cada vez: canSend só volta quando a anterior acaba", async () => {
    const { bluetooth, link, ready } = await connected();
    const before = ready();
    assert.equal(link.canSend, true);
    link.write("MotorB, 10\n", false);
    assert.equal(link.canSend, false);
    link.write("MotorB, 20\n", false); // não devia acontecer: é ignorado
    assert.deepEqual(bluetooth.texts, ["MotorB, 10\n"]);
    bluetooth.finishWrite();
    await settle();
    assert.equal(link.canSend, true);
    assert.equal(ready(), before + 1, "avisa o motor de envio (como o peripheralIsReady)");
  });

  test("o STOP espera pela escrita em curso e sai logo a seguir, pela ordem", async () => {
    const { bluetooth, link } = await connected();
    link.write("MotorB, 200\n", false);
    link.write("MotorA, 0\nMotorB, 0\n", true);
    link.write("STOP\n", true);
    assert.deepEqual(bluetooth.texts, ["MotorB, 200\n"], "não pode haver duas escritas ao mesmo tempo");
    bluetooth.finishWrite();
    await settle();
    assert.deepEqual(bluetooth.writes.slice(1), [{ text: "MotorA, 0\nMotorB, 0\n", withResponse: true }]);
    bluetooth.finishWrite();
    await settle();
    assert.deepEqual(bluetooth.texts.slice(1), ["MotorA, 0\nMotorB, 0\n", "STOP\n"]);
  });

  test("notificações chegam ao leitor", async () => {
    const { bluetooth, received } = await connected();
    bluetooth.notify("OK: PING");
    bluetooth.notify("MotorA: 0");
    assert.deepEqual(received, ["OK: PING", "MotorA: 0"]);
  });

  test("ligação perdida: estado e aviso", async () => {
    const { bluetooth, link, logs } = await connected();
    bluetooth.dropConnection();
    assert.deepEqual(link.state, { kind: "disconnected", message: "Ligação perdida." });
    assert.deepEqual(logs.at(-1), ["Ligação perdida.", "warning"]);
    assert.equal(link.canSend, false);
  });

  test("desligar espera que o STOP saia e só depois corta", async () => {
    const { bluetooth, timers, link, logs } = await connected();
    link.write("STOP\n", true);
    const done = link.disconnect();
    await settle();
    timers.advance(30);
    assert.equal(bluetooth.device.gatt.connected, true, "o STOP ainda não saiu");
    bluetooth.finishWrite();
    await settle();
    timers.advance(20);
    await done;
    assert.equal(bluetooth.device.gatt.connected, false);
    assert.deepEqual(link.state, { kind: "disconnected", message: null });
    assert.deepEqual(logs.at(-1), ["Desligado.", "info"]);
  });

  test("desligar não espera mais de 500 ms por um STOP preso", async () => {
    const { bluetooth, timers, link } = await connected();
    link.write("STOP\n", true);
    const done = link.disconnect();
    for (let i = 0; i < 60; i++) { timers.advance(10); await settle(); }
    await done;
    assert.equal(bluetooth.device.gatt.connected, false);
  });

  test("se as notificações falham, a ligação falha com mensagem", async () => {
    const { link, logs } = await connected({ notificationsFail: true });
    assert.equal(link.state.kind, "disconnected");
    assert.equal(link.state.message, "Não foi possível ligar ao empilhador.");
    assert.match(logs.at(-1)[0], /^Falha ao ligar: sem notificações/);
  });

  test("escrever sem ligação não faz nada", () => {
    const { bluetooth, link } = make();
    link.write("PING\n", false);
    assert.equal(bluetooth.writes.length, 0);
  });
});
