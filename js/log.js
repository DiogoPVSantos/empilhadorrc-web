// Registo da consola: tradução de Protocol/LogEntry.swift e Protocol/MessageLog.swift.

import { commandText, Command } from "./protocol.js";

export const Direction = Object.freeze({ tx: "tx", rx: "rx", local: "local" });

let nextId = 1;

/** Uma linha da consola: `{ id, date, direction, text, kind }`. */
export const LogEntry = Object.freeze({
  /** Comando enviado (sem o `\n`). Os TX ficam como `info`. */
  sent: (command, date = new Date()) => entry(date, Direction.tx, commandText(command), "info"),
  /** Linha recebida do leitor de respostas (`{ kind, text }`). */
  received: (line, date = new Date()) => entry(date, Direction.rx, line.text, line.kind),
  /** Acontecimento da própria página (ligação, erros de Bluetooth). */
  event: (text, kind = "info", date = new Date()) => entry(date, Direction.local, text, kind),
});

function entry(date, direction, text, kind) {
  return Object.freeze({ id: nextId++, date, direction, text, kind });
}

/** `›` enviado, `‹` recebido, `•` acontecimento da página. */
export function directionSymbol(direction) {
  return { tx: "›", rx: "‹", local: "•" }[direction] ?? "•";
}

const CHANNEL_NAMES = ["MotorA", "MotorB", "ServoA", "ServoB"];
const PING_TEXT = commandText(Command.ping);

/**
 * Guarda só as entradas mais recentes. Duas vistas:
 * - **tudo** (`showAll: true`), para depuração;
 * - **legível**: sem `PING` / `OK: PING`, e com as linhas repetidas de cada canal
 *   (`MotorB, …` enviado e `OK: MotorB = …` recebido) juntas numa só, a mais recente.
 *   Só se juntam linhas seguidas de canais: qualquer outra mensagem corta.
 */
export class MessageLog {
  #entries = [];
  #readable = [];

  constructor(capacity = 500) {
    this.capacity = capacity;
  }

  get entries() {
    return this.#entries;
  }

  visibleEntries(showAll) {
    return showAll ? this.#entries : this.#readable;
  }

  append(item) {
    this.#entries = appendCapped(this.#entries, item, this.capacity);
    if (isPing(item)) return;
    const key = mergeKey(item);
    if (key) {
      for (let i = this.#readable.length - 1; i >= 0; i--) {
        const otherKey = mergeKey(this.#readable[i]);
        if (!otherKey) break;
        if (otherKey === key) {
          this.#readable = this.#readable.slice();
          this.#readable[i] = item;
          return;
        }
      }
    }
    this.#readable = appendCapped(this.#readable, item, this.capacity);
  }

  clear() {
    this.#entries = [];
    this.#readable = [];
  }

  /** Texto para copiar: `15:04:05.120 › STATUS`. */
  static plainText(entries) {
    return entries.map((e) => `${formatTime(e.date)} ${directionSymbol(e.direction)} ${e.text}`).join("\n");
  }
}

function appendCapped(list, item, capacity) {
  const next = list.concat(item);
  return next.length > capacity ? next.slice(next.length - capacity) : next;
}

function isPing(item) {
  if (item.direction === Direction.tx) return item.text === PING_TEXT;
  if (item.direction === Direction.rx) return item.text === "OK: PING";
  return false;
}

/** "tx:MotorB" para `MotorB, 120`; "rx:MotorB" para `OK: MotorB = 120`; null para o resto. */
function mergeKey(item) {
  for (const name of CHANNEL_NAMES) {
    if (item.direction === Direction.tx && item.text.startsWith(name + ",")) return "tx:" + name;
    if (item.direction === Direction.rx && item.text.startsWith("OK: " + name + " =")) return "rx:" + name;
  }
  return null;
}

/** `HH:mm:ss.SSS` na hora local. */
export function formatTime(date) {
  const pad = (n, w = 2) => String(n).padStart(w, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`;
}
