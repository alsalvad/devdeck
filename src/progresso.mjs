// Andamento de uma atividade: em qual etapa está, quais foram puladas, se está bloqueada e o que
// aconteceu. Fica num arquivo por atividade em <pasta das atividades>/.progresso/<nome>.json, fora
// do .atividades, para que a IA (pelo bin/etapa.mjs) e a página escrevam no mesmo lugar sem
// disputar o arquivo que está aberto no editor.

import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const ETAPAS = [
  { id: 'estudo', nome: 'Estudo / análise' },
  { id: 'planejamento', nome: 'Planejamento' },
  { id: 'desenvolvimento', nome: 'Desenvolvimento' },
  { id: 'testes', nome: 'Testes' },
  { id: 'code-review', nome: 'Code review' },
  { id: 'homologacao', nome: 'Homologação' },
  { id: 'deploy', nome: 'Deploy' },
  { id: 'teste-final', nome: 'Teste final' }
]
const IDS = ETAPAS.map((e) => e.id)
const nomeDa = (id) => ETAPAS.find((e) => e.id === id)?.nome ?? id
const MAX_EVENTOS = 300

export const vazio = () => ({ versao: 1, atual: null, concluida: false, bloqueada: false, puladas: [], inicio: {}, fim: {}, eventos: [] })

export function normalizar(p) {
  const v = vazio()
  if (!p || typeof p !== 'object') return v
  return {
    ...v,
    atual: IDS.includes(p.atual) ? p.atual : null,
    concluida: Boolean(p.concluida),
    bloqueada: Boolean(p.bloqueada),
    puladas: Array.isArray(p.puladas) ? p.puladas.filter((id) => IDS.includes(id)) : [],
    inicio: p.inicio && typeof p.inicio === 'object' ? p.inicio : {},
    fim: p.fim && typeof p.fim === 'object' ? p.fim : {},
    eventos: Array.isArray(p.eventos) ? p.eventos.slice(-MAX_EVENTOS) : []
  }
}

/** Situação de cada etapa para desenhar a linha: feita | atual | pulada | futura. */
export function situacoes(p) {
  const iAtual = p.concluida ? IDS.length : IDS.indexOf(p.atual)
  return ETAPAS.map((e, i) => {
    if (p.puladas.includes(e.id)) return { ...e, situacao: 'pulada' }
    if (i < iAtual) return { ...e, situacao: 'feita', inicio: p.inicio[e.id], fim: p.fim[e.id] }
    if (i === iAtual) return { ...e, situacao: 'atual', inicio: p.inicio[e.id] }
    return { ...e, situacao: 'futura' }
  })
}

export function proximaEtapa(p, de = p.atual) {
  const i = de == null ? -1 : IDS.indexOf(de)
  return IDS.slice(i + 1).find((id) => !p.puladas.includes(id)) ?? null
}

/** Rótulo curto para a lista de atividades. */
export function rotulo(p) {
  if (p.concluida) return 'concluída'
  if (!p.atual) return null
  return nomeDa(p.atual).toLowerCase().replace(' / análise', '')
}

/**
 * Aplica uma mudança e devolve o novo estado. op:
 *   etapa {etapa}   → passa a ser a etapa atual (as anteriores contam como feitas)
 *   avancar         → conclui a atual e vai para a próxima não pulada (ou conclui a atividade)
 *   concluir {etapa}→ marca a etapa como feita: a atual vira a seguinte
 *   pular {etapa}   → pula / volta a considerar a etapa
 *   bloquear {bloqueada} | nota {texto} | resumo {texto}
 * `por` diz quem fez: "você" na página, o nome do chat quando vem da IA.
 */
export function aplicar(p0, { op, etapa, texto, bloqueada, por = 'você' }, agora = new Date().toISOString()) {
  const p = normalizar(p0)
  // sem campos undefined: o arquivo e as respostas à página ficam em JSON limpo
  const ev = (e) => p.eventos.push(Object.fromEntries(Object.entries({ em: agora, por, ...e }).filter(([, v]) => v !== undefined)))
  const irPara = (id) => {
    if (p.atual && p.atual !== id) p.fim[p.atual] = agora
    const de = p.concluida ? 'concluída' : p.atual
    p.atual = id
    p.concluida = false
    p.puladas = p.puladas.filter((x) => x !== id)
    p.inicio[id] ??= agora
    ev({ tipo: 'etapa', de, para: id, texto: texto || undefined })
  }
  const concluirAtividade = () => {
    if (p.atual) p.fim[p.atual] = agora
    ev({ tipo: 'etapa', de: p.atual, para: 'concluída', texto: texto || undefined })
    p.concluida = true
    p.bloqueada = false
  }
  switch (op) {
    case 'etapa':
      if (etapa === 'concluida' || etapa === 'concluída') concluirAtividade()
      else if (!IDS.includes(etapa)) throw new Error(`Etapa desconhecida: ${etapa}. Use uma de: ${IDS.join(', ')}.`)
      else irPara(etapa)
      break
    case 'avancar':
    case 'concluir': {
      const alvo = op === 'concluir' ? etapa : p.atual
      if (op === 'concluir' && !IDS.includes(alvo)) throw new Error(`Etapa desconhecida: ${alvo}.`)
      if (op === 'concluir' && alvo !== p.atual) {
        // concluir uma etapa adiante: a próxima depois dela vira a atual
        const prox = proximaEtapa(p, alvo)
        p.fim[alvo] = agora
        p.inicio[alvo] ??= agora
        prox ? irPara(prox) : concluirAtividade()
        break
      }
      const prox = proximaEtapa(p, alvo)
      prox ? irPara(prox) : concluirAtividade()
      break
    }
    case 'pular':
      if (!IDS.includes(etapa)) throw new Error(`Etapa desconhecida: ${etapa}.`)
      if (p.puladas.includes(etapa)) p.puladas = p.puladas.filter((x) => x !== etapa)
      else {
        p.puladas = [...p.puladas, etapa]
        if (p.atual === etapa) {
          const prox = proximaEtapa(p, etapa)
          prox ? irPara(prox) : concluirAtividade()
        }
      }
      ev({ tipo: 'pulo', etapa, pulada: p.puladas.includes(etapa) })
      break
    case 'bloquear':
      p.bloqueada = Boolean(bloqueada)
      ev({ tipo: 'bloqueio', bloqueada: p.bloqueada, texto: texto || undefined })
      break
    case 'nota':
    case 'resumo':
      if (!String(texto ?? '').trim()) throw new Error('Escreva o texto.')
      ev({ tipo: op, texto: String(texto).trim() })
      break
    default:
      throw new Error(`Operação desconhecida: ${op}`)
  }
  p.eventos = p.eventos.slice(-MAX_EVENTOS)
  return p
}

/** Último resumo ou nota, para a linha abaixo das etapas. */
export function ultimoResumo(p) {
  for (let i = p.eventos.length - 1; i >= 0; i--) {
    const e = p.eventos[i]
    if ((e.tipo === 'resumo' || e.tipo === 'nota' || e.tipo === 'etapa') && e.texto) return e
  }
  return null
}

// ---- arquivos ----

export const arquivoSeguro = (nome) => String(nome).replace(/[^\p{L}\p{N}._-]+/gu, '_')
export const pastaDoProgresso = (pastaAtividades) => join(pastaAtividades, '.progresso')
export const caminhoDoProgresso = (pastaAtividades, nome) => join(pastaDoProgresso(pastaAtividades), `${arquivoSeguro(nome)}.json`)

export function ler(pastaAtividades, nome) {
  try {
    return normalizar(JSON.parse(readFileSync(caminhoDoProgresso(pastaAtividades, nome), 'utf8')))
  } catch {
    return vazio()
  }
}

export function gravar(pastaAtividades, nome, p) {
  mkdirSync(pastaDoProgresso(pastaAtividades), { recursive: true })
  const destino = caminhoDoProgresso(pastaAtividades, nome)
  const tmp = `${destino}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify({ atividade: nome, ...p }, null, 2) + '\n')
  renameSync(tmp, destino) // troca atômica: quem lê nunca pega o arquivo pela metade
}

export function mudar(pastaAtividades, nome, mudanca) {
  const novo = aplicar(ler(pastaAtividades, nome), mudanca)
  gravar(pastaAtividades, nome, novo)
  return novo
}

/** Todos os progressos da pasta, por nome de atividade. */
export function lerTodos(pastaAtividades) {
  const todos = {}
  let arquivos = []
  try {
    arquivos = readdirSync(pastaDoProgresso(pastaAtividades)).filter((f) => f.endsWith('.json'))
  } catch {
    return todos
  }
  for (const f of arquivos) {
    try {
      const bruto = JSON.parse(readFileSync(join(pastaDoProgresso(pastaAtividades), f), 'utf8'))
      if (bruto?.atividade) todos[bruto.atividade] = normalizar(bruto)
    } catch {}
  }
  return todos
}
