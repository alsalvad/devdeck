// Arquivos modificados num worktree: o que mudou desde a branch base (commitado ou não).

import { execFile } from 'node:child_process'

function git(cwd, args, timeout = 15000) {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd, timeout, maxBuffer: 20 * 1024 * 1024 }, (erro, stdout) => (erro ? reject(erro) : resolve(stdout)))
  })
}
const tentar = (p) => p.then((v) => v.trim(), () => null)

/** Branch base: a do origin/HEAD; senão main, master ou develop, a que existir. */
async function baseDe(cwd) {
  const remota = await tentar(git(cwd, ['rev-parse', '--abbrev-ref', 'origin/HEAD']))
  if (remota && remota !== 'origin/HEAD') return remota
  for (const b of ['origin/main', 'origin/master', 'origin/develop', 'main', 'master', 'develop']) {
    if (await tentar(git(cwd, ['rev-parse', '--verify', '--quiet', b]))) return b
  }
  return null
}

/** Interpreta `git diff --numstat -z` (com renomeações). */
export function lerNumstat(saida) {
  const linhas = {}
  const partes = saida.split('\0')
  for (let i = 0; i < partes.length; i++) {
    const p = partes[i]
    if (!p) continue
    const m = p.match(/^(\d+|-)\t(\d+|-)\t(.*)$/)
    if (!m) continue
    let arquivo = m[3]
    if (arquivo === '') {
      // renomeação: os dois caminhos vêm nos campos seguintes
      i += 2
      arquivo = partes[i]
    }
    linhas[arquivo] = { mais: m[1] === '-' ? null : Number(m[1]), menos: m[2] === '-' ? null : Number(m[2]) }
  }
  return linhas
}

/** Interpreta `git diff --name-status -z`. */
export function lerNameStatus(saida) {
  const tipos = {}
  const partes = saida.split('\0').filter((x) => x !== '')
  for (let i = 0; i < partes.length; i++) {
    const st = partes[i]
    const letra = st[0]
    if (letra === 'R' || letra === 'C') {
      tipos[partes[i + 2]] = { tipo: letra === 'R' ? 'renomeado' : 'novo', de: partes[i + 1] }
      i += 2
    } else {
      tipos[partes[i + 1]] = { tipo: { M: 'modificado', A: 'novo', D: 'removido', T: 'modificado' }[letra] ?? 'modificado' }
      i += 1
    }
  }
  return tipos
}

/** Caminhos com mudança não commitada, de `git status --porcelain -z`. */
export function lerStatus(saida) {
  const pendentes = new Set()
  const novos = new Set()
  const partes = saida.split('\0').filter((x) => x !== '')
  for (let i = 0; i < partes.length; i++) {
    const xy = partes[i].slice(0, 2)
    const caminho = partes[i].slice(3)
    pendentes.add(caminho)
    if (xy === '??') novos.add(caminho)
    if (xy[0] === 'R' || xy[0] === 'C') i += 1 // o caminho antigo vem em seguida
  }
  return { pendentes, novos }
}

export async function arquivosDoWorktree(cwd) {
  if (!(await tentar(git(cwd, ['rev-parse', '--is-inside-work-tree'])))) throw new Error('não é um repositório git')
  const base = await baseDe(cwd)
  const mb = base ? await tentar(git(cwd, ['merge-base', 'HEAD', base])) : null
  const ref = mb ?? 'HEAD'
  const [numstat, nameStatus, status, commits] = await Promise.all([
    git(cwd, ['diff', '--numstat', '-z', '-M', ref]),
    git(cwd, ['diff', '--name-status', '-z', '-M', ref]),
    git(cwd, ['status', '--porcelain', '-z', '--untracked-files=all']),
    mb ? tentar(git(cwd, ['rev-list', '--count', `${mb}..HEAD`])) : Promise.resolve('0')
  ])
  const linhas = lerNumstat(numstat)
  const tipos = lerNameStatus(nameStatus)
  const { pendentes, novos } = lerStatus(status)
  const arquivos = Object.keys(tipos).map((caminho) => ({
    caminho,
    ...tipos[caminho],
    ...(linhas[caminho] ?? { mais: null, menos: null }),
    commitado: !pendentes.has(caminho)
  }))
  for (const caminho of novos) {
    if (tipos[caminho]) continue
    arquivos.push({ caminho, tipo: 'novo', mais: null, menos: null, commitado: false })
  }
  arquivos.sort((a, b) => a.caminho.localeCompare(b.caminho))
  const branch = await tentar(git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']))
  return { base: base?.replace(/^origin\//, '') ?? null, branch, commits: Number(commits ?? 0), arquivos }
}

/** Quantos arquivos estão alterados e sem commit (inclui os não rastreados). */
export async function pendentesDoWorktree(cwd) {
  return lerStatus(await git(cwd, ['status', '--porcelain', '-z'])).pendentes.size
}

/** Commits do HEAD que não estão em nenhum remoto (nunca foram enviados com push). */
export async function commitsSemPush(cwd, limite = 30) {
  const [total, log, upstream] = await Promise.all([
    git(cwd, ['rev-list', '--count', 'HEAD', '--not', '--remotes']),
    git(cwd, ['log', 'HEAD', '--not', '--remotes', `-n${limite}`, '--format=%h%x1f%s%x1f%cI']),
    tentar(git(cwd, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']))
  ])
  const commits = log
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      const [hash, assunto, em] = l.split('\x1f')
      return { hash, assunto, em }
    })
  return { total: Number(total.trim()) || 0, commits, upstream: upstream || null }
}
