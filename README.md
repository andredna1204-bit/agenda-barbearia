# Agenda Barbearia

Site de agendamento para barbearia: link para o cliente marcar horário e área do barbeiro com login.

- **Cliente:** `https://SEU-SITE/` (ou `https://SEU-SITE/link-da-barbearia`)
- **Barbeiro:** `https://SEU-SITE/admin`

Feito com HTML/JS simples (sem build), Supabase (banco e login) e Vercel (hospedagem).

## Como colocar no ar

### 1. Supabase (banco de dados e login)
1. Em supabase.com, crie um projeto (região: South America, São Paulo). Guarde a senha do banco num lugar seguro.
2. No menu, abra **SQL Editor**, cole todo o conteúdo de `supabase/setup.sql` e clique em **Run**.
3. Abra **Authentication > Users > Add user > Create new user**: e-mail e senha do barbeiro, com **Auto Confirm User** marcado.
4. Volte ao **SQL Editor**, cole `supabase/minha-barbearia.sql`, troque o e-mail (e, se quiser, nome e link) e clique em **Run**.
5. Em **Project Settings > API**, copie a **Project URL** e a chave **anon / publishable**.
   Nunca use nem compartilhe a chave **service_role / secret**.
6. Cole as duas no arquivo `config.js`.

### 2. Vercel (link público)
1. Em vercel.com, entre com o GitHub e clique em **Add New > Project**.
2. Escolha o repositório `agenda-barbearia` e clique em **Deploy** (não precisa mudar nada).
3. O link sai algo como `agenda-barbearia.vercel.app`. Cada mudança enviada ao GitHub atualiza o site sozinha.

### 3. Recomendado no Supabase
- **Authentication > Sign In / Providers > Email:** desligue **Allow new users to sign up**, para ninguém criar conta sozinho.
- **Authentication > URL Configuration:** em **Site URL**, coloque o link da Vercel.

## Arquivos
| Arquivo | O que é |
|---|---|
| `index.html`, `cliente.js` | Página do cliente |
| `admin.html`, `admin.js` | Área do barbeiro |
| `shared.js`, `style.css` | Funções e visual compartilhados |
| `config.js` | Endereço e chave pública do Supabase |
| `supabase/setup.sql` | Tabelas, regras de acesso e funções de agendamento |
| `supabase/permissoes.sql` | Só as permissões das tabelas (já incluídas no `setup.sql`) |
| `supabase/minha-barbearia.sql` | Cria a primeira barbearia |
| `vercel.json` | Rotas (`/admin` e `/link-da-barbearia`) |

## Segurança
- Clientes só leem barbearia, serviços ativos e expediente. Não veem nomes nem telefones de ninguém.
- Agendar é feito por uma função no banco que confere se o horário está livre; o banco também impede dois agendamentos no mesmo horário.
- Só o dono da barbearia (login) vê e altera agendamentos, serviços, horários e folgas.
