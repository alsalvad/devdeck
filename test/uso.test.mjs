import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gravarUso, lerJanela, lerUso, prepararSettings, quandoZera, usoDoPayload } from '../src/uso.mjs'

const BIN = fileURLToPath(new URL('../bin/statusline.mjs', import.meta.url))
const payload = { rate_limits: { five_hour: { used_percentage: 15, resets_at: 1797300000 }, seven_day: { used_percentage: 26.4, resets_at: 1797600000 } } }

test('usoDoPayload lê as duas janelas e tolera variações', () => {
  assert.deepEqual(usoDoPayload(payload), {
    sessao: { usado: 15, zeraEm: new Date(1797300000 * 1000).toISOString() },
    semana: { usado: 26.4, zeraEm: new Date(1797600000 * 1000).toISOString() }
  })
  assert.deepEqual(lerJanela({ utilization: 140, resets_at: '2026-12-14T05:00:00Z' }), { usado: 100, zeraEm: '2026-12-14T05:00:00.000Z' })
  assert.equal(quandoZera(''), null)
  assert.equal(usoDoPayload({}), null)
  assert.equal(usoDoPayload({ rate_limits: { five_hour: {} } }), null)
})

test('gravarUso grava o que mudou e segura repetições por 15 s', () => {
  const pasta = mkdtempSync(join(tmpdir(), 'uso-'))
  const uso = usoDoPayload(payload)
  const t0 = new Date('2026-12-14T00:00:00Z')
  assert.equal(gravarUso(pasta, uso, { agora: t0 }), true)
  assert.equal(gravarUso(pasta, uso, { agora: new Date(t0.getTime() + 5000) }), false)
  assert.equal(gravarUso(pasta, uso, { agora: new Date(t0.getTime() + 20000) }), true)
  const outro = { ...uso, sessao: { ...uso.sessao, usado: 16 } }
  assert.equal(gravarUso(pasta, outro, { agora: new Date(t0.getTime() + 21000) }), true)
  assert.equal(lerUso(pasta).sessao.usado, 16)
  assert.equal(gravarUso(pasta, null), false)
})

test('bin/statusline.mjs grava o uso e repassa para a statusline do projeto', () => {
  const pasta = mkdtempSync(join(tmpdir(), 'uso-bin-'))
  const r = spawnSync(process.execPath, [BIN, '--pasta', pasta, '--sem-repassar'], { input: JSON.stringify(payload), encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(lerUso(pasta).semana.usado, 26.4)
  // entrada que não é JSON: não quebra nem grava
  const vazia = mkdtempSync(join(tmpdir(), 'uso-bin-'))
  assert.equal(spawnSync(process.execPath, [BIN, '--pasta', vazia, '--sem-repassar'], { input: 'xx', encoding: 'utf8' }).status, 0)
  assert.equal(lerUso(vazia), null)

  // statusline do projeto (no cwd que o Claude manda): roda com o mesmo JSON e a saída passa adiante
  const sh = spawnSync(process.platform === 'win32' ? 'bash' : 'sh', ['-c', 'echo ok'], { encoding: 'utf8' })
  if (sh.status !== 0) return // sem shell POSIX nesta máquina
  const proj = mkdtempSync(join(tmpdir(), 'uso-proj-'))
  mkdirSync(join(proj, '.claude'))
  writeFileSync(join(proj, '.claude', 'settings.json'), JSON.stringify({ statusLine: { type: 'command', command: 'echo "minha linha"' } }))
  const comCwd = { ...payload, workspace: { current_dir: proj } }
  const r2 = spawnSync(process.execPath, [BIN, '--pasta', pasta], { input: JSON.stringify(comCwd), encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: join(proj, 'nada') } })
  assert.equal(r2.stdout.trim(), 'minha linha')
})

test('prepararSettings escreve só a statusline', () => {
  const pasta = mkdtempSync(join(tmpdir(), 'uso-set-'))
  const arq = prepararSettings(pasta, "node '/x/bin/statusline.mjs' --pasta '/d'")
  assert.deepEqual(JSON.parse(readFileSync(arq, 'utf8')), { statusLine: { type: 'command', command: "node '/x/bin/statusline.mjs' --pasta '/d'", padding: 0 } })
})
