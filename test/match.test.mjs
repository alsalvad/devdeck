import { test } from 'node:test'
import assert from 'node:assert/strict'
import { numeroDaAtividade, sugerirWorktrees } from '../src/match.mjs'

const ws = (over) => ({
  id: over.path,
  kind: 'worktree',
  name: 'x',
  project: 'loja-web',
  projectId: 'p1',
  path: '/w/x',
  branch: 'x',
  ...over
})

test('extrai o número da atividade', () => {
  assert.equal(numeroDaAtividade('loja-1042'), '1042')
  assert.equal(numeroDaAtividade('LOJA-140 frete'), '140')
  assert.equal(numeroDaAtividade('frete'), null)
})

test('acha worktree pelo nome ou branch com o número isolado', () => {
  const r = sugerirWorktrees({
    nome: 'loja-1042',
    workspaces: [
      ws({ path: '/w/a', name: 'loja-1042-catalogo-service-fila', branch: 'loja-1042-catalogo-service-fila' }),
      ws({ path: '/w/b', name: 'loja-10420', branch: 'loja-10420' }),
      ws({ path: '/w/c', name: 'outro', branch: 'feature/1042-x' })
    ]
  })
  assert.deepEqual(r.map((s) => s.workspaceId), ['/w/a', '/w/c'])
  assert.match(r[0].motivo, /nome/)
  assert.match(r[1].motivo, /branch/)
})

test('ignora pastas, worktrees já vinculados e ignorados', () => {
  const r = sugerirWorktrees({
    nome: 'loja-1',
    workspaces: [
      ws({ path: '/w/a', name: 'loja-1' }),
      ws({ path: '/w/b', name: 'loja-1-b' }),
      ws({ path: '/w/c', name: 'loja-1-c', kind: 'folder' })
    ],
    excluir: ['/w/a']
  })
  assert.deepEqual(r.map((s) => s.workspaceId), ['/w/b'])
})

test('sem número, compara o nome inteiro', () => {
  const r = sugerirWorktrees({
    nome: 'desacople',
    workspaces: [ws({ path: '/w/a', name: 'desacople' }), ws({ path: '/w/b', name: 'outra' })]
  })
  assert.deepEqual(r.map((s) => s.workspaceId), ['/w/a'])
})
