-- O bucket "recebidas" só aceitava áudio: fotos (comprovantes, fotos do videoclipe) e PDFs do cliente eram recusados.
update storage.buckets
set allowed_mime_types = array[
      'audio/ogg','audio/opus','audio/mpeg','audio/mp3','audio/mp4','audio/aac','audio/amr','audio/wav','audio/webm','audio/x-m4a',
      'image/jpeg','image/jpg','image/png','image/webp','image/gif','image/heic','image/heif',
      'application/pdf','application/octet-stream'
    ],
    file_size_limit = 26214400
where id = 'recebidas';
