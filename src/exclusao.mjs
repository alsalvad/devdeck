// "Remover e excluir tudo" de uma atividade: fecha os chats e exclui os worktrees dela.
// O que não pode ser excluído com segurança fica, e o motivo aparece na confirmação antes:
//   - o repositório principal (checkout principal) nunca é excluído;
//   - worktree vinculado a outra atividade continua;
//   - worktree com alterações não commitadas continua (o git recusa sem --force, e não usamos --force).
// A exclusão usa `git worktree remove`, sem apagar a branch.

/** Linha do ambiente (git) que corresponde ao worktree guardado na atividade. */
function acharNaLista(w, lista, mesmo) {
  return lista.find((x) => x.id === w.workspaceId) ?? (w.path ? lista.find((x) => mesmo(x.path, w.path)) : undefined)
}

/**
 * @param {{ worktrees: any[], usadosEmOutras: string[], lista: any[], pendentes: (path: string) => Promise<number>, mesmo?: (a: string, b: string) => boolean }} p
 * @returns {Promise<Array<{ workspaceId, nome, path, branch, excluir: boolean, motivo?: string }>>}
 */
export async function planoDeExclusao({ worktrees, usadosEmOutras, lista, pendentes, mesmo = (a, b) => a === b }) {
  const outras = new Set(usadosEmOutras)
  return Promise.all(
    worktrees.map(async (w) => {
      const base = { workspaceId: w.workspaceId, nome: w.nome || w.branch || w.path, path: w.path ?? '', branch: w.branch ?? '' }
      const linha = acharNaLista(w, lista, mesmo)
      if (!linha || linha.existe === false) return { ...base, excluir: false, motivo: 'não existe mais' }
      if (linha.isMainWorktree) return { ...base, path: linha.path, excluir: false, motivo: 'é o repositório principal' }
      if (outras.has(w.workspaceId)) return { ...base, path: linha.path, excluir: false, motivo: 'está em outra atividade' }
      let n = 0
      try {
        n = await pendentes(linha.path)
      } catch {
        return { ...base, path: linha.path, excluir: false, motivo: 'não consegui ler o git dele' }
      }
      if (n > 0) return { ...base, path: linha.path, excluir: false, motivo: `tem ${n} ${n === 1 ? 'arquivo' : 'arquivos'} sem commit` }
      return { ...base, path: linha.path, branch: linha.branch ?? base.branch, excluir: true }
    })
  )
}

/**
 * Fecha os chats e exclui os worktrees marcados. Não para no primeiro erro: devolve o resultado de cada um.
 * @param {{ terminalIds: string[], worktrees: any[], fecharTerminal: (id: string) => Promise<void> | void, fecharNoCaminho?: (path: string) => void, remover: (path: string) => Promise<void> }} p
 */
export async function excluirTudo({ terminalIds, worktrees, fecharTerminal, fecharNoCaminho = () => {}, remover }) {
  const chats = []
  for (const terminalId of terminalIds) {
    try {
      await fecharTerminal(terminalId)
      chats.push({ terminalId, ok: true })
    } catch (e) {
      chats.push({ terminalId, ok: false, erro: String(e?.message ?? e) })
    }
  }
  const excluidos = []
  for (const w of worktrees) {
    // processos rodando dentro da pasta seguram arquivos abertos (no Windows, impedem a remoção)
    fecharNoCaminho(w.path)
    try {
      await remover(w.path)
      excluidos.push({ workspaceId: w.workspaceId, nome: w.nome, ok: true })
    } catch (e) {
      excluidos.push({ workspaceId: w.workspaceId, nome: w.nome, ok: false, erro: String(e?.message ?? e) })
    }
  }
  return { chats, worktrees: excluidos, ok: chats.every((c) => c.ok) && excluidos.every((w) => w.ok) }
}
