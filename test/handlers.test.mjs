import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { criarHandlers } from '../src/handlers.mjs'
import { Terminais } from '../src/terminais.mjs'
import { normalizar } from '../src/ambiente.mjs'
import * as dados from '../src/dados.mjs'

const require = createRequire(import.meta.url)
const { Terminal } = require('@xterm/headless')
const { SerializeAddon } = require('@xterm/addon-serialize')

function ptyFalso() {
  const criados = []
  return {
    criados,
    spawn(arquivo, args, opcoes) {
      const p = { arquivo, args, opcoes, escrito: [], onData: (f) => (p.dados = f), onExit: (f) => (p.saiu = f), write: (d) => p.escrito.push(d), resize() {}, kill() {} }
      criados.push(p)
      return p
    }
  }
}

function montar() {
  const raiz = realpathSync(mkdtempSync(join(tmpdir(), 'ativ-h-')))
  const projetos = join(raiz, 'projetos')
  const repo = join(projetos, 'loja-web')
  mkdirSync(repo, { recursive: true })
  const git = (...a) => execFileSync('git', ['-C', repo, ...a], { stdio: 'pipe' })
  git('init', '-q', '-b', 'main')
  git('config', 'user.email', 't@exemplo.com')
  git('config', 'user.name', 'T')
  writeFileSync(join(repo, 'a.txt'), 'a\n')
  git('add', '.')
  git('commit', '-q', '-m', 'a')
  const pty = ptyFalso()
  const terminais = new Terminais({ pty, Terminal, SerializeAddon })
  const chamadas = []
  const ui = new Proxy({}, { get: (_, nome) => (...args) => chamadas.push([nome, ...args]) })
  const cfg = { pasta: join(raiz, 'dados'), raizes: [projetos], pastaWorktrees: join(raiz, 'wt'), comandoClaude: 'claude', argumentosClaude: ['--model', 'opus'], links: { 'loja-web': 'http://{worktree}.loja.localhost' } }
  const { handlers } = criarHandlers({ config: () => cfg, terminais, ui })
  return { raiz, repo, pty, terminais, chamadas, handlers, cfg }
}

test('contexto, criar worktree, sugestões e arquivos', async () => {
  const { handlers, repo } = montar()
  const ctx = await handlers.contexto({})
  assert.deepEqual(ctx.projetos.map((p) => p.name), ['loja-web'])
  assert.equal(ctx.workspaces[0].status.state, 'inactive')
  assert.equal(ctx.links['loja-web'], 'http://{worktree}.loja.localhost')

  const { workspace } = await handlers.criar({ projectId: normalizar(repo), nome: 'loja-1042' })
  assert.equal(workspace.branch, 'loja-1042')
  const { sugestoes } = await handlers.sugestoes({ nome: 'loja-1042', excluir: [] })
  assert.deepEqual(sugestoes.map((s) => s.workspaceId), [workspace.id])

  writeFileSync(join(workspace.path, 'novo.txt'), 'x\n')
  const { projetos } = await handlers.arquivos({ worktrees: [{ workspaceId: workspace.id, projeto: 'loja-web', path: workspace.path }] })
  assert.equal(projetos[0].ok, true)
  assert.deepEqual(projetos[0].arquivos.map((f) => f.caminho), ['novo.txt'])

  const { workspace: achado } = await handlers['ambiente.achar']({ path: workspace.path.toUpperCase() === workspace.path ? workspace.path : workspace.path })
  assert.equal(achado.id, workspace.id)
})

test('chat: abre o Claude com prompt, sessão e pastas; lê, envia, retoma e mostra a situação no worktree', async () => {
  const { handlers, pty, cfg, repo } = montar()
  const atividade = { nome: 'loja-1', titulo: 'Teste', worktrees: [{ projeto: 'loja-web', path: normalizar(repo), branch: 'main' }], chats: [] }
  const r = handlers['chat.criar']({ atividade, nomeChat: 'orquestrador' })
  assert.ok(r.terminalId && r.sessionId)
  assert.equal(r.cwd, normalizar(cfg.pasta))
  const p = pty.criados[0]
  // no Windows o Claude pode vir por .exe (prompt como argumento) ou pelo cmd (prompt digitado depois)
  const args = p.args.join(' ')
  assert.match(args, /--session-id/)
  assert.match(args, /--add-dir/)
  assert.match(args, /--model opus/)
  assert.equal(p.opcoes.cwd, normalizar(cfg.pasta))

  p.dados('Olá\r\n✻ Pensando… (esc to interrupt)\r\n')
  await new Promise((ok) => setTimeout(ok, 350))
  assert.equal(handlers['chat.ler']({ terminalId: r.terminalId }).estado, 'working')
  handlers['chat.enviar']({ terminalId: r.terminalId, text: 'oi', enter: false })
  assert.ok(p.escrito.includes('oi'))

  // chat de projeto roda dentro do worktree, e a linha do worktree mostra a situação
  const r2 = handlers['chat.criar']({ atividade, nomeChat: 'loja-web', cwd: repo })
  pty.criados[1].dados('✻ Lendo… (esc to interrupt)\r\n')
  await new Promise((ok) => setTimeout(ok, 350))
  const ctx = await handlers.contexto({ fresco: true })
  assert.equal(ctx.workspaces.find((w) => w.isMainWorktree).status.state, 'working')
  handlers['chat.fechar']({ terminalId: r2.terminalId })

  const retomado = handlers['chat.retomar']({ workspaceId: r.cwd, sessionId: r.sessionId, nome: 'orquestrador' })
  assert.match(pty.criados[2].args.join(' '), new RegExp(`--resume ${r.sessionId}`))
  assert.notEqual(retomado.terminalId, r.terminalId)
  assert.throws(() => handlers['chat.retomar']({ workspaceId: r.cwd }), /sessão/)
})

test('documento: salvar só sobre texto conhecido; exportar e importar pela ui', async () => {
  const { handlers, chamadas, cfg } = montar()
  const { texto } = handlers['doc.ler']()
  const novo = JSON.stringify({ versao: 1, atividades: [{ nome: 'loja-1', worktrees: [], chats: [] }] }, null, 2) + '\n'
  assert.deepEqual(handlers.salvarArquivo({ texto: novo, conhecidos: [texto] }), { ok: true })
  assert.throws(() => handlers.salvarArquivo({ texto: '{"versao":1,"atividades":[]}', conhecidos: [] }), /mudou fora/)
  assert.ok(chamadas.some(([n]) => n === 'gravou'))
  assert.equal(dados.lerTexto(cfg.pasta), novo)
})

test('pty: anexar devolve a tela e o tamanho; abrir externo só aceita http(s)', async () => {
  const { handlers, pty, chamadas } = montar()
  const r = handlers['chat.criar']({ atividade: { nome: 'a', worktrees: [], chats: [] }, nomeChat: 'x' })
  pty.criados[0].dados('\x1b[32mverde\x1b[0m\r\n')
  await new Promise((ok) => setTimeout(ok, 50))
  const a = handlers['pty.anexar']({ terminalId: r.terminalId })
  assert.match(a.tela, /verde/)
  assert.deepEqual(a.tamanho, { cols: 120, rows: 36 })
  assert.equal(a.vivo, true)
  handlers['pty.redimensionar']({ terminalId: r.terminalId, cols: 100, rows: 30 })
  assert.deepEqual(handlers['pty.anexar']({ terminalId: r.terminalId }).tamanho, { cols: 100, rows: 30 })
  assert.ok(chamadas.filter(([n]) => n === 'anexar').length === 2)
  await assert.rejects(handlers.abrirExterno({ url: 'file:///etc/passwd' }), /http/)
})

test('projetos: adicionar pela pasta (raiz, subpasta ou não-git) e remover', async () => {
  const { handlers, raiz, repo, cfg } = montar()
  cfg.raizes = []
  cfg.projetos = []
  let escolhida = null
  const { handlers: h } = criarHandlers({
    config: () => cfg,
    terminais: new Terminais({ pty: ptyFalso(), Terminal, SerializeAddon }),
    ui: { escolherPastaDoProjeto: async () => escolhida, gravarProjetos: async (l) => (cfg.projetos = l), emitir() {} }
  })
  assert.equal((await h.contexto({ fresco: true })).projetos.length, 0)

  assert.deepEqual(await h['projetos.adicionar'](), { cancelado: true })

  mkdirSync(join(repo, 'src'))
  escolhida = join(repo, 'src')
  const r = await h['projetos.adicionar']()
  assert.equal(r.path, normalizar(repo))
  assert.equal(r.deSubpasta, true)
  assert.equal(r.jaTinha, false)
  const ctx = await h.contexto({ fresco: true })
  assert.deepEqual(ctx.projetos.map((p) => [p.name, p.escolhido]), [['loja-web', true]])

  escolhida = repo
  assert.equal((await h['projetos.adicionar']()).jaTinha, true)
  assert.equal(cfg.projetos.length, 1)

  const solta = join(raiz, 'solta')
  mkdirSync(solta)
  escolhida = solta
  await assert.rejects(h['projetos.adicionar'](), (e) => e.code === 'nao_e_git')

  await h['projetos.remover']({ path: normalizar(repo) })
  assert.deepEqual(cfg.projetos, [])
  assert.equal((await h.contexto({ fresco: true })).projetos.length, 0)
  void handlers
})
