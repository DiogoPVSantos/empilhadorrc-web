// Tradução de Tests/MessageLogTests.swift (10 testes): o filtro da consola é o mesmo da app nativa.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { MessageLog, LogEntry } from "../js/log.js";
import { Command, classify } from "../js/protocol.js";

const date = new Date(0);
const rx = (text) => LogEntry.received({ kind: classify(text), text }, date);
const texts = (list) => list.map((e) => e.text);

describe("MessageLogTests", () => {
  test("acrescentar e limpar", () => {
    const log = new MessageLog();
    log.append(LogEntry.sent(Command.status, date));
    log.append(LogEntry.received({ kind: "info", text: "MotorA: 0" }, date));
    assert.deepEqual(texts(log.entries), ["STATUS", "MotorA: 0"]);
    log.clear();
    assert.equal(log.entries.length, 0);
  });

  test("guarda só as entradas mais recentes", () => {
    const log = new MessageLog(3);
    for (let i = 1; i <= 5; i++) log.append(LogEntry.event(`e${i}`, "info", date));
    assert.deepEqual(texts(log.entries), ["e3", "e4", "e5"]);
  });
});

describe("MessageLogFilterTests", () => {
  test("os PING ficam escondidos, exceto com 'mostrar tudo'", () => {
    const log = new MessageLog();
    log.append(LogEntry.sent(Command.ping, date));
    log.append(rx("OK: PING"));
    log.append(rx("MotorA: 0"));
    assert.deepEqual(texts(log.visibleEntries(false)), ["MotorA: 0"]);
    assert.deepEqual(texts(log.visibleEntries(true)), ["PING", "OK: PING", "MotorA: 0"]);
  });

  test("linhas repetidas de um canal ficam só com a última", () => {
    const log = new MessageLog();
    for (const v of [10, 20, 30]) {
      log.append(LogEntry.sent(Command.motorB(v), date));
      log.append(rx(`OK: MotorB = ${v}`));
    }
    assert.deepEqual(texts(log.visibleEntries(false)), ["MotorB, 30", "OK: MotorB = 30"]);
    assert.equal(log.visibleEntries(true).length, 6);
  });

  test("canais diferentes não se juntam", () => {
    const log = new MessageLog();
    log.append(LogEntry.sent(Command.motorB(10), date));
    log.append(LogEntry.sent(Command.servoB(90), date));
    log.append(rx("OK: MotorB = 10"));
    log.append(rx("OK: ServoB = 99"));
    log.append(LogEntry.sent(Command.motorB(20), date));
    log.append(rx("OK: MotorB = 20"));
    assert.deepEqual(texts(log.visibleEntries(false)), ["MotorB, 20", "ServoB, 90", "OK: MotorB = 20", "OK: ServoB = 99"]);
  });

  test("outras mensagens cortam a junção", () => {
    const log = new MessageLog();
    log.append(rx("OK: MotorB = 10"));
    log.append(LogEntry.sent(Command.stop, date));
    log.append(rx("OK: MotorB = 0"));
    assert.deepEqual(texts(log.visibleEntries(false)), ["OK: MotorB = 10", "STOP", "OK: MotorB = 0"]);
  });

  test("os PING não cortam a junção", () => {
    const log = new MessageLog();
    log.append(rx("OK: MotorB = 10"));
    log.append(rx("OK: PING"));
    log.append(rx("OK: MotorB = 20"));
    assert.deepEqual(texts(log.visibleEntries(false)), ["OK: MotorB = 20"]);
  });

  test("limpar esvazia as duas vistas", () => {
    const log = new MessageLog();
    log.append(rx("OK: MotorB = 10"));
    log.clear();
    assert.equal(log.visibleEntries(false).length, 0);
    assert.equal(log.visibleEntries(true).length, 0);
  });

  test("a vista legível também tem limite", () => {
    const log = new MessageLog(3);
    for (let i = 1; i <= 5; i++) log.append(rx(`Linha ${i}`));
    assert.deepEqual(texts(log.visibleEntries(false)), ["Linha 3", "Linha 4", "Linha 5"]);
  });
});

describe("MessageLogTextTests", () => {
  test("texto para copiar", () => {
    const d = new Date(2026, 11, 9, 15, 4, 5, 120);
    const entries = [
      LogEntry.sent(Command.status, d),
      LogEntry.received({ kind: "info", text: "MotorA: 0" }, d),
      LogEntry.event("Ligação perdida.", "warning", d),
    ];
    assert.equal(MessageLog.plainText(entries),
      "15:04:05.120 › STATUS\n15:04:05.120 ‹ MotorA: 0\n15:04:05.120 • Ligação perdida.");
  });
});
