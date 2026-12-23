// Capturas da versão web em modo demo (Fase W3), sem Playwright nem dependências:
// serve a pasta web/, abre o Chrome sem janela pelo DevTools Protocol e emula o ecrã do iPhone.
//
//   node web/tools/capturas.mjs
//
// Gera em docs/capturas/:
//   web-se-demo.png (667×375), web-promax-demo.png (932×430)
//   comparacao-se.png e comparacao-promax.png (app nativa à esquerda, web à direita)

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

async function capture(url, width, height, file, wait = 2800, mobile = true) {
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile,
    screenOrientation: { type: width > height ? "landscapePrimary" : "portraitPrimary", angle: width > height ? 90 : 0 } });
  await send("Page.navigate", { url });
  await sleep(wait);
  const shot = await send("Page.captureScreenshot", { format: "png" });
  await writeFile(join(OUT, file), Buffer.from(shot.data, "base64"));
  console.log(`capturas: docs/capturas/${file}`);
}

await capture(`${base}/index.html?demo=1`, 667, 375, "web-se-demo.png");
await capture(`${base}/index.html?demo=1`, 932, 430, "web-promax-demo.png");

// Comparação: a captura nativa e a web lado a lado, à mesma altura (página servida por /comparar).
const compare = (native, web, title) =>
  `${base}/comparar?native=${native}&web=${web}&title=${encodeURIComponent(title)}`;
await capture(compare("se-demo.png", "web-se-demo.png", "iPhone SE"), 1560, 470, "comparacao-se.png", 800, false);
await capture(compare("promax-demo.png", "web-promax-demo.png", "iPhone Pro Max"), 1880, 470, "comparacao-promax.png", 800, false);

if (errors.length) console.error("Erros na página:\n" + errors.join("\n"));
ws.close();
chrome.kill();
server.close();
process.exit(errors.length ? 1 : 0);
