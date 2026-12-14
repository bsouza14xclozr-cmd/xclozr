-- Áudios que os clientes mandam no WhatsApp: bucket PRIVADO (só o dono abre, por link temporário no painel).
-- Quem grava é o motor (service role); o painel só lê a própria pasta.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('recebidas', 'recebidas', false, 16777216, array['audio/ogg','audio/opus','audio/mpeg','audio/mp3','audio/mp4','audio/aac','audio/amr','audio/wav','audio/webm','audio/x-m4a'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "recebidas: dono lê" on storage.objects;
create policy "recebidas: dono lê" on storage.objects for select to authenticated
  using (bucket_id = 'recebidas' and (storage.foldername(name))[1] = auth.uid()::text);
