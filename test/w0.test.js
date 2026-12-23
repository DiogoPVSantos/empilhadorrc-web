import { test } from "node:test";
import assert from "node:assert/strict";
import {
  NUS, TESTS, STATUS_PREFIXES, byteLength, tally, verdict, visible, formatEntry,
  isWatchdogWarning, summaryMarkdown, browserName,
} from "../js/w0.js";

const STATUS_LINES = [
  "MotorA: 0", "MotorB: 0", "ServoA: 95", "ServoB: 90", "BLE Connected: YES", "Watchdog: ARMED",
];

test("UUIDs do Nordic UART iguais aos do firmware", () => {
  assert.equal(NUS.service, "6E400001-B5A3-F393-E0A9-E50E24DCCA9E".toLowerCase());
  assert.equal(NUS.rx, "6E400002-B5A3-F393-E0A9-E50E24DCCA9E".toLowerCase());
  assert.equal(NUS.tx, "6E400003-B5A3-F393-E0A9-E50E24DCCA9E".toLowerCase());
});

test("tamanhos das escritas: STATUS 7, PING ×5 25, 4×ServoA + STATUS 51", () => {
  assert.equal(byteLength(TESTS.status.payload), 7);
  assert.equal(byteLength(TESTS.ping5.payload), 25);
  assert.equal(byteLength(TESTS.multi.payload), 51);
});

test("todas as escritas acabam em \\n e cabem numa linha do firmware (≤ 100 por linha)", () => {
  for (const t of Object.values(TESTS)) {
    assert.ok(t.payload.endsWith("\n"));
    for (const line of t.payload.split("\n")) assert.ok(line.length < 100);
  }
});

test("STATUS: as 6 linhas do firmware chegam todas", () => {
  assert.equal(STATUS_PREFIXES.length, 6);
  const r = tally(TESTS.status, STATUS_LINES);
  assert.deepEqual([r.got, r.expected, r.complete], [6, 6, true]);
});

test("PING ×5: conta os OK: PING e ignora o aviso do watchdog", () => {
  const r = tally(TESTS.ping5, ["OK: PING", "OK: PING", "OK: PING", "WARNING: Communication timeout! Motors stopped."]);
  assert.equal(r.got, 3);
  assert.equal(r.complete, false);
  assert.deepEqual(r.missing, ["OK: PING", "OK: PING"]);
  assert.deepEqual(r.other, ["WARNING: Communication timeout! Motors stopped."]);
});

test("PING ×5: um OK: PING a mais não conta duas vezes", () => {
  const r = tally(TESTS.ping5, Array(6).fill("OK: PING"));
  assert.equal(r.got, 5);
  assert.equal(r.complete, true);
  assert.deepEqual(r.other, ["OK: PING"]);
});

test("4×ServoA + STATUS: 10 respostas, com o ângulo remapeado do firmware", () => {
  const lines = Array(4).fill("OK: ServoA = 95").concat(STATUS_LINES);
  const r = tally(TESTS.multi, lines);
  assert.deepEqual([r.got, r.expected, r.complete], [10, 10, true]);
});

test("4×ServoA + STATUS: escrita cortada aos 20 bytes deixa faltar respostas", () => {
  // Só "ServoA, 90\nServoA, " chegou: 1 OK e nada do STATUS.
  const r = tally(TESTS.multi, ["OK: ServoA = 95"]);
  assert.equal(r.got, 1);
  assert.equal(r.missing.length, 9);
});

test("veredicto diz quanto voltou e o que falta", () => {
  const r = tally(TESTS.ping5, ["OK: PING", "OK: PING"]);
  assert.equal(
    verdict(TESTS.ping5, r, { bytes: 25, method: "sem resposta" }),
    "PING ×5 numa escrita (25 bytes, sem resposta): voltaram 2 de 5 respostas. Faltam: 3× OK: PING.",
  );
  const ok = tally(TESTS.status, STATUS_LINES);
  assert.match(verdict(TESTS.status, ok, { bytes: 7, method: "com resposta" }), /Chegou tudo\.$/);
});

test("veredicto de escrita que falhou mostra o erro", () => {
  const r = tally(TESTS.ping5, []);
  assert.equal(
    verdict(TESTS.ping5, r, { bytes: 25, method: "sem resposta", error: "NotSupportedError: too long" }),
    "PING ×5 numa escrita (25 bytes, sem resposta): a escrita falhou (NotSupportedError: too long).",
  );
});

test("visible mostra os \\n como ⏎", () => {
  assert.equal(visible("PING\nPING\n"), "PING⏎PING⏎");
});

test("formatEntry usa HH:MM:SS.mmm e o símbolo da direção", () => {
  const d = new Date(2026, 11, 9, 7, 5, 3, 42);
  assert.equal(formatEntry("tx", "STATUS⏎", d), "07:05:03.042 › STATUS⏎");
  assert.equal(formatEntry("rx", "OK: PING", d), "07:05:03.042 ‹ OK: PING");
  assert.equal(formatEntry("info", "Ligado", d), "07:05:03.042 • Ligado");
});

test("reconhece o aviso do watchdog", () => {
  assert.ok(isWatchdogWarning("WARNING: Communication timeout! Motors stopped."));
  assert.ok(!isWatchdogWarning("OK: PING"));
});

test("resumo para as notas tem os campos pedidos pela Fase W0", () => {
  const md = summaryMarkdown({
    browser: "Bluefy (iPhone)", userAgent: "UA", hasWithoutResponse: true, hasWithResponse: false,
    rxProperties: "write, writeWithoutResponse", notifications: true,
    results: { ping5: "5 de 5" },
  });
  assert.match(md, /^### Bluefy \(iPhone\)/);
  assert.match(md, /`writeValueWithoutResponse` existe: sim/);
  assert.match(md, /`writeValueWithResponse` existe: não/);
  assert.match(md, /`startNotifications` funciona: sim/);
  assert.match(md, /PING ×5 \(25 bytes\): 5 de 5/);
  assert.match(md, /STATUS: não testado/);
  assert.match(md, /\(51 bytes\): não testado/);
});

test("nome do browser a partir do user agent", () => {
  assert.equal(browserName("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Safari/537.36"), "Chrome (Mac)");
  assert.equal(browserName("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Bluefy/4"), "Bluefy (iPhone)");
  assert.equal(browserName("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"), "Browser iOS (WebKit)");
});
