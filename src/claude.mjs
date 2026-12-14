// Como abrir o Claude Code num pty: achar o executável e montar os argumentos.

import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { posix, win32 } from 'node:path'

/**
 * Acha o executável. No Windows, um .exe roda direto; um .cmd/.bat (instalação pelo npm) roda pelo
 * cmd.exe, e aí o prompt inicial não vai como argumento (o cmd quebra texto com várias linhas):
 * ele é digitado assim que o Claude abre.
 * @returns {{ arquivo: string, prefixo: string[], promptComoArgumento: boolean }}
 */
export function resolverClaude(comando = 'claude', { env = process.env, plataforma = process.platform, existe = existsSync, casa = homedir() } = {}) {
  const c = String(comando || 'claude').trim()
  const win = plataforma === 'win32'
  const sep = win ? ';' : ':'
  const juntar = win ? win32.join : posix.join
  const absoluto = win ? win32.isAbsolute(c) : posix.isAbsolute(c)
  const exts = !win || /\.(exe|cmd|bat)$/i.test(c) ? [''] : ['.exe', '.cmd', '.bat']
  // PATH primeiro; depois onde os instaladores do Claude Code põem o executável, porque o VS Code
  // nem sempre herda o PATH atualizado (o instalador nativo usa ~/.local/bin, o npm usa %APPDATA%\npm)
  const dirs = absoluto
    ? ['']
    : [
        ...String(env.PATH ?? env.Path ?? '').split(sep).filter(Boolean),
        juntar(casa, '.local', 'bin'),
        juntar(casa, '.claude', 'local'),
        ...(win && env.APPDATA ? [juntar(env.APPDATA, 'npm')] : []),
        ...(win ? [] : ['/usr/local/bin', '/opt/homebrew/bin'])
      ]
  const candidatos = dirs.flatMap((d) => exts.map((e) => (d ? juntar(d, c + e) : c + e)))
  const achado = candidatos.find((p) => existe(p))
  if (!achado && absoluto) {
    throw Object.assign(new Error(`O Claude Code não está em ${c}: o arquivo não existe. Confira o caminho em Configurações.`), { code: 'sem_claude' })
  }
  if (!achado) {
    throw Object.assign(
      new Error(
        `Não achei o Claude Code ("${c}") no PATH nem em ${juntar(casa, '.local', 'bin')}. Instale o Claude Code ou ponha o caminho completo do executável na configuração atividades.claude.comando.`
      ),
      { code: 'sem_claude' }
    )
  }
  if (!win || /\.exe$/i.test(achado)) return { arquivo: achado, prefixo: [], promptComoArgumento: true }
  return { arquivo: env.ComSpec || 'cmd.exe', prefixo: ['/d', '/c', achado], promptComoArgumento: false }
}

/**
 * Argumentos do Claude. O prompt vai primeiro: --add-dir aceita vários valores e engoliria um
 * argumento solto depois dele.
 */
export function argumentosDoClaude({ prompt = null, sessionId, retomar = false, pastas = [], extras = [] }) {
  const args = []
  if (prompt) args.push(prompt)
  args.push(...extras)
  if (sessionId) args.push(retomar ? '--resume' : '--session-id', sessionId)
  for (const p of pastas) args.push('--add-dir', p)
  return args
}
