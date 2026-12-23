// Motor de envio: tradução de Sending/CommandSender.swift (o coração da segurança).
//
// - Por canal ganha o **último** valor (sem fila FIFO).
// - No máximo uma escrita por tique de 50 ms, com várias linhas, sem passar `transport.maxWriteLength`.
// - Sem nada enviado há ≥ 400 ms → `PING` (o watchdog do firmware corta aos 1000 ms).
// - O STOP passa à frente de tudo, sai logo e com resposta.
// - Depois de enviar `BUZZER`, não envia nada durante 1000 ms (nem PING), exceto o STOP:
//   o ESP32 fica bloqueado ~0,9 s e a fila dele (512 caracteres) transbordava.
//   Os valores continuam guardados e o último de cada canal sai no primeiro tique a seguir.
//
// Não tem temporizador próprio: quem o usa chama `tick()` (ver `ticker.js`) e os testes
// chamam-no à mão com um relógio falso. Tempos em **segundos**, como no Swift.
//
// Diferença da web: o STOP (`MotorA, 0` + `MotorB, 0` + `STOP`, 25 bytes) é partido em escritas
// de linhas inteiras que caibam em `maxWriteLength` (com 20 bytes: duas escritas seguidas, com resposta).
// O transporte põe-nas à frente de tudo (ver `ble.js`).

import {
  Command, channelCommand, channelRange, clamp, commandChannel, commandLine, byteLength,
} from "./protocol.js";

/**
 * Transporte: `{ canSend: boolean, maxWriteLength: number, write(text, withResponse) }`.
 * `now`: função que devolve o tempo em segundos (monotónico).
 */
export class CommandSender {
  static tickInterval = 0.05;
  static heartbeatInterval = 0.4;
  static buzzerPause = 1.0;
  /** Tolerância para erros de arredondamento nas contas de tempo (1 µs). */
  static #epsilon = 1e-6;
  /** Ordem das linhas numa escrita: tração e direção primeiro. */
  static #channelOrder = ["motorB", "servoB", "motorA", "servoA"];
  static #maxOneShots = 4;

  /** Chamado com os comandos de cada escrita (para o registo). */
  onSent = null;
  #isRunning = false;
  #transport;
  #now;
  #pending = new Map();
  #lastSent = new Map();
  #oneShots = [];
  #lastWriteTime;
  /** Até quando não se envia nada por causa da buzina (o STOP ignora isto). */
  #pausedUntil = -Infinity;

  constructor(transport, now) {
    this.#transport = transport;
    this.#now = now;
    this.#lastWriteTime = now();
  }

  get isRunning() {
    return this.#isRunning;
  }

  // MARK: Ciclo de vida

  /** Começa (ou recomeça) depois de ligar. Esquece o estado anterior. */
  start() {
    this.#pending.clear();
    this.#lastSent.clear();
    this.#oneShots = [];
    this.#lastWriteTime = this.#now();
    this.#pausedUntil = -Infinity;
    this.#isRunning = true;
  }

  /** Página escondida, Desligar ou telemóvel na vertical: STOP primeiro e depois deixa de enviar. */
  pause() {
    if (!this.#isRunning) return;
    this.emergencyStop();
    this.#isRunning = false;
  }

  /** Para sem enviar nada (a ligação já caiu). */
  halt() {
    this.#pending.clear();
    this.#oneShots = [];
    this.#isRunning = false;
  }

  // MARK: Entradas

  /** Novo valor de um canal. Só fica pendente se for diferente do último enviado. */
  set(channel, value) {
    if (!this.#isRunning) return;
    const clamped = clamp(value, channelRange[channel]);
    if (this.#lastSent.get(channel) === clamped) {
      this.#pending.delete(channel);
    } else {
      this.#pending.set(channel, clamped);
    }
  }

  /** Slider largado: o valor de repouso sai **sempre**, mesmo que pareça igual ao último enviado. */
  release(channel, value) {
    if (!this.#isRunning) return;
    this.#pending.set(channel, clamp(value, channelRange[channel]));
  }

  /** `BUZZER`, `STATUS`, `HELP` seguem no tique seguinte. `STOP` sai logo; canais passam por `set`. */
  send(command) {
    if (command.type === "stop") return this.emergencyStop();
    const channel = commandChannel(command);
    if (channel) return this.set(channel, command.value);
    if (!this.#isRunning || this.#oneShots.length >= CommandSender.#maxOneShots) return;
    this.#oneShots.push(command);
  }

  /** Limpa o pendente e envia logo `MotorA, 0`, `MotorB, 0`, `STOP`, com resposta. Não mexe na inclinação. */
  emergencyStop() {
    this.#pending.clear();
    this.#oneShots = [];
    const batch = [Command.motorA(0), Command.motorB(0), Command.stop];
    for (const chunk of packLines(batch.map(commandLine), this.#transport.maxWriteLength)) {
      this.#transport.write(chunk, true);
    }
    this.#lastSent.set("motorA", 0);
    this.#lastSent.set("motorB", 0);
    this.#lastWriteTime = this.#now();
    this.onSent?.(batch);
  }

  // MARK: Envio

  tick() {
    if (!this.#isRunning) return;
    this.#flush();
  }

  /** O transporte acabou uma escrita e pode enviar outra. */
  transportIsReady() {
    if (!this.#isRunning) return;
    this.#flush();
  }

  /** Quanto esperar até ao próximo tique: 50 ms, ou o que falta para passarem 50 ms da última escrita. */
  get nextTickDelay() {
    const remaining = this.#lastWriteTime + CommandSender.tickInterval - this.#now();
    return remaining > 0.001 ? remaining : CommandSender.tickInterval;
  }

  #flush() {
    const time = this.#now();
    const elapsed = time - this.#lastWriteTime;
    const epsilon = CommandSender.#epsilon;
    if (elapsed + epsilon < CommandSender.tickInterval) return;
    if (time + epsilon < this.#pausedUntil) return;
    if (!this.#transport.canSend) return;

    const budget = this.#transport.maxWriteLength;
    let bytes = 0;
    let batch = [];

    let oneShotsTaken = 0;
    for (const command of this.#oneShots) {
      const size = byteLength(commandLine(command));
      if (bytes + size > budget) break;
      batch.push(command);
      bytes += size;
      oneShotsTaken += 1;
    }

    const channelsTaken = [];
    if (oneShotsTaken === this.#oneShots.length) {
      for (const channel of CommandSender.#channelOrder) {
        if (!this.#pending.has(channel)) continue;
        const command = channelCommand(channel, this.#pending.get(channel));
        const size = byteLength(commandLine(command));
        if (bytes + size > budget) break;
        batch.push(command);
        bytes += size;
        channelsTaken.push(channel);
      }
    }

    if (batch.length === 0 && elapsed + epsilon >= CommandSender.heartbeatInterval) {
      batch = [Command.ping];
    }
    if (batch.length === 0) return;

    this.#transport.write(batch.map(commandLine).join(""), false);
    this.#lastWriteTime = time;
    if (batch.some((c) => c.type === "buzzer")) {
      this.#pausedUntil = time + CommandSender.buzzerPause;
    }
    this.#oneShots.splice(0, oneShotsTaken);
    for (const channel of channelsTaken) {
      this.#lastSent.set(channel, this.#pending.get(channel));
      this.#pending.delete(channel);
    }
    this.onSent?.(batch);
  }
}

/** Junta linhas inteiras em escritas de no máximo `maxBytes` (uma linha nunca é partida). */
export function packLines(lines, maxBytes) {
  const chunks = [];
  let current = "";
  for (const line of lines) {
    if (current && byteLength(current + line) > maxBytes) {
      chunks.push(current);
      current = "";
    }
    current += line;
  }
  if (current) chunks.push(current);
  return chunks;
}
