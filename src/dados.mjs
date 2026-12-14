// O "banco de dados" da extensão: arquivos JSON numa pasta (por padrão ~/atividades).
//   atividades.json            a lista de atividades (formato em media/modelo.js)
//   .progresso/<nome>.json     etapas de cada atividade (gravadas também pelos chats, via bin/etapa.mjs)
//   .deploys/<nome>.json       andamento do deploy (via bin/deploy.mjs)
//   .pedidos/*.json            pedidos dos chats (criar atividade, vincular worktree), via bin/atividade.mjs
// Exportar junta tudo num JSON só; importar aceita esse JSON ou um atividades.json simples.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import * as deploys from './deploy.mjs'
import * as progresso from './progresso.mjs'

export const ARQUIVO = 'atividades.json'
export const VAZIO = '{\n  "versao": 1,\n  "atividades": []\n}\n'

export const pastaPadrao = () => join(homedir(), 'atividades')
export const expandir = (p) => String(p ?? '').trim().replace(/^~(?=$|[\\/])/, homedir())
export const caminhoDoArquivo = (pasta) => join(pasta, ARQUIVO)

/** Garante a pasta e o arquivo; devolve o caminho do arquivo. */
export function preparar(pasta) {
  mkdirSync(pasta, { recursive: true })
  const arq = caminhoDoArquivo(pasta)
  if (!existsSync(arq)) gravarTexto(arq, VAZIO)
  return arq
}

export function lerTexto(pasta) {
  return readFileSync(preparar(pasta), 'utf8')
}

export function gravarTexto(arq, texto) {
  const tmp = `${arq}.${process.pid}.tmp`
  writeFileSync(tmp, texto)
  renameSync(tmp, arq)
}

/**
 * Grava o texto que a página mandou, só se o arquivo ainda for um dos textos que ela conhece
 * (senão alguém mudou o arquivo por fora e gravar por cima perderia essa mudança).
 */
export function salvarSeConhecido(pasta, texto, conhecidos = []) {
  if (typeof texto !== 'string') throw new Error('nada para salvar')
  try {
    JSON.parse(texto)
  } catch {
    throw new Error('o texto a salvar não é JSON')
  }
  const arq = preparar(pasta)
  const atual = readFileSync(arq, 'utf8')
  if (atual === texto) return { ok: true, igual: true }
  if (!new Set([texto, ...conhecidos]).has(atual)) throw Object.assign(new Error('o arquivo mudou fora da página'), { code: 'mudou_por_fora' })
  gravarTexto(arq, texto)
  return { ok: true }
}

/** Tudo num JSON: atividades, etapas e deploys. */
export function exportar(pasta, agora = new Date().toISOString()) {
  const doc = JSON.parse(lerTexto(pasta))
  const nomes = (doc.atividades ?? []).map((a) => a.nome)
  const prog = {}
  const dep = {}
  for (const n of nomes) {
    const p = progresso.ler(pasta, n)
    if (p.atual || p.concluida || p.eventos.length) prog[n] = p
    const d = deploys.lerDeploy(pasta, n)
    if (d) dep[n] = d
  }
  return { formato: 'atividades-export', versao: 1, exportadoEm: agora, atividades: doc.atividades ?? [], progresso: prog, deploys: dep }
}

/**
 * Lê um JSON exportado (ou um atividades.json) e diz o que entraria.
 * @returns {{ atividades: any[], progresso: Record<string, any>, deploys: Record<string, any> }}
 */
export function lerImportacao(texto) {
  let d
  try {
    d = JSON.parse(texto)
  } catch (e) {
    throw new Error(`O arquivo não é JSON válido (${e.message}).`)
  }
  if (!d || !Array.isArray(d.atividades)) throw new Error('O arquivo não tem a lista "atividades".')
  const atividades = d.atividades.filter((a) => a && typeof a.nome === 'string' && a.nome.trim())
  return { atividades, progresso: d.progresso && typeof d.progresso === 'object' ? d.progresso : {}, deploys: d.deploys && typeof d.deploys === 'object' ? d.deploys : {} }
}

/**
 * Aplica a importação. modo "mesclar": atividades com nome novo entram, as que já existem ficam
 * como estão. modo "substituir": a lista passa a ser a do arquivo.
 * @returns {{ texto: string, entraram: string[], ignoradas: string[] }}
 */
export function importar(pasta, imp, modo = 'mesclar') {
  const atual = JSON.parse(lerTexto(pasta))
  const existentes = new Set((atual.atividades ?? []).map((a) => a.nome.trim().toLowerCase()))
  const entraram = []
  const ignoradas = []
  let lista
  if (modo === 'substituir') {
    lista = imp.atividades
    entraram.push(...lista.map((a) => a.nome))
  } else {
    lista = [...(atual.atividades ?? [])]
    for (const a of imp.atividades) {
      if (existentes.has(a.nome.trim().toLowerCase())) ignoradas.push(a.nome)
      else {
        lista.push(a)
        entraram.push(a.nome)
      }
    }
  }
  const novos = new Set(entraram)
  for (const [n, p] of Object.entries(imp.progresso)) if (novos.has(n)) progresso.gravar(pasta, n, progresso.normalizar(p))
  for (const [n, d] of Object.entries(imp.deploys)) if (novos.has(n) && d && typeof d === 'object') deploys.gravarDeploy(pasta, n, d)
  const texto = JSON.stringify({ ...atual, versao: 1, atividades: lista }, null, 2) + '\n'
  gravarTexto(caminhoDoArquivo(pasta), texto)
  return { texto, entraram, ignoradas }
}
