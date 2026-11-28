# Servidores estilo Discord (canais, categorias, cargos e webhooks)

O app agora funciona com **servidores** em vez de grupos: cada servidor tem ícone próprio,
categorias (seções), canais de texto e de voz, sistema de cargos com permissões, convite por
código e webhooks por canal — igual ao Discord. A função de "criar grupo" foi removida; no lugar
dela existe "criar/entrar em servidor". Mensagens diretas (1:1) continuam existindo normalmente.

## 1. Rodar o SQL

- **Projeto novo**: rode o `supabase.sql` inteiro no SQL editor do Supabase. Ele já inclui tudo
  (perfis, amizades, mensagens, servidores, categorias, cargos e webhooks) em um arquivo só.
- **Projeto que já tinha só `migration_servers.sql` rodado** (servidores básicos sem cargos):
  rode agora o `migration_discord.sql`. Ele adiciona categorias, canais de voz, cargos e
  permissões, e troca as checagens de "só o dono pode" por um sistema de permissões de cargo
  (o dono continua podendo fazer tudo sempre).

Isso cria/atualiza:
- `categories` (seções dentro do servidor, com posição e nome editável)
- `conversations.channel_type` (`text` ou `voice`) e `conversations.category_id`
- `roles` e `member_roles` (cargos por servidor, com cor, posição e permissões)
- as funções `create_category`, `rename_category`, `delete_category`, `set_channel_category`,
  `create_role`, `update_role`, `delete_role`, `reorder_role`, `assign_role`, `unassign_role`,
  `kick_member`, `delete_server`, além de atualizar `create_channel`, `create_server`,
  `rename_channel`, `delete_channel`, `set_server_icon`, `rename_server` e `regenerate_invite`
  para usarem o sistema de permissões.

### Permissões de cargo

Cada cargo tem um conjunto de permissões (igual Discord, simplificado):

| Permissão | O que libera |
|---|---|
| Administrator | Libera tudo, ignora as outras checagens |
| Manage Server | Renomear o servidor, trocar ícone, gerar novo convite, apagar o servidor |
| Manage Channels | Criar/renomear/apagar canais e categorias, mover canal de categoria |
| Manage Roles | Criar/editar/apagar cargos, atribuir cargo a membros |
| Kick Members | Remover um membro do servidor |
| Manage Webhooks | Criar/apagar webhooks |

Todo mundo tem implicitamente o cargo `@everyone` (não aparece pra atribuir, mas dá pra editar
as permissões padrão dele em Configurações do Servidor > Cargos). O dono do servidor sempre pode
tudo, não importa os cargos que tem.

Isso é por servidor inteiro (não por canal individual) — não tem "permission overwrite" por
canal como o Discord tem; é uma versão mais simples, só com permissões gerais do servidor.

## 2. Variável de ambiente: `SUPABASE_SERVICE_ROLE_KEY`

Os webhooks funcionam como no Discord: qualquer serviço externo pode mandar um POST pra uma URL
e a mensagem aparece no canal, sem ninguém logado. Como não tem sessão de usuário nesse POST, a
rota `app/api/webhooks/[token]/route.js` usa a **service role key** do Supabase (que ignora as
regras de RLS) pra gravar a mensagem.

1. No Supabase: Project Settings > API > `service_role` (secret).
2. Adicione no `.env.local` (e nas variáveis de ambiente da Vercel/host que você usa):

```
SUPABASE_SERVICE_ROLE_KEY=sua-service-role-key-aqui
```

Importante: essa variável **não** pode começar com `NEXT_PUBLIC_`. Se começar, ela vai parar
no navegador de qualquer pessoa que abrir o site, e isso dá acesso total ao banco pra qualquer
um. Ela só é usada em `lib/supabaseAdmin.js`, que só roda no servidor.

## 3. Como usar

- **Criar servidor**: clique no `+` embaixo da lista de servidores (barra da esquerda).
- **Entrar em servidor**: mesmo botão `+`, aba "Join", com o código de convite.
- **Canais e categorias**: clique no nome do servidor (topo da barra de canais) pra ver o menu
  de "Invite People" / "Server Settings", ou use os botões "+ Channel" / "+ Category" no fim da
  lista (só aparecem pra quem tem permissão de Manage Channels). Passe o mouse num canal ou
  categoria pra ver o menu de editar/apagar.
- **Canal de voz**: clicar nele já entra na chamada direto (reaproveita o sistema de chamada que
  já existia). O número de pessoas conectadas aparece do lado do nome do canal.
- **Cargos**: servidor > engrenagem > aba "Roles". Cria cargo, escolhe cor, liga/desliga
  permissões, reordena com as setinhas.
- **Membros / kick**: aba "Members" na mesma tela, dá pra atribuir/remover cargo de cada membro
  e, com permissão de Kick Members, remover alguém do servidor.
- **Webhooks**: aba "Webhooks", escolha o canal de texto e crie. Isso gera uma URL tipo:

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
  "avatar_url": "opcional, troca o ícone só nessa mensagem"
}
```

A mensagem aparece no canal com uma tag "APP" ao lado do nome, do mesmo jeito que o Discord
mostra mensagens de webhook/bot.

## 4. O que não foi feito (pra não inflar demais o escopo)

- Permissão por canal individual (overwrite) — hoje é só por servidor inteiro.
- Lista de "quem está online" por servidor inteiro é feita com presence em tempo real; ela zera
  ao recarregar a página até a conexão de novo ser estabelecida (normal, é assim que presence
  funciona).
- Mensagens diretas em grupo (3+ pessoas sem ser servidor) foram removidas de propósito — pediu
  pra trocar grupos por servidores.
