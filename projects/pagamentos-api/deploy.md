# Deploy: pagamentos-api

Projeto fictício, de exemplo. Uma API pequena com um ambiente só. O deploy é: juntar os MRs na
`main`, criar a release e conferir o endpoint de saúde.

## Antes de começar

- Ler `licoes.md`.
- Confirmar com o usuário quais MRs entram.

## Passos

### 1. Conferir os MRs

Pipeline verde e pelo menos uma aprovação em cada MR. Se faltar algo, mostrar ao usuário e parar
(`precisa`).

### 2. Mergear

Squash, um MR por vez, na ordem que o usuário escolher.

### 3. Criar a release

Criar a release no GitLab a partir da `main`, com as notas geradas pelos títulos dos MRs. Mostrar a
prévia das notas antes de criar.

### 4. Conferir a saúde

Esperar a pipeline da release terminar e abrir o endpoint de `saude` do `projeto.json`. Resposta
diferente de 200: avisar o usuário e parar.

### 5. Registrar

Escrever `deploys/<data>-<atividade>.md` com o que subiu e mostrar ao usuário as lições novas antes
de mudar `licoes.md`.
