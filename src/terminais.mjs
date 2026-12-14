// Terminais dos chats: cada chat é um processo (o Claude) num pty da extensão. Uma tela headless
// (xterm) guarda o que ele mostra, para a interface customizada (cópia em texto + botões) e para
// reapresentar a tela quando a página abre o terminal de verdade (xterm na página) ou quando um
// terminal nativo do VS Code espelha o mesmo processo.
// Sem vscode: o pty e a tela são injetados, então os testes usam um pty falso.

import { EventEmitter } from 'node:events'
import { estadoDaTela, menuNaTela, opcoesNaTela, segundoPlanoNaTela } from './chat.mjs'

let contador = 0
const novoId = () => `t${Date.now().toString(36)}${(contador++).toString(36)}`

export class Terminais extends EventEmitter {
  /**
   * @param {{ pty: { spawn: Function } | null, Terminal: any, SerializeAddon: any, log?: (s: string) => void }} p
   */
  constructor({ pty, Terminal, SerializeAddon, log = () => {} }) {
    super()
    this.setMaxListeners(0)
    this.pty = pty
    this.Terminal = Terminal
    this.SerializeAddon = SerializeAddon
    this.log = log
    /** @type {Map<string, any>} */
    this.sessoes = new Map()
  }

  /**
   * Abre um processo num pty. `textoDepois`: texto digitado assim que o processo estiver pronto
   * (para quando o prompt inicial não pode ir como argumento).
   */
  abrir({ nome, cwd, arquivo, args = [], env = {}, cols = 120, rows = 36, textoDepois = null, meta = {} }) {
    if (!this.pty) throw Object.assign(new Error('Não achei o node-pty do VS Code: os chats não podem abrir neste ambiente.'), { code: 'sem_pty' })
    const id = novoId()
    const proc = this.pty.spawn(arquivo, args, {
      name: 'xterm-256color',
      cols,
      rows,
      cwd,
      env: { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor', ...env }
    })
    const tela = new this.Terminal({ cols, rows, scrollback: 2000, allowProposedApi: true })
    const serial = new this.SerializeAddon()
    tela.loadAddon(serial)
    const s = { id, nome, cwd, proc, tela, serial, vivo: true, estado: null, trabalhou: false, cols, rows, criadoEm: new Date().toISOString(), meta, codigo: null }
    this.sessoes.set(id, s)
    proc.onData((dados) => {
      tela.write(dados)
      this.emit('dados', id, dados)
      this.agendarEstado(s)
    })
    proc.onExit(({ exitCode }) => {
      s.vivo = false
      s.codigo = exitCode
      this.emit('saiu', id, exitCode)
      this.emit('estado', id, this.estado(id))
    })
    if (textoDepois) this.digitarQuandoPronto(s, textoDepois)
    return { id, cwd }
  }

  // O estado (trabalhando, esperando você, pronto) é lido da tela pouco depois de cada saída.
  agendarEstado(s) {
    if (s.timerEstado) return
    s.timerEstado = setTimeout(() => {
      s.timerEstado = null
      const antes = s.estado
      const linhas = this.linhas(s.id, 60)
      s.estado = estadoDaTela(linhas, { trabalhou: s.trabalhou })
      if (s.estado === 'working') s.trabalhou = true
      if (s.estado !== antes) this.emit('estado', s.id, this.estado(s.id))
    }, 250)
  }

  // Espera a tela parar de mudar (o Claude terminou de desenhar) e digita o texto.
  digitarQuandoPronto(s, texto, { limiteMs = 30000, quietoMs = 1200 } = {}) {
    const inicio = Date.now()
    let ultimo = Date.now()
    const marcar = (id) => {
      if (id === s.id) ultimo = Date.now()
    }
    this.on('dados', marcar)
    const checar = () => {
      if (!s.vivo) return this.off('dados', marcar)
      const quieto = Date.now() - ultimo > quietoMs
      if ((quieto && Date.now() - inicio > 1500) || Date.now() - inicio > limiteMs) {
        this.off('dados', marcar)
        this.enviarTexto(s.id, texto, true)
        return
      }
      setTimeout(checar, 300)
    }
    setTimeout(checar, 800)
  }

  existe(id) {
    return this.sessoes.has(id)
  }

  vivo(id) {
    return Boolean(this.sessoes.get(id)?.vivo)
  }

  /** Linhas da tela (texto puro), da mais antiga para a mais nova. */
  linhas(id, max = 400) {
    const s = this.sessoes.get(id)
    if (!s) return []
    const b = s.tela.buffer.active
    const fim = b.length
    const linhas = []
    for (let i = Math.max(0, fim - max); i < fim; i++) linhas.push(b.getLine(i)?.translateToString(true) ?? '')
    while (linhas.length && linhas.at(-1).trim() === '') linhas.pop()
    return linhas
  }

  /** O que a interface customizada mostra: tela, opções numeradas, segundo plano e estado. */
  ler(id, max = 400) {
    const s = this.sessoes.get(id)
    if (!s) return { vivo: false, motivo: 'terminal não existe mais (o VS Code reiniciou ou ele foi fechado)' }
    const lines = this.linhas(id, max)
    if (!s.vivo) return { vivo: false, lines, motivo: `o processo terminou${s.codigo != null ? ` (código ${s.codigo})` : ''}` }
    const numeradas = opcoesNaTela(lines)
    const opcoes = numeradas.length ? numeradas : menuNaTela(lines)
    return { vivo: true, lines, opcoes, fundo: segundoPlanoNaTela(lines), estado: s.estado, sessionId: s.meta.sessionId ?? null }
  }

  estado(id) {
    const s = this.sessoes.get(id)
    if (!s) return { vivo: false, estado: null }
    const fundo = s.vivo ? segundoPlanoNaTela(this.linhas(id, 30)) : undefined
    return { vivo: s.vivo, estado: s.estado, sessionId: s.meta.sessionId ?? null, fundo, cwd: s.cwd }
  }

  /** Tela atual como sequência de escape, para quem abre o terminal depois (xterm da página, terminal nativo). */
  serializar(id) {
    const s = this.sessoes.get(id)
    if (!s) return ''
    try {
      return s.serial.serialize({ scrollback: 1000 })
    } catch {
      return this.linhas(id).join('\r\n')
    }
  }

  tamanho(id) {
    const s = this.sessoes.get(id)
    return s ? { cols: s.cols, rows: s.rows } : null
  }

  escrever(id, dados) {
    const s = this.sessoes.get(id)
    if (!s?.vivo) throw Object.assign(new Error('o terminal deste chat já fechou'), { code: 'terminal_fechado' })
    s.proc.write(dados)
  }

  /**
   * Digita um texto e, se pedido, Enter. O Enter vai separado, um instante depois: junto do texto,
   * o Claude Code trata tudo como colagem e o Enter vira quebra de linha.
   */
  enviarTexto(id, texto, enter = false) {
    this.escrever(id, String(texto ?? ''))
    if (enter) setTimeout(() => this.sessoes.get(id)?.vivo && this.sessoes.get(id).proc.write('\r'), 120)
  }

  redimensionar(id, cols, rows) {
    const s = this.sessoes.get(id)
    if (!s?.vivo || !(cols > 1 && rows > 1)) return
    if (s.cols === cols && s.rows === rows) return
    s.cols = cols
    s.rows = rows
    try {
      s.proc.resize(cols, rows)
      s.tela.resize(cols, rows)
    } catch (e) {
      this.log(`resize ${id}: ${e?.message ?? e}`)
    }
  }

  fechar(id) {
    const s = this.sessoes.get(id)
    if (!s) return
    if (s.vivo) {
      try {
        s.proc.kill()
      } catch {}
    }
    s.vivo = false
    this.sessoes.delete(id)
    try {
      s.tela.dispose()
    } catch {}
    this.emit('estado', id, { vivo: false, estado: null })
  }

  /** Sessões vivas com o cwd dado (para a situação de cada worktree). */
  noCaminho(cwd, mesmo) {
    return [...this.sessoes.values()].filter((s) => s.vivo && mesmo(s.cwd, cwd))
  }

  fecharTodos() {
    for (const id of [...this.sessoes.keys()]) this.fechar(id)
  }
}
