import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { casarProjeto, idDoRemoto, listarRegras, passosDoDeploy, PASTA_PROJETOS } from '../src/regras.mjs'

test('passosDoDeploy lê só os ### N. dentro de ## Passos', () => {
  const md = `# Deploy\n\n## Antes\n\n### 9. Não é passo\n\n## Passos\n\n### 1. Validar os MRs\n\ntexto\n\n### 10. Registrar\n\n## Depois\n\n### 11. Fora\n`
  assert.deepEqual(passosDoDeploy(md), [
    { n: 1, titulo: 'Validar os MRs' },
    { n: 10, titulo: 'Registrar' }
  ])
})

test('passosDoDeploy sem a seção devolve lista vazia', () => {
  assert.deepEqual(passosDoDeploy('# Deploy\n\n### 1. Solto\n'), [])
  assert.deepEqual(passosDoDeploy(''), [])
})

test('casarProjeto casa pelo repositório do projectId, por outros repositórios e pelo nome', () => {
  const regras = [
    { chave: 'pagamentos-api', nome: 'pagamentos-api', repositorios: ['acme/pagamentos-api'] },
    { chave: 'loja-web', nome: 'loja-web', repositorios: ['acme/loja-web-v2', 'acme/loja-web'] }
  ]
  assert.equal(casarProjeto(regras, { projectId: 'git:gitlab.exemplo.com/acme/pagamentos-api' })?.chave, 'pagamentos-api')
  assert.equal(casarProjeto(regras, { projectId: 'git:gitlab.exemplo.com/acme/loja-web' })?.chave, 'loja-web')
  assert.equal(casarProjeto(regras, { projectId: 'repo:123', projeto: 'Loja-web' })?.chave, 'loja-web')
  assert.equal(casarProjeto(regras, { projectId: 'git:gitlab.exemplo.com/acme/loja-web-legado', projeto: 'outro' }), null)
})

test('listarRegras ignora _modelo e pastas sem deploy.md', () => {
  const pasta = mkdtempSync(join(tmpdir(), 'regras-'))
  for (const p of ['_modelo', 'sem-deploy', 'app']) mkdirSync(join(pasta, p))
  writeFileSync(join(pasta, '_modelo', 'deploy.md'), '## Passos\n### 1. X\n')
  writeFileSync(join(pasta, 'app', 'deploy.md'), '## Passos\n### 1. Validar\n### 2. Subir\n')
  writeFileSync(join(pasta, 'app', 'projeto.json'), JSON.stringify({ nome: 'app', repositorio: 'g/app' }))
  writeFileSync(join(pasta, 'app', 'licoes.md'), '# Lições\n')
  const regras = listarRegras(pasta)
  assert.equal(regras.length, 1)
  assert.equal(regras[0].chave, 'app')
  assert.deepEqual(regras[0].repositorios, ['g/app'])
  assert.equal(regras[0].arquivos.deploy, join(pasta, 'app', 'deploy.md'))
  assert.equal(regras[0].arquivos.licoes, join(pasta, 'app', 'licoes.md'))
  assert.equal(regras[0].arquivos.apm, undefined)
  assert.equal(regras[0].passos.length, 2)
})

test('projects/ da extensão tem pagamentos-api e loja-web com passos', () => {
  const regras = listarRegras(PASTA_PROJETOS)
  const pagamentos = regras.find((r) => r.chave === 'pagamentos-api')
  const loja = regras.find((r) => r.chave === 'loja-web')
  assert.ok(pagamentos && pagamentos.passos.length >= 5)
  assert.ok(loja && loja.passos.length >= 4)
  assert.equal(pagamentos.arquivos.apm, undefined)
})


test('idDoRemoto converte remotos ssh e https', () => {
  assert.equal(idDoRemoto('git@gitlab.exemplo.com:acme/pagamentos-api.git'), 'git:gitlab.exemplo.com/acme/pagamentos-api')
  assert.equal(idDoRemoto('https://gitlab.exemplo.com/acme/loja-web-v2.git'), 'git:gitlab.exemplo.com/acme/loja-web-v2')
  assert.equal(idDoRemoto('ssh://git@gitlab.exemplo.com:2222/g/p.git'), 'git:gitlab.exemplo.com/g/p')
  assert.equal(idDoRemoto(''), null)
})

test('passosDoDeploy ignora títulos dentro de blocos de código', () => {
  const md = '## Passos\n\n### 1. Um\n\n```\n## Não encerra\n### 9. Nem conta\n```\n\n### 2. Dois\n'
  assert.deepEqual(passosDoDeploy(md).map((p) => p.n), [1, 2])
})
