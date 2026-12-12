-- (1) Hide categories: a hidden category (and everything inside it: its groups, sections and
--     their products) disappears from the app at once, even in app versions already installed,
--     because customers simply can't read those rows any more. Admins still see everything.
-- (2) Payments received outside the app (bank transfer straight to the account, cash, POS):
--     the admin records them; linking one to an unpaid order marks that order as paid.
-- Safe to run more than once.

-- ===================== 1. Hide categories =====================
alter table public.categories add column if not exists is_hidden boolean not null default false;
comment on column public.categories.is_hidden is 'Hidden from customers (with everything inside it). Admins still see it.';

-- Hidden categories plus all their sub-categories, as one array (computed once per query).
create or replace function public.hidden_category_ids()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
    with recursive h as (
        select c.id from public.categories c where c.is_hidden
        union
        select c.id from public.categories c join h on c.parent_id = h.id
    )
    select coalesce(array_agg(id), '{}'::uuid[]) from h;
$$;
revoke all on function public.hidden_category_ids() from public;
grant execute on function public.hidden_category_ids() to anon, authenticated;

drop policy if exists "Categories are viewable by everyone" on public.categories;
create policy "Categories are viewable by everyone" on public.categories for select to anon, authenticated
    using (not (id = any ((select public.hidden_category_ids())::uuid[])));

drop policy if exists "Menu is viewable by everyone" on public.menu;
create policy "Menu is viewable by everyone" on public.menu for select to anon, authenticated
    using (category_id is null or not (category_id = any ((select public.hidden_category_ids())::uuid[])));

drop policy if exists "Extra categories are viewable by everyone" on public.menu_categories;
create policy "Extra categories are viewable by everyone" on public.menu_categories for select to anon, authenticated
    using (not (category_id = any ((select public.hidden_category_ids())::uuid[])));

-- ===================== 2. Payments received outside the app =====================
create table if not exists public.offline_payments (
    id           uuid primary key default gen_random_uuid(),
    amount       numeric(12, 2) not null check (amount > 0),
    received_on  date not null default ((now() at time zone 'Africa/Lagos')::date),
    method       text not null default 'bank_transfer' check (method in ('bank_transfer', 'cash', 'pos', 'other')),
    payer_name   text check (length(payer_name) <= 120),
    customer_id  uuid references auth.users (id) on delete set null,
    order_id     uuid references public.orders (id) on delete set null,
    request_id   uuid references public.service_requests (id) on delete set null,
    reference    text check (length(reference) <= 120),
    note         text check (length(note) <= 500),
    proof_url    text,
    recorded_by  uuid default auth.uid() references auth.users (id) on delete set null,
    created_at   timestamptz not null default now()
);
comment on table public.offline_payments is 'Money received outside the app (transfer to the account, cash, POS), recorded by an admin.';
create index if not exists offline_payments_received_idx on public.offline_payments (received_on desc);
create index if not exists offline_payments_order_idx on public.offline_payments (order_id);
create index if not exists offline_payments_customer_idx on public.offline_payments (customer_id);

alter table public.offline_payments enable row level security;
drop policy if exists "Admins manage offline payments" on public.offline_payments;
create policy "Admins manage offline payments" on public.offline_payments for all to authenticated
    using ((select public.is_admin())) with check ((select public.is_admin()));
grant select, insert, update, delete on public.offline_payments to authenticated;

alter table public.orders add column if not exists paid_offline boolean not null default false;
comment on column public.orders.paid_offline is 'Paid outside the app; see offline_payments.';

-- Record a payment; with p_mark_paid and an unpaid order, the order becomes paid (stock is taken
-- by the orders_stock trigger as usual). Returns the new payment id.
create or replace function public.admin_record_payment(
    p_amount numeric, p_received_on date, p_method text, p_payer_name text, p_customer uuid,
    p_order uuid, p_request uuid, p_reference text, p_note text, p_proof_url text, p_mark_paid boolean default false)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_id uuid;
    v_customer uuid := p_customer;
begin
    if not public.is_admin() then raise exception 'Admins only'; end if;
    if p_amount is null or p_amount <= 0 then raise exception 'Enter the amount received'; end if;
    if p_order is not null then
        select coalesce(v_customer, o.user_id) into v_customer from public.orders o where o.id = p_order;
        if not found then raise exception 'Order not found'; end if;
    end if;
    if p_request is not null then
        select coalesce(v_customer, r.user_id) into v_customer from public.service_requests r where r.id = p_request;
        if not found then raise exception 'Request not found'; end if;
    end if;

    insert into public.offline_payments (amount, received_on, method, payer_name, customer_id, order_id, request_id, reference, note, proof_url)
    values (p_amount, coalesce(p_received_on, (now() at time zone 'Africa/Lagos')::date),
            coalesce(nullif(p_method, ''), 'bank_transfer'), nullif(btrim(p_payer_name), ''), v_customer,
            p_order, p_request, nullif(btrim(p_reference), ''), nullif(btrim(p_note), ''), nullif(btrim(p_proof_url), ''))
    returning id into v_id;

    if p_mark_paid and p_order is not null then
        update public.orders
           set payment_status = 'paid',
               paid_at        = coalesce(paid_at, now()),
               paid_offline   = true,
               balance_due    = 0,
               status         = case when status in ('awaiting_payment', 'cancelled') then 'pending' else status end
         where id = p_order and payment_status <> 'paid';
    end if;
    return v_id;
end $$;
revoke all on function public.admin_record_payment(numeric, date, text, text, uuid, uuid, uuid, text, text, text, boolean) from public, anon;
grant execute on function public.admin_record_payment(numeric, date, text, text, uuid, uuid, uuid, text, text, text, boolean) to authenticated;

notify pgrst, 'reload schema';
