-- Export: a main category whose products are not bought through the cart. Customers add them
-- (with their pack size, set as a "Pack size" choice on the product) to an export list and send
-- it as a quote request (service "Export"); the business replies with food + shipping prices.
-- Safe to run more than once. Run BEFORE shipping an app that reads categories.is_export.

alter table public.categories add column if not exists is_export boolean not null default false;
comment on column public.categories.is_export is
    'Export category (and everything inside it): products go on the export list for a quote, not in the cart.';

-- The Export main category itself (shown on Home), unless one exists already.
-- Rename it, add a photo and its products in Admin › Categories / Products.
insert into public.categories (name, description, parent_id, color, sort_order, kind, is_export, delivery_note)
select 'Export',
       'Nigerian foodstuff packed for shipping abroad. Send your list and get a quote with shipping.',
       null, '#0F3B5F',
       coalesce((select max(sort_order) from public.categories where parent_id is null), 0) + 1,
       'products', true, 'Shipped abroad, priced by quote'
where not exists (select 1 from public.categories where is_export);

-- Bulk packs are no longer edited or shown in new apps. The table stays so older installed
-- apps (which still read it) keep working; place_order still accepts bulk_pack_id from them.

notify pgrst, 'reload schema';
