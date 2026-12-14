// Tela de configuração: o que a página pode ler e mudar, validação e o teste do Claude Code.
// Sem vscode: quem grava de fato é ui.gravarConfig (a extensão), aqui só se decide o quê.

import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { resolverClaude } from './claude.mjs'

export const PULAR_PERMISSOES = '--dangerously-skip-permissions'

/** Chaves que a tela pode gravar (dentro de "atividades.") e como validar cada uma. */
const VALIDAR = {
  'claude.comando': (v) => texto(v),
  'claude.argumentos': (v) => {
    if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) throw new Error('Os argumentos devem ser uma lista de textos.')
    return v.map((x) => x.trim()).filter(Boolean)
  },
  pasta: (v) => texto(v),
  pastaWorktrees: (v) => texto(v),
  incluirPastasAbertas: (v) => {
    if (typeof v !== 'boolean') throw new Error('Use verdadeiro ou falso.')
    return v
  }
}

function texto(v) {
  if (typeof v !== 'string') throw new Error('Valor inválido.')
  if (/[\r\n\0]/.test(v)) throw new Error('O caminho não pode ter quebra de linha.')
  return v.trim()
}

export function validarConfig(chave, valor) {
  const f = VALIDAR[chave]
  if (!f) throw Object.assign(new Error(`Configuração desconhecida: ${chave}`), { code: 'chave_desconhecida' })
  return f(valor)
}

/**
 * Divide "--model opus --append-system-prompt 'faça X'" em argumentos (aspas simples ou duplas
 * agrupam; barra invertida não escapa nada, para caminhos do Windows passarem como estão).
 */
export function dividirArgumentos(t) {
  const args = []
  let atual = ''
  let aspas = null
  let tem = false
  for (const ch of String(t ?? '')) {
    if (aspas) {
      if (ch === aspas) aspas = null
      else atual += ch
    } else if (ch === '"' || ch === "'") {
      aspas = ch
      tem = true
    } else if (/\s/.test(ch)) {
      if (tem || atual) args.push(atual)
      atual = ''
      tem = false
    } else atual += ch
  }
  if (aspas) throw new Error('Há aspas sem fechar nos argumentos.')
  if (tem || atual) args.push(atual)
  return args
}

/** O inverso de dividirArgumentos, para mostrar a lista num campo de texto. */
export const juntarArgumentos = (lista) => (lista ?? []).map((a) => (a === '' || /[\s"']/.test(a) ? (a.includes('"') ? `'${a}'` : `"${a}"`) : a)).join(' ')

/** Onde o Claude Code seria achado com este comando, ou o erro dizendo por quê não. */
export function detectarClaude(comando, opcoes = {}) {
  try {
    const r = resolverClaude(comando, opcoes)
    return { ok: true, arquivo: r.prefixo.length ? r.prefixo[r.prefixo.length - 1] : r.arquivo }
  } catch (e) {
    return { ok: false, erro: e.message }
  }
}

/** Roda `claude --version` com o comando dado: diz se o caminho funciona de verdade. */
export function testarClaude(comando, { timeoutMs = 20000, ...opcoes } = {}) {
  let r
  try {
    r = resolverClaude(comando, opcoes)
  } catch (e) {
    return Promise.resolve({ ok: false, erro: e.message })
  }
  const arquivo = r.prefixo.length ? r.prefixo[r.prefixo.length - 1] : r.arquivo
  return new Promise((ok) => {
    execFile(r.arquivo, [...r.prefixo, '--version'], { timeout: timeoutMs, windowsHide: true, encoding: 'utf8' }, (erro, saida, saidaErro) => {
      if (erro) return ok({ ok: false, arquivo, erro: `${arquivo} não rodou: ${String(saidaErro || erro.message).trim().split('\n')[0]}` })
      ok({ ok: true, arquivo, versao: String(saida).trim().split('\n')[0] })
    })
  })
}

/**
 * O que a tela mostra. `ler(chave, padrao)` lê "atividades.<chave>".
 */
export function lerConfiguracao(ler, { plataforma = process.platform, casa = homedir(), env = process.env, pastaPadrao = join(casa, 'atividades') } = {}) {
  const comando = String(ler('claude.comando', '') ?? '')
  const argumentos = ler('claude.argumentos', []) ?? []
  return {
    plataforma,
    claude: { comando, detectado: detectarClaude(comando || 'claude', { plataforma, casa, env }) },
    argumentos: argumentos.filter((a) => a !== PULAR_PERMISSOES),
    argumentosTexto: juntarArgumentos(argumentos.filter((a) => a !== PULAR_PERMISSOES)),
    pularPermissoes: argumentos.includes(PULAR_PERMISSOES),
    pasta: String(ler('pasta', '') ?? ''),
    pastaPadrao,
    pastaWorktrees: String(ler('pastaWorktrees', '') ?? ''),
    pastaWorktreesPadrao: join(casa, 'worktrees'),
    incluirPastasAbertas: ler('incluirPastasAbertas', true) !== false
  }
}
