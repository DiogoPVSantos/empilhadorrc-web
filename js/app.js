// Junta a ligação, o motor de envio, os faders e o registo: tradução de App/AppModel.swift.
// Sem DOM: a interface (ui.js) só fala com isto e ouve `subscribe`. Testável no Node.

import { Command, ResponseParser } from "./protocol.js";
import { CommandSender } from "./sender.js";
import { ControlPanel, Control } from "./panel.js";
import { MessageLog, LogEntry } from "./log.js";
import { Ticker } from "./ticker.js";
import { isConnected } from "./connection.js";

export class AppModel {
  /** Desliga o filtro do registo (mostra PING e todas as linhas repetidas). */
  showAllMessages = false;
  /** `true` durante a pausa da buzina (~1 s depois de o BUZZER sair). */
  isHonking = false;
  log = new MessageLog();

  #listeners = new Set();
  #parser = new ResponseParser();
  #ticker;
  #isActive = true;
  #honkTimer = null;
  #setTimeout;
  #clearTimeout;
  #wakeLock;
  #wakeSentinel = null;
  #demoPoseApplied = false;

  /**
   * @param link     BleLink ou DemoLink
   * @param now      relógio em segundos (monotónico)
   * @param demo     modo demo: liga logo e põe os faders numa pose de exemplo
   * @param timers   `{ setTimeout, clearTimeout }` (injetáveis nos testes)
   * @param wakeLock `navigator.wakeLock` (ou nada): ecrã sempre ligado enquanto há ligação
   */
  constructor({ link, now, demo = false, timers = globalThis, wakeLock = globalThis.navigator?.wakeLock }) {
    this.link = link;
    this.isDemo = demo;
    this.#setTimeout = timers.setTimeout.bind(timers);
    this.#clearTimeout = timers.clearTimeout.bind(timers);
    this.#ticker = new Ticker({ setTimeout: this.#setTimeout, clearTimeout: this.#clearTimeout });
    this.#wakeLock = wakeLock ?? null;
    this.sender = new CommandSender(link, now);
    this.controls = new ControlPanel(this.sender);
    this.state = link.state;

    link.onLog = (text, kind) => this.#append(LogEntry.event(text, kind));
    link.onReceive = (bytes) => this.#receive(bytes);
    link.onStateChange = (state) => this.#connectionChanged(state);
    link.onReadyToSend = () => this.sender.transportIsReady();
    this.sender.onSent = (commands) => this.#sent(commands);
    this.controls.onChange = (control) => this.#emit("controls", control);

    if (demo) link.connect();
  }

  /** `fn(what, detail)` a cada mudança: "state", "log", "controls", "honk", "filter". Devolve o cancelamento. */
  subscribe(fn) {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  }

  get connected() {
    return isConnected(this.state);
  }

  get visibleLog() {
    return this.log.visibleEntries(this.showAllMessages);
  }

  // MARK: Ações

  /** Chamar **diretamente** no toque do botão (o Web Bluetooth exige-o). */
  connect() {
    return this.link.connect();
  }

  /** STOP antes de tudo o resto; o transporte espera que o STOP saia antes de cortar. */
  disconnect() {
    this.#stopSending();
    return this.link.disconnect();
  }

  send(command) {
    if (!this.connected) return;
    if (command.type === "stop") return this.emergencyStop();
    this.sender.send(command);
  }

  /** STOP: motores a 0 e tração e garfo de volta a 100. A inclinação fica. */
  emergencyStop() {
    if (!this.connected) return;
    this.sender.emergencyStop();
    this.controls.motorsStopped();
  }

  clearLog() {
    this.log.clear();
    this.#emit("log");
  }

  toggleShowAll() {
    this.showAllMessages = !this.showAllMessages;
    this.#emit("filter");
  }

  /**
   * Página visível e na horizontal? Se não (outra app, ecrã bloqueado, telemóvel na vertical)
   * → STOP e para o tique, como o `scenePhase` da app nativa.
   */
  setActive(active) {
    if (active === this.#isActive) return;
    this.#isActive = active;
    if (active) this.#startSendingIfPossible();
    else this.#stopSending();
    this.#updateWakeLock();
  }

  get isActive() {
    return this.#isActive;
  }

  // MARK: Interno

  #startSendingIfPossible() {
    if (!this.connected || !this.#isActive || this.sender.isRunning) return;
    this.sender.start();
    this.#ticker.start(CommandSender.tickInterval, () => {
      this.sender.tick();
      return this.sender.nextTickDelay;
    });
  }

  /** STOP (se estava a enviar), deixa de enviar e recentra tração e garfo. */
  #stopSending() {
    this.sender.pause();
    this.#ticker.stop();
    this.controls.motorsStopped();
  }

  #sent(commands) {
    const now = new Date();
    for (const command of commands) this.log.append(LogEntry.sent(command, now));
    this.#emit("log");
    if (commands.some((c) => c.type === "buzzer")) this.#startHonking();
  }

  #startHonking() {
    if (this.#honkTimer !== null) this.#clearTimeout(this.#honkTimer);
    this.isHonking = true;
    this.#emit("honk");
    this.#honkTimer = this.#setTimeout(() => {
      this.#honkTimer = null;
      this.isHonking = false;
      this.#emit("honk");
    }, CommandSender.buzzerPause * 1000);
  }

  #receive(bytes) {
    const now = new Date();
    for (const line of this.#parser.feed(bytes)) this.log.append(LogEntry.received(line, now));
    this.#emit("log");
  }

  #append(entry) {
    this.log.append(entry);
    this.#emit("log");
  }

  #connectionChanged(state) {
    this.state = state;
    if (isConnected(state)) {
      this.#startSendingIfPossible();
      if (this.isDemo && !this.#demoPoseApplied) this.#applyDemoPose();
    } else {
      // Ligação já perdida: já não dá para enviar o STOP. O watchdog do firmware para em ≤ 1 s.
      this.sender.halt();
      this.#ticker.stop();
      this.#parser.reset();
      this.controls.resetSprings();
      if (this.#honkTimer !== null) this.#clearTimeout(this.#honkTimer);
      this.#honkTimer = null;
      this.isHonking = false;
    }
    this.#updateWakeLock();
    this.#emit("state", state);
  }

  /** Ecrã sempre ligado enquanto há ligação e a página está ativa. Sem Wake Lock API: ignora. */
  async #updateWakeLock() {
    const want = this.connected && this.#isActive;
    try {
      if (want && !this.#wakeSentinel && this.#wakeLock?.request) {
        this.#wakeSentinel = await this.#wakeLock.request("screen");
        this.#wakeSentinel?.addEventListener?.("release", () => { this.#wakeSentinel = null; });
      } else if (!want && this.#wakeSentinel) {
        const sentinel = this.#wakeSentinel;
        this.#wakeSentinel = null;
        await sentinel.release();
      }
    } catch {
      this.#wakeSentinel = null; // sem autorização ou página escondida: ignora sem erro
    }
  }

  /** Valores falsos para o modo demo (só na 1.ª ligação): faders fora do centro e um STATUS na consola. */
  #applyDemoPose() {
    this.#demoPoseApplied = true;
    this.controls.change(Control.drive, 160);
    this.controls.change(Control.lift, 70);
    this.controls.change(Control.steering, 64);
    this.controls.change(Control.tilt, 130);
    this.sender.send(Command.status);
  }

  #emit(what, detail) {
    for (const fn of this.#listeners) fn(what, detail);
  }
}
