// Partes puras dos chats: o prompt inicial do Claude e a leitura das opções que ele oferece.

/** Prompt inicial de um chat da atividade: diz quem ele é e onde fica cada worktree. */
export function promptDoChat({ atividade, nomeChat, comandoEtapa, comandoVincular }) {
  const linhas = atividade.worktrees.map(
    (w) => `- ${w.projeto || 'projeto'}: ${w.path}${w.branch ? ` (branch ${w.branch})` : ''}`
  )
  const titulo = atividade.titulo ? ` (${atividade.titulo})` : ''
  return [
    `Você é o chat "${nomeChat}" da atividade ${atividade.nome}${titulo}.`,
    linhas.length
      ? `A atividade envolve estes worktrees, um por projeto:\n${linhas.join('\n')}`
      : 'A atividade ainda não tem worktrees vinculados.',
    'Trabalhe direto nesses caminhos e coordene a mudança entre os projetos.',
    ...(comandoVincular ? [instrucoesDeVinculo(comandoVincular)] : []),
    ...(comandoEtapa ? [instrucoesDeEtapa(comandoEtapa)] : []),
    'Por enquanto, só confirme em uma linha que entendeu e espere minha instrução.'
  ].join('\n\n')
}

/**
 * Opções numeradas que o Claude mostra no fim da tela (permissão, escolha):
 *   ❯ 1. Yes
 *     2. No
 * Devolve [{ numero, texto }] quando há pelo menos duas seguidas nas últimas linhas.
 */
export function opcoesNaTela(linhas, janela = 25) {
  const fim = linhas.slice(-janela)
  let melhor = []
  let atual = []
  for (const linha of fim) {
    const m = linha.match(/^[\s│|]*(?:❯|›|>)?\s*(\d{1,2})\.\s+(.+?)\s*[│|]?\s*$/)
    if (m && (atual.length === 0 || Number(m[1]) === atual.at(-1).numero + 1)) {
      atual.push({ numero: Number(m[1]), texto: m[2] })
    } else if (m && Number(m[1]) === 1) {
      atual = [{ numero: 1, texto: m[2] }]
    } else if (linha.trim() !== '') {
      if (atual.length >= 2) melhor = atual
      atual = []
    }
  }
  if (atual.length >= 2) melhor = atual
  return melhor
}

/** Como o chat mantém a linha de etapas da atividade em dia (vai no prompt inicial). */
export function instrucoesDeEtapa(comandoEtapa) {
  return [
    'A página da atividade mostra uma linha de etapas: estudo, planejamento, desenvolvimento, testes, code-review, homologacao, deploy, teste-final.',
    'Mantenha essa linha em dia com o comando abaixo, sem pedir permissão para isso:',
    `- ao começar ou passar para uma etapa: ${comandoEtapa} etapa <etapa> "o que foi feito"`,
    `- ao terminar a etapa atual e seguir para a próxima: ${comandoEtapa} avancar "o que foi feito"`,
    `- a cada avanço relevante dentro da etapa: ${comandoEtapa} resumo "uma frase do que foi feito"`,
    `- se depender de alguém ou de algo externo: ${comandoEtapa} bloquear "motivo" (e desbloquear depois)`,
    `- quando tudo estiver pronto: ${comandoEtapa} etapa concluida "resumo final"`,
    `Para ver a etapa atual: ${comandoEtapa} ver`
  ].join('\n')
}

/**
 * Prompt do chat que cria uma atividade a partir do que a pessoa descreveu. Ele decide nome,
 * descrição e issue (respeitando o que a pessoa já preencheu), registra a atividade com
 * `comandoCriar` e, criada a atividade, segue como orquestrador dela.
 */
export function promptDeCriacao({ descricao, nome = '', titulo = '', issue = '', comandoCriar, comandoEtapa, comandoVincular }) {
  const dados = [
    nome && `- nome: ${nome}`,
    titulo && `- descrição: ${titulo}`,
    issue && `- issue: ${issue}`
  ].filter(Boolean)
  return [
    'Você vai criar uma atividade na extensão Atividades (VS Code) a partir do pedido abaixo e, depois, ser o "orquestrador" dela.',
    `Pedido:\n${descricao.trim()}`,
    ...(dados.length ? [`Dados que já foram informados (use como estão):\n${dados.join('\n')}`] : []),
    [
      'Passos:',
      '1. Entenda o pedido. Se houver link de issue, leia a issue com as ferramentas que você tiver.',
      '2. Defina o que faltar: um nome curto e sem espaços (por exemplo loja-1037, a partir do número da issue), uma descrição de uma linha e o link da issue, se houver.',
      `3. Crie a atividade, sem pedir permissão para isso: ${comandoCriar} --nome "<nome>" --descricao "<descrição>" [--issue "<link>"]`,
      '   Se o comando disser que o nome já existe, escolha outro e rode de novo.',
      '4. Resuma em poucas linhas o que entendeu e quais projetos devem participar, e espere minha instrução. Não crie worktrees nem altere código ainda.'
    ].join('\n'),
    `Depois de criada a atividade, troque NOME pelo nome escolhido nos comandos abaixo.\n\n${instrucoesDeVinculo(comandoVincular)}\n\n${instrucoesDeEtapa(comandoEtapa)}`
  ].join('\n\n')
}

/** Regra de sempre vincular à atividade os worktrees em que o chat trabalha (vai no prompt inicial). */
export function instrucoesDeVinculo(comandoVincular) {
  return [
    'A página da atividade lista os projetos dela (um worktree git por projeto). Mantenha essa lista completa:',
    `- sempre que for trabalhar num projeto (ler a fundo, alterar código, criar branch, rodar testes), vincule o worktree dele à atividade, sem pedir permissão: ${comandoVincular} <caminho do worktree>`,
    '- se o projeto ainda não tiver worktree para esta atividade, crie um com git worktree add (branch com o nome da atividade) e vincule em seguida;',
    '- vincule também os worktrees que você descobrir que já pertencem à atividade (pela branch ou pela issue);',
    '- vincular de novo um worktree que já está na atividade não faz mal; se o comando recusar o caminho, ele explica o que fazer.'
  ].join('\n')
}

/**
 * O que o Claude Code mostra no rodapé sobre trabalho em segundo plano (formato lido da tela, não
 * documentado):
 *   "⏵⏵ bypass permissions on · 1 shell · ↓ to manage"   /   "done 5:04 PM · 1 shell still running"
 *   "✻ Waiting for 1 background agent to finish"          /   "◯ qa-runner  Verificando commit…"
 * `respondendo`: o Claude está no meio de uma resposta ("✻ Cooking… (esc to interrupt)").
 * @returns {{ shells: number, agentes: string[], total: number, respondendo: boolean }}
 */
export function segundoPlanoNaTela(linhas, janela = 14) {
  const fim = linhas.slice(-janela)
  let shells = 0
  let agentesEsperados = 0
  const agentes = []
  let respondendo = false
  for (const linha of fim) {
    const s = linha.match(/(?:^|·)\s*(\d+)\s+shells?\b/i)
    if (s) shells = Math.max(shells, Number(s[1]))
    const e = linha.match(/waiting for (\d+) background agents?/i)
    if (e) agentesEsperados = Math.max(agentesEsperados, Number(e[1]))
    const a = linha.match(/^\s*◯\s+(\S+)(?:\s{2,}(.*))?$/)
    if (a) {
      // sem o tempo e os tokens: "Verificando commit… 1m 29s · ↓ 83.0k tokens" → "Verificando commit…"
      const desc = (a[2] ?? '').split(' · ')[0].replace(/\s+(\d+h\s*)?(\d+m\s*)?\d+s$/, '').trim()
      agentes.push(desc ? `${a[1]}: ${desc}` : a[1])
    }
    if (/esc to interrupt/i.test(linha) || /^\s*\S\s+[A-Za-zÀ-ú]+…/.test(linha)) respondendo = true
  }
  const nAgentes = Math.max(agentesEsperados, agentes.length)
  return { shells, agentes, total: shells + nAgentes, nAgentes, respondendo }
}

const simNao = (v) => (v ? 'sim' : 'não')

/**
 * Prompt do chat "deploy": segue o deploy.md de cada projeto e marca os passos na página.
 * projetos: [{chave, nome, pasta, arquivos: {deploy, licoes?, apm?, projeto?}, worktrees: [{path, branch}], mrs: [{iid, url, titulo}]}]
 * opcoes: {ritmo, thread, previa, semEvidencia}
 */
export function promptDoDeploy({ atividade, nomeChat = 'deploy', projetos, opcoes = {}, observacoes = '', comandoDeploy, comandoEtapa }) {
  const titulo = atividade.titulo ? ` (${atividade.titulo})` : ''
  const blocos = projetos.map((p) => {
    const arquivos = [p.arquivos.deploy, p.arquivos.licoes, p.arquivos.apm, p.arquivos.projeto].filter(Boolean)
    const linhas = [`- ${p.chave}: regras em ${p.pasta}`, `  leia antes de começar: ${arquivos.join(', ')}`]
    for (const w of p.worktrees ?? []) linhas.push(`  worktree: ${w.path}${w.branch ? ` (branch ${w.branch})` : ''}`)
    for (const mr of p.mrs ?? []) linhas.push(`  MR !${mr.iid}: ${mr.url}${mr.titulo ? ` — ${mr.titulo}` : ''}`)
    return linhas.join('\n')
  })
  const varios = projetos.length > 1
  const passo = varios ? `${comandoDeploy} passo <projeto> <n>` : `${comandoDeploy} passo <n>`
  return [
    `Você é o chat "${nomeChat}" da atividade ${atividade.nome}${titulo}.${atividade.issue ? ` Issue: ${atividade.issue}` : ''}`,
    'O usuário clicou em "Fazer deploy" na página da atividade. Faça o deploy destes projetos, cada um seguindo o deploy.md da pasta dele:',
    blocos.join('\n'),
    [
      'Escolhas do usuário na janela do deploy (valem só para este deploy):',
      `- prévia antes do merge e das ações irreversíveis: ${simNao(opcoes.previa)}`,
      `- updates do andamento na thread do aviso de deploy: ${simNao(opcoes.thread)}`,
      `- ritmo dos jobs: ${opcoes.ritmo || 'o padrão do deploy.md'}`,
      `- seguir sem evidência do dev nestes MRs: ${simNao(opcoes.semEvidencia)}${opcoes.semEvidencia ? ' (vale como o ok do usuário, caso a caso, para os MRs deste deploy)' : ''}`,
      'Se uma escolha acima conflitar com o deploy.md de um projeto (por exemplo, postar numa thread compartilhada com outros times), siga o deploy.md e pergunte.',
      ...(String(observacoes).trim() ? [`Observações do usuário: ${String(observacoes).trim()}`] : [])
    ].join('\n'),
    [
      'Regras:',
      '- O deploy.md é o fluxo e o licoes.md vale como regra. Se a regra não diz e o usuário não decidiu, pergunte: nunca invente.',
      '- Projeto sem MR listado acima: pergunte ao usuário quais MRs entram antes de validar.',
      '- Se o comando de deploy disser que é de um deploy anterior, pare: outro deploy foi iniciado nesta atividade.',
      `- Marque cada passo na página, sem pedir permissão: ${passo} andamento|feito|pulado|falhou "detalhe curto" (por exemplo "6 de 10, último nó ok").`,
      `- Registre o que for relevante: ${comandoDeploy} registro "o que aconteceu".`,
      `- Quando o fluxo mandar parar ou você precisar do usuário (ATENÇÃO, job falho, permissão, decisão): ${comandoDeploy} precisa "o que você precisa", explique aqui e espere. Resolvido: ${comandoDeploy} resolvido "como".`,
      `- Ao terminar: ${comandoDeploy} fim "resumo em uma linha" e escreva o registro em deploys/ da pasta do projeto, como o deploy.md manda.`,
      '- Se receber "PAUSAR DEPLOY": não acione nenhum job, merge ou mensagem nova, deixe terminar o que já está rodando, marque precisa e espere.',
      `- Para ver o andamento: ${comandoDeploy} ver`
    ].join('\n'),
    instrucoesDeEtapa(comandoEtapa),
    'Comece agora pelo passo 1 de cada projeto: leia os arquivos acima, faça as validações e me mostre o resultado.'
  ].join('\n\n')
}

/** Prompt do chat que escreve as regras de deploy de um projeto que ainda não tem. */
export function promptDeEnsinar({ projeto, repositorio, pastaDestino, pastaProjetos }) {
  return [
    `Você vai escrever as regras de deploy do projeto ${projeto}${repositorio ? ` (GitLab: ${repositorio})` : ''} para a extensão Atividades.`,
    `Leia primeiro ${pastaProjetos}/README.md, o modelo em ${pastaProjetos}/_modelo/ e, como exemplo de nível de detalhe, ${pastaProjetos}/pagamentos-api/.`,
    [
      'Passos:',
      '1. Descubra o que der sem alterar nada (só leitura): no GitLab, o .gitlab-ci.yml, os jobs de deploy e em que pipeline rodam (tag ou branch), o método de merge, de onde sai a versão; no projeto, a documentação de deploy, se houver.',
      '2. Pergunte ao usuário o que não der para descobrir: canal e formato do aviso de deploy, ordem e ritmo dos jobs, o que conferir depois de cada job (APM, logs), o teste final, quando parar, quem pode mergear.',
      `3. Mostre o rascunho de projeto.json, deploy.md (com a seção "## Passos" e os passos como "### N. Título") e licoes.md, e só grave em ${pastaDestino}/ depois do ok do usuário.`,
      '4. Não faça nenhum deploy, merge, job ou mensagem: isto é só para escrever as regras.'
    ].join('\n'),
    'Por enquanto, confirme em uma linha que entendeu e comece pelo passo 1.'
  ].join('\n\n')
}

/**
 * Estado do Claude lido da tela (o Claude Code não expõe o estado de outro jeito):
 *   blocked: mostra opções numeradas (permissão, escolha) e espera você;
 *   working: está respondendo ("esc to interrupt" no rodapé);
 *   done: já trabalhou e está parado; null: ainda não fez nada.
 */
export function estadoDaTela(linhas, { trabalhou = false } = {}) {
  if (opcoesNaTela(linhas).length >= 2 || menuNaTela(linhas).length >= 2) return 'blocked'
  if (linhas.slice(-14).some((l) => /esc to interrupt/i.test(l))) return 'working'
  return trabalhou ? 'done' : null
}

/**
 * Menu sem números, escolhido com setas e Enter (por exemplo, a pergunta de confiança na pasta):
 *   ❯ No, exit
 *     Yes, I trust this folder
 *   enter to confirm · esc to cancel
 * Devolve [{ numero, texto, teclas }], onde `teclas` leva o cursor até a opção e confirma.
 */
export function menuNaTela(linhas, janela = 20) {
  const fim = linhas.slice(-janela)
  const iRodape = fim.findLastIndex((l) => /enter to (confirm|select)|↑\/↓|arrow keys/i.test(l))
  if (iRodape === -1) return []
  // o bloco de opções: linhas logo acima do rodapé, uma delas com o cursor ❯
  let i = iRodape - 1
  while (i >= 0 && fim[i].trim() === '') i--
  const bloco = []
  while (i >= 0 && fim[i].trim() !== '' && /^\s*(❯|›|>)?\s+\S/.test(fim[i]) && bloco.length < 12) bloco.unshift(fim[i--])
  const cursor = bloco.findIndex((l) => /^\s*(❯|›)/.test(l))
  if (cursor === -1 || bloco.length < 2) return []
  const opcoes = bloco.map((l) => l.replace(/^\s*(❯|›|>)?\s*/, '').trim())
  if (opcoes.some((t) => /^\d{1,2}\.\s/.test(t))) return [] // numerado: opcoesNaTela cuida
  return opcoes.map((texto, k) => {
    const passos = k - cursor
    const seta = passos > 0 ? '\u001b[B'.repeat(passos) : '\u001b[A'.repeat(-passos)
    return { numero: k + 1, texto, teclas: `${seta}\r` }
  })
}
