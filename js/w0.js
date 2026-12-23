// Fase W0: lógica da página de teste (sem DOM nem Bluetooth, testável no Node).
//
// O firmware (firmware/EmpilhadorRC.ino) é a referência:
// - cada escrita é posta, carácter a carácter, numa fila de 512 e partida por '\n';
// - cada resposta chega numa notificação própria, sem '\n';
// - STATUS responde com 6 linhas; ServoA responde "OK: ServoA = <ângulo remapeado 80..110>".

/** Nordic UART Service, como no firmware e no BLE/BLEManager.swift. */
export const NUS = Object.freeze({
  service: "6e400001-b5a3-f393-e0a9-e50e24dcca9e",
  rx: "6e400002-b5a3-f393-e0a9-e50e24dcca9e", // página → ESP32 (WRITE | WRITE_NR)
  tx: "6e400003-b5a3-f393-e0a9-e50e24dcca9e", // ESP32 → página (NOTIFY)
});

export const DEVICE_NAME = "EmpilhadorRC";

/** Linhas que o STATUS devolve, por ordem (PrintStatus no firmware). */
export const STATUS_PREFIXES = Object.freeze([
  "MotorA: ",
  "MotorB: ",
  "ServoA: ",
  "ServoB: ",
  "BLE Connected: ",
  "Watchdog: ",
]);

const encoder = new TextEncoder();

/** Tamanho em bytes (UTF-8) do que vai numa escrita. */
export function byteLength(text) {
  return encoder.encode(text).length;
}

/** Os três testes da Fase W0. `expected` = respostas que têm de voltar, uma por notificação. */
export const TESTS = Object.freeze({
  status: {
    label: "STATUS",
    payload: "STATUS\n",
    expected: STATUS_PREFIXES.map((prefix) => ({ name: prefix.trim(), matches: (l) => l.startsWith(prefix) })),
  },
  ping5: {
    label: "PING ×5 numa escrita",
    payload: "PING\n".repeat(5),
    expected: Array.from({ length: 5 }, () => ({ name: "OK: PING", matches: (l) => l === "OK: PING" })),
  },
  multi: {
    label: "4×ServoA + STATUS numa escrita",
    payload: "ServoA, 90\n".repeat(4) + "STATUS\n",
    expected: [
      ...Array.from({ length: 4 }, () => ({ name: "OK: ServoA", matches: (l) => l.startsWith("OK: ServoA = ") })),
      ...STATUS_PREFIXES.map((prefix) => ({ name: prefix.trim(), matches: (l) => l.startsWith(prefix) })),
    ],
  },
});

/**
 * Compara as linhas recebidas com as esperadas (cada linha esperada só conta uma vez).
 * Linhas que não são deste teste (ex.: o WARNING do watchdog) ficam em `other`.
 */
export function tally(test, lines) {
  const pending = [...test.expected];
  const other = [];
  let got = 0;
  for (const line of lines) {
    const index = pending.findIndex((e) => e.matches(line));
    if (index >= 0) {
      pending.splice(index, 1);
      got += 1;
    } else {
      other.push(line);
    }
  }
  return {
    expected: test.expected.length,
    got,
    missing: pending.map((e) => e.name),
    other,
    complete: pending.length === 0,
  };
}

/** Frase curta com o resultado de um teste, para a caixa de registo. */
export function verdict(test, result, { bytes, method, error } = {}) {
  const head = `${test.label} (${bytes} bytes, ${method})`;
  if (error) return `${head}: a escrita falhou (${error}).`;
  const base = `${head}: voltaram ${result.got} de ${result.expected} respostas`;
  if (result.complete) return `${base}. Chegou tudo.`;
  return `${base}. Faltam: ${summarizeNames(result.missing)}.`;
}

function summarizeNames(names) {
  const counts = new Map();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [...counts].map(([name, n]) => (n > 1 ? `${n}× ${name}` : name)).join(", ");
}

/** Mostra os '\n' de uma escrita como "⏎", para se ver o que sai. */
export function visible(text) {
  return text.replaceAll("\r", "␍").replaceAll("\n", "⏎");
}

/** Linha da caixa de registo: "HH:MM:SS.mmm › texto". */
export function formatEntry(direction, text, date = new Date()) {
  const symbol = { tx: "›", rx: "‹", info: "•", error: "!" }[direction] ?? "•";
  const pad = (n, w = 2) => String(n).padStart(w, "0");
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`;
  return `${time} ${symbol} ${text}`;
}

/** É o aviso que o watchdog do ESP32 manda 1 s depois do último comando? */
export function isWatchdogWarning(line) {
  return line.startsWith("WARNING: Communication timeout");
}

/** Resumo em Markdown para copiar para web/NOTAS-BLUEFY.md. */
export function summaryMarkdown(facts) {
  const yesNo = (v) => (v === true ? "sim" : v === false ? "não" : "não testado");
  const line = (key) => facts.results?.[key] ?? "não testado";
  return [
    `### ${facts.browser ?? "Browser desconhecido"}`,
    "",
    `- User agent: \`${facts.userAgent ?? "?"}\``,
    `- \`writeValueWithoutResponse\` existe: ${yesNo(facts.hasWithoutResponse)}`,
    `- \`writeValueWithResponse\` existe: ${yesNo(facts.hasWithResponse)}`,
    `- Propriedades da RX: ${facts.rxProperties ?? "?"}`,
    `- \`startNotifications\` funciona: ${yesNo(facts.notifications)}`,
    `- STATUS: ${line("status")}`,
    `- PING ×5 (25 bytes): ${line("ping5")}`,
    `- 4×ServoA + STATUS (${byteLength(TESTS.multi.payload)} bytes): ${line("multi")}`,
  ].join("\n");
}

/** Nome curto do browser a partir do user agent (só para o resumo). */
export function browserName(userAgent = "") {
  if (/Bluefy/i.test(userAgent)) return "Bluefy (iPhone)";
  if (/WebBLE/i.test(userAgent)) return "WebBLE (iPhone)";
  if (/CriOS/i.test(userAgent)) return "Chrome (iOS)";
  if (/Edg\//.test(userAgent)) return "Edge";
  if (/Chrome\//.test(userAgent)) return /Macintosh/.test(userAgent) ? "Chrome (Mac)" : "Chrome";
  if (/iPhone|iPad/.test(userAgent)) return "Browser iOS (WebKit)";
  if (/Safari\//.test(userAgent)) return "Safari";
  return "Browser desconhecido";
}
