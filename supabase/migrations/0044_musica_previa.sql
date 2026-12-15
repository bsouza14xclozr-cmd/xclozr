-- Prévia da música antes do pagamento: a música é gerada, o cliente recebe ~20 s e, depois do Pix, a completa.
alter table public.musica_pedidos add column if not exists previa_url text;
alter table public.musica_pedidos drop constraint if exists musica_pedidos_status_check;
alter table public.musica_pedidos add constraint musica_pedidos_status_check
  check (status = any (array['escrevendo','na_fila','gerando','pronta','previa','entregue','erro']));
