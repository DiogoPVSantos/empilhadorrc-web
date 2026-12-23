// Testes próprios da web (não existem no Swift): escritas de 20 bytes.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { CommandSender, packLines } from "../js/sender.js";
import { FakeClock, FakeTransport } from "./fakes.js";

describe("Motor de envio com escritas de 20 bytes (web)", () => {
  function make() {
    const clock = new FakeClock();
    const transport = new FakeTransport(clock);
    transport.maxWriteLength = 20;
    const sender = new CommandSender(transport, () => clock.now);
    sender.start();
    return { clock, transport, sender };
  }

  test("o STOP (25 bytes) sai em duas escritas seguidas, com resposta, sem partir linhas", () => {
    const { transport, sender } = make();
    sender.emergencyStop();
    assert.deepEqual(transport.writes.map((w) => [w.text, w.withResponse]), [
      ["MotorA, 0\nMotorB, 0\n", true],
      ["STOP\n", true],
    ]);
  });

  test("com 20 bytes, tração e direção a fundo não cabem juntas: a direção vai no tique seguinte", () => {
    const { clock, transport, sender } = make();
    sender.set("motorB", -255); // 13 bytes
    sender.set("servoB", 180); // 12 bytes
    clock.advance(50);
    sender.tick();
    clock.advance(50);
    sender.tick();
    assert.deepEqual(transport.texts, ["MotorB, -255\n", "ServoB, 180\n"]);
    for (const w of transport.writes) assert.ok(Buffer.byteLength(w.text) <= 20);
  });

  test("packLines junta linhas inteiras até ao limite", () => {
    assert.deepEqual(packLines(["MotorA, 0\n", "MotorB, 0\n", "STOP\n"], 182), ["MotorA, 0\nMotorB, 0\nSTOP\n"]);
    assert.deepEqual(packLines(["MotorA, 0\n", "MotorB, 0\n", "STOP\n"], 20), ["MotorA, 0\nMotorB, 0\n", "STOP\n"]);
    assert.deepEqual(packLines(["MotorB, -255\n"], 5), ["MotorB, -255\n"], "uma linha nunca é partida");
    assert.deepEqual(packLines([], 20), []);
  });
});
