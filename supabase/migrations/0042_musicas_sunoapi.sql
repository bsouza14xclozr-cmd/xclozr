-- Músicas pela API do sunoapi.org: guarda o taskId da geração e a chave (preenchida pelo dono no Supabase)
alter table public.musica_pedidos add column if not exists task_id text;
create index if not exists musica_pedidos_task on public.musica_pedidos (task_id);

insert into public.motor_config (chave, valor) values ('sunoapi_key', '') on conflict (chave) do nothing;
insert into public.motor_config (chave, valor) values ('sunoapi_modelo', 'V6') on conflict (chave) do nothing;

-- Confere a cada minuto os pedidos que estão gerando (se o aviso/callback da API não chegar)
select cron.unschedule('xclozr-musica') where exists (select 1 from cron.job where jobname = 'xclozr-musica');
select cron.schedule('xclozr-musica', '* * * * *', $$
  select net.http_post(
    url := 'https://hwfhrjvzanmsvxxdyifh.supabase.co/functions/v1/musica?acao=verificar&k=' || (select valor from public.motor_config where chave = 'segredo_musica'),
    headers := jsonb_build_object('content-type', 'application/json'),
    body := '{}'::jsonb
  );
$$);
