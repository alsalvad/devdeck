import { test } from 'node:test'
import assert from 'node:assert/strict'
import { detectarClaude, dividirArgumentos, juntarArgumentos, lerConfiguracao, testarClaude, validarConfig } from '../src/configuracao.mjs'

test('dividirArgumentos / juntarArgumentos', () => {
  assert.deepEqual(dividirArgumentos('--model opus  --append-system-prompt "faça X e Y"'), ['--model', 'opus', '--append-system-prompt', 'faça X e Y'])
  assert.deepEqual(dividirArgumentos("--add-dir 'C:\\Meus Projetos\\x'"), ['--add-dir', 'C:\\Meus Projetos\\x'])
  assert.deepEqual(dividirArgumentos(''), [])
  assert.throws(() => dividirArgumentos('--x "aberto'), /aspas/)
  const lista = ['--model', 'opus', '--p', 'com espaço']
  assert.deepEqual(dividirArgumentos(juntarArgumentos(lista)), lista)
})

test('validarConfig aceita só as chaves da tela', () => {
  assert.equal(validarConfig('claude.comando', '  /usr/bin/claude '), '/usr/bin/claude')
  assert.deepEqual(validarConfig('claude.argumentos', ['--a', ' ', 'b']), ['--a', 'b'])
  assert.equal(validarConfig('incluirPastasAbertas', false), false)
  assert.throws(() => validarConfig('links', {}), (e) => e.code === 'chave_desconhecida')
  assert.throws(() => validarConfig('pasta', 'a\nb'))
  assert.throws(() => validarConfig('incluirPastasAbertas', 'sim'))
})

test('lerConfiguracao: Linux, com detecção em ~/.local/bin e a opção de pular permissões', () => {
  const valores = { 'claude.argumentos': ['--dangerously-skip-permissions', '--model', 'opus'] }
  const c = lerConfiguracao((k, d) => valores[k] ?? d, { plataforma: 'linux', casa: '/home/t', env: { PATH: '/usr/bin' }, pastaPadrao: '/home/t/atividades' })
  assert.equal(c.pularPermissoes, true)
  assert.equal(c.argumentosTexto, '--model opus')
  assert.equal(c.pastaWorktreesPadrao.replace(/\\/g, '/'), '/home/t/worktrees')
  // sem nada instalado no teste: erro que explica
  assert.equal(c.claude.detectado.ok, false)
  assert.match(c.claude.detectado.erro, /atividades\.claude\.comando/)
  const achado = detectarClaude('claude', { plataforma: 'linux', casa: '/home/t', env: { PATH: '/usr/bin' }, existe: (p) => p === '/home/t/.local/bin/claude' })
  assert.deepEqual(achado, { ok: true, arquivo: '/home/t/.local/bin/claude' })
})

test('testarClaude roda o executável com --version', async () => {
  // o próprio node faz o papel do claude: aceita --version
  const r = await testarClaude(process.execPath)
  assert.equal(r.ok, true)
  assert.match(r.versao, /^v\d+/)
  const falha = await testarClaude(process.platform === 'win32' ? 'C:\\nao\\existe\\claude.exe' : '/nao/existe/claude')
  assert.equal(falha.ok, false)
})

test('acharNode: node do PATH, ou o VS Code como Node quando não há node', async () => {
  const { acharNode } = await import('../src/handlers.mjs')
  assert.equal(acharNode({ plataforma: 'linux', env: { PATH: '/usr/bin' }, existe: (p) => p === '/usr/bin/node', versions: { electron: '1' } }), 'node')
  assert.equal(
    acharNode({ plataforma: 'linux', env: { PATH: '/usr/bin' }, existe: () => false, execPath: '/usr/share/code/code', versions: { electron: '1' } }),
    "ELECTRON_RUN_AS_NODE=1 '/usr/share/code/code'"
  )
  assert.equal(
    acharNode({ plataforma: 'win32', env: { PATH: 'C:\\x' }, existe: () => false, execPath: 'C:\\Program Files\\VS Code\\Code.exe', versions: { electron: '1' } }),
    "ELECTRON_RUN_AS_NODE=1 'C:/Program Files/VS Code/Code.exe'"
  )
})
