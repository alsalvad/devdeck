// Formato do arquivo atividades.json e as operações sobre ele. Sem DOM nem VS Code: testado com node --test.
//
// {
//   "versao": 1,
//   "atividades": [
//     { "nome": "loja-123", "titulo": "descrição curta", "issue": "https://…", "status": "a fazer", "criadaEm": "ISO",
//       "worktrees": [{ "workspaceId" (= caminho), "projeto", "projectId" (= caminho do repositório), "nome", "branch", "path" }],
//       "ignorados": ["workspaceId"],
//       "chats": [{ "id", "nome", "terminalId", "workspaceId", "cwd" (onde o Claude roda), "sessionId", "criadoEm" }] }
//   ]
// }

export const STATUS = ['a fazer', 'em andamento', 'em review', 'concluída']

export const vazio = () => ({ versao: 1, atividades: [] })

// Um arquivo que não dá para ler volta com `erro`: o editor fica só leitura para não gravar por cima.
export function decodificar(texto) {
  if (!String(texto ?? '').trim()) return vazio()
  let d
  try {
    d = JSON.parse(texto)
  } catch (e) {
    return { ...vazio(), erro: `O arquivo não é um JSON válido (${e.message}). Corrija na visão Source.` }
  }
  if (!d || !Array.isArray(d.atividades)) {
    return { ...vazio(), erro: 'O arquivo não tem a lista "atividades". Corrija na visão Source.' }
  }
  return {
    versao: 1,
    atividades: d.atividades
      .filter((a) => a && typeof a.nome === 'string')
      .map((a) => ({
        ...a, // campos que esta versão não conhece continuam no arquivo
        nome: a.nome,
        titulo: String(a.titulo ?? ''),
        issue: String(a.issue ?? ''),
        status: STATUS.includes(a.status) ? a.status : STATUS[0],
        criadaEm: String(a.criadaEm ?? ''),
        worktrees: Array.isArray(a.worktrees) ? a.worktrees.filter((w) => w && w.workspaceId) : [],
        ignorados: Array.isArray(a.ignorados) ? a.ignorados.map(String) : [],
        chats: Array.isArray(a.chats) ? a.chats.filter((c) => c && c.id && c.terminalId) : []
      }))
  }
}

export const codificar = ({ erro, ...doc }) => JSON.stringify(doc, null, 2) + '\n'

const mesmoNome = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase()

function mudar(doc, nome, fn) {
  return { ...doc, atividades: doc.atividades.map((a) => (a.nome === nome ? fn(a) : a)) }
}

/** Link de issue aceito: http(s), ou vazio. */
export function validarIssue(issue) {
  const limpo = String(issue ?? '').trim()
  if (!limpo) return ''
  let url
  try {
    url = new URL(limpo)
  } catch {
    throw new Error('O link da issue precisa ser um endereço completo, como https://git…/issues/123.')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('O link da issue precisa começar com https://.')
  return url.href
}

export function novaAtividade(doc, nome, agora = new Date().toISOString(), { titulo = '', issue = '', chats = [] } = {}) {
  const limpo = String(nome ?? '').trim()
  if (!limpo) throw new Error('Informe o nome da atividade.')
  if (doc.atividades.some((a) => mesmoNome(a.nome, limpo))) throw new Error(`A atividade ${limpo} já existe.`)
  const nova = {
    nome: limpo,
    titulo: String(titulo ?? '').trim(),
    issue: validarIssue(issue),
    status: STATUS[0],
    criadaEm: agora,
    worktrees: [],
    ignorados: [],
    chats
  }
  return { ...doc, atividades: [nova, ...doc.atividades] }
}

export const atualizar = (doc, nome, campos) => mudar(doc, nome, (a) => ({ ...a, ...campos }))

export const remover = (doc, nome) => ({ ...doc, atividades: doc.atividades.filter((a) => a.nome !== nome) })

export const vincular = (doc, nome, wt) =>
  mudar(doc, nome, (a) =>
    a.worktrees.some((w) => w.workspaceId === wt.workspaceId)
      ? a
      : { ...a, worktrees: [...a.worktrees, wt], ignorados: a.ignorados.filter((id) => id !== wt.workspaceId) }
  )

export const desvincular = (doc, nome, workspaceId) =>
  mudar(doc, nome, (a) => ({ ...a, worktrees: a.worktrees.filter((w) => w.workspaceId !== workspaceId) }))

export const ignorar = (doc, nome, workspaceId) =>
  mudar(doc, nome, (a) => (a.ignorados.includes(workspaceId) ? a : { ...a, ignorados: [...a.ignorados, workspaceId] }))

export const excluidosDaBusca = (atividade) => [...atividade.worktrees.map((w) => w.workspaceId), ...atividade.ignorados]

// ---- chats da atividade (cada um é um terminal com Claude no workspace onde a aba está aberta) ----

/** Próximo nome livre: "orquestrador" para o primeiro, depois "chat 2", "chat 3"… */
export function proximoNomeDeChat(atividade) {
  const usados = new Set(atividade.chats.map((c) => c.nome))
  if (!usados.has('orquestrador')) return 'orquestrador'
  for (let n = 2; ; n++) if (!usados.has(`chat ${n}`)) return `chat ${n}`
}

export const adicionarChat = (doc, nome, chat) => mudar(doc, nome, (a) => ({ ...a, chats: [...a.chats, chat] }))

export const removerChat = (doc, nome, id) => mudar(doc, nome, (a) => ({ ...a, chats: a.chats.filter((c) => c.id !== id) }))

export const atualizarChat = (doc, nome, id, campos) =>
  mudar(doc, nome, (a) => ({ ...a, chats: a.chats.map((c) => (c.id === id ? { ...c, ...campos } : c)) }))

/**
 * Tira da cópia da tela do Claude Code só a caixa de digitação dele:
 *   ────────────
 *   ❯ texto sendo digitado
 *   ────────────
 * O rodapé abaixo dela (modo de permissão, agentes e shells em segundo plano) fica. A vista
 * Interface tem a própria caixa de mensagem. Só olha o fim da tela; sem a caixa (por exemplo,
 * com um menu de permissão aberto), devolve as linhas como estão.
 */
export function semCaixaDeEntrada(linhas, janela = 25) {
  const regua = (l) => /^\s*─{10,}\s*$/.test(l ?? '')
  const inicio = Math.max(0, linhas.length - janela)
  for (let i = linhas.length - 2; i >= inicio; i--) {
    if (!regua(linhas[i]) || !/^\s*(❯|>)/.test(linhas[i + 1] ?? '')) continue
    const j = linhas.findIndex((l, k) => k > i + 1 && regua(l)) // a régua de baixo
    if (j === -1) continue
    let k = i
    while (k > 0 && !linhas[k - 1].trim()) k--
    const rodape = linhas.slice(j + 1)
    while (rodape.length && !rodape[0].trim()) rodape.shift()
    return rodape.length ? [...linhas.slice(0, k), '', ...rodape] : linhas.slice(0, k)
  }
  return linhas
}
