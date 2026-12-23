// Relógio e transporte falsos, como em Tests/Fakes.swift.

/** Relógio controlado pelos testes (segundos). */
export class FakeClock {
  now = 0;
  advance(ms) {
    this.now += ms / 1000;
  }
}

/** Transporte falso: grava cada escrita com a hora do relógio falso. */
export class FakeTransport {
  canSend = true;
  maxWriteLength = 182;
  writes = [];

  constructor(clock) {
    this.clock = clock;
  }

  write(text, withResponse) {
    this.writes.push({ text, withResponse, time: this.clock.now });
  }

  get texts() {
    return this.writes.map((w) => w.text);
  }
}

/** Igualdade de números com tolerância. */
export function close(actual, expected, accuracy = 1e-9) {
  return Math.abs(actual - expected) <= accuracy;
}

/** Temporizadores falsos: `advance(ms)` corre, por ordem, o que estiver agendado até lá. */
export class FakeTimers {
  now = 0; // ms
  #next = 1;
  #pending = new Map();

  setTimeout = (fn, ms = 0) => {
    const id = this.#next++;
    this.#pending.set(id, { fn, at: this.now + Math.max(ms, 0) });
    return id;
  };

  clearTimeout = (id) => {
    this.#pending.delete(id);
  };

  advance(ms) {
    const end = this.now + ms;
    for (;;) {
      let nextId = null;
      let next = null;
      for (const [id, t] of this.#pending) {
        if (t.at <= end && (next === null || t.at < next.at || (t.at === next.at && id < nextId))) {
          next = t;
          nextId = id;
        }
      }
      if (!next) break;
      this.#pending.delete(nextId);
      this.now = next.at;
      next.fn();
    }
    this.now = end;
  }

  get count() {
    return this.#pending.size;
  }
}

/** Espera que as promessas pendentes avancem (microtarefas). */
export async function settle(times = 10) {
  for (let i = 0; i < times; i++) await Promise.resolve();
}

/**
 * GATT falso para o BleLink: um "navigator.bluetooth" com um empilhador.
 * As escritas ficam em `writes` e só acabam quando o teste chama `finishWrite()`
 * (para testar "uma escrita de cada vez").
 */
export class FakeBluetooth {
  writes = [];
  #resolvers = [];
  cancelChooser = false;
  hasWithoutResponse = true;
  notificationsFail = false;

  constructor() {
    const self = this;
    const listeners = {};
    this.txListeners = [];
    this.rx = {
      properties: { write: true, writeWithoutResponse: true },
      writeValueWithResponse: (data) => self.#write(data, true),
      writeValue: (data) => self.#write(data, true),
    };
    this.tx = {
      addEventListener: (_type, fn) => this.txListeners.push(fn),
      removeEventListener: (_type, fn) => { this.txListeners = this.txListeners.filter((f) => f !== fn); },
      startNotifications: async () => {
        if (self.notificationsFail) throw new Error("sem notificações");
      },
    };
    this.device = {
      name: "EmpilhadorRC",
      gatt: {
        connected: false,
        connect: async () => { this.device.gatt.connected = true; return this.server; },
        disconnect: () => {
          if (!this.device.gatt.connected) return;
          this.device.gatt.connected = false;
          (listeners.gattserverdisconnected ?? []).forEach((fn) => fn());
        },
      },
      addEventListener: (type, fn) => { (listeners[type] ??= []).push(fn); },
      removeEventListener: (type, fn) => { listeners[type] = (listeners[type] ?? []).filter((f) => f !== fn); },
    };
    this.server = {
      getPrimaryService: async () => ({
        getCharacteristic: async (uuid) => (uuid.startsWith("6e400002") ? this.rx : this.tx),
      }),
    };
    this.listeners = listeners;
  }

  requestDevice(options) {
    this.lastOptions = options;
    if (this.hasWithoutResponse) {
      this.rx.writeValueWithoutResponse = (data) => this.#write(data, false);
    } else {
      delete this.rx.writeValueWithoutResponse;
    }
    if (this.cancelChooser) {
      const error = new Error("User cancelled the requestDevice() chooser.");
      error.name = "NotFoundError";
      return Promise.reject(error);
    }
    return Promise.resolve(this.device);
  }

  #write(data, withResponse) {
    this.writes.push({ text: new TextDecoder().decode(data), withResponse });
    return new Promise((resolve) => this.#resolvers.push(resolve));
  }

  /** Acaba a escrita mais antiga em curso. */
  finishWrite() {
    this.#resolvers.shift()?.();
  }

  /** O empilhador envia uma notificação. */
  notify(text) {
    const bytes = new TextEncoder().encode(text);
    const event = { target: { value: new DataView(bytes.buffer) } };
    this.txListeners.forEach((fn) => fn(event));
  }

  /** O empilhador desliga-se (ou sai de alcance). */
  dropConnection() {
    this.device.gatt.connected = false;
    (this.listeners.gattserverdisconnected ?? []).forEach((fn) => fn());
  }

  get texts() {
    return this.writes.map((w) => w.text);
  }
}
