UPDATE storage.buckets SET file_size_limit = 4194304, allowed_mime_types = ARRAY['image/jpeg','image/png','image/webp','image/gif','image/avif'] WHERE id = 'widget-images';
