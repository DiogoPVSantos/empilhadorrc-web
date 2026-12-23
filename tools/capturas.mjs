// Capturas da versão web em modo demo (Fase W3), sem Playwright nem dependências:
// serve a pasta web/, abre o Chrome sem janela pelo DevTools Protocol e emula o ecrã do iPhone.
//
//   node web/tools/capturas.mjs
//
// Gera em docs/capturas/:
//   web-se-demo.png (667×375), web-promax-demo.png (932×430): consola fechada
//   web-se-demo-consola.png, web-promax-demo-consola.png: consola aberta (toque no ícone de terminal)
//   comparacao-se.png e comparacao-promax.png (app nativa à esquerda, web à direita)
//
// Em cada tamanho, mede a disposição e falha (código 1) se uma regra não se cumprir: tração e
// garfo com a mesma altura, direção e inclinação com o mesmo curso (o dos verticais, se couber),
// os quatro caps do mesmo tamanho, e, com a consola aberta, STOP e faders da esquerda a receber os
// toques. Nos ecrãs grandes (≥ 792 px): disposição centrada (margens iguais dos dois lados) e
// direção e inclinação separadas pelo mesmo espaço que há entre os títulos e as pistas.
// Foto: visível, com ≥ 16 de folga para os faders e o STOP, sem receber toques e por baixo da consola.

import { createServer } from "node:http";
import { readFile, writeFile, mkdtemp } from "node:fs/promises";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const WEB = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(WEB, "..", "docs", "capturas");
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".png": "image/png" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// MARK: Servidor da pasta web/ (e das capturas, para a comparação)

const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const path = decodeURIComponent(url.pathname);
  if (path === "/comparar") {
    const [native, web, title] = ["native", "web", "title"].map((k) => url.searchParams.get(k));
    return res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`<!DOCTYPE html>
<style>body{margin:0;background:#000;color:#aaa;font:600 13px system-ui;display:flex;gap:16px;padding:16px}
figure{margin:0;display:flex;flex-direction:column;gap:6px}img{height:420px;border-radius:12px}</style>
<figure><img src="/capturas/${native}"><figcaption>App nativa (${title})</figcaption></figure>
<figure><img src="/capturas/${web}"><figcaption>Web (${title})</figcaption></figure>`);
  }
  const root = path.startsWith("/capturas/") ? OUT : WEB;
  const file = normalize(join(root, path.replace(/^\/capturas\//, "/").replace(/\/$/, "/index.html")));
  if (!file.startsWith(root)) return res.writeHead(403).end();
  try {
    const body = await readFile(file);
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;

// MARK: Chrome pelo DevTools Protocol

const port = 9400 + Math.floor(Math.random() * 400);
const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", `--remote-debugging-port=${port}`,
  `--user-data-dir=${await mkdtemp(join(tmpdir(), "capturas-"))}`, "--no-first-run", "about:blank"], { stdio: "ignore" });
let targets;
for (let i = 0; i < 100 && !targets; i++) {
  try { targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); } catch { await sleep(100); }
}
const ws = new WebSocket(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let nextId = 0;
const pending = new Map();
const errors = [];
ws.addEventListener("message", (e) => {
  const msg = JSON.parse(e.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg.result); pending.delete(msg.id); }
  if (msg.method === "Runtime.exceptionThrown") errors.push(msg.params.exceptionDetails.exception?.description);
});
const send = (method, params = {}) => new Promise((r) => {
  const id = ++nextId;
  pending.set(id, r);
  ws.send(JSON.stringify({ id, method, params }));
});

await send("Runtime.enable");
await send("Page.enable");
await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });

async function load(url, width, height, wait = 2800, mobile = true) {
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile,
    screenOrientation: { type: width > height ? "landscapePrimary" : "portraitPrimary", angle: width > height ? 90 : 0 } });
  await send("Page.navigate", { url });
  await sleep(wait);
}

async function shoot(file) {
  const shot = await send("Page.captureScreenshot", { format: "png" });
  await writeFile(join(OUT, file), Buffer.from(shot.data, "base64"));
  console.log(`capturas: docs/capturas/${file}`);
}

async function capture(url, width, height, file, wait, mobile) {
  await load(url, width, height, wait, mobile);
  await shoot(file);
}

// MARK: Medidas e toques

const evaluate = async (expression) =>
  (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result.value;

const touch = (type, x, y) => send("Input.dispatchTouchEvent", {
  type, touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }] });

async function tap(x, y) {
  await touch("touchStart", x, y);
  await touch("touchEnd", x, y);
  await sleep(400);
}

const problems = [];
const check = (ok, message) => { if (!ok) problems.push(message); };
const near = (a, b) => Math.abs(a - b) <= 0.5;

/** Retângulos das pistas, da coluna da direita e dos botões. */
const measure = () => evaluate(`(() => {
  const r = (el) => { const b = el.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; };
  const track = (slot, i = 0) => r(document.querySelectorAll("#" + slot + " .track")[i]);
  return {
    drive: track("slot-drive"), lift: track("slot-lift"),
    steering: track("slot-right", 0), tilt: track("slot-right", 1),
    right: r(document.getElementById("slot-right")),
    stop: r(document.getElementById("stop")),
    terminal: r(document.getElementById("console-open")),
    console: r(document.getElementById("console")),
    liftColumn: r(document.getElementById("slot-lift")),
    photo: document.getElementById("photo").hidden ? null : r(document.getElementById("photo")),
    photoTouchable: getComputedStyle(document.getElementById("photo")).pointerEvents !== "none",
    caps: [...document.querySelectorAll(".slider .cap")].map((c) => {
      const b = r(c); return c.closest(".vertical") ? { long: b.w, short: b.h } : { long: b.h, short: b.w };
    }),
    faders: [...document.querySelectorAll("#slot-right .fader")].map((f) => r(f)),
    driveSlider: r(document.querySelector("#slot-drive .slider")),
    width: innerWidth,
    gap: parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--fader-gap")),
  };
})()`);

/** O que recebe um toque no centro de `rect`. */
const hitAt = (rect) => evaluate(`(() => {
  const el = document.elementFromPoint(${rect.x + rect.w / 2}, ${rect.y + rect.h / 2});
  return el?.closest("#stop") ? "stop" : el?.closest("#slot-drive") ? "drive" : el?.closest("#slot-lift") ? "lift"
    : el?.closest("#console") ? "console" : el?.id === "photo" ? "photo" : el?.className?.toString() ?? null;
})()`);

const center = (rect) => [rect.x + rect.w / 2, rect.y + rect.h / 2];

async function screen(name, width, height) {
  await load(`${base}/index.html?demo=1`, width, height);
  const m = await measure();
  const tag = `${name} (${width}×${height})`;
  check(near(m.drive.h, m.lift.h), `${tag}: garfo ${m.lift.h} ≠ tração ${m.drive.h}`);
  check(near(m.steering.w, m.tilt.w), `${tag}: inclinação ${m.tilt.w} ≠ direção ${m.steering.w}`);
  const wanted = Math.min(m.drive.h, m.right.w);
  check(near(m.steering.w, wanted), `${tag}: direção ${m.steering.w}, devia ser ${wanted} (o maior que cabe)`);
  const [cap] = m.caps;
  check(m.caps.every((c) => near(c.long, cap.long) && near(c.short, cap.short)),
    `${tag}: caps de tamanhos diferentes ${JSON.stringify(m.caps)}`);
  console.log(`${tag}: verticais ${m.drive.h} px, horizontais ${m.steering.w} px` +
    (near(m.steering.w, m.drive.h) ? " (mesmo curso)" : ` (coluna com ${m.right.w} px)`) +
    `, cap ${cap.long}×${cap.short}`);
  if (width >= 792) {
    const [steering, tilt] = m.faders;
    const between = tilt.y - (steering.y + steering.h);
    check(near(between, m.gap), `${tag}: direção e inclinação a ${between} px, deviam estar a ${m.gap} px`);
    const left = m.driveSlider.x;
    const right = m.width - (m.steering.x + m.steering.w);
    check(near(left, right), `${tag}: margens diferentes (esquerda ${left} px, direita ${right} px)`);
    console.log(`${tag}: margens de ${Math.round(left)} px dos dois lados`);
  }
  check(await evaluate(`document.getElementById("console").hidden`), `${tag}: a consola devia começar fechada`);

  // Foto no espaço livre entre o Garfo e a Direção/Inclinação.
  const p = m.photo;
  check(p, `${tag}: a foto não aparece`);
  if (p) {
    const horizontalLeft = Math.min(...m.faders.map((f) => f.x));
    const gaps = { garfo: p.x - (m.liftColumn.x + m.liftColumn.w), direcao: horizontalLeft - (p.x + p.w),
      stop: p.y - (m.stop.y + m.stop.h) };
    check(Object.values(gaps).every((g) => g >= 16 - 0.5), `${tag}: foto sem 16 de folga ${JSON.stringify(gaps)}`);
    check(p.w <= 180 && p.w >= 80 && near(p.w, p.h), `${tag}: foto com ${p.w}×${p.h}`);
    check(!m.photoTouchable && (await hitAt(p)) !== "photo", `${tag}: a foto recebe toques`);
    console.log(`${tag}: foto ${p.w} px, folgas ${Object.entries(gaps).map(([k, v]) => `${k} ${Math.round(v)}`).join(", ")}`);
  }
  await shoot(`web-${name}-demo.png`);

  // Consola aberta com um toque no ícone de terminal.
  await tap(...center(m.terminal));
  check(!(await evaluate(`document.getElementById("console").hidden`)), `${tag}: o ícone de terminal não abriu a consola`);
  await sleep(300);
  await shoot(`web-${name}-demo-consola.png`);
  const open = await measure();
  check(await hitAt(open.stop) === "stop", `${tag}: com a consola aberta, o STOP não recebe o toque`);
  check(await hitAt(open.drive) === "drive", `${tag}: com a consola aberta, a tração não recebe o toque`);
  check(await hitAt(open.lift) === "lift", `${tag}: com a consola aberta, o garfo não recebe o toque`);
  if (open.photo) {
    // Onde a foto e a consola se sobrepõem, o que se vê (e toca) é a consola.
    const x0 = Math.max(open.photo.x, open.console.x), x1 = Math.min(open.photo.x + open.photo.w, open.console.x + open.console.w);
    const y0 = Math.max(open.photo.y, open.console.y), y1 = Math.min(open.photo.y + open.photo.h, open.console.y + open.console.h);
    if (x1 > x0 && y1 > y0) {
      check(await hitAt({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 }) === "console", `${tag}: a foto fica por cima da consola`);
      console.log(`${tag}: foto por baixo da consola (sobrepõem-se ${Math.round(x1 - x0)} px)`);
    }
  }

  // Arrasto real na tração com a consola aberta: o valor tem de mudar e voltar ao centro ao largar.
  const before = await evaluate(`empilhador.controls.progress({ id: "drive" })`);
  const [x, y] = center(open.drive);
  await touch("touchStart", x, y);
  for (let i = 1; i <= 5; i++) { await touch("touchMove", x, y - i * 12); await sleep(30); }
  const during = await evaluate(`empilhador.controls.progress({ id: "drive" })`);
  await touch("touchEnd", x, y);
  check(during !== before, `${tag}: com a consola aberta, arrastar a tração não mudou o valor`);

  // Toque no STOP com a consola aberta: os motores param, a consola fica aberta.
  await tap(...center(open.stop));
  check(!(await evaluate(`document.getElementById("console").hidden`)), `${tag}: o STOP fechou a consola`);

  // Fechar com o X; o Status volta a abri-la.
  const rectOf = (id) => evaluate(`(() => { const b = document.getElementById("${id}").getBoundingClientRect();
    return { x: b.x, y: b.y, w: b.width, h: b.height }; })()`);
  await tap(...center(await rectOf("console-close")));
  check(await evaluate(`document.getElementById("console").hidden`), `${tag}: o X não fechou a consola`);
  await tap(...center(await rectOf("status")));
  check(!(await evaluate(`document.getElementById("console").hidden`)), `${tag}: o Status não abriu a consola`);

  // Sem ligação: consola fechada, aviso a meio dos faders desativados.
  await tap(...center(await rectOf("console-close")));
  await evaluate(`empilhador.disconnect()`);
  await sleep(800);
  check(await evaluate(`!document.getElementById("notice").hidden`), `${tag}: sem ligação, falta o aviso`);
  await shoot(`web-${name}-desligado.png`);
}

await screen("se", 667, 375);
await screen("promax", 932, 430);

// Comparação: a captura nativa e a web lado a lado, à mesma altura (página servida por /comparar).
const compare = (native, web, title) =>
  `${base}/comparar?native=${native}&web=${web}&title=${encodeURIComponent(title)}`;
await capture(compare("se-demo.png", "web-se-demo.png", "iPhone SE"), 1560, 470, "comparacao-se.png", 800, false);
await capture(compare("promax-demo.png", "web-promax-demo.png", "iPhone Pro Max"), 1880, 470, "comparacao-promax.png", 800, false);

if (errors.length) console.error("Erros na página:\n" + errors.join("\n"));
if (problems.length) console.error("Regras da disposição por cumprir:\n" + problems.join("\n"));
ws.close();
chrome.kill();
server.close();
process.exit(errors.length || problems.length ? 1 : 0);
