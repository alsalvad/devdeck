import { test } from 'node:test'
import assert from 'node:assert/strict'
import { excluirTudo, planoDeExclusao } from '../src/exclusao.mjs'

const lista = [
  { id: '/repo', path: '/repo', branch: 'main', isMainWorktree: true },
  { id: '/wt/a', path: '/wt/a', branch: 'loja-1-a', isMainWorktree: false },
  { id: '/wt/b', path: '/wt/b', branch: 'loja-1-b', isMainWorktree: false },
  { id: '/wt/c', path: '/wt/c', branch: 'loja-1-c', isMainWorktree: false },
  { id: '/wt/d', path: '/wt/d', branch: 'loja-1-d', isMainWorktree: false, existe: false }
]

test('plano nunca exclui o repositório principal, worktree de outra atividade nem com alteração sem commit', async () => {
  const plano = await planoDeExclusao({
    worktrees: [
      { workspaceId: '/repo', nome: 'main' },
      { workspaceId: '/wt/a', nome: 'a' },
      { workspaceId: '/wt/b', nome: 'b' },
      { workspaceId: '/wt/c', nome: 'c' },
      { workspaceId: '/wt/d', nome: 'd', path: '/wt/d' },
      { workspaceId: '/sumiu', nome: 'sumiu', path: '/sumiu' }
    ],
    usadosEmOutras: ['/wt/b'],
    lista,
    pendentes: async (p) => (p === '/wt/c' ? 2 : 0)
  })
  assert.deepEqual(
    plano.map((w) => [w.nome, w.excluir, w.motivo ?? null]),
    [
      ['main', false, 'é o repositório principal'],
      ['a', true, null],
      ['b', false, 'está em outra atividade'],
      ['c', false, 'tem 2 arquivos sem commit'],
      ['d', false, 'não existe mais'],
      ['sumiu', false, 'não existe mais']
    ]
  )
  assert.equal(plano[1].path, '/wt/a')
  assert.equal(plano[1].branch, 'loja-1-a')
})

test('plano acha o worktree pelo caminho quando o id mudou', async () => {
  const plano = await planoDeExclusao({
    worktrees: [{ workspaceId: 'antigo', nome: 'a', path: '/WT/A' }],
    usadosEmOutras: [],
    lista,
    pendentes: async () => 0,
    mesmo: (x, y) => x.toLowerCase() === y.toLowerCase()
  })
  assert.equal(plano[0].excluir, true)
})

test('excluirTudo fecha chats, fecha o que roda na pasta e remove cada worktree sem parar no primeiro erro', async () => {
  const fechados = []
  const naPasta = []
  const removidos = []
  const r = await excluirTudo({
    terminalIds: ['t1', 't2'],
    worktrees: [
      { workspaceId: '/wt/a', nome: 'a', path: '/wt/a' },
      { workspaceId: '/wt/x', nome: 'x', path: '/wt/x' }
    ],
    fecharTerminal: (id) => fechados.push(id),
    fecharNoCaminho: (p) => naPasta.push(p),
    remover: async (p) => {
      if (p === '/wt/x') throw new Error('contains modified or untracked files')
      removidos.push(p)
    }
  })
  assert.deepEqual(fechados, ['t1', 't2'])
  assert.deepEqual(naPasta, ['/wt/a', '/wt/x'])
  assert.deepEqual(removidos, ['/wt/a'])
  assert.equal(r.ok, false)
  assert.deepEqual(r.worktrees.map((w) => w.ok), [true, false])
  assert.match(r.worktrees[1].erro, /modified/)
})
