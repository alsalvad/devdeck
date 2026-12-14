# Design: extensão Atividades

## Por quê

Uma issue costuma envolver vários repositórios (front, API, serviços). Abrir um chat por projeto
espalha o trabalho. A interface organiza por atividade e mostra os projetos de cada uma, com os chats
do Claude que trabalham nela.

## Origem

Começou como plugin de outro editor e foi migrada para o VS Code (13/12/2026). O que mudou:

- **Lista na barra lateral, conteúdo na área do editor.** Duas webviews rodam a mesma página em modos diferentes (`lista` e `conteudo`): a lista diz o que mostrar (`ui.mostrar`) e o conteúdo acompanha. A largura da barra lateral não tem API (e os comandos de redimensionar do VS Code agem sobre o editor), por isso o conteúdo não mora nela; o "banco de dados"
  continua um JSON legível, agora numa pasta própria, com exportar e importar.
- **Chats sempre na página.** Não existe mais a opção de abrir os chats em abas do editor: cada chat
  é um Claude Code num pty da extensão, visto como **Interface** (cópia em texto + botões) ou
  **Terminal** (xterm na página), e pode ser espelhado num terminal nativo do VS Code.
- **O ambiente vem do git.** Sem CLI externa: repositórios achados nas pastas de projetos,
  `git worktree list/add/remove`.
- **Estado dos chats lido da tela.** Sem API de status de agentes: o rodapé do Claude Code diz se ele
  trabalha, espera uma escolha ou terminou.

## Arquitetura

```
extension.cjs            entrada (CommonJS) → src/extensao.mjs
src/extensao.mjs         comandos, painel, ponte de mensagens, espelho em terminal nativo
src/handlers.mjs         cada pedido da página (sem vscode: testável)
src/terminais.mjs        pty + tela headless (xterm) de cada chat
src/ambiente.mjs         repositórios e worktrees pelo git
src/dados.mjs            atividades.json, salvar, exportar, importar
src/*.mjs                busca, etapas, histórico, arquivos, deploy (puros)
media/                   a página (webview): app.js, ponte.js, terminal.js, modelo.js, links.js
bin/                     comandos que os chats rodam (etapas, pedidos, deploy)
projects/                regras de deploy por projeto
```

- A página fala com a extensão só por mensagens (`ponte.pedir(nome, dados)` → `handlers[nome]`).
- O pty é o `node-pty` que vem no VS Code (`vscode.env.appRoot/node_modules.asar/node-pty`): nada
  nativo para compilar.
- Cada chat tem uma tela headless (`@xterm/headless`): dela saem a cópia em texto, as opções e o
  estado, e a reapresentação da tela (`@xterm/addon-serialize`) quando o xterm da página ou um
  terminal nativo se liga ao chat.
- Os chats não escrevem no `atividades.json`: deixam pedidos em `.pedidos/`, que a página aplica.
  Etapas e deploy ficam em arquivos próprios, gravados direto pelos comandos de `bin/`.

## Fora desta etapa

Tema claro caprichado, status dos agentes do Claude que não
foram abertos pela extensão, issue/comentário de worktree na busca.
