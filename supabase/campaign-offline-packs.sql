-- Christmas "feed someone in need" counter: also count packs people paid for outside the app
-- (bank transfer, cash). The admin types that number in Admin › App settings › Christmas campaign
-- (site_settings 'app' → campaign.offlinePacks); the app's counter = packs paid in the app + that.
create or replace function public.campaign_progress()
returns integer
language sql
stable
security definer
set search_path to ''
as $function$
    select (
        coalesce((
            select sum(oi.quantity)
              from public.order_items oi
              join public.orders o on o.id = oi.order_id
              join public.menu m on m.id = oi.menu_id
             where m.is_campaign
               and o.payment_status = 'paid'
               and coalesce(o.paid_at, o.created_at) >= timestamptz '2026-11-01 00:00:00+01'
               and coalesce(o.paid_at, o.created_at) <  timestamptz '2026-12-26 00:00:00+01'
        ), 0)
        + coalesce((
            select greatest(floor((s.value #>> '{campaign,offlinePacks}')::numeric), 0)
              from public.site_settings s
             where s.key = 'app' and (s.value #>> '{campaign,offlinePacks}') ~ '^\d+(\.\d+)?$'
        ), 0)
    )::integer;
$function$;
