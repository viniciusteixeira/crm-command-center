# CRM Command Center

[English](./README.md)

Console de operação para um time de CRM em apostas online. Ele roda SQL no data warehouse em
intervalos definidos, transforma o resultado em alertas (um saque grande, queda no depósito da
hora, jogador drenando a casa), deduplica, escreve um resumo curto com a Claude e entrega no
Slack, Telegram, WhatsApp, e-mail ou webhook.

Regras, queries, cadências e canais são linhas no Postgres, editáveis pela interface. Um alerta
novo é uma query nova mais uma regra nova, sem deploy.

A parte de WhatsApp virou uma área própria: pareamento de números, disparo em massa pela
Evolution API e uma caixa de entrada para a API oficial da Meta.

## O que tem

- Motor de regras com três avaliadores: `deviation`, `threshold` e `topN`.
- Dedup por caso: o alerta só se repete quando valor ou severidade mudam.
- Queries como dado, com placeholders, editor Monaco, preview, cache e trava que aceita só
  `SELECT` / `WITH`.
- Fontes Databricks SQL e BigQuery, com credenciais criptografadas no banco.
- Agendamento por regra (cada regra ativa vira um job repetível no BullMQ).
- Notificações consolidadas por severidade nos canais escolhidos em cada regra.
- WhatsApp: pareamento por QR (Baileys), Evolution API com até 10 números, rodízio no disparo,
  templates nomeados, histórico e exportação de contatos de grupos; caixa de entrada da API
  oficial da Meta.
- Perfis `admin` e `viewer`, aplicados na API e na interface.

## Como rodar

Precisa de Node 20+ e Docker.

```bash
cp .env.example .env        # preencha APP_SECRET, JWT_SECRET e ADMIN_PASSWORD
docker compose up -d        # Postgres, Redis e Mailpit
npm install
npm run build -w @crm/shared
npm run db:deploy
npm run db:seed
npm run dev                 # API :3333, worker, web :5175
```

Acesse http://localhost:5175 com `ADMIN_EMAIL` / `ADMIN_PASSWORD` do seu `.env`.

As queries do seed usam marcas, catálogos e projetos fictícios e esperam as tabelas descritas em
[docs/rules-and-queries.md](./docs/rules-and-queries.md). Ajuste para o seu warehouse e cadastre as
conexões em **Fontes de Dados**.

## Segurança

- `.env`, `credentials/` e a sessão do WhatsApp ficam fora do git.
- Segredos de fontes e canais são criptografados (AES-256-GCM) e a API só devolve versões mascaradas.
- O SQL digitado na interface é limitado a `SELECT` / `WITH`. Use credenciais somente leitura.
- O canal não oficial do WhatsApp usa o WhatsApp Web via Baileys e pode causar banimento do
  número. Use um chip dedicado e volumes baixos.

## Licença

MIT
