// Busca de worktrees que parecem pertencer a uma atividade. Código puro, para testar com node --test.

/** Primeiro número da atividade ("loja-1042" → "1042"), ou null. */
export function numeroDaAtividade(nome) {
  const m = String(nome).match(/\d+/)
  return m ? m[0] : null
}

const contemNumero = (texto, numero) =>
  new RegExp(`(^|[^0-9])${numero}([^0-9]|$)`).test(String(texto ?? ''))

const semRefs = (branch) => String(branch ?? '').replace(/^refs\/heads\//, '')

/**
 * @param {{
 *   nome: string,
 *   workspaces: { id: string, kind: string, name: string, project?: string|null, projectId?: string|null, path: string, branch: string|null }[],
 *   excluir?: string[]                                                   // workspaceIds já vinculados ou ignorados
 * }} args
 * @returns {{ workspaceId: string, projeto: string, projectId: string|null, nome: string, branch: string, path: string, motivo: string }[]}
 */
export function sugerirWorktrees({ nome, workspaces, excluir = [] }) {
  const numero = numeroDaAtividade(nome)
  const nomeMin = String(nome).trim().toLowerCase()
  const fora = new Set(excluir)
  const casa = (texto) =>
    numero ? contemNumero(texto, numero) : String(texto ?? '').toLowerCase().includes(nomeMin)

  const sugestoes = []
  for (const w of workspaces) {
    if (w.kind !== 'worktree' || fora.has(w.id)) continue
    const branch = semRefs(w.branch)
    let motivo = null
    if (casa(w.name)) motivo = numero ? `nome contém ${numero}` : 'nome igual à atividade'
    else if (casa(branch)) motivo = numero ? `branch contém ${numero}` : 'branch igual à atividade'
    if (!motivo) continue
    sugestoes.push({
      workspaceId: w.id,
      projeto: w.project ?? '',
      projectId: w.projectId ?? null,
      nome: w.name,
      branch,
      path: w.path,
      motivo
    })
  }
  return sugestoes
}
