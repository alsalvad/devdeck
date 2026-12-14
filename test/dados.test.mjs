import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as dados from '../src/dados.mjs'
import * as progresso from '../src/progresso.mjs'
import * as deploys from '../src/deploy.mjs'

const pasta = () => mkdtempSync(join(tmpdir(), 'ativ-dados-'))
const doc = (...nomes) => JSON.stringify({ versao: 1, atividades: nomes.map((nome) => ({ nome, titulo: '', worktrees: [], chats: [] })) }, null, 2) + '\n'

test('cria o arquivo vazio na primeira leitura', () => {
  const p = pasta()
  assert.deepEqual(JSON.parse(dados.lerTexto(p)), { versao: 1, atividades: [] })
})

test('só grava por cima de um texto que a página conhece', () => {
  const p = pasta()
  const base = dados.lerTexto(p)
  assert.deepEqual(dados.salvarSeConhecido(p, doc('loja-1'), [base]), { ok: true })
  // alguém mudou o arquivo por fora
  writeFileSync(dados.caminhoDoArquivo(p), doc('loja-2'))
  assert.throws(() => dados.salvarSeConhecido(p, doc('loja-1', 'loja-3'), [base, doc('loja-1')]), /mudou fora/)
  assert.equal(readFileSync(dados.caminhoDoArquivo(p), 'utf8'), doc('loja-2'))
  assert.throws(() => dados.salvarSeConhecido(p, '{quebrado', []), /não é JSON/)
})

test('exporta e importa atividades com etapas e deploy', () => {
  const origem = pasta()
  dados.salvarSeConhecido(origem, doc('loja-1', 'loja-2'), [dados.lerTexto(origem)])
  progresso.mudar(origem, 'loja-1', { op: 'etapa', etapa: 'testes', texto: 'ok' })
  deploys.gravarDeploy(origem, 'loja-2', deploys.novoDeploy({ atividade: 'loja-2', projetos: [{ chave: 'p', nome: 'p', passos: [{ n: 1, titulo: 'Validar' }] }] }))
  const exp = dados.exportar(origem, '2026-12-13T00:00:00.000Z')
  assert.equal(exp.formato, 'atividades-export')
  assert.deepEqual(Object.keys(exp.progresso), ['loja-1'])
  assert.deepEqual(Object.keys(exp.deploys), ['loja-2'])

  const destino = pasta()
  dados.salvarSeConhecido(destino, doc('loja-2'), [dados.lerTexto(destino)])
  const imp = dados.lerImportacao(JSON.stringify(exp))
  const r = dados.importar(destino, imp, 'mesclar')
  assert.deepEqual(r.entraram, ['loja-1'])
  assert.deepEqual(r.ignoradas, ['loja-2'])
  assert.deepEqual(JSON.parse(dados.lerTexto(destino)).atividades.map((a) => a.nome), ['loja-2', 'loja-1'])
  assert.equal(progresso.ler(destino, 'loja-1').atual, 'testes')
  assert.equal(deploys.lerDeploy(destino, 'loja-2'), null) // a loja-2 de lá não entrou

  const r2 = dados.importar(destino, imp, 'substituir')
  assert.deepEqual(r2.entraram, ['loja-1', 'loja-2'])
  assert.deepEqual(JSON.parse(dados.lerTexto(destino)).atividades.map((a) => a.nome), ['loja-1', 'loja-2'])
  assert.ok(deploys.lerDeploy(destino, 'loja-2'))
})

test('importação aceita um atividades.json simples e recusa o que não é', () => {
  assert.equal(dados.lerImportacao(doc('a')).atividades.length, 1)
  assert.throws(() => dados.lerImportacao('nada'), /não é JSON/)
  assert.throws(() => dados.lerImportacao('{"x":1}'), /atividades/)
})
