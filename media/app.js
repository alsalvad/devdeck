// Página das atividades (painel do VS Code). Roda numa webview: sem Node e sem rede.
// Tudo que mexe no ambiente (git, terminais, arquivos) vai para a extensão com ponte.pedir (ver ponte.js).
import * as m from './modelo.js'
import { linkDoWorktree } from './links.js'
import { vistaTerminal } from './terminal.js'

// Modo da página: "lista" (barra lateral do VS Code), "conteudo" (painel na área do editor), ou
// "completo" (as duas coisas lado a lado, como fora do VS Code).
const MODO = ['lista', 'conteudo'].includes(window.MODO) ? window.MODO : 'completo'
document.body.classList.add(`modo-${MODO}`)
const app = document.getElementById('app')
app.innerHTML =
  '<section id="lista" class="lista" aria-label="Atividades"></section>' +
  '<div id="divisor" class="divisor" role="separator" aria-orientation="vertical" aria-label="Largura da lista (setas ajustam)" tabindex="0"></div>' +
  '<section id="detalhe" class="detalhe" aria-label="Detalhe da atividade"></section>'
const elLista = document.getElementById('lista')
// Na barra lateral (estreita), a página mostra a lista ou a atividade escolhida, com "← Atividades"
// para voltar. Larga (barra puxada, ou a view movida para o painel de baixo), mostra as duas lado a lado.
const LARGURA_LADO_A_LADO = 720
const medirLargura = () => app.classList.toggle('estreita', MODO === 'completo' && app.clientWidth < LARGURA_LADO_A_LADO)
new ResizeObserver(medirLargura).observe(app)
medirLargura()

// Largura da lista: arrastando a divisória (ou setas com ela em foco). Fica salva.
const CHAVE_LARGURA_LISTA = 'atividades.larguraLista'
const elDivisor = document.getElementById('divisor')
function larguraDaLista(px) {
  const max = Math.max(200, Math.round(app.clientWidth * 0.5))
  const l = Math.min(max, Math.max(180, Math.round(px)))
  app.style.setProperty('--largura-lista', `${l}px`)
  elDivisor.setAttribute('aria-valuenow', String(l))
  return l
}
larguraDaLista(Number(prefs.getItem(CHAVE_LARGURA_LISTA)) || 250)
elDivisor.addEventListener('pointerdown', (ev) => {
  ev.preventDefault()
  elDivisor.setPointerCapture(ev.pointerId)
  elDivisor.classList.add('arrastando')
  app.classList.add('arrastando-divisor')
  const inicio = app.getBoundingClientRect().left
  const mover = (e) => larguraDaLista(e.clientX - inicio)
  const soltar = (e) => {
    elDivisor.removeEventListener('pointermove', mover)
    elDivisor.removeEventListener('pointerup', soltar)
    elDivisor.removeEventListener('pointercancel', soltar)
    elDivisor.classList.remove('arrastando')
    app.classList.remove('arrastando-divisor')
    prefs.setItem(CHAVE_LARGURA_LISTA, String(larguraDaLista(e.clientX - inicio)))
    vistaTerminal.ajustar?.()
  }
  elDivisor.addEventListener('pointermove', mover)
  elDivisor.addEventListener('pointerup', soltar)
  elDivisor.addEventListener('pointercancel', soltar)
})
elDivisor.addEventListener('keydown', (ev) => {
  const passo = ev.shiftKey ? 60 : 20
  const atual = document.getElementById('lista').getBoundingClientRect().width
  if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') {
    ev.preventDefault()
    prefs.setItem(CHAVE_LARGURA_LISTA, String(larguraDaLista(atual + (ev.key === 'ArrowRight' ? passo : -passo))))
  }
})

const elDetalhe = document.getElementById('detalhe')

const estado = {
  doc: m.vazio(),
  sessao: null,
  readOnly: false,
  selecionada: null,
  secao: prefs.getItem('atividades.secao') === 'projetos' ? 'projetos' : 'atividades', // aba da esquerda
  projetoSel: null, // path do projeto aberto na aba Projetos
  perdidos: [], // projetos escolhidos cuja pasta sumiu
  config: { dados: null, teste: null, salvo: '', erro: '' }, // tela de configuração
  secaoAntesDaConfig: 'atividades',
  projetos: [],
  workspaces: new Map(), // id → linha de workspace.list
  assinaturaContexto: '',
  sugestoes: [], // da atividade selecionada
  buscando: false,
  ocupado: new Set(), // chaves de ações em andamento
  erro: '',
  local: null, // { id, nome, path, arquivo } do workspace "atividades", onde os chats rodam
  foraDoLugar: null, // nome do workspace em foco quando não é o "atividades"
  chatAtivo: {}, // nome da atividade → id do chat aberto
  telas: {}, // id do chat → { vivo, lines, opcoes, estado, motivo }
  estadosChats: {}, // terminalId → { vivo, estado }
  progresso: { porNome: {}, vazio: null }, // do worker: etapas de cada atividade
  assinaturaProgresso: '',
  menuEtapa: null, // id da etapa com o menu aberto
  aba: 'projetos', // projetos | chats | historico | arquivos
  historico: { nome: null, itens: [], carregando: false, erro: '', filtro: 'todos', abertos: new Set() },
  arquivos: { nome: null, projetos: [], carregando: false, erro: '', soPendentes: false },
  remocao: null // confirmação de "Remover atividade" aberta
}

const LOGO_CLAUDE =
  '<svg class="logo" width="13" height="13" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2v20M2 12h20M4.9 4.9l14.2 14.2M19.1 4.9 4.9 19.1" stroke="#D97757" stroke-width="2.6" stroke-linecap="round"/></svg>'

const ROTULO_CHAT = { working: 'trabalhando', blocked: 'esperando você', waiting: 'esperando você', done: 'pronto', observando: 'observando em segundo plano' }

const ROTULO_ESTADO = {
  working: 'Claude trabalhando',
  permission: 'Claude esperando você',
  done: 'Claude terminou',
  active: 'chat aberto',
  inactive: 'sem chat'
}

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

const pedir = (nome, dados = {}, timeoutMs = 30000) => ponte.pedir(nome, dados, timeoutMs)

const codigoDoErro = (e) => e?.data?.requestCode ?? e?.code
function mensagemDeErro(e) {
  const codigo = codigoDoErro(e)
  return `${e?.message ?? e}${codigo ? ` (${codigo})` : ''}`
}

// Erro da última ação. Se faltou o Claude Code, oferece ir direto para a configuração.
function htmlErro() {
  if (!estado.erro) return ''
  const configurar = estado.erroCodigo === 'sem_claude' ? '<button class="btn peq" data-acao="abrirConfig">Configurar o Claude Code</button>' : ''
  return `<div class="erro" role="alert"><span>${esc(estado.erro)}</span>${configurar}</div>`
}

const somenteLeitura = () => estado.readOnly || Boolean(estado.doc.erro)

async function acao(chave, fn) {
  if (estado.ocupado.has(chave)) return
  estado.ocupado.add(chave)
  estado.erro = ''
  render()
  try {
    await fn()
  } catch (e) {
    estado.erro = mensagemDeErro(e)
    estado.erroCodigo = codigoDoErro(e)
  } finally {
    estado.ocupado.delete(chave)
    render()
  }
}

// ---- salvamento ----
// Cada mudança vai para o disco meio segundo depois, gravada pela extensão. Ela só grava se o
// arquivo ainda for um dos textos que esta página conhece: se alguém mudou o arquivo por fora
// (um agente, outra janela), a mudança de fora chega pelo onReplace e nada se perde.
const salvo = { base: null, escritos: [], emCurso: false, pendente: false, timer: null, situacao: 'ok', quando: null, erro: '' }
let ultimoTextoRecebido = null
const CHAVE_AUTOSALVAR = 'atividades.autosalvar'
const autosalvar = true

function agendarSalvamento() {
  clearTimeout(salvo.timer)
  salvo.situacao = 'pendente'
  salvo.timer = setTimeout(salvar, 500)
  renderSalvo()
}

async function salvar() {
  if (somenteLeitura()) return
  if (salvo.emCurso) {
    salvo.pendente = true
    return
  }
  const texto = m.codificar(estado.doc)
  if (texto === salvo.base) {
    salvo.situacao = 'ok'
    return renderSalvo()
  }
  salvo.emCurso = true
  salvo.situacao = 'salvando'
  renderSalvo()
  try {
    const conhecidos = [salvo.base, ...salvo.escritos].filter((t) => t != null)
    salvo.escritos = [...salvo.escritos, texto].slice(-10)
    await pedir('salvarArquivo', { texto, conhecidos })
    salvo.base = texto
    salvo.situacao = 'ok'
    salvo.quando = new Date()
    salvo.erro = ''
  } catch (e) {
    // Sem o worker (ou com o arquivo mudado por fora), fica como antes: edição na aba, Ctrl+S salva.
    estado.sessao?.change(estado.doc)
    salvo.situacao = 'erro'
    salvo.erro = mensagemDeErro(e)
  } finally {
    salvo.emCurso = false
    renderSalvo()
    if (salvo.pendente) {
      salvo.pendente = false
      salvar()
    }
  }
}

// O texto que a extensão mandou é uma gravação nossa? Então nada mudou para a página.
function ehNossaGravacao(texto) {
  if (texto == null) return false
  return texto === salvo.base || salvo.escritos.includes(texto)
}

function htmlSalvo() {
  if (somenteLeitura()) return ''
  const chave = ''
  const hora = salvo.quando ? salvo.quando.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : ''
  const txt = {
    ok: hora ? `Salvo automaticamente às ${hora}` : 'Salvamento automático ligado',
    pendente: 'Salvando…',
    salvando: 'Salvando…',
    erro: `Não salvei (${esc(salvo.erro)}). A próxima mudança tenta de novo.`
  }[salvo.situacao]
  return `<div id="salvo" class="salvo s-${salvo.situacao}" role="status">${chave}<span>${txt}</span></div>`
}

function renderSalvo() {
  const el = document.getElementById('salvo')
  if (!el) return
  const tinhaFoco = el.contains(document.activeElement)
  el.outerHTML = htmlSalvo()
}


// Grava o documento. `redesenhar: false` é para campos que a pessoa acabou de editar no detalhe:
// refazer o detalhe nesse momento trocaria o botão sob o mouse e o clique se perderia.
function mudarDoc(novo, { redesenhar = true } = {}) {
  if (somenteLeitura()) return
  estado.doc = novo
  agendarSalvamento()
  if (redesenhar) render()
  else renderLista()
}

const atividadeSelecionada = () => estado.doc.atividades.find((a) => a.nome === estado.selecionada) ?? null

const projetoSelecionado = () => estado.projetos.find((p) => p.path === estado.projetoSel) ?? null

const nomeDoProjeto = (projectId, reserva) =>
  estado.projetos.find((p) => p.id === projectId)?.name ?? reserva ?? ''

// ---- ambiente (repositórios e worktrees, lidos do git pela extensão) ----

async function carregarContexto(fresco = false) {
  const { projetos, workspaces, links, raizes, perdidos } = await pedir('contexto', { fresco })
  const assinatura = JSON.stringify([projetos, workspaces, links, raizes, perdidos])
  if (assinatura === estado.assinaturaContexto) return
  estado.assinaturaContexto = assinatura
  estado.projetos = projetos
  estado.links = links ?? {}
  estado.raizes = raizes ?? []
  estado.perdidos = perdidos ?? []
  if (!projetoSelecionado()) estado.projetoSel = projetos[0]?.path ?? null
  estado.contextoCarregado = true
  estado.workspaces = new Map(workspaces.map((w) => [w.id, w]))
  render()
}

let buscaAtual = 0
async function buscarSugestoes() {
  const a = atividadeSelecionada()
  const minha = ++buscaAtual
  estado.sugestoes = []
  if (!a) {
    estado.buscando = false
    return render()
  }
  estado.buscando = true
  render()
  try {
    const { sugestoes } = await pedir('sugestoes', { nome: a.nome, excluir: m.excluidosDaBusca(a) })
    if (minha !== buscaAtual) return
    // Vínculos e "ignorar" feitos durante a busca valem mais que a resposta dela.
    const fora = new Set(m.excluidosDaBusca(atividadeSelecionada() ?? a))
    estado.sugestoes = sugestoes.filter((s) => !fora.has(s.workspaceId))
  } catch (e) {
    if (minha === buscaAtual) estado.erro = mensagemDeErro(e)
  } finally {
    if (minha === buscaAtual) {
      estado.buscando = false
      render()
    }
  }
}

function worktreeDaLinha(w) {
  return {
    workspaceId: w.id,
    projeto: nomeDoProjeto(w.projectId, w.project),
    projectId: w.projectId ?? null,
    nome: w.name,
    branch: String(w.branch ?? '').replace(/^refs\/heads\//, ''),
    path: w.path
  }
}

async function criarWorktree({ projectId, nome }) {
  try {
    const { workspace } = await pedir('criar', { projectId, nome }, 120000)
    estado.workspaces.set(workspace.id, workspace)
    mudarDoc(m.vincular(estado.doc, nome, worktreeDaLinha(workspace)))
  } catch (e) {
    if (codigoDoErro(e) === 'timeout') {
      throw new Error('A criação passou de 2 minutos. O worktree pode ter sido criado: confira em "Vincular worktree existente".')
    }
    throw e
  } finally {
    carregarContexto().catch(() => {})
  }
}

// ---- ações ----

const acoes = {
  selecionar({ nome }) {
    if (MODO === 'lista') {
      // a lista só marca a escolha; quem carrega chats, etapas e histórico é o conteúdo
      estado.selecionada = nome
      return render()
    }
    estado.verDetalhe = true
    estado.selecionada = nome
    estado.erro = ''
    buscarSugestoes()
    focarOrquestrador()
    estado.menuEtapa = null
    carregarAbaAtual()
    carregarDeploy()
  },
  novaAtividade() {
    abrirNovaAtividade()
  },
  // da aba Projetos para a atividade que usa o worktree
  irParaAtividade({ nome }) {
    estado.secao = 'atividades'
    prefs.setItem('atividades.secao', 'atividades')
    acoes.selecionar({ nome })
  },
  // barra lateral estreita: volta da atividade (ou do projeto) para a lista
  voltar() {
    estado.verDetalhe = false
    render()
    const sel = estado.secao === 'projetos' ? `.item[data-path="${CSS.escape(estado.projetoSel ?? '')}"]` : `.item[data-nome="${CSS.escape(estado.selecionada ?? '')}"]`
    document.querySelector(sel)?.focus()
  },
  abrirConfig() {
    if (estado.secao !== 'config') estado.secaoAntesDaConfig = estado.secao
    estado.secao = 'config'
    estado.erro = ''
    estado.config.teste = null
    render()
    carregarConfig()
  },
  fecharConfig() {
    estado.secao = estado.secaoAntesDaConfig || 'atividades'
    render()
  },
  procurarClaude() {
    acao('cfg-procurar', async () => {
      const { caminho } = await pedir('config.procurar', { tipo: 'arquivo', titulo: 'Executável do Claude Code' }, 600000)
      if (!caminho) return
      await gravarConfig('claude.comando', caminho)
      acoes.testarClaude()
    })
  },
  testarClaude() {
    acao('cfg-testar', async () => {
      estado.config.teste = null
      const comando = document.getElementById('cfg-claude')?.value ?? estado.config.dados?.claude.comando ?? ''
      estado.config.teste = await pedir('config.testarClaude', { comando }, 30000)
    })
  },
  usarDetectado() {
    const d = estado.config.dados?.claude.detectado
    if (d?.ok) acao('cfg-salvar', () => gravarConfig('claude.comando', d.arquivo))
  },
  procurarPasta({ chave }) {
    acao(`cfg-pasta:${chave}`, async () => {
      const { caminho } = await pedir('config.procurar', { tipo: 'pasta', titulo: chave === 'pasta' ? 'Pasta dos dados das atividades' : 'Pasta onde criar os worktrees' }, 600000)
      if (caminho) await gravarConfig(chave, caminho)
    })
  },
  secao({ secao }) {
    if (estado.secao === secao) return
    estado.secao = secao
    estado.verDetalhe = false
    prefs.setItem('atividades.secao', secao)
    render()
    if (secao === 'projetos') carregarContexto(true).catch(() => {})
  },
  selecionarProjeto({ path }) {
    estado.projetoSel = path
    estado.verDetalhe = true
    render()
  },
  novoProjeto() {
    acao('novoProjeto', async () => {
      const r = await pedir('projetos.adicionar', {}, 600000)
      if (r?.cancelado) return
      estado.assinaturaContexto = ''
      await carregarContexto(true)
      estado.secao = 'projetos'
      prefs.setItem('atividades.secao', 'projetos')
      estado.projetoSel = r.path
      estado.verDetalhe = true
      estado.aviso = r.jaTinha
        ? `O projeto ${r.nome} já estava na lista.`
        : `Projeto ${r.nome} adicionado${r.deSubpasta ? ` (a pasta escolhida fica dentro dele: ${r.path})` : ''}.`
      buscarSugestoes()
    })
  },
  removerProjeto({ path }) {
    acao(`removerProjeto:${path}`, async () => {
      await pedir('projetos.remover', { path })
      estado.assinaturaContexto = ''
      if (estado.projetoSel === path) estado.projetoSel = null
      estado.verDetalhe = false
      await carregarContexto(true)
    })
  },
  abrirIssue() {
    const url = atividadeSelecionada()?.issue
    if (url) acao('abrirIssue', () => pedir('abrirExterno', { url }))
  },
  abrirLink({ url }) {
    if (/^https?:\/\//.test(url)) acao('abrirLink', () => pedir('abrirExterno', { url }))
  },
  async copiarLink({ url }) {
    if (await copiarTexto(url)) {
      estado.copiado = url
      render()
      setTimeout(() => {
        if (estado.copiado !== url) return
        estado.copiado = null
        render()
      }, 1500)
    } else {
      estado.erro = `Não consegui copiar; o link é ${url}`
      render()
    }
  },
  verChatIA({ pedido }) {
    const p = pedidosIA.find((x) => x.pedido === pedido)
    if (p) acao('verChatIA', () => pedir('chat.terminalNativo', { terminalId: p.terminalId, nome: 'nova atividade' }))
  },
  esquecerChatIA({ pedido }) {
    guardarPedidosIA(pedidosIA.filter((x) => x.pedido !== pedido))
    renderLista()
  },
  vincularSugestao({ id }) {
    const s = estado.sugestoes.find((x) => x.workspaceId === id)
    if (!s) return
    const { motivo, ...wt } = s
    estado.sugestoes = estado.sugestoes.filter((x) => x.workspaceId !== id)
    mudarDoc(m.vincular(estado.doc, estado.selecionada, { ...wt, projeto: nomeDoProjeto(wt.projectId, wt.projeto) }))
  },
  ignorarSugestao({ id }) {
    estado.sugestoes = estado.sugestoes.filter((x) => x.workspaceId !== id)
    mudarDoc(m.ignorar(estado.doc, estado.selecionada, id))
  },
  desvincular({ id }) {
    mudarDoc(m.desvincular(estado.doc, estado.selecionada, id))
  },
  vincularExistente() {
    const w = estado.workspaces.get(document.getElementById('existente').value)
    if (w) mudarDoc(m.vincular(estado.doc, estado.selecionada, worktreeDaLinha(w)))
  },
  // Chat do projeto: o Claude roda dentro do worktree. Se a atividade já tem um chat vivo nele, mostra esse.
  chatDoProjeto({ id }) {
    const a = atividadeSelecionada()
    const w = a?.worktrees.find((x) => x.workspaceId === id)
    if (!a || !w) return
    const vivo = a.chats.find((c) => mesmoCaminho(c.cwd || c.workspaceId, w.path) && estado.estadosChats[c.terminalId]?.vivo !== false)
    if (vivo) {
      estado.aba = 'chats'
      return acoes.chatSelecionar({ id: vivo.id })
    }
    abrirChat(a, nomeLivre(a, w.projeto || w.nome), { cwd: w.path, chave: `chat:${id}` })
  },
  vistaChat({ vista }) {
    const chat = chatAtivo()
    if (!chat) return
    estado.vistas[chat.id] = vista === 'terminal' ? 'terminal' : 'interface'
    try {
      prefs.setItem(CHAVE_VISTA, estado.vistas[chat.id])
    } catch {}
    render()
    lerChat()
  },
  fecharAviso() {
    estado.aviso = ''
    render()
  },
  chatNovo() {
    const a = atividadeSelecionada()
    if (a) abrirChat(a, m.proximoNomeDeChat(a), { chave: 'chatNovo' })
  },
  chatSelecionar({ id }) {
    estado.chatAtivo[estado.selecionada] = id
    render()
    lerChat()
  },
  chatEnviar() {
    const input = document.getElementById('chat-msg')
    const chat = chatAtivo()
    const texto = input?.value ?? ''
    if (!chat || !texto.trim()) return
    input.value = ''
    enviarAoChat(chat, texto, true)
  },
  chatTecla({ tecla }) {
    const chat = chatAtivo()
    if (chat) enviarAoChat(chat, tecla === 'esc' ? '\u001b' : tecla, false)
  },
  // menu sem números (setas + Enter): a extensão manda a sequência de teclas que leva até a opção
  chatTeclas({ teclas }) {
    const chat = chatAtivo()
    if (chat) enviarAoChat(chat, decodeURIComponent(teclas), false)
  },
  chatTerminalNativo() {
    const chat = chatAtivo()
    if (chat) acao('chatNativo', () => pedir('chat.terminalNativo', { terminalId: chat.terminalId, nome: chat.nome }))
  },
  chatFechar({ id } = {}) {
    const a = atividadeSelecionada()
    const chat = id ? a?.chats.find((c) => c.id === id) : chatAtivo()
    if (!chat || !a) return
    pedir('chat.fechar', { terminalId: chat.terminalId }).catch(() => {})
    delete estado.telas[chat.id]
    // fechando o chat aberto, abre o vizinho (o da direita, ou o da esquerda se era o último)
    if (chatAtivo()?.id === chat.id) {
      const i = a.chats.findIndex((c) => c.id === chat.id)
      estado.chatAtivo[a.nome] = (a.chats[i + 1] ?? a.chats[i - 1])?.id ?? null
    }
    mudarDoc(m.removerChat(estado.doc, a.nome, chat.id))
    lerChat()
  },
  // botão da aba Projetos: vai para a aba Chats no orquestrador; sem ele, abre um
  irOrquestrador() {
    const a = atividadeSelecionada()
    if (!a) return
    const orq = a.chats.find((c) => c.nome === 'orquestrador')
    estado.aba = 'chats'
    if (orq) return acoes.chatSelecionar({ id: orq.id })
    render()
    abrirChat(a, 'orquestrador', { chave: 'chatNovo' })
  },
  chatRetomar() {
    const chat = chatAtivo()
    const a = atividadeSelecionada()
    if (!chat?.sessionId || !a) return
    acao('chatRetomar', async () => {
      const { terminalId, cwd } = await pedir('chat.retomar', { workspaceId: chat.workspaceId, cwd: chat.cwd, sessionId: chat.sessionId, nome: chat.nome, atividade: a }, 60000)
      delete estado.telas[chat.id]
      delete estado.estadosChats[chat.terminalId]
      mudarDoc(m.atualizarChat(estado.doc, a.nome, chat.id, { terminalId, cwd }))
      lerChat()
    })
  },
  terminal({ id }) {
    acao(`terminal:${id}`, () => pedir('terminal', { workspaceId: id }))
  },
  abrirPasta({ id }) {
    acao(`pasta:${id}`, () => pedir('pasta.abrir', { path: id, novaJanela: true }))
  },
  escolherPastas() {
    acao('pastas', async () => {
      await pedir('ambiente.escolherPastas', {}, 600000)
      estado.assinaturaContexto = ''
      await carregarContexto(true)
      buscarSugestoes()
    })
  },
  exportar() {
    acao('exportar', () => pedir('dados.exportar', {}, 600000))
  },
  importar() {
    acao('importar', async () => {
      const r = await pedir('dados.importar', {}, 600000)
      if (r?.entraram) {
        estado.aviso = `Importadas: ${r.entraram.length}${r.ignoradas.length ? ` · já existiam e ficaram como estavam: ${r.ignoradas.join(', ')}` : ''}`
        carregarProgresso()
      }
    })
  },
  criarWorktree() {
    const projectId = document.getElementById('projeto').value
    const nome = estado.selecionada
    if (!projectId || !nome) return
    acao('criar', () => criarWorktree({ projectId, nome }))
  },
  buscar() {
    buscarSugestoes()
  },
  removerAtividade() {
    abrirRemocao()
  }
}

app.addEventListener('click', (ev) => {
  const el = ev.target.closest('[data-acao]')
  if (!el || el.disabled) return
  if (MODO === 'lista' && el.dataset.acao === 'abrirConfig') return mostrarNoConteudo({ secao: 'config' }, true)
  acoes[el.dataset.acao]?.(el.dataset)
  // clicar de novo no mesmo item traz o conteúdo de volta (se a aba foi fechada)
  if (MODO === 'lista' && ['selecionar', 'selecionarProjeto', 'secao'].includes(el.dataset.acao)) mostrarNoConteudo(selecaoAtual(), true)
})

// ---- lista ↔ conteúdo ----
const selecaoAtual = () => ({ secao: estado.secao === 'projetos' ? 'projetos' : 'atividades', nome: estado.selecionada, path: estado.projetoSel })
let ultimaSelecaoEnviada = ''
function mostrarNoConteudo(s, sempre = false) {
  const chave = JSON.stringify(s)
  if (!sempre && chave === ultimaSelecaoEnviada) return
  ultimaSelecaoEnviada = chave
  pedir('ui.mostrar', s).catch(() => {})
}
function aplicarSelecao(s) {
  if (!s) return
  if (s.secao === 'config') return acoes.abrirConfig()
  estado.secao = s.secao === 'projetos' ? 'projetos' : 'atividades'
  if (estado.secao === 'projetos') {
    if (s.path) estado.projetoSel = s.path
    render()
  } else if (s.nome && estado.doc.atividades.some((a) => a.nome === s.nome)) {
    if (s.nome !== estado.selecionada || !estado.verDetalhe) acoes.selecionar({ nome: s.nome })
    else render()
  } else render()
}
app.addEventListener('keydown', (ev) => {
  if (ev.key === 'Enter' && ev.target.id === 'chat-msg') acoes.chatEnviar()
})
app.addEventListener('change', (ev) => {
  const a = atividadeSelecionada()
  if (!a) return
  if (ev.target.id === 'titulo') mudarDoc(m.atualizar(estado.doc, a.nome, { titulo: ev.target.value }), { redesenhar: false })
  if (ev.target.id === 'loja') {
    const loja = ev.target.value.trim()
    if (loja && !/^[a-z0-9-]+$/i.test(loja)) {
      estado.erro = 'A loja entra no endereço: só letras, números e hífen.'
      render()
    } else mudarDoc(m.atualizar(estado.doc, a.nome, { loja }))
  }
  if (ev.target.id === 'issue') {
    try {
      mudarDoc(m.atualizar(estado.doc, a.nome, { issue: m.validarIssue(ev.target.value) }))
    } catch (e) {
      estado.erro = e.message
      render()
    }
  }
  if (ev.target.id === 'status') mudarDoc(m.atualizar(estado.doc, a.nome, { status: ev.target.value }), { redesenhar: false })
})

// ---- desenho ----

// Link local do worktree: abrir no navegador e copiar.
function htmlLink(w, a) {
  const l = linkDoWorktree(w, a.loja, estado.links)
  if (!l) return '<span class="sub">—</span>'
  if (l.motivo) return `<span class="sub" title="${esc(l.motivo)}">sem link</span>`
  if (l.falta) return '<span class="sub">informe a loja acima</span>'
  const copiado = estado.copiado === l.url
  return `<div class="link">
    <span class="mono url" title="${esc(l.url)}">${esc(l.url.replace(/^https?:\/\//, ''))}</span>
    ${l.api ? '<span class="tag neutra" title="Endereço de API: a raiz pode responder 404; use como base das rotas">API</span>' : ''}
    <button class="btn peq" data-acao="abrirLink" data-url="${esc(l.url)}" title="Abre no navegador">Abrir ↗</button>
    <button class="btn peq" data-acao="copiarLink" data-url="${esc(l.url)}" aria-live="polite">${copiado ? 'Copiado ✓' : 'Copiar'}</button>
  </div>`
}

// Campo "Loja", só quando o modelo de link de algum worktree da atividade usa {loja}.
function htmlLoja(a, ro) {
  const precisa = a.worktrees.some((w) => {
    const l = linkDoWorktree(w, a.loja, estado.links)
    return l?.falta === 'loja' || l?.usaLoja
  })
  if (!precisa) return ''
  return `<label class="loja">Loja usada nos links (<span class="mono">{loja}</span>)
    <input id="loja" type="text" placeholder="ex.: 1234" value="${esc(a.loja ?? '')}" ${ro}>
  </label>`
}

async function copiarTexto(texto) {
  try {
    await navigator.clipboard.writeText(texto)
    return true
  } catch {}
  // frame sem permissão de área de transferência: o jeito antigo, com uma seleção temporária
  const t = document.createElement('textarea')
  t.value = texto
  t.setAttribute('readonly', '')
  t.style.cssText = 'position:fixed;opacity:0;pointer-events:none'
  document.body.append(t)
  t.select()
  let ok = false
  try {
    ok = document.execCommand('copy')
  } catch {}
  t.remove()
  return ok
}

function situacao(w) {
  const linha = estado.workspaces.get(w.workspaceId)
  if (!linha) return estado.contextoCarregado ? '<span class="sub" title="A pasta não existe mais, ou o repositório dela não está na aba Projetos">não encontrado</span>' : ''
  const st = linha.status?.state ?? 'inactive'
  const unread = linha.status?.unread ? ' · não lido' : ''
  return `<span class="estado"><span class="dot ${esc(st)}"></span>${esc(ROTULO_ESTADO[st] ?? st)}${unread}</span>`
}

function resumo(a) {
  const n = a.worktrees.length
  return `${n} projeto${n === 1 ? '' : 's'}`
}

// O que os agentes da atividade (chats dela e agentes dos worktrees) estão fazendo agora.
function estadosDaIA(a) {
  const chats = a.chats.map((c) => estadoDoChat(estado.estadosChats[c.terminalId]))
  const worktrees = a.worktrees.map((w) => estado.workspaces.get(w.workspaceId)?.status?.state)
  return [...chats, ...worktrees].filter(Boolean)
}
const precisaDeVoce = (a) => estadosDaIA(a).some((st) => st === 'permission' || st === 'blocked' || st === 'waiting')
// trabalhando: algum agente trabalha; pronto: nenhum trabalha nem espera você, e algum terminou
function situacaoDaIA(a) {
  const estados = estadosDaIA(a)
  if (estados.includes('working')) return 'trabalhando'
  if (estados.includes('observando')) return 'observando'
  if (!precisaDeVoce(a) && estados.includes('done')) return 'pronto'
  return ''
}
const fundoDaAtividade = (a) =>
  a.chats
    .map((c) => estado.estadosChats[c.terminalId])
    .filter((st) => st?.vivo && st.fundo?.total)
    .map((st) => textoDoFundo(st.fundo))
    .join('; ')
const ICONE_TRABALHANDO =
  '<svg class="ia-icone girando" width="12" height="12" viewBox="0 0 16 16" role="img" aria-label="IA trabalhando"><title>IA trabalhando</title><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-opacity=".3" stroke-width="2.2"/><path d="M8 2a6 6 0 0 1 6 6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>'
const ICONE_PRONTO =
  '<svg class="ia-icone" width="12" height="12" viewBox="0 0 16 16" role="img" aria-label="IA terminou"><title>IA terminou</title><path d="M3 8.5l3.2 3.2L13 4.8" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>'
function htmlIA(a) {
  const st = situacaoDaIA(a)
  if (st === 'trabalhando') return `<span class="ia trabalhando">${ICONE_TRABALHANDO}</span>`
  if (st === 'pronto') return `<span class="ia pronto">${ICONE_PRONTO}</span>`
  if (st === 'observando') {
    const t = esc(`IA observando em segundo plano: ${fundoDaAtividade(a)}`)
    return `<span class="ia observando"><svg class="ia-icone" width="13" height="13" viewBox="0 0 16 16" role="img" aria-label="${t}"><title>${t}</title><path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><circle cx="8" cy="8" r="2" fill="currentColor"/></svg></span>`
  }
  return ''
}

// A lista só é redesenhada quando o que ela mostra da IA muda (estados chegam de dois lugares:
// atualizarEstadosDosChats a cada 5 s e lerChat a cada 1 s).
let assinaturaIA = ''
const assinaturaDaIA = () => JSON.stringify(estado.doc.atividades.map((a) => [situacaoDaIA(a), fundoDaAtividade(a)]))
function atualizarIAnaLista() {
  if (assinaturaDaIA() !== assinaturaIA) renderLista()
}

function htmlLista() {
  assinaturaIA = assinaturaDaIA()
  const itens = estado.doc.atividades
    .map(
      (a) => `<button class="item ${a.nome === estado.selecionada ? 'sel' : ''}" data-acao="selecionar" data-nome="${esc(a.nome)}">
        <span class="nome"><span class="nome-ia">${esc(a.nome)}${htmlIA(a)}${precisaDeVoce(a) ? '<span class="dot permission" title="um agente espera você"></span>' : ''}</span>${htmlRotulo(a)}</span>
        <span class="resumo">${esc(a.titulo || resumo(a))}</span>
      </button>`
    )
    .join('')
  const nova = somenteLeitura()
    ? ''
    : `<div class="nova"><button class="btn pri" data-acao="novaAtividade">+ Nova atividade</button></div>`
  // rodapé: o uso do plano; o salvamento só aparece quando falha
  const rodape = (salvo.situacao === 'erro' ? htmlSalvo() : '') + htmlUso()
  if (estado.secao === 'projetos') return htmlSecoes() + htmlListaProjetos() + rodape
  return htmlSecoes() + nova + htmlCriandoComIA() + (itens || (pedidosIA.length ? '' : '<p class="sub">Nenhuma atividade ainda.</p>')) + rodape
}

// ---- uso do plano (sessão de 5 h e semana), gravado pela statusline dos chats ----

function faltaAte(iso, agora = Date.now()) {
  const ms = new Date(iso).getTime() - agora
  if (!Number.isFinite(ms)) return ''
  if (ms <= 0) return 'zerou'
  const min = Math.round(ms / 60000)
  const d = Math.floor(min / 1440)
  const h = Math.floor((min % 1440) / 60)
  const m = min % 60
  return d ? `${d}d ${h}h` : h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`
}
const horaEDia = (iso) =>
  new Date(iso).toLocaleString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })

function htmlJanela(rotulo, j) {
  if (!j) return ''
  const zerou = j.zeraEm && new Date(j.zeraEm).getTime() <= Date.now()
  const usado = zerou ? 0 : Math.round(j.usado)
  const nivel = usado >= 90 ? 'alto' : usado >= 75 ? 'medio' : 'ok'
  const falta = j.zeraEm ? faltaAte(j.zeraEm) : ''
  const titulo = zerou
    ? `${rotulo}: a janela zerou em ${horaEDia(j.zeraEm)}; o número novo chega na próxima resposta de um chat`
    : `${rotulo}: ${usado}% usado${j.zeraEm ? `, zera ${horaEDia(j.zeraEm)}` : ''}`
  return `<div class="uso-linha" title="${esc(titulo)}">
      <span class="uso-rotulo">${rotulo}</span>
      <span class="uso-barra n-${nivel}" role="meter" aria-label="${rotulo}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${usado}"><span style="width: ${usado}%"></span></span>
      <span class="uso-num">${zerou ? '—' : `${usado}%`}</span>
      <span class="uso-falta">${zerou ? 'zerou' : esc(falta)}</span>
    </div>`
}

function htmlUso() {
  const u = estado.uso
  if (!u || (!u.sessao && !u.semana)) {
    return `<div id="uso" class="uso vazio-uso"><span class="sub">Uso do plano: aparece quando um chat do Claude responder.</span></div>`
  }
  const quando = u.atualizadoEm ? new Date(u.atualizadoEm) : null
  const velho = quando && Date.now() - quando.getTime() > 30 * 60000
  return `<div id="uso" class="uso${velho ? ' velho' : ''}" title="${quando ? esc(`Atualizado ${quando.toLocaleString('pt-BR')}`) : ''}">
      ${htmlJanela('Sessão', u.sessao)}
      ${htmlJanela('Semana', u.semana)}
      ${velho ? `<span class="sub uso-velho">atualizado às ${quando.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>` : ''}
    </div>`
}

// só o rodapé é refeito (contagem regressiva e números novos)
function renderUso() {
  const el = document.getElementById('uso')
  if (el) el.outerHTML = htmlUso()
}
async function carregarUso() {
  try {
    estado.uso = await pedir('uso.ler')
  } catch {}
  renderUso()
}

function htmlSecoes() {
  const aba = (id, rotulo, n) =>
    `<button role="tab" class="secao ${estado.secao === id ? 'sel' : ''}" aria-selected="${estado.secao === id}" data-acao="secao" data-secao="${id}">${rotulo}<span class="conta">${n}</span></button>`
  const semClaude = estado.config.dados?.claude?.detectado?.ok === false
  return `<div class="secoes-linha"><div class="secoes" role="tablist" aria-label="O que mostrar">${aba('atividades', 'Atividades', estado.doc.atividades.length)}${aba('projetos', 'Projetos', estado.projetos.length)}</div>
    <button class="btn engrenagem" data-acao="abrirConfig" title="Configurações" aria-label="Configurações">⚙</button></div>
    ${semClaude ? '<div class="aviso alerta"><span class="txt">Claude Code não encontrado: os chats não abrem.</span><button class="btn peq" data-acao="abrirConfig">Configurar</button></div>' : ''}`
}

// worktrees (fora o checkout principal) de um projeto
const worktreesDoProjeto = (p) => [...estado.workspaces.values()].filter((w) => w.projectId === p.id)
const atividadesNoWorktree = (id) => estado.doc.atividades.filter((a) => a.worktrees.some((w) => w.workspaceId === id))

function htmlListaProjetos() {
  const nova = `<div class="nova"><button class="btn pri" data-acao="novoProjeto" ${estado.ocupado.has('novoProjeto') ? 'disabled' : ''}>+ Novo projeto</button></div>`
  const perdidos = estado.perdidos
    .map(
      (p) => `<div class="aviso perdido"><span class="txt"><b>${esc(p.split('/').pop())}</b> não foi encontrado em <span class="mono">${esc(p)}</span></span>
        <button class="btn peq" data-acao="removerProjeto" data-path="${esc(p)}">Remover</button></div>`
    )
    .join('')
  const itens = estado.projetos
    .map((p) => {
      const wts = worktreesDoProjeto(p).filter((w) => !w.isMainWorktree).length
      const emUso = new Set(worktreesDoProjeto(p).flatMap((w) => atividadesNoWorktree(w.id).map((a) => a.nome))).size
      return `<button class="item ${p.path === estado.projetoSel ? 'sel' : ''}" data-acao="selecionarProjeto" data-path="${esc(p.path)}">
        <span class="nome">${esc(p.name)}${p.escolhido ? '' : '<span class="rotulo-origem" title="Achado numa pasta aberta ou nas pastas de projetos, não escolhido aqui">achado</span>'}</span>
        <span class="resumo">${wts} worktree${wts === 1 ? '' : 's'}${emUso ? ` · em ${emUso} atividade${emUso === 1 ? '' : 's'}` : ''}</span>
      </button>`
    })
    .join('')
  const vazio = estado.contextoCarregado
    ? '<p class="sub">Nenhum projeto ainda. Use <b>Novo projeto</b> e escolha a pasta de um repositório git.</p>'
    : '<p class="sub">Procurando projetos…</p>'
  return nova + perdidos + (itens || vazio)
}

// ---- configuração ----

async function carregarConfig() {
  try {
    estado.config.dados = await pedir('config.ler')
    estado.config.erro = ''
  } catch (e) {
    estado.config.erro = mensagemDeErro(e)
  }
  render()
}

async function gravarConfig(chave, valor) {
  estado.config.dados = await pedir('config.gravar', { chave, valor })
  estado.config.salvo = 'Salvo.'
  if (chave === 'claude.comando') estado.config.teste = null
  render()
  setTimeout(() => {
    estado.config.salvo = ''
    if (estado.secao === 'config') render()
  }, 2500)
}

const EXEMPLO_CLAUDE = {
  win32: { caminho: 'C:\\Users\\<você>\\.local\\bin\\claude.exe', achar: 'where claude' },
  darwin: { caminho: '/Users/<você>/.local/bin/claude', achar: 'which claude' },
  linux: { caminho: '/home/<você>/.local/bin/claude', achar: 'which claude' }
}

function htmlConfig() {
  const c = estado.config.dados
  const ocupado = (k) => (estado.ocupado.has(k) ? 'disabled' : '')
  const cab = `<button class="btn peq voltar-sempre" data-acao="fecharConfig">← Voltar</button>
    <div class="cab"><h1 class="h-config">Configurações</h1>${estado.config.salvo ? `<span class="salvo-ok" role="status">${esc(estado.config.salvo)}</span>` : ''}</div>`
  if (!c) return cab + (estado.config.erro ? `<div class="erro">${esc(estado.config.erro)}</div>` : '<p class="sub">Carregando…</p>')
  const ex = EXEMPLO_CLAUDE[c.plataforma] ?? EXEMPLO_CLAUDE.linux
  const d = c.claude.detectado
  const t = estado.config.teste
  const situacao = t
    ? t.ok
      ? `<div class="cfg-ok">✓ Funciona: <b>${esc(t.versao)}</b><span class="mono">${esc(t.arquivo)}</span></div>`
      : `<div class="cfg-falha">✗ ${esc(t.erro)}</div>`
    : d.ok
      ? `<div class="cfg-ok">${c.claude.comando ? 'Vai usar' : 'Achado automaticamente'}: <span class="mono">${esc(d.arquivo)}</span>${c.claude.comando ? '' : ` <button class="link" data-acao="usarDetectado">fixar este caminho</button>`}</div>`
      : `<div class="cfg-falha">✗ ${esc(d.erro)}</div>`
  return `${cab}
    ${htmlErro()}
    <section class="cfg-grupo" aria-labelledby="cfg-h-claude">
      <h2 id="cfg-h-claude">Claude Code</h2>
      <label class="cfg-campo" for="cfg-claude">Executável
        <span class="sub">Caminho completo do <span class="mono">claude</span> instalado. Vazio: procura no PATH e em <span class="mono">~/.local/bin</span>. Para descobrir, rode <span class="mono">${esc(ex.achar)}</span> num terminal.</span>
      </label>
      <div class="cfg-linha">
        <input type="text" id="cfg-claude" data-cfg="claude.comando" value="${esc(c.claude.comando)}" placeholder="${esc(ex.caminho)}" spellcheck="false" autocomplete="off">
        <button class="btn" data-acao="procurarClaude" ${ocupado('cfg-procurar')}>Procurar…</button>
        <button class="btn" data-acao="testarClaude" ${ocupado('cfg-testar')}>${estado.ocupado.has('cfg-testar') ? 'Testando…' : 'Testar'}</button>
      </div>
      ${situacao}
      <label class="cfg-check"><input type="checkbox" id="cfg-pular" ${c.pularPermissoes ? 'checked' : ''}>
        <span>Pular os pedidos de permissão <span class="mono">(--dangerously-skip-permissions)</span>
        <span class="sub">O Claude roda comandos e edita arquivos sem perguntar. Use só em projetos em que você confia.</span></span>
      </label>
      <label class="cfg-campo" for="cfg-args">Outros argumentos
        <span class="sub">Vão em todo chat aberto pela extensão. Ex.: <span class="mono">--model opus</span></span>
      </label>
      <input type="text" id="cfg-args" value="${esc(c.argumentosTexto)}" placeholder="--model opus" spellcheck="false" autocomplete="off">
    </section>
    <section class="cfg-grupo" aria-labelledby="cfg-h-pastas">
      <h2 id="cfg-h-pastas">Pastas</h2>
      <label class="cfg-campo" for="cfg-pasta">Dados das atividades
        <span class="sub">Onde ficam <span class="mono">atividades.json</span>, etapas e deploys. Mudar recarrega a página.</span>
      </label>
      <div class="cfg-linha">
        <input type="text" id="cfg-pasta" data-cfg="pasta" value="${esc(c.pasta)}" placeholder="${esc(c.pastaPadrao)}" spellcheck="false" autocomplete="off">
        <button class="btn" data-acao="procurarPasta" data-chave="pasta" ${ocupado('cfg-pasta:pasta')}>Procurar…</button>
      </div>
      <label class="cfg-campo" for="cfg-wt">Worktrees novos
        <span class="sub">Criados em <span class="mono">&lt;pasta&gt;/&lt;repositório&gt;/&lt;atividade&gt;</span>.</span>
      </label>
      <div class="cfg-linha">
        <input type="text" id="cfg-wt" data-cfg="pastaWorktrees" value="${esc(c.pastaWorktrees)}" placeholder="${esc(c.pastaWorktreesPadrao)}" spellcheck="false" autocomplete="off">
        <button class="btn" data-acao="procurarPasta" data-chave="pastaWorktrees" ${ocupado('cfg-pasta:pastaWorktrees')}>Procurar…</button>
      </div>
      <label class="cfg-check"><input type="checkbox" id="cfg-abertas" ${c.incluirPastasAbertas ? 'checked' : ''}>
        <span>Achar projetos também nas pastas abertas nesta janela</span>
      </label>
    </section>
    <section class="cfg-grupo" aria-labelledby="cfg-h-dados">
      <h2 id="cfg-h-dados">Dados</h2>
      <span class="sub">Exportar junta atividades, etapas e deploys num arquivo JSON. Importar traz de um JSON exportado (ou de um <span class="mono">atividades.json</span>) e pergunta se é para mesclar ou substituir.</span>
      ${estado.aviso ? `<div class="aviso ok" role="status"><span class="txt">${esc(estado.aviso)}</span><button class="btn peq" data-acao="fecharAviso">OK</button></div>` : ''}
      <div class="cfg-linha">
        <button class="btn" data-acao="exportar" ${estado.ocupado.has('exportar') ? 'disabled' : ''}>Exportar…</button>
        <button class="btn" data-acao="importar" ${estado.ocupado.has('importar') || somenteLeitura() ? 'disabled' : ''}>Importar…</button>
      </div>
    </section>
    <p class="sub">As outras opções ficam nas configurações do VS Code (usuário), em <span class="mono">atividades.*</span>.</p>`
}

// Campos da configuração gravam ao sair do campo (change); caixas, ao marcar.
app.addEventListener('change', (ev) => {
  if (estado.secao !== 'config') return
  const el = ev.target
  let chave
  let valor
  if (el.dataset.cfg) [chave, valor] = [el.dataset.cfg, el.value]
  else if (el.id === 'cfg-abertas') [chave, valor] = ['incluirPastasAbertas', el.checked]
  else if (el.id === 'cfg-pular' || el.id === 'cfg-args')
    [chave, valor] = ['argumentos', { pularPermissoes: document.getElementById('cfg-pular').checked, texto: document.getElementById('cfg-args').value }]
  else return
  acao('cfg-salvar', () => gravarConfig(chave, valor))
})

function htmlProjeto() {
  const p = projetoSelecionado()
  if (!p) return `<p class="vazio">${estado.projetos.length ? 'Escolha um projeto.' : 'Adicione um projeto com <b>Novo projeto</b>: escolha a pasta onde ele está (um repositório git).'}</p>`
  const ocupado = (k) => (estado.ocupado.has(k) ? 'disabled' : '')
  const linhas = worktreesDoProjeto(p)
    .sort((a, b) => Number(b.isMainWorktree) - Number(a.isMainWorktree) || a.name.localeCompare(b.name))
    .map((w) => {
      const ativs = atividadesNoWorktree(w.id)
      const st = w.status?.state ?? 'inactive'
      return `<tr>
        <th scope="row"><span class="mono">${esc(w.isMainWorktree ? `${w.name} (principal)` : w.name)}</span>${w.existe === false ? ' <span class="sub">pasta não existe</span>' : ''}</th>
        <td class="mono">${esc(w.branch ?? '(sem branch)')}</td>
        <td>${ativs.length ? ativs.map((a) => `<button class="link" data-acao="irParaAtividade" data-nome="${esc(a.nome)}">${esc(a.nome)}</button>`).join(' ') : '<span class="sub">—</span>'}</td>
        <td><span class="estado"><span class="dot ${esc(st)}"></span>${esc(ROTULO_ESTADO[st] ?? st)}</span></td>
        <td><div class="acoes">
          <button class="btn peq" data-acao="terminal" data-id="${esc(w.id)}" ${ocupado(`terminal:${w.id}`)}>Terminal</button>
          <button class="btn peq" data-acao="abrirPasta" data-id="${esc(w.id)}" ${ocupado(`pasta:${w.id}`)}>Abrir pasta</button>
        </div></td>
      </tr>`
    })
    .join('')
  const origem = p.escolhido
    ? `<button class="btn perigo" data-acao="removerProjeto" data-path="${esc(p.path)}" ${ocupado(`removerProjeto:${p.path}`)} title="Tira o projeto da lista. Nada é apagado do disco.">Remover da lista</button>`
    : `<span class="sub">Achado nas pastas abertas ou nas pastas de projetos (configuração <span class="mono">atividades.pastasDeProjetos</span>).</span>`
  return `
    <button class="btn peq voltar" data-acao="voltar" aria-label="Voltar para a lista de projetos">← Projetos</button>
    <div class="cab"><h1>${esc(p.name)}</h1></div>
    <div class="sub mono">${esc(p.path)}</div>
    ${htmlErro()}
    ${estado.aviso ? `<div class="aviso ok"><span class="txt">${esc(estado.aviso)}</span><button class="btn peq" data-acao="fecharAviso">OK</button></div>` : ''}
    <div class="acoes">
      <button class="btn" data-acao="terminal" data-id="${esc(p.path)}" ${ocupado(`terminal:${p.path}`)}>Terminal</button>
      <button class="btn" data-acao="abrirPasta" data-id="${esc(p.path)}" ${ocupado(`pasta:${p.path}`)}>Abrir pasta</button>
      ${origem}
    </div>
    <h2 class="titulo-secao">Checkouts</h2>
    <table class="t">
      <thead><tr><th>Worktree</th><th>Branch</th><th>Atividades</th><th>Situação</th><th>Ações</th></tr></thead>
      <tbody>${linhas || '<tr><td colspan="5" class="sub">Nenhum checkout encontrado.</td></tr>'}</tbody>
    </table>`
}

function htmlDetalhe() {
  if (estado.secao === 'config') return htmlConfig()
  if (estado.secao === 'projetos') return htmlProjeto()
  if (estado.doc.erro) return `<div class="erro" role="alert">${esc(estado.doc.erro)}</div>`
  const a = atividadeSelecionada()
  if (!a) return `<p class="vazio">Crie ou escolha uma atividade.</p>`
  const ro = somenteLeitura() ? 'disabled' : ''
  const ocupado = (k) => (estado.ocupado.has(k) ? 'disabled' : '')

  const vinculados = a.worktrees
    .map(
      (w) => `<tr>
      <th scope="row">${esc(w.projeto)}</th>
      <td class="mono">${esc(estado.workspaces.get(w.workspaceId)?.name ?? w.nome)}</td>
      <td>${situacao(w)}</td>
      <td>${htmlLink(w, a)}</td>
      <td><div class="acoes">
        <button class="btn peq com-logo" data-acao="chatDoProjeto" data-id="${esc(w.workspaceId)}" ${ocupado(`chat:${w.workspaceId}`)} ${ro} title="Mostra o chat do Claude que roda neste worktree; se não houver, abre um aqui na página">${LOGO_CLAUDE}Chat</button>
        <button class="btn peq" data-acao="terminal" data-id="${esc(w.workspaceId)}" ${ocupado(`terminal:${w.workspaceId}`)} title="Abre um terminal do VS Code nesta pasta">Terminal</button>
        <button class="btn peq" data-acao="abrirPasta" data-id="${esc(w.workspaceId)}" ${ocupado(`pasta:${w.workspaceId}`)} title="Abre a pasta do worktree numa janela nova do VS Code">Abrir pasta</button>
        <button class="btn peq" data-acao="desvincular" data-id="${esc(w.workspaceId)}" ${ro} title="Tira da atividade; o worktree continua existindo">Desvincular</button>
      </div></td>
    </tr>`
    )
    .join('')

  const sugeridos = estado.sugestoes
    .map(
      (s) => `<tr>
      <th scope="row">${esc(nomeDoProjeto(s.projectId, s.projeto))}</th>
      <td class="mono">${esc(s.nome)}${s.branch && s.branch !== s.nome ? `<div class="sub">${esc(s.branch)}</div>` : ''}</td>
      <td><span class="sug">Sugerido</span><div class="sub">${esc(s.motivo)}</div></td>
      <td></td>
      <td><div class="acoes">
        <button class="btn peq pri" data-acao="vincularSugestao" data-id="${esc(s.workspaceId)}" ${ro}>Vincular</button>
        <button class="btn peq" data-acao="ignorarSugestao" data-id="${esc(s.workspaceId)}" ${ro}>Ignorar</button>
      </div></td>
    </tr>`
    )
    .join('')

  const n = estado.sugestoes.length
  const aviso = estado.buscando
    ? 'Procurando worktrees desta atividade…'
    : n
      ? `Achei ${n} worktree${n === 1 ? '' : 's'} que parece${n === 1 ? '' : 'm'} ser desta atividade. Vincule ou ignore cada um.`
      : 'Nenhum outro worktree parece ser desta atividade.'

  const ligados = new Set(m.excluidosDaBusca(a))
  const existentes = [...estado.workspaces.values()]
    .filter((w) => w.kind === 'worktree' && !ligados.has(w.id))
    .sort(
      (x, y) =>
        nomeDoProjeto(x.projectId, x.project).localeCompare(nomeDoProjeto(y.projectId, y.project)) ||
        x.name.localeCompare(y.name)
    )
    .map((w) => `<option value="${esc(w.id)}">${esc(nomeDoProjeto(w.projectId, w.project))} | ${esc(w.name)}</option>`)
    .join('')
  const projetos = estado.projetos.map((p) => `<option value="${esc(p.id)}" title="${esc(p.path)}">${esc(p.name)}</option>`).join('')
  const criando = estado.ocupado.has('criar')

  return `
    <button class="btn peq voltar" data-acao="voltar" aria-label="Voltar para a lista de atividades">← Atividades</button>
    <div class="cab">
      <h1>${esc(a.nome)}</h1>
      <input id="titulo" class="titulo" type="text" placeholder="Descrição (opcional)" value="${esc(a.titulo)}" aria-label="Descrição" ${ro}>
      <span class="issue">
        <input id="issue" type="url" placeholder="Link da issue" value="${esc(a.issue)}" aria-label="Link da issue" ${ro}>
        ${a.issue ? '<button class="btn peq" data-acao="abrirIssue" title="Abre no navegador">Abrir ↗</button>' : ''}
      </span>
    </div>
    ${htmlEtapas(a)}
    ${htmlDeploy(a)}
    ${htmlErro()}
    ${estado.aviso ? `<div class="aviso ok" role="status"><span class="txt">${esc(estado.aviso)}</span><button class="btn peq" data-acao="fecharAviso">OK</button></div>` : ''}
    ${htmlAbas(a)}
    ${
      estado.aba === 'historico'
        ? htmlHistorico(a)
        : estado.aba === 'arquivos'
          ? htmlArquivos(a)
          : estado.aba === 'chats'
            ? htmlChats(a)
            : htmlAbaProjetos(a, { vinculados, sugeridos, aviso, existentes, projetos, criando, ro })
    }`
}

function htmlAbaProjetos(a, { vinculados, sugeridos, aviso, existentes, projetos, criando, ro }) {
  const orq = a.chats.find((c) => c.nome === 'orquestrador')
  const atalho = ro
    ? ''
    : `<div class="aviso orquestrador"><span class="txt">${
        orq ? 'O orquestrador desta atividade está na aba <b>Chats</b>.' : 'Nenhum chat nesta atividade ainda.'
      }</span><button class="btn pri com-logo" data-acao="irOrquestrador" ${estado.ocupado.has('chatNovo') ? 'disabled' : ''}>${LOGO_CLAUDE}${
        estado.ocupado.has('chatNovo') ? 'Abrindo…' : 'Abrir chat orquestrador'
      }</button></div>`
  return `
    ${atalho}
    ${htmlLoja(a, ro)}
    ${
      estado.contextoCarregado && !estado.projetos.length
        ? `<div class="aviso"><span class="txt">Nenhum projeto ainda. Adicione a pasta de cada projeto (um repositório git) para a extensão listar os worktrees dele.</span><button class="btn pri" data-acao="novoProjeto" ${estado.ocupado.has('novoProjeto') ? 'disabled' : ''}>+ Novo projeto</button></div>`
        : `<div class="aviso"><span class="txt">${aviso}</span><button class="btn peq" data-acao="buscar" ${estado.buscando ? 'disabled' : ''}>Buscar de novo</button></div>`
    }
    ${
      vinculados || sugeridos
        ? `<table class="t"><thead><tr>
            <th scope="col" style="width: 13%">Projeto</th><th scope="col" style="width: 19%">Worktree</th>
            <th scope="col" style="width: 13%">Situação</th><th scope="col" style="width: 27%">Link</th><th scope="col" style="width: 28%">Ações</th>
          </tr></thead><tbody>${vinculados}${sugeridos}</tbody></table>`
        : '<p class="sub">Nenhum worktree vinculado ainda.</p>'
    }
    ${
      ro
        ? ''
        : `<div class="rodape">
      <div class="grupo">
        <label><span>Criar worktree <span class="mono">${esc(a.nome)}</span> em</span>
          <select id="projeto">${projetos}</select>
        </label>
        <button class="btn" data-acao="criarWorktree" ${criando ? 'disabled' : ''}>${criando ? 'Criando…' : 'Criar worktree'}</button>
      </div>
      <div class="grupo">
        <label><span>Vincular worktree existente</span>
          <select id="existente">${existentes}</select>
        </label>
        <button class="btn" data-acao="vincularExistente" ${existentes ? '' : 'disabled'}>Vincular</button>
      </div>
      <div class="grupo">
        <button class="btn" data-acao="escolherPastas" ${estado.ocupado.has('pastas') ? 'disabled' : ''} title="${esc(estado.raizes?.length ? `Procurando em: ${estado.raizes.join(', ')}` : 'Nenhuma pasta configurada')}">Pastas de projetos…</button>
      </div>
      <div class="grupo fim">
        <button class="btn perigo" data-acao="removerAtividade" ${ro}>Remover atividade</button>
      </div>
    </div>`
    }`
}

// ---- chats ----

// Os chats ficam sempre na página, em abas. Cada um pode ser visto de dois jeitos (botões no topo):
//   interface = cópia em texto da tela, caixa de mensagem e botões para as opções que o Claude oferece;
//   terminal  = o terminal de verdade (xterm), com cores, teclado e mouse.
// "Terminal do VS Code" espelha o mesmo processo num terminal nativo. Trocar de vista não fecha nada.
const CHAVE_VISTA = 'atividades.vistaChat'
estado.vistas = {}
const vistaPadrao = () => {
  try {
    return prefs.getItem(CHAVE_VISTA) === 'terminal' ? 'terminal' : 'interface'
  } catch {
    return 'interface'
  }
}
const vistaDoChat = (chat) => (chat ? estado.vistas[chat.id] ?? vistaPadrao() : 'interface')
const naPagina = () => true

// Caminhos vindos do Windows ou do git podem ter barras e maiúsculas diferentes.
const formaDoCaminho = (p) => String(p ?? '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
const mesmoCaminho = (a, b) => Boolean(a) && Boolean(b) && formaDoCaminho(a) === formaDoCaminho(b)

function nomeLivre(a, base) {
  const usados = new Set(a.chats.map((c) => c.nome))
  if (!usados.has(base)) return base
  for (let i = 2; ; i++) if (!usados.has(`${base} ${i}`)) return `${base} ${i}`
}

// Abre um Claude (na pasta das atividades, ou no worktree em `cwd`) e põe a aba dele na atividade.
function abrirChat(a, nomeChat, { cwd = null, chave = 'chatNovo' } = {}) {
  acao(chave, async () => {
    const r = await pedir('chat.criar', { atividade: a, nomeChat, cwd }, 60000)
    const chat = { id: `c${Date.now().toString(36)}`, nome: nomeChat, terminalId: r.terminalId, workspaceId: r.workspaceId, cwd: r.cwd, sessionId: r.sessionId ?? null, criadoEm: new Date().toISOString() }
    mudarDoc(m.adicionarChat(estado.doc, a.nome, chat))
    estado.chatAtivo[a.nome] = chat.id
    estado.aba = 'chats'
    render()
    lerChat()
  })
}

// Altura da janela do chat: arrastando a alça abaixo dela (ou setas com a alça em foco).
// Fica guardada nas preferências da extensão: vale para todas as atividades e sobrevive a reaberturas.
const ALTURA_MIN = 120
const ALTURA_MAX = 2000
const CHAVE_ALTURA = 'atividades.alturaChat'
let alturaChat = null
function alturaDoChat() {
  if (alturaChat == null) {
    let salva = null
    try {
      salva = Number(prefs.getItem(CHAVE_ALTURA))
    } catch {}
    alturaChat = salva >= ALTURA_MIN ? salva : 300
  }
  return alturaChat
}
function mudarAlturaDoChat(px) {
  alturaChat = Math.round(Math.min(ALTURA_MAX, Math.max(ALTURA_MIN, px)))
  const saida = document.getElementById('chat-saida') ?? document.getElementById('chat-term')
  if (saida) saida.style.height = `${alturaChat}px`
  vistaTerminal.ajustar()
  document.querySelector('.alca')?.setAttribute('aria-valuenow', String(alturaChat))
  try {
    prefs.setItem(CHAVE_ALTURA, String(alturaChat))
  } catch {}
}

app.addEventListener('pointerdown', (ev) => {
  const alca = ev.target.closest?.('.alca')
  const saida = document.getElementById('chat-saida') ?? document.getElementById('chat-term')
  if (!alca || !saida) return
  ev.preventDefault()
  const inicioY = ev.clientY
  const inicioAltura = saida.getBoundingClientRect().height
  alca.setPointerCapture(ev.pointerId)
  alca.classList.add('arrastando')
  const mover = (e) => mudarAlturaDoChat(inicioAltura + e.clientY - inicioY)
  const soltar = () => {
    alca.classList.remove('arrastando')
    alca.removeEventListener('pointermove', mover)
    alca.removeEventListener('pointerup', soltar)
    alca.removeEventListener('pointercancel', soltar)
  }
  alca.addEventListener('pointermove', mover)
  alca.addEventListener('pointerup', soltar)
  alca.addEventListener('pointercancel', soltar)
})
app.addEventListener('keydown', (ev) => {
  if (!ev.target.classList?.contains('alca')) return
  const passo = ev.shiftKey ? 100 : 20
  if (ev.key === 'ArrowDown') mudarAlturaDoChat(alturaDoChat() + passo)
  else if (ev.key === 'ArrowUp') mudarAlturaDoChat(alturaDoChat() - passo)
  else return
  ev.preventDefault()
})
app.addEventListener('dblclick', (ev) => {
  if (ev.target.classList?.contains('alca')) mudarAlturaDoChat(300)
})

// Os terminais são da extensão: a página pode digitar neles de qualquer lugar.
function verificarLocal() {
  estado.foraDoLugar = null
}

function chatAtivo() {
  const a = atividadeSelecionada()
  if (!a || a.chats.length === 0) return null
  return a.chats.find((c) => c.id === estado.chatAtivo[a.nome]) ?? a.chats[0]
}

// Estado do chat para a página. "observando": a resposta acabou, mas um shell ou agente segue em
// segundo plano (o rodapé do Claude continua dizendo "esc to interrupt" em alguns casos).
function estadoDoChat(st) {
  if (!st?.vivo) return null
  if (st.fundo?.total > 0 && !st.fundo.respondendo && (st.estado === 'working' || st.estado === 'done')) return 'observando'
  return st.estado
}

// "1 shell e 1 agente (qa-runner: …)"
function textoDoFundo(fundo) {
  if (!fundo?.total) return ''
  const partes = []
  if (fundo.shells) partes.push(`${fundo.shells} ${fundo.shells === 1 ? 'shell' : 'shells'}`)
  if (fundo.nAgentes) partes.push(`${fundo.nAgentes} ${fundo.nAgentes === 1 ? 'agente' : 'agentes'}${fundo.agentes.length ? ` (${fundo.agentes.join('; ')})` : ''}`)
  return partes.join(' e ')
}
function rotuloDoChat(st) {
  const e = estadoDoChat(st)
  const fundo = textoDoFundo(st?.fundo)
  if (e === 'observando') return `observando em segundo plano: ${fundo}`
  return [ROTULO_CHAT[e], fundo && `em segundo plano: ${fundo}`].filter(Boolean).join(' · ')
}

function tituloDoChat(chat) {
  const st = estado.estadosChats[chat.terminalId]
  if (st && !st.vivo) return 'encerrado'
  return rotuloDoChat(st)
}

function classeDoChat(chat) {
  const st = estado.estadosChats[chat.terminalId]
  if (st && !st.vivo) return 'fechado'
  return estadoDoChat(st) ?? ''
}

function htmlVista(chat) {
  const v = vistaDoChat(chat)
  const opcao = (id, rotulo, dica) =>
    `<button role="radio" aria-checked="${v === id}" class="${v === id ? 'sel' : ''}" data-acao="vistaChat" data-vista="${id}" title="${dica}">${rotulo}</button>`
  return `<div class="switch vista" role="radiogroup" aria-label="Como ver o chat">${opcao('interface', 'Interface', 'Cópia em texto da tela, caixa de mensagem e botões para as opções do Claude')}${opcao('terminal', 'Terminal', 'O terminal de verdade, aqui na página')}</div>`
}

function htmlChats(a) {
  if (somenteLeitura()) return ''
  return htmlChatsNaPagina(a)
}

// Abas dos chats e o chat aberto (vista interface ou terminal).
function htmlChatsNaPagina(a) {
  const ativo = chatAtivo()
  const abas = a.chats
    .map(
      (c) => `<span class="aba ${c.id === ativo?.id ? 'sel' : ''}">
        <button role="tab" class="aba-rotulo" aria-selected="${c.id === ativo?.id}" data-acao="chatSelecionar" data-id="${esc(c.id)}">
          ${LOGO_CLAUDE}${esc(c.nome)}<span id="dot-${esc(c.id)}" class="dot ${esc(classeDoChat(c))}" title="${esc(tituloDoChat(c))}"></span></button>
        <button class="aba-fechar" data-acao="chatFechar" data-id="${esc(c.id)}" aria-label="Fechar o chat ${esc(c.nome)}" title="Fechar o chat (encerra o Claude dele)">×</button>
      </span>`
    )
    .join('')
  const novo = `<button class="aba novo" data-acao="chatNovo" ${estado.ocupado.has('chatNovo') ? 'disabled' : ''} aria-label="Novo chat" title="Novo chat">+</button>`
  if (!ativo) {
    return `<div class="chat vazio-chat">
      <span>Nenhum chat nesta atividade.</span>
      <button class="btn pri com-logo" data-acao="chatNovo" ${estado.ocupado.has('chatNovo') ? 'disabled' : ''}>${LOGO_CLAUDE}${estado.ocupado.has('chatNovo') ? 'Abrindo…' : 'Abrir chat orquestrador'}</button>
    </div>`
  }
  const terminal = vistaDoChat(ativo) === 'terminal'
  const alca = `<div class="alca" role="separator" aria-orientation="horizontal" aria-label="Altura do chat (setas para cima e para baixo)" tabindex="0"
      aria-valuemin="${ALTURA_MIN}" aria-valuemax="${ALTURA_MAX}" aria-valuenow="${alturaDoChat()}" title="Arraste para mudar a altura do chat"></div>`
  const onde = ativo.cwd && !mesmoCaminho(ativo.cwd, estado.pasta) ? `<span class="sub mono" title="O Claude deste chat roda em ${esc(ativo.cwd)}">${esc(String(ativo.cwd).replace(/\\/g, '/').split('/').pop())}</span>` : ''
  return `<div class="chat">
    <div class="abas" role="tablist" aria-label="Chats da atividade">${abas}${novo}
      <span class="fill"></span>
      ${onde}
      ${htmlVista(ativo)}
      <button class="btn peq" data-acao="chatTerminalNativo" ${estado.ocupado.has('chatNativo') ? 'disabled' : ''} title="Espelha este chat num terminal nativo do VS Code (o mesmo processo)">Terminal do VS Code</button>
    </div>
    ${
      terminal
        ? `<div id="chat-term" class="term" style="height: ${alturaDoChat()}px"></div>${alca}<div id="chat-respostas" class="respostas"></div>`
        : `<pre id="chat-saida" class="saida" tabindex="0" aria-label="Saída do chat" aria-live="off" style="height: ${alturaDoChat()}px"></pre>${alca}
    <div id="chat-respostas" class="respostas"></div>
    <div class="entrada">
      <input id="chat-msg" type="text" placeholder="Mensagem para ${esc(ativo.nome)}… (Enter envia)" aria-label="Mensagem para o chat">
      <button class="btn pri" data-acao="chatEnviar">Enviar</button>
      <button class="btn" data-acao="chatTecla" data-tecla="esc" title="Envia Esc: interrompe ou fecha um menu">Esc</button>
    </div>`
    }
  </div>`
}

// Atualiza só a saída e as respostas do chat aberto, sem redesenhar o resto da página.
let assinaturaRespostas = ''
function atualizarTelaDoChat() {
  const chat = chatAtivo()
  const saida = document.getElementById('chat-saida')
  const respostas = document.getElementById('chat-respostas')
  if (chat && !saida && respostas && document.getElementById('chat-term')) {
    // vista terminal: o xterm mostra tudo; aqui só o que fazer quando o chat encerrou
    const tela = estado.telas[chat.id]
    const morto = tela && !tela.vivo
    const html = morto
      ? `<span class="sub">Este chat foi encerrado.</span>${chat.sessionId ? '<button class="btn peq pri" data-acao="chatRetomar">Retomar</button>' : ''}<button class="btn peq" data-acao="chatFechar">Remover aba</button>`
      : ''
    if (html !== assinaturaRespostas || (html && respostas.innerHTML === '')) {
      assinaturaRespostas = html
      respostas.innerHTML = html
    }
    return
  }
  if (!chat || !saida) return
  const tela = estado.telas[chat.id]
  const colado = saida.scrollHeight - saida.scrollTop - saida.clientHeight < 40
  let texto = 'Conectando…'
  let html = ''
  if (tela && !tela.vivo) {
    texto = `${tela.lines?.length ? `${m.semCaixaDeEntrada(tela.lines).join('\n').replace(/\s+$/, '')}\n\n` : ''}Este chat foi encerrado (${tela.motivo ?? 'o processo terminou'}).`
    html = chat.sessionId
      ? '<span class="sub">Dá para retomar a conversa:</span><button class="btn peq pri" data-acao="chatRetomar">Retomar</button>'
      : '<span class="sub">Não há sessão para retomar.</span>'
    html += '<button class="btn peq" data-acao="chatFechar">Remover aba</button>'
  } else if (tela) {
    texto = m.semCaixaDeEntrada(tela.lines).join('\n').replace(/\s+$/, '')
    if (tela.opcoes.length) {
      html =
        '<span class="pede">Pede resposta:</span>' +
        tela.opcoes
          .map((o) =>
            o.teclas
              ? `<button class="btn peq" data-acao="chatTeclas" data-teclas="${esc(encodeURIComponent(o.teclas))}" title="${esc(o.texto)}">${esc(o.texto.slice(0, 40))}</button>`
              : `<button class="btn peq" data-acao="chatTecla" data-tecla="${o.numero}" title="${esc(o.texto)}">${o.numero}. ${esc(o.texto.slice(0, 40))}</button>`
          )
          .join('')
    }
  }
  if (saida.textContent !== texto) {
    saida.textContent = texto
    if (colado) saida.scrollTop = saida.scrollHeight
  }
  // Os botões só são trocados quando mudam, para não sumirem no meio de um clique.
  if (html !== assinaturaRespostas || respostas.innerHTML === '') {
    assinaturaRespostas = html
    respostas.innerHTML = html
  }
  const dot = document.getElementById(`dot-${chat.id}`)
  if (dot) {
    dot.className = `dot ${classeDoChat(chat)}`
    dot.title = tituloDoChat(chat)
  }
}

// Ao trocar de atividade, o chat orquestrador dela vem para a frente (a aba dele é selecionada).
async function focarOrquestrador() {
  const a = atividadeSelecionada()
  const orq = a?.chats.find((c) => c.nome === 'orquestrador')
  if (!orq) {
    lerChat()
    atualizarEstadosDosChats()
    return
  }
  estado.chatAtivo[a.nome] = orq.id
  render()
  lerChat()
  atualizarEstadosDosChats()
}

let lendo = false
async function lerChat() {
  const chat = chatAtivo()
  const a = atividadeSelecionada()
  if (!chat || !a || lendo || !naPagina()) return
  lendo = true
  try {
    const r = await pedir('chat.ler', { terminalId: chat.terminalId, workspaceId: chat.workspaceId }, 10000)
    estado.telas[chat.id] = r
    const antes = estado.estadosChats[chat.terminalId]
    estado.estadosChats[chat.terminalId] = { ...antes, vivo: r.vivo, estado: r.estado, fundo: r.fundo ?? antes?.fundo }
    atualizarIAnaLista()
    if (r.sessionId && r.sessionId !== chat.sessionId) {
      mudarDoc(m.atualizarChat(estado.doc, a.nome, chat.id, { sessionId: r.sessionId }), { redesenhar: false })
    }
  } catch {
    // worker ocupado ou reiniciando: tenta de novo no próximo ciclo
  } finally {
    lendo = false
    atualizarTelaDoChat()
  }
}

async function enviarAoChat(chat, text, enter) {
  try {
    await pedir('chat.enviar', { terminalId: chat.terminalId, text, enter })
  } catch (e) {
    estado.erro = `Não consegui enviar ao chat: ${mensagemDeErro(e)}`
    render()
  }
  setTimeout(lerChat, 300)
}

// Estados dos chats de todas as atividades (a lista da esquerda mostra se a IA de cada uma trabalha).
async function atualizarEstadosDosChats() {
  const todos = estado.doc.atividades.flatMap((a) => a.chats.map((c) => ({ a, c })))
  if (!todos.length) return
  const porWorkspace = {}
  for (const { c } of todos) (porWorkspace[c.workspaceId] ??= []).push(c.terminalId)
  for (const [workspaceId, terminalIds] of Object.entries(porWorkspace)) {
    try {
      const { estados } = await pedir('chat.estados', { workspaceId, terminalIds })
      Object.assign(estado.estadosChats, estados)
      for (const { a, c } of todos) {
        const sid = estados[c.terminalId]?.sessionId
        if (sid && sid !== c.sessionId) mudarDoc(m.atualizarChat(estado.doc, a.nome, c.id, { sessionId: sid }), { redesenhar: false })
      }
    } catch {}
  }
  for (const c of atividadeSelecionada()?.chats ?? []) {
    const dot = document.getElementById(`dot-${c.id}`)
    if (dot) {
      dot.className = `dot ${classeDoChat(c)}`
      dot.title = tituloDoChat(c)
    }
  }
  atualizarIAnaLista()
}

// ---- andamento: etapas, histórico e arquivos ----

const GRUPO_DA_ETAPA = {
  estudo: 'comeco', planejamento: 'comeco',
  desenvolvimento: 'construcao', testes: 'construcao',
  'code-review': 'revisao', homologacao: 'revisao',
  deploy: 'entrega', 'teste-final': 'entrega'
}

// Antes do worker responder (ou se ele falhar), a linha aparece vazia com as etapas padrão.
const ETAPAS_PADRAO = [
  ['estudo', 'Estudo / análise'], ['planejamento', 'Planejamento'], ['desenvolvimento', 'Desenvolvimento'], ['testes', 'Testes'],
  ['code-review', 'Code review'], ['homologacao', 'Homologação'], ['deploy', 'Deploy'], ['teste-final', 'Teste final']
]
const PROGRESSO_VAZIO = {
  atual: null, concluida: false, bloqueada: false, rotulo: null, proxima: 'estudo', ultimo: null, eventos: [],
  etapas: ETAPAS_PADRAO.map(([id, nome]) => ({ id, nome, situacao: 'futura' }))
}
const progressoDe = (nome) => estado.progresso.porNome?.[nome] ?? estado.progresso.vazio ?? PROGRESSO_VAZIO

function dataCurta(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })
}

function quando(iso) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const seg = (Date.now() - d.getTime()) / 1000
  if (seg < 60) return 'agora'
  if (seg < 3600) return `há ${Math.round(seg / 60)} min`
  const hoje = new Date()
  const hora = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  if (d.toDateString() === hoje.toDateString()) return `hoje ${hora}`
  const ontem = new Date(hoje.getTime() - 86400000)
  if (d.toDateString() === ontem.toDateString()) return `ontem ${hora}`
  return `${dataCurta(iso)} ${hora}`
}

function htmlRotulo(a) {
  const v = progressoDe(a.nome)
  if (!v?.rotulo && !v?.bloqueada) return ''
  const grupo = v.concluida ? 'concluida' : GRUPO_DA_ETAPA[v.atual] ?? 'comeco'
  const bloq = v.bloqueada ? '<span class="dot permission" aria-hidden="true"></span>' : ''
  return `<span class="rotulo ${grupo}" title="${v.bloqueada ? 'Bloqueada · ' : ''}${esc(v.rotulo ?? '')}">${bloq}${esc(v.rotulo ?? 'bloqueada')}</span>`
}

const nomeDaEtapa = (id) => (estado.progresso.vazio ?? PROGRESSO_VAZIO).etapas.find((e) => e.id === id)?.nome ?? id

function htmlMenuEtapa(e, v) {
  const item = (rotulo, attrs) => `<button role="menuitem" class="item-menu" ${attrs}>${rotulo}</button>`
  const op = (o, extra = '') => `data-acao="mudarEtapa" data-op="${o}" data-etapa="${esc(e.id)}" ${extra}`
  const itens = []
  if (e.situacao === 'atual') itens.push(item(v.proxima ? `Concluir e ir para ${esc(nomeDaEtapa(v.proxima))}` : 'Concluir a atividade', op('avancar')))
  else itens.push(item('Marcar como etapa atual', op('etapa')))
  if (e.situacao === 'futura') itens.push(item('Marcar como concluída', op('concluir')))
  itens.push(item(e.situacao === 'pulada' ? 'Voltar a considerar esta etapa' : 'Pular nesta atividade', op('pular')))
  const sub = { feita: 'concluída', atual: 'etapa atual', pulada: 'pulada nesta atividade', futura: 'ainda não começou' }[e.situacao]
  return `<div class="menu-etapa" role="menu" aria-label="Etapa ${esc(e.nome)}">
    <div class="menu-tit">${esc(e.nome)} · ${sub}</div>
    ${itens.join('')}
    <div class="menu-nota">
      <input id="nota-etapa" type="text" placeholder="Adicionar nota…" aria-label="Nota sobre a atividade">
      <button class="btn peq" data-acao="notaEtapa">Salvar</button>
    </div>
  </div>`
}

function htmlEtapas(a) {
  const v = progressoDe(a.nome)
  if (!v) return ''
  const ro = somenteLeitura()
  const n = v.etapas.length
  const etapas = v.etapas
    .map((e, i) => {
      const anteriorOk = i > 0 && (e.situacao === 'feita' || e.situacao === 'atual' || (e.situacao === 'pulada' && v.etapas[i - 1].situacao === 'feita'))
      const depoisOk = i < n - 1 && e.situacao === 'feita'
      const sub = e.situacao === 'feita' ? dataCurta(e.fim) : e.situacao === 'atual' ? (e.inicio ? `desde ${dataCurta(e.inicio)}` : 'agora') : e.situacao === 'pulada' ? 'pulada' : ''
      const aberto = estado.menuEtapa === e.id
      return `<div class="etapa ${e.situacao}">
        <button class="etapa-btn" data-acao="menuEtapa" data-etapa="${esc(e.id)}" aria-haspopup="menu" aria-expanded="${aberto}" ${ro ? 'disabled' : ''}
          aria-label="${esc(e.nome)}: ${{ feita: 'concluída', atual: 'etapa atual', pulada: 'pulada', futura: 'não começou' }[e.situacao]}">
          <span class="trilha"><span class="seg ${i === 0 ? 'nada' : anteriorOk ? 'ok' : ''}"></span><span class="circ">${e.situacao === 'feita' ? '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>' : e.situacao === 'atual' ? '<span class="miolo"></span>' : ''}</span><span class="seg ${i === n - 1 ? 'nada' : depoisOk ? 'ok' : ''}"></span></span>
          <span class="etapa-nome">${esc(e.nome)}</span>
          <span class="etapa-sub">${esc(sub)}</span>
        </button>
        ${aberto ? htmlMenuEtapa(e, v) : ''}
      </div>`
    })
    .join('')

  const ultimo = v.ultimo
  const etapaTxt = v.concluida ? 'Concluída' : v.atual ? nomeDaEtapa(v.atual) : 'Sem etapa'
  const linha = ultimo
    ? `${LOGO_CLAUDE}<span><b>${esc(etapaTxt)}</b>${v.bloqueada ? ' · <span class="bloq">bloqueada</span>' : ''} · ${ultimo.por === 'você' ? 'por você' : `atualizado pelo ${esc(ultimo.por)}`} ${esc(quando(ultimo.em))}: “${esc(ultimo.texto)}”</span>`
    : v.atual || v.concluida
      ? `<span><b>${esc(etapaTxt)}</b>${v.bloqueada ? ' · <span class="bloq">bloqueada</span>' : ''}</span>`
      : '<span>Nenhuma etapa marcada. Clique numa etapa, ou deixe o orquestrador marcar enquanto trabalha.</span>'
  const orq = a.chats.find((c) => c.nome === 'orquestrador' && estado.estadosChats[c.terminalId]?.vivo !== false)
  const botoes = ro
    ? ''
    : `${
        v.concluida
          ? ''
          : `<button class="btn peq" data-acao="mudarEtapa" data-op="${v.atual ? 'avancar' : 'etapa'}" data-etapa="${esc(v.atual ? '' : v.proxima ?? 'estudo')}" ${estado.ocupado.has('etapa') ? 'disabled' : ''}>${
              v.atual ? (v.proxima ? `Avançar para ${esc(nomeDaEtapa(v.proxima))}` : 'Concluir atividade') : `Começar ${esc(nomeDaEtapa(v.proxima ?? 'estudo'))}`
            }</button>`
      }
      <button class="btn peq com-logo" data-acao="bloquear" data-valor="${v.bloqueada ? '0' : '1'}"><span class="dot ${v.bloqueada ? 'done' : 'permission'}"></span>${v.bloqueada ? 'Desbloquear' : 'Marcar bloqueada'}</button>
      ${orq ? `<button class="btn peq com-logo" data-acao="ensinarEtapas" data-id="${esc(orq.id)}" ${estado.ocupado.has('ensinar') ? 'disabled' : ''} title="Chats abertos antes desta versão não sabem marcar as etapas nem vincular os projetos: manda as instruções para o orquestrador">${LOGO_CLAUDE}Ensinar comandos ao orquestrador</button>` : ''}`
  const aviso = estado.erroProgresso ? `<div class="erro-inline" role="alert">${esc(estado.erroProgresso)}</div>` : ''
  return `<section class="etapas" aria-label="Etapas da atividade">${aviso}
    <div class="linha-etapas">${etapas}</div>
    <div class="rodape-etapas"><span class="ultimo">${linha}</span><span class="botoes">${botoes}</span></div>
  </section>`
}

function htmlAbas(a) {
  const aba = (id, rotulo, conta) =>
    `<button role="tab" class="aba-sec ${estado.aba === id ? 'sel' : ''}" aria-selected="${estado.aba === id}" data-acao="aba" data-aba="${id}">${rotulo}${
      conta ? `<span class="conta">${conta}</span>` : ''
    }</button>`
  const nHist = estado.historico.nome === a.nome && estado.historico.itens.length ? estado.historico.itens.length : ''
  const nArq = estado.arquivos.nome === a.nome ? estado.arquivos.projetos.reduce((t, p) => t + (p.arquivos?.length ?? 0), 0) || '' : ''
  return `<div class="abas-sec" role="tablist" aria-label="Seções da atividade">${aba('projetos', 'Projetos', a.worktrees.length || '')}${aba('chats', 'Chats', a.chats.length || '')}${aba('historico', 'Histórico', nHist)}${aba('arquivos', 'Arquivos', nArq)}</div>`
}

// Itens do histórico: turnos das conversas + mudanças de etapa, do mais novo para o mais antigo.
function itensDoHistorico(a) {
  const turnos = estado.historico.nome === a.nome ? estado.historico.itens : []
  const eventos = (progressoDe(a.nome)?.eventos ?? []).map((e) => ({ ...e, evento: true }))
  const f = estado.historico.filtro
  const filtrados = turnos.filter((t) => f === 'todos' || t.projeto === f || (t.projetos ?? []).includes(f))
  return [...filtrados, ...(f === 'todos' || f === 'atividade' ? eventos : [])].sort((x, y) => String(y.em).localeCompare(String(x.em)))
}

function htmlEvento(e) {
  let txt
  if (e.tipo === 'etapa') {
    const de = e.de && e.de !== 'concluída' ? `<b>${esc(nomeDaEtapa(e.de))}</b> → ` : ''
    const para = e.para === 'concluída' ? '<b class="ok">atividade concluída</b>' : `<b class="azul">${esc(nomeDaEtapa(e.para))}</b>`
    txt = `Etapa ${de}${para}`
  } else if (e.tipo === 'pulo') txt = `Etapa <b>${esc(nomeDaEtapa(e.etapa))}</b> ${e.pulada ? 'pulada' : 'voltou a contar'}`
  else if (e.tipo === 'bloqueio') txt = e.bloqueada ? '<b class="bloq">Bloqueada</b>' : 'Desbloqueada'
  else if (e.tipo === 'nota') txt = 'Nota'
  else txt = 'Resumo'
  return `<li class="ev ${esc(e.tipo)}">
    <span class="hora">${esc(quando(e.em))}</span><span class="marca"></span>
    <span class="ev-txt">${txt} · ${e.por === 'você' ? 'por você' : `pelo ${esc(e.por)}`}${e.texto ? `: ${esc(e.texto)}` : ''}</span>
  </li>`
}

function htmlTurno(t, i) {
  const chave = `${t.sessionId}|${t.em}`
  const aberto = estado.historico.abertos.has(chave)
  const tags = (t.projeto === 'atividade' ? ['atividade', ...(t.projetos ?? [])] : [t.projeto]).map((p) => `<span class="tag ${p === 'atividade' ? 'neutra' : ''}">${esc(p)}</span>`).join('')
  const origem = t.origem === 'worktree' ? 'chat no worktree' : t.origem
  const nArq = t.arquivos?.length ?? 0
  const longo = t.pedido.length > 280 || t.resposta.length > 380
  return `<li class="turno">
    <span class="hora">${esc(quando(t.em))}</span><span class="marca"></span>
    <article class="cartao">
      <div class="cartao-cab">${tags}<span class="sub com-logo">${LOGO_CLAUDE}${esc(origem)}</span>
        <span class="sub fim" ${nArq ? `title="${esc(t.arquivos.join('\n'))}"` : ''}>${nArq ? `${nArq} arquivo${nArq === 1 ? '' : 's'} editado${nArq === 1 ? '' : 's'}` : ''}</span></div>
      <div class="par ${aberto ? '' : 'curto'}">
        <span class="rot">Você pediu</span><span class="txt-pedido">${esc(t.pedido)}</span>
        <span class="rot">Claude</span><span class="txt-resp">${t.resposta ? esc(t.resposta) : '<i class="sub">sem resposta em texto</i>'}</span>
      </div>
      ${longo ? `<button class="link" data-acao="expandirTurno" data-chave="${esc(chave)}">${aberto ? 'mostrar menos' : 'mostrar tudo'}</button>` : ''}
    </article>
  </li>`
}

function htmlHistorico(a) {
  const h = estado.historico
  const filtros = ['todos', ...new Set(a.worktrees.map((w) => w.projeto)), 'atividade']
    .map((f) => `<button class="filtro ${h.filtro === f ? 'sel' : ''}" aria-pressed="${h.filtro === f}" data-acao="filtroHistorico" data-filtro="${esc(f)}">${f === 'todos' ? 'Todos' : f === 'atividade' ? 'chats da atividade' : esc(f)}</button>`)
    .join('')
  const itens = itensDoHistorico(a)
  const corpo = h.erro
    ? `<div class="erro">${esc(h.erro)}</div>`
    : h.carregando && h.nome !== a.nome
      ? '<p class="sub">Lendo as conversas…</p>'
      : itens.length
        ? `<ol class="historico" aria-label="Histórico da atividade">${itens.map((t, i) => (t.evento ? htmlEvento(t) : htmlTurno(t, i))).join('')}</ol>`
        : '<p class="sub">Nada por aqui ainda. O histórico mostra as conversas com o Claude nos worktrees da atividade (na branch de cada um) e nos chats da atividade.</p>'
  return `<div class="filtros">${filtros}
      <span class="sub fim">das conversas do Claude nos worktrees e nos chats desta atividade</span>
      <button class="btn peq" data-acao="carregarHistorico" ${h.carregando ? 'disabled' : ''}>${h.carregando ? 'Lendo…' : 'Atualizar'}</button>
    </div>${corpo}`
}

const TIPO_ARQ = { modificado: ['M', 'mod'], novo: ['A', 'novo'], removido: ['D', 'rem'], renomeado: ['R', 'mod'] }

function htmlArquivos(a) {
  const ar = estado.arquivos
  if (!a.worktrees.length) return '<p class="sub">Vincule worktrees à atividade para ver os arquivos modificados.</p>'
  if (ar.nome !== a.nome) return '<p class="sub">Lendo os worktrees…</p>'
  const blocos = ar.projetos
    .map((p) => {
      const cab = `<div class="arq-cab"><span class="tag">${esc(p.projeto)}</span><span class="mono">${esc(p.branch ?? p.branchEsperada ?? '')}</span>`
      if (!p.ok) return `<div class="arq-proj">${cab}<span class="erro-inline">${esc(p.erro)}</span></div></div>`
      const lista = p.arquivos.filter((f) => !ar.soPendentes || !f.commitado)
      const pend = p.arquivos.filter((f) => !f.commitado).length
      const resumo = `${p.base ? `base ${esc(p.base)} · ` : ''}${p.commits} commit${p.commits === 1 ? '' : 's'} · ${p.arquivos.length} arquivo${p.arquivos.length === 1 ? '' : 's'}${pend ? ` · <span class="pend">${pend} não commitado${pend === 1 ? '' : 's'}</span>` : ''}`
      const linhas = lista
        .map((f) => {
          const [letra, cls] = TIPO_ARQ[f.tipo] ?? ['M', 'mod']
          const linhas = f.mais == null ? '<span class="sub">—</span>' : `<span class="mais">+${f.mais}</span> <span class="menos">−${f.menos}</span>`
          return `<tr>
            <th scope="row" class="mono">${esc(f.caminho)}${f.de ? `<div class="sub">de ${esc(f.de)}</div>` : ''}</th>
            <td><span class="tipo ${cls}"><b>${letra}</b>${esc(f.tipo)}</span></td>
            <td class="mono">${linhas}</td>
            <td>${f.commitado ? '<span class="sub">commitado</span>' : '<span class="pend">não commitado</span>'}</td>
            <td>${f.tipo === 'removido' ? '' : `<button class="btn peq" data-acao="abrirArquivo" data-id="${esc(p.workspaceId)}" data-caminho="${esc(p.path.replace(/\/$/, '') + '/' + f.caminho)}">Abrir</button>`}</td>
          </tr>`
        })
        .join('')
      return `<div class="arq-proj">${cab}<span class="sub">${resumo}</span></div>
        ${
          lista.length
            ? `<table class="t"><thead><tr><th scope="col" style="width: 50%">Arquivo</th><th scope="col" style="width: 15%">Mudança</th><th scope="col" style="width: 11%">Linhas</th><th scope="col" style="width: 14%">Situação</th><th scope="col" style="width: 10%"><span class="sr">Ações</span></th></tr></thead><tbody>${linhas}</tbody></table>`
            : `<p class="sub">${ar.soPendentes ? 'Nada pendente de commit.' : 'Nenhuma mudança em relação à base.'}</p>`
        }
      </div>`
    })
    .join('')
  return `<div class="filtros">
      <span class="sub">Comparado com a branch base de cada projeto, mais o que ainda não foi commitado.</span>
      <label class="fim chk"><input id="so-pendentes" type="checkbox" ${ar.soPendentes ? 'checked' : ''}>Só não commitados</label>
      <button class="btn peq" data-acao="carregarArquivos" ${ar.carregando ? 'disabled' : ''}>${ar.carregando ? 'Lendo…' : 'Atualizar'}</button>
    </div>${ar.erro ? `<div class="erro">${esc(ar.erro)}</div>` : ''}${blocos}`
}

async function carregarProgresso() {
  try {
    const r = await pedir('progresso.todos')
    if (!r?.porNome) return
    const assinatura = JSON.stringify(r.porNome)
    estado.progresso = { porNome: r.porNome, vazio: r.vazio }
    const tinhaErro = Boolean(estado.erroProgresso)
    estado.erroProgresso = ''
    if (assinatura !== estado.assinaturaProgresso || tinhaErro) {
      estado.assinaturaProgresso = assinatura
      render()
    }
  } catch (e) {
    const msg = `Não consegui ler as etapas: ${mensagemDeErro(e)}`
    if (msg !== estado.erroProgresso) {
      estado.erroProgresso = msg
      render()
    }
  }
}

let historicoAtual = 0
async function carregarHistorico() {
  const a = atividadeSelecionada()
  if (!a) return
  const meu = ++historicoAtual
  estado.historico.carregando = true
  if (estado.aba === 'historico') render()
  try {
    const { itens } = await pedir('historico', { atividade: a }, 60000)
    if (meu !== historicoAtual) return
    const mudou = estado.historico.nome !== a.nome || JSON.stringify(itens) !== JSON.stringify(estado.historico.itens)
    if (estado.historico.nome !== a.nome) estado.historico.abertos = new Set()
    Object.assign(estado.historico, { nome: a.nome, itens, erro: '', carregando: false })
    if (mudou || estado.aba === 'historico') render()
  } catch (e) {
    if (meu !== historicoAtual) return
    Object.assign(estado.historico, { erro: `Não consegui ler o histórico: ${mensagemDeErro(e)}`, carregando: false })
    render()
  }
}

let arquivosAtual = 0
async function carregarArquivos() {
  const a = atividadeSelecionada()
  if (!a) return
  const meu = ++arquivosAtual
  estado.arquivos.carregando = true
  if (estado.aba === 'arquivos') render()
  try {
    const { projetos } = await pedir(
      'arquivos',
      { worktrees: a.worktrees.map((w) => ({ workspaceId: w.workspaceId, projeto: w.projeto, path: w.path, branchEsperada: w.branch })) },
      60000
    )
    if (meu !== arquivosAtual) return
    Object.assign(estado.arquivos, { nome: a.nome, projetos, erro: '', carregando: false })
  } catch (e) {
    if (meu !== arquivosAtual) return
    Object.assign(estado.arquivos, { nome: a.nome, projetos: [], erro: `Não consegui ler os arquivos: ${mensagemDeErro(e)}`, carregando: false })
  }
  render()
}

function carregarAbaAtual() {
  if (estado.aba === 'historico') carregarHistorico()
  if (estado.aba === 'arquivos') carregarArquivos()
}

Object.assign(acoes, {
  aba({ aba }) {
    estado.aba = aba
    estado.menuEtapa = null
    render()
    carregarAbaAtual()
  },
  menuEtapa({ etapa }) {
    estado.menuEtapa = estado.menuEtapa === etapa ? null : etapa
    render()
    if (estado.menuEtapa) document.querySelector('.menu-etapa .item-menu')?.focus()
  },
  mudarEtapa({ op, etapa }) {
    const a = atividadeSelecionada()
    if (!a) return
    estado.menuEtapa = null
    acao('etapa', async () => {
      estado.progresso.porNome[a.nome] = await pedir('progresso.mudar', { nome: a.nome, mudanca: { op, etapa: etapa || undefined } })
      estado.assinaturaProgresso = JSON.stringify(estado.progresso.porNome)
    })
  },
  notaEtapa() {
    const a = atividadeSelecionada()
    const texto = document.getElementById('nota-etapa')?.value?.trim()
    if (!a || !texto) return
    estado.menuEtapa = null
    acao('etapa', async () => {
      estado.progresso.porNome[a.nome] = await pedir('progresso.mudar', { nome: a.nome, mudanca: { op: 'nota', texto } })
      estado.assinaturaProgresso = JSON.stringify(estado.progresso.porNome)
    })
  },
  bloquear({ valor }) {
    const a = atividadeSelecionada()
    if (!a) return
    acao('etapa', async () => {
      estado.progresso.porNome[a.nome] = await pedir('progresso.mudar', { nome: a.nome, mudanca: { op: 'bloquear', bloqueada: valor === '1' } })
      estado.assinaturaProgresso = JSON.stringify(estado.progresso.porNome)
    })
  },
  ensinarEtapas({ id }) {
    const a = atividadeSelecionada()
    const chat = a?.chats.find((c) => c.id === id)
    if (!chat) return
    acao('ensinar', () => pedir('chat.ensinarEtapas', { terminalId: chat.terminalId, nomeAtividade: a.nome, nomeChat: chat.nome }))
  },
  filtroHistorico({ filtro }) {
    estado.historico.filtro = filtro
    render()
  },
  expandirTurno({ chave }) {
    const s = estado.historico.abertos
    s.has(chave) ? s.delete(chave) : s.add(chave)
    render()
  },
  carregarHistorico() {
    carregarHistorico()
  },
  carregarArquivos() {
    carregarArquivos()
  },
  abrirArquivo({ id, caminho }) {
    acao(`arq:${caminho}`, () => pedir('arquivo.abrir', { workspaceId: id, path: caminho }))
  }
})

// Menu de etapa: fecha com Esc ou clicando fora; Enter na nota salva.
document.addEventListener('click', (ev) => {
  if (!estado.menuEtapa) return
  if (ev.target.closest?.('.menu-etapa, [data-acao="menuEtapa"]')) return
  estado.menuEtapa = null
  render()
})
app.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && estado.menuEtapa) {
    const id = estado.menuEtapa
    estado.menuEtapa = null
    render()
    document.querySelector(`[data-acao="menuEtapa"][data-etapa="${id}"]`)?.focus()
  }
  if (ev.key === 'Enter' && ev.target.id === 'nota-etapa') acoes.notaEtapa()
})
app.addEventListener('change', (ev) => {
  if (ev.target.id === 'so-pendentes') {
    estado.arquivos.soPendentes = ev.target.checked
    render()
  }
})

// Refaz um trecho guardando o que a pessoa digitou ou escolheu e o foco.
function trocar(el, html) {
  const foco = document.activeElement
  const idFoco = el.contains(foco) ? foco.id : ''
  const guardados = {}
  for (const campo of el.querySelectorAll('input[id], select[id]')) {
    // título e status só se guardam em edição: fora dela, vale o que está no arquivo
    if (['titulo', 'status', 'issue', 'loja'].includes(campo.id) && campo.id !== idFoco) continue
    guardados[campo.id] = campo.value
  }
  el.innerHTML = html
  for (const [id, valor] of Object.entries(guardados)) {
    const campo = document.getElementById(id)
    if (!campo || !el.contains(campo)) continue
    if (campo.tagName === 'SELECT' && ![...campo.options].some((o) => o.value === valor)) continue
    campo.value = valor
  }
  if (idFoco) document.getElementById(idFoco)?.focus()
}

function renderLista() {
  trocar(elLista, htmlLista())
}

// Com um <select> aberto ou um campo em edição no detalhe, redesenhar fecharia a lista ou
// tiraria o cursor do lugar: espera a pessoa sair do campo.
let detalheAdiado = false
const emEdicao = (el) => el.tagName === 'SELECT' || (el.tagName === 'INPUT' && el.type !== 'checkbox')
function render() {
  if (MODO === 'lista') {
    renderLista()
    // a escolha mudou (clique, atividade nova, removida, importada): o conteúdo acompanha
    if (estado.contextoCarregado || estado.secao === 'atividades') mostrarNoConteudo(selecaoAtual())
    return
  }
  app.classList.toggle('so-detalhe', estado.secao === 'config')
  app.classList.toggle('ver-detalhe', Boolean(estado.verDetalhe && (estado.secao === 'projetos' ? projetoSelecionado() : atividadeSelecionada())))
  renderLista()
  const foco = document.activeElement
  if (foco && elDetalhe.contains(foco) && emEdicao(foco)) {
    detalheAdiado = true
    return
  }
  detalheAdiado = false
  // a cópia do terminal é recriada: guarda onde a pessoa estava lendo
  const saida = document.getElementById('chat-saida')
  const pos = saida ? { top: saida.scrollTop, colado: saida.scrollHeight - saida.scrollTop - saida.clientHeight < 40 } : null
  trocar(elDetalhe, htmlDetalhe())
  assinaturaRespostas = ''
  const lugar = document.getElementById('chat-term')
  const ativo = chatAtivo()
  if (lugar && ativo) vistaTerminal.mostrar(lugar, ativo.terminalId)
  else vistaTerminal.esconder()
  atualizarTelaDoChat()
  const nova = document.getElementById('chat-saida')
  if (nova && pos) nova.scrollTop = pos.colado ? nova.scrollHeight : pos.top
}
elDetalhe.addEventListener('focusout', () => {
  if (!detalheAdiado) return
  // depois do change/click que tirou o foco, para não trocar o botão no meio do clique
  setTimeout(() => {
    if (!detalheAdiado) return
    const foco = document.activeElement
    if (foco && elDetalhe.contains(foco) && emEdicao(foco)) return
    render()
  }, 250)
})

// ---- início ----

async function iniciar() {
  const sessao = await ponte.documento({
    decode: (content) => {
      ultimoTextoRecebido = content.text
      return m.decodificar(content.text)
    },
    encode: (doc) => ({ kind: 'text', text: m.codificar(doc) })
  })
  estado.sessao = sessao
  estado.pasta = sessao.pasta
  verificarLocal()
  estado.readOnly = Boolean(sessao.readOnly)
  estado.doc = sessao.value
  salvo.base = ultimoTextoRecebido
  estado.selecionada = estado.doc.atividades[0]?.nome ?? null
  sessao.onReplace((doc) => {
    if (ehNossaGravacao(ultimoTextoRecebido)) {
      salvo.base = ultimoTextoRecebido
      return
    }
    salvo.base = ultimoTextoRecebido
    estado.doc = doc
    if (!atividadeSelecionada()) estado.selecionada = doc.atividades[0]?.nome ?? null
    render()
  })
  render()

  try {
    await carregarContexto()
  } catch (e) {
    estado.erro = `Não consegui falar com a extensão: ${mensagemDeErro(e)}`
    render()
  }
  buscarSugestoes()
  // a configuração diz se o Claude Code foi achado (aviso na lista) e se o comando pediu a tela
  carregarConfig()
  if (MODO !== 'conteudo') {
    carregarUso()
    ponte.on('uso.mudou', (u) => {
      estado.uso = u
      renderUso()
    })
    setInterval(renderUso, 30000) // contagem regressiva
  }
  if (MODO === 'conteudo') {
    // o que mostrar vem da lista (barra lateral), por meio da extensão
    ponte.on('ui.mostrar', aplicarSelecao)
    pedir('ui.selecao')
      .then(aplicarSelecao)
      .catch(() => {})
  }

  // Status dos agentes: evento quando a API oferece, e uma checagem a cada 15 s de reserva.
  // carregarContexto só redesenha quando algo mudou de fato.
  let pendente = null
  const recarregar = () => {
    clearTimeout(pendente)
    pendente = setTimeout(() => {
      carregarContexto().catch(() => {})
      atualizarEstadosDosChats()
    }, 400)
  }
  ponte.on('chat.estado', recarregar)
  ponte.on('config.mudou', () => {
    carregarConfig()
    estado.assinaturaContexto = ''
    carregarContexto(true).catch(() => {})
    buscarSugestoes()
  })
  setInterval(recarregar, 15000)

  // Chat aberto: cópia da tela a cada 1 s; bolinhas das abas a cada 5 s.
  if (MODO !== 'lista') setInterval(lerChat, 1000)
  setInterval(atualizarEstadosDosChats, 5000)

  // Etapas (a IA grava no disco enquanto trabalha): a cada 4 s; histórico aberto: a cada 30 s.
  carregarProgresso()
  setInterval(carregarProgresso, 4000)
  carregarDeploy()
  setInterval(carregarDeploy, 4000)
  setInterval(() => {
    if (estado.aba === 'historico' && !document.hidden) carregarHistorico()
  }, 30000)
  atualizarEstadosDosChats()
}

iniciar().catch((e) => {
  app.innerHTML = `<p class="erro">Falha ao abrir o arquivo: ${esc(mensagemDeErro(e))}</p>`
})

// ---- remover atividade (confirmação) ----
// Três saídas: cancelar; remover (só tira do arquivo); remover e excluir tudo (fecha os chats,
// exclui os worktrees que podem ser excluídos e apaga o andamento). O que fica e por quê aparece
// antes de confirmar; o worker decide isso (repositório principal, outra atividade, sem commit).

const elModal = document.createElement('div')
document.body.append(elModal)

function abrirRemocao() {
  const a = atividadeSelecionada()
  if (!a || somenteLeitura()) return
  estado.remocao = { nome: a.nome, fase: 'verificando', plano: null, erro: '', falhas: [], voltar: document.activeElement }
  renderRemocao()
  elModal.querySelector('[data-r="cancelar"]')?.focus()
  carregarPlanoDeRemocao()
}

async function carregarPlanoDeRemocao() {
  const r = estado.remocao
  const a = estado.doc.atividades.find((x) => x.nome === r?.nome)
  if (!r || !a) return
  const usadosEmOutras = estado.doc.atividades.filter((x) => x.nome !== a.nome).flatMap((x) => x.worktrees.map((w) => w.workspaceId))
  try {
    const { worktrees } = await pedir('atividade.planoExclusao', { worktrees: a.worktrees, usadosEmOutras }, 30000)
    if (estado.remocao !== r) return
    r.plano = worktrees
    r.fase = 'pronto'
  } catch (e) {
    if (estado.remocao !== r) return
    r.fase = 'pronto'
    r.plano = null
    r.erro = `Não consegui verificar os worktrees: ${mensagemDeErro(e)}. "Remover" continua disponível.`
  }
  renderRemocao()
}

function fecharRemocao() {
  const r = estado.remocao
  if (!r || r.fase === 'excluindo' || r.fase === 'conferindoPush') return
  estado.remocao = null
  elModal.innerHTML = ''
  if (r.voltar?.isConnected) r.voltar.focus()
}

function tirarAtividade(nome) {
  for (const c of estado.doc.atividades.find((x) => x.nome === nome)?.chats ?? []) delete estado.telas[c.id]
  delete estado.chatAtivo[nome]
  mudarDoc(m.remover(estado.doc, nome))
  if (estado.selecionada === nome) estado.selecionada = estado.doc.atividades[0]?.nome ?? null
  buscarSugestoes()
}

const acoesRemocao = {
  cancelar: fecharRemocao,
  remover() {
    const r = estado.remocao
    if (!r || ['excluindo', 'conferindoPush', 'confirmarPush'].includes(r.fase)) return
    estado.remocao = null
    elModal.innerHTML = ''
    tirarAtividade(r.nome)
  },
  // Antes de excluir, confere se algum worktree tem commits que nunca foram enviados (push).
  // Se tiver, abre a segunda confirmação com esses commits.
  async excluir() {
    const r = estado.remocao
    if (!r || r.fase !== 'pronto' || !r.plano) return
    const worktrees = r.plano.filter((w) => w.excluir)
    if (!worktrees.length) return executarExclusao()
    r.fase = 'conferindoPush'
    r.erro = ''
    renderRemocao()
    let semPush
    try {
      semPush = (await pedir('atividade.semPush', { worktrees }, 30000))?.worktrees ?? []
    } catch (e) {
      semPush = worktrees.map((w) => ({ nome: w.nome, branch: w.branch, erro: mensagemDeErro(e) }))
    }
    if (estado.remocao !== r) return
    if (!semPush.length) return executarExclusao()
    r.semPush = semPush
    r.fase = 'confirmarPush'
    renderRemocao('voltar')
  },
  voltar() {
    const r = estado.remocao
    if (r?.fase !== 'confirmarPush') return
    r.fase = 'pronto'
    r.semPush = null
    renderRemocao('excluir')
  },
  excluirMesmoAssim() {
    if (estado.remocao?.fase === 'confirmarPush') executarExclusao()
  }
}

async function executarExclusao() {
  const r = estado.remocao
  const a = estado.doc.atividades.find((x) => x.nome === r?.nome)
  if (!r || !a || !['pronto', 'conferindoPush', 'confirmarPush'].includes(r.fase) || !r.plano) return
  r.semPush = null
  r.fase = 'excluindo'
  r.erro = ''
  renderRemocao()
  const worktrees = r.plano.filter((w) => w.excluir)
  let res
  try {
    res = await pedir('atividade.excluirTudo', { nome: a.nome, terminalIds: a.chats.map((c) => c.terminalId), worktrees }, 300000)
  } catch (e) {
    r.fase = 'pronto'
    r.erro = `A exclusão falhou: ${mensagemDeErro(e)}`
    renderRemocao()
    return
  }
  if (estado.remocao !== r) return
  if (res.ok) {
    estado.remocao = null
    elModal.innerHTML = ''
    tirarAtividade(a.nome)
    return
  }
  // parte deu certo: tira do arquivo o que já foi fechado ou excluído e mostra o resto
  let doc = estado.doc
  for (const c of res.chats.filter((x) => x.ok)) {
    const chat = a.chats.find((x) => x.terminalId === c.terminalId)
    if (chat) {
      delete estado.telas[chat.id]
      doc = m.removerChat(doc, a.nome, chat.id)
    }
  }
  for (const w of res.worktrees.filter((x) => x.ok)) doc = m.desvincular(doc, a.nome, w.workspaceId)
  if (doc !== estado.doc) mudarDoc(doc)
  r.falhas = [
    ...res.chats.filter((x) => !x.ok).map((x) => `chat ${a.chats.find((c) => c.terminalId === x.terminalId)?.nome ?? x.terminalId}: ${x.erro}`),
    ...res.worktrees.filter((x) => !x.ok).map((x) => `worktree ${x.nome}: ${x.erro}`)
  ]
  r.fase = 'verificando'
  r.plano = null
  renderRemocao()
  carregarPlanoDeRemocao()
}

function htmlRemocao() {
  const r = estado.remocao
  const a = estado.doc.atividades.find((x) => x.nome === r.nome)
  const chats = a?.chats ?? []
  const ocupado = r.fase === 'excluindo' || r.fase === 'conferindoPush'
  const itens = []
  if (chats.length) itens.push(`<li>fecha ${chats.length === 1 ? 'o chat' : `os ${chats.length} chats`} <span class="mono">${chats.map((c) => esc(c.nome)).join(', ')}</span></li>`)
  if (r.fase === 'verificando') itens.push('<li class="sub">verificando os worktrees…</li>')
  for (const w of r.plano ?? []) {
    itens.push(
      w.excluir
        ? `<li>exclui o worktree <span class="mono">${esc(w.nome)}</span>${w.branch ? ` <span class="sub">(a branch ${esc(w.branch)} continua no git)</span>` : ''}</li>`
        : `<li class="fica">mantém <span class="mono">${esc(w.nome)}</span>: ${esc(w.motivo)}</li>`
    )
  }
  if (!a?.worktrees.length && r.fase !== 'verificando') itens.push('<li class="sub">a atividade não tem worktrees</li>')
  itens.push('<li>apaga o andamento (etapas e notas)</li>')
  const nadaParaExcluir = !chats.length && !(r.plano ?? []).some((w) => w.excluir)
  const podeExcluir = r.fase === 'pronto' && r.plano && !ocupado
  return `<div class="modal-fundo">
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-titulo" aria-describedby="modal-desc">
      <h2 id="modal-titulo">Remover a atividade <span class="mono">${esc(r.nome)}</span>?</h2>
      <p id="modal-desc"><strong>Remover</strong> só tira a atividade da lista: worktrees, chats e andamento continuam.</p>
      <p><strong>Remover e excluir tudo</strong> também:</p>
      <ul class="plano">${itens.join('')}</ul>
      ${r.falhas.length ? `<div class="erro" role="alert"><strong>Não deu para excluir tudo; a atividade continua.</strong><ul>${r.falhas.map((f) => `<li>${esc(f)}</li>`).join('')}</ul></div>` : ''}
      ${r.erro ? `<p class="erro" role="alert">${esc(r.erro)}</p>` : ''}
      <div class="modal-acoes">
        <button class="btn" data-r="cancelar" ${ocupado ? 'disabled' : ''}>Cancelar</button>
        <button class="btn perigo" data-r="remover" ${ocupado ? 'disabled' : ''}>Remover</button>
        <button class="btn perigo-pri" data-r="excluir" ${podeExcluir ? '' : 'disabled'} ${nadaParaExcluir && r.fase === 'pronto' ? 'title="Não há chats nem worktrees para excluir"' : ''}>${r.fase === 'excluindo' ? 'Excluindo…' : r.fase === 'conferindoPush' ? 'Conferindo push…' : 'Remover e excluir tudo'}</button>
      </div>
    </div>
  </div>${r.fase === 'confirmarPush' ? htmlSemPush(r) : ''}`
}

// Segunda confirmação: commits que não estão em nenhum remoto.
function htmlSemPush(r) {
  const blocos = r.semPush.map((w) => {
    const cab = `<p><span class="mono">${esc(w.nome)}</span>${w.branch ? ` <span class="sub">branch ${esc(w.branch)}${w.upstream ? ` · remoto ${esc(w.upstream)}` : ' · sem branch no remoto'}</span>` : ''}</p>`
    if (w.erro) return `<div class="bloco-push">${cab}<p class="sub">Não consegui conferir: ${esc(w.erro)}</p></div>`
    const lista = w.commits.map((c) => `<li><span class="mono">${esc(c.hash)}</span> ${esc(c.assunto)}</li>`).join('')
    const resto = w.total > w.commits.length ? `<li class="sub">e mais ${w.total - w.commits.length}</li>` : ''
    return `<div class="bloco-push">${cab}<p class="sub">${w.total} ${w.total === 1 ? 'commit sem push' : 'commits sem push'}:</p><ul class="commits">${lista}${resto}</ul></div>`
  })
  return `<div class="modal-fundo topo">
    <div class="modal" role="alertdialog" aria-modal="true" aria-labelledby="push-titulo" aria-describedby="push-desc">
      <h2 id="push-titulo">Há commits sem push</h2>
      <p id="push-desc">Estes commits só existem nesta máquina. Ao excluir o worktree, eles ficam apenas na branch local e deixam de aparecer na lista de worktrees. Se a branch for apagada depois, eles se perdem.</p>
      ${blocos.join('')}
      <div class="modal-acoes">
        <button class="btn" data-r="voltar">Voltar</button>
        <button class="btn perigo-pri" data-r="excluirMesmoAssim">Excluir mesmo assim</button>
      </div>
    </div>
  </div>`
}

function renderRemocao(focar = null) {
  if (!estado.remocao) return
  const foco = document.activeElement
  const qual = focar ?? (elModal.contains(foco) ? foco.dataset.r : null)
  elModal.innerHTML = htmlRemocao()
  const alvo = (qual && elModal.querySelector(`[data-r="${qual}"]:not([disabled])`)) || elModal.querySelector('button:not([disabled])')
  if (alvo && (qual || !elModal.contains(document.activeElement))) alvo.focus()
}

elModal.addEventListener('click', (ev) => {
  const el = ev.target.closest('[data-r]')
  if (el && !el.disabled) acoesRemocao[el.dataset.r]?.()
})
elModal.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape') {
    ev.stopPropagation()
    if (estado.remocao?.fase === 'confirmarPush') acoesRemocao.voltar()
    else fecharRemocao()
  }
  if (ev.key === 'Tab') {
    // o foco fica dentro da confirmação de cima
    const modais = elModal.querySelectorAll('.modal')
    const botoes = [...(modais[modais.length - 1]?.querySelectorAll('button:not([disabled])') ?? [])]
    if (!botoes.length) return ev.preventDefault()
    const i = botoes.indexOf(document.activeElement)
    const prox = ev.shiftKey ? (i <= 0 ? botoes.length - 1 : i - 1) : i === botoes.length - 1 ? 0 : i + 1
    botoes[prox].focus()
    ev.preventDefault()
  }
})

// ---- nova atividade ----
// Uma janela com nome, descrição e link da issue (cria na hora) e um campo para descrever o
// trabalho e deixar a IA criar: abre um Claude no workspace "atividades" que decide o que faltar e
// registra a atividade com bin/atividade.mjs. O pedido chega aqui por lerPedidosDaIA, a página cria
// a atividade e o chat vira o orquestrador dela.

const CHAVE_PEDIDOS = 'atividades.pedidosIA'
let pedidosIA = []
try {
  pedidosIA = JSON.parse(prefs.getItem(CHAVE_PEDIDOS) || '[]').filter((p) => p?.pedido && p?.terminalId)
} catch {}
function guardarPedidosIA(lista) {
  pedidosIA = lista
  try {
    prefs.setItem(CHAVE_PEDIDOS, JSON.stringify(lista))
  } catch {}
}

function htmlCriandoComIA() {
  return pedidosIA
    .map(
      (p) => `<div class="item criando">
        <span class="nome"><span class="nome-ia">criando com a IA <span class="ia trabalhando">${ICONE_TRABALHANDO}</span></span></span>
        <span class="resumo">${esc(p.descricao.length > 90 ? `${p.descricao.slice(0, 90)}…` : p.descricao)}</span>
        <span class="linha-botoes">
          <button class="btn peq" data-acao="verChatIA" data-pedido="${esc(p.pedido)}">Ver chat</button>
          <button class="btn peq" data-acao="esquecerChatIA" data-pedido="${esc(p.pedido)}" title="Para de esperar por esta atividade; o chat continua aberto">Descartar</button>
        </span>
      </div>`
    )
    .join('')
}

const elNova = document.createElement('div')
document.body.append(elNova)

function abrirNovaAtividade() {
  if (somenteLeitura()) return
  estado.nova = { erro: '', ocupado: false, voltar: document.activeElement }
  elNova.innerHTML = htmlNovaAtividade()
  elNova.querySelector('#na-nome')?.focus()
}

function fecharNovaAtividade() {
  const n = estado.nova
  if (!n || n.ocupado) return
  estado.nova = null
  elNova.innerHTML = ''
  if (n.voltar?.isConnected) n.voltar.focus()
}

function htmlNovaAtividade() {
  const n = estado.nova
  const dis = n.ocupado ? 'disabled' : ''
  return `<div class="modal-fundo">
    <div class="modal nova-atividade" role="dialog" aria-modal="true" aria-labelledby="na-titulo-janela">
      <h2 id="na-titulo-janela">Nova atividade</h2>
      <label class="campo">Nome<input id="na-nome" type="text" placeholder="loja-123" autocomplete="off" ${dis}></label>
      <label class="campo">Descrição<input id="na-titulo" type="text" placeholder="O que é esta atividade, em uma linha" ${dis}></label>
      <label class="campo">Link da issue<input id="na-issue" type="url" placeholder="https://git…/issues/123" ${dis}></label>
      <div class="separador"><span>ou deixe a IA criar</span></div>
      <label class="campo">Descreva o que você quer fazer
        <textarea id="na-ia" rows="4" placeholder="Ex.: implementar a issue https://git…/issues/1037, que pede paginação na busca do catálogo" ${dis}></textarea>
      </label>
      <p class="sub">Abre um chat do Claude que define o nome, a descrição e a issue que faltarem e cria a atividade. O que você preencher acima ele usa como está. Depois, o chat vira o orquestrador da atividade.</p>
      ${n.erro ? `<p class="erro" role="alert">${esc(n.erro)}</p>` : ''}
      <div class="modal-acoes">
        <button class="btn" data-n="cancelar" ${dis}>Cancelar</button>
        <button class="btn" data-n="criarComIA" ${dis}>${LOGO_CLAUDE} ${n.ocupado ? 'Abrindo o chat…' : 'Criar com a IA'}</button>
        <button class="btn pri" data-n="criar" ${dis}>Criar</button>
      </div>
    </div>
  </div>`
}

function camposDaNova() {
  const v = (id) => elNova.querySelector(`#${id}`)?.value.trim() ?? ''
  return { nome: v('na-nome'), titulo: v('na-titulo'), issue: v('na-issue'), descricao: v('na-ia') }
}

function erroNaNova(msg, foco, valores = camposDaNova()) {
  estado.nova.erro = msg
  elNova.innerHTML = htmlNovaAtividade()
  for (const [id, chave] of [['na-nome', 'nome'], ['na-titulo', 'titulo'], ['na-issue', 'issue'], ['na-ia', 'descricao']]) {
    const el = elNova.querySelector(`#${id}`)
    if (el) el.value = valores[chave]
  }
  elNova.querySelector(`#${foco}`)?.focus()
}

const acoesNova = {
  cancelar: fecharNovaAtividade,
  criar() {
    const c = camposDaNova()
    let novo
    try {
      if (!c.nome) throw Object.assign(new Error('Informe o nome, ou descreva o trabalho e use "Criar com a IA".'), { campo: 'na-nome' })
      novo = m.novaAtividade(estado.doc, c.nome, undefined, { titulo: c.titulo, issue: c.issue })
    } catch (e) {
      return erroNaNova(e.message, e.campo ?? (/issue/i.test(e.message) ? 'na-issue' : 'na-nome'))
    }
    estado.nova.ocupado = false
    fecharNovaAtividade()
    mudarDoc(novo)
    acoes.selecionar({ nome: c.nome })
  },
  async criarComIA() {
    const c = camposDaNova()
    if (!c.descricao) return erroNaNova('Descreva o que você quer fazer para a IA criar a atividade.', 'na-ia')
    try {
      if (c.nome && estado.doc.atividades.some((a) => a.nome.trim().toLowerCase() === c.nome.toLowerCase())) throw new Error(`A atividade ${c.nome} já existe.`)
      c.issue = m.validarIssue(c.issue)
    } catch (e) {
      return erroNaNova(e.message, /issue/i.test(e.message) ? 'na-issue' : 'na-nome')
    }
    const pedido = `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
    const valores = c
    estado.nova.ocupado = true
    for (const el of elNova.querySelectorAll('input, textarea, button')) el.disabled = true
    elNova.querySelector('[data-n="criarComIA"]').lastChild.textContent = ' Abrindo o chat…'
    try {
      const { terminalId, workspaceId, cwd, sessionId } = await pedir('chat.criarComIA', { pedido, ...valores }, 60000)
      guardarPedidosIA([...pedidosIA, { pedido, terminalId, workspaceId, cwd, sessionId, descricao: valores.descricao, criadoEm: new Date().toISOString() }])
      estado.nova.ocupado = false
      fecharNovaAtividade()
      renderLista()
      // até virar atividade, o chat não tem aba na página: aparece num terminal do VS Code
      await pedir('chat.terminalNativo', { terminalId, nome: 'nova atividade' }).catch(() => {})
    } catch (e) {
      estado.nova.ocupado = false
      erroNaNova(`Não consegui abrir o chat: ${mensagemDeErro(e)}`, 'na-ia', valores)
    }
  }
}

elNova.addEventListener('click', (ev) => {
  const el = ev.target.closest('[data-n]')
  if (el && !el.disabled) acoesNova[el.dataset.n]?.()
})
elNova.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape') {
    ev.stopPropagation()
    fecharNovaAtividade()
  }
  if (ev.key === 'Enter' && ev.target.tagName === 'INPUT') {
    ev.preventDefault()
    acoesNova.criar()
  }
  if (ev.key === 'Enter' && ev.target.id === 'na-ia' && (ev.ctrlKey || ev.metaKey)) {
    ev.preventDefault()
    acoesNova.criarComIA()
  }
  if (ev.key === 'Tab') {
    const focaveis = [...elNova.querySelectorAll('input:not([disabled]), textarea:not([disabled]), button:not([disabled])')]
    if (!focaveis.length) return ev.preventDefault()
    const i = focaveis.indexOf(document.activeElement)
    const prox = ev.shiftKey ? (i <= 0 ? focaveis.length - 1 : i - 1) : i === focaveis.length - 1 ? 0 : i + 1
    focaveis[prox].focus()
    ev.preventDefault()
  }
})

// Pedidos que a IA deixou: vira atividade aqui (só esta aba grava no arquivo).
let lendoPedidos = false
async function lerPedidosDaIA() {
  if (lendoPedidos || somenteLeitura() || !estado.sessao) return
  lendoPedidos = true
  try {
    const { pedidos } = (await pedir('pedidos.ler')) ?? {}
    for (const p of pedidos ?? []) {
      if (p.tipo === 'vincular') {
        if (await aplicarVinculo(p)) await pedir('pedidos.apagar', { arquivo: p.arquivo }).catch(() => {})
        continue
      }
      const meu = pedidosIA.find((x) => x.pedido === p.pedido)
      const chats = meu
        ? [{ id: `c${Date.now().toString(36)}`, nome: 'orquestrador', terminalId: meu.terminalId, workspaceId: meu.workspaceId, cwd: meu.cwd, sessionId: meu.sessionId ?? null, criadoEm: meu.criadoEm }]
        : []
      try {
        mudarDoc(m.novaAtividade(estado.doc, p.nome, undefined, { titulo: p.titulo, issue: p.issue, chats }))
        if (meu) {
          guardarPedidosIA(pedidosIA.filter((x) => x.pedido !== p.pedido))
          acoes.selecionar({ nome: p.nome })
        }
      } catch (e) {
        estado.erro = `A IA pediu a atividade ${p.nome}, mas não deu para criar: ${e.message}`
        render()
      }
      await pedir('pedidos.apagar', { arquivo: p.arquivo }).catch(() => {})
    }
  } catch {
  } finally {
    lendoPedidos = false
  }
}
if (MODO !== 'conteudo') setInterval(lerPedidosDaIA, 3000)

// Vincula o worktree pedido pela IA. Devolve true quando o pedido acabou (vinculado ou recusado);
// false para tentar de novo depois: um worktree recém-criado pode ainda não estar na lista.
async function aplicarVinculo(p) {
  const a = estado.doc.atividades.find((x) => x.nome.trim().toLowerCase() === p.atividade.trim().toLowerCase())
  if (!a) {
    // pode ser uma atividade que a IA acabou de pedir e ainda não foi criada
    if (Date.now() - Date.parse(p.em) < 60000) return false
    estado.erro = `A IA pediu para vincular ${p.path} à atividade ${p.atividade}, que não existe.`
    render()
    return true
  }
  let w = [...estado.workspaces.values()].find((x) => mesmoCaminho(x.path, p.path))
  if (!w) {
    w = (await pedir('ambiente.achar', { path: p.path }).catch(() => null))?.workspace ?? null
    if (w) {
      estado.workspaces.set(w.id, w)
      estado.assinaturaContexto = ''
    }
  }
  if (!w) {
    if (Date.now() - Date.parse(p.em) < 120000) return false
    estado.erro = `A IA pediu para vincular ${p.path} à atividade ${a.nome}, mas esse caminho não é um worktree de um repositório das pastas de projetos.`
    render()
    return true
  }
  if (!a.worktrees.some((x) => x.workspaceId === w.id)) mudarDoc(m.vincular(estado.doc, a.nome, worktreeDaLinha(w)))
  return true
}

// ---- deploy ----
// Na etapa deploy, um cartão oferece "Fazer deploy". A janela escolhe os projetos (pelas regras em
// projects/<projeto>/ da extensão), mostra a pré-checagem dos MRs e as opções, e abre o chat "deploy",
// que segue o deploy.md de cada projeto e marca os passos com bin/deploy.mjs. O andamento vem de
// <pasta das atividades>/.deploys/<atividade>.json, lido a cada 4 s.

const elDeploy = document.createElement('div')
document.body.append(elDeploy)

estado.deploy = { nome: null, dados: null, assinatura: '' }
estado.modalDeploy = null

const MARCA_PASSO = { feito: '✓', andamento: '◐', pulado: '–', falhou: '✗', pendente: '○' }
const ROTULO_PASSO = { feito: 'feito', andamento: 'em andamento', pulado: 'pulado', falhou: 'falhou', pendente: 'pendente' }

function horaCurta(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
}

async function carregarDeploy() {
  const a = atividadeSelecionada()
  if (!a) return
  try {
    const { deploy } = await pedir('deploy.estado', { nome: a.nome })
    if (a.nome !== estado.selecionada) return // resposta atrasada de outra atividade
    const assinatura = JSON.stringify([a.nome, deploy])
    if (assinatura === estado.deploy.assinatura) return
    estado.deploy = { nome: a.nome, dados: deploy, assinatura }
    // chat aberto pelo worker que não chegou ao arquivo (a página esperou demais ou o arquivo foi trocado)
    const atual = estado.doc.atividades.find((x) => x.nome === a.nome)
    if (deploy?.situacao === 'andamento' && deploy.terminalId && atual && !somenteLeitura() && !atual.chats.some((c) => c.terminalId === deploy.terminalId)) {
      const chat = { id: `c${Date.now().toString(36)}`, nome: deploy.chat || 'deploy', terminalId: deploy.terminalId, workspaceId: deploy.workspaceId, cwd: deploy.workspaceId, sessionId: null, criadoEm: deploy.iniciadoEm }
      mudarDoc(m.adicionarChat(estado.doc, a.nome, chat))
      return
    }
    render()
  } catch {}
}

const deployDaSelecionada = () => (estado.deploy.nome === estado.selecionada ? estado.deploy.dados : null)
const chatDoDeploy = (a, d) =>
  (d?.terminalId && a.chats.find((c) => c.terminalId === d.terminalId)) || (!d?.terminalId && d?.chat ? [...a.chats].reverse().find((c) => c.nome === d.chat) : null) || null

function htmlDeploy(a) {
  const d = deployDaSelecionada()
  const v = progressoDe(a.nome)
  const naEtapa = v?.atual === 'deploy' && !v?.concluida
  if (d?.situacao === 'andamento') return htmlAndamentoDeploy(a, d)
  const ultimo = d?.situacao === 'finalizado'
    ? `<p class="sub">Último deploy: finalizado ${esc(quando(d.fimEm))}${d.resumo ? ` · ${esc(d.resumo)}` : ''}</p>`
    : ''
  if (!naEtapa) return ultimo ? `<section class="deploy-cartao compacto">${ultimo}</section>` : ''
  const ro = somenteLeitura() ? 'disabled' : ''
  return `<section class="deploy-cartao" aria-labelledby="deploy-pronto">
    <div class="txt">
      <h2 id="deploy-pronto">Pronto para o deploy</h2>
      <p class="sub">O chat <b>deploy</b> segue as regras de cada projeto, guardadas na extensão em <span class="mono">projects/&lt;projeto&gt;/</span>, e marca cada passo aqui.</p>
      ${ultimo}
    </div>
    <button class="btn deploy-pri" data-acao="abrirDeploy" ${ro}>Fazer deploy</button>
  </section>`
}

function htmlAndamentoDeploy(a, d) {
  const chat = chatDoDeploy(a, d)
  // sem notícia do terminal, conta como vivo: oferecer outro deploy com o chat ainda agindo seria pior
  const terminal = d.terminalId ?? chat?.terminalId
  const vivo = Boolean(terminal) && estado.estadosChats[terminal]?.vivo !== false
  const projetos = d.projetos
    .map(
      (p) => `<div class="deploy-proj">
        ${d.projetos.length > 1 ? `<h3>${esc(p.nome)}</h3>` : ''}
        ${p.passos.length ? `<ol class="passos">${p.passos
          .map(
            (x) => `<li class="passo ${esc(x.situacao)}">
              <span class="marca" aria-hidden="true">${MARCA_PASSO[x.situacao] ?? '○'}</span>
              <span class="tit">${esc(x.n)}. ${esc(x.titulo)}<span class="vh"> (${esc(ROTULO_PASSO[x.situacao] ?? x.situacao)})</span>${x.detalhe ? `<span class="det">${esc(x.detalhe)}</span>` : ''}</span>
              <span class="hora">${esc(horaCurta(x.em))}</span>
            </li>`
          )
          .join('')}</ol>` : '<p class="sub">O deploy.md deste projeto não tem a seção "## Passos": o chat segue o texto, mas a página não tem passos para marcar.</p>'}
      </div>`
    )
    .join('')
  const registros = d.registros
    .slice(-6)
    .reverse()
    .map((r) => `<li><span class="sub">${esc(horaCurta(r.em))} · ${esc(r.por ?? '')}</span><span>${esc(r.texto)}</span></li>`)
    .join('')
  const pausar = estado.confirmarPausa
  return `<section class="deploy-andamento" aria-labelledby="deploy-tit">
    <div class="deploy-cab">
      <div>
        <h2 id="deploy-tit">Deploy em andamento</h2>
        <span class="sub">${esc(d.projetos.map((p) => p.nome).join(', '))} · iniciado ${esc(quando(d.iniciadoEm))}</span>
      </div>
      <div class="acoes">
        ${terminal ? `<button class="btn peq com-logo" data-acao="deployAbrirChat">${LOGO_CLAUDE}Abrir chat ${esc(chat?.nome ?? d.chat ?? 'deploy')}</button>` : ''}
        ${vivo ? `<button class="btn peq perigo" data-acao="deployPausar" ${estado.ocupado.has('deployPausar') ? 'disabled' : ''}>${pausar ? 'Confirmar pausa' : 'Pausar deploy'}</button>` : ''}
        ${!vivo ? `<button class="btn peq" data-acao="abrirDeploy" title="O chat do deploy foi encerrado: começa outro deploy, guardando este como anterior">Fazer deploy de novo</button>` : ''}
      </div>
    </div>
    ${!vivo ? '<p class="aviso-deploy">O chat deste deploy foi encerrado. Retome a conversa pela aba dele ou comece de novo.</p>' : ''}
    ${d.precisa ? `<div class="precisa" role="status"><b>Precisa de você</b><span>${esc(d.precisa.texto)}</span><span class="sub">${esc(quando(d.precisa.em))}</span></div>` : ''}
    <div class="deploy-corpo">
      <div class="deploy-passos">${projetos}</div>
      <div class="deploy-registros"><h3>Últimos registros</h3>${registros ? `<ul>${registros}</ul>` : '<p class="sub">Nada registrado ainda.</p>'}</div>
    </div>
  </section>`
}

Object.assign(acoes, {
  abrirDeploy() {
    abrirModalDeploy()
  },
  deployAbrirChat() {
    const a = atividadeSelecionada()
    const d = deployDaSelecionada()
    const chat = chatDoDeploy(a, d)
    if (!chat) {
      if (d?.terminalId) acao('chatNativo', () => pedir('chat.terminalNativo', { terminalId: d.terminalId, nome: d.chat ?? 'deploy' }))
      return
    }
    estado.aba = 'chats'
    acoes.chatSelecionar({ id: chat.id })
  },
  deployPausar() {
    const d = deployDaSelecionada()
    const terminalId = d?.terminalId ?? chatDoDeploy(atividadeSelecionada(), d)?.terminalId
    if (!terminalId) return
    if (!estado.confirmarPausa) {
      estado.confirmarPausa = true
      render()
      setTimeout(() => {
        if (!estado.confirmarPausa) return
        estado.confirmarPausa = false
        render()
      }, 5000)
      return
    }
    estado.confirmarPausa = false
    acao('deployPausar', () => pedir('deploy.pausar', { terminalId }))
  }
})

// ---- janela "Fazer deploy" ----

function abrirModalDeploy() {
  const a = atividadeSelecionada()
  if (!a || somenteLeitura()) return
  const anterior = deployDaSelecionada()
  estado.modalDeploy = {
    nome: a.nome,
    fase: 'carregando',
    projetos: [],
    semRegras: [],
    marcados: new Set(),
    mrs: {},
    opcoes: { ritmo: '', thread: true, previa: true, semEvidencia: false },
    observacoes: '',
    erro: '',
    avisos: [],
    forcar: anterior?.situacao === 'andamento',
    voltar: document.activeElement
  }
  renderModalDeploy('cancelar')
  carregarProjetosDoDeploy()
}

async function carregarProjetosDoDeploy() {
  const md = estado.modalDeploy
  const a = estado.doc.atividades.find((x) => x.nome === md?.nome)
  if (!md || !a) return
  try {
    const r = await pedir('deploy.projetos', { worktrees: a.worktrees })
    if (estado.modalDeploy !== md) return
    md.projetos = r.projetos
    md.semRegras = r.semRegras
    md.pastaProjetos = r.pastaProjetos
    md.marcados = new Set(r.projetos.filter((p) => p.naAtividade).map((p) => p.chave))
    md.fase = 'pronto'
    renderModalDeploy()
    const itens = r.projetos.filter((p) => p.naAtividade).flatMap((p) => p.worktrees.filter((w) => w.branch).map((w) => ({ chave: p.chave, branch: w.branch })))
    if (!itens.length) return
    for (const it of itens) md.mrs[`${it.chave}|${it.branch}`] = { carregando: true }
    renderModalDeploy()
    try {
      const { resultados } = await pedir('deploy.mrs', { itens }, 60000)
      for (const res of resultados) md.mrs[`${res.chave}|${res.branch}`] = res.erro ? { erro: res.erro } : { mrs: res.mrs }
    } catch (e) {
      for (const it of itens) md.mrs[`${it.chave}|${it.branch}`] = { erro: mensagemDeErro(e) }
    }
    if (estado.modalDeploy !== md) return
    renderModalDeploy()
  } catch (e) {
    if (estado.modalDeploy !== md) return
    md.fase = 'pronto'
    md.erro = `Não consegui ler as regras dos projetos: ${mensagemDeErro(e)}`
    renderModalDeploy()
  }
}

function fecharModalDeploy() {
  const md = estado.modalDeploy
  if (!md || md.fase === 'iniciando') return
  estado.modalDeploy = null
  elDeploy.innerHTML = ''
  if (md.voltar?.isConnected) md.voltar.focus()
}

function htmlChecagemMR(mr) {
  const itens = []
  const ok = (t) => `<span class="ok">✓ ${t}</span>`
  const ruim = (t) => `<span class="ruim">! ${t}</span>`
  itens.push(mr.pipeline === 'success' ? ok('pipeline verde') : ruim(mr.pipeline ? `pipeline ${esc(mr.pipeline)}` : 'sem pipeline'))
  if (mr.aprovacoes != null) itens.push(mr.aprovacoes > 0 ? ok(`${mr.aprovacoes} ${mr.aprovacoes === 1 ? 'aprovação' : 'aprovações'}`) : ruim('sem aprovação'))
  itens.push(mr.conflito ? ruim('com conflito') : ok('sem conflito'))
  if (mr.draft) itens.push(ruim('draft'))
  if (mr.podeMergear != null) itens.push(mr.podeMergear ? ok('você pode mergear') : ruim('você não pode mergear'))
  return `<div class="mr"><a href="#" data-d="abrirMR" data-url="${esc(mr.url)}">!${esc(mr.iid)}</a> <span class="sub">${esc(mr.titulo ?? '')}</span><div class="checks">${itens.join('')}</div></div>`
}

function htmlProjetoNoModal(md, p) {
  const marcado = md.marcados.has(p.chave)
  const mrs = p.worktrees
    .filter((w) => w.branch)
    .map((w) => {
      const r = md.mrs[`${p.chave}|${w.branch}`]
      const cab = `<span class="mono">${esc(w.branch)}</span>`
      if (!r) return `<div class="mrs">${cab}</div>`
      if (r.carregando) return `<div class="mrs">${cab} <span class="sub">consultando o GitLab…</span></div>`
      if (r.erro) return `<div class="mrs">${cab} <span class="sub">não consegui consultar o GitLab (${esc(r.erro)}); o chat confere no passo 1</span></div>`
      if (!r.mrs.length) return `<div class="mrs">${cab} <span class="sub">nenhum MR aberto desta branch</span></div>`
      return `<div class="mrs">${cab}${r.mrs.map(htmlChecagemMR).join('')}</div>`
    })
    .join('')
  const semWt = marcado && !p.worktrees.length ? '<p class="sub">Sem worktree deste projeto na atividade: diga os MRs nas observações.</p>' : ''
  return `<div class="proj-deploy ${marcado ? 'sel' : ''}">
    <label class="cab-proj"><input type="checkbox" data-d="marcar" data-chave="${esc(p.chave)}" ${marcado ? 'checked' : ''}>
      <b>${esc(p.nome)}</b><span class="sub">${p.passos} passos · projects/${esc(p.chave)}</span></label>
    ${marcado ? `${mrs}${semWt}` : ''}
  </div>`
}

function htmlModalDeploy() {
  const md = estado.modalDeploy
  const a = estado.doc.atividades.find((x) => x.nome === md.nome)
  const ocupado = md.fase === 'iniciando'
  const dis = ocupado ? 'disabled' : ''
  const naAtividade = md.projetos.filter((p) => p.naAtividade || md.marcados.has(p.chave))
  const outros = md.projetos.filter((p) => !naAtividade.includes(p))
  const corpo =
    md.fase === 'carregando'
      ? '<p class="sub">Lendo as regras dos projetos…</p>'
      : `${naAtividade.length ? naAtividade.map((p) => htmlProjetoNoModal(md, p)).join('') : '<p class="sub">Nenhum projeto da atividade tem regras de deploy. Escolha um abaixo, ou ensine o fluxo de um projeto.</p>'}
        ${
          outros.length
            ? `<div class="add-proj"><label class="campo">Adicionar projeto com regras<select id="dp-outro" ${dis}>${outros
                .map((p) => `<option value="${esc(p.chave)}">${esc(p.nome)}</option>`)
                .join('')}</select></label><button class="btn" data-d="adicionar" ${dis}>Adicionar</button></div>`
            : ''
        }
        ${md.semRegras
          .map(
            (s) => `<div class="proj-deploy sem">
              <div><b>${esc(s.projeto)}</b><span class="sub">ainda não tem regras de deploy em projects/</span></div>
              <button class="btn" data-d="ensinar" data-projeto="${esc(s.projeto)}" data-project-id="${esc(s.projectId ?? '')}" ${dis || (estado.ocupado.has(`ensinar:${s.projeto}`) ? 'disabled' : '')}>${LOGO_CLAUDE} Ensinar o fluxo deste projeto</button>
            </div>`
          )
          .join('')}`
  const o = md.opcoes
  return `<div class="modal-fundo">
    <div class="modal modal-deploy" role="dialog" aria-modal="true" aria-labelledby="dp-titulo" aria-describedby="dp-desc">
      <h2 id="dp-titulo">Fazer deploy · <span class="mono">${esc(md.nome)}</span></h2>
      <p id="dp-desc" class="sub">Projetos vindos dos worktrees vinculados. Cada um segue o fluxo da sua pasta em <span class="mono">projects/</span>.</p>
      ${md.forcar ? '<p class="aviso-deploy">Já há um deploy em andamento nesta atividade. Começar outro guarda o atual como anterior.</p>' : ''}
      <div class="projs">${corpo}</div>
      <div class="opcoes-deploy">
        <label class="campo">Ritmo dos jobs<input id="dp-ritmo" type="text" placeholder="padrão do projeto" value="${esc(o.ritmo)}" ${dis}></label>
        <label class="chk"><input type="checkbox" data-d="opcao" data-opcao="thread" ${o.thread ? 'checked' : ''} ${dis}>Updates na thread do aviso de deploy</label>
        <label class="chk"><input type="checkbox" data-d="opcao" data-opcao="previa" ${o.previa ? 'checked' : ''} ${dis}>Prévia antes do merge e de ações irreversíveis</label>
        <label class="chk"><input type="checkbox" data-d="opcao" data-opcao="semEvidencia" ${o.semEvidencia ? 'checked' : ''} ${dis}>Seguir sem evidência do dev</label>
      </div>
      <label class="campo">Observações para o chat<textarea id="dp-obs" rows="2" placeholder="Ex.: só o !579; filas todas juntas" ${dis}>${esc(md.observacoes)}</textarea></label>
      <p class="sub">Abre o chat <b>deploy</b> nesta atividade com o deploy.md e as lições de cada projeto e as escolhas acima. Ele marca cada passo na página.</p>
      ${md.avisos.map((t) => `<p class="sub" role="status">${esc(t)}</p>`).join('')}
      ${md.erro ? `<p class="erro" role="alert">${esc(md.erro)}</p>` : ''}
      <div class="modal-acoes">
        <button class="btn" data-d="cancelar" ${dis}>Cancelar</button>
        <button class="btn deploy-pri" data-d="iniciar" ${dis || (md.marcados.size && md.fase === 'pronto' ? '' : 'disabled')}>${ocupado ? 'Abrindo o chat…' : 'Iniciar deploy'}</button>
      </div>
    </div>
  </div>`
}

function renderModalDeploy(focar = null) {
  if (!estado.modalDeploy) return
  const foco = document.activeElement
  const chaveFoco = (el) => (el?.id ? `#${el.id}` : el?.dataset?.d ? `[data-d="${el.dataset.d}"]${el.dataset.chave ? `[data-chave="${el.dataset.chave}"]` : ''}${el.dataset.opcao ? `[data-opcao="${el.dataset.opcao}"]` : ''}` : null)
  const qual = focar ? `[data-d="${focar}"]` : elDeploy.contains(foco) ? chaveFoco(foco) : null
  const selecao = foco && elDeploy.contains(foco) && 'selectionStart' in foco && typeof foco.selectionStart === 'number' ? [foco.selectionStart, foco.selectionEnd] : null
  elDeploy.innerHTML = htmlModalDeploy()
  const alvo = (qual && elDeploy.querySelector(`${qual}:not([disabled])`)) || (!elDeploy.contains(document.activeElement) && elDeploy.querySelector('button:not([disabled])'))
  if (alvo) {
    alvo.focus()
    if (selecao && 'setSelectionRange' in alvo) {
      try {
        alvo.setSelectionRange(...selecao)
      } catch {}
    }
  }
}

const acoesDeploy = {
  cancelar: fecharModalDeploy,
  marcar(el) {
    const md = estado.modalDeploy
    if (el.checked) md.marcados.add(el.dataset.chave)
    else md.marcados.delete(el.dataset.chave)
    renderModalDeploy()
  },
  opcao(el) {
    estado.modalDeploy.opcoes[el.dataset.opcao] = el.checked
  },
  adicionar() {
    const md = estado.modalDeploy
    const chave = elDeploy.querySelector('#dp-outro')?.value
    if (chave) md.marcados.add(chave)
    renderModalDeploy()
  },
  abrirMR(el) {
    if (/^https?:\/\//.test(el.dataset.url)) acao('abrirMR', () => pedir('abrirExterno', { url: el.dataset.url }))
  },
  ensinar(el) {
    const { projeto, projectId } = el.dataset
    const nomeAtividade = estado.modalDeploy.nome
    const chave = `ensinar:${projeto}`
    if (estado.ocupado.has(chave)) return
    estado.ocupado.add(chave)
    renderModalDeploy()
    pedir('deploy.ensinar', { projeto, projectId }, 60000)
      .then(({ terminalId, workspaceId, cwd, sessionId }) => {
        const chat = { id: `c${Date.now().toString(36)}`, nome: `ensinar ${projeto}`, terminalId, workspaceId, cwd, sessionId: sessionId ?? null, criadoEm: new Date().toISOString() }
        mudarDoc(m.adicionarChat(estado.doc, nomeAtividade, chat))
        estado.modalDeploy?.avisos.push(`Abri o chat "ensinar ${projeto}" nesta atividade. Quando ele gravar as regras, abra esta janela de novo.`)
      })
      .catch((e) => {
        if (estado.modalDeploy) estado.modalDeploy.erro = `Não consegui abrir o chat para ensinar o ${projeto}: ${mensagemDeErro(e)}`
      })
      .finally(() => {
        estado.ocupado.delete(chave)
        renderModalDeploy()
      })
  },
  async iniciar() {
    const md = estado.modalDeploy
    const a = estado.doc.atividades.find((x) => x.nome === md.nome)
    if (!a || !md.marcados.size) return
    md.opcoes.ritmo = elDeploy.querySelector('#dp-ritmo')?.value.trim() ?? ''
    md.observacoes = elDeploy.querySelector('#dp-obs')?.value.trim() ?? ''
    const usados = new Set(a.chats.map((c) => c.nome))
    let nomeChat = 'deploy'
    for (let n = 2; usados.has(nomeChat); n++) nomeChat = `deploy ${n}`
    const mrs = {}
    for (const [k, r] of Object.entries(md.mrs)) {
      const chave = k.split('|')[0]
      if (md.marcados.has(chave) && r.mrs) mrs[chave] = [...(mrs[chave] ?? []), ...r.mrs.map((x) => ({ iid: x.iid, url: x.url, titulo: x.titulo }))]
    }
    md.fase = 'iniciando'
    md.erro = ''
    renderModalDeploy()
    try {
      const { terminalId, workspaceId, cwd, sessionId } = await pedir(
        'deploy.iniciar',
        { atividade: a, nomeChat, chaves: [...md.marcados], opcoes: md.opcoes, observacoes: md.observacoes, mrs, forcar: md.forcar },
        60000
      )
      const chat = { id: `c${Date.now().toString(36)}`, nome: nomeChat, terminalId, workspaceId, cwd, sessionId: sessionId ?? null, criadoEm: new Date().toISOString() }
      mudarDoc(m.adicionarChat(estado.doc, a.nome, chat))
      estado.chatAtivo[a.nome] = chat.id
      estado.aba = 'chats'
      md.fase = 'pronto'
      fecharModalDeploy()
      await Promise.all([carregarDeploy(), carregarProgresso()])
      render()
      lerChat()
    } catch (e) {
      md.fase = 'pronto'
      if (codigoDoErro(e) === 'deploy_em_andamento' || /deploy em andamento/.test(mensagemDeErro(e))) {
        md.forcar = true
        md.erro = 'Já há um deploy em andamento nesta atividade. Clique de novo em Iniciar deploy para começar outro; o atual fica guardado como anterior.'
      } else md.erro = `Não consegui iniciar o deploy: ${mensagemDeErro(e)}`
      renderModalDeploy('iniciar')
    }
  }
}

elDeploy.addEventListener('click', (ev) => {
  const el = ev.target.closest('[data-d]')
  if (!el || el.disabled) return
  if (el.tagName === 'A') ev.preventDefault()
  if (el.type === 'checkbox') return // tratado no change
  acoesDeploy[el.dataset.d]?.(el)
})
elDeploy.addEventListener('change', (ev) => {
  const el = ev.target.closest('input[type="checkbox"][data-d]')
  if (el) acoesDeploy[el.dataset.d]?.(el)
})
elDeploy.addEventListener('input', (ev) => {
  const md = estado.modalDeploy
  if (!md) return
  if (ev.target.id === 'dp-ritmo') md.opcoes.ritmo = ev.target.value
  if (ev.target.id === 'dp-obs') md.observacoes = ev.target.value
})
elDeploy.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape') {
    ev.stopPropagation()
    fecharModalDeploy()
  }
  if (ev.key === 'Tab') {
    const focaveis = [...elDeploy.querySelectorAll('input:not([disabled]), textarea:not([disabled]), select:not([disabled]), button:not([disabled]), a[href]')]
    if (!focaveis.length) return ev.preventDefault()
    const i = focaveis.indexOf(document.activeElement)
    const prox = ev.shiftKey ? (i <= 0 ? focaveis.length - 1 : i - 1) : i === focaveis.length - 1 ? 0 : i + 1
    focaveis[prox].focus()
    ev.preventDefault()
  }
})
