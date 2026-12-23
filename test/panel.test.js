// Tradução de Tests/ControlPanelTests.swift (18 testes) e Tests/RelativeDragTests.swift (8 testes).
import { describe, test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { Control, CONTROLS, SliderDetent, ControlPanel, RelativeDrag, along } from "../js/panel.js";
import { CommandSender } from "../js/sender.js";
import { FakeClock, FakeTransport } from "./fakes.js";

describe("ControlTests", () => {
  test("canais e molas", () => {
    assert.equal(Control.drive.channel, "motorB");
    assert.equal(Control.lift.channel, "motorA");
    assert.equal(Control.steering.channel, "servoB");
    assert.equal(Control.tilt.channel, "servoA");
    assert.ok(Control.drive.returnsToCenter);
    assert.ok(Control.lift.returnsToCenter);
    assert.ok(Control.steering.returnsToCenter);
    assert.ok(!Control.tilt.returnsToCenter);
  });

  test("os valores usam a tabela de mapeamentos", () => {
    assert.equal(Control.drive.value(150), 127);
    assert.equal(Control.lift.value(50), -127);
    assert.equal(Control.steering.value(0), 180);
    assert.equal(Control.tilt.value(150), 135);
  });

  test("etiquetas", () => {
    assert.equal(Control.drive.label(150), "+127");
    assert.equal(Control.drive.label(50), "−127");
    assert.equal(Control.drive.label(100), "0");
    assert.equal(Control.lift.label(200), "+255");
    assert.equal(Control.steering.label(100), "90°");
    assert.equal(Control.tilt.label(0), "0°");
  });

  test("títulos da consola", () => {
    assert.equal(Control.drive.consoleTitle, "AVANÇAR / RECUAR");
    assert.equal(Control.lift.consoleTitle, "GARFO");
    assert.equal(Control.steering.consoleTitle, "DIREÇÃO");
    assert.equal(Control.tilt.consoleTitle, "INCLINAÇÃO");
  });

  test("títulos iguais aos da app Android", () => {
    assert.equal(Control.drive.title, "Avançar e recuar");
    assert.equal(Control.lift.title, "Subir e descer o garfo");
    assert.equal(Control.steering.title, "Esquerda e Direita");
    assert.equal(Control.tilt.title, "Inclinar o garfo");
  });
});

describe("SliderDetentTests", () => {
  test("passar ou chegar ao centro", () => {
    assert.deepEqual(SliderDetent.crossed(90, 110), ["center"]);
    assert.deepEqual(SliderDetent.crossed(120, 100), ["center"]);
    assert.deepEqual(SliderDetent.crossed(99, 100), ["center"]);
    assert.deepEqual(SliderDetent.crossed(100, 104), []);
    assert.deepEqual(SliderDetent.crossed(100, 100), []);
    assert.deepEqual(SliderDetent.crossed(30, 60), []);
  });

  test("chegar aos extremos", () => {
    assert.deepEqual(SliderDetent.crossed(10, 0), ["end"]);
    assert.deepEqual(SliderDetent.crossed(190, 200), ["end"]);
    assert.deepEqual(SliderDetent.crossed(0, 0), []);
    assert.deepEqual(SliderDetent.crossed(0, 200), ["center", "end"]);
  });
});

describe("ControlPanelTests", () => {
  let clock;
  let transport;
  let sender;
  let panel;

  beforeEach(() => {
    clock = new FakeClock();
    transport = new FakeTransport(clock);
    sender = new CommandSender(transport, () => clock.now);
    sender.start();
    panel = new ControlPanel(sender);
  });

  function tick() {
    clock.advance(50);
    sender.tick();
  }

  test("começa ao centro", () => {
    for (const control of CONTROLS) assert.equal(panel.progress(control), 100);
  });

  test("arrastar envia o valor mapeado", () => {
    panel.change(Control.drive, 150);
    panel.change(Control.steering, 50);
    tick();
    assert.deepEqual(transport.texts, ["MotorB, 127\nServoB, 135\n"]);
    assert.equal(panel.progress(Control.drive), 150);
  });

  test("a posição é limitada", () => {
    panel.change(Control.lift, 260);
    assert.equal(panel.progress(Control.lift), 200);
    tick();
    assert.deepEqual(transport.texts, ["MotorA, 255\n"]);
  });

  test("largar um fader com mola volta a 100 e envia o neutro", () => {
    panel.change(Control.drive, 180);
    panel.release(Control.drive);
    assert.equal(panel.progress(Control.drive), 100);
    tick();
    assert.deepEqual(transport.texts, ["MotorB, 0\n"]);
  });

  test("largar a direção envia 90", () => {
    panel.change(Control.steering, 0);
    tick();
    panel.release(Control.steering);
    tick();
    assert.deepEqual(transport.texts, ["ServoB, 180\n", "ServoB, 90\n"]);
  });

  test("a inclinação fica onde está ao largar", () => {
    panel.change(Control.tilt, 150);
    tick();
    panel.release(Control.tilt);
    tick();
    assert.equal(panel.progress(Control.tilt), 150);
    assert.deepEqual(transport.texts, ["ServoA, 135\n"]);
  });

  test("motorsStopped só recentra tração e garfo", () => {
    panel.change(Control.drive, 200);
    panel.change(Control.lift, 0);
    panel.change(Control.steering, 20);
    panel.change(Control.tilt, 170);
    panel.motorsStopped();
    assert.equal(panel.progress(Control.drive), 100);
    assert.equal(panel.progress(Control.lift), 100);
    assert.equal(panel.progress(Control.steering), 20);
    assert.equal(panel.progress(Control.tilt), 170);
  });

  test("resetSprings mantém a inclinação", () => {
    panel.change(Control.drive, 200);
    panel.change(Control.steering, 20);
    panel.change(Control.tilt, 170);
    panel.resetSprings();
    assert.equal(panel.progress(Control.drive), 100);
    assert.equal(panel.progress(Control.steering), 100);
    assert.equal(panel.progress(Control.tilt), 170);
  });

  test("recentrar de fora muda a geração", () => {
    const before = CONTROLS.map((c) => panel.generation(c));
    panel.change(Control.drive, 180);
    panel.release(Control.steering);
    assert.deepEqual(CONTROLS.map((c) => panel.generation(c)), before, "Mexer e largar não contam");
    panel.motorsStopped();
    assert.ok(panel.generation(Control.drive) > before[0]);
    assert.ok(panel.generation(Control.lift) > before[1]);
    assert.equal(panel.generation(Control.steering), before[2]);
    panel.resetSprings();
    assert.ok(panel.generation(Control.steering) > before[2]);
    assert.equal(panel.generation(Control.tilt), before[3]);
  });

  test("motorsMoving só conta tração e garfo", () => {
    assert.equal(panel.motorsMoving, false);
    panel.change(Control.steering, 0);
    panel.change(Control.tilt, 200);
    assert.equal(panel.motorsMoving, false, "Servos não contam");
    panel.change(Control.lift, 120);
    assert.equal(panel.motorsMoving, true);
    panel.release(Control.lift);
    panel.change(Control.drive, 99);
    assert.equal(panel.motorsMoving, true);
    panel.motorsStopped();
    assert.equal(panel.motorsMoving, false);
  });

  test("recentrar não envia nada", () => {
    panel.change(Control.drive, 200);
    tick();
    sender.emergencyStop();
    panel.motorsStopped();
    tick();
    assert.equal(transport.texts.length, 2, "Só o MotorB e o STOP; recentrar não envia nada");
  });
});

describe("RelativeDragTests", () => {
  const usable = 200; // 200 px úteis → 1 px = 1 unidade de 0...200

  test("tocar sem mexer mantém o valor (segurança)", () => {
    const drag = new RelativeDrag(100, 0);
    assert.equal(drag.update(0, 0, 100, usable), 100);
  });

  test("o valor segue o movimento desde o início do toque", () => {
    const drag = new RelativeDrag(100, 0);
    assert.equal(drag.update(30, 0, 100, usable), 130);
    assert.equal(drag.update(50, 0, 130, usable), 150);
    assert.equal(drag.update(-40, 0, 150, usable), 60);
  });

  test("começa do valor atual e não do centro", () => {
    const drag = new RelativeDrag(170, 0); // inclinação parada nos 170
    assert.equal(drag.update(10, 0, 170, usable), 180);
  });

  test("o movimento escala com o comprimento do fader", () => {
    const drag = new RelativeDrag(100, 0);
    assert.equal(drag.update(100, 0, 100, 400), 150);
  });

  test("o resultado é limitado", () => {
    const drag = new RelativeDrag(100, 0);
    assert.equal(drag.update(500, 0, 100, usable), 200);
    assert.equal(drag.update(-500, 0, 200, usable), 0);
  });

  test("recentrar de fora recomeça o arrasto", () => {
    const drag = new RelativeDrag(100, 0);
    assert.equal(drag.update(80, 0, 100, usable), 180);
    // STOP: valor 100, geração nova; o dedo continua nos +80.
    assert.equal(drag.update(80, 1, 100, usable), 100);
    assert.equal(drag.update(90, 1, 100, usable), 110);
  });

  test("valor antigo com a mesma geração não recomeça", () => {
    const drag = new RelativeDrag(100, 0);
    drag.update(20, 0, 100, usable);
    assert.equal(drag.update(40, 0, 100, usable), 140);
  });

  test("direção do movimento", () => {
    // Vertical: para cima (y negativo) é positivo.
    assert.equal(along(5, -30, true), 30);
    assert.equal(along(25, 7, false), 25);
  });
});
