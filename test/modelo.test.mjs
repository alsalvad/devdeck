import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as m from '../media/modelo.js'

const wt = { workspaceId: 'w1', projeto: 'loja-web', projectId: 'p1', nome: 'loja-1', branch: 'loja-1', path: '/w/1' }

test('arquivo vazio vira documento vazio', () => {
  assert.deepEqual(m.decodificar(''), { versao: 1, atividades: [] })
})

test('arquivo inválido vem com erro, para o editor não gravar por cima', () => {
  assert.match(m.decodificar('{lixo').erro, /JSON/)
  assert.match(m.decodificar('{"outra":1}').erro, /atividades/)
  assert.equal(m.codificar(m.decodificar('{lixo')).includes('erro'), false)
})

test('campos desconhecidos da atividade são mantidos', () => {
  const doc = m.decodificar('{"atividades":[{"nome":"loja-1","extra":42}]}')
  assert.equal(doc.atividades[0].extra, 42)
})

test('ida e volta pelo texto', () => {
  const doc = m.novaAtividade(m.vazio(), 'loja-1', '2026-12-09T00:00:00Z')
  assert.deepEqual(m.decodificar(m.codificar(doc)), doc)
})

test('nova atividade entra no topo e não repete nome', () => {
  let doc = m.novaAtividade(m.vazio(), 'loja-1')
  doc = m.novaAtividade(doc, 'loja-2')
  assert.deepEqual(doc.atividades.map((a) => a.nome), ['loja-2', 'loja-1'])
  assert.throws(() => m.novaAtividade(doc, ' LOJA-1 '), /já existe/)
  assert.throws(() => m.novaAtividade(doc, '  '), /nome/)
})

test('vincular, ignorar e desvincular', () => {
  let doc = m.novaAtividade(m.vazio(), 'loja-1')
  doc = m.vincular(doc, 'loja-1', wt)
  doc = m.vincular(doc, 'loja-1', wt)
  assert.equal(doc.atividades[0].worktrees.length, 1)
  doc = m.ignorar(doc, 'loja-1', 'w2')
  assert.deepEqual(m.excluidosDaBusca(doc.atividades[0]), ['w1', 'w2'])
  doc = m.desvincular(doc, 'loja-1', 'w1')
  assert.equal(doc.atividades[0].worktrees.length, 0)
})

test('não altera o documento original', () => {
  const doc = m.novaAtividade(m.vazio(), 'loja-1')
  const antes = JSON.stringify(doc)
  m.vincular(doc, 'loja-1', wt)
  m.atualizar(doc, 'loja-1', { titulo: 'x' })
  assert.equal(JSON.stringify(doc), antes)
})

test('atualizar e remover', () => {
  let doc = m.novaAtividade(m.vazio(), 'loja-1')
  doc = m.atualizar(doc, 'loja-1', { titulo: 'Frete', status: 'em review' })
  assert.equal(doc.atividades[0].titulo, 'Frete')
  assert.equal(doc.atividades[0].status, 'em review')
  doc = m.remover(doc, 'loja-1')
  assert.equal(doc.atividades.length, 0)
})

test('chats: nomes, adicionar, atualizar e remover', () => {
  let doc = m.novaAtividade(m.vazio(), 'loja-1')
  assert.equal(m.proximoNomeDeChat(doc.atividades[0]), 'orquestrador')
  doc = m.adicionarChat(doc, 'loja-1', { id: 'c1', nome: 'orquestrador', terminalId: 't1', workspaceId: 'w', sessionId: null })
  assert.equal(m.proximoNomeDeChat(doc.atividades[0]), 'chat 2')
  doc = m.atualizarChat(doc, 'loja-1', 'c1', { sessionId: 's1' })
  assert.equal(doc.atividades[0].chats[0].sessionId, 's1')
  assert.equal(m.decodificar(m.codificar(doc)).atividades[0].chats.length, 1)
  doc = m.removerChat(doc, 'loja-1', 'c1')
  assert.equal(doc.atividades[0].chats.length, 0)
})

test('arquivo antigo, sem chats, ganha lista vazia', () => {
  assert.deepEqual(m.decodificar('{"atividades":[{"nome":"x"}]}').atividades[0].chats, [])
})

test('semCaixaDeEntrada tira só a caixa de digitação do Claude Code (o rodapé fica)', () => {
  const r = '─'.repeat(40)
  const tela = ['● Pronto.', '', '✻ recap: falta testar', '', r, '❯ ', r, '  ⏵⏵ bypass permissions on (shift+tab to cycle) · ← 1 agent']
  assert.deepEqual(m.semCaixaDeEntrada(tela), ['● Pronto.', '', '✻ recap: falta testar', '', '  ⏵⏵ bypass permissions on (shift+tab to cycle) · ← 1 agent'])
  // texto digitado em várias linhas também sai
  assert.deepEqual(m.semCaixaDeEntrada(['a', r, '> linha 1', '  linha 2', r, '  ? for shortcuts']), ['a', '', '  ? for shortcuts'])
  assert.deepEqual(m.semCaixaDeEntrada(['a', '', r, '> ', r]), ['a'])
  // menu de permissão (sem a caixa): nada muda
  const menu = ['Quer rodar?', '❯ 1. Sim', '  2. Não', '', 'Esc to cancel']
  assert.deepEqual(m.semCaixaDeEntrada(menu), menu)
  // régua solta no meio da conversa, sem ❯ depois: fica
  const solta = ['texto', r, 'mais texto']
  assert.deepEqual(m.semCaixaDeEntrada(solta), solta)
})
