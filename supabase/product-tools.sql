-- Product tools: sale price, more photos, stock quantity, badges, product order and Featured.
-- Safe to run more than once. Apply BEFORE shipping an app / admin that reads these columns.
-- place_order (sale price + stock check) is patched separately: see product-tools-place-order.sql.

alter table public.menu add column if not exists sale_price   numeric(12, 2);
alter table public.menu add column if not exists sale_ends_at timestamptz;
alter table public.menu add column if not exists images       text[]  not null default '{}';
alter table public.menu add column if not exists stock_qty    integer;
alter table public.menu add column if not exists badges       text[]  not null default '{}';
alter table public.menu add column if not exists sort_order   integer not null default 0;
alter table public.menu add column if not exists is_featured  boolean not null default false;

alter table public.menu drop constraint if exists menu_sale_price_check;
alter table public.menu add constraint menu_sale_price_check check (sale_price is null or sale_price >= 0);
alter table public.menu drop constraint if exists menu_stock_qty_check;
alter table public.menu add constraint menu_stock_qty_check check (stock_qty is null or stock_qty >= 0);
alter table public.menu drop constraint if exists menu_images_check;
alter table public.menu add constraint menu_images_check check (cardinality(images) <= 8);
alter table public.menu drop constraint if exists menu_badges_check;
alter table public.menu add constraint menu_badges_check check (cardinality(badges) <= 4);

comment on column public.menu.sale_price   is 'Sale price. Charged instead of price while it is lower than price and sale_ends_at has not passed.';
comment on column public.menu.sale_ends_at is 'When the sale ends (null = until removed).';
comment on column public.menu.images       is 'Extra photos after image_url (the main photo), up to 8.';
comment on column public.menu.stock_qty    is 'How many are left. null = not counted. 0 = sold out. Goes down when an order is paid, back up if it is cancelled or refunded.';
comment on column public.menu.badges       is 'Labels shown on the product, e.g. New, Best seller, Spicy (up to 4).';
comment on column public.menu.sort_order   is 'Order within its category (lower first, then name).';
comment on column public.menu.is_featured  is 'Shown in the Featured row at the top of Home.';

create index if not exists menu_featured_idx on public.menu (is_featured) where is_featured;

-- The price a customer pays for one (before choices): the sale price while the sale is on.
create or replace function public.menu_effective_price(p_price numeric, p_sale numeric, p_ends timestamptz)
returns numeric language sql immutable set search_path to '' as $f$
    select case when p_sale is not null and p_sale < p_price and (p_ends is null or p_ends > now())
                then p_sale else p_price end
$f$;

-- ---------------------------------------------------------------------------
-- Stock: taken when an order is paid (online, or the delivery fee for pay on delivery),
-- given back if that order is later cancelled or refunded. stock_taken makes it happen once.
-- (Counting only paid orders means abandoned unpaid orders never hold stock.)
-- ---------------------------------------------------------------------------
alter table public.orders add column if not exists stock_taken boolean not null default false;

create or replace function public.orders_stock() returns trigger
language plpgsql security definer set search_path to '' as $f$
begin
    if not new.stock_taken and new.payment_status = 'paid' and new.status <> 'cancelled' then
        update public.menu m
           set stock_qty = greatest(0, m.stock_qty - t.qty)
          from (select menu_id, sum(quantity)::integer as qty from public.order_items
                 where order_id = new.id and menu_id is not null group by menu_id) t
         where m.id = t.menu_id and m.stock_qty is not null;
        new.stock_taken := true;
    elsif new.stock_taken and (new.status = 'cancelled' or new.payment_status = 'refunded') then
        update public.menu m
           set stock_qty = m.stock_qty + t.qty
          from (select menu_id, sum(quantity)::integer as qty from public.order_items
                 where order_id = new.id and menu_id is not null group by menu_id) t
         where m.id = t.menu_id and m.stock_qty is not null;
        new.stock_taken := false;
    end if;
    return new;
end $f$;

drop trigger if exists orders_stock on public.orders;
create trigger orders_stock before update of payment_status, status on public.orders
    for each row execute function public.orders_stock();

notify pgrst, 'reload schema';
