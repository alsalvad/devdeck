// O ambiente de trabalho visto pelo git: os repositórios que existem nas pastas de projetos e os
// worktrees de cada um. Não depende de nenhuma ferramenta além do próprio git.
// Sem vscode: testado com node --test sobre repositórios de verdade criados numa pasta temporária.

import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'

const IGNORAR = new Set(['node_modules', 'vendor', 'dist', 'build', 'target', '.git'])

/** Caminho em forma única: absoluto, com barras normais e, no Windows, a letra do drive maiúscula. */
export function normalizar(p) {
  let s = resolve(String(p ?? '')).replace(/\\/g, '/')
  if (/^[a-z]:\//.test(s)) s = s[0].toUpperCase() + s.slice(1)
  return s.length > 3 ? s.replace(/\/+$/, '') : s
}

/** Dois caminhos são o mesmo? No Windows e no macOS, sem diferenciar maiúsculas. */
export function mesmoCaminho(a, b, plataforma = process.platform) {
  const x = normalizar(a)
  const y = normalizar(b)
  return plataforma === 'linux' ? x === y : x.toLowerCase() === y.toLowerCase()
}

export function git(cwd, args, { timeoutMs = 20000 } = {}) {
  return new Promise((ok, falha) => {
    execFile('git', ['-C', cwd, ...args], { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, windowsHide: true }, (erro, stdout, stderr) => {
      if (erro) {
        const msg = String(stderr || erro.message).trim().split('\n').filter(Boolean).at(-1) ?? 'git falhou'
        return falha(Object.assign(new Error(msg), { code: erro.code === 'ENOENT' ? 'sem_git' : 'git' }))
      }
      ok(String(stdout))
    })
  })
}

/** Repositórios principais (pasta com .git dentro) nas raízes, descendo até `profundidade` níveis. */
export function acharRepositorios(raizes, profundidade = 2) {
  const achados = new Map()
  const visitar = (dir, nivel) => {
    let st
    try {
      st = statSync(join(dir, '.git'))
    } catch {
      st = null
    }
    if (st) {
      // .git pasta: repositório principal; .git arquivo: worktree (o principal vem pelo git worktree list)
      achados.set(normalizar(dir), { path: normalizar(dir), principal: st.isDirectory() })
      return
    }
    if (nivel >= profundidade) return
    let filhos = []
    try {
      filhos = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const f of filhos) {
      if (!f.isDirectory() || f.name.startsWith('.') || IGNORAR.has(f.name)) continue
      visitar(join(dir, f.name), nivel + 1)
    }
  }
  for (const r of raizes) if (r && existsSync(r)) visitar(r, 0)
  return [...achados.values()]
}

/** Saída de `git worktree list --porcelain` → [{ path, branch, head, principal, bare }]. */
export function lerWorktreeList(texto) {
  const lista = []
  let atual = null
  for (const linha of String(texto).split(/\r?\n/)) {
    if (linha.startsWith('worktree ')) {
      atual = { path: normalizar(linha.slice(9)), branch: null, head: null, bare: false, principal: lista.length === 0 }
      lista.push(atual)
    } else if (!atual) continue
    else if (linha.startsWith('branch ')) atual.branch = linha.slice(7).replace(/^refs\/heads\//, '')
    else if (linha.startsWith('HEAD ')) atual.head = linha.slice(5)
    else if (linha === 'bare') atual.bare = true
    else if (linha === 'detached') atual.branch = null
  }
  return lista
}

/**
 * Repositório principal de uma pasta escolhida pela pessoa (a raiz, uma subpasta ou um worktree dele).
 * Erro com code 'nao_e_git' se a pasta não estiver num repositório git.
 */
export async function repositorioDaPasta(pasta) {
  try {
    await git(pasta, ['rev-parse', '--show-toplevel'])
  } catch {
    throw Object.assign(new Error(`A pasta ${normalizar(pasta)} não é um repositório git. Escolha a pasta do projeto (onde fica o .git).`), { code: 'nao_e_git' })
  }
  return principalDe(pasta)
}

/** Pasta do repositório principal de um checkout qualquer (principal ou worktree). */
export async function principalDe(path) {
  const comum = (await git(path, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).trim()
  return normalizar(basename(comum) === '.git' ? dirname(comum) : comum)
}

/**
 * Projetos (um por repositório principal) e workspaces (o checkout principal e cada worktree),
 * no formato que a página usa.
 */
export async function descobrir({ raizes, extras = [], profundidade = 2 }) {
  const candidatos = acharRepositorios(raizes, profundidade)
  for (const e of extras) if (e && existsSync(join(e, '.git'))) candidatos.push({ path: normalizar(e), principal: statSync(join(e, '.git')).isDirectory() })
  const principais = new Set()
  await Promise.all(
    candidatos.map(async (c) => {
      if (c.principal) return principais.add(c.path)
      try {
        principais.add(await principalDe(c.path))
      } catch {}
    })
  )
  const projetos = []
  const workspaces = []
  const vistos = new Set()
  await Promise.all(
    [...principais].map(async (repo) => {
      let lista
      try {
        lista = lerWorktreeList(await git(repo, ['worktree', 'list', '--porcelain']))
      } catch {
        return
      }
      const nome = basename(repo)
      projetos.push({ id: repo, name: nome, kind: 'git', path: repo })
      for (const w of lista) {
        if (w.bare || vistos.has(w.path.toLowerCase())) continue
        vistos.add(w.path.toLowerCase())
        workspaces.push({
          id: w.path,
          kind: 'worktree',
          name: basename(w.path),
          branch: w.branch,
          projectId: repo,
          project: nome,
          path: w.path,
          isMainWorktree: w.principal,
          existe: existsSync(w.path)
        })
      }
    })
  )
  projetos.sort((a, b) => a.name.localeCompare(b.name))
  workspaces.sort((a, b) => a.project.localeCompare(b.project) || a.name.localeCompare(b.name))
  return { projetos, workspaces }
}

/** Onde fica o worktree novo: <pastaWorktrees>/<repo>/<nome>, ou ~/worktrees/<repo>/<nome>. */
export function destinoDoWorktree({ repo, nome, pastaWorktrees }) {
  const base = String(pastaWorktrees ?? '').trim() ? String(pastaWorktrees).replace(/^~(?=$|[\\/])/, homedir()) : join(homedir(), 'worktrees')
  return normalizar(join(base, basename(repo), nome))
}

/** Branch base para um worktree novo: a do origin/HEAD, senão main/master/develop, senão HEAD. */
async function branchBase(repo) {
  try {
    return (await git(repo, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'])).trim()
  } catch {}
  for (const b of ['origin/main', 'origin/master', 'origin/develop', 'main', 'master', 'develop']) {
    try {
      await git(repo, ['rev-parse', '--verify', '--quiet', b])
      return b
    } catch {}
  }
  return 'HEAD'
}

const NOME_VALIDO = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/

/** Cria o worktree <nome> (branch <nome>, nova a partir da base, ou a que já existe). */
export async function criarWorktree({ repo, nome, pastaWorktrees }) {
  if (!NOME_VALIDO.test(nome) || nome.includes('..')) throw new Error(`"${nome}" não serve como nome de branch: use letras, números, ponto, hífen, _ e /`)
  const destino = destinoDoWorktree({ repo, nome: nome.replace(/\//g, '-'), pastaWorktrees })
  if (existsSync(destino)) throw new Error(`Já existe uma pasta em ${destino}. Vincule o worktree existente ou apague a pasta.`)
  mkdirSync(dirname(destino), { recursive: true })
  let existe = false
  try {
    await git(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${nome}`])
    existe = true
  } catch {}
  if (existe) await git(repo, ['worktree', 'add', destino, nome], { timeoutMs: 120000 })
  else await git(repo, ['worktree', 'add', '-b', nome, destino, await branchBase(repo)], { timeoutMs: 120000 })
  return destino
}

/** Remove o worktree sem --force: o git recusa se houver mudança não commitada. A branch fica. */
export async function removerWorktree(path) {
  const repo = await principalDe(path)
  if (mesmoCaminho(repo, path)) throw new Error('é o repositório principal')
  await git(repo, ['worktree', 'remove', normalizar(path)], { timeoutMs: 120000 })
}
