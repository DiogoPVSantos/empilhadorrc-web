// Modo demo (`?demo=1`): tradução de BLE/FakeFirmware.swift e BLE/DemoLink.swift.
// Finge a ligação e responde como o ESP32: uma notificação por resposta, e o BUZZER atrasa ~0,9 s
// tudo o que vem a seguir. Serve para ver e experimentar a interface sem empilhador.

import { ConnectionState, MAX_WRITE_LENGTH, canConnect, canDisconnect, isConnected } from "./connection.js";

/** Empilhador simulado: interpreta as linhas como o `ProcessCommand` do `.ino`. */
export class FakeFirmware {
  motorA = 0;
  motorB = 0;
  servoA = 90;
  servoB = 90;
  watchdogArmed = false;
  /** Desvio do trimmer da direção (−20...20 no ESP32). No demo fica a 0. */
  directionMiddlePoint = 0;

  handle(raw) {
    let command = raw.trim().replaceAll(",", " ");
    while (command.includes("  ")) command = command.replaceAll("  ", " ");
    command = command.trim().toUpperCase();
    if (!command) return [];

    const space = command.indexOf(" ");
    const name = space >= 0 ? command.slice(0, space) : command;
    const argument = space >= 0 ? command.slice(space + 1).trim() : "";

    switch (name) {
      case "PING":
        if (argument) return ["ERROR: PING takes no argument."];
        this.watchdogArmed = true;
        return ["OK: PING"];
      case "STOP":
        if (argument) return ["ERROR: STOP takes no argument."];
        this.motorA = 0;
        this.motorB = 0;
        this.watchdogArmed = true;
        return ["OK: Motors stopped."];
      case "STATUS":
        if (argument) return ["ERROR: STATUS takes no argument."];
        this.watchdogArmed = true;
        return [`MotorA: ${this.motorA}`, `MotorB: ${this.motorB}`, `ServoA: ${this.servoA}`,
          `ServoB: ${this.servoB}`, "BLE Connected: YES", `Watchdog: ${this.watchdogArmed ? "ARMED" : "NOT ARMED"}`];
      case "HELP":
        if (argument) return ["ERROR: HELP takes no argument."];
        this.watchdogArmed = true;
        return ["===== EMPILHADOR RC =====", "MotorA, -255..255", "MotorB, -255..255", "ServoA, 0..180",
          "ServoB, 0..180", "BUZZER", "STOP", "STATUS", "HELP", "========================="];
      case "MOTORA":
      case "MOTORB": {
        const label = name === "MOTORA" ? "MotorA" : "MotorB";
        const speed = parseInteger(argument);
        if (speed === null) return [`ERROR: ${label} requires an integer.`];
        if (speed < -255 || speed > 255) return [`ERROR: ${label} range is -255..255.`];
        if (name === "MOTORA") this.motorA = speed;
        else this.motorB = speed;
        this.watchdogArmed = true;
        return [`OK: ${label} = ${speed}`];
      }
      case "SERVOA":
      case "SERVOB": {
        const label = name === "SERVOA" ? "ServoA" : "ServoB";
        const angle = parseInteger(argument);
        if (angle === null) return [`ERROR: ${label} requires an integer.`];
        if (angle < 0 || angle > 180) return [`ERROR: ${label} range is 0..180.`];
        const mapped = name === "SERVOA"
          ? arduinoMap(angle, 0, 180, 80, 110)
          : arduinoMap(angle, 0, 180, 60 + this.directionMiddlePoint, 120 + this.directionMiddlePoint);
        if (name === "SERVOA") this.servoA = mapped;
        else this.servoB = mapped;
        this.watchdogArmed = true;
        return [`OK: ${label} = ${mapped}`];
      }
      case "BUZZER":
        this.watchdogArmed = true;
        return ["OK: Buzzer"];
      default:
        return ["ERROR: Unknown command."];
    }
  }
}

function parseInteger(text) {
  return /^[+-]?\d+$/.test(text) ? Number.parseInt(text, 10) : null;
}

/** `map()` do Arduino (divisão inteira, trunca para zero). */
export function arduinoMap(x, inMin, inMax, outMin, outMax) {
  return Math.trunc(((x - inMin) * (outMax - outMin)) / (inMax - inMin)) + outMin;
}

/** Ligação falsa com a mesma interface do `BleLink`. */
export class DemoLink {
  onReceive = null;
  onLog = null;
  onStateChange = null;
  onReadyToSend = null;
  maxWriteLength = MAX_WRITE_LENGTH;
  writeMethod = "withoutResponse";

  #state = ConnectionState.idle;
  #firmware = new FakeFirmware();
  #busyUntil = 0;
  #now;
  #setTimeout;
  #encoder = new TextEncoder();

  constructor({ now = () => globalThis.performance.now() / 1000, setTimeout: set = (fn, ms) => globalThis.setTimeout(fn, ms) } = {}) {
    this.#now = now;
    this.#setTimeout = set;
  }

  get state() {
    return this.#state;
  }

  get canSend() {
    return isConnected(this.#state);
  }

  connect() {
    if (!canConnect(this.#state)) return;
    this.#setState(ConnectionState.scanning);
    this.onLog?.("A procurar o empilhador… (modo demo)", "info");
    this.#after(0.8, () => {
      if (this.#state.kind !== "scanning") return;
      this.#setState(ConnectionState.connecting);
      this.#after(0.3, () => {
        if (this.#state.kind !== "connecting") return;
        this.#setState(ConnectionState.connected);
        this.onLog?.("Ligado ao EmpilhadorRC (modo demo).", "ok");
      });
    });
  }

  disconnect() {
    if (!canDisconnect(this.#state) && this.#state.kind !== "scanning") return;
    this.#setState(ConnectionState.disconnected(null));
    this.onLog?.("Desligado.", "info");
  }

  write(text, _withResponse) {
    if (!isConnected(this.#state)) return;
    const now = this.#now();
    for (const line of text.split("\n").filter((l) => l.length > 0)) {
      let time = Math.max(now, this.#busyUntil) + 0.02;
      if (line.trim().toUpperCase() === "BUZZER") {
        time += 0.9;
        this.#busyUntil = time;
      }
      for (const response of this.#firmware.handle(line)) {
        this.#after(time - now, () => {
          if (isConnected(this.#state)) this.onReceive?.(this.#encoder.encode(response));
        });
        time += 0.005;
      }
    }
  }

  #setState(state) {
    this.#state = state;
    this.onStateChange?.(state);
  }

  #after(seconds, work) {
    this.#setTimeout(work, Math.max(seconds, 0) * 1000);
  }
}
