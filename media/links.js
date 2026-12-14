// Endereço local de cada worktree, montado por um modelo por projeto (configuração atividades.links):
//   { "loja-web": "http://{worktree}.{loja}.loja.localhost", "pagamentos-api": "http://{worktree}.pagamentos.localhost" }
// {worktree} é o nome da pasta do worktree; {loja} é o campo "Loja" da atividade, que aparece quando
// algum modelo usa {loja}. Projeto sem modelo não tem link.

// o nome do worktree entra no host do endereço: só o que um rótulo de DNS aceita
const ROTULO = /^[a-z0-9][a-z0-9._-]*$/

const pastaDe = (path) => String(path ?? '').replace(/\\/g, '/').replace(/\/+$/, '').split('/').pop()

/**
 * @param {{ projeto?: string, path?: string }} w
 * @param {string} loja
 * @param {Record<string, string>} regras projeto → modelo
 * @returns {{ url: string, usaLoja?: true } | { falta: 'loja' } | { motivo: string } | null} null = projeto sem link
 */
export function linkDoWorktree(w, loja = '', regras = {}) {
  const modelo = regras?.[w?.projeto ?? '']
  if (typeof modelo !== 'string' || !modelo.trim()) return null
  const wt = pastaDe(w.path)
  const usaLoja = modelo.includes('{loja}')
  if (modelo.includes('{worktree}') && !ROTULO.test(wt)) {
    return { motivo: `o nome do worktree (${wt}) não serve como endereço: só letras minúsculas, números, ponto, hífen e _` }
  }
  const l = String(loja ?? '').trim()
  if (usaLoja && !l) return { falta: 'loja' }
  const url = modelo.replaceAll('{worktree}', wt).replaceAll('{loja}', l)
  return usaLoja ? { url, usaLoja: true } : { url }
}
