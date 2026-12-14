import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { aplicarDeploy, caminhoDoDeploy, gravarDeploy, lerDeploy, mudarDeploy, novoDeploy } from '../src/deploy.mjs'

const T0 = '2026-12-11T12:00:00.000Z'
const pagamentos = { chave: 'pagamentos-api', nome: 'pagamentos-api', passos: [{ n: 1, titulo: 'Validar' }, { n: 2, titulo: 'Mergear' }] }
const loja = { chave: 'loja-web', nome: 'loja-web', passos: [{ n: 1, titulo: 'Validar' }] }

test('novoDeploy começa com todos os passos pendentes', () => {
  const d = novoDeploy({ atividade: 'deploy pagamentos', projetos: [pagamentos], opcoes: { thread: true }, chat: 'deploy' }, T0)
  assert.equal(d.situacao, 'andamento')
  assert.equal(d.iniciadoEm, T0)
  assert.deepEqual(d.projetos[0].passos.map((p) => p.situacao), ['pendente', 'pendente'])
  assert.equal(d.precisa, null)
})

test('passo com projeto único dispensa o nome do projeto', () => {
  let d = novoDeploy({ atividade: 'a', projetos: [pagamentos] }, T0)
  d = aplicarDeploy(d, { op: 'passo', n: 2, situacao: 'andamento', texto: '1 de 2', por: 'deploy' }, T0)
  assert.equal(d.projetos[0].passos[1].situacao, 'andamento')
  assert.equal(d.projetos[0].passos[1].detalhe, '1 de 2')
  assert.match(d.registros.at(-1).texto, /2\. Mergear/)
})

test('passo inexistente e projeto ambíguo explicam o que vale', () => {
  const d = novoDeploy({ atividade: 'a', projetos: [pagamentos, loja] }, T0)
  assert.throws(() => aplicarDeploy(d, { op: 'passo', n: 1, situacao: 'feito' }), /pagamentos-api, loja-web/)
  assert.throws(() => aplicarDeploy(d, { op: 'passo', projeto: 'pagamentos-api', n: 7, situacao: 'feito' }), /1, 2/)
  assert.throws(() => aplicarDeploy(d, { op: 'passo', projeto: 'pagamentos-api', n: 1, situacao: 'quase' }), /andamento/)
})

test('precisa, resolvido e fim', () => {
  let d = novoDeploy({ atividade: 'a', projetos: [pagamentos] }, T0)
  d = aplicarDeploy(d, { op: 'precisa', texto: 'sem permissão de merge', por: 'deploy' }, T0)
  assert.equal(d.precisa.texto, 'sem permissão de merge')
  d = aplicarDeploy(d, { op: 'resolvido' }, T0)
  assert.equal(d.precisa, null)
  d = aplicarDeploy(d, { op: 'precisa', texto: 'x' }, T0)
  d = aplicarDeploy(d, { op: 'fim', texto: 'tag 26.12.11 em produção' }, T0)
  assert.equal(d.situacao, 'finalizado')
  assert.equal(d.fimEm, T0)
  assert.equal(d.resumo, 'tag 26.12.11 em produção')
  assert.equal(d.precisa, null)
})

test('registros ficam nos 200 mais recentes', () => {
  let d = novoDeploy({ atividade: 'a', projetos: [pagamentos] }, T0)
  for (let i = 0; i < 230; i++) d = aplicarDeploy(d, { op: 'registro', texto: `r${i}` }, T0)
  assert.equal(d.registros.length, 200)
  assert.equal(d.registros.at(-1).texto, 'r229')
})

test('novo deploy guarda o resumo do anterior', () => {
  let d = novoDeploy({ atividade: 'a', projetos: [pagamentos] }, T0)
  d = aplicarDeploy(d, { op: 'fim', texto: 'ok' }, '2026-12-11T13:00:00.000Z')
  const novo = novoDeploy({ atividade: 'a', projetos: [pagamentos] }, '2026-12-12T10:00:00.000Z', d)
  assert.deepEqual(novo.anterior, { iniciadoEm: T0, fimEm: '2026-12-11T13:00:00.000Z', situacao: 'finalizado', resumo: 'ok', projetos: ['pagamentos-api'] })
})

test('grava e lê com nome que tem espaço e acento', () => {
  const pasta = mkdtempSync(join(tmpdir(), 'deploys-'))
  const nome = 'deploy pagamentos é "já"'
  gravarDeploy(pasta, nome, novoDeploy({ atividade: nome, projetos: [pagamentos] }, T0))
  assert.ok(caminhoDoDeploy(pasta, nome).startsWith(join(pasta, '.deploys')))
  mudarDeploy(pasta, nome, { op: 'passo', n: 1, situacao: 'feito' })
  assert.equal(lerDeploy(pasta, nome).projetos[0].passos[0].situacao, 'feito')
  assert.equal(lerDeploy(pasta, 'não existe'), null)
})

test('bin/deploy.mjs registra passos e mostra o andamento', () => {
  const pasta = mkdtempSync(join(tmpdir(), 'deploys-cli-'))
  gravarDeploy(pasta, 'deploy pagamentos', novoDeploy({ atividade: 'deploy pagamentos', projetos: [pagamentos] }, T0))
  const bin = fileURLToPath(new URL('../bin/deploy.mjs', import.meta.url))
  const rodar = (...a) => execFileSync('node', [bin, '--pasta', pasta, '--por', 'deploy', 'deploy pagamentos', ...a], { encoding: 'utf8' })
  rodar('passo', '1', 'feito', 'MRs ok')
  const saida = rodar('passo', 'pagamentos-api', '2', 'andamento')
  assert.match(saida, /pagamentos-api: ✓ 1 {2}▶ 2/)
  assert.throws(() => rodar('passo', '9', 'feito'), /1, 2/)
})

test('comando com id de um deploy anterior é recusado', () => {
  const pasta = mkdtempSync(join(tmpdir(), 'deploys-id-'))
  gravarDeploy(pasta, 'a', novoDeploy({ atividade: 'a', projetos: [pagamentos] }, T0))
  assert.throws(() => mudarDeploy(pasta, 'a', { op: 'registro', texto: 'x' }, { id: '2026-12-10T00:00:00.000Z' }), /deploy anterior/)
  assert.equal(mudarDeploy(pasta, 'a', { op: 'registro', texto: 'x' }, { id: T0 }).registros.length, 1)
})
