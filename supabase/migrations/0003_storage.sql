-- Supabase manages RLS on storage.objects. Use <auth.uid()>/<filename>.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('trade-screenshots', 'trade-screenshots', false, 52428800,
        ARRAY['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif']);

CREATE POLICY own_trade_screenshots ON storage.objects FOR ALL TO authenticated
USING (
  bucket_id = 'trade-screenshots'
  AND owner_id = (SELECT auth.uid())::text
  AND name LIKE (SELECT auth.uid())::text || '/_%'
)
WITH CHECK (
  bucket_id = 'trade-screenshots'
  AND owner_id = (SELECT auth.uid())::text
  AND name LIKE (SELECT auth.uid())::text || '/_%'
  AND name !~ '(^|/)[.]{1,2}(/|$)'
);
