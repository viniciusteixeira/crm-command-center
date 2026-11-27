# CRM Command Center

[![CI](https://github.com/viniciusteixeira/crm-command-center/actions/workflows/ci.yml/badge.svg)](https://github.com/viniciusteixeira/crm-command-center/actions/workflows/ci.yml)

[Read in English](./README.md)

Console de operação que transforma **SQL do data warehouse em alertas priorizados e sem
repetição** para um time de CRM em apostas online (iGaming). Ele monitora os dados, avisa a pessoa
certa no canal certo quando algo foge do normal e mantém o ruído baixo para o time continuar lendo.

## Telas

Os dados são fictícios: uma campanha de abuso de bônus simulada localmente.

| Dashboard | Alertas |
| --- | --- |
| ![Dashboard com alertas por hora](./docs/screenshots/dashboard.png) | ![Lista de alertas com severidade e status](./docs/screenshots/alerts.png) |
| **Regras** (configuração em JSON) | **Queries** (editor SQL) |
| ![Editor de regra](./docs/screenshots/rules.png) | ![Editor de query](./docs/screenshots/queries.png) |

**Canais:** um canal fictício de cada tipo (Slack, Telegram, e-mail, WhatsApp, webhook), com segredos mascarados.

![Canais de notificação](./docs/screenshots/channels.png)

## O problema

- **O dinheiro anda mais rápido que o relatório.** Abuso de bônus, saque relâmpago e multi-contas
  acontecem em minutos. Quando o BI do dia seguinte mostra, o prejuízo já foi sacado.
- **Quedas silenciosas.** Um gateway de pagamento instável ou uma jornada de CRM parada derrubam o
  depósito da hora e ninguém percebe até o fechamento.
- **Ruído.** Queries agendadas "na mão" repetem o mesmo alerta a cada execução, em vários grupos,
  sem prioridade. O time para de ler.

A solução é um pipeline pequeno e explícito: consulta, avaliação, deduplicação, resumo e roteamento.
Regras e queries são **dados editáveis na interface**: um alerta novo é uma query nova mais uma
regra nova, sem deploy.

## Como funciona

1. O **scheduler** cria um job repetível no BullMQ para cada regra ativa, com o cron da própria regra.
2. O **worker** renderiza a query (`{{catalog}}`, `{{start}}`, `{{end}}`), confirma que ela é só
   leitura, executa na fonte certa (Databricks ou BigQuery) e guarda o resultado em cache no Redis.
3. O **motor de regras** aplica um de três avaliadores e converte o valor em severidade:
   `deviation` (valor atual contra o esperado), `threshold` (limite por linha) e `topN` (as N
   primeiras linhas de uma query ordenada).
4. A **deduplicação** compara com a última versão do caso. Mesmo caso e mesma versão: descarta.
5. Alertas novos ou alterados são salvos, agrupados em um resumo por severidade e enfileirados.
6. Um worker de notificação pede um resumo curto à Claude e entrega nos canais escolhidos na regra
   (Slack, Telegram, WhatsApp, e-mail ou webhook).

## Decisões de projeto

- **Regras e queries como dados**, validadas por um schema Zod compartilhado entre API e interface.
- **Dedup por versão do caso, não por janela de tempo.** Uma impressão digital de severidade,
  métrica e valores arredondados só muda quando o caso muda, então um caso que piora é avisado de
  novo e um estável não.
- **Um job por regra**, com cadência própria, isolamento de falhas e retentativas do BullMQ.
- **Trava de SQL somente leitura** (`SELECT` / `WITH`, uma instrução) e placeholders sanitizados.
  Ainda assim, use credenciais somente leitura nas fontes.
- **Segredos criptografados** (AES-256-GCM) e devolvidos mascarados pela API.
- **A IA só resume.** O modelo recebe um payload pequeno e escreve duas linhas; quem decide se é
  alerta é o motor de regras.

Mais detalhes em [docs/architecture.md](./docs/architecture.md) e
[docs/rules-and-queries.md](./docs/rules-and-queries.md).

## Como rodar

Precisa de Node 20+ e Docker.

```bash
cp .env.example .env          # preencha APP_SECRET, JWT_SECRET (openssl rand -hex 32) e ADMIN_PASSWORD
docker compose up -d          # Postgres, Redis e Mailpit
npm install
npm run db:generate
npm run build -w @crm/shared
npm run db:deploy
npm run db:seed
npm run dev                   # API :3333, worker, web :5175
```

Acesse http://localhost:5175 com `ADMIN_EMAIL` / `ADMIN_PASSWORD` do seu `.env`.

O app sobe sem credenciais de warehouse, mas as queries do seed precisam de uma fonte para rodar.
Cadastre a conexão em **Fontes de Dados**. As marcas, catálogos e projetos do seed são fictícios
(`brand_a`, `brand_b`, `demo_*`) e as tabelas esperadas estão em
[docs/rules-and-queries.md](./docs/rules-and-queries.md). Todas as regras do seed começam
**desativadas**.

## Testes

```bash
npm test         # motor de regras, trava de SQL, severidade e impressão digital de dedup
npm run build    # typecheck e build de todos os workspaces
```

## Segurança

- `.env`, `credentials/` e a sessão do WhatsApp ficam fora do git.
- Segredos de fontes e canais são criptografados e a API só devolve versões mascaradas.
- O SQL digitado na interface é limitado a leitura. Use credenciais somente leitura.
- O canal não oficial do WhatsApp usa o WhatsApp Web via Baileys e pode causar banimento do número.
  Use um chip dedicado e volumes baixos.

## Licença

[MIT](./LICENSE)
