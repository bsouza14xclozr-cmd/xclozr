-- API oficial do WhatsApp (Cloud API da Meta) como alternativa à Evolution, número a número.

alter table public.numeros add column if not exists provedor text not null default 'evolution';
alter table public.numeros add column if not exists qualidade text;
alter table public.numeros drop constraint if exists numeros_provedor_ck;
alter table public.numeros add constraint numeros_provedor_ck check (provedor in ('evolution', 'oficial'));

-- Credenciais: só o servidor lê (RLS ligado e nenhuma política para o painel).
create table if not exists public.whatsapp_oficial (
  numero_id uuid primary key references public.numeros(id) on delete cascade,
  dono_id uuid not null references auth.users(id) on delete cascade,
  phone_number_id text not null unique,
  waba_id text,
  token text not null,
  app_secret text,
  atualizado_em timestamptz not null default now()
);
alter table public.whatsapp_oficial enable row level security;
revoke all on public.whatsapp_oficial from anon, authenticated;
