import { test } from 'node:test'
import assert from 'node:assert/strict'
import { opcoesNaTela, promptDoChat, promptDoDeploy, promptDeEnsinar } from '../src/chat.mjs'

test('prompt lista os worktrees com caminho e branch', () => {
  const p = promptDoChat({
    nomeChat: 'orquestrador',
    atividade: {
      nome: 'loja-1042',
      titulo: 'Fila',
      worktrees: [{ projeto: 'loja-web', path: '/w/p', branch: 'loja-1042' }]
    }
  })
  assert.match(p, /chat "orquestrador" da atividade loja-1042 \(Fila\)/)
  assert.match(p, /- loja-web: \/w\/p \(branch loja-1042\)/)
})

test('acha o menu de permissão do Claude no fim da tela', () => {
  const tela = [
    '● Update(src/a.php)',
    '╭──────────────────────────────╮',
    '│ Do you want to make this edit? │',
    '│ ❯ 1. Yes                       │',
    '│   2. Yes, allow all edits      │',
    '│   3. No, and tell Claude       │',
    '╰──────────────────────────────╯'
  ]
  assert.deepEqual(
    opcoesNaTela(tela).map((o) => [o.numero, o.texto]),
    [[1, 'Yes'], [2, 'Yes, allow all edits'], [3, 'No, and tell Claude']]
  )
})

test('lista numerada solta no texto não vira botão se não for sequência', () => {
  assert.deepEqual(opcoesNaTela(['passos:', '3. compilar', 'fim']), [])
  assert.deepEqual(opcoesNaTela(['> _']), [])
})

test('segundoPlanoNaTela lê shells e agentes em segundo plano do rodapé', async () => {
  const { segundoPlanoNaTela } = await import('../src/chat.mjs')
  const t1 = ['✻ Cooked for 9s · done 5:04 PM · 1 shell still running', '────', '❯', '────', '  ⏵⏵ bypass permissions on · 1 shell · ↓ to manage']
  assert.deepEqual(segundoPlanoNaTela(t1), { shells: 1, agentes: [], total: 1, nAgentes: 0, respondendo: false })
  const t2 = ['✻ Waiting for 1 background agent to finish · 2 messages hidden', '❯', '  ⏵⏵ bypass permissions on (shift+tab to cycle) · ↓ to manage', '  ● main', '  ◯ qa-runner  Verificando commit 0a959e… 1m 29s · ↓ 83.0k tokens']
  const r2 = segundoPlanoNaTela(t2)
  assert.equal(r2.total, 1)
  assert.deepEqual(r2.agentes, ['qa-runner: Verificando commit 0a959e…'])
  assert.equal(r2.respondendo, false)
  assert.equal(segundoPlanoNaTela(['✻ Cooking… (12s · esc to interrupt)', '  ⏵⏵ bypass permissions on · 2 shells']).respondendo, true)
  assert.equal(segundoPlanoNaTela(['❯', '  ⏵⏵ bypass permissions on (shift+tab to cycle)']).total, 0)
})


test('promptDoDeploy cita as regras, os comandos e as escolhas', () => {
  const p = promptDoDeploy({
    atividade: { nome: 'deploy pagamentos', titulo: 'Subir !579 e !590', issue: 'https://g/2335' },
    projetos: [{ chave: 'pagamentos-api', pasta: '/p/projects/pagamentos-api', arquivos: { deploy: '/p/projects/pagamentos-api/deploy.md', licoes: '/p/projects/pagamentos-api/licoes.md' }, worktrees: [{ path: '/w/loja-2335', branch: 'loja-2335' }], mrs: [{ iid: 579, url: 'https://g/579' }] }],
    opcoes: { previa: true, thread: true, ritmo: 'de 2 em 2', semEvidencia: false },
    observacoes: 'filas juntas',
    comandoDeploy: "node 'bin/deploy.mjs' --pasta '/a' --por 'deploy' 'deploy pagamentos'",
    comandoEtapa: "node 'bin/etapa.mjs' 'deploy pagamentos'"
  })
  assert.match(p, /\/p\/projects\/pagamentos-api\/deploy\.md/)
  assert.match(p, /\/p\/projects\/pagamentos-api\/licoes\.md/)
  assert.match(p, /'deploy pagamentos' passo <n> andamento\|feito\|pulado\|falhou/)
  assert.match(p, /prévia antes do merge e das ações irreversíveis: sim/)
  assert.match(p, /seguir sem evidência do dev nestes MRs: não/)
  assert.match(p, /ritmo dos jobs: de 2 em 2/)
  assert.match(p, /Observações do usuário: filas juntas/)
  assert.match(p, /MR !579: https:\/\/g\/579/)
  assert.match(p, /Comece agora pelo passo 1/)
})

test('promptDoDeploy com dois projetos pede o projeto no comando', () => {
  const proj = (chave) => ({ chave, pasta: `/p/${chave}`, arquivos: { deploy: `/p/${chave}/deploy.md` } })
  const p = promptDoDeploy({ atividade: { nome: 'a' }, projetos: [proj('x'), proj('y')], comandoDeploy: 'CMD', comandoEtapa: 'ETAPA' })
  assert.match(p, /CMD passo <projeto> <n>/)
})

test('promptDeEnsinar aponta o modelo e a pasta de destino e proíbe deploy', () => {
  const p = promptDeEnsinar({ projeto: 'catalogo-service', repositorio: 'acme/catalogo-service', pastaDestino: '/p/projects/catalogo-service', pastaProjetos: '/p/projects' })
  assert.match(p, /\/p\/projects\/_modelo\//)
  assert.match(p, /grave em \/p\/projects\/catalogo-service\//)
  assert.match(p, /Não faça nenhum deploy/)
})
