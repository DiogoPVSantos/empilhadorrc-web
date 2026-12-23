// W4: todos os JS/CSS das páginas publicadas levam o mesmo `?v=<data>`, para a Bluefy não juntar
// ficheiros novos com módulos antigos guardados em cache.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { stamp, VERSION_PATTERN } from "../tools/versao.mjs";

const web = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const read = (path) => readFileSync(web(path), "utf8");

/** Módulos que `entry` importa, direta ou indiretamente (caminhos como "js/app.js"). */
function moduleGraph(entry) {
  const seen = new Set();
  const visit = (path) => {
    for (const [, spec] of read(path).matchAll(/(?:from|import)\s*["'](\.{1,2}\/[^"'?]+)["']/g)) {
      const dep = new URL(spec, `http://x/${path}`).pathname.slice(1);
      if (!seen.has(dep)) { seen.add(dep); visit(dep); }
    }
  };
  visit(entry);
  return seen;
}

function importMap(html) {
  const match = html.match(/<script type="importmap">([\s\S]*?)<\/script>/);
  assert.ok(match, "falta o <script type=\"importmap\">");
  return JSON.parse(match[1]).imports;
}

function checkPage(page, entry, extra) {
  const html = read(page);
  const versions = [...html.matchAll(/\?v=([^"']*)/g)].map((m) => m[1]);
  assert.ok(versions.length > 0, `${page}: sem ?v=`);
  const version = versions[0];
  assert.match(version, VERSION_PATTERN);
  assert.deepEqual(new Set(versions), new Set([version]), `${page}: versões diferentes`);

  assert.ok(html.includes(`src="${entry}?v=${version}"`), `${page}: ${entry} sem versão`);
  for (const path of extra) assert.ok(html.includes(`href="${path}?v=${version}"`), `${page}: ${path} sem versão`);

  const map = importMap(html);
  const modules = moduleGraph(entry);
  assert.ok(modules.size > 0);
  for (const path of modules) assert.equal(map[`./${path}`], `./${path}?v=${version}`, `${page}: ${path} fora do import map`);
  assert.equal(Object.keys(map).length, modules.size, `${page}: entradas a mais no import map`);
  // O import map tem de vir antes do primeiro módulo.
  assert.ok(html.indexOf('type="importmap"') < html.indexOf('type="module"'));
  return version;
}

test("index.html: CSS, main.js e todos os módulos com a mesma versão", () => {
  checkPage("index.html", "js/main.js", ["css/app.css"]);
});

test("teste.html: teste.js e w0.js com a mesma versão do controlador, e escondido dos motores de busca", () => {
  const version = checkPage("teste.html", "js/teste.js", []);
  assert.equal(version, checkPage("index.html", "js/main.js", ["css/app.css"]));
  assert.ok(read("teste.html").includes('<meta name="robots" content="noindex">'));
});

test("stamp troca todas as versões e mantém o resto", () => {
  const html = '<link href="css/app.css?v=20260101-0000"><script type="importmap">{"imports":{"./js/a.js":"./js/a.js?v=20260101-0000"}}</script>';
  assert.equal(
    stamp(html, "20261210-1530"),
    '<link href="css/app.css?v=20261210-1530"><script type="importmap">{"imports":{"./js/a.js":"./js/a.js?v=20261210-1530"}}</script>',
  );
  assert.throws(() => stamp(html, "ontem"));
});
