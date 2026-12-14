import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apagarPedido, gravarPedido, lerPedidos } from '../src/pedidos.mjs'
import { promptDeCriacao } from '../src/chat.mjs'
import * as m from '../media/modelo.js'

const pasta = () => {
  const p = mkdtempSync(join(tmpdir(), 'pedidos-'))
  writeFileSync(join(p, 'minhas.atividades'), JSON.stringify({ versao: 1, atividades: [{ nome: 'loja-1' }] }))
  return p
}

test('gravarPedido recusa nome em uso no arquivo ou em outro pedido, e lerPedidos/apagarPedido fecham o ciclo', () => {
  const p = pasta()
  assert.throws(() => gravarPedido(p, { nome: ' LOJA-1 ' }), /já existe/)
  assert.throws(() => gravarPedido(p, { nome: 'loja-2', issue: 'javascript:alert(1)' }), /https/)
  const g = gravarPedido(p, { nome: 'loja-2', titulo: 'Frete', issue: 'https://git.x/i/2', pedido: 'pX' })
  assert.throws(() => gravarPedido(p, { nome: 'loja-2' }), /já existe/)
  const lidos = lerPedidos(p)
  assert.deepEqual(lidos.map((x) => [x.arquivo, x.nome, x.titulo, x.issue, x.pedido]), [[g.arquivo, 'loja-2', 'Frete', 'https://git.x/i/2', 'pX']])
  apagarPedido(p, `../${g.arquivo}`) // só o nome do arquivo conta
  assert.deepEqual(lerPedidos(p), [])
})

test('bin/atividade.mjs registra o pedido e explica o erro de nome repetido', () => {
  const p = pasta()
  const bin = fileURLToPath(new URL('../bin/atividade.mjs', import.meta.url))
  const saida = execFileSync('node', [bin, '--pasta', p, '--pedido', 'p1', 'criar', '--nome', 'loja-9', '--descricao', 'Lista parcial'], { encoding: 'utf8' })
  assert.match(saida, /loja-9 registrado/)
  assert.equal(lerPedidos(p)[0].pedido, 'p1')
  assert.throws(() => execFileSync('node', [bin, '--pasta', p, 'criar', '--nome', 'loja-1'], { stdio: 'pipe' }), /já existe/)
})

test('promptDeCriacao leva o pedido, os dados já informados e o comando de criar', () => {
  const t = promptDeCriacao({ descricao: 'fazer X', nome: 'loja-5', issue: 'https://i/5', comandoCriar: 'node a.mjs criar', comandoEtapa: "node e.mjs 'NOME'" })
  assert.match(t, /Pedido:\nfazer X/)
  assert.match(t, /- nome: loja-5\n- issue: https:\/\/i\/5/)
  assert.match(t, /node a\.mjs criar --nome/)
  assert.match(t, /Não crie worktrees/)
})

test('novaAtividade guarda descrição, issue e o chat; issue precisa ser http(s)', () => {
  const chat = { id: 'c1', nome: 'orquestrador', terminalId: 'T', workspaceId: 'W' }
  const doc = m.novaAtividade(m.vazio(), 'loja-1', 'X', { titulo: ' Frete ', issue: 'https://git.x/i/1', chats: [chat] })
  assert.deepEqual([doc.atividades[0].titulo, doc.atividades[0].issue, doc.atividades[0].chats], ['Frete', 'https://git.x/i/1', [chat]])
  assert.throws(() => m.novaAtividade(m.vazio(), 'loja-1', 'X', { issue: 'git.x/i/1' }), /endereço completo/)
  assert.throws(() => m.validarIssue('ftp://x'), /https/)
  assert.equal(m.decodificar(m.codificar(doc)).atividades[0].issue, 'https://git.x/i/1')
})

test('gravarVinculo aceita atividade existente ou pedida, e lerPedidos devolve o tipo', async () => {
  const { gravarVinculo } = await import('../src/pedidos.mjs')
  const p = pasta()
  assert.throws(() => gravarVinculo(p, { atividade: 'nao-existe', path: '/w' }), /não existe/)
  assert.throws(() => gravarVinculo(p, { atividade: 'loja-1' }), /caminho/)
  gravarPedido(p, { nome: 'loja-3' }, 1)
  gravarVinculo(p, { atividade: 'LOJA-1', path: '/w/a' }, 2)
  gravarVinculo(p, { atividade: 'loja-3', path: '/w/b' }, 3)
  assert.deepEqual(
    lerPedidos(p).map((x) => [x.tipo, x.nome ?? x.atividade, x.path ?? '']),
    [['criar', 'loja-3', ''], ['vincular', 'loja-1', '/w/a'], ['vincular', 'loja-3', '/w/b']]
  )
})

test('prompts do orquestrador e da criação mandam vincular os worktrees', async () => {
  const { promptDoChat } = await import('../src/chat.mjs')
  const t = promptDoChat({ atividade: { nome: 'a', titulo: '', worktrees: [] }, nomeChat: 'orquestrador', comandoEtapa: 'E', comandoVincular: 'node a.mjs vincular --atividade a --path' })
  assert.match(t, /sempre que for trabalhar num projeto.*vincule o worktree dele à atividade, sem pedir permissão: node a\.mjs vincular --atividade a --path <caminho do worktree>/)
  const c = promptDeCriacao({ descricao: 'x', comandoCriar: 'C', comandoEtapa: 'E', comandoVincular: "V 'NOME' --path" })
  assert.match(c, /V 'NOME' --path <caminho do worktree>/)
})
