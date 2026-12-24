-- ============================================================
-- Pixel por funil: além do Pixel principal (capi_config), o dono cadastra Pixels extras
-- e escolhe em cada funil para qual Pixel vão o Lead, o Pix gerado e a Compra.
-- O Pixel é decidido na hora do envio (cron), pelo funil em que o contato está.
-- ============================================================
create table if not exists public.capi_pixels (
  id            uuid primary key default gen_random_uuid(),
  dono_id       uuid not null references auth.users(id) on delete cascade,
  nome          text not null,
  pixel_id      text not null,
  pixel_nome    text,
  token         text not null,
  test_code     text,
  ativo         boolean not null default true,
  erro          text,
  ultimo_envio  timestamptz,
  criado_em     timestamptz not null default now()
);
create index if not exists capi_pixels_dono on public.capi_pixels (dono_id);
alter table public.capi_pixels enable row level security;
drop policy if exists "dono lê" on public.capi_pixels;
create policy "dono lê" on public.capi_pixels for select to authenticated using (dono_id = auth.uid());
drop policy if exists "dono ajusta" on public.capi_pixels;
create policy "dono ajusta" on public.capi_pixels for update to authenticated using (dono_id = auth.uid()) with check (dono_id = auth.uid());
revoke all on public.capi_pixels from anon, authenticated;
-- o token nunca sai para o navegador
grant select (id, dono_id, nome, pixel_id, pixel_nome, test_code, ativo, erro, ultimo_envio, criado_em) on public.capi_pixels to authenticated;
grant update (nome, test_code, ativo) on public.capi_pixels to authenticated;

-- funil → Pixel extra (vazio = Pixel principal)
alter table public.funis add column if not exists capi_pixel uuid references public.capi_pixels(id) on delete set null;

-- para onde cada evento foi (vazio = principal)
alter table public.capi_eventos add column if not exists pixel_ref uuid references public.capi_pixels(id) on delete set null;

-- Enfileira se o Pixel principal estiver ligado para esse tipo OU se houver algum Pixel extra ligado
-- (o destino certo é escolhido no envio, pelo funil do contato).
create or replace function public.capi_enfileirar(p_dono uuid, p_contato uuid, p_pag uuid, p_evento text, p_event_id text, p_valor int)
returns void language plpgsql security definer set search_path = public as $$
begin
  if exists (
    select 1 from capi_config c
    where c.dono_id = p_dono and c.ativo
      and case p_evento when 'Lead' then c.ev_lead when 'InitiateCheckout' then c.ev_checkout else c.ev_compra end
  ) or exists (select 1 from capi_pixels x where x.dono_id = p_dono and x.ativo) then
    insert into capi_eventos (dono_id, contato_id, pagamento_id, evento, event_id, valor_centavos)
    values (p_dono, p_contato, p_pag, p_evento, p_event_id, p_valor)
    on conflict (event_id) do nothing;
  end if;
end $$;
revoke execute on function public.capi_enfileirar(uuid, uuid, uuid, text, text, int) from public, anon, authenticated;
