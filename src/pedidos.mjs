// Pedidos da IA: criar uma atividade ou vincular um worktree a uma atividade. O chat do Claude não escreve no atividades.json
// (a página aberta é quem grava nele); ele deixa um pedido em <pasta>/.pedidos/ com bin/atividade.mjs,
// e a página, que lê os pedidos de tempos em tempos, cria a atividade e apaga o pedido.
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'

export const pastaDosPedidos = (pasta) => join(pasta, '.pedidos')

/** Nomes de atividades que já existem no atividades.json da pasta e nos pedidos ainda não lidos. */
export function nomesEmUso(pasta) {
  const nomes = []
  let arquivos = []
  try {
    arquivos = readdirSync(pasta).filter((f) => f === 'atividades.json' || f.endsWith('.atividades'))
  } catch {}
  for (const f of arquivos) {
    try {
      for (const a of JSON.parse(readFileSync(join(pasta, f), 'utf8')).atividades ?? []) if (a?.nome) nomes.push(String(a.nome))
    } catch {}
  }
  for (const p of lerPedidos(pasta)) if (p.tipo === 'criar') nomes.push(p.nome)
  return nomes
}

function escrever(pasta, dados, agora) {
  mkdirSync(pastaDosPedidos(pasta), { recursive: true })
  const arquivo = `${agora}-${Math.random().toString(36).slice(2, 8)}.json`
  const destino = join(pastaDosPedidos(pasta), arquivo)
  writeFileSync(`${destino}.tmp`, JSON.stringify(dados, null, 2))
  renameSync(`${destino}.tmp`, destino)
  return { arquivo, ...dados }
}

export function gravarPedido(pasta, { nome, titulo = '', issue = '', pedido = '' }, agora = Date.now()) {
  const limpo = String(nome ?? '').trim()
  if (!limpo) throw new Error('informe o nome da atividade (--nome)')
  if (nomesEmUso(pasta).some((n) => n.trim().toLowerCase() === limpo.toLowerCase())) {
    throw new Error(`já existe uma atividade chamada ${limpo}; escolha outro nome`)
  }
  if (issue && !/^https?:\/\//i.test(String(issue).trim())) throw new Error('o link da issue precisa começar com https://')
  const dados = { tipo: 'criar', nome: limpo, titulo: String(titulo).trim(), issue: String(issue).trim(), pedido: String(pedido), em: new Date(agora).toISOString() }
  return escrever(pasta, dados, agora)
}

/** Pede para vincular o worktree em `path` à atividade `atividade` (que precisa existir ou estar pedida). */
export function gravarVinculo(pasta, { atividade, path }, agora = Date.now()) {
  const nome = String(atividade ?? '').trim()
  if (!nome) throw new Error('informe a atividade (--atividade)')
  if (!String(path ?? '').trim()) throw new Error('informe o caminho do worktree (--path)')
  const existente = nomesEmUso(pasta).find((n) => n.trim().toLowerCase() === nome.toLowerCase())
  if (!existente) throw new Error(`não existe atividade chamada ${nome}`)
  const dados = { tipo: 'vincular', atividade: existente, path: String(path).trim(), em: new Date(agora).toISOString() }
  return escrever(pasta, dados, agora)
}

export function lerPedidos(pasta) {
  let arquivos = []
  try {
    arquivos = readdirSync(pastaDosPedidos(pasta)).filter((f) => f.endsWith('.json')).sort()
  } catch {
    return []
  }
  const pedidos = []
  for (const arquivo of arquivos) {
    try {
      const d = JSON.parse(readFileSync(join(pastaDosPedidos(pasta), arquivo), 'utf8'))
      if (d?.tipo === 'vincular' && d.atividade && d.path) {
        pedidos.push({ arquivo, tipo: 'vincular', atividade: String(d.atividade), path: String(d.path), em: String(d.em ?? '') })
      } else if (d?.nome) {
        pedidos.push({ arquivo, tipo: 'criar', nome: String(d.nome), titulo: String(d.titulo ?? ''), issue: String(d.issue ?? ''), pedido: String(d.pedido ?? ''), em: String(d.em ?? '') })
      }
    } catch {}
  }
  return pedidos
}

export function apagarPedido(pasta, arquivo) {
  rmSync(join(pastaDosPedidos(pasta), basename(String(arquivo))), { force: true })
}
