-- Etiquetas de Pix sempre de acordo com o pagamento:
-- Pix venceu sem pagar (e não há outro em aberto nem compra) → sai "pix-pendente", entra "pix-expirado".
-- Pagou → sai "pix-pendente" e "pix-expirado".
create or replace function public.etiquetas_por_pagamento() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  aberto boolean;
  comprou boolean;
begin
  if new.simulacao or new.status = old.status then
    return new;
  end if;
  if new.status = 'expirado' then
    select exists(select 1 from pagamentos where contato_id = new.contato_id and status = 'pendente' and id <> new.id),
           exists(select 1 from pagamentos where contato_id = new.contato_id and status = 'pago' and tipo <> 'upsell')
      into aberto, comprou;
    if not aberto and not comprou then
      update contatos
         set etiquetas = array_append(array_remove(etiquetas, 'pix-pendente'), 'pix-expirado')
       where id = new.contato_id and 'pix-pendente' = any(etiquetas) and not 'pix-expirado' = any(etiquetas);
      update contatos
         set etiquetas = array_remove(etiquetas, 'pix-pendente')
       where id = new.contato_id and 'pix-pendente' = any(etiquetas);
    end if;
  elsif new.status = 'pago' then
    update contatos
       set etiquetas = array_remove(array_remove(etiquetas, 'pix-pendente'), 'pix-expirado')
     where id = new.contato_id and (etiquetas && array['pix-pendente', 'pix-expirado']);
  end if;
  return new;
end $$;

drop trigger if exists pagamentos_etiquetas on public.pagamentos;
create trigger pagamentos_etiquetas after update of status on public.pagamentos
for each row execute function public.etiquetas_por_pagamento();

-- Gerou Pix novo: deixa de ser "pix-expirado" (o funil volta a marcar "pix-pendente" no tempo dele)
create or replace function public.etiquetas_pix_novo() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not new.simulacao and new.status = 'pendente' then
    update contatos set etiquetas = array_remove(etiquetas, 'pix-expirado')
     where id = new.contato_id and 'pix-expirado' = any(etiquetas);
  end if;
  return new;
end $$;

drop trigger if exists pagamentos_pix_novo on public.pagamentos;
create trigger pagamentos_pix_novo after insert on public.pagamentos
for each row execute function public.etiquetas_pix_novo();

-- Arruma quem já ficou com "pix-pendente" de Pix vencido
update public.contatos c
   set etiquetas = array_append(array_remove(c.etiquetas, 'pix-pendente'), 'pix-expirado')
 where 'pix-pendente' = any(c.etiquetas)
   and not c.simulacao
   and not exists (select 1 from public.pagamentos p where p.contato_id = c.id and p.status = 'pendente' and not p.simulacao)
   and not exists (select 1 from public.pagamentos p where p.contato_id = c.id and p.status = 'pago' and p.tipo <> 'upsell' and not p.simulacao)
   and exists (select 1 from public.pagamentos p where p.contato_id = c.id and p.status = 'expirado' and not p.simulacao);
