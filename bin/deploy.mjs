#!/usr/bin/env node
// Registra o andamento do deploy de uma atividade, para o chat "deploy" usar enquanto trabalha.
//
//   node bin/deploy.mjs --pasta <pasta das atividades> --por <chat> <atividade> passo [<projeto>] <n> andamento|feito|pulado|falhou ["detalhe"]
//   node bin/deploy.mjs ... <atividade> registro "o que aconteceu"
//   node bin/deploy.mjs ... <atividade> precisa "o que precisa do usuário" | resolvido ["como"]
//   node bin/deploy.mjs ... <atividade> fim "resumo"
//   node bin/deploy.mjs ... <atividade> ver

import { homedir } from 'node:os'
import { join } from 'node:path'
import { SITUACOES_DE_PASSO, lerDeploy, linhasDoDeploy, mudarDeploy } from '../src/deploy.mjs'

const args = process.argv.slice(2)
const opcao = (nome, padrao) => {
  const i = args.indexOf(`--${nome}`)
  if (i === -1) return padrao
  const [, valor] = args.splice(i, 2)
  return valor
}
const pasta = opcao('pasta', join(homedir(), 'atividades'))
const por = opcao('por', 'deploy')
const id = opcao('id', undefined)
const [atividade, acao, ...resto] = args

function sair(msg, codigo = 1) {
  console.error(msg)
  process.exit(codigo)
}

if (!atividade || !acao) {
  sair(`uso: deploy.mjs [--pasta P] [--por CHAT] <atividade> passo [<projeto>] <n> ${SITUACOES_DE_PASSO.join('|')} ["detalhe"] | registro "t" | precisa "t" | resolvido | fim "resumo" | ver`)
}

try {
  let d
  switch (acao) {
    case 'passo': {
      // o projeto é opcional: se o primeiro argumento é um número, ele é o passo
      const [a, b, c, ...d2] = resto
      const comProjeto = !/^\d+$/.test(a ?? '')
      const [projeto, n, situacao, texto] = comProjeto ? [a, b, c, d2.join(' ')] : [undefined, a, b, [c, ...d2].filter(Boolean).join(' ')]
      d = mudarDeploy(pasta, atividade, { op: 'passo', projeto, n, situacao, texto, por }, { id })
      break
    }
    case 'registro':
    case 'precisa':
    case 'resolvido':
    case 'fim':
      d = mudarDeploy(pasta, atividade, { op: acao, texto: resto.join(' '), por }, { id })
      break
    case 'ver':
      d = lerDeploy(pasta, atividade)
      if (!d) sair(`Não há deploy iniciado para ${atividade}.`)
      break
    default:
      sair(`ação desconhecida: ${acao}`)
  }
  const cab = `${atividade}: deploy ${d.situacao}${d.precisa ? ` · precisa de você: ${d.precisa.texto}` : ''}`
  console.log([cab, ...linhasDoDeploy(d)].join('\n'))
} catch (e) {
  sair(e.message)
}
