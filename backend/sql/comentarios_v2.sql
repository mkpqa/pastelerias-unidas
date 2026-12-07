-- ============================================================
-- PASTELERÍAS UNIDAS — Comentarios v2
-- ============================================================
-- Pegar en Supabase → SQL Editor → Run (después de comentarios.sql).
-- Cambios:
--  1. Un cliente puede escribir VARIOS comentarios en la misma tienda
--     (se quita el índice único de un comentario por cliente y tienda).
--  2. Un comentario puede vincularse (opcional) a un producto de la tienda,
--     aunque el cliente no lo haya comprado.
-- No cambia configuración (RLS, políticas ni permisos).
-- ============================================================

DROP INDEX IF EXISTS comentarios_unico_vivo_por_cliente;

-- Si se elimina el producto, el comentario se conserva sin producto vinculado
ALTER TABLE comentarios
  ADD COLUMN IF NOT EXISTS producto_id UUID REFERENCES productos(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS comentarios_producto_idx ON comentarios (producto_id);
