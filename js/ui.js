// Interface "consola de máquina" (Fase W3): tradução de UI/ControlView.swift, UI/RCSlider.swift e
// UI/Components.swift. Só fala com o AppModel: gestos → ações; `subscribe` → atualiza o ecrã.

import { Command } from "./protocol.js";
import { Control, SliderDetent, RelativeDrag, along, usableLength } from "./panel.js";
import { MessageLog, directionSymbol } from "./log.js";
import { canConnect, canDisconnect, isConnected, noticeText, pillLabel } from "./connection.js";
import { ConsoleSheet } from "./sheet.js";
import { photoCircle } from "./photo.js";

const LOG_ROWS = 200; // a consola mostra as últimas 200 linhas (o registo guarda 500)

export function mountUI(doc, model, { demo, hasBluetooth }) {
  const $ = (id) => doc.getElementById(id);

  if (!hasBluetooth && !demo) $("unsupported").hidden = false;

  // Sem menu de toque longo, sem zoom por gesto (iOS), sem seleção.
  doc.addEventListener("contextmenu", (e) => e.preventDefault());
  doc.addEventListener("gesturestart", (e) => e.preventDefault());
  doc.addEventListener("dblclick", (e) => e.preventDefault(), { passive: false });

  // MARK: Faders

  const faders = new Map();
  const addFader = (slot, control, axis, extraClass = "") => {
    const fader = createFader(doc, model, control, axis);
    if (extraClass) fader.root.classList.add(extraClass);
    slot.append(fader.root);
    faders.set(control.id, fader);
  };
  addFader($("slot-drive"), Control.drive, "vertical");
  addFader($("slot-lift"), Control.lift, "vertical");
  addFader($("slot-right"), Control.steering, "horizontal", "steering");
  addFader($("slot-right"), Control.tilt, "horizontal", "tilt");
  for (const f of faders.values()) f.render();

  // MARK: Foto (decorativa, só no espaço que já está livre)

  const main = doc.querySelector(".main");
  const photo = $("photo");
  const placePhoto = () => {
    const box = (el) => el.getBoundingClientRect();
    const area = box(main);
    const horizontal = [...$("slot-right").querySelectorAll(".fader")].map((f) => box(f).left);
    const circle = photoCircle({
      left: box($("slot-lift")).right,
      right: Math.min(...horizontal),
      top: area.top,
      bottom: area.bottom,
      stopBottom: box($("stop")).bottom,
    });
    photo.hidden = !circle;
    // Sem ligação, o aviso passa para baixo da foto, para não tapar a cara.
    const notice = $("notice");
    notice.classList.toggle("below-photo", Boolean(circle));
    notice.style.paddingTop = circle ? `${circle.y + circle.size - area.top + 12}px` : "";
    // Centrado na foto: desloca o centro da área do aviso com o padding de um dos lados.
    const shift = circle ? 2 * (circle.x + circle.size / 2 - area.left) - area.width : 0;
    notice.style.paddingLeft = circle ? `${12 + Math.max(shift, 0)}px` : "";
    notice.style.paddingRight = circle ? `${12 + Math.max(-shift, 0)}px` : "";
    if (!circle) return;
    photo.style.left = `${circle.x - area.left}px`;
    photo.style.top = `${circle.y - area.top}px`;
    photo.style.width = photo.style.height = `${circle.size}px`;
  };
  new ResizeObserver(placePhoto).observe(main);
  doc.defaultView.addEventListener("resize", placePhoto);

  // MARK: Barra de topo

  // Ligar tem de chamar o Web Bluetooth diretamente no toque.
  $("pill").addEventListener("click", () => {
    const state = model.state;
    if (canConnect(state)) model.connect();
    else if (isConnected(state) && model.controls.motorsMoving) $("confirm").hidden = false;
    else if (canDisconnect(state)) model.disconnect();
  });
  $("confirm-yes").addEventListener("click", () => { $("confirm").hidden = true; model.disconnect(); });
  $("confirm-no").addEventListener("click", () => { $("confirm").hidden = true; });

  // STOP: reage logo no toque (não ao largar), com flash do ecrã (o iPhone não vibra pela web).
  const stop = $("stop");
  const stopPressed = () => {
    model.emergencyStop();
    const flash = $("flash");
    flash.classList.add("on");
    setTimeout(() => flash.classList.remove("on"), 150);
  };
  stop.addEventListener("pointerdown", (e) => {
    if (e.button > 0) return;
    stop.classList.add("pressed");
    stopPressed();
  });
  for (const type of ["pointerup", "pointercancel", "pointerleave"]) {
    stop.addEventListener(type, () => stop.classList.remove("pressed"));
  }
  stop.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); stopPressed(); }
  });

  // MARK: Consola (painel por cima, fechado por omissão)

  const sheet = new ConsoleSheet();
  const sendFromButton = (command) => {
    model.send(command);
    sheet.commandSent(command); // Status e Help abrem a consola para se verem as respostas
  };
  $("buzzer").addEventListener("click", () => sendFromButton(Command.buzzer));
  $("status").addEventListener("click", () => sendFromButton(Command.status));
  $("help").addEventListener("click", () => sendFromButton(Command.help));

  $("console-open").addEventListener("click", () => sheet.toggle());
  $("console-close").addEventListener("click", () => sheet.close());
  doc.addEventListener("keydown", (e) => { if (e.key === "Escape") sheet.close(); });
  sheet.onChange = (open) => {
    $("console").hidden = !open;
    $("console-backdrop").hidden = !open;
    $("console-open").setAttribute("aria-expanded", String(open));
    if (open) renderLog(); // fechada, o registo continua a ser guardado (AppModel) mas não se desenha
  };

  $("show-all").addEventListener("click", () => model.toggleShowAll());
  $("clear").addEventListener("click", () => model.clearLog());
  $("copy").addEventListener("click", () => copyText(doc, MessageLog.plainText(model.visibleLog)));

  const log = $("log");
  let logFrame = 0;
  const renderLog = () => {
    logFrame = 0;
    const fragment = doc.createDocumentFragment();
    for (const entry of model.visibleLog.slice(-LOG_ROWS)) fragment.append(logRow(doc, entry));
    log.replaceChildren(fragment);
    log.scrollTop = log.scrollHeight;
  };

  // MARK: Estado

  const renderState = () => {
    const state = model.state;
    const connected = isConnected(state);
    $("screen").classList.toggle("disconnected", !connected);
    const pill = $("pill");
    pill.dataset.state = state.kind;
    pill.querySelector(".pill-label").textContent = pillLabel(state);
    pill.disabled = !(canConnect(state) || canDisconnect(state));
    pill.setAttribute("aria-label", connected ? "Ligado ao EmpilhadorRC. Toca para desligar." : pillLabel(state));
    for (const id of ["stop", "buzzer", "status", "help"]) $(id).disabled = !connected;
    const notice = $("notice");
    notice.hidden = connected;
    notice.firstElementChild.textContent = noticeText(state);
    if (!connected) $("confirm").hidden = true;
  };

  const renderHonk = () => {
    $("honk").hidden = !model.isHonking;
    $("buzzer").classList.toggle("highlighted", model.isHonking);
    $("buzzer").disabled = model.isHonking || !model.connected;
    $("buzzer").setAttribute("aria-label", model.isHonking ? "A buzinar" : "Buzina");
  };

  const renderFilter = () => {
    const all = model.showAllMessages;
    const button = $("show-all");
    button.classList.toggle("active", all);
    button.setAttribute("aria-label", all ? "Mostrar só o essencial" : "Mostrar tudo");
    button.firstElementChild.firstElementChild.setAttribute("href", all ? "#i-eye-fill" : "#i-eye");
  };

  model.subscribe((what, detail) => {
    if (what === "controls") faders.get(detail.id)?.render();
    else if (what === "log" || what === "filter") {
      if (what === "filter") renderFilter();
      if (sheet.isOpen) logFrame ||= requestAnimationFrame(renderLog);
    } else if (what === "honk") renderHonk();
    else if (what === "state") { renderState(); renderHonk(); for (const f of faders.values()) f.render(); }
  });

  renderState();
  renderHonk();
  renderFilter();
}

/**
 * Fader (`RCSlider` + título + valor). Arrasto **relativo** (o cap não salta para o dedo),
 * um dedo por fader (`setPointerCapture`), largar/cancelar → `release`.
 */
function createFader(doc, model, control, axis) {
  const vertical = axis === "vertical";
  const panel = model.controls;

  const root = el(doc, "div", `fader ${axis}`);
  const title = el(doc, "span", "title");
  title.append(el(doc, "span", "long", control.consoleTitle), el(doc, "span", "short", control.shortTitle));
  const value = el(doc, "span", "value");
  const slider = el(doc, "div", `slider ${axis}`);
  const track = el(doc, "div", "track");
  for (const k of [0, 0.25, 0.75, 1]) {
    for (const side of ["a", "b"]) {
      const tick = el(doc, "div", `tick ${side}`);
      tick.style.setProperty("--k", k);
      track.append(tick);
    }
  }
  track.append(el(doc, "div", "center-line"));
  const fill = el(doc, "div", "fill");
  const cap = el(doc, "div", "cap");
  for (let i = 0; i < 3; i++) cap.append(el(doc, "div", "grip"));
  const hit = el(doc, "div", "hit");
  slider.append(track, fill, cap, hit);
  slider.setAttribute("role", "slider");
  slider.setAttribute("aria-label", control.title);
  slider.setAttribute("aria-orientation", axis);

  if (vertical) {
    const row = el(doc, "div", "row");
    row.append(slider, value);
    root.append(title, row);
  } else {
    // Horizontal: o valor fica ao lado do título, para a pista usar a largura toda.
    const head = el(doc, "div", "head");
    head.append(title, value);
    root.append(head, slider);
  }

  let pointerId = null;
  let start = null;
  let drag = null;
  let detentTimer = 0;

  const setTouching = (touching) => {
    slider.classList.toggle("touching", touching);
    root.classList.toggle("touching", touching);
  };

  const length = () => (vertical ? track.clientHeight : track.clientWidth);
  // O cap cresce com os faders nos ecrãs grandes: mede-se (sem a escala do toque).
  const capLength = () => (vertical ? cap.offsetHeight : cap.offsetWidth);

  hit.addEventListener("pointerdown", (e) => {
    if (pointerId !== null || !model.connected) return; // um dedo por fader
    e.preventDefault();
    pointerId = e.pointerId;
    hit.setPointerCapture?.(e.pointerId);
    start = { x: e.clientX, y: e.clientY };
    drag = new RelativeDrag(panel.progress(control), panel.generation(control));
    setTouching(true);
  });

  hit.addEventListener("pointermove", (e) => {
    if (e.pointerId !== pointerId) return;
    e.preventDefault();
    const current = panel.progress(control);
    const next = drag.update(
      along(e.clientX - start.x, e.clientY - start.y, vertical),
      panel.generation(control),
      current,
      usableLength(length(), capLength()),
    );
    if (next === current) return;
    if (SliderDetent.crossed(current, next).length > 0) {
      // Em vez da vibração: o cap acende por instantes no centro e nos extremos.
      slider.classList.add("detent");
      clearTimeout(detentTimer);
      detentTimer = setTimeout(() => slider.classList.remove("detent"), 140);
    }
    panel.change(control, next);
  });

  // Largar, cancelar (chamada, outra app) ou perder o dedo: o "largar" nunca se perde.
  const end = (e) => {
    if (e.pointerId !== pointerId) return;
    pointerId = null;
    drag = null;
    setTouching(false);
    panel.release(control);
  };
  hit.addEventListener("pointerup", end);
  hit.addEventListener("pointercancel", end);
  hit.addEventListener("lostpointercapture", end);

  const render = () => {
    const progress = panel.progress(control);
    const p = progress / 200;
    slider.style.setProperty("--p", p);
    slider.style.setProperty("--lo", Math.min(p, 0.5));
    slider.style.setProperty("--span", Math.abs(p - 0.5));
    value.textContent = control.label(progress);
    slider.setAttribute("aria-valuenow", String(control.value(progress)));
  };

  return { root, render };
}

function logRow(doc, entry) {
  const row = el(doc, "div", "line");
  const color = entryColor(entry);
  const prefix = el(doc, "span", entry.direction === "rx" ? color : "dim", directionSymbol(entry.direction) + " ");
  row.append(prefix, el(doc, "span", color, entry.text));
  return row;
}

/** Cores como na `ConsoleBox` da app nativa. */
function entryColor(entry) {
  if (entry.direction === "tx") return "dim";
  switch (entry.kind) {
    case "ok": return "ok";
    case "error": return "error";
    case "warning": return "warning";
    default: return entry.direction === "local" ? "dim" : "info";
  }
}

async function copyText(doc, text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = doc.createElement("textarea");
    area.value = text;
    doc.body.append(area);
    area.select();
    doc.execCommand("copy");
    area.remove();
  }
}

function el(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
