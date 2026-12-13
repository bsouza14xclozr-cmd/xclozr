-- Músicas personalizadas: o funil cria o pedido (bloco Integração), a IA escreve a letra,
-- o script do Tampermonkey gera no Suno e a função "musica" entrega o áudio no WhatsApp.
create table if not exists public.musica_pedidos (
  id uuid primary key default gen_random_uuid(),
  dono_id uuid not null,
  contato_id uuid references public.contatos(id) on delete set null,
  numero_id uuid,
  telefone text not null,
  ordem int not null default 1,               -- 1ª ou 2ª música do mesmo pedido (2 por R$ 20)
  dados jsonb not null default '{}'::jsonb,   -- respostas do cliente (homenageado, ocasião, estilo, história…)
  titulo text,
  estilo text,
  letra text,
  status text not null default 'na_fila'
    check (status in ('escrevendo','na_fila','gerando','pronta','entregue','erro')),
  tentativas int not null default 0,
  pego_em timestamptz,
  audios jsonb not null default '[]'::jsonb,  -- [{url, capa, duracao, suno_id}]
  erro text,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create index if not exists musica_pedidos_fila on public.musica_pedidos (status, criado_em);
create index if not exists musica_pedidos_contato on public.musica_pedidos (contato_id);

alter table public.musica_pedidos enable row level security;
drop policy if exists "musica_pedidos: dono lê" on public.musica_pedidos;
create policy "musica_pedidos: dono lê" on public.musica_pedidos for select to authenticated using (dono_id = auth.uid());
drop policy if exists "musica_pedidos: dono altera" on public.musica_pedidos;
create policy "musica_pedidos: dono altera" on public.musica_pedidos for update to authenticated using (dono_id = auth.uid());

-- Áudios das músicas prontas (público para o WhatsApp conseguir baixar). Só a função (service role) grava.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('musicas', 'musicas', true, 52428800, array['audio/mpeg','audio/mp4','audio/x-m4a','audio/ogg','image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Chave que o script e o bloco de Integração usam para falar com a função "musica"
insert into public.motor_config (chave, valor)
values ('segredo_musica', encode(gen_random_bytes(18), 'hex'))
on conflict (chave) do nothing;
