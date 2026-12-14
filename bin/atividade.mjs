#!/usr/bin/env node
// Comandos da IA sobre as atividades. Deixam um pedido que a página do Atividades aplica.
//
//   node bin/atividade.mjs --pasta <pasta> [--pedido <id>] criar --nome <nome> [--descricao "…"] [--issue <url>]
//   node bin/atividade.mjs --pasta <pasta> vincular --atividade <nome> --path <caminho do worktree>
//
// O --pedido liga a atividade nova ao chat que a criou (ele vira o orquestrador dela).

import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gravarPedido, gravarVinculo } from '../src/pedidos.mjs'
import { execFileSync } from 'node:child_process'

const args = process.argv.slice(2)
const opcao = (nome, padrao = '') => {
  const i = args.indexOf(`--${nome}`)
  if (i === -1) return padrao
  const [, valor] = args.splice(i, 2)
  return valor ?? padrao
}
const pasta = opcao('pasta', join(homedir(), 'atividades'))
const pedido = opcao('pedido')
const nome = opcao('nome')
const descricao = opcao('descricao')
const issue = opcao('issue')
const atividade = opcao('atividade')
const caminho = opcao('path')
const [acao] = args
const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`
const USO = `uso:
  atividade.mjs [--pasta P] [--pedido ID] criar --nome <nome> [--descricao "…"] [--issue <url>]
  atividade.mjs [--pasta P] vincular --atividade <nome> --path <caminho do worktree>`

function sair(msg) {
  console.error(msg)
  process.exit(1)
}

const real = (p) => {
  try {
    return realpathSync(p)
  } catch {
    return resolve(p)
  }
}

try {
  if (acao === 'criar') {
    gravarPedido(pasta, { nome, titulo: descricao, issue, pedido })
    const etapa = fileURLToPath(new URL('./etapa.mjs', import.meta.url))
    const eu = fileURLToPath(import.meta.url)
    console.log(`Pedido da atividade ${nome.trim()} registrado: ela aparece na página do Atividades em alguns segundos.`)
    console.log(`Andamento desta atividade: node ${q(etapa)} --pasta ${q(pasta)} --por orquestrador ${q(nome.trim())} <ação>`)
    console.log(`Vincular um worktree a ela: node ${q(eu)} --pasta ${q(pasta)} vincular --atividade ${q(nome.trim())} --path <caminho>`)
  } else if (acao === 'vincular') {
    if (!caminho) sair('informe o caminho do worktree (--path)')
    const alvo = real(caminho)
    // Só vale a raiz de um checkout git (repositório ou worktree), não uma subpasta dele.
    let raiz = null
    try {
      raiz = real(execFileSync('git', ['-C', alvo, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'ignore'] }).trim())
    } catch {}
    const igual = (a, b) => (process.platform === 'linux' ? a === b : a.toLowerCase() === b.toLowerCase())
    if (!raiz || !igual(raiz.replace(/\\/g, '/'), alvo.replace(/\\/g, '/'))) {
      sair(
        raiz
          ? `${alvo} fica dentro de ${raiz}: vincule a raiz do worktree (${raiz}).`
          : `${alvo} não é um repositório git. Crie o worktree com git worktree add (branch com o nome da atividade) e vincule de novo.`
      )
    }
    gravarVinculo(pasta, { atividade, path: alvo })
    console.log(`Pedido registrado: ${alvo} aparece vinculado à atividade ${atividade.trim()} na página em alguns segundos.`)
  } else {
    sair(USO)
  }
} catch (e) {
  sair(e.message)
}
