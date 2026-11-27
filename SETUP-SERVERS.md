# Servidores, canais e webhooks

Essa versao adiciona servidores (estilo Discord): icone proprio, varios canais de texto dentro
de cada servidor, convite por codigo e webhooks customizaveis por canal. Os perfis das pessoas
nao mudaram em nada.

## 1. Rodar o SQL novo

No SQL editor do Supabase, rode o arquivo `migration_servers.sql` (ou cole o trecho
"servers, channels and webhooks" que ja foi adicionado no fim do `supabase.sql`). Cria as
tabelas `servers`, `server_members`, `webhooks`, adiciona colunas em `conversations` e
`messages`, e as funcoes `create_server`, `join_server`, `leave_server`, `create_channel`,
`rename_channel`, `delete_channel`, `set_server_icon`, `rename_server`, `regenerate_invite`.

## 2. Variavel de ambiente nova: `SUPABASE_SERVICE_ROLE_KEY`

Os webhooks funcionam como no Discord: qualquer serviço externo pode mandar um POST pra uma URL
e a mensagem aparece no canal, sem ninguem logado. Como nao tem sessao de usuario nesse POST, a
rota `app/api/webhooks/[token]/route.js` usa a **service role key** do Supabase (que ignora as
regras de RLS) pra gravar a mensagem.

1. No Supabase: Project Settings > API > `service_role` (secret).
2. Adicione no `.env.local` (e nas variaveis de ambiente da Vercel/host que voce usa):

```
SUPABASE_SERVICE_ROLE_KEY=sua-service-role-key-aqui
```

Importante: essa variavel **nao** pode comecar com `NEXT_PUBLIC_`. Se comecar, ela vai parar
no navegador de qualquer pessoa que abrir o site, e isso da acesso total ao banco pra qualquer
um. Ela so e usada em `lib/supabaseAdmin.js`, que so roda no servidor.

## 3. Como usar um webhook

Dentro de um servidor, clique no servidor > engrenagem > aba "Webhooks", escolha o canal e crie
um. Isso gera uma URL tipo:

```
https://seu-app.vercel.app/api/webhooks/<token>
```

Qualquer serviço (um bot, um script, um CI) pode mandar uma mensagem com:

```
POST /api/webhooks/<token>
Content-Type: application/json

{
  "content": "texto da mensagem",
  "username": "opcional, troca o nome só nessa mensagem",
  "avatar_url": "opcional, troca o icone só nessa mensagem"
}
```

A mensagem aparece no canal com uma tag "APP" ao lado do nome, do mesmo jeito que o Discord
mostra mensagens de webhook/bot.

## 4. O resto

Nao precisa mexer em mais nada: canais reusam toda a infra de mensagens/realtime/chamada que
ja existia pros grupos, só que marcados com `server_id`. Quem sai do servidor some do canal,
quem entra com o convite ve o historico inteiro (igual Discord).
