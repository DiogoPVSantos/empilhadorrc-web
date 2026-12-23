// Tradução de Tests/ResponseParserTests.swift (16 testes).
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { ResponseParser, Framing, MessageKind } from "../js/protocol.js";

const enc = (text) => new TextEncoder().encode(text);

function feed(texts, framing = Framing.perNotification) {
  const parser = new ResponseParser(framing);
  return texts.flatMap((t) => parser.feed(enc(t)));
}

describe("ResponseParserTests", () => {
  // Classificação (mensagens reais do firmware, uma por notificação e sem \n)

  test("linha OK", () => {
    assert.deepEqual(feed(["OK: MotorB = 120"]), [{ kind: MessageKind.ok, text: "OK: MotorB = 120" }]);
  });

  test("linha ERROR", () => {
    assert.deepEqual(feed(["ERROR: Unknown command."]), [{ kind: MessageKind.error, text: "ERROR: Unknown command." }]);
  });

  test("linha WARNING", () => {
    assert.deepEqual(feed(["WARNING: Communication timeout! Motors stopped."]),
      [{ kind: MessageKind.warning, text: "WARNING: Communication timeout! Motors stopped." }]);
  });

  test("linhas do STATUS e do HELP são info", () => {
    const lines = feed(["MotorA: 0", "BLE Connected: YES", "Watchdog: NOT ARMED",
      "===== EMPILHADOR RC =====", "MotorB, -255..255"]);
    assert.deepEqual(lines.map((l) => l.kind), ["info", "info", "info", "info", "info"]);
  });

  test("prefixo sem dois pontos é info", () => {
    assert.deepEqual(feed(["OKAY"]).map((l) => l.kind), ["info"]);
    assert.deepEqual(feed(["ERRORS happen"]).map((l) => l.kind), ["info"]);
  });

  // Divisão em linhas e limpeza

  test("cada notificação sem \\n é uma linha", () => {
    assert.deepEqual(feed(["OK: PING", "OK: PING"]).map((l) => l.text), ["OK: PING", "OK: PING"]);
  });

  test("várias linhas numa notificação", () => {
    const lines = feed(["MotorA: 0\nMotorB: 0\r\nServoA: 90\n"]);
    assert.deepEqual(lines.map((l) => l.text), ["MotorA: 0", "MotorB: 0", "ServoA: 90"]);
  });

  test("espaços cortados e linhas vazias ignoradas", () => {
    const lines = feed(["  OK: Buzzer \r\n\n   \n", "", " \t "]);
    assert.deepEqual(lines, [{ kind: MessageKind.ok, text: "OK: Buzzer" }]);
  });

  // Linhas partidas entre notificações (modo com \n)

  test("modo com \\n junta partes de várias notificações", () => {
    const lines = feed(["OK: Mot", "orB = 1", "20\nERROR: Unk", "nown command.\n"], Framing.newlineDelimited);
    assert.deepEqual(lines, [
      { kind: MessageKind.ok, text: "OK: MotorB = 120" },
      { kind: MessageKind.error, text: "ERROR: Unknown command." },
    ]);
  });

  test("modo com \\n guarda a linha incompleta", () => {
    const parser = new ResponseParser(Framing.newlineDelimited);
    assert.deepEqual(parser.feed(enc("OK: Mot")), []);
    assert.deepEqual(parser.feed(enc("orA = 5\n")).map((l) => l.text), ["OK: MotorA = 5"]);
  });

  test("carácter multibyte partido entre notificações", () => {
    const bytes = enc("Inclinação\n");
    const cut = bytes.indexOf(0xc3) + 1; // parte o "ç" a meio
    const parser = new ResponseParser(Framing.newlineDelimited);
    assert.deepEqual(parser.feed(bytes.slice(0, cut)), []);
    assert.deepEqual(parser.feed(bytes.slice(cut)).map((l) => l.text), ["Inclinação"]);
  });

  test("reset esquece a linha incompleta", () => {
    const parser = new ResponseParser(Framing.newlineDelimited);
    parser.feed(enc("OK: Mot"));
    parser.reset();
    assert.deepEqual(parser.feed(enc("OK: PING\n")).map((l) => l.text), ["OK: PING"]);
  });

  test("linha incompleta enorme é entregue em vez de crescer sem fim", () => {
    const parser = new ResponseParser(Framing.newlineDelimited);
    const junk = "x".repeat(ResponseParser.maxLineBytes + 10);
    const lines = parser.feed(enc(junk));
    assert.equal(lines.length, 1);
    assert.equal(enc(lines[0].text).length, ResponseParser.maxLineBytes);
    // O resto da linha comprida (até ao \n) é ignorado e não se cola à mensagem seguinte.
    assert.deepEqual(parser.feed(enc("yyyy\nOK: PING\n")).map((l) => l.text), ["OK: PING"]);
  });

  // Texto inválido

  test("UTF-8 inválido não rebenta e mantém o resto", () => {
    const data = Uint8Array.from([...enc("OK: Mo"), 0xff, 0xfe, ...enc("torB = 1")]);
    const lines = new ResponseParser().feed(data);
    assert.equal(lines.length, 1);
    assert.equal(lines[0].kind, MessageKind.ok);
    assert.ok(lines[0].text.startsWith("OK: Mo"));
    assert.ok(lines[0].text.endsWith("torB = 1"));
  });

  test("bytes nulos são ignorados", () => {
    const data = Uint8Array.from([...enc("OK: PING"), 0]);
    assert.deepEqual(new ResponseParser().feed(data).map((l) => l.text), ["OK: PING"]);
  });

  test("o modo por omissão é o do firmware", () => {
    assert.equal(new ResponseParser().framing, Framing.perNotification);
  });
});
