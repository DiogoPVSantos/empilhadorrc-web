// Protocolo do empilhador: comandos, mapeamentos e leitor de respostas.
// Tradução de Protocol/Command.swift, Protocol/Mapping.swift e Protocol/ResponseParser.swift.
// Sem DOM nem Bluetooth: testável no Node.

// MARK: Canais e comandos

/** Canais com valor contínuo: a chave do "ganha o último valor". */
export const Channel = Object.freeze({
  motorA: "motorA", // garfo sobe/desce
  motorB: "motorB", // tração
  servoA: "servoA", // inclinação do garfo
  servoB: "servoB", // direção
});

export const CHANNELS = Object.freeze([Channel.motorA, Channel.motorB, Channel.servoA, Channel.servoB]);

/** Intervalo aceite pelo firmware (fora dele responde `ERROR: ... range is ...`). */
export const channelRange = Object.freeze({
  motorA: Object.freeze([-255, 255]),
  motorB: Object.freeze([-255, 255]),
  servoA: Object.freeze([0, 180]),
  servoB: Object.freeze([0, 180]),
});

/** Limita `value` a `[lower, upper]`. */
export function clamp(value, [lower, upper]) {
  return Math.min(Math.max(value, lower), upper);
}

/** Comandos que o firmware entende (ver `ProcessCommand` no `.ino`). Objetos simples `{ type, value? }`. */
export const Command = Object.freeze({
  motorA: (value) => ({ type: "motorA", value }),
  motorB: (value) => ({ type: "motorB", value }),
  servoA: (value) => ({ type: "servoA", value }),
  servoB: (value) => ({ type: "servoB", value }),
  buzzer: Object.freeze({ type: "buzzer" }),
  stop: Object.freeze({ type: "stop" }),
  status: Object.freeze({ type: "status" }),
  help: Object.freeze({ type: "help" }),
  ping: Object.freeze({ type: "ping" }),
});

/** Comando de um canal com um valor. */
export function channelCommand(channel, value) {
  return Command[channel](value);
}

/** Canal do comando, ou `null` para BUZZER, STOP, STATUS, HELP e PING. */
export function commandChannel(command) {
  return CHANNELS.includes(command.type) ? command.type : null;
}

const NAMES = Object.freeze({
  motorA: "MotorA", motorB: "MotorB", servoA: "ServoA", servoB: "ServoB",
  buzzer: "BUZZER", stop: "STOP", status: "STATUS", help: "HELP", ping: "PING",
});

/** A linha sem o `\n` final (para o registo). Ex.: `MotorB, -127`. */
export function commandText(command) {
  const channel = commandChannel(command);
  if (channel) return `${NAMES[channel]}, ${clamp(command.value, channelRange[channel])}`;
  return NAMES[command.type];
}

/** Linha pronta a enviar, terminada em `\n`, com o valor já limitado ao intervalo do canal. */
export function commandLine(command) {
  return commandText(command) + "\n";
}

/** Dois comandos são iguais? (mesmo tipo e, nos canais, mesmo valor) */
export function sameCommand(a, b) {
  return a.type === b.type && a.value === b.value;
}

// MARK: Mapeamentos

/**
 * Converte a posição de um slider (0...200, centro 100) no valor a enviar.
 * Divisão inteira com truncagem para zero (`Math.trunc`), como em Java/Kotlin (app Android).
 */
export const Mapping = Object.freeze({
  range: Object.freeze([0, 200]),
  center: 100,

  /** Tração `MotorB`: `(p - 100) * 255 / 100`. */
  drive: (progress) => motor(progress),
  /** Garfo `MotorA`: `(p - 100) * 255 / 100`. */
  lift: (progress) => motor(progress),
  /** Direção `ServoB` (invertida): `(200 - p) * 180 / 200`. */
  steering: (progress) => Math.trunc(((200 - clamp(progress, [0, 200])) * 180) / 200),
  /** Inclinação `ServoA`: `p * 180 / 200`. */
  tilt: (progress) => Math.trunc((clamp(progress, [0, 200]) * 180) / 200),
});

function motor(progress) {
  return Math.trunc(((clamp(progress, [0, 200]) - 100) * 255) / 100);
}

// MARK: Leitor de respostas

export const MessageKind = Object.freeze({
  ok: "ok",           // "OK: ..."
  error: "error",     // "ERROR: ..."
  warning: "warning", // "WARNING: ..."
  info: "info",       // tudo o resto (linhas do STATUS e do HELP)
});

export const Framing = Object.freeze({
  perNotification: "perNotification",
  newlineDelimited: "newlineDelimited",
});

export function classify(text) {
  const upper = text.toUpperCase();
  if (upper.startsWith("OK:")) return MessageKind.ok;
  if (upper.startsWith("ERROR:")) return MessageKind.error;
  if (upper.startsWith("WARNING:")) return MessageKind.warning;
  return MessageKind.info;
}

/**
 * Transforma as notificações do TX (ESP32 → página) em linhas classificadas `{ kind, text }`.
 *
 * O firmware envia **uma mensagem por notificação e sem `\n`**, por isso, por omissão,
 * o fim de cada notificação também termina a linha (`perNotification`).
 * `newlineDelimited` só termina linhas em `\n` e junta partes de notificações diferentes.
 * Os bytes ficam em bruto até a linha estar completa (não parte UTF-8 a meio).
 * Bytes inválidos viram `�` e nunca rebentam.
 */
export class ResponseParser {
  /** Linha maior do que isto é entregue cortada e o resto é ignorado até ao próximo `\n`. */
  static maxLineBytes = 512;

  #pending = [];
  #skippingOverflow = false;
  #decoder = new TextDecoder("utf-8", { fatal: false });

  constructor(framing = Framing.perNotification) {
    this.framing = framing;
  }

  /** `bytes`: Uint8Array, ArrayBuffer, DataView ou string. */
  feed(bytes) {
    const data = toBytes(bytes);
    const lines = [];
    for (const byte of data) {
      if (byte === 0x0a) {
        this.#flush(lines);
        this.#skippingOverflow = false;
      } else if (byte !== 0x00 && !this.#skippingOverflow) {
        this.#pending.push(byte);
        if (this.#pending.length >= ResponseParser.maxLineBytes) {
          this.#flush(lines);
          this.#skippingOverflow = true;
        }
      }
    }
    if (this.framing === Framing.perNotification) {
      this.#flush(lines);
      this.#skippingOverflow = false;
    }
    return lines;
  }

  /** Esquece uma linha incompleta (por exemplo, ao desligar). */
  reset() {
    this.#pending = [];
    this.#skippingOverflow = false;
  }

  #flush(lines) {
    const text = this.#decoder.decode(Uint8Array.from(this.#pending)).trim();
    this.#pending = [];
    if (text) lines.push({ kind: classify(text), text });
  }
}

const encoder = new TextEncoder();

function toBytes(value) {
  if (typeof value === "string") return encoder.encode(value);
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  return new Uint8Array(value);
}

/** Tamanho em bytes (UTF-8). */
export function byteLength(text) {
  return encoder.encode(text).length;
}
