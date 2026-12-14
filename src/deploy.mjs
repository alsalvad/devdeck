// Andamento de um deploy feito pelo chat "deploy" de uma atividade. Um arquivo por atividade em
// <pasta das atividades>/.deploys/<nome>.json; o chat escreve pelo bin/deploy.mjs e a página lê.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { arquivoSeguro } from './progresso.mjs'

export const SITUACOES_DE_PASSO = ['andamento', 'feito', 'pulado', 'falhou']
const MAX_REGISTROS = 200

const semVazios = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== ''))
const normalizar = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()

/**
 * Estado novo. `anterior` (o estado gravado antes, se houver) vira um resumo em `anterior`.
 * @param {{atividade: string, projetos: {chave: string, nome: string, passos: {n: number, titulo: string}[]}[], opcoes?: object, chat?: string}} dados
 */
export function novoDeploy({ atividade, projetos, opcoes = {}, chat = 'deploy', terminalId = null, workspaceId = null }, agora = new Date().toISOString(), anterior = null) {
  return {
    versao: 1,
    atividade,
    iniciadoEm: agora,
    fimEm: null,
    situacao: 'andamento',
    resumo: null,
    chat,
    terminalId,
    workspaceId,
    opcoes,
    projetos: projetos.map((p) => ({ chave: p.chave, nome: p.nome, passos: p.passos.map((x) => ({ n: x.n, titulo: x.titulo, situacao: 'pendente' })) })),
    precisa: null,
    registros: [],
    anterior: anterior
      ? { iniciadoEm: anterior.iniciadoEm, fimEm: anterior.fimEm ?? null, situacao: anterior.situacao, resumo: anterior.resumo ?? null, projetos: (anterior.projetos ?? []).map((p) => p.chave) }
      : null
  }
}

function acharProjeto(d, projeto) {
  if (!projeto) {
    if (d.projetos.length === 1) return d.projetos[0]
    throw new Error(`Diga o projeto: ${d.projetos.map((p) => p.chave).join(', ')}.`)
  }
  const alvo = normalizar(projeto)
  const p = d.projetos.find((x) => normalizar(x.chave) === alvo || normalizar(x.nome) === alvo)
  if (!p) throw new Error(`Projeto ${projeto} não está neste deploy. Projetos: ${d.projetos.map((x) => x.chave).join(', ')}.`)
  return p
}

/**
 * Aplica uma mudança e devolve o novo estado. op:
 *   passo {projeto?, n, situacao, texto?} | registro {texto} | precisa {texto} | resolvido | fim {texto?}
 */
export function aplicarDeploy(d0, { op, projeto, n, situacao, texto, por = 'você' }, agora = new Date().toISOString()) {
  const d = structuredClone(d0)
  const txt = String(texto ?? '').trim()
  const registrar = (t) => {
    d.registros.push(semVazios({ em: agora, por, texto: t }))
    d.registros = d.registros.slice(-MAX_REGISTROS)
  }
  switch (op) {
    case 'passo': {
      const p = acharProjeto(d, projeto)
      const passo = p.passos.find((x) => x.n === Number(n))
      if (!passo) throw new Error(`O ${p.chave} não tem o passo ${n}. Passos: ${p.passos.map((x) => x.n).join(', ')}.`)
      if (!SITUACOES_DE_PASSO.includes(situacao)) throw new Error(`Situação ${situacao} desconhecida. Use: ${SITUACOES_DE_PASSO.join(', ')}.`)
      passo.situacao = situacao
      passo.em = agora
      if (txt) passo.detalhe = txt
      const prefixo = d.projetos.length > 1 ? `${p.chave} · ` : ''
      registrar(`${prefixo}${passo.n}. ${passo.titulo}: ${situacao}${txt ? ` — ${txt}` : ''}`)
      break
    }
    case 'registro':
      if (!txt) throw new Error('Escreva o texto do registro.')
      registrar(txt)
      break
    case 'precisa':
      if (!txt) throw new Error('Diga o que precisa do usuário.')
      d.precisa = { texto: txt, em: agora, por }
      registrar(`Precisa de você: ${txt}`)
      break
    case 'resolvido':
      d.precisa = null
      registrar(txt || 'Pendência resolvida.')
      break
    case 'fim':
      d.situacao = 'finalizado'
      d.fimEm = agora
      d.precisa = null
      d.resumo = txt || null
      registrar(`Deploy finalizado${txt ? `: ${txt}` : '.'}`)
      break
    default:
      throw new Error(`Operação desconhecida: ${op}`)
  }
  return d
}

// ---- arquivos ----

export const pastaDosDeploys = (pastaAtividades) => join(pastaAtividades, '.deploys')
export const caminhoDoDeploy = (pastaAtividades, nome) => join(pastaDosDeploys(pastaAtividades), `${arquivoSeguro(nome)}.json`)

export function lerDeploy(pastaAtividades, nome) {
  try {
    return JSON.parse(readFileSync(caminhoDoDeploy(pastaAtividades, nome), 'utf8'))
  } catch {
    return null
  }
}

export function gravarDeploy(pastaAtividades, nome, d) {
  mkdirSync(pastaDosDeploys(pastaAtividades), { recursive: true })
  const destino = caminhoDoDeploy(pastaAtividades, nome)
  const tmp = `${destino}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(d, null, 2) + '\n')
  renameSync(tmp, destino)
}

export function mudarDeploy(pastaAtividades, nome, mudanca, { id } = {}) {
  const atual = lerDeploy(pastaAtividades, nome)
  if (!atual) throw new Error(`Não há deploy iniciado para a atividade ${nome}. Ele começa pelo botão "Fazer deploy" da página.`)
  // o id é o início do deploy: um chat de um deploy anterior não mexe no deploy novo
  if (id && id !== atual.iniciadoEm) throw new Error(`Este comando é de um deploy anterior (${id}); o deploy atual da atividade começou em ${atual.iniciadoEm}. Não continue este deploy: avise o usuário.`)
  const novo = aplicarDeploy(atual, mudanca)
  gravarDeploy(pastaAtividades, nome, novo)
  return novo
}

/** Uma linha por projeto: "pagamentos-api: ✓ 1  ▶ 2  · 3". */
export function linhasDoDeploy(d) {
  const marca = { feito: '✓', andamento: '▶', pulado: '–', falhou: '✗', pendente: '·' }
  return d.projetos.map((p) => `${p.chave}: ${p.passos.map((x) => `${marca[x.situacao] ?? '·'} ${x.n}`).join('  ')}`)
}
