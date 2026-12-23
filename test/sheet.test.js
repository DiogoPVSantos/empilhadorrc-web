// Próprio da web: a consola é um painel por cima, fechado por omissão.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { ConsoleSheet, opensConsole } from "../js/sheet.js";
import { AppModel } from "../js/app.js";
import { DemoLink } from "../js/demo.js";
import { Command } from "../js/protocol.js";
import { FakeTimers } from "./fakes.js";

describe("ConsoleSheet", () => {
  test("começa fechada", () => {
    assert.equal(new ConsoleSheet().isOpen, false);
  });

  test("Status e Help abrem a consola; a buzina e o STOP não", () => {
    assert.equal(opensConsole(Command.status), true);
    assert.equal(opensConsole(Command.help), true);
    assert.equal(opensConsole(Command.buzzer), false);
    assert.equal(opensConsole(Command.stop), false);

    const sheet = new ConsoleSheet();
    sheet.commandSent(Command.buzzer);
    assert.equal(sheet.isOpen, false);
    sheet.commandSent(Command.status);
    assert.equal(sheet.isOpen, true);
  });

  test("carregar outra vez em Status ou Help com a consola aberta não a fecha", () => {
    const sheet = new ConsoleSheet();
    sheet.commandSent(Command.help);
    sheet.commandSent(Command.help);
    sheet.commandSent(Command.status);
    assert.equal(sheet.isOpen, true);
  });

  test("o ícone de terminal abre e fecha; o botão de fechar fecha", () => {
    const sheet = new ConsoleSheet();
    sheet.toggle();
    assert.equal(sheet.isOpen, true);
    sheet.toggle();
    assert.equal(sheet.isOpen, false);
    sheet.open();
    sheet.close();
    assert.equal(sheet.isOpen, false);
  });

  test("avisa só quando muda", () => {
    const sheet = new ConsoleSheet();
    const changes = [];
    sheet.onChange = (open) => changes.push(open);
    sheet.open();
    sheet.open();
    sheet.commandSent(Command.status);
    sheet.close();
    sheet.close();
    assert.deepEqual(changes, [true, false]);
  });
});

test("com a consola fechada, o registo continua a ser guardado", () => {
  const timers = new FakeTimers();
  const now = () => timers.now / 1000;
  const link = new DemoLink({ now, setTimeout: timers.setTimeout });
  const model = new AppModel({ link, now, demo: true, timers, wakeLock: null });
  const sheet = new ConsoleSheet();
  timers.advance(2000);
  const before = model.log.entries.length;
  model.send(Command.help);
  timers.advance(1000);
  assert.equal(sheet.isOpen, false);
  const received = model.log.entries.slice(before).filter((e) => e.direction === "rx");
  assert.ok(received.length > 0, "a resposta ao HELP não ficou no registo");
});
