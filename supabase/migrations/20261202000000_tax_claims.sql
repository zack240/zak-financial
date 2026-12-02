-- Tab Cukai: tuntutan pelepasan cukai per tahun taksiran (YA) + resit dlm Storage peribadi.
-- Katalog had pelepasan disimpan dalam app.js ikut YA (maklumat awam LHDN), jadi tahun lama tak berubah.
create table public.tax_claims (
  id uuid primary key default gen_random_uuid(),
  ya smallint not null check (ya between 2020 and 2100),       -- tahun taksiran = tahun pendapatan
  relief_key text not null,                                    -- kunci dlm katalog RELIEFS[ya]
  claim_date date not null,
  amount numeric(12,2) not null check (amount >= 0),
  description text,
  receipt_path text,                                           -- objek dlm bucket 'receipts' (null = tiada resit)
  receipt_name text,
  receipt_type text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index tax_claims_ya on public.tax_claims (ya, relief_key);

create trigger tax_claims_touch before update on public.tax_claims for each row execute function public.touch_updated_at();
create trigger tax_claims_audit after insert or update or delete on public.tax_claims for each row execute function public.audit_trigger();
alter table public.tax_claims enable row level security;
alter table public.tax_claims force row level security;
revoke all on public.tax_claims from anon, authenticated;
grant select, insert, update, delete on public.tax_claims to authenticated;
create policy owner_only on public.tax_claims for all to authenticated using (public.is_owner()) with check (public.is_owner());

-- Resit: bucket peribadi (bukan public), had 10MB, gambar/PDF sahaja. Akses = pemilik + aal2 sahaja.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('receipts', 'receipts', false, 10485760, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do nothing;

create policy receipts_owner_select on storage.objects for select to authenticated
  using (bucket_id = 'receipts' and public.is_owner());
create policy receipts_owner_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'receipts' and public.is_owner());
create policy receipts_owner_update on storage.objects for update to authenticated
  using (bucket_id = 'receipts' and public.is_owner()) with check (bucket_id = 'receipts' and public.is_owner());
create policy receipts_owner_delete on storage.objects for delete to authenticated
  using (bucket_id = 'receipts' and public.is_owner());
