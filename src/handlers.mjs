// Pedidos da página (webview) e o que cada um faz. Sem vscode: o que depende da interface do VS Code
// (abrir arquivo, terminal, diálogos) chega em `ui`, então os testes usam um VS Code falso.

import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { arquivosDoWorktree, commitsSemPush, pendentesDoWorktree } from './arquivos.mjs'
import { basename, posix, win32 } from 'node:path'
import { criarWorktree, descobrir, mesmoCaminho, normalizar, removerWorktree, repositorioDaPasta } from './ambiente.mjs'
import { instrucoesDeEtapa, instrucoesDeVinculo, promptDeCriacao, promptDeEnsinar, promptDoChat, promptDoDeploy } from './chat.mjs'
import { argumentosDoClaude, resolverClaude } from './claude.mjs'
import { PULAR_PERMISSOES, dividirArgumentos, lerConfiguracao, testarClaude, validarConfig } from './configuracao.mjs'
import * as dados from './dados.mjs'
import { lerUso, prepararSettings } from './uso.mjs'
import * as deploys from './deploy.mjs'
import { excluirTudo, planoDeExclusao } from './exclusao.mjs'
import { mrsDaBranch } from './gitlab.mjs'
import { historicoDaAtividade } from './historico.mjs'
import { sugerirWorktrees } from './match.mjs'
import { apagarPedido, lerPedidos } from './pedidos.mjs'
import * as progresso from './progresso.mjs'
import { PASTA_PROJETOS, casarProjeto, idDoRemoto, listarRegras } from './regras.mjs'

const bin = (nome) => normalizar(fileURLToPath(new URL(`../bin/${nome}`, import.meta.url)))
export const BIN_ETAPA = bin('etapa.mjs')
export const BIN_ATIVIDADE = bin('atividade.mjs')
export const BIN_DEPLOY = bin('deploy.mjs')
export const BIN_STATUSLINE = bin('statusline.mjs')

export const aspas = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`
// Como os chats rodam os comandos de bin/ (no Bash do Claude Code, que é bash também no Windows).
// Com Node.js no PATH: "node". Sem ele (comum no Linux e em quem instalou o Claude Code nativo):
// o próprio executável do VS Code, que roda como Node com ELECTRON_RUN_AS_NODE=1.
export function acharNode({ env = process.env, plataforma = process.platform, existe = existsSync, execPath = process.execPath, versions = process.versions } = {}) {
  const exts = plataforma === 'win32' ? ['.exe', '.cmd'] : ['']
  const juntar = plataforma === 'win32' ? win32.join : posix.join
  const noPath = String(env.PATH ?? env.Path ?? '')
    .split(plataforma === 'win32' ? ';' : ':')
    .filter(Boolean)
    .some((d) => exts.some((e) => existe(juntar(d, 'node' + e))))
  if (noPath || !versions.electron) return 'node'
  return `ELECTRON_RUN_AS_NODE=1 ${aspas(execPath.replace(/\\/g, '/'))}`
}
const NODE = acharNode()

export const comandoEtapa = (pasta, nomeChat, nomeAtividade) => `${NODE} ${aspas(BIN_ETAPA)} --pasta ${aspas(pasta)} --por ${aspas(nomeChat)} ${aspas(nomeAtividade)}`
export const comandoVincular = (pasta, nomeAtividade) => `${NODE} ${aspas(BIN_ATIVIDADE)} --pasta ${aspas(pasta)} vincular --atividade ${aspas(nomeAtividade)} --path`

// As respostas vão para a página por postMessage: só JSON puro (sem undefined, sem classes).
const json = (v) => JSON.parse(JSON.stringify(v ?? null))

// Situação do worktree para a página, pelo chat que roda nele (blocked = esperando você).
const SITUACAO = { blocked: 'permission', working: 'working', done: 'done' }

/**
 * @param {{
 *   config: () => { pasta: string, projetos: string[], raizes: string[], pastaWorktrees: string, comandoClaude: string, argumentosClaude: string[], links: Record<string, string> },
 *   terminais: import('./terminais.mjs').Terminais,
 *   ui: Record<string, Function>,
 *   pastaProjetos?: string,
 *   log?: (s: string) => void
 * }} deps
 */
export function criarHandlers({ config, terminais, ui, pastaProjetos = normalizar(PASTA_PROJETOS), log = () => {} }) {
  const pasta = () => normalizar(config().pasta)

  // ---- ambiente (git) ----
  let cache = null
  async function ambiente({ fresco = false } = {}) {
    if (!fresco && cache && Date.now() - cache.em < 3000) return cache.valor
    const c = config()
    const valor = await descobrir({ raizes: c.raizes, extras: c.projetos ?? [] })
    cache = { em: Date.now(), valor }
    return valor
  }
  const esquecerAmbiente = () => (cache = null)

  function comStatus(w) {
    const sessoes = terminais.noCaminho(w.path, mesmoCaminho)
    let state = 'inactive'
    if (sessoes.length) {
      const estados = sessoes.map((s) => s.estado)
      state = estados.includes('blocked') ? 'permission' : estados.includes('working') ? 'working' : estados.includes('done') ? 'done' : 'active'
    }
    return { ...w, status: { state, unread: false } }
  }

  // ---- abrir o Claude num pty ----
  function abrirClaude({ nome, cwd, prompt = null, sessionId = randomUUID(), retomar = false, pastas = [] }) {
    const c = config()
    const r = resolverClaude(c.comandoClaude)
    const outras = pastas.filter((p) => p && !mesmoCaminho(p, cwd))
    // statusline nossa (só nestes chats): grava o uso do plano e repassa para a statusline da pessoa
    let settings = []
    try {
      settings = ['--settings', prepararSettings(pasta(), `${NODE} ${aspas(BIN_STATUSLINE)} --pasta ${aspas(pasta())}`)]
    } catch (e) {
      log(`statusline: ${e.message}`)
    }
    const args = argumentosDoClaude({ prompt: r.promptComoArgumento ? prompt : null, sessionId, retomar, pastas: outras, extras: [...settings, ...c.argumentosClaude] })
    const { id } = terminais.abrir({
      nome,
      cwd,
      arquivo: r.arquivo,
      args: [...r.prefixo, ...args],
      textoDepois: !r.promptComoArgumento && prompt ? prompt.replace(/\n+/g, ' ') : null,
      meta: { sessionId }
    })
    log(`chat ${nome} aberto em ${cwd} (${id})`)
    return { terminalId: id, workspaceId: cwd, cwd, sessionId }
  }

  const pastasDaAtividade = (a) => (a?.worktrees ?? []).map((w) => w.path).filter(Boolean)

  // ---- deploy: de qual projeto é cada worktree ----
  const remotos = new Map()
  function comRepositorio(w) {
    if (String(w.projectId ?? '').startsWith('git:') || !w.path) return w
    if (!remotos.has(w.path)) {
      let id = null
      try {
        id = idDoRemoto(execFileSync('git', ['-C', w.path, 'remote', 'get-url', 'origin'], { encoding: 'utf8', timeout: 3000, windowsHide: true }))
      } catch {}
      remotos.set(w.path, id)
    }
    return remotos.get(w.path) ? { ...w, projectId: remotos.get(w.path) } : w
  }

  const h = {
    // ---- arquivo de atividades ----
    'doc.ler': () => {
      const p = pasta()
      return { texto: dados.lerTexto(p), pasta: p, arquivo: normalizar(dados.caminhoDoArquivo(p)) }
    },
    salvarArquivo: ({ texto, conhecidos }) => {
      const r = dados.salvarSeConhecido(pasta(), texto, conhecidos)
      ui.gravou?.(texto)
      return r
    },
    'dados.exportar': async () => {
      const conteudo = JSON.stringify(dados.exportar(pasta()), null, 2) + '\n'
      const caminho = await ui.salvarComo(conteudo)
      return { caminho: caminho ?? null }
    },
    'dados.importar': async () => {
      const r = await ui.importar((texto) => dados.lerImportacao(texto))
      if (!r) return { cancelado: true }
      const res = dados.importar(pasta(), r.importacao, r.modo)
      ui.gravou?.(res.texto)
      ui.emitir('doc.externo', { texto: res.texto })
      return { entraram: res.entraram, ignoradas: res.ignoradas }
    },

    // ---- ambiente ----
    contexto: async ({ fresco = false } = {}) => {
      const { projetos, workspaces } = await ambiente({ fresco })
      const c = config()
      const escolhidos = (c.projetos ?? []).map(normalizar)
      return json({
        projetos: projetos.map((p) => ({ ...p, escolhido: escolhidos.some((e) => mesmoCaminho(e, p.path)) })),
        // projetos escolhidos cuja pasta sumiu (ou deixou de ser git): a página mostra para a pessoa remover
        perdidos: escolhidos.filter((e) => !projetos.some((p) => mesmoCaminho(p.path, e))),
        workspaces: workspaces.map(comStatus),
        links: c.links,
        raizes: c.raizes,
        pasta: pasta()
      })
    },
    sugestoes: async ({ nome, excluir }) => {
      const { workspaces } = await ambiente()
      return json({ sugestoes: sugerirWorktrees({ nome, workspaces, excluir }) })
    },
    // ---- tela de configuração ----
    // uso do plano (sessão e semana), gravado pela statusline dos chats
    'uso.ler': () => lerUso(pasta()),
    'config.ler': () => lerConfiguracao(ui.lerConfig, { pastaPadrao: dados.pastaPadrao() }),
    // { chave, valor }; argumentos chegam como texto + a caixa "pular permissões"
    'config.gravar': async ({ chave, valor }) => {
      let k = chave
      let v = valor
      if (chave === 'argumentos') {
        k = 'claude.argumentos'
        v = [...(valor.pularPermissoes ? [PULAR_PERMISSOES] : []), ...dividirArgumentos(valor.texto).filter((a) => a !== PULAR_PERMISSOES)]
      }
      await ui.gravarConfig(k, validarConfig(k, v))
      esquecerAmbiente()
      return lerConfiguracao(ui.lerConfig, { pastaPadrao: dados.pastaPadrao() })
    },
    'config.testarClaude': ({ comando }) => testarClaude(String(comando ?? '').trim() || 'claude'),
    // diálogo do sistema para achar o executável ou uma pasta
    'config.procurar': ({ tipo = 'pasta', titulo }) => ui.procurar({ tipo, titulo }),

    // ---- projetos escolhidos pela pessoa (configuração atividades.projetos) ----
    'projetos.adicionar': async () => {
      const escolhida = await ui.escolherPastaDoProjeto()
      if (!escolhida) return { cancelado: true }
      const repo = await repositorioDaPasta(escolhida)
      const atuais = (config().projetos ?? []).map(normalizar)
      const jaTinha = atuais.some((p) => mesmoCaminho(p, repo))
      if (!jaTinha) await ui.gravarProjetos([...atuais, repo])
      esquecerAmbiente()
      return { path: repo, nome: basename(repo), jaTinha, deSubpasta: !mesmoCaminho(repo, normalizar(escolhida)) }
    },
    'projetos.remover': async ({ path }) => {
      const atuais = (config().projetos ?? []).map(normalizar)
      await ui.gravarProjetos(atuais.filter((p) => !mesmoCaminho(p, path)))
      esquecerAmbiente()
      return { ok: true }
    },
    'ambiente.escolherPastas': async () => {
      const escolhidas = await ui.escolherPastas()
      esquecerAmbiente()
      return { raizes: escolhidas ?? config().raizes }
    },
    criar: async ({ projectId, nome }) => {
      const destino = await criarWorktree({ repo: projectId, nome, pastaWorktrees: config().pastaWorktrees })
      const { workspaces } = await ambiente({ fresco: true })
      const linha = workspaces.find((w) => mesmoCaminho(w.path, destino))
      return json({ workspace: comStatus(linha ?? { id: destino, kind: 'worktree', name: nome, projectId, path: destino, branch: nome }) })
    },
    // um worktree que a IA pediu para vincular: está no ambiente? (se não, recarrega antes de dizer que não)
    'ambiente.achar': async ({ path }) => {
      let { workspaces } = await ambiente()
      let w = workspaces.find((x) => mesmoCaminho(x.path, path))
      if (!w) {
        ;({ workspaces } = await ambiente({ fresco: true }))
        w = workspaces.find((x) => mesmoCaminho(x.path, path))
      }
      return json({ workspace: w ? comStatus(w) : null })
    },

    // ---- abrir coisas no VS Code ----
    'arquivo.abrir': async ({ path }) => (await ui.abrirArquivo(path), { ok: true }),
    terminal: async ({ workspaceId }) => (await ui.abrirTerminal(workspaceId), { ok: true }),
    'pasta.abrir': async ({ path, novaJanela = true }) => (await ui.abrirPasta(path, novaJanela), { ok: true }),
    abrirExterno: async ({ url }) => {
      if (!/^https?:\/\//i.test(String(url))) throw new Error('só links http(s)')
      await ui.abrirExterno(url)
      return { ok: true }
    },

    // ---- andamento, histórico e arquivos ----
    'progresso.todos': () => {
      const porNome = {}
      const visao = (p) => ({
        atual: p.atual,
        concluida: p.concluida,
        bloqueada: p.bloqueada,
        rotulo: progresso.rotulo(p),
        etapas: progresso.situacoes(p),
        proxima: progresso.proximaEtapa(p),
        ultimo: progresso.ultimoResumo(p),
        eventos: p.eventos.slice(-100)
      })
      for (const [nome, p] of Object.entries(progresso.lerTodos(pasta()))) porNome[nome] = visao(p)
      return json({ etapas: progresso.ETAPAS, vazio: visao(progresso.vazio()), porNome })
    },
    'progresso.mudar': ({ nome, mudanca }) => {
      const p = progresso.mudar(pasta(), nome, { ...mudanca, por: 'você' })
      return json({
        atual: p.atual,
        concluida: p.concluida,
        bloqueada: p.bloqueada,
        rotulo: progresso.rotulo(p),
        etapas: progresso.situacoes(p),
        proxima: progresso.proximaEtapa(p),
        ultimo: progresso.ultimoResumo(p),
        eventos: p.eventos.slice(-100)
      })
    },
    historico: ({ atividade }) => json({ itens: historicoDaAtividade({ atividade, pastaAtividades: pasta() }).slice(0, 200) }),
    arquivos: async ({ worktrees }) => {
      const projetos = await Promise.all(
        worktrees.map(async (w) => {
          try {
            return { ...w, ok: true, ...(await arquivosDoWorktree(w.path)) }
          } catch (e) {
            return { ...w, ok: false, erro: String(e?.message ?? e).split('\n')[0] }
          }
        })
      )
      return json({ projetos })
    },

    // ---- chats ----
    'chat.criar': ({ atividade, nomeChat, cwd = null }) => {
      const p = pasta()
      const prompt = promptDoChat({ atividade, nomeChat, comandoEtapa: comandoEtapa(p, nomeChat, atividade.nome), comandoVincular: comandoVincular(p, atividade.nome) })
      return abrirClaude({ nome: nomeChat, cwd: cwd ? normalizar(cwd) : p, prompt, pastas: [p, ...pastasDaAtividade(atividade)] })
    },
    'chat.retomar': ({ workspaceId, cwd, sessionId, nome = 'chat', atividade = null }) => {
      if (!sessionId) throw new Error('este chat não tem sessão para retomar')
      const dir = normalizar(cwd || workspaceId || pasta())
      return abrirClaude({ nome, cwd: dir, sessionId, retomar: true, pastas: [pasta(), ...pastasDaAtividade(atividade)] })
    },
    'chat.ler': ({ terminalId }) => json(terminais.ler(terminalId)),
    'chat.estados': ({ terminalIds = [] }) => {
      const estados = {}
      for (const id of terminalIds) estados[id] = terminais.estado(id)
      return json({ estados })
    },
    'chat.enviar': ({ terminalId, text, enter }) => (terminais.enviarTexto(terminalId, text, Boolean(enter)), { ok: true }),
    'chat.fechar': ({ terminalId }) => (terminais.fechar(terminalId), ui.fecharEspelho?.(terminalId), { ok: true }),
    'chat.terminalNativo': ({ terminalId, nome }) => {
      if (!terminais.vivo(terminalId)) throw new Error('o terminal deste chat já fechou: retome a conversa primeiro')
      ui.espelhar(terminalId, nome)
      return { ok: true }
    },
    'chat.ensinarEtapas': ({ terminalId, nomeAtividade, nomeChat }) => {
      const p = pasta()
      const texto = `A partir de agora, siga estas regras. ${instrucoesDeVinculo(comandoVincular(p, nomeAtividade))}\n${instrucoesDeEtapa(comandoEtapa(p, nomeChat, nomeAtividade))}\nConfirme em uma linha, vincule agora os worktrees em que você já trabalhou nesta atividade e marque a etapa em que estamos.`
      // numa linha só: uma quebra de linha no terminal enviaria a mensagem pela metade
      terminais.enviarTexto(terminalId, texto.replace(/\n+/g, ' '), true)
      return { ok: true }
    },
    'chat.criarComIA': ({ pedido, descricao, nome, titulo, issue }) => {
      if (!String(descricao ?? '').trim()) throw new Error('Descreva o que você quer fazer.')
      const p = pasta()
      const comandoCriar = `${NODE} ${aspas(BIN_ATIVIDADE)} --pasta ${aspas(p)} --pedido ${aspas(pedido)} criar`
      const prompt = promptDeCriacao({ descricao, nome, titulo, issue, comandoCriar, comandoEtapa: comandoEtapa(p, 'orquestrador', 'NOME'), comandoVincular: comandoVincular(p, 'NOME') })
      return abrirClaude({ nome: 'orquestrador', cwd: p, prompt, pastas: [] })
    },

    // ---- terminal de verdade na página (xterm) ----
    'pty.anexar': ({ terminalId }) => {
      ui.anexar(terminalId)
      return { tela: terminais.serializar(terminalId), tamanho: terminais.tamanho(terminalId), vivo: terminais.vivo(terminalId) }
    },
    'pty.desanexar': ({ terminalId }) => (ui.desanexar(terminalId), { ok: true }),
    'pty.escrever': ({ terminalId, dados: d }) => (terminais.escrever(terminalId, String(d ?? '')), { ok: true }),
    'pty.redimensionar': ({ terminalId, cols, rows }) => (terminais.redimensionar(terminalId, Number(cols), Number(rows)), { ok: true }),

    // ---- pedidos dos chats ----
    'pedidos.ler': () => json({ pedidos: lerPedidos(pasta()) }),
    'pedidos.apagar': ({ arquivo }) => (apagarPedido(pasta(), arquivo), { ok: true }),

    // ---- remover atividade ----
    'atividade.planoExclusao': async ({ worktrees, usadosEmOutras }) => {
      const { workspaces } = await ambiente({ fresco: true })
      return json({ worktrees: await planoDeExclusao({ worktrees, usadosEmOutras, lista: workspaces, pendentes: pendentesDoWorktree, mesmo: mesmoCaminho }) })
    },
    'atividade.semPush': async ({ worktrees }) => {
      const itens = await Promise.all(
        worktrees.map(async (w) => {
          try {
            return { workspaceId: w.workspaceId, nome: w.nome, branch: w.branch, ...(await commitsSemPush(w.path)) }
          } catch (e) {
            return { workspaceId: w.workspaceId, nome: w.nome, branch: w.branch, erro: String(e?.message ?? e) }
          }
        })
      )
      return json({ worktrees: itens.filter((w) => w.erro || w.total > 0) })
    },
    'atividade.excluirTudo': async ({ nome, terminalIds, worktrees }) => {
      const r = await excluirTudo({
        terminalIds,
        worktrees,
        fecharTerminal: (id) => {
          terminais.fechar(id)
          ui.fecharEspelho?.(id)
        },
        fecharNoCaminho: (path) => terminais.noCaminho(path, mesmoCaminho).forEach((s) => terminais.fechar(s.id)),
        remover: removerWorktree
      })
      esquecerAmbiente()
      if (r.ok) rmSync(progresso.caminhoDoProgresso(pasta(), nome), { force: true })
      log(`excluirTudo ${nome}: ${JSON.stringify(r)}`)
      return json(r)
    },

    // ---- deploy (regras em projects/<projeto>/) ----
    'deploy.projetos': ({ worktrees = [] }) => {
      worktrees = worktrees.map(comRepositorio)
      const regras = listarRegras(pastaProjetos)
      const porChave = new Map()
      const semRegras = []
      for (const w of worktrees) {
        const r = casarProjeto(regras, { projectId: w.projectId, projeto: w.projeto })
        if (r) porChave.set(r.chave, [...(porChave.get(r.chave) ?? []), { workspaceId: w.workspaceId, path: w.path, branch: w.branch, nome: w.nome }])
        else if (!semRegras.some((s) => s.projeto === w.projeto)) semRegras.push({ projeto: w.projeto, projectId: w.projectId ?? null })
      }
      return json({
        pastaProjetos,
        projetos: regras.map((r) => ({ chave: r.chave, nome: r.nome, repositorio: r.repositorios[0] ?? null, passos: r.passos.length, naAtividade: porChave.has(r.chave), worktrees: porChave.get(r.chave) ?? [] })),
        semRegras
      })
    },
    'deploy.mrs': async ({ itens = [] }) => {
      const regras = listarRegras(pastaProjetos)
      const resultados = await Promise.all(
        itens.map(async ({ chave, branch }) => {
          const r = regras.find((x) => x.chave === chave)
          const projeto = r?.gitlabId ? String(r.gitlabId) : r?.repositorios[0]
          if (!projeto || !branch) return { chave, branch, mrs: [] }
          try {
            return { chave, branch, mrs: await mrsDaBranch({ host: r.host, repositorio: projeto, branch }) }
          } catch (e) {
            return { chave, branch, erro: String(e?.message ?? e) }
          }
        })
      )
      return json({ resultados })
    },
    'deploy.estado': ({ nome }) => json({ deploy: deploys.lerDeploy(pasta(), nome) }),
    'deploy.iniciar': ({ atividade, nomeChat = 'deploy', chaves = [], opcoes = {}, observacoes = '', mrs = {}, forcar = false }) => {
      const p = pasta()
      const regras = listarRegras(pastaProjetos).filter((r) => chaves.includes(r.chave))
      if (regras.length === 0) throw new Error('Escolha pelo menos um projeto com regras de deploy.')
      const anterior = deploys.lerDeploy(p, atividade.nome)
      if (anterior?.situacao === 'andamento' && !forcar) throw Object.assign(new Error('Já há um deploy em andamento nesta atividade.'), { code: 'deploy_em_andamento' })
      const worktrees = (atividade.worktrees ?? []).map(comRepositorio)
      const projetos = regras.map((r) => ({ ...r, worktrees: worktrees.filter((w) => casarProjeto([r], { projectId: w.projectId, projeto: w.projeto })), mrs: mrs[r.chave] ?? [] }))
      const agora = new Date().toISOString()
      // o chat abre antes de gravar: se ele não abrir, nada muda e dá para tentar de novo
      const prompt = promptDoDeploy({
        atividade,
        nomeChat,
        projetos,
        opcoes,
        observacoes,
        comandoDeploy: `${NODE} ${aspas(BIN_DEPLOY)} --pasta ${aspas(p)} --por ${aspas(nomeChat)} --id ${aspas(agora)} ${aspas(atividade.nome)}`,
        comandoEtapa: comandoEtapa(p, nomeChat, atividade.nome)
      })
      const chat = abrirClaude({ nome: nomeChat, cwd: p, prompt, pastas: [pastaProjetos, ...pastasDaAtividade(atividade)] })
      deploys.gravarDeploy(p, atividade.nome, deploys.novoDeploy({ atividade: atividade.nome, projetos, opcoes, chat: nomeChat, terminalId: chat.terminalId, workspaceId: chat.workspaceId }, agora, anterior))
      const atual = progresso.ler(p, atividade.nome)
      const texto = `Deploy iniciado: ${regras.map((r) => r.chave).join(', ')}`
      progresso.mudar(p, atividade.nome, atual.atual === 'deploy' ? { op: 'resumo', texto, por: 'você' } : { op: 'etapa', etapa: 'deploy', texto, por: 'você' })
      return chat
    },
    'deploy.pausar': ({ terminalId }) => {
      const texto = 'PAUSAR DEPLOY: não acione nenhum job, merge ou mensagem nova. Deixe terminar o que já está rodando, marque na página que precisa de mim e espere minha instrução.'
      terminais.enviarTexto(terminalId, texto, true)
      return { ok: true }
    },
    'deploy.ensinar': ({ projeto, projectId }) => {
      const chave = String(projeto ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[-._]+|-+$/g, '')
      if (!chave) throw new Error('Projeto sem nome válido para a pasta de regras.')
      const repositorio = String(projectId ?? '').match(/^git:[^/]+\/(.+)$/)?.[1] ?? null
      const prompt = promptDeEnsinar({ projeto, repositorio, pastaDestino: `${pastaProjetos}/${chave}`, pastaProjetos })
      return abrirClaude({ nome: `ensinar ${projeto}`, cwd: pasta(), prompt, pastas: [pastaProjetos] })
    }
  }

  return { handlers: h, ambiente, esquecerAmbiente, abrirClaude }
}
