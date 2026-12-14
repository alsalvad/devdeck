// Histórico da atividade a partir das conversas que o Claude Code grava em
// ~/.claude/projects/<pasta com / trocado por ->/<sessão>.jsonl. Cada linha é um evento; os que
// interessam são "user" (o que você pediu) e "assistant" (texto da resposta e ferramentas usadas).
// O formato não é documentado como API estável: tudo aqui é tolerante e ignora o que não reconhece.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const FERRAMENTAS_DE_EDICAO = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])
const MAX_PEDIDO = 700
const MAX_RESPOSTA = 1200
const MAX_SESSOES_POR_PASTA = 60

export const pastaDoClaude = () => process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')

/** Pastas de ~/.claude/projects que podem ser as de `caminho` (o nome mudou entre versões). */
export function pastasDeConversa(caminho, base = join(pastaDoClaude(), 'projects')) {
  const nomes = new Set([caminho.replace(/[^a-zA-Z0-9]/g, '-'), caminho.replace(/[/.]/g, '-'), caminho.replace(/[/._]/g, '-')])
  return [...nomes].map((n) => join(base, n)).filter((p) => existsSync(p))
}

function textoDoPedido(conteudo) {
  let texto
  if (typeof conteudo === 'string') texto = conteudo
  else if (Array.isArray(conteudo)) {
    if (conteudo.some((c) => c?.type === 'tool_result')) return null
    texto = conteudo
      .filter((c) => c?.type === 'text')
      .map((c) => c.text)
      .join('\n')
  } else return null
  texto = texto
    .replace(/<pasted_content[^>]*>|<\/pasted_content>/g, '')
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '')
    .trim()
  if (!texto) return null
  // comandos internos (/clear, saída de comando local, avisos do sistema) não são pedidos
  if (/^<(command-name|command-message|local-command|bash-|task-notification)/.test(texto)) return null
  if (texto.startsWith('Caveat:') || texto.startsWith('This session is being continued from a previous conversation')) return null
  return texto
}

const cortar = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s)

/**
 * Turnos de uma sessão: [{ em, pedido, resposta, arquivos[], sessionId, branch }].
 * `branch` filtra pelo gitBranch gravado em cada evento (pastas que não são worktree próprio).
 */
export function turnosDoTexto(texto, { branch } = {}) {
  const turnos = []
  let atual = null
  for (const linha of texto.split('\n')) {
    if (!linha) continue
    let d
    try {
      d = JSON.parse(linha)
    } catch {
      continue
    }
    if (d.isSidechain || d.isMeta || d.isCompactSummary) continue
    if (d.type !== 'user' && d.type !== 'assistant') continue
    if (branch && d.gitBranch && d.gitBranch !== branch) {
      atual = null
      continue
    }
    const conteudo = d.message?.content
    if (d.type === 'user') {
      const pedido = textoDoPedido(conteudo)
      if (pedido == null) continue
      atual = { em: d.timestamp ?? null, pedido: cortar(pedido, MAX_PEDIDO), resposta: '', arquivos: [], sessionId: d.sessionId ?? null }
      turnos.push(atual)
      continue
    }
    if (!atual || !Array.isArray(conteudo)) continue
    for (const c of conteudo) {
      if (c?.type === 'text' && c.text?.trim()) atual.resposta = cortar(c.text.trim(), MAX_RESPOSTA)
      if (c?.type === 'tool_use' && FERRAMENTAS_DE_EDICAO.has(c.name)) {
        const f = c.input?.file_path ?? c.input?.notebook_path
        if (f && !atual.arquivos.includes(f)) atual.arquivos.push(f)
      }
    }
    atual.fimEm = d.timestamp ?? atual.fimEm
  }
  return turnos
}

// Cache por arquivo: só relê a sessão que mudou.
const cache = new Map()
function turnosDoArquivo(arquivo, opcoes) {
  let st
  try {
    st = statSync(arquivo)
  } catch {
    return []
  }
  const chave = `${arquivo}|${opcoes.branch ?? ''}`
  const c = cache.get(chave)
  if (c && c.mtimeMs === st.mtimeMs && c.size === st.size) return c.turnos
  let turnos = []
  try {
    turnos = turnosDoTexto(readFileSync(arquivo, 'utf8'), opcoes)
  } catch {}
  cache.set(chave, { mtimeMs: st.mtimeMs, size: st.size, turnos })
  return turnos
}

function sessoesDaPasta(pasta) {
  try {
    return readdirSync(pasta)
      .filter((f) => f.endsWith('.jsonl'))
      .map((f) => ({ f: join(pasta, f), m: statSync(join(pasta, f)).mtimeMs }))
      .sort((a, b) => b.m - a.m)
      .slice(0, MAX_SESSOES_POR_PASTA)
      .map((x) => x.f)
  } catch {
    return []
  }
}

/** Projetos que um turno do orquestrador tocou, pelo caminho dos arquivos editados. */
function projetosTocados(arquivos, worktrees) {
  const nomes = new Set()
  for (const f of arquivos) {
    const w = worktrees.find((w) => w.path && (f === w.path || f.startsWith(w.path.replace(/\/$/, '') + '/')))
    if (w) nomes.add(w.projeto)
  }
  return [...nomes]
}

/**
 * Histórico de uma atividade, do mais novo para o mais antigo:
 *   - conversas em cada worktree (filtradas pela branch do worktree);
 *   - conversas dos chats da atividade (pelas sessões guardadas em atividade.chats).
 */
export function historicoDaAtividade({ atividade, pastaAtividades, base }) {
  const itens = []
  const worktrees = atividade.worktrees ?? []
  for (const w of worktrees) {
    if (!w.path) continue
    for (const pasta of pastasDeConversa(w.path, base)) {
      for (const arq of sessoesDaPasta(pasta)) {
        for (const t of turnosDoArquivo(arq, { branch: w.branch || undefined })) {
          itens.push({ ...t, projeto: w.projeto, origem: 'worktree', projetos: [w.projeto] })
        }
      }
    }
  }
  const chats = (atividade.chats ?? []).filter((c) => c.sessionId)
  if (chats.length) {
    for (const c of chats) {
      // o chat roda na pasta das atividades (orquestrador) ou no worktree de um projeto (cwd)
      const cwd = c.cwd || (/[\\/]/.test(String(c.workspaceId ?? '')) ? c.workspaceId : pastaAtividades)
      if (!cwd) continue
      for (const pasta of pastasDeConversa(cwd, base)) {
        const arq = join(pasta, `${c.sessionId}.jsonl`)
        if (!existsSync(arq)) continue
        for (const t of turnosDoArquivo(arq, {})) {
          itens.push({ ...t, projeto: 'atividade', origem: c.nome, projetos: projetosTocados(t.arquivos, worktrees) })
        }
      }
    }
  }
  // a mesma sessão pode aparecer por duas pastas candidatas: tira repetidos
  const vistos = new Set()
  return itens
    .filter((t) => {
      const k = `${t.sessionId}|${t.em}|${t.pedido.slice(0, 40)}`
      if (vistos.has(k)) return false
      vistos.add(k)
      return true
    })
    .sort((a, b) => String(b.em).localeCompare(String(a.em)))
}
