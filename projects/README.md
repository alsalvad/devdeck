# Regras de deploy por projeto

Cada pasta aqui guarda as regras de deploy de um projeto. Quando uma atividade está na etapa
**deploy**, o botão **Fazer deploy** da página abre um chat "deploy" que lê esta pasta e segue o
`deploy.md` do projeto, marcando cada passo na página.

As regras ficam na extensão, sem depender de outro repositório. Quando o fluxo de um projeto mudar,
mude aqui. `pagamentos-api` e `loja-web` são exemplos fictícios: troque pelos seus projetos.

## Arquivos de um projeto

| Arquivo | Para quê |
|---|---|
| `projeto.json` | Dados fixos: nome, repositório no GitLab, id, como mergeia, canal do aviso, APM. A extensão usa `repositorio` para saber de qual projeto é cada worktree. |
| `deploy.md` | O fluxo, em passos. **A seção `## Passos` com títulos `### N. Título` vira a lista de passos da página.** Texto fora dessa seção é contexto para o chat. |
| `licoes.md` | Armadilhas e decisões já tomadas pelo usuário. O chat lê antes de começar. |
| `apm.md` | (opcional) Consultas e linhas de base de monitoramento. |
| `deploys/<data>-<atividade>.md` | Registro de cada deploy feito pelo chat: linha do tempo, decisões, problemas. |

## `projeto.json`

```json
{
  "nome": "pagamentos-api",
  "repositorio": "acme/pagamentos-api",
  "gitlab": { "host": "gitlab.exemplo.com", "id": 101 }
}
```

- `repositorio` é o caminho do projeto no GitLab. A extensão lê o remoto `origin` de cada worktree
  (`git@gitlab.exemplo.com:<repositorio>.git`) e é assim que casa o worktree com esta pasta. Sem
  remoto que case, vale o nome do repositório igual ao nome da pasta.
- Os outros campos são livres e servem ao chat.

## Projeto novo

Na janela **Fazer deploy**, um projeto sem pasta aqui mostra **Ensinar o fluxo deste projeto**. Esse
botão abre um chat que entrevista você e escreve a pasta a partir de `_modelo/`. Também dá para
copiar `_modelo/` à mão.

## Regras que valem para todo projeto

- Nada irreversível sem prévia, a menos que o usuário tenha liberado (merge, job de produção,
  aviso no canal do time, fechar issue).
- O chat para e pergunta quando o fluxo manda parar, e marca isso na página (`precisa`).
- Nunca inventar: se a regra não diz e o usuário não decidiu, perguntar.
- No fim, registrar o deploy em `deploys/` e mostrar ao usuário as lições novas antes de mudar
  `licoes.md`.
