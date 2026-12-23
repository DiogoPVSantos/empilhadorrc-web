// Próprio da web: foto decorativa num círculo, no espaço livre entre os faders.
import { test } from "node:test";
import assert from "node:assert/strict";
import { photoCircle, PHOTO_MARGIN, PHOTO_MAX, PHOTO_MIN } from "../js/photo.js";

// Medidas reais do layout (modo demo): fim da coluna do Garfo, início da Direção, área dos faders, STOP.
const SE = { left: 276, right: 399, top: 84, bottom: 359, stopBottom: 76 };
const PRO_MAX = { left: 387.3, right: 529.7, top: 84, bottom: 414, stopBottom: 76 };

const gaps = (space, c) => ({
  left: c.x - space.left,
  right: space.right - (c.x + c.size),
  stop: c.y - space.stopBottom,
});

test("centrada no espaço livre, na horizontal e na vertical", () => {
  for (const space of [SE, PRO_MAX]) {
    const c = photoCircle(space);
    assert.ok(Math.abs(c.x + c.size / 2 - (space.left + space.right) / 2) < 1e-9);
    assert.ok(Math.abs(c.y + c.size / 2 - (space.top + space.bottom) / 2) < 1e-9);
  }
});

test("o maior que cabe, com pelo menos 16 de folga para os faders e para o STOP", () => {
  const se = photoCircle(SE);
  assert.equal(se.size, 91); // 123 − 2 × 16
  const pro = photoCircle(PRO_MAX);
  assert.equal(pro.size, 110); // floor(142,4 − 32)
  for (const [space, c] of [[SE, se], [PRO_MAX, pro]]) {
    const g = gaps(space, c);
    assert.ok(g.left >= PHOTO_MARGIN && g.right >= PHOTO_MARGIN && g.stop >= PHOTO_MARGIN, JSON.stringify(g));
  }
});

test("no máximo 180", () => {
  const c = photoCircle({ left: 0, right: 1000, top: 100, bottom: 900, stopBottom: 76 });
  assert.equal(c.size, PHOTO_MAX);
});

test("se couber menos de 80, esconde-se", () => {
  assert.equal(photoCircle({ ...SE, right: SE.left + 2 * PHOTO_MARGIN + 79.9 }), null);
  assert.equal(photoCircle({ ...SE, right: SE.left + 2 * PHOTO_MARGIN + PHOTO_MIN }).size, PHOTO_MIN);
  assert.equal(photoCircle({ ...SE, right: SE.left }), null); // sem espaço nenhum
});

test("o STOP também limita: o topo do círculo fica a 16 do STOP", () => {
  // Área baixa, logo abaixo do STOP: o centro está a 60 do STOP → diâmetro 2 × (60 − 16) = 88.
  const space = { left: 0, right: 400, top: 80, bottom: 192, stopBottom: 76 };
  const c = photoCircle(space);
  assert.equal(c.size, 88);
  assert.ok(c.y - space.stopBottom >= PHOTO_MARGIN);
});
