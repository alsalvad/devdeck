// A extensão no VS Code: comandos, a view da barra lateral (webview) com a página, a ponte de mensagens com ela,
// os terminais dos chats (pty do próprio VS Code) e o espelho deles em terminais nativos.

import { arquivoDoUso, lerUso } from './uso.mjs'
import { watchFile, unwatchFile, readFileSync, writeFileSync, appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { randomBytes } from 'node:crypto'
import { Terminais } from './terminais.mjs'
import { criarHandlers } from './handlers.mjs'
import * as dados from './dados.mjs'
import { normalizar } from './ambiente.mjs'

const require = createRequire(import.meta.url)
const { Terminal } = require('@xterm/headless')
const { SerializeAddon } = require('@xterm/addon-serialize')

/** O node-pty que vem dentro do VS Code (assim a extensão não precisa compilar nada nativo). */
function carregarPty(vscode, requerer, log) {
  const raiz = vscode.env.appRoot
  for (const c of [`${raiz}/node_modules.asar/node-pty`, `${raiz}/node_modules/node-pty`, 'node-pty']) {
    try {
      return requerer(c)
    } catch (e) {
      log(`node-pty em ${c}: ${e?.message ?? e}`)
    }
  }
  return null
}

export async function ativar({ vscode, context, requerer }) {
  const saida = vscode.window.createOutputChannel('Atividades')
  // ATIVIDADES_LOG=<arquivo>: copia o log para um arquivo (testes com o VS Code de verdade)
  const log = (s) => {
    const linha = `[${new Date().toLocaleTimeString()}] ${s}`
    saida.appendLine(linha)
    if (process.env.ATIVIDADES_LOG) appendFileSync(process.env.ATIVIDADES_LOG, linha + '\n')
  }
  const pty = carregarPty(vscode, requerer, log)
  const terminais = new Terminais({ pty, Terminal, SerializeAddon, log })

  const config = () => {
    const c = vscode.workspace.getConfiguration('atividades')
    const pasta = dados.expandir(c.get('pasta')) || dados.pastaPadrao()
    const doWorkspace = (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath)
    const raizes = [...(c.get('pastasDeProjetos') ?? []).map(dados.expandir), ...(c.get('incluirPastasAbertas', true) ? doWorkspace : [])].filter(Boolean)
    return {
      pasta,
      projetos: (c.get('projetos') ?? []).map(dados.expandir).filter(Boolean).map(normalizar),
      raizes: [...new Set(raizes.map(normalizar))],
      pastaWorktrees: c.get('pastaWorktrees') ?? '',
      comandoClaude: c.get('claude.comando') || 'claude',
      argumentosClaude: c.get('claude.argumentos') ?? [],
      links: c.get('links') ?? {}
    }
  }

  // ---- duas páginas: a lista (view da barra lateral) e o conteúdo (painel na área do editor) ----
  // As duas rodam o mesmo app.js, em modos diferentes. A lista diz o que mostrar (ui.mostrar);
  // o conteúdo abre sozinho ao lado e ocupa o resto da janela.
  const paginas = { lista: null, conteudo: null }
  let selecao = { secao: 'atividades', nome: null, path: null }
  const anexados = new Set() // terminais que o conteúdo mostra como xterm
  const pendentes = new Map() // dados do pty esperando o próximo envio (junta pedaços pequenos)
  let timerDados = null
  let ultimoGravado = null

  const postarEm = (pagina, msg) => pagina?.webview.postMessage(msg)
  const postar = (msg) => {
    postarEm(paginas.lista, msg)
    postarEm(paginas.conteudo, msg)
  }
  const emitir = (nome, d) => postar({ tipo: 'evento', nome, dados: d })

  terminais.on('dados', (id, d) => {
    if (!anexados.has(id) || !paginas.conteudo) return
    pendentes.set(id, (pendentes.get(id) ?? '') + d)
    if (!timerDados) {
      timerDados = setTimeout(() => {
        timerDados = null
        for (const [tid, texto] of pendentes) postarEm(paginas.conteudo, { tipo: 'evento', nome: 'pty.dados', dados: { terminalId: tid, dados: texto } })
        pendentes.clear()
      }, 8)
    }
  })
  terminais.on('estado', (id, st) => emitir('chat.estado', { terminalId: id, ...st }))
  terminais.on('saiu', (id) => emitir('pty.saiu', { terminalId: id }))

  // ---- terminais nativos espelhando um chat ----
  const espelhos = new Map()
  function espelhar(terminalId, nome) {
    const existente = espelhos.get(terminalId)
    if (existente) return existente.show()
    const escrever = new vscode.EventEmitter()
    const fechar = new vscode.EventEmitter()
    const ouvirDados = (id, d) => id === terminalId && escrever.fire(d)
    const ouvirSaida = (id) => id === terminalId && fechar.fire()
    const t = vscode.window.createTerminal({
      name: `Claude · ${nome}`,
      location: vscode.TerminalLocation.Editor,
      pty: {
        onDidWrite: escrever.event,
        onDidClose: fechar.event,
        open: (dim) => {
          escrever.fire(terminais.serializar(terminalId))
          if (dim) terminais.redimensionar(terminalId, dim.columns, dim.rows)
          terminais.on('dados', ouvirDados)
          terminais.on('saiu', ouvirSaida)
        },
        close: () => {
          terminais.off('dados', ouvirDados)
          terminais.off('saiu', ouvirSaida)
          espelhos.delete(terminalId)
        },
        handleInput: (d) => {
          try {
            terminais.escrever(terminalId, d)
          } catch {}
        },
        setDimensions: (dim) => terminais.redimensionar(terminalId, dim.columns, dim.rows)
      }
    })
    espelhos.set(terminalId, t)
    t.show()
  }

  const ui = {
    emitir,
    gravou: (texto) => (ultimoGravado = texto),
    anexar: (id) => anexados.add(id),
    desanexar: (id) => anexados.delete(id),
    espelhar,
    fecharEspelho: (id) => espelhos.get(id)?.dispose(),
    abrirArquivo: async (path) => {
      const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(path))
      await vscode.window.showTextDocument(doc, { preview: false })
    },
    abrirTerminal: async (cwd) => {
      const t = vscode.window.createTerminal({ name: cwd.split('/').pop(), cwd })
      t.show()
    },
    abrirPasta: (path, novaJanela) => vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(path), { forceNewWindow: novaJanela }),
    abrirExterno: (url) => vscode.env.openExternal(vscode.Uri.parse(url)),
    salvarComo: async (conteudo) => {
      const data = new Date().toISOString().slice(0, 10)
      const uri = await vscode.window.showSaveDialog({ defaultUri: vscode.Uri.file(join(config().pasta, `atividades-${data}.json`)), filters: { JSON: ['json'] }, title: 'Exportar atividades' })
      if (!uri) return null
      writeFileSync(uri.fsPath, conteudo)
      vscode.window.showInformationMessage(`Atividades exportadas para ${uri.fsPath}`)
      return uri.fsPath
    },
    importar: async (ler) => {
      const [uri] = (await vscode.window.showOpenDialog({ canSelectMany: false, filters: { JSON: ['json'] }, title: 'Importar atividades' })) ?? []
      if (!uri) return null
      const importacao = ler(readFileSync(uri.fsPath, 'utf8'))
      const n = importacao.atividades.length
      const escolha = await vscode.window.showWarningMessage(
        `O arquivo tem ${n} atividade${n === 1 ? '' : 's'}. Mesclar mantém as atuais e acrescenta as de nome novo. Substituir troca a lista inteira pela do arquivo.`,
        { modal: true },
        'Mesclar',
        'Substituir'
      )
      if (!escolha) return null
      return { importacao, modo: escolha === 'Substituir' ? 'substituir' : 'mesclar' }
    },
    escolherPastaDoProjeto: async () => {
      const uris = await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, canSelectMany: false, title: 'Pasta do projeto (repositório git)', openLabel: 'Adicionar projeto' })
      return uris?.[0]?.fsPath ?? null
    },
    lerConfig: (chave, padrao) => vscode.workspace.getConfiguration('atividades').get(chave, padrao),
    gravarConfig: (chave, valor) => vscode.workspace.getConfiguration('atividades').update(chave, valor, vscode.ConfigurationTarget.Global),
    procurar: async ({ tipo, titulo }) => {
      const arquivo = tipo === 'arquivo'
      const uris = await vscode.window.showOpenDialog({
        canSelectFiles: arquivo,
        canSelectFolders: !arquivo,
        canSelectMany: false,
        title: titulo || (arquivo ? 'Executável do Claude Code' : 'Escolha a pasta'),
        openLabel: 'Usar este',
        // no Linux/macOS o executável não tem extensão: sem filtro
        ...(arquivo && process.platform === 'win32' ? { filters: { Executável: ['exe', 'cmd', 'bat'], Todos: ['*'] } } : {})
      })
      return { caminho: uris?.[0]?.fsPath ?? null }
    },
    gravarProjetos: (lista) => vscode.workspace.getConfiguration('atividades').update('projetos', lista, vscode.ConfigurationTarget.Global),
    escolherPastas: async () => {
      const uris = await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, canSelectMany: true, title: 'Pastas onde ficam seus projetos (repositórios git)', openLabel: 'Usar estas pastas' })
      if (!uris?.length) return null
      const c = vscode.workspace.getConfiguration('atividades')
      const atuais = c.get('pastasDeProjetos') ?? []
      const novas = [...new Set([...atuais, ...uris.map((u) => normalizar(u.fsPath))])]
      await c.update('pastasDeProjetos', novas, vscode.ConfigurationTarget.Global)
      return novas
    }
  }

  const { handlers } = criarHandlers({ config, terminais, ui, log })
  // a lista escolheu o que mostrar: abre (ou traz) o conteúdo e avisa
  handlers['ui.mostrar'] = ({ secao = 'atividades', nome = null, path = null, focar = false }) => {
    selecao = { secao, nome, path }
    mostrarConteudo({ focar })
    postarEm(paginas.conteudo, { tipo: 'evento', nome: 'ui.mostrar', dados: selecao })
    return { ok: true }
  }
  // o conteúdo, ao carregar, pergunta o que mostrar
  handlers['ui.selecao'] = () => selecao
  handlers['prefs.gravar'] = async ({ chave, valor }) => {
    await context.globalState.update('prefs', { ...context.globalState.get('prefs', {}), [String(chave)]: String(valor) })
    return { ok: true }
  }

  async function responder(msg, origem) {
    const fn = handlers[msg.nome]
    try {
      if (!fn) throw Object.assign(new Error(`pedido desconhecido: ${msg.nome}`), { code: 'desconhecido' })
      const r = await fn(msg.dados ?? {})
      postarEm(origem, { tipo: 'resposta', id: msg.id, ok: true, dados: r ?? null })
      // uma página gravou: a outra recebe o texto novo (o vigia do arquivo ignora gravações nossas)
      if (msg.nome === 'salvarArquivo' && !r?.igual) {
        const outra = origem === paginas.lista ? paginas.conteudo : paginas.lista
        postarEm(outra, { tipo: 'evento', nome: 'doc.externo', dados: { texto: msg.dados.texto } })
      }
    } catch (e) {
      if (msg.nome !== 'pty.escrever') log(`${msg.nome}: ${e?.stack ?? e}`)
      postarEm(origem, { tipo: 'resposta', id: msg.id, ok: false, erro: { message: String(e?.message ?? e), code: e?.code ?? null } })
    }
  }

  // O arquivo mudou fora da página (um agente, outra janela, importação): manda o texto novo.
  let arquivoVigiado = null
  let usoVigiado = null
  function vigiar() {
    const arq = dados.preparar(config().pasta)
    if (arq === arquivoVigiado) return
    if (arquivoVigiado) unwatchFile(arquivoVigiado)
    if (usoVigiado) unwatchFile(usoVigiado)
    arquivoVigiado = arq
    // o uso do plano muda quando um chat responde: a lista atualiza o rodapé
    usoVigiado = arquivoDoUso(config().pasta)
    watchFile(usoVigiado, { interval: 2000 }, () => emitir('uso.mudou', lerUso(config().pasta)))
    watchFile(arq, { interval: 1000 }, () => {
      let texto
      try {
        texto = readFileSync(arq, 'utf8')
      } catch {
        return
      }
      if (texto === ultimoGravado) return
      ultimoGravado = texto
      emitir('doc.externo', { texto })
    })
  }

  function html(webview, modo) {
    const nonce = randomBytes(16).toString('base64')
    const uri = (...p) => webview.asWebviewUri(vscode.Uri.joinPath(context.extensionUri, ...p)).toString()
    return readFileSync(join(context.extensionPath, 'media', 'index.html'), 'utf8')
      .replaceAll('{{csp}}', webview.cspSource)
      .replaceAll('{{nonce}}', nonce)
      .replaceAll('{{media}}', uri('media'))
      .replaceAll('{{xterm}}', uri('node_modules', '@xterm', 'xterm'))
      .replaceAll('{{fit}}', uri('node_modules', '@xterm', 'addon-fit'))
      .replaceAll('{{modo}}', modo)
      .replaceAll('{{prefs}}', JSON.stringify(context.globalState.get('prefs', {})).replace(/</g, '\\u003c'))
  }

  const raizesLocais = () => [vscode.Uri.joinPath(context.extensionUri, 'media'), vscode.Uri.joinPath(context.extensionUri, 'node_modules', '@xterm')]

  function prepararPagina(modo, p) {
    paginas[modo] = p
    p.webview.options = { enableScripts: true, localResourceRoots: raizesLocais() }
    p.webview.html = html(p.webview, modo)
    p.webview.onDidReceiveMessage((msg) => {
      if (msg?.tipo === 'pedido') responder(msg, p)
    })
    p.onDidDispose(() => {
      if (paginas[modo] !== p) return
      paginas[modo] = null
      if (modo === 'conteudo') anexados.clear()
    })
    vigiar()
  }

  // O conteúdo fica num painel da área do editor (uma aba só, reaproveitada).
  function mostrarConteudo({ focar = false } = {}) {
    if (paginas.conteudo) return paginas.conteudo.reveal(undefined, !focar)
    const p = vscode.window.createWebviewPanel(
      'atividades.conteudo',
      'Atividades',
      { viewColumn: vscode.ViewColumn.One, preserveFocus: !focar },
      { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: raizesLocais() }
    )
    p.iconPath = vscode.Uri.joinPath(context.extensionUri, 'media', 'icone.svg')
    prepararPagina('conteudo', p)
  }

  // Mostra a lista na barra lateral e o conteúdo ao lado.
  async function abrir() {
    if (paginas.lista) paginas.lista.show(true)
    else await vscode.commands.executeCommand('atividades.inicio.focus')
    mostrarConteudo()
  }

  context.subscriptions.push(
    saida,
    vscode.commands.registerCommand('atividades.abrir', abrir),
    vscode.commands.registerCommand('atividades.configurar', () => handlers['ui.mostrar']({ ...selecao, secao: 'config', focar: true })),
    vscode.commands.registerCommand('atividades.exportar', () => handlers['dados.exportar']()),
    vscode.commands.registerCommand('atividades.importar', async () => {
      const r = await handlers['dados.importar']()
      if (r?.entraram) vscode.window.showInformationMessage(`Importadas: ${r.entraram.length}${r.ignoradas.length ? `; já existiam: ${r.ignoradas.join(', ')}` : ''}.`)
    }),
    vscode.commands.registerCommand('atividades.abrirPastaDosDados', () => vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(dados.preparar(config().pasta)))),
    // retainContextWhenHidden: trocar de view na barra lateral não pode derrubar a página (nem o xterm)
    vscode.window.registerWebviewViewProvider(
      'atividades.inicio',
      { resolveWebviewView: (view) => prepararPagina('lista', view) },
      { webviewOptions: { retainContextWhenHidden: true } }
    ),
    // depois de recarregar a janela, o VS Code devolve o painel do conteúdo aberto
    vscode.window.registerWebviewPanelSerializer('atividades.conteudo', {
      async deserializeWebviewPanel(p) {
        p.iconPath = vscode.Uri.joinPath(context.extensionUri, 'media', 'icone.svg')
        prepararPagina('conteudo', p)
      }
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (!e.affectsConfiguration('atividades')) return
      if (e.affectsConfiguration('atividades.pasta')) {
        vigiar()
        for (const modo of ['lista', 'conteudo']) if (paginas[modo]) paginas[modo].webview.html = html(paginas[modo].webview, modo)
      } else emitir('config.mudou', {})
    })
  )

  const barra = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50)
  barra.text = '$(checklist) Atividades'
  barra.tooltip = 'Abrir as atividades'
  barra.command = 'atividades.abrir'
  barra.show()
  context.subscriptions.push(barra)

  if (!pty) log('node-pty não carregou: os chats não vão abrir. Veja as mensagens acima.')

  return {
    desativar() {
      if (arquivoVigiado) unwatchFile(arquivoVigiado)
      for (const t of espelhos.values()) t.dispose()
      terminais.fecharTodos()
    }
  }
}
