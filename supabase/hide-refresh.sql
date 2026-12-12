-- Hiding a category didn't refresh open apps: live updates only reach a phone when the customer
-- can still read the row afterwards, and a hidden category no longer can. So whenever a category
-- is hidden or shown, also touch a public site_settings row ('catalog_bump'); every app listens
-- to site_settings and reloads the whole shop (which then leaves out the hidden category).
create or replace function public.categories_visibility_bump()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if tg_op = 'UPDATE' and new.is_hidden is not distinct from old.is_hidden then
        return null;
    end if;
    insert into public.site_settings (key, value, updated_at)
    values ('catalog_bump', jsonb_build_object('at', now()), now())
    on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at;
    return null;
end $$;

drop trigger if exists categories_visibility_bump on public.categories;
create trigger categories_visibility_bump
    after update of is_hidden or delete on public.categories
    for each row execute function public.categories_visibility_bump();

-- Refresh every open app now, so categories hidden before this fix disappear too.
insert into public.site_settings (key, value, updated_at)
values ('catalog_bump', jsonb_build_object('at', now()), now())
on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at;
