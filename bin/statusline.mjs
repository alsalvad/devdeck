#!/usr/bin/env node
// Statusline dos chats da extensão. O Claude Code roda este comando a cada resposta, com um JSON
// no stdin. Aqui:
//   1. o uso do plano (rate_limits) vai para <pasta>/.uso/claude.json, que a extensão mostra;
//   2. a statusline que a pessoa já tinha (projeto ou usuário) roda com o mesmo JSON, e a saída
//      dela é a nossa: o rodapé do terminal fica igual ao de fora da extensão.
// Uso: node bin/statusline.mjs --pasta <pasta dos dados> [--sem-repassar]

import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { gravarUso, usoDoPayload } from '../src/uso.mjs'

const args = process.argv.slice(2)
const pasta = args[args.indexOf('--pasta') + 1]
const repassar = !args.includes('--sem-repassar')

let entrada = ''
try {
  entrada = readFileSync(0, 'utf8')
} catch {}

let payload = null
try {
  payload = JSON.parse(entrada)
} catch {}

if (pasta && args.includes('--pasta')) {
  try {
    gravarUso(pasta, usoDoPayload(payload))
  } catch {}
}

// A statusline configurada fora da extensão: projeto (local, depois compartilhado), depois usuário.
function statuslineDaPessoa(cwd) {
  const lugares = [
    cwd && join(cwd, '.claude', 'settings.local.json'),
    cwd && join(cwd, '.claude', 'settings.json'),
    join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'settings.json')
  ].filter(Boolean)
  for (const arq of lugares) {
    try {
      const cmd = JSON.parse(readFileSync(arq, 'utf8'))?.statusLine?.command
      if (typeof cmd === 'string' && cmd.trim() && !cmd.includes('statusline.mjs')) return cmd
    } catch {}
  }
  return null
}

if (repassar) {
  const cmd = statuslineDaPessoa(payload?.workspace?.current_dir ?? payload?.cwd)
  if (cmd) {
    // o Claude Code roda statuslines num shell POSIX (no Windows, o Git Bash): este script também
    const shell = process.platform === 'win32' ? process.env.SHELL || 'bash' : process.env.SHELL || '/bin/sh'
    const r = spawnSync(shell, ['-c', cmd], { input: entrada, encoding: 'utf8', timeout: 5000, windowsHide: true })
    if (r.stdout) process.stdout.write(r.stdout)
  }
}
