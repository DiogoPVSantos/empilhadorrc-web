// Os quatro faders: tradução de Protocol/Control.swift, Sending/ControlPanel.swift e UI/SliderGeometry.swift.

import { Mapping, clamp } from "./protocol.js";

const RANGE = Mapping.range;

/** Os quatro sliders do comando, com o canal e a fórmula de cada um. */
export const Control = Object.freeze({
  drive: def("drive", "motorB", true, Mapping.drive, "AVANÇAR / RECUAR", "Avançar e recuar", "motor", "AVANÇAR/RECUAR"),
  lift: def("lift", "motorA", true, Mapping.lift, "GARFO", "Subir e descer o garfo", "motor"),
  steering: def("steering", "servoB", true, Mapping.steering, "DIREÇÃO", "Esquerda e Direita", "servo"),
  tilt: def("tilt", "servoA", false, Mapping.tilt, "INCLINAÇÃO", "Inclinar o garfo", "servo"),
});

export const CONTROLS = Object.freeze([Control.drive, Control.lift, Control.steering, Control.tilt]);

function def(id, channel, returnsToCenter, map, consoleTitle, title, labelKind, shortTitle = consoleTitle) {
  return Object.freeze({
    id,
    channel,
    /** Título para ecrãs pequenos (iPhone SE), onde o normal quase toca no do fader ao lado. */
    shortTitle,
    /** Ao largar volta a 100? A inclinação fica onde está. */
    returnsToCenter,
    consoleTitle,
    title,
    value: (progress) => map(progress),
    /** Valor pequeno para depuração: `+127`, `−127`, `0`, `90°`. */
    label(progress) {
      const value = map(progress);
      if (labelKind === "servo") return `${value}°`;
      if (value > 0) return `+${value}`;
      if (value < 0) return `−${-value}`;
      return "0";
    },
  });
}

/** Pontos do fader onde se dá feedback: ao chegar/passar pelo centro e ao chegar a um extremo. */
export const SliderDetent = Object.freeze({
  center: "center",
  end: "end",
  crossed(old, value) {
    if (old === value) return [];
    const center = Mapping.center;
    const detents = [];
    if ((old < center && value >= center) || (old > center && value <= center)) detents.push("center");
    if (value === RANGE[0] || value === RANGE[1]) detents.push("end");
    return detents;
  },
});

/**
 * Posição dos quatro sliders (0...200) e o que cada gesto envia.
 * A interface só chama `change` e `release`; o resto (mapeamento, "ganha o último valor") é daqui para baixo.
 */
export class ControlPanel {
  #positions = new Map(CONTROLS.map((c) => [c.id, Mapping.center]));
  #generations = new Map();
  #sender;
  /** Chamado com o controlo que mudou (para a interface se atualizar). */
  onChange = null;

  constructor(sender) {
    this.#sender = sender;
  }

  /** Muda quando algo de fora do dedo recentra o slider (STOP, página escondida, sem ligação). */
  generation(control) {
    return this.#generations.get(control.id) ?? 0;
  }

  /** Tração ou garfo fora do centro (para pedir confirmação antes de desligar). */
  get motorsMoving() {
    return this.progress(Control.drive) !== Mapping.center || this.progress(Control.lift) !== Mapping.center;
  }

  progress(control) {
    return this.#positions.get(control.id) ?? Mapping.center;
  }

  /** O dedo mexeu o slider. */
  change(control, progress) {
    const p = clamp(progress, RANGE);
    this.#positions.set(control.id, p);
    this.#sender.set(control.channel, control.value(p));
    this.onChange?.(control);
  }

  /** O dedo largou o slider. Os que têm mola voltam a 100 e o valor de repouso sai sempre. */
  release(control) {
    if (!control.returnsToCenter) return;
    this.#positions.set(control.id, Mapping.center);
    this.#sender.release(control.channel, control.value(Mapping.center));
    this.onChange?.(control);
  }

  /** Depois de um STOP: tração e garfo voltam a 100 (o STOP já pôs os motores a 0). Não envia nada. */
  motorsStopped() {
    this.#recenter(Control.drive);
    this.#recenter(Control.lift);
  }

  /** Sem ligação: todos os sliders com mola voltam a 100. A inclinação fica. Não envia nada. */
  resetSprings() {
    for (const control of CONTROLS) if (control.returnsToCenter) this.#recenter(control);
  }

  #recenter(control) {
    this.#positions.set(control.id, Mapping.center);
    this.#generations.set(control.id, this.generation(control) + 1);
    this.onChange?.(control);
  }
}

// MARK: Geometria

/** Movimento do dedo ao longo do fader (positivo = para o máximo). Vertical: para cima é positivo. */
export function along(dx, dy, vertical) {
  return vertical ? -dy : dx;
}

/** Comprimento em que o centro do cap anda (do valor 0 ao 200). */
export function usableLength(length, capLength) {
  return Math.max(length - capLength, 1);
}

/**
 * Arrasto **relativo**: o valor só muda com o movimento do dedo desde o início do toque.
 * Tocar no topo da tração sem mexer não muda nada. Se algo de fora mudar o fader a meio do toque,
 * a `generation` muda e o arrasto recomeça a partir do novo valor.
 */
export class RelativeDrag {
  #startProgress;
  #startAlong = 0;
  #generation;

  constructor(progress, generation) {
    this.#startProgress = progress;
    this.#generation = generation;
  }

  update(alongValue, generation, currentValue, usable) {
    if (generation !== this.#generation) {
      this.#generation = generation;
      this.#startProgress = currentValue;
      this.#startAlong = alongValue;
    }
    const delta = ((alongValue - this.#startAlong) / Math.max(usable, 1)) * 200;
    return clamp(this.#startProgress + roundHalfAway(delta), RANGE);
  }
}

/** Arredonda como o `.rounded()` do Swift (metades para longe do zero). */
function roundHalfAway(x) {
  return Math.sign(x) * Math.round(Math.abs(x));
}
