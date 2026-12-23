// Transporte Web Bluetooth (Nordic UART). Faz o papel do BLE/BLEManager.swift.
//
// Cuidados da web (FASES-WEB.md):
// - `connect()` só funciona dentro de um toque: chamar diretamente no handler do botão.
// - **Uma escrita de cada vez** (senão: "GATT operation already in progress"). `canSend` só é
//   verdadeiro sem escrita em curso; quando uma acaba, chama `onReadyToSend` (como o `peripheralIsReady`).
// - Escritas sem resposta com `writeValueWithoutResponse`, se existir; se não, `writeValue`.
// - O STOP (escritas com resposta) passa à frente de tudo o que ainda não saiu.
// - Ao desligar, espera até 500 ms que o STOP saia antes de cortar (como a app nativa).
// - Desligar do outro lado: evento `gattserverdisconnected`.
//
// `bluetooth` e os temporizadores são injetáveis, para testar no Node com um GATT falso.

import {
  ConnectionState, DEVICE_NAME, MAX_WRITE_LENGTH, NUS, canConnect, canDisconnect, isConnected,
} from "./connection.js";

const CONNECT_TIMEOUT_MS = 10_000;
const DRAIN_TIMEOUT_MS = 500;

export class BleLink {
  onReceive = null; // (Uint8Array) => void
  onLog = null; // (text, kind) => void
  onStateChange = null; // (state) => void
  onReadyToSend = null; // () => void

  #bluetooth;
  #setTimeout;
  #clearTimeout;
  #state;
  #device = null;
  #rx = null;
  #tx = null;
  #withoutResponse = false;
  #queue = []; // { data, withResponse }
  #writing = false;
  #attempt = 0; // muda a cada ligação/desligação: respostas atrasadas de tentativas antigas são ignoradas
  #userDisconnect = false;
  #encoder = new TextEncoder();

  constructor({
    bluetooth = globalThis.navigator?.bluetooth,
    setTimeout: set = (fn, ms) => globalThis.setTimeout(fn, ms),
    clearTimeout: clear = (id) => globalThis.clearTimeout(id),
    maxWriteLength = MAX_WRITE_LENGTH,
  } = {}) {
    this.#bluetooth = bluetooth ?? null;
    this.#setTimeout = set;
    this.#clearTimeout = clear;
    this.maxWriteLength = maxWriteLength;
    this.#state = this.#bluetooth ? ConnectionState.idle : ConnectionState.unsupported;
    this.#watchAvailability();
  }

  get state() {
    return this.#state;
  }

  get canSend() {
    return isConnected(this.#state) && !this.#writing && this.#queue.length === 0;
  }

  /** Método de escrita detetado na ligação: "withoutResponse" ou "withResponse". */
  get writeMethod() {
    return this.#withoutResponse ? "withoutResponse" : "withResponse";
  }

  // MARK: Ligar

  /** Chamar **diretamente** no toque do botão: o `requestDevice` tem de sair no mesmo tique. */
  async connect() {
    if (!this.#bluetooth || !canConnect(this.#state)) return;
    const attempt = ++this.#attempt;
    this.#userDisconnect = false;
    let request;
    try {
      request = this.#bluetooth.requestDevice({
        filters: [{ name: DEVICE_NAME }],
        optionalServices: [NUS.service],
      });
    } catch (error) {
      return this.#fail(attempt, error);
    }
    this.#setState(ConnectionState.scanning);
    this.#log("A procurar o empilhador…", "info");

    let device;
    try {
      device = await request;
    } catch (error) {
      if (attempt !== this.#attempt) return;
      if (error?.name === "NotFoundError") {
        this.#setState(ConnectionState.idle);
        this.#log("Procura cancelada.", "info");
        return;
      }
      return this.#fail(attempt, error);
    }
    if (attempt !== this.#attempt) return;

    this.#device = device;
    device.addEventListener("gattserverdisconnected", this.#onGattDisconnected);
    this.#setState(ConnectionState.connecting);
    this.#log("Empilhador escolhido. A ligar…", "info");

    try {
      await this.#withTimeout(this.#openGatt(device, attempt), CONNECT_TIMEOUT_MS);
    } catch (error) {
      if (attempt !== this.#attempt) return;
      return this.#fail(attempt, error);
    }
    if (attempt !== this.#attempt) return;

    this.#setState(ConnectionState.connected);
    this.#log("Ligado ao EmpilhadorRC.", "ok");
    this.onReadyToSend?.();
  }

  async #openGatt(device, attempt) {
    const server = await device.gatt.connect();
    const service = await server.getPrimaryService(NUS.service);
    const rx = await service.getCharacteristic(NUS.rx);
    const tx = await service.getCharacteristic(NUS.tx);
    if (attempt !== this.#attempt) return;

    this.#withoutResponse = typeof rx.writeValueWithoutResponse === "function"
      && rx.properties?.writeWithoutResponse !== false;
    this.#log(this.#withoutResponse
      ? "Escrita sem resposta (writeValueWithoutResponse)."
      : "Escrita com resposta (writeValue): este browser não tem writeValueWithoutResponse.", "info");

    tx.addEventListener("characteristicvaluechanged", this.#onNotification);
    await tx.startNotifications();
    this.#rx = rx;
    this.#tx = tx;
  }

  // MARK: Desligar

  /** STOP já pedido pelo motor de envio: espera (até 500 ms) que saia e depois corta. */
  async disconnect() {
    if (!canDisconnect(this.#state)) return;
    this.#userDisconnect = true;
    if (isConnected(this.#state)) await this.#drain(DRAIN_TIMEOUT_MS);
    const attempt = ++this.#attempt; // a partir daqui, respostas atrasadas são ignoradas
    if (this.#device?.gatt?.connected) this.#device.gatt.disconnect();
    // O Chrome dispara `gattserverdisconnected`; se não disparar, fecha aqui.
    if (attempt === this.#attempt && this.#state.kind !== "disconnected") this.#closed();
  }

  #onGattDisconnected = () => {
    if (this.#state.kind === "disconnected" || this.#state.kind === "idle") return;
    this.#attempt++;
    this.#closed();
  };

  #closed() {
    const lost = !this.#userDisconnect && isConnected(this.#state);
    this.#cleanup();
    if (lost) {
      this.#setState(ConnectionState.disconnected("Ligação perdida."));
      this.#log("Ligação perdida.", "warning");
    } else {
      this.#setState(ConnectionState.disconnected(null));
      this.#log("Desligado.", "info");
    }
  }

  #cleanup() {
    this.#tx?.removeEventListener?.("characteristicvaluechanged", this.#onNotification);
    this.#device?.removeEventListener?.("gattserverdisconnected", this.#onGattDisconnected);
    this.#device = null;
    this.#rx = null;
    this.#tx = null;
    this.#queue = [];
    this.#writing = false;
  }

  #fail(attempt, error) {
    if (attempt !== this.#attempt) return;
    const detail = error?.message || error?.name || "erro desconhecido";
    if (this.#device?.gatt?.connected) this.#device.gatt.disconnect();
    this.#cleanup();
    this.#setState(ConnectionState.disconnected("Não foi possível ligar ao empilhador."));
    this.#log(`Falha ao ligar: ${detail}`, "error");
  }

  // MARK: Escrever

  /** Escreve `text`. Só o motor de envio chama isto, e só com `canSend`, exceto o STOP (com resposta). */
  write(text, withResponse) {
    if (!isConnected(this.#state) || !this.#rx) return;
    const item = { data: this.#encoder.encode(text), withResponse };
    if (withResponse) {
      // STOP: à frente de tudo o que ainda não saiu (a escrita em curso não dá para cancelar).
      const firstNormal = this.#queue.findIndex((q) => !q.withResponse);
      if (firstNormal < 0) this.#queue.push(item);
      else this.#queue.splice(firstNormal, 0, item);
    } else if (this.#writing || this.#queue.length > 0) {
      return; // não devia acontecer: o motor de envio espera por `canSend`
    } else {
      this.#queue.push(item);
    }
    this.#pump();
  }

  async #pump() {
    if (this.#writing || this.#queue.length === 0) return;
    const item = this.#queue.shift();
    const rx = this.#rx;
    const attempt = this.#attempt;
    this.#writing = true;
    try {
      if (!item.withResponse && this.#withoutResponse) {
        await rx.writeValueWithoutResponse(item.data);
      } else if (typeof rx.writeValueWithResponse === "function") {
        await rx.writeValueWithResponse(item.data);
      } else {
        await rx.writeValue(item.data);
      }
    } catch (error) {
      if (attempt === this.#attempt && isConnected(this.#state)) {
        this.#log(`Falha ao enviar: ${error?.message || error?.name || error}`, "error");
      }
    } finally {
      if (attempt === this.#attempt) {
        this.#writing = false;
        if (this.#queue.length > 0) this.#pump();
        else if (isConnected(this.#state)) this.onReadyToSend?.();
      }
    }
  }

  /** Espera que a fila e a escrita em curso acabem (ou que passe `ms`). */
  #drain(ms) {
    return new Promise((resolve) => {
      let waited = 0;
      const check = () => {
        if ((!this.#writing && this.#queue.length === 0) || waited >= ms) return resolve();
        waited += 10;
        this.#setTimeout(check, 10);
      };
      check();
    });
  }

  // MARK: Receber

  #onNotification = (event) => {
    const view = event.target.value;
    this.onReceive?.(new Uint8Array(view.buffer, view.byteOffset, view.byteLength));
  };

  // MARK: Auxiliares

  #setState(state) {
    this.#state = state;
    this.onStateChange?.(state);
  }

  #log(text, kind) {
    this.onLog?.(text, kind);
  }

  #withTimeout(promise, ms) {
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = this.#setTimeout(() => reject(new Error("tempo esgotado")), ms);
    });
    return Promise.race([promise, timeout]).finally(() => this.#clearTimeout(timer));
  }

  #watchAvailability() {
    const bt = this.#bluetooth;
    if (!bt?.getAvailability) return;
    bt.getAvailability().then((available) => {
      if (!available && this.#state.kind === "idle") this.#setState(ConnectionState.bluetoothOff);
    }).catch(() => {});
    bt.addEventListener?.("availabilitychanged", (event) => {
      if (event.value === false && !isConnected(this.#state) && this.#state.kind !== "connecting") {
        this.#setState(ConnectionState.bluetoothOff);
      } else if (event.value === true && this.#state.kind === "bluetoothOff") {
        this.#setState(ConnectionState.idle);
      }
    });
  }
}
