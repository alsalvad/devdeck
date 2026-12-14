import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { Terminais } from '../src/terminais.mjs'
import { estadoDaTela } from '../src/chat.mjs'
import { argumentosDoClaude, resolverClaude } from '../src/claude.mjs'

const require = createRequire(import.meta.url)
const { Terminal } = require('@xterm/headless')
const { SerializeAddon } = require('@xterm/addon-serialize')

// pty falso: guarda o que foi escrito e deixa o teste mandar saída
function ptyFalso() {
  const criados = []
  return {
    criados,
    spawn(arquivo, args, opcoes) {
      const p = {
        arquivo,
        args,
        opcoes,
        escrito: [],
        tamanho: [opcoes.cols, opcoes.rows],
        morto: false,
        ouvirDados: null,
        ouvirSaida: null,
        onData: (f) => (p.ouvirDados = f),
        onExit: (f) => (p.ouvirSaida = f),
        write: (d) => p.escrito.push(d),
        resize: (c, r) => (p.tamanho = [c, r]),
        kill: () => (p.morto = true),
        saida: (d) => p.ouvirDados(d),
        sair: (codigo) => p.ouvirSaida({ exitCode: codigo })
      }
      criados.push(p)
      return p
    }
  }
}

const esperar = (ms) => new Promise((r) => setTimeout(r, ms))

test('abre o processo, lê a tela, acha opções e estado', async () => {
  const pty = ptyFalso()
  const t = new Terminais({ pty, Terminal, SerializeAddon })
  const { id } = t.abrir({ nome: 'orquestrador', cwd: '/a', arquivo: 'claude', args: ['oi'], meta: { sessionId: 's1' } })
  const p = pty.criados[0]
  assert.deepEqual(p.args, ['oi'])
  p.saida('● Trabalhando\r\n✻ Pensando… (esc to interrupt)\r\n')
  await esperar(350)
  assert.equal(t.ler(id).estado, 'working')
  p.saida('\x1b[2J\x1b[H Posso continuar?\r\n ❯ 1. Sim\r\n   2. Não\r\n')
  await esperar(350)
  const tela = t.ler(id)
  assert.equal(tela.vivo, true)
  assert.deepEqual(tela.opcoes.map((o) => o.numero), [1, 2])
  assert.equal(tela.estado, 'blocked')
  assert.equal(tela.sessionId, 's1')
  assert.match(t.serializar(id), /Posso continuar/)
  t.fechar(id)
})

test('enviarTexto manda o Enter separado; redimensionar e saída do processo', async () => {
  const pty = ptyFalso()
  const t = new Terminais({ pty, Terminal, SerializeAddon })
  const estados = []
  t.on('estado', (id, st) => estados.push(st))
  const { id } = t.abrir({ nome: 'x', cwd: '/a', arquivo: 'claude' })
  const p = pty.criados[0]
  t.enviarTexto(id, 'olá', true)
  assert.deepEqual(p.escrito, ['olá'])
  await esperar(200)
  assert.deepEqual(p.escrito, ['olá', '\r'])
  t.redimensionar(id, 90, 20)
  assert.deepEqual(p.tamanho, [90, 20])
  assert.deepEqual(t.tamanho(id), { cols: 90, rows: 20 })
  p.saida('tchau\r\n')
  p.sair(0)
  assert.equal(t.vivo(id), false)
  assert.equal(t.ler(id).vivo, false)
  assert.match(t.ler(id).motivo, /terminou/)
  assert.throws(() => t.escrever(id, 'x'), /fechou/)
  assert.equal(estados.at(-1).vivo, false)
})

test('noCaminho acha os chats vivos de uma pasta', () => {
  const pty = ptyFalso()
  const t = new Terminais({ pty, Terminal, SerializeAddon })
  const a = t.abrir({ nome: 'a', cwd: '/w/a', arquivo: 'claude' })
  t.abrir({ nome: 'b', cwd: '/w/b', arquivo: 'claude' })
  assert.deepEqual(t.noCaminho('/W/A', (x, y) => x.toLowerCase() === y.toLowerCase()).map((s) => s.id), [a.id])
  t.fecharTodos()
  assert.equal(t.noCaminho('/w/a', (x, y) => x === y).length, 0)
})

test('sem node-pty, abrir explica o motivo', () => {
  const t = new Terminais({ pty: null, Terminal, SerializeAddon })
  assert.throws(() => t.abrir({ nome: 'x', cwd: '/', arquivo: 'claude' }), /node-pty/)
})

test('estadoDaTela', () => {
  assert.equal(estadoDaTela(['> oi', '✻ Cooking… (esc to interrupt)']), 'working')
  assert.equal(estadoDaTela(['Pergunta', '❯ 1. Sim', '  2. Não']), 'blocked')
  assert.equal(estadoDaTela(['● Pronto.'], { trabalhou: true }), 'done')
  assert.equal(estadoDaTela(['╭─ Claude Code']), null)
})

test('resolverClaude e argumentosDoClaude', () => {
  const existe = (p) => p === 'C:\\bin\\claude.exe' || p === 'D:\\npm\\claude.cmd'
  assert.deepEqual(resolverClaude('claude', { plataforma: 'win32', env: { PATH: 'C:\\x;C:\\bin' }, existe }), { arquivo: 'C:\\bin\\claude.exe', prefixo: [], promptComoArgumento: true })
  const cmd = resolverClaude('claude', { plataforma: 'win32', env: { PATH: 'D:\\npm', ComSpec: 'cmd.exe' }, existe })
  assert.deepEqual(cmd, { arquivo: 'cmd.exe', prefixo: ['/d', '/c', 'D:\\npm\\claude.cmd'], promptComoArgumento: false })
  assert.deepEqual(resolverClaude('claude', { plataforma: 'linux', env: { PATH: '/usr/bin' }, existe: (p) => p === '/usr/bin/claude', casa: '/home/t' }), { arquivo: '/usr/bin/claude', prefixo: [], promptComoArgumento: true })
  // fora do PATH: o lugar do instalador nativo (~/.local/bin), que o VS Code nem sempre tem no PATH
  const casa = 'C:\\Users\\t'
  assert.equal(resolverClaude('claude', { plataforma: 'win32', env: { PATH: 'C:\\x' }, casa, existe: (p) => p === 'C:\\Users\\t\\.local\\bin\\claude.exe' }).arquivo, 'C:\\Users\\t\\.local\\bin\\claude.exe')
  // caminho completo na configuração
  assert.equal(resolverClaude('D:\\ferramentas\\claude.exe', { plataforma: 'win32', env: {}, casa, existe: (p) => p === 'D:\\ferramentas\\claude.exe' }).arquivo, 'D:\\ferramentas\\claude.exe')
  // não achou: erro que diz o que fazer, em vez do "File not found" do node-pty
  assert.throws(() => resolverClaude('claude', { plataforma: 'win32', env: { PATH: 'C:\\x' }, casa, existe: () => false }), (e) => e.code === 'sem_claude' && /atividades\.claude\.comando/.test(e.message))
  assert.deepEqual(argumentosDoClaude({ prompt: 'faça X', sessionId: 'u1', pastas: ['/a', '/b'], extras: ['--model', 'opus'] }), [
    'faça X',
    '--model',
    'opus',
    '--session-id',
    'u1',
    '--add-dir',
    '/a',
    '--add-dir',
    '/b'
  ])
  assert.deepEqual(argumentosDoClaude({ sessionId: 'u1', retomar: true }), ['--resume', 'u1'])
})

test('menuNaTela: menu de setas vira opções com as teclas para chegar nelas', async () => {
  const { menuNaTela } = await import('../src/chat.mjs')
  const tela = [' Quick safety check: Is this a project you trust?', '', ' ❯ No, exit', '   Yes, I trust this folder', '', ' enter to confirm · esc to cancel']
  assert.deepEqual(menuNaTela(tela), [
    { numero: 1, texto: 'No, exit', teclas: '\r' },
    { numero: 2, texto: 'Yes, I trust this folder', teclas: '\u001b[B\r' }
  ])
  assert.equal(estadoDaTela(tela), 'blocked')
  assert.deepEqual(menuNaTela(['❯ 1. Sim', '  2. Não', 'enter to confirm']), [])
  assert.deepEqual(menuNaTela(['nada aqui']), [])
})
