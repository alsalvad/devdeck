import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import * as p from '../src/progresso.mjs'

test('ir para uma etapa marca as anteriores como feitas e guarda o início', () => {
  const e = p.aplicar(p.vazio(), { op: 'etapa', etapa: 'desenvolvimento' }, 'T1')
  assert.deepEqual(p.situacoes(e).slice(0, 4).map((x) => x.situacao), ['feita', 'feita', 'atual', 'futura'])
  assert.equal(e.inicio.desenvolvimento, 'T1')
  assert.equal(p.proximaEtapa(e), 'testes')
})

test('situações: feitas, atual, futuras e puladas', () => {
  let e = p.aplicar(p.vazio(), { op: 'etapa', etapa: 'testes' })
  e = p.aplicar(e, { op: 'pular', etapa: 'homologacao' })
  assert.deepEqual(p.situacoes(e).map((x) => x.situacao), ['feita', 'feita', 'feita', 'atual', 'futura', 'pulada', 'futura', 'futura'])
  assert.equal(p.rotulo(e), 'testes')
})

test('avançar pula etapas puladas e conclui no fim', () => {
  let e = p.aplicar(p.vazio(), { op: 'etapa', etapa: 'code-review' })
  e = p.aplicar(e, { op: 'pular', etapa: 'homologacao' })
  e = p.aplicar(e, { op: 'avancar' })
  assert.equal(e.atual, 'deploy')
  e = p.aplicar(e, { op: 'avancar' })
  e = p.aplicar(e, { op: 'avancar', texto: 'validado em produção' })
  assert.equal(e.concluida, true)
  assert.equal(p.rotulo(e), 'concluída')
  assert.equal(p.ultimoResumo(e).texto, 'validado em produção')
})

test('pular a etapa atual leva para a próxima; etapa inválida dá erro claro', () => {
  let e = p.aplicar(p.vazio(), { op: 'etapa', etapa: 'estudo' })
  e = p.aplicar(e, { op: 'pular', etapa: 'estudo' })
  assert.equal(e.atual, 'planejamento')
  assert.throws(() => p.aplicar(e, { op: 'etapa', etapa: 'xyz' }), /Etapa desconhecida/)
})

test('resumo, bloqueio e quem fez ficam nos eventos', () => {
  let e = p.aplicar(p.vazio(), { op: 'resumo', texto: 'li o código', por: 'orquestrador' })
  e = p.aplicar(e, { op: 'bloquear', bloqueada: true, texto: 'esperando acesso' })
  assert.equal(e.bloqueada, true)
  assert.equal(e.eventos[0].por, 'orquestrador')
  assert.equal(p.ultimoResumo(e).texto, 'li o código')
})

test('gravar e ler do disco; bin/etapa.mjs escreve no mesmo lugar', () => {
  const pasta = mkdtempSync(join(tmpdir(), 'ativ-'))
  p.mudar(pasta, 'loja-1', { op: 'etapa', etapa: 'planejamento' })
  const bin = fileURLToPath(new URL('../bin/etapa.mjs', import.meta.url))
  const saida = execFileSync('node', [bin, '--pasta', pasta, '--por', 'orquestrador', 'loja-1', 'avancar', 'plano aprovado'], { encoding: 'utf8' })
  assert.match(saida, /loja-1: desenvolvimento/)
  const todos = p.lerTodos(pasta)
  assert.equal(todos['loja-1'].atual, 'desenvolvimento')
  assert.equal(todos['loja-1'].eventos.at(-1).por, 'orquestrador')
})
