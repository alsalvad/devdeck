import { test } from 'node:test'
import assert from 'node:assert/strict'
import { linkDoWorktree } from '../media/links.js'

const regras = {
  'loja-web': 'http://{worktree}.{loja}.loja.localhost',
  'pagamentos-api': 'http://{worktree}.pagamentos.localhost'
}

test('monta o endereço pelo modelo do projeto e pelo nome da pasta do worktree', () => {
  assert.deepEqual(linkDoWorktree({ projeto: 'pagamentos-api', path: '/home/x/worktrees/pagamentos-api/loja-2335/' }, '', regras), {
    url: 'http://loja-2335.pagamentos.localhost'
  })
  assert.deepEqual(linkDoWorktree({ projeto: 'pagamentos-api', path: 'C:\\w\\pagamentos-api\\loja-7' }, '', regras), { url: 'http://loja-7.pagamentos.localhost' })
})

test('modelo com {loja} pede a loja da atividade', () => {
  assert.deepEqual(linkDoWorktree({ projeto: 'loja-web', path: '/w/loja-web/loja-1042' }, '', regras), { falta: 'loja' })
  assert.deepEqual(linkDoWorktree({ projeto: 'loja-web', path: '/w/loja-web/loja-1042' }, '1234', regras), {
    url: 'http://loja-1042.1234.loja.localhost',
    usaLoja: true
  })
})

test('projeto sem modelo não tem link; nome que não serve de endereço explica o motivo', () => {
  assert.equal(linkDoWorktree({ projeto: 'outro', path: '/w/outro/a' }, '', regras), null)
  assert.equal(linkDoWorktree({ projeto: 'pagamentos-api', path: '/w/a' }), null)
  assert.match(linkDoWorktree({ projeto: 'pagamentos-api', path: '/w/pagamentos-api/Loja_X' }, '', regras).motivo, /não serve/)
})
