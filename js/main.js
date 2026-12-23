// Arranque da página: escolhe a ligação (Bluetooth ou demo), cria o modelo e a interface,
// e trata do ciclo de vida da página (escondida, na vertical, a fechar).

import { AppModel } from "./app.js";
import { BleLink } from "./ble.js";
import { DemoLink } from "./demo.js";
import { monotonicNow } from "./ticker.js";
import { mountUI } from "./ui.js";

const demo = new URLSearchParams(location.search).get("demo") === "1";
const link = demo ? new DemoLink() : new BleLink();
const model = new AppModel({ link, now: monotonicNow, demo });

mountUI(document, model, { demo, hasBluetooth: Boolean(navigator.bluetooth) });

// Página escondida (outra app, ecrã bloqueado) ou telemóvel na vertical → STOP e deixa de enviar.
// Só nos telemóveis/tablets: no Mac, uma janela estreita não conta como "vertical".
const portrait = matchMedia("(orientation: portrait) and (pointer: coarse)");
const update = () => model.setActive(document.visibilityState === "visible" && !portrait.matches);
document.addEventListener("visibilitychange", update);
portrait.addEventListener?.("change", update);
addEventListener("pageshow", update);
addEventListener("pagehide", () => model.setActive(false));
update();

// Para depurar na consola do browser.
globalThis.empilhador = model;
