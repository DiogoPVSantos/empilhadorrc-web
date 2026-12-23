// Temporizador do motor de envio: tradução de Sending/Ticker.swift.
// Em vez de repetir a intervalos fixos (setInterval), reagenda-se a cada tique com o atraso
// que o `CommandSender` pede (`setTimeout`), para nunca escrever a menos de 50 ms da escrita anterior.

export class Ticker {
  #timer = null;
  #setTimeout;
  #clearTimeout;

  constructor({ setTimeout: set = (fn, ms) => globalThis.setTimeout(fn, ms), clearTimeout: clear = (id) => globalThis.clearTimeout(id) } = {}) {
    this.#setTimeout = set;
    this.#clearTimeout = clear;
  }

  get isRunning() {
    return this.#timer !== null;
  }

  /** `tick` faz o trabalho e devolve quanto esperar (segundos) até ao próximo tique. */
  start(firstDelay, tick) {
    this.stop();
    const run = () => {
      this.#timer = this.#setTimeout(run, Math.max(tick(), 0) * 1000);
    };
    this.#timer = this.#setTimeout(run, firstDelay * 1000);
  }

  stop() {
    if (this.#timer !== null) this.#clearTimeout(this.#timer);
    this.#timer = null;
  }
}

/** Relógio monotónico em segundos (o mesmo para o `CommandSender` e para o temporizador). */
export function monotonicNow() {
  return globalThis.performance.now() / 1000;
}
