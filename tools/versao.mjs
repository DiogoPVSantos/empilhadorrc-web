// W4: põe `?v=<data>` em todos os JS/CSS de index.html e teste.html, para o iPhone não usar
// ficheiros antigos da cache. Os módulos importados entre si recebem a versão por um import map
// (gerado aqui a partir dos `import`), por isso os ficheiros .js não mudam.
//
//   node web/tools/versao.mjs            → versão = agora (AAAAMMDD-HHMM)
//   node web/tools/versao.mjs 20261210-1530
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const VERSION_PATTERN = /^\d{8}-\d{4}$/;

/** Troca todas as `?v=…` de `html` por `version`. */
export function stamp(html, version) {
  if (!VERSION_PATTERN.test(version)) throw new Error(`versão inválida: ${version} (usar AAAAMMDD-HHMM)`);
  return html.replace(/\?v=[^"'\s]*/g, `?v=${version}`);
}

export function currentVersion(date = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}`;
}

const web = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const read = (path) => readFileSync(web(path), "utf8");

/** Módulos que `entry` importa, direta ou indiretamente, por ordem alfabética. */
export function moduleGraph(entry, load = read) {
  const seen = new Set();
  const visit = (path) => {
    for (const [, spec] of load(path).matchAll(/(?:from|import)\s*["'](\.{1,2}\/[^"'?]+)["']/g)) {
      const dep = new URL(spec, `http://x/${path}`).pathname.slice(1);
      if (!seen.has(dep)) { seen.add(dep); visit(dep); }
    }
  };
  visit(entry);
  return [...seen].sort();
}

function importMapTag(modules, version, indent) {
  const lines = modules.map((path) => `${indent}    "./${path}": "./${path}?v=${version}"`);
  return `<script type="importmap">\n${indent}{ "imports": {\n${lines.join(",\n")}\n${indent}} }\n${indent}</script>`;
}

/** Atualiza (ou cria, antes do script do módulo) o import map e as versões de uma página. */
export function versionPage(html, entry, version, load = read) {
  const tag = importMapTag(moduleGraph(entry, load), version, "  ");
  const existing = /<script type="importmap">[\s\S]*?<\/script>/;
  const withMap = existing.test(html)
    ? html.replace(existing, tag)
    : html.replace(/^(\s*)<script type="module"/m, (all, indent) => `${indent}${tag}\n${all}`);
  return stamp(withMap, version);
}

const PAGES = [["index.html", "js/main.js"], ["teste.html", "js/teste.js"]];

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const version = process.argv[2] ?? currentVersion();
  for (const [page, entry] of PAGES) {
    writeFileSync(web(page), versionPage(read(page), entry, version));
    console.log(`${page}: ?v=${version}`);
  }
}
