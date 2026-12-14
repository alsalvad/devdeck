#!/usr/bin/env node
// Registra o andamento de uma atividade, para os chats do Claude usarem enquanto trabalham.
//
//   node bin/etapa.mjs --pasta <pasta das atividades> --por <chat> <atividade> etapa <id> ["o que foi feito"]
//   node bin/etapa.mjs ... <atividade> avancar ["o que foi feito"]
//   node bin/etapa.mjs ... <atividade> resumo "o que foi feito"
//   node bin/etapa.mjs ... <atividade> bloquear "motivo" | desbloquear
//   node bin/etapa.mjs ... <atividade> ver
//
// Etapas: estudo, planejamento, desenvolvimento, testes, code-review, homologacao, deploy, teste-final
// (e "concluida" para fechar a atividade).

import { homedir } from 'node:os'
import { join } from 'node:path'
import { ETAPAS, ler, mudar, situacoes } from '../src/progresso.mjs'

const args = process.argv.slice(2)
const opcao = (nome, padrao) => {
  const i = args.indexOf(`--${nome}`)
  if (i === -1) return padrao
  const [, valor] = args.splice(i, 2)
  return valor
}
const pasta = opcao('pasta', join(homedir(), 'atividades'))
const por = opcao('por', 'claude')
const [atividade, acao, ...resto] = args

function sair(msg, codigo = 1) {
  console.error(msg)
  process.exit(codigo)
}

if (!atividade || !acao) {
  sair(`uso: etapa.mjs [--pasta P] [--por CHAT] <atividade> etapa|avancar|resumo|nota|bloquear|desbloquear|ver [...]
etapas: ${ETAPAS.map((e) => e.id).join(', ')}, concluida`)
}

try {
  let p
  switch (acao) {
    case 'etapa':
      p = mudar(pasta, atividade, { op: 'etapa', etapa: resto[0], texto: resto[1], por })
      break
    case 'avancar':
      p = mudar(pasta, atividade, { op: 'avancar', texto: resto[0], por })
      break
    case 'resumo':
    case 'nota':
      p = mudar(pasta, atividade, { op: acao, texto: resto.join(' '), por })
      break
    case 'bloquear':
      p = mudar(pasta, atividade, { op: 'bloquear', bloqueada: true, texto: resto.join(' '), por })
      break
    case 'desbloquear':
      p = mudar(pasta, atividade, { op: 'bloquear', bloqueada: false, por })
      break
    case 'ver':
      p = ler(pasta, atividade)
      break
    default:
      sair(`ação desconhecida: ${acao}`)
  }
  const linha = situacoes(p)
    .map((e) => ({ feita: '✓', atual: '▶', pulada: '–', futura: '·' })[e.situacao] + ' ' + e.id)
    .join('  ')
  console.log(`${atividade}: ${p.concluida ? 'concluída' : p.atual ?? 'sem etapa'}${p.bloqueada ? ' (bloqueada)' : ''}\n${linha}`)
} catch (e) {
  sair(e.message)
}
