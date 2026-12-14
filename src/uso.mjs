// Uso do plano (janela da sessão de 5 h e da semana), vindo da statusline do Claude Code.
// Desde a 2.1.80, o Claude Code manda à statusline, a cada resposta, um JSON com `rate_limits`
// (five_hour / seven_day: used_percentage, resets_at). Os chats da extensão rodam com uma
// statusline nossa (bin/statusline.mjs) que grava esses números em <pasta>/.uso/claude.json.
// O formato não é documentado: a leitura aceita variações (utilization, resets_at em texto).

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const pastaDoUso = (pasta) => join(pasta, '.uso')
export const arquivoDoUso = (pasta) => join(pastaDoUso(pasta), 'claude.json')
export const arquivoDeSettings = (pasta) => join(pastaDoUso(pasta), 'statusline-settings.json')

const numero = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

/** resets_at em segundos (número) ou texto (ISO): devolve ISO, ou null. */
export function quandoZera(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return new Date(v < 1e12 ? v * 1000 : v).toISOString()
  if (typeof v === 'string' && v.trim()) {
    const n = Number(v)
    if (Number.isFinite(n)) return quandoZera(n)
    const d = new Date(v)
    return Number.isNaN(d.getTime()) ? null : d.toISOString()
  }
  return null
}

/** Uma janela { usado (0-100), zeraEm (ISO) }, ou null se não der para ler. */
export function lerJanela(j) {
  if (!j || typeof j !== 'object') return null
  const usado = numero(j.used_percentage) ?? numero(j.utilization)
  if (usado === undefined) return null
  return { usado: Math.max(0, Math.min(100, usado)), zeraEm: quandoZera(j.resets_at) }
}

/** Do JSON que o Claude Code manda à statusline: { sessao, semana } ou null. */
export function usoDoPayload(payload) {
  const rl = payload?.rate_limits
  if (!rl || typeof rl !== 'object') return null
  const sessao = lerJanela(rl.five_hour)
  const semana = lerJanela(rl.seven_day)
  if (!sessao && !semana) return null
  return { sessao, semana }
}

export function lerUso(pasta) {
  try {
    const d = JSON.parse(readFileSync(arquivoDoUso(pasta), 'utf8'))
    return d && typeof d === 'object' ? d : null
  } catch {
    return null
  }
}

/**
 * Grava o uso, se mudou ou se a última gravação tem mais de `intervaloMs` (a statusline roda
 * várias vezes por segundo enquanto o Claude escreve). Devolve true se gravou.
 */
export function gravarUso(pasta, uso, { agora = new Date(), intervaloMs = 15000 } = {}) {
  if (!uso) return false
  const atual = lerUso(pasta)
  const igual = atual && JSON.stringify([atual.sessao, atual.semana]) === JSON.stringify([uso.sessao, uso.semana])
  if (igual && atual.atualizadoEm && agora - new Date(atual.atualizadoEm) < intervaloMs) return false
  mkdirSync(pastaDoUso(pasta), { recursive: true })
  const arq = arquivoDoUso(pasta)
  const tmp = `${arq}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify({ ...uso, atualizadoEm: agora.toISOString() }, null, 2) + '\n')
  renameSync(tmp, arq)
  return true
}

/**
 * Arquivo de settings passado ao Claude com --settings: só troca a statusline, e só nos chats
 * abertos pela extensão (a configuração do usuário fica como está).
 */
export function prepararSettings(pasta, comando) {
  mkdirSync(pastaDoUso(pasta), { recursive: true })
  const arq = arquivoDeSettings(pasta)
  const conteudo = JSON.stringify({ statusLine: { type: 'command', command: comando, padding: 0 } }, null, 2) + '\n'
  if (!existsSync(arq) || readFileSync(arq, 'utf8') !== conteudo) writeFileSync(arq, conteudo)
  return arq
}
