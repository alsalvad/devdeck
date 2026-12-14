import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { criarWorktree, descobrir, destinoDoWorktree, lerWorktreeList, mesmoCaminho, normalizar, removerWorktree } from '../src/ambiente.mjs'

const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })

function repo(dir) {
  mkdirSync(dir, { recursive: true })
  git(dir, 'init', '-q', '-b', 'main')
  git(dir, 'config', 'user.email', 'teste@exemplo.com')
  git(dir, 'config', 'user.name', 'Teste')
  writeFileSync(join(dir, 'leia.md'), 'oi\n')
  git(dir, 'add', '.')
  git(dir, 'commit', '-q', '-m', 'início')
  return dir
}

test('lê a saída porcelain do git worktree list', () => {
  const l = lerWorktreeList('worktree /r\nHEAD abc\nbranch refs/heads/main\n\nworktree /w/a\nHEAD def\nbranch refs/heads/loja-1\n\nworktree /w/b\nHEAD 123\ndetached\n')
  assert.deepEqual(
    l.map((w) => [w.path.replace(/^[A-Z]:/, ''), w.branch, w.principal]),
    [
      ['/r', 'main', true],
      ['/w/a', 'loja-1', false],
      ['/w/b', null, false]
    ]
  )
})

test('caminhos: forma única e comparação', () => {
  assert.equal(mesmoCaminho('C:\\Proj\\x\\', 'c:/proj/x', 'win32'), true)
  assert.equal(mesmoCaminho('/a/B', '/a/b', 'linux'), false)
  assert.ok(!normalizar('/a/b/').endsWith('/'))
  assert.match(destinoDoWorktree({ repo: '/r/loja-web', nome: 'loja-9', pastaWorktrees: '/wt' }), /\/wt\/loja-web\/loja-9$/)
})

test('descobre repositórios nas raízes, cria e remove worktree', async () => {
  const raiz = realpathSync(mkdtempSync(join(tmpdir(), 'ativ-amb-')))
  const loja = repo(join(raiz, 'projetos', 'loja-web'))
  repo(join(raiz, 'projetos', 'grupo', 'pagamentos-api'))
  mkdirSync(join(raiz, 'projetos', 'node_modules', 'x', '.git'), { recursive: true })

  let { projetos, workspaces } = await descobrir({ raizes: [join(raiz, 'projetos')] })
  assert.deepEqual(projetos.map((p) => p.name), ['loja-web', 'pagamentos-api'])
  assert.equal(workspaces.length, 2)
  assert.ok(workspaces.every((w) => w.isMainWorktree))

  const destino = await criarWorktree({ repo: normalizar(loja), nome: 'loja-1042', pastaWorktrees: join(raiz, 'wt') })
  assert.ok(existsSync(join(destino, 'leia.md')))
  ;({ workspaces } = await descobrir({ raizes: [join(raiz, 'projetos')] }))
  const novo = workspaces.find((w) => mesmoCaminho(w.path, destino))
  assert.equal(novo.branch, 'loja-1042')
  assert.equal(novo.project, 'loja-web')
  assert.equal(novo.isMainWorktree, false)

  // um worktree aberto direto como raiz também leva ao repositório principal
  const soWorktree = await descobrir({ raizes: [], extras: [destino] })
  assert.deepEqual(soWorktree.projetos.map((p) => p.name), ['loja-web'])

  await assert.rejects(criarWorktree({ repo: normalizar(loja), nome: 'loja-1042', pastaWorktrees: join(raiz, 'wt') }), /Já existe uma pasta/)
  await assert.rejects(criarWorktree({ repo: normalizar(loja), nome: '../fora', pastaWorktrees: join(raiz, 'wt') }), /não serve/)

  writeFileSync(join(destino, 'novo.txt'), 'x')
  await assert.rejects(removerWorktree(destino), /untracked|modified/)
  git(destino, 'clean', '-fq')
  await removerWorktree(destino)
  assert.equal(existsSync(destino), false)
  assert.match(git(loja, 'branch', '--list', 'loja-1042'), /loja-1042/) // a branch fica
  await assert.rejects(removerWorktree(loja), /principal/)
})
