// Tradução de Tests/MappingTests.swift (7 testes).
// Tabela de mapeamentos do FASES.md (sliders 0...200, divisão inteira como em Java/Kotlin).
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { Mapping } from "../js/protocol.js";

describe("MappingTests", () => {
  const progresses = [0, 50, 100, 150, 200];

  test("tração MotorB: tabela", () => {
    assert.deepEqual(progresses.map(Mapping.drive), [-255, -127, 0, 127, 255]);
  });

  test("garfo MotorA: tabela", () => {
    assert.deepEqual(progresses.map(Mapping.lift), [-255, -127, 0, 127, 255]);
  });

  test("direção ServoB: tabela invertida", () => {
    assert.deepEqual(progresses.map(Mapping.steering), [180, 135, 90, 45, 0]);
  });

  test("inclinação ServoA: tabela", () => {
    assert.deepEqual(progresses.map(Mapping.tilt), [0, 45, 90, 135, 180]);
  });

  test("o centro dá valores neutros", () => {
    assert.equal(Mapping.center, 100);
    assert.equal(Mapping.drive(Mapping.center), 0);
    assert.equal(Mapping.lift(Mapping.center), 0);
    assert.equal(Mapping.steering(Mapping.center), 90);
  });

  test("divisão inteira trunca para zero (não arredonda nem faz floor)", () => {
    assert.equal(Mapping.drive(99), -2); // -2,55
    assert.equal(Mapping.drive(101), 2); //  2,55
    assert.equal(Mapping.drive(1), -252); // -252,45
    assert.equal(Mapping.drive(199), 252);
    assert.equal(Mapping.steering(1), 179); // 179,1
    assert.equal(Mapping.tilt(199), 179); // 179,1
  });

  test("posição fora do intervalo é limitada", () => {
    assert.equal(Mapping.drive(-40), -255);
    assert.equal(Mapping.lift(260), 255);
    assert.equal(Mapping.steering(-1), 180);
    assert.equal(Mapping.tilt(201), 180);
  });
});
