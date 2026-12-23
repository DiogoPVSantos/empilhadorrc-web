// Estados da ligação: tradução do `ConnectionState` de BLE/ConnectionMachine.swift, adaptado à web.

export const DEVICE_NAME = "EmpilhadorRC";

/** Nordic UART Service, como no firmware. */
export const NUS = Object.freeze({
  service: "6e400001-b5a3-f393-e0a9-e50e24dcca9e",
  rx: "6e400002-b5a3-f393-e0a9-e50e24dcca9e", // página → ESP32
  tx: "6e400003-b5a3-f393-e0a9-e50e24dcca9e", // ESP32 → página
});

/**
 * Tamanho máximo de uma escrita. A web não diz o MTU: 20 bytes é o mínimo garantido.
 * Só sobe quando o teste da Fase W0 (web/NOTAS-BLUEFY.md) provar que dá mais.
 */
export const MAX_WRITE_LENGTH = 20;

/**
 * `{ kind, message }`. `kind`:
 * - `unsupported`: o browser não tem Web Bluetooth (Safari normal…)
 * - `bluetoothOff`: o Bluetooth do aparelho está desligado
 * - `idle`, `scanning` (lista de dispositivos aberta), `connecting`, `connected`
 * - `disconnected`: `message` é o erro, ou null se foi o utilizador a desligar
 */
export const ConnectionState = Object.freeze({
  unsupported: Object.freeze({ kind: "unsupported", message: null }),
  bluetoothOff: Object.freeze({ kind: "bluetoothOff", message: null }),
  idle: Object.freeze({ kind: "idle", message: null }),
  scanning: Object.freeze({ kind: "scanning", message: null }),
  connecting: Object.freeze({ kind: "connecting", message: null }),
  connected: Object.freeze({ kind: "connected", message: null }),
  disconnected: (message = null) => Object.freeze({ kind: "disconnected", message }),
});

export const isConnected = (s) => s.kind === "connected";
export const canConnect = (s) => s.kind === "idle" || s.kind === "disconnected" || s.kind === "bluetoothOff";
export const canDisconnect = (s) => s.kind === "connecting" || s.kind === "connected";

export function stateLabel(s) {
  switch (s.kind) {
    case "unsupported": return "Bluetooth indisponível";
    case "bluetoothOff": return "Bluetooth desligado";
    case "scanning": return "A procurar…";
    case "connecting": return "A ligar…";
    case "connected": return "Ligado";
    default: return "Desligado";
  }
}

/** Texto do botão de ligação (pílula). */
export function pillLabel(s) {
  if (s.kind === "idle" || s.kind === "disconnected" || s.kind === "bluetoothOff") return "Ligar";
  if (s.kind === "connected") return DEVICE_NAME;
  return stateLabel(s);
}

/** Aviso na consola quando não há ligação. */
export function noticeText(s) {
  switch (s.kind) {
    case "disconnected": return s.message ?? "Liga ao empilhador para começar";
    case "scanning":
    case "connecting": return stateLabel(s);
    case "bluetoothOff": return "Liga o Bluetooth para começar";
    case "unsupported": return "Este browser não tem Bluetooth";
    default: return "Liga ao empilhador para começar";
  }
}
