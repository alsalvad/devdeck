# Deploy: <projeto>

Contexto em poucas linhas: o que o projeto é, onde roda, de onde sai a versão (tag, branch).

## Antes de começar

- Ler `licoes.md`.
- Confirmar quais MRs entram.

## Passos

### 1. Validar os MRs

Pipeline verde, aprovação, sem conflito, sem discussão aberta, sem draft, evidência do dev e
permissão de merge. Item falho: mostrar ao usuário e parar.

### 2. Mergear

Como o projeto mergeia (squash ou não). Prévia antes, se pedida.

### 3. Gerar a versão

Tag ou pipeline que gera o que vai para produção.

### 4. Subir para produção

Jobs, ordem, ritmo e o que conferir depois de cada um.

### 5. Teste final

O que medir para dizer que está saudável, e onde deixar a evidência.

### 6. Registrar

Escrever `deploys/<data>-<atividade>.md` e propor lições para `licoes.md`.
