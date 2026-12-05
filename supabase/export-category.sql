-- Export: a main category whose products are not bought through the cart. Customers add them
-- (with their pack size, set as a "Pack size" choice on the product) to an export list and send
-- it as a quote request (service "Export"); the business replies with food + shipping prices.
-- Safe to run more than once. Run BEFORE shipping an app that reads categories.is_export.

alter table public.categories add column if not exists is_export boolean not null default false;
comment on column public.categories.is_export is
    'Export category (and everything inside it): products go on the export list for a quote, not in the cart.';

-- Bulk packs are no longer edited or shown in new apps. The table stays so older installed
-- apps (which still read it) keep working; place_order still accepts bulk_pack_id from them.

notify pgrst, 'reload schema';
