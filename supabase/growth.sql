-- Growth features: (1) Send food home (gift orders), (2) Restock basket (repeat delivery),
-- (3) Impact page (meals given). Safe to run more than once.

-- ===================== 1. Send food home =====================
-- A gift order is a normal order: place_order() gets the RECIPIENT's address and phone, then
-- the app calls set_order_gift() to mark it as a gift. Payment is in naira (Paystack); the
-- app shows a rough £/$/€ figure from the admin's rates in site_settings 'gifting'.
alter table public.orders add column if not exists is_gift              boolean not null default false;
alter table public.orders add column if not exists gift_recipient_name  text;
alter table public.orders add column if not exists gift_from_name       text;
alter table public.orders add column if not exists gift_note            text;
alter table public.orders add column if not exists gift_currency        text;
alter table public.orders add column if not exists delivery_photo_url   text;
comment on column public.orders.is_gift is 'Send food home: delivered to someone else (address/phone are the recipient''s).';
comment on column public.orders.delivery_photo_url is 'Photo of the delivery at the door, added by the admin; the customer sees it.';

do $$ begin
    alter table public.orders add constraint orders_gift_text_len check (
        coalesce(length(gift_recipient_name), 0) <= 80 and coalesce(length(gift_from_name), 0) <= 80
        and coalesce(length(gift_note), 0) <= 300 and (gift_currency is null or gift_currency in ('NGN', 'GBP', 'USD', 'EUR', 'CAD')));
exception when duplicate_object then null; end $$;

create or replace function public.set_order_gift(p_order uuid, p_recipient text, p_from text, p_note text, p_currency text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
    if auth.uid() is null then raise exception 'You must be signed in'; end if;
    if coalesce(btrim(p_recipient), '') = '' then raise exception 'Please enter who the gift is for'; end if;
    if length(btrim(p_recipient)) > 80 or length(coalesce(btrim(p_from), '')) > 80 or length(coalesce(btrim(p_note), '')) > 300 then
        raise exception 'Gift details are too long';
    end if;
    update public.orders
       set is_gift             = true,
           gift_recipient_name = btrim(p_recipient),
           gift_from_name      = nullif(btrim(p_from), ''),
           gift_note           = nullif(btrim(p_note), ''),
           gift_currency       = case when upper(p_currency) in ('NGN', 'GBP', 'USD', 'EUR', 'CAD') then upper(p_currency) end
     where id = p_order and user_id = auth.uid() and payment_status <> 'paid';
    if not found then raise exception 'Order not found'; end if;
end $$;
revoke all on function public.set_order_gift(uuid, text, text, text, text) from public, anon;
grant execute on function public.set_order_gift(uuid, text, text, text, text) to authenticated;

-- Default gifting settings (admin › App settings › Send food home edits them).
insert into public.site_settings (key, value)
values ('gifting', '{"enabled": true, "rates": {"GBP": 2000, "USD": 1550, "EUR": 1700, "CAD": 1100}, "note": "You pay in naira by card. Foreign cards work."}'::jsonb)
on conflict (key) do nothing;

-- ===================== 2. Restock basket =====================
-- A saved basket that comes round every 1/2/4 weeks. Nothing is charged automatically: when
-- it is due the app reminds the customer, loads the basket into the cart, and they pay as usual.
create table if not exists public.restock_plans (
    id             uuid primary key default gen_random_uuid(),
    user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
    name           text not null default 'My restock basket' check (length(name) between 1 and 60),
    items          jsonb not null default '[]'::jsonb
                   check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) <= 50 and length(items::text) <= 60000),
    frequency_days integer not null default 14 check (frequency_days in (7, 14, 30)),
    next_date      date not null default (current_date + 14),
    paused         boolean not null default false,
    last_ordered_at timestamptz,
    created_at     timestamptz not null default now(),
    updated_at     timestamptz not null default now()
);
create index if not exists restock_plans_user_idx on public.restock_plans (user_id);
create index if not exists restock_plans_due_idx on public.restock_plans (next_date) where not paused;

alter table public.restock_plans enable row level security;
drop policy if exists "Users manage own restock plans" on public.restock_plans;
create policy "Users manage own restock plans" on public.restock_plans for all to authenticated
    using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "Admins read restock plans" on public.restock_plans;
create policy "Admins read restock plans" on public.restock_plans for select to authenticated
    using ((select public.is_admin()));
grant select, insert, update, delete on public.restock_plans to authenticated;

-- At most 5 baskets per customer.
create or replace function public.restock_plans_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
    if tg_op = 'INSERT' and (select count(*) from public.restock_plans where user_id = new.user_id) >= 5 then
        raise exception 'You can have up to 5 restock baskets';
    end if;
    new.updated_at := now();
    return new;
end $$;
drop trigger if exists restock_plans_guard on public.restock_plans;
create trigger restock_plans_guard before insert or update on public.restock_plans
    for each row execute function public.restock_plans_guard();

-- ===================== 3. Impact =====================
-- Settings (admin › App settings › Impact): meals per paid order, meals given before the app,
-- the monthly goal, next giveaway, photos and a short quote.
insert into public.site_settings (key, value)
values ('impact', '{"enabled": true, "meals_per_order": 1, "base_meals": 0, "goal": 500, "goal_label": "this month", "next_giveaway": null, "place": "", "quote": "", "photos": []}'::jsonb)
on conflict (key) do nothing;

-- Meals = paid normal orders × meals_per_order + Christmas giving packs bought (1 pack = 1 meal).
-- Returns the signed-in customer's numbers and everyone's together (no personal data).
create or replace function public.impact_stats()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
    with cfg as (
        select greatest(coalesce((s.value ->> 'meals_per_order')::numeric, 1), 0) per_order,
               greatest(coalesce((s.value ->> 'base_meals')::numeric, 0), 0)      base
          from (select 1) x left join public.site_settings s on s.key = 'impact'
    ),
    paid as (
        select o.id, o.user_id, coalesce(o.paid_at, o.created_at) at_,
               exists (select 1 from public.order_items oi join public.menu m on m.id = oi.menu_id
                        where oi.order_id = o.id and not m.is_campaign) has_food,
               (select coalesce(sum(oi.quantity), 0) from public.order_items oi join public.menu m on m.id = oi.menu_id
                 where oi.order_id = o.id and m.is_campaign) packs
          from public.orders o
         where o.payment_status = 'paid' and o.status <> 'cancelled'
    ),
    mon as (select date_trunc('month', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos' start_)
    select jsonb_build_object(
        'my_orders',  (select count(*) from paid where user_id = auth.uid()),
        'my_meals',   (select floor(coalesce(sum(case when has_food then cfg.per_order else 0 end + packs), 0)) from paid, cfg where user_id = auth.uid()),
        'my_since',   (select min(at_) from paid where user_id = auth.uid()),
        'all_meals',  (select floor(cfg.base + coalesce((select sum(case when has_food then cfg.per_order else 0 end + packs) from paid), 0)) from cfg),
        'month_meals',(select floor(coalesce(sum(case when has_food then cfg.per_order else 0 end + packs), 0)) from paid, cfg, mon where at_ >= mon.start_)
    );
$$;
revoke all on function public.impact_stats() from public;
grant execute on function public.impact_stats() to anon, authenticated;

notify pgrst, 'reload schema';
