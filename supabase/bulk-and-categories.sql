-- Bulk packs (Local Market: "Half bag 25kg ₦28,000", "Carton of 12 ₦18,000"…) and
-- products shown in more than one category.
-- Safe to run more than once.

-- ---------------------------------------------------------------------------
-- Bulk packs: a product can be bought as one of these packs instead of a single unit.
-- The pack's price replaces the product's price for that cart line (place_order checks it).
-- ---------------------------------------------------------------------------
create table if not exists public.bulk_packs (
    id          uuid primary key default gen_random_uuid(),
    menu_id     uuid not null references public.menu (id) on delete cascade,
    name        text not null check (length(btrim(name)) between 1 and 80),
    price       numeric(12, 2) not null check (price >= 0),
    sort_order  integer not null default 0,
    created_at  timestamptz not null default now()
);
create index if not exists bulk_packs_menu_idx on public.bulk_packs (menu_id, sort_order);

alter table public.bulk_packs enable row level security;
drop policy if exists "Bulk packs are viewable by everyone" on public.bulk_packs;
create policy "Bulk packs are viewable by everyone" on public.bulk_packs for select to anon, authenticated using (true);
drop policy if exists "Admins manage bulk packs" on public.bulk_packs;
create policy "Admins manage bulk packs" on public.bulk_packs for all to authenticated
    using ((select public.is_admin())) with check ((select public.is_admin()));

-- ---------------------------------------------------------------------------
-- Extra categories: menu.category_id stays the product's main category (delivery rules,
-- price on request, where its page sits); these are the other places it also shows.
-- ---------------------------------------------------------------------------
-- NO foreign keys on purpose: with them the API sees a second menu <-> categories link and
-- every "menu ... categories(image_url)" request fails ("more than one relationship was found").
-- Triggers below do the same job (valid ids on insert, clean-up on delete).
create table if not exists public.menu_categories (
    menu_id      uuid not null,
    category_id  uuid not null,
    created_at   timestamptz not null default now(),
    primary key (menu_id, category_id)
);
alter table public.menu_categories drop constraint if exists menu_categories_menu_id_fkey;
alter table public.menu_categories drop constraint if exists menu_categories_category_id_fkey;
create index if not exists menu_categories_category_idx on public.menu_categories (category_id);

create or replace function public.menu_categories_check() returns trigger
language plpgsql security definer set search_path to '' as $f$
begin
    if not exists (select 1 from public.menu where id = new.menu_id) then
        raise exception 'Unknown product';
    end if;
    if not exists (select 1 from public.categories where id = new.category_id) then
        raise exception 'Unknown category';
    end if;
    return new;
end $f$;
drop trigger if exists menu_categories_check on public.menu_categories;
create trigger menu_categories_check before insert or update on public.menu_categories
    for each row execute function public.menu_categories_check();

create or replace function public.menu_categories_cleanup() returns trigger
language plpgsql security definer set search_path to '' as $f$
begin
    if tg_table_name = 'menu' then
        delete from public.menu_categories where menu_id = old.id;
    else
        delete from public.menu_categories where category_id = old.id;
    end if;
    return old;
end $f$;
drop trigger if exists menu_categories_cleanup on public.menu;
create trigger menu_categories_cleanup after delete on public.menu
    for each row execute function public.menu_categories_cleanup();
drop trigger if exists menu_categories_cleanup on public.categories;
create trigger menu_categories_cleanup after delete on public.categories
    for each row execute function public.menu_categories_cleanup();

alter table public.menu_categories enable row level security;
drop policy if exists "Extra categories are viewable by everyone" on public.menu_categories;
create policy "Extra categories are viewable by everyone" on public.menu_categories for select to anon, authenticated using (true);
drop policy if exists "Admins manage extra categories" on public.menu_categories;
create policy "Admins manage extra categories" on public.menu_categories for all to authenticated
    using ((select public.is_admin())) with check ((select public.is_admin()));

-- Open apps refresh the shop when these change (like the other shop tables).
do $$
begin
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'bulk_packs') then
        alter publication supabase_realtime add table public.bulk_packs;
    end if;
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'menu_categories') then
        alter publication supabase_realtime add table public.menu_categories;
    end if;
end $$;

-- place_order: see bulk-place-order.sql (the live function with bulk pack pricing added).
