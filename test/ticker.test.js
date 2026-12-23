import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { Ticker } from "../js/ticker.js";
import { FakeTimers } from "./fakes.js";

describe("Ticker", () => {
  test("reagenda-se com o atraso que o tique devolve", () => {
    const timers = new FakeTimers();
    const ticker = new Ticker(timers);
    const at = [];
    const delays = [0.05, 0.03, 0.05];
    ticker.start(0.05, () => { at.push(timers.now); return delays.shift() ?? 0.05; });
    timers.advance(200);
    assert.deepEqual(at, [50, 100, 130, 180]);
    assert.ok(ticker.isRunning);
  });

  test("stop cancela o próximo tique", () => {
    const timers = new FakeTimers();
    const ticker = new Ticker(timers);
    let count = 0;
    ticker.start(0.05, () => { count++; return 0.05; });
    timers.advance(120);
    ticker.stop();
    timers.advance(500);
    assert.equal(count, 2);
    assert.equal(ticker.isRunning, false);
    assert.equal(timers.count, 0);
  });
});
