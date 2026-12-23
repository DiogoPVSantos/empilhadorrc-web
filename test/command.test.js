// Tradução de Tests/CommandTests.swift (9 testes).
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { Command, Channel, channelCommand, channelRange, commandChannel, commandLine } from "../js/protocol.js";

describe("CommandTests", () => {
  // Formato exato (incluindo \n)

  test("linhas dos comandos de canal", () => {
    assert.equal(commandLine(Command.motorA(-127)), "MotorA, -127\n");
    assert.equal(commandLine(Command.motorB(120)), "MotorB, 120\n");
    assert.equal(commandLine(Command.motorB(0)), "MotorB, 0\n");
    assert.equal(commandLine(Command.servoA(45)), "ServoA, 45\n");
    assert.equal(commandLine(Command.servoB(90)), "ServoB, 90\n");
  });

  test("linhas dos comandos simples", () => {
    assert.equal(commandLine(Command.buzzer), "BUZZER\n");
    assert.equal(commandLine(Command.stop), "STOP\n");
    assert.equal(commandLine(Command.status), "STATUS\n");
    assert.equal(commandLine(Command.help), "HELP\n");
    assert.equal(commandLine(Command.ping), "PING\n");
  });

  // Clamp

  test("motores limitados a ±255", () => {
    assert.equal(commandLine(Command.motorA(300)), "MotorA, 255\n");
    assert.equal(commandLine(Command.motorA(-256)), "MotorA, -255\n");
    assert.equal(commandLine(Command.motorB(999)), "MotorB, 255\n");
    assert.equal(commandLine(Command.motorB(-999)), "MotorB, -255\n");
  });

  test("servos limitados a 0...180", () => {
    assert.equal(commandLine(Command.servoA(-5)), "ServoA, 0\n");
    assert.equal(commandLine(Command.servoA(181)), "ServoA, 180\n");
    assert.equal(commandLine(Command.servoB(-1)), "ServoB, 0\n");
    assert.equal(commandLine(Command.servoB(500)), "ServoB, 180\n");
  });

  test("os limites passam sem mudar", () => {
    assert.equal(commandLine(Command.motorA(255)), "MotorA, 255\n");
    assert.equal(commandLine(Command.motorB(-255)), "MotorB, -255\n");
    assert.equal(commandLine(Command.servoA(0)), "ServoA, 0\n");
    assert.equal(commandLine(Command.servoB(180)), "ServoB, 180\n");
  });

  // Canais

  test("canal de cada comando", () => {
    assert.equal(commandChannel(Command.motorA(1)), Channel.motorA);
    assert.equal(commandChannel(Command.motorB(1)), Channel.motorB);
    assert.equal(commandChannel(Command.servoA(1)), Channel.servoA);
    assert.equal(commandChannel(Command.servoB(1)), Channel.servoB);
    for (const command of [Command.buzzer, Command.stop, Command.status, Command.help, Command.ping]) {
      assert.equal(commandChannel(command), null, `${command.type} não tem canal`);
    }
  });

  test("o canal constrói o seu comando", () => {
    assert.deepEqual(channelCommand(Channel.motorA, -10), Command.motorA(-10));
    assert.deepEqual(channelCommand(Channel.motorB, 20), Command.motorB(20));
    assert.deepEqual(channelCommand(Channel.servoA, 30), Command.servoA(30));
    assert.deepEqual(channelCommand(Channel.servoB, 40), Command.servoB(40));
  });

  test("intervalos dos canais", () => {
    assert.deepEqual(channelRange.motorA, [-255, 255]);
    assert.deepEqual(channelRange.motorB, [-255, 255]);
    assert.deepEqual(channelRange.servoA, [0, 180]);
    assert.deepEqual(channelRange.servoB, [0, 180]);
  });

  // Compatibilidade com o firmware

  test("todas as linhas cabem nos limites do firmware e são ASCII", () => {
    const worstCases = [Command.motorA(-255), Command.motorB(-255), Command.servoA(180), Command.servoB(180),
      Command.buzzer, Command.stop, Command.status, Command.help, Command.ping];
    for (const command of worstCases) {
      const line = commandLine(command);
      assert.ok(line.endsWith("\n"));
      assert.ok(Buffer.byteLength(line, "utf8") - 1 <= 100);
      assert.ok(/^[\x00-\x7F]*$/.test(line), line);
    }
  });
});
