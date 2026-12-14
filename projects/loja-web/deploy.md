# Deploy: loja-web

Projeto fictício, de exemplo: um site estático. O merge na `main` já publica o site; o deploy é
mergear e conferir a página.

## Passos

### 1. Conferir o MR

Pipeline verde e aprovação. Se faltar algo, mostrar ao usuário e parar.

### 2. Mergear

Merge commit na `main`.

### 3. Conferir o site

Esperar a pipeline de publicação e abrir a página alterada. Se não mudou depois de 10 minutos,
avisar o usuário.

### 4. Registrar

Anotar em `deploys/<data>-<atividade>.md` o que subiu.
