// Foto decorativa num círculo, no espaço livre entre o Garfo e a Direção/Inclinação (próprio da
// web). Só ocupa o espaço que já está livre: nunca mexe nos faders nem no topo.

export const PHOTO_MARGIN = 16; // folga mínima para os faders e para o STOP
export const PHOTO_MAX = 180;
export const PHOTO_MIN = 80; // abaixo disto, a foto esconde-se

/**
 * Círculo da foto, em coordenadas do ecrã, ou null se não couber.
 * @param space `left` (fim da coluna do Garfo), `right` (início da Direção/Inclinação),
 *              `top` e `bottom` (área dos faders) e `stopBottom` (fundo do STOP).
 * @returns `{ x, y, size }`: canto superior esquerdo e diâmetro (com o contorno).
 */
export function photoCircle({ left, right, top, bottom, stopBottom }, {
  margin = PHOTO_MARGIN, max = PHOTO_MAX, min = PHOTO_MIN,
} = {}) {
  const cx = (left + right) / 2;
  const cy = (top + bottom) / 2;
  const size = Math.floor(Math.min(
    max,
    right - left - 2 * margin, // folga para os faders dos dois lados
    bottom - top, // dentro da área dos faders
    2 * (cy - (stopBottom + margin)), // o topo do círculo fica a ≥ 16 do STOP
  ));
  if (!(size >= min)) return null;
  return { x: cx - size / 2, y: cy - size / 2, size };
}
