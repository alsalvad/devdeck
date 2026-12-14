// Vista "Terminal" de um chat: o xterm de verdade dentro da página, ligado ao pty do chat na extensão.
// O elemento do xterm é um só e sobrevive aos redesenhos da página: render() o põe de volta no lugar
// (#chat-term) a cada vez. Trocar de chat troca o terminal; esconder desliga o fluxo de dados.

const Terminal = window.Terminal
const FitAddon = window.FitAddon?.FitAddon

function tema() {
  const css = getComputedStyle(document.body)
  const v = (nome, padrao) => css.getPropertyValue(nome).trim() || padrao
  return {
    background: v('--vscode-terminal-background', '') || v('--vscode-editor-background', '#1e1e1e'),
    foreground: v('--vscode-terminal-foreground', '') || v('--vscode-editor-foreground', '#cccccc'),
    cursor: v('--vscode-terminalCursor-foreground', '#ffffff'),
    selectionBackground: v('--vscode-terminal-selectionBackground', '#264f78'),
    black: v('--vscode-terminal-ansiBlack', '#000000'),
    red: v('--vscode-terminal-ansiRed', '#cd3131'),
    green: v('--vscode-terminal-ansiGreen', '#0dbc79'),
    yellow: v('--vscode-terminal-ansiYellow', '#e5e510'),
    blue: v('--vscode-terminal-ansiBlue', '#2472c8'),
    magenta: v('--vscode-terminal-ansiMagenta', '#bc3fbc'),
    cyan: v('--vscode-terminal-ansiCyan', '#11a8cd'),
    white: v('--vscode-terminal-ansiWhite', '#e5e5e5'),
    brightBlack: v('--vscode-terminal-ansiBrightBlack', '#666666'),
    brightRed: v('--vscode-terminal-ansiBrightRed', '#f14c4c'),
    brightGreen: v('--vscode-terminal-ansiBrightGreen', '#23d18b'),
    brightYellow: v('--vscode-terminal-ansiBrightYellow', '#f5f543'),
    brightBlue: v('--vscode-terminal-ansiBrightBlue', '#3b8eea'),
    brightMagenta: v('--vscode-terminal-ansiBrightMagenta', '#d670d6'),
    brightCyan: v('--vscode-terminal-ansiBrightCyan', '#29b8db'),
    brightWhite: v('--vscode-terminal-ansiBrightWhite', '#e5e5e5')
  }
}

function criarVista() {
  const host = document.createElement('div')
  host.className = 'xterm-host'
  let term = null
  let fit = null
  let atual = null // terminalId mostrado
  let desligar = []
  let observador = null

  function desmontar() {
    if (atual) ponte.pedir('pty.desanexar', { terminalId: atual }).catch(() => {})
    for (const f of desligar) f()
    desligar = []
    term?.dispose()
    term = null
    fit = null
    atual = null
  }

  function ajustar() {
    if (!term || !fit || !host.isConnected || host.clientWidth < 20) return
    try {
      fit.fit()
    } catch {}
  }

  async function montar(terminalId) {
    desmontar()
    if (!Terminal) {
      host.textContent = 'O xterm não carregou nesta página.'
      return
    }
    atual = terminalId
    const fonte = getComputedStyle(document.body).getPropertyValue('--vscode-editor-font-family').trim()
    term = new Terminal({
      cursorBlink: true,
      scrollback: 5000,
      fontSize: 13,
      fontFamily: fonte || "Consolas, 'Courier New', monospace",
      theme: tema(),
      allowProposedApi: true
    })
    fit = FitAddon ? new FitAddon() : null
    if (fit) term.loadAddon(fit)
    term.open(host)
    const eu = term
    // chega antes da tela inicial: guarda e escreve depois dela
    let fila = []
    desligar.push(
      ponte.on('pty.dados', ({ terminalId: id, dados }) => {
        if (id !== terminalId || term !== eu) return
        if (fila) fila.push(dados)
        else term.write(dados)
      }),
      ponte.on('pty.saiu', ({ terminalId: id }) => {
        if (id === terminalId && term === eu) term.write('\r\n\x1b[2m[o processo deste chat terminou]\x1b[0m\r\n')
      })
    )
    term.onData((d) => ponte.pedir('pty.escrever', { terminalId, dados: d }).catch(() => {}))
    term.onResize(({ cols, rows }) => ponte.pedir('pty.redimensionar', { terminalId, cols, rows }).catch(() => {}))
    try {
      const r = await ponte.pedir('pty.anexar', { terminalId })
      if (term !== eu) return
      if (r.tamanho) term.resize(r.tamanho.cols, r.tamanho.rows)
      term.write(r.tela || '')
      for (const d of fila) term.write(d)
      fila = null
      if (!r.vivo) term.write('\r\n\x1b[2m[este chat foi encerrado]\x1b[0m\r\n')
    } catch (e) {
      fila = null
      term.write(`\r\n[não consegui ligar o terminal: ${e.message}]\r\n`)
    }
    requestAnimationFrame(() => {
      ajustar()
      term?.focus()
    })
  }

  return {
    mostrar(lugar, terminalId) {
      if (host.parentElement !== lugar) lugar.append(host)
      if (!observador) {
        observador = new ResizeObserver(() => ajustar())
        observador.observe(host)
      }
      if (atual !== terminalId) montar(terminalId)
      else requestAnimationFrame(ajustar)
    },
    esconder() {
      if (atual) desmontar()
      host.remove()
    },
    ajustar
  }
}

export const vistaTerminal = criarVista()
