// Consola como painel por cima (próprio da web): abre à mão (ícone de terminal no topo) ou ao
// carregar em Status/Help, para se verem as respostas. Só diz se a consola se vê: o registo é do
// AppModel e continua a ser guardado com o painel fechado.

/** Comandos cujas respostas se querem ler logo: o botão abre a consola. */
const OPENS_CONSOLE = new Set(["status", "help"]);

export const opensConsole = (command) => OPENS_CONSOLE.has(command.type);

export class ConsoleSheet {
  isOpen = false;
  /** `fn(isOpen)` quando abre ou fecha. */
  onChange = null;

  open() { this.#set(true); }
  close() { this.#set(false); }
  toggle() { this.#set(!this.isOpen); }

  /** Depois de um botão do topo: Status e Help abrem a consola (nunca a fecham). */
  commandSent(command) {
    if (opensConsole(command)) this.open();
  }

  #set(open) {
    if (open === this.isOpen) return;
    this.isOpen = open;
    this.onChange?.(open);
  }
}
