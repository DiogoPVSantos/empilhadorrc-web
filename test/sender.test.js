// Tradução de Tests/CommandSenderTests.swift (33 testes, os mesmos casos).
import { describe, test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { CommandSender } from "../js/sender.js";
import { Command } from "../js/protocol.js";
import { FakeClock, FakeTransport, close } from "./fakes.js";

describe("CommandSenderTests", () => {
  let clock;
  let transport;
  let sender;

  beforeEach(() => {
    clock = new FakeClock();
    transport = new FakeTransport(clock);
    sender = new CommandSender(transport, () => clock.now);
    sender.start();
  });

  /** Avança o relógio em passos de 50 ms, com um tique em cada passo. */
  function runTicks(count, each = null, ms = 50) {
    for (let i = 1; i <= count; i++) {
      clock.advance(ms);
      each?.(i);
      sender.tick();
    }
  }

  const stopSequence = "MotorA, 0\nMotorB, 0\nSTOP\n";

  // MARK: Cenários do FASES.md

  test("1 s parado → PING aos 400 e aos 800 ms, e só isso", () => {
    runTicks(20);
    assert.deepEqual(transport.texts, ["PING\n", "PING\n"]);
    assert.ok(close(transport.writes[0].time, 0.4));
    assert.ok(close(transport.writes[1].time, 0.8));
    assert.ok(!transport.writes.some((w) => w.withResponse));
  });

  test("slider a mexer → sem PING", () => {
    runTicks(40, (i) => sender.set("motorB", 100 + i));
    assert.ok(!transport.texts.some((t) => t.includes("PING")));
    assert.equal(transport.writes.length, 40);
  });

  test("10 valores no mesmo tique → só sai o último", () => {
    for (let v = 1; v <= 10; v++) sender.set("motorB", v * 10);
    runTicks(1);
    assert.deepEqual(transport.texts, ["MotorB, 100\n"]);
  });

  test("MotorB e ServoB no mesmo tique → uma só escrita", () => {
    sender.set("motorB", 120);
    sender.set("servoB", 72);
    runTicks(1);
    assert.deepEqual(transport.texts, ["MotorB, 120\nServoB, 72\n"]);
  });

  test("STOP limpa o pendente e envia a sequência de paragem com resposta", () => {
    sender.set("motorB", 200);
    sender.set("servoB", 30);
    sender.send(Command.buzzer);
    sender.emergencyStop();
    assert.equal(transport.writes.length, 1, "O STOP sai logo, sem esperar pelo tique");
    assert.equal(transport.writes[0].text, stopSequence);
    assert.ok(transport.writes[0].withResponse);

    runTicks(4); // 200 ms: nada do que estava pendente pode sair
    assert.equal(transport.writes.length, 1);
  });

  test("largar logo a seguir a mexer envia sempre 0", () => {
    sender.set("motorB", 180); // ainda não saiu
    sender.release("motorB", 0);
    runTicks(1);
    assert.deepEqual(transport.texts, ["MotorB, 0\n"]);
  });

  test("o 0 ao largar sai mesmo que o último enviado já fosse 0", () => {
    sender.set("motorB", 180);
    runTicks(1);
    sender.release("motorB", 0);
    runTicks(1); // último enviado = 0
    sender.set("motorB", 150); // mexe outra vez, mas ainda não saiu…
    sender.release("motorB", 0); // …e larga logo
    runTicks(1);
    assert.deepEqual(transport.texts, ["MotorB, 180\n", "MotorB, 0\n", "MotorB, 0\n"]);
  });

  test("largar depois de o valor ter saído envia 0", () => {
    sender.set("motorB", 180);
    runTicks(1);
    sender.set("motorB", 190);
    sender.release("motorB", 0);
    runTicks(1);
    assert.deepEqual(transport.texts, ["MotorB, 180\n", "MotorB, 0\n"]);
  });

  test("nada sai a menos de 50 ms da escrita anterior, exceto o STOP", () => {
    // Tiques e "pronto a enviar" a cada 10 ms, com o slider sempre a mexer e um STOP pelo meio.
    for (let i = 1; i <= 200; i++) {
      clock.advance(10);
      sender.set("motorB", i % 200);
      sender.set("servoB", (i * 7) % 180);
      if (i === 97) sender.emergencyStop();
      if (i % 3 === 0) sender.transportIsReady();
      else sender.tick();
    }
    const writes = transport.writes;
    assert.ok(writes.length > 10);
    for (let k = 1; k < writes.length; k++) {
      const [previous, current] = [writes[k - 1], writes[k]];
      if (current.withResponse) continue;
      assert.ok(current.time - previous.time >= 0.05 - 1e-6,
        `${current.text} saiu ${current.time - previous.time} s depois de ${previous.text}`);
    }
    assert.ok(writes.some((w) => w.withResponse && w.text === stopSequence));
  });

  // MARK: Ganha o último valor

  test("valor igual ao último enviado não é reenviado", () => {
    sender.set("motorB", 120);
    runTicks(1);
    sender.set("motorB", 120);
    runTicks(1);
    assert.deepEqual(transport.texts, ["MotorB, 120\n"]);
  });

  test("voltar ao último valor enviado cancela o pendente", () => {
    sender.set("servoB", 90);
    runTicks(1);
    sender.set("servoB", 40);
    sender.set("servoB", 90);
    runTicks(1);
    assert.deepEqual(transport.texts, ["ServoB, 90\n"]);
  });

  test("os valores são limitados antes de comparar", () => {
    sender.set("motorA", 255);
    runTicks(1);
    sender.set("motorA", 400); // continua a ser 255
    runTicks(1);
    assert.deepEqual(transport.texts, ["MotorA, 255\n"]);
  });

  // MARK: Comandos únicos

  test("comandos únicos saem no tique seguinte, antes dos canais", () => {
    sender.set("motorB", 50);
    sender.send(Command.status);
    sender.send(Command.buzzer);
    assert.equal(transport.writes.length, 0);
    runTicks(1);
    assert.deepEqual(transport.texts, ["STATUS\nBUZZER\nMotorB, 50\n"]);
  });

  test("o mesmo comando único duas vezes sai duas vezes", () => {
    sender.send(Command.help);
    sender.send(Command.help);
    runTicks(1);
    assert.deepEqual(transport.texts, ["HELP\nHELP\n"]);
  });

  test("STOP pelo send é imediato", () => {
    sender.send(Command.stop);
    assert.equal(transport.writes[0]?.text, stopSequence);
    assert.equal(transport.writes[0]?.withResponse, true);
  });

  // MARK: Pausa durante a buzina

  test("BUZZER seguido de slider a mexer → nada sai durante 1000 ms; depois só o último valor", () => {
    sender.send(Command.buzzer);
    runTicks(1);
    assert.deepEqual(transport.texts, ["BUZZER\n"]);
    const buzzerTime = transport.writes[0].time;

    let last = 0;
    runTicks(19, (i) => { last = i * 10; sender.set("motorB", last); }); // até 950 ms depois
    assert.deepEqual(transport.texts, ["BUZZER\n"], "Nada durante a buzina");

    runTicks(1, () => { last = 222; sender.set("motorB", last); }); // 1000 ms depois
    assert.deepEqual(transport.texts, ["BUZZER\n", "MotorB, 222\n"]);
    assert.ok(transport.writes[1].time - buzzerTime >= 1.0 - 1e-6);
  });

  test("sem PING durante a pausa da buzina", () => {
    sender.send(Command.buzzer);
    runTicks(1);
    runTicks(19);
    assert.deepEqual(transport.texts, ["BUZZER\n"]);
    runTicks(1);
    assert.deepEqual(transport.texts, ["BUZZER\n", "PING\n"], "PING logo a seguir à pausa");
  });

  test("comandos únicos esperam pelo fim da pausa da buzina", () => {
    sender.send(Command.buzzer);
    runTicks(1);
    sender.send(Command.status);
    runTicks(19);
    assert.deepEqual(transport.texts, ["BUZZER\n"]);
    runTicks(1);
    assert.deepEqual(transport.texts, ["BUZZER\n", "STATUS\n"]);
  });

  test("o STOP sai logo mesmo durante a pausa da buzina", () => {
    sender.send(Command.buzzer);
    runTicks(1);
    runTicks(4);
    sender.set("motorB", 200);
    sender.emergencyStop();
    assert.deepEqual(transport.texts, ["BUZZER\n", stopSequence]);
    assert.ok(transport.writes[1].withResponse);
    // O ESP32 continua bloqueado: a pausa mantém-se até aos 1000 ms.
    sender.set("servoB", 10);
    runTicks(15); // 950 ms depois do BUZZER (1 + 4 + 15 tiques; o BUZZER saiu no 1.º)
    assert.deepEqual(transport.texts, ["BUZZER\n", stopSequence]);
    runTicks(1);
    assert.equal(transport.texts.at(-1), "ServoB, 10\n");
  });

  test("a pausa da buzina é esquecida ao recomeçar", () => {
    sender.send(Command.buzzer);
    runTicks(1);
    sender.pause();
    sender.start();
    sender.set("motorB", 50);
    runTicks(1);
    assert.equal(transport.texts.at(-1), "MotorB, 50\n");
  });

  // MARK: STOP

  test("o STOP não mexe na inclinação", () => {
    sender.set("servoA", 135);
    runTicks(1);
    sender.emergencyStop();
    assert.equal(transport.writes.at(-1).text, stopSequence);
    assert.ok(!transport.texts.join("").includes("ServoA, 90"));
  });

  test("depois do STOP sabe-se que os motores estão a 0", () => {
    sender.set("motorB", 120);
    runTicks(1);
    sender.emergencyStop();
    sender.set("motorB", 0); // slider de volta ao centro: o firmware já está a 0
    runTicks(1);
    assert.deepEqual(transport.texts, ["MotorB, 120\n", stopSequence]);
  });

  test("o STOP recomeça a contagem do PING", () => {
    runTicks(6); // 300 ms parado
    sender.emergencyStop();
    runTicks(7); // + 350 ms: ainda não passaram 400 ms desde o STOP
    assert.deepEqual(transport.texts, [stopSequence]);
    runTicks(1); // 400 ms depois do STOP
    assert.deepEqual(transport.texts, [stopSequence, "PING\n"]);
  });

  // MARK: Limites do Bluetooth

  test("espera enquanto o transporte não pode enviar e envia quando fica pronto", () => {
    transport.canSend = false;
    sender.set("motorB", 77);
    runTicks(2);
    assert.equal(transport.writes.length, 0);
    transport.canSend = true;
    sender.transportIsReady();
    assert.deepEqual(transport.texts, ["MotorB, 77\n"]);
  });

  test("o aviso de pronto respeita os 50 ms", () => {
    sender.set("motorB", 10);
    runTicks(1);
    clock.advance(20);
    sender.set("motorB", 20);
    sender.transportIsReady();
    assert.deepEqual(transport.texts, ["MotorB, 10\n"], "Só 20 ms depois: tem de esperar");
    clock.advance(30);
    sender.transportIsReady();
    assert.deepEqual(transport.texts, ["MotorB, 10\n", "MotorB, 20\n"]);
  });

  test("o que não cabe vai no tique seguinte", () => {
    transport.maxWriteLength = 25; // cabem duas linhas de ~12 bytes
    sender.set("motorB", -255); // "MotorB, -255\n" = 13
    sender.set("servoB", 180); // "ServoB, 180\n"  = 12
    sender.set("motorA", -255); // 13
    runTicks(1);
    assert.deepEqual(transport.texts, ["MotorB, -255\nServoB, 180\n"]);
    runTicks(1);
    assert.equal(transport.texts.at(-1), "MotorA, -255\n");
    for (const write of transport.writes) assert.ok(Buffer.byteLength(write.text) <= 25);
  });

  test("sem PING enquanto o transporte não pode enviar", () => {
    transport.canSend = false;
    runTicks(20);
    assert.equal(transport.writes.length, 0);
  });

  // MARK: Arranque, pausa e segundo plano

  test("pause envia STOP e deixa de enviar", () => {
    sender.set("motorB", 200);
    sender.pause();
    assert.deepEqual(transport.texts, [stopSequence]);
    assert.equal(sender.isRunning, false);
    sender.set("motorB", 100);
    sender.send(Command.status);
    runTicks(20);
    assert.deepEqual(transport.texts, [stopSequence], "Parado: nem valores, nem PING");
  });

  test("halt para sem escrever (ligação já perdida)", () => {
    const sent = [];
    sender.onSent = (commands) => sent.push(commands);
    sender.set("motorB", 200);
    sender.halt();
    assert.equal(sender.isRunning, false);
    runTicks(20);
    assert.equal(transport.writes.length, 0);
    assert.equal(sent.length, 0);
  });

  test("pause com o envio já parado não envia nada", () => {
    sender.pause();
    sender.pause();
    assert.deepEqual(transport.texts, [stopSequence]);
  });

  test("recomeçar esquece o estado antigo", () => {
    sender.set("servoA", 90);
    runTicks(1);
    sender.pause();
    sender.start();
    sender.set("servoA", 90); // depois de religar não sabemos o que o firmware tem: envia
    runTicks(1);
    assert.equal(transport.texts.at(-1), "ServoA, 90\n");
  });

  // MARK: Registo e agendamento

  test("onSent indica cada comando enviado", () => {
    const sent = [];
    sender.onSent = (commands) => sent.push(commands);
    sender.set("motorB", 5);
    runTicks(1);
    sender.emergencyStop();
    assert.deepEqual(sent, [[Command.motorB(5)], [Command.motorA(0), Command.motorB(0), Command.stop]]);
  });

  test("nextTickDelay", () => {
    assert.ok(close(sender.nextTickDelay, 0.05));
    clock.advance(500);
    assert.ok(close(sender.nextTickDelay, 0.05));
    sender.emergencyStop();
    clock.advance(20);
    assert.ok(close(sender.nextTickDelay, 0.03), "Acorda logo que passem 50 ms do STOP");
  });
});
