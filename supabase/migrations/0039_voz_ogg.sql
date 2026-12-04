-- bucket voz aceita .ogg (áudio de voz na API oficial)
update storage.buckets set allowed_mime_types = array['audio/mpeg','audio/ogg'] where id='voz';
