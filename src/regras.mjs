// Regras de deploy por projeto, em projects/<projeto>/ dentro da extensão (ver projects/README.md).

import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const PASTA_PROJETOS = fileURLToPath(new URL('../projects/', import.meta.url)).replace(/\/$/, '')

/** Passos do fluxo: os títulos "### N. Título" dentro da seção "## Passos". */
export function passosDoDeploy(md) {
  const passos = []
  let dentro = false
  let cerca = false
  for (const linha of String(md ?? '').split('\n')) {
    if (/^\s*(```|~~~)/.test(linha)) cerca = !cerca
    if (cerca) continue
    if (/^##\s/.test(linha)) {
      dentro = /^##\s+Passos\s*$/i.test(linha)
      continue
    }
    if (!dentro) continue
    const m = linha.match(/^###\s+(\d+)\.\s+(.+?)\s*$/)
    if (m) passos.push({ n: Number(m[1]), titulo: m[2] })
  }
  return passos
}

const normalizar = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .trim()

/**
 * Pastas de projects/ com deploy.md (menos _modelo).
 * @returns {{chave, nome, repositorios: string[], host: string, pasta, arquivos: {deploy, licoes?, apm?, projeto?}, passos}[]}
 */
export function listarRegras(pasta = PASTA_PROJETOS) {
  let nomes = []
  try {
    nomes = readdirSync(pasta, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('_') && !d.name.startsWith('.'))
  } catch {
    return []
  }
  const regras = []
  for (const { name } of nomes) {
    const dir = join(pasta, name)
    const deploy = join(dir, 'deploy.md')
    if (!existsSync(deploy)) continue
    let projeto = {}
    try {
      projeto = JSON.parse(readFileSync(join(dir, 'projeto.json'), 'utf8'))
    } catch {}
    const opcional = (f) => (existsSync(join(dir, f)) ? join(dir, f) : undefined)
    const arquivos = { deploy }
    for (const [k, f] of [['licoes', 'licoes.md'], ['apm', 'apm.md'], ['projeto', 'projeto.json']]) {
      const c = opcional(f)
      if (c) arquivos[k] = c
    }
    regras.push({
      chave: name,
      nome: projeto.nome || name,
      repositorios: [projeto.repositorio, ...(projeto.outrosRepositorios ?? [])].filter(Boolean),
      host: projeto.gitlab?.host ?? 'gitlab.com',
      gitlabId: projeto.gitlab?.id ?? null,
      pasta: dir,
      arquivos,
      passos: passosDoDeploy(readFileSync(deploy, 'utf8'))
    })
  }
  return regras.sort((a, b) => a.chave.localeCompare(b.chave))
}

/** Regra do projeto de um worktree: pelo repositório (remoto origin), senão pelo nome. */
export function casarProjeto(regras, { projectId, projeto }) {
  const id = String(projectId ?? '')
  const porRepo = regras.find((r) => r.repositorios.some((repo) => id.endsWith(`/${repo}`)))
  if (porRepo) return porRepo
  const nome = normalizar(projeto)
  if (!nome) return null
  return regras.find((r) => normalizar(r.chave) === nome || normalizar(r.nome) === nome) ?? null
}

/** "git@host:grupo/projeto.git" ou "https://host/grupo/projeto.git" → "git:host/grupo/projeto". */
export function idDoRemoto(url) {
  const s = String(url ?? '').trim()
  const m = s.match(/^(?:https?|ssh):\/\/(?:[^@/\s]+@)?([^/:\s]+)(?::\d+)?\/(.+?)(?:\.git)?\/?$/) ?? s.match(/^[^@\s/]+@([^:\s]+):(.+?)(?:\.git)?\/?$/)
  return m ? `git:${m[1]}/${m[2]}` : null
}
