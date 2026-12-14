# Atividades (extensão do VS Code)

Organiza o trabalho por **atividade** (uma issue, por exemplo `loja-123`) em vez de por projeto.
A barra lateral do VS Code (ícone **Atividades**) lista as atividades e, numa aba ao lado, mostra para cada uma os worktrees de cada projeto que ela usa
e os chats do Claude Code que trabalham nela.

- **Nova atividade**: cria a atividade e procura sozinha worktrees que já existem sobre ela.
  Cada achado aparece como *Sugerido*, com o motivo, para você **Vincular** ou **Ignorar**.
- **Criar worktree**: cria, em qualquer repositório, um worktree com o nome da atividade (`git worktree add`) e já vincula.
- **Vincular worktree existente**: escolhe qualquer worktree dos seus repositórios e vincula.
- Cada worktree vinculado mostra a situação do Claude que roda nele e tem **Chat** (o Claude daquele
  worktree, na própria página), **Terminal** (um terminal do VS Code na pasta) e **Abrir pasta** (janela nova).

## Chats

A atividade tem as abas **Projetos** (worktrees vinculados, sugestões, criar e vincular), **Chats**, **Histórico** e **Arquivos**. **Abrir chat orquestrador**, na aba Projetos, leva à aba Chats e foca o orquestrador (ou abre um, se não houver). Os chats ficam sempre na página, cada um numa aba com **×** para fechar. Cada chat é um Claude Code rodando
num terminal da própria extensão, e pode ser visto de dois jeitos (botões ao lado das abas):

- **Interface**: cópia em texto da tela (atualizada a cada 1 s), caixa de mensagem, botões para as
  opções que o Claude oferece (permissões, escolhas, menus de setas) e **Esc**.
- **Terminal**: o terminal de verdade (xterm), com cores, teclado e mouse.

**Terminal do VS Code** espelha o mesmo processo num terminal nativo do VS Code, numa aba do editor.
Trocar de vista ou espelhar não fecha nem abre outro Claude: é sempre o mesmo processo.

O chat **orquestrador** roda na pasta dos dados e recebe no início a lista de worktrees da atividade
(com `--add-dir` para cada um). O **Chat** de um worktree roda dentro dele. Cada chat é aberto com
`--session-id`: se o VS Code fechar, **Retomar** abre de novo a mesma conversa (`--resume`).

## Como a extensão enxerga o ambiente

Sem ferramenta externa: tudo vem do `git`.

- **Aba Projetos** (no topo da lista, ao lado de **Atividades**): **+ Novo projeto** abre a escolha de
  pasta; escolha a pasta do projeto (um repositório git; uma subpasta ou um worktree dele também serve,
  a extensão acha o repositório principal). Os projetos ficam em `atividades.projetos`. Cada projeto
  mostra os checkouts (principal e worktrees), a branch, as atividades que usam cada um e a situação do
  Claude, com **Terminal** e **Abrir pasta**. **Remover da lista** não apaga nada do disco.
- **Pastas de projetos** (`atividades.pastasDeProjetos`, ou o botão **Pastas de projetos…**): a extensão
  procura repositórios git nelas, até 2 níveis abaixo, e também nas pastas abertas na janela.
- Para cada repositório, `git worktree list` dá o checkout principal e os worktrees.
- Worktrees novos vão para `~/worktrees/<repositório>/<atividade>` (ou `atividades.pastaWorktrees`).

## Como a busca de worktrees decide

Para `loja-1042`, o número é `1042` (comparado como número inteiro, então `10420` não casa):

1. o nome do worktree contém `1042`;
2. a branch contém `1042`.

## Uso do plano

O rodapé da lista mostra o uso do plano do Claude (Pro/Max): a janela da **sessão** (5 h) e a da
**semana**, com a porcentagem usada e quanto falta para zerar (amarelo a partir de 75%, vermelho a
partir de 90%). Os números vêm do próprio Claude Code, que os manda à *statusline* a cada resposta:
os chats da extensão rodam com `--settings` apontando para `bin/statusline.mjs`, que grava o uso em
`<pasta>/.uso/claude.json` e repassa a entrada para a statusline que você já usa (do projeto ou do
usuário), então o rodapé do terminal não muda. Não há consulta extra à Anthropic: sem chat aberto,
fica o último valor conhecido. Com chave de API (sem plano) não existe esse dado. O formato não é
API documentada.

## Onde ficam os dados

Numa pasta (`atividades.pasta`, por padrão `~/atividades`):

| Arquivo | O que tem |
|---|---|
| `atividades.json` | a lista de atividades (JSON legível; um agente pode ler) |
| `.progresso/<atividade>.json` | as etapas de cada atividade |
| `.deploys/<atividade>.json` | o andamento do deploy |
| `.pedidos/*.json` | pedidos dos chats (criar atividade, vincular worktree) |

Cada mudança é gravada meio segundo depois. A extensão só grava se o arquivo ainda for o que a página
conhece; se ele mudou por fora, a página recebe o novo conteúdo e nada se perde.

**Exportar** (em ⚙ Configurações › Dados, ou o comando *Atividades: Exportar para JSON…*) junta atividades, etapas e
deploys num JSON só. **Importar** aceita esse JSON (ou um `atividades.json`) e pergunta se é para
**Mesclar** (entram só as atividades de nome novo) ou **Substituir** (a lista passa a ser a do arquivo).

## Instalar (desenvolvimento)

Precisa do VS Code 1.90 ou mais novo, do `git` e do [Claude Code](https://docs.anthropic.com/claude-code) (`claude` no PATH).

```sh
npm install
```

Depois, abra esta pasta no VS Code e aperte **F5** (*Executar extensão*): abre uma janela nova com a
extensão carregada. Clique no ícone **Atividades** da barra de atividades (à esquerda): a lista
(abas **Atividades** e **Projetos**) fica na barra lateral, que você redimensiona como qualquer outra,
e o conteúdo da atividade ou do projeto escolhido abre ao lado, numa aba da área do editor, ocupando o
resto da janela. Clicar em outro item troca o conteúdo; clicar de novo traz a aba de volta se ela foi
fechada.

Para instalar de vez: `npx @vscode/vsce package` gera um `.vsix`; instale com
*Extensions: Install from VSIX…*.

A extensão não compila nada nativo: o terminal dos chats usa o `node-pty` que vem dentro do VS Code.

## Configurações

A engrenagem (⚙) ao lado das abas, ou o comando *Atividades: Configurações*, abre a tela de
configuração: o executável do Claude Code (com **Procurar…** e **Testar**, que roda
`claude --version`), a opção de pular os pedidos de permissão (`--dangerously-skip-permissions`),
outros argumentos e as pastas. Se o Claude Code não for encontrado, a lista mostra um aviso com
**Configurar**.

Sem caminho configurado, a extensão procura o `claude` no PATH e onde os instaladores o põem
(`~/.local/bin`, `~/.claude/local`, `%APPDATA%\npm` no Windows, `/usr/local/bin` e
`/opt/homebrew/bin` no Linux/macOS). Os comandos que os chats rodam (`bin/*.mjs`) usam o `node` do
PATH ou, sem ele, o próprio VS Code como Node (`ELECTRON_RUN_AS_NODE=1`): Node.js instalado não é
obrigatório. Funciona em Windows, Linux e macOS.

Tudo fica nas configurações do VS Code (usuário):

| Configuração | Para quê |
|---|---|
| `atividades.pasta` | pasta dos dados (vazio: `~/atividades`) |
| `atividades.pastasDeProjetos` | onde procurar repositórios git |
| `atividades.incluirPastasAbertas` | procurar também nas pastas abertas na janela (padrão: sim) |
| `atividades.pastaWorktrees` | onde criar worktrees novos (vazio: `~/worktrees`) |
| `atividades.claude.comando` | comando do Claude Code (padrão: `claude`) |
| `atividades.claude.argumentos` | argumentos extras para todo chat, por exemplo `["--permission-mode", "acceptEdits"]` |
| `atividades.links` | endereço local de cada projeto (ver abaixo) |

### Link de cada worktree

A tabela de projetos tem a coluna **Link**, com **Abrir ↗** e **Copiar**. O endereço vem de um modelo
por projeto (nome do repositório), em `atividades.links`:

```json
"atividades.links": {
  "loja-web": "http://{worktree}.{loja}.loja.localhost",
  "pagamentos-api": "http://{worktree}.pagamentos.localhost"
}
```

`{worktree}` é o nome da pasta do worktree. `{loja}` é o campo **Loja** da atividade, que aparece quando
algum modelo o usa. Projeto sem modelo fica sem link.

## Testes

```sh
npm test
```

Cobrem a busca, o formato e o salvamento dos dados, exportar/importar, o ambiente git (com repositórios
de verdade numa pasta temporária), os terminais (com um pty falso), os handlers da página e os comandos
de `bin/`.

## Andamento da atividade

- **Etapas** no topo de cada atividade: estudo/análise, planejamento, desenvolvimento, testes,
  code review, homologação, deploy e teste final. Clique numa etapa para marcá-la como atual,
  concluída ou pulada, ou para deixar uma nota; **Marcar bloqueada** sinaliza atividade parada.
  A etapa atual aparece como rótulo na lista da esquerda.
- **A IA atualiza sozinha**: o prompt dos chats ensina o comando
  `node bin/etapa.mjs --pasta <pasta> --por <chat> <atividade> etapa|avancar|resumo|bloquear …`.
  Chats abertos antes disso aprendem pelo botão **Ensinar comandos ao orquestrador**.
- **Histórico**: os pedidos e respostas das conversas do Claude Code (`~/.claude/projects`) de cada
  worktree (só na branch do worktree) e dos chats da atividade, junto com as mudanças de etapa.
- **Arquivos**: o que mudou em cada worktree desde a branch base (`origin/HEAD`, ou
  main/master/develop), commitado ou não, com linhas +/− e botão para abrir o arquivo no VS Code.

## Nova atividade

O botão **+ Nova atividade** abre uma janela com dois caminhos:

- **Criar**: com nome (obrigatório), descrição e link da issue. A atividade é criada na hora.
- **Criar com a IA**: você descreve o que quer fazer e a extensão abre um Claude (num terminal do
  VS Code, até a atividade existir). Ele define o que faltar e registra a atividade com
  `node bin/atividade.mjs --pasta <pasta> --pedido <id> criar --nome N --descricao "…" --issue URL`.
  O comando deixa um pedido em `<pasta>/.pedidos/`; a página cria a atividade e o chat vira o
  orquestrador dela.

O orquestrador vincula sozinho o worktree de cada projeto em que for trabalhar:
`node bin/atividade.mjs --pasta <pasta> vincular --atividade <nome> --path <caminho do worktree>`.
O comando recusa um caminho que não seja a raiz de um checkout git.

## Lista de atividades

Ao lado do nome de cada atividade:

- **ícone amarelo girando**: algum Claude dela está trabalhando;
- **check azul**: nenhum trabalha nem espera você, e algum terminou;
- **olho roxo**: o chat terminou de responder, mas um shell ou subagente segue em segundo plano;
- **bolinha amarela**: algum Claude espera você.

O estado é lido da tela de cada chat (o rodapé do Claude Code: "esc to interrupt", opções numeradas,
"· 1 shell ·"). Esse formato não é documentado e pode mudar.

## Remover atividade

O botão pede confirmação, com três saídas:

- **Cancelar**.
- **Remover**: só tira a atividade da lista. Worktrees, chats e andamento continuam.
- **Remover e excluir tudo**: fecha os chats, exclui os worktrees (`git worktree remove`, sem `--force`)
  e apaga o andamento. Nunca são excluídos o checkout principal, um worktree vinculado a outra
  atividade, nem um worktree com arquivos sem commit. Commits que não estão em nenhum remoto pedem
  uma segunda confirmação. A branch continua no git.

## Deploy

Quando a etapa atual é **deploy**, a página mostra **Fazer deploy**. As regras de cada projeto ficam
em `projects/<projeto>/` (ver `projects/README.md`); `pagamentos-api` e `loja-web` são exemplos
fictícios. O chat **deploy** segue o `deploy.md` do projeto e marca cada passo com
`node bin/deploy.mjs …`. A extensão não faz nenhuma ação de deploy: quem age é o chat.

## Limites conhecidos

- Os chats vivem enquanto a janela do VS Code está aberta. Ao reabrir, use **Retomar**.
- Fechar o painel não fecha os chats; fechar a janela fecha.
- A cópia em texto (vista Interface) não tem cores e mostra as últimas 400 linhas.
- O histórico e o estado dos chats dependem de formatos do Claude Code que não são API documentada.
- O visual foi pensado para temas escuros; temas claros funcionam, mas com contraste pior em partes.
