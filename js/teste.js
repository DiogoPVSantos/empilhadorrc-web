// Fase W0: página de teste do Web Bluetooth (Chrome no Mac, Bluefy no iPhone).
// Só envia STATUS, PING e "ServoA, 90" (inclinação ao meio). Nunca mexe nos motores.

import {
  NUS, DEVICE_NAME, TESTS, byteLength, tally, verdict, visible, formatEntry,
  isWatchdogWarning, summaryMarkdown, browserName,
} from "./w0.js";

/** Tempo para as respostas chegarem depois de a escrita acabar. */
const COLLECT_MS = 1500;

const $ = (id) => document.getElementById(id);
const logBox = $("log");
const decoder = new TextDecoder();

let device = null;
let rx = null;
let tx = null;
let busy = false;          // uma escrita / teste de cada vez
let collector = null;      // linhas recebidas durante um teste
let watchdogExplained = false;

const facts = {
  browser: browserName(navigator.userAgent),
  userAgent: navigator.userAgent,
  hasWithoutResponse: undefined,
  hasWithResponse: undefined,
  rxProperties: undefined,
  notifications: undefined,
  results: {},
};

// MARK: Registo

function log(direction, text, cls = direction) {
  const div = document.createElement("div");
  div.className = cls;
  div.textContent = formatEntry(direction, text);
  logBox.append(div);
  logBox.scrollTop = logBox.scrollHeight;
}

function updateSummary() {
  $("summary").value = summaryMarkdown(facts);
}

async function copyText(text, what) {
  try {
    await navigator.clipboard.writeText(text);
    log("info", `${what} copiado.`);
  } catch {
    // Alguns browsers do iPhone não deixam usar a API: copia pela seleção.
    const area = document.createElement("textarea");
    area.value = text;
    document.body.append(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    log("info", ok ? `${what} copiado.` : `Não deu para copiar o ${what.toLowerCase()}: seleciona o texto à mão.`);
  }
}

// MARK: Estado e botões

function setConnected(connected) {
  $("state").textContent = connected ? `ligado a ${device?.name ?? DEVICE_NAME}` : "desligado";
  $("state").classList.toggle("on", connected);
  refreshButtons();
}

function refreshButtons() {
  const connected = Boolean(device?.gatt?.connected && rx);
  $("connect").disabled = connected || busy;
  $("disconnect").disabled = !connected;
  for (const id of ["status", "ping5", "multi"]) $(id).disabled = !connected || busy;
}

function selectedMethod() {
  return document.querySelector('input[name="method"]:checked')?.value ?? "with";
}

// MARK: Ligar / desligar

async function connect() {
  if (!navigator.bluetooth) {
    log("error", "Este browser não tem Web Bluetooth. No iPhone usa a Bluefy; no Mac, o Chrome.", "error");
    return;
  }
  busy = true;
  refreshButtons();
  try {
    log("info", "A abrir a lista de dispositivos…");
    device = await navigator.bluetooth.requestDevice({
      filters: [{ name: DEVICE_NAME }],
      optionalServices: [NUS.service],
    });
    device.addEventListener("gattserverdisconnected", onDisconnected);
    log("info", `Escolhido: ${device.name ?? "(sem nome)"}. A ligar…`);

    const server = await device.gatt.connect();
    const service = await server.getPrimaryService(NUS.service);
    rx = await service.getCharacteristic(NUS.rx);
    tx = await service.getCharacteristic(NUS.tx);

    const p = rx.properties;
    facts.rxProperties = ["write", "writeWithoutResponse"].filter((k) => p?.[k]).join(", ") || "nenhuma";
    facts.hasWithoutResponse = typeof rx.writeValueWithoutResponse === "function";
    facts.hasWithResponse = typeof rx.writeValueWithResponse === "function";
    log("info", `writeValueWithoutResponse existe: ${facts.hasWithoutResponse ? "sim" : "não"}`);
    log("info", `writeValueWithResponse existe: ${facts.hasWithResponse ? "sim" : "não"} (writeValue: ${typeof rx.writeValue === "function" ? "sim" : "não"})`);
    log("info", `Propriedades da RX: ${facts.rxProperties}`);

    // Por omissão, o método que a app vai usar: sem resposta, se existir.
    $("wnr").disabled = !facts.hasWithoutResponse;
    $("wnr-label").classList.toggle("off", !facts.hasWithoutResponse);
    $(facts.hasWithoutResponse ? "wnr" : "wr").checked = true;

    tx.addEventListener("characteristicvaluechanged", onNotification);
    try {
      await tx.startNotifications();
      facts.notifications = true;
      log("info", "startNotifications: funciona", "ok");
    } catch (error) {
      facts.notifications = false;
      log("error", `startNotifications falhou: ${describe(error)}`, "error");
    }

    log("info", "Ligado.", "ok");
  } catch (error) {
    if (error?.name === "NotFoundError") {
      log("info", "Cancelado (nenhum dispositivo escolhido).");
    } else {
      log("error", `Falhou a ligação: ${describe(error)}`, "error");
    }
    if (device?.gatt?.connected) device.gatt.disconnect();
  } finally {
    busy = false;
    setConnected(Boolean(device?.gatt?.connected && rx));
    updateSummary();
  }
}

function disconnect() {
  if (device?.gatt?.connected) {
    log("info", "A desligar…");
    device.gatt.disconnect(); // dispara gattserverdisconnected
  }
}

function onDisconnected() {
  log("info", "Desligado (gattserverdisconnected).");
  rx = null;
  tx = null;
  collector = null;
  busy = false;
  setConnected(false);
}

// MARK: Receber

function onNotification(event) {
  const view = event.target.value;
  const line = decoder.decode(new Uint8Array(view.buffer, view.byteOffset, view.byteLength));
  const cls = line.startsWith("OK") ? "ok" : line.startsWith("ERROR") ? "error" : "rx";
  log("rx", line, cls);
  if (isWatchdogWarning(line) && !watchdogExplained) {
    watchdogExplained = true;
    log("info", "(Normal: o ESP32 avisa 1 s depois do último comando, porque esta página não manda PING contínuo.)");
  }
  collector?.push(line);
}

// MARK: Escrever e testar

async function write(text, method) {
  const data = new TextEncoder().encode(text);
  if (method === "without") return rx.writeValueWithoutResponse(data);
  if (typeof rx.writeValueWithResponse === "function") return rx.writeValueWithResponse(data);
  return rx.writeValue(data);
}

async function runTest(key) {
  if (busy || !rx) return;
  const test = TESTS[key];
  const method = selectedMethod();
  const methodLabel = method === "without" ? "sem resposta" : "com resposta";
  const bytes = byteLength(test.payload);

  busy = true;
  refreshButtons();
  collector = [];
  let error = null;

  log("tx", `${visible(test.payload)}  (${bytes} bytes, ${methodLabel})`, "tx");
  const started = performance.now();
  try {
    await write(test.payload, method);
  } catch (e) {
    error = describe(e);
  }
  const writeMs = Math.round(performance.now() - started);
  if (!error) await new Promise((resolve) => setTimeout(resolve, COLLECT_MS));

  const lines = collector ?? [];
  collector = null;
  const result = tally(test, lines);
  const text = verdict(test, result, { bytes, method: methodLabel, error });
  log("info", `${text}${error ? "" : ` Escrita em ${writeMs} ms.`}`, error ? "error" : result.complete ? "result" : "error");

  const short = error ? `falhou (${methodLabel}): ${error}` : `${result.got} de ${result.expected} (${methodLabel})`;
  facts.results[key] = facts.results[key] ? `${facts.results[key]}; ${short}` : short;
  updateSummary();

  busy = false;
  refreshButtons();
}

function describe(error) {
  return error ? `${error.name ?? "Erro"}: ${error.message ?? error}` : "erro desconhecido";
}

// MARK: Arranque

$("connect").addEventListener("click", connect); // requestDevice só funciona dentro de um toque
$("disconnect").addEventListener("click", disconnect);
for (const key of Object.keys(TESTS)) $(key).addEventListener("click", () => runTest(key));
$("copy-log").addEventListener("click", () => copyText(logBox.innerText, "Registo"));
$("clear-log").addEventListener("click", () => { logBox.textContent = ""; });
$("copy-summary").addEventListener("click", () => copyText($("summary").value, "Resumo"));

log("info", `Browser: ${facts.browser}`);
log("info", `Contexto seguro (HTTPS/localhost): ${window.isSecureContext ? "sim" : "não"}`, window.isSecureContext ? "info" : "error");
log("info", `Web Bluetooth: ${navigator.bluetooth ? "existe" : "não existe"}`, navigator.bluetooth ? "info" : "error");
if (navigator.bluetooth?.getAvailability) {
  navigator.bluetooth.getAvailability()
    .then((on) => log("info", `Bluetooth disponível: ${on ? "sim" : "não"}`))
    .catch(() => {});
}
updateSummary();
refreshButtons();
