-- Keep a clean replay and the hosted project at the same final privilege boundary.
drop function if exists public.import_central_20261229(jsonb);
drop function if exists private.import_central_20261229(jsonb);
