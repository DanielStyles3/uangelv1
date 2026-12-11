import { useEffect, useState } from "react";

import { getSiteSetting } from "@/lib/api";
import { priceOnRequest, snapProduct, snapProducts } from "@/lib/catalog";
import { dedupe, getCached, onShopChange, setCached } from "@/lib/dataCache";
import { effectivePrice, isSoldOut } from "@/lib/pricing";
import { supabase } from "@/lib/supabase";
import { CartCustomization, CartItemType } from "@/type";

/**
 * Growth features (supabase/growth.sql):
 *  1. Send food home: gift orders (set_order_gift), rates from site_settings 'gifting'.
 *  2. Restock baskets: public.restock_plans (repeat delivery, nothing charged automatically).
 *  3. Impact: impact_stats() and site_settings 'impact'.
 * Everything here fails quietly: before growth.sql is applied the features simply hide.
 */

// ---------------------------------------------------------------------------
// Small cached site_settings reader (refreshes when the admin saves, like App settings)
// ---------------------------------------------------------------------------

const settingKey = (key: string) => `shop:setting:${key}`;
const settingAt = new Map<string, number>();

/** Fetch one site_settings value (at most every 30s unless `force`). Missing / error = null. */
export const warmSiteSetting = async (key: string, force = false): Promise<void> => {
    const k = settingKey(key);
    if (!force && getCached(k) !== undefined && Date.now() - (settingAt.get(key) ?? 0) < 30_000) return;
    settingAt.set(key, Date.now());
    try {
        const value = await dedupe(k, () => getSiteSetting<unknown>(key));
        setCached(k, value ?? null, true);
    } catch {
        // Offline: keep whatever we had.
    }
};

/** A site_settings value for a screen: the saved copy at once, then the latest; live when the admin saves. */
export function useSiteSetting<T>(key: string): T | null | undefined {
    const [value, setValue] = useState<T | null | undefined>(() => getCached<T | null>(settingKey(key)));
    useEffect(() => {
        let alive = true;
        const read = () => { if (alive) setValue(getCached<T | null>(settingKey(key))); };
        warmSiteSetting(key).then(read);
        // The shop listener (lib/catalog.ts) fires this after any site_settings change.
        const off = onShopChange(() => { warmSiteSetting(key, true).then(read); });
        return () => { alive = false; off(); };
    }, [key]);
    return value;
}

// ---------------------------------------------------------------------------
// 1. Send food home
// ---------------------------------------------------------------------------

export type GiftCurrency = "NGN" | "GBP" | "USD" | "EUR" | "CAD";
export const GIFT_CURRENCIES: { code: GiftCurrency; symbol: string }[] = [
    { code: "NGN", symbol: "₦" },
    { code: "GBP", symbol: "£" },
    { code: "USD", symbol: "$" },
    { code: "EUR", symbol: "€" },
    { code: "CAD", symbol: "CA$" },
];
export const GIFT_NAME_MAX = 80;
export const GIFT_NOTE_MAX = 300;

export type Gifting = {
    /** Naira per 1 unit of each foreign currency (only the ones the admin set). */
    rates: Partial<Record<Exclude<GiftCurrency, "NGN">, number>>;
    note: string;
};

type RawGifting = { enabled?: boolean; rates?: Record<string, unknown>; note?: string } | null | undefined;

/** The gifting settings, or null when switched off / not set up. */
export const readGifting = (raw: RawGifting): Gifting | null => {
    if (!raw || raw.enabled === false) return null;
    const rates: Gifting["rates"] = {};
    for (const code of ["GBP", "USD", "EUR", "CAD"] as const) {
        const n = Number(raw.rates?.[code]);
        if (Number.isFinite(n) && n > 0) rates[code] = n;
    }
    return { rates, note: (raw.note ?? "").trim() || "You pay in naira by card. Foreign cards work." };
};

export const useGifting = () => readGifting(useSiteSetting<RawGifting>("gifting"));

/** "≈ £12.40" for a naira amount (null for naira or a currency without a rate). */
export const approxIn = (naira: number, currency: GiftCurrency, gifting: Gifting | null): string | null => {
    if (currency === "NGN" || !gifting) return null;
    const rate = gifting.rates[currency];
    if (!rate) return null;
    const sym = GIFT_CURRENCIES.find((c) => c.code === currency)?.symbol ?? "";
    return `≈ ${sym}${(naira / rate).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

/** Marks a just-placed (unpaid) order as a gift. Throws on failure (the caller logs it). */
export const setOrderGift = async (orderId: string, gift: { recipient: string; from?: string; note?: string; currency?: GiftCurrency }) => {
    const { error } = await supabase.rpc("set_order_gift", {
        p_order: orderId,
        p_recipient: gift.recipient.trim().slice(0, GIFT_NAME_MAX),
        p_from: (gift.from ?? "").trim().slice(0, GIFT_NAME_MAX),
        p_note: (gift.note ?? "").trim().slice(0, GIFT_NOTE_MAX),
        p_currency: gift.currency ?? null,
    });
    if (error) throw new Error(error.message);
};

/** For wa.me links: "0803 123 4567" / "+234 803…" → "2348031234567". */
export const waDigits = (phone: string) => {
    const d = phone.replace(/\D/g, "");
    return d.length === 11 && d.startsWith("0") ? `234${d.slice(1)}` : d;
};

/** Home's "Send food home" card → checkout opens in gift mode (read once by checkout). */
let giftIntent = false;
export const setGiftIntent = (on: boolean) => { giftIntent = on; };
export const peekGiftIntent = () => giftIntent;

// ---------------------------------------------------------------------------
// 2. Restock baskets
// ---------------------------------------------------------------------------

export type RestockFrequency = 7 | 14 | 30;
export const RESTOCK_FREQUENCIES: { days: RestockFrequency; label: string; short: string }[] = [
    { days: 7, label: "Every week", short: "Weekly" },
    { days: 14, label: "Every 2 weeks", short: "Every 2 weeks" },
    { days: 30, label: "Every month", short: "Monthly" },
];
export const MAX_RESTOCK_PLANS = 5;
export const RESTOCK_NAME_MAX = 60;

/** One cart line, as saved in restock_plans.items (enough to rebuild the cart line). */
export type RestockItem = {
    menu_id: string;
    name: string;
    image_url: string | null;
    emoji?: string | null;
    quantity: number;
    /** Price of one (without extras) when saved; today's price is used when ordering. */
    unit_price: number;
    customizations: CartCustomization[];
    /** For the admin's reading only (the app rebuilds from `customizations`). */
    option_ids?: string[];
    customization_ids?: string[];
    texts?: { group_id: string; text: string }[];
};

export type RestockPlan = {
    id: string;
    user_id: string;
    name: string;
    items: RestockItem[];
    frequency_days: RestockFrequency;
    /** YYYY-MM-DD */
    next_date: string;
    paused: boolean;
    last_ordered_at: string | null;
    created_at: string;
};

const TYPED = ["text", "number", "date", "photo", "yesno"];

export const restockItemsFromCart = (items: CartItemType[]): RestockItem[] =>
    items.slice(0, 50).map((i) => {
        const cs = i.customizations ?? [];
        return {
            menu_id: i.id,
            name: i.name,
            image_url: i.image_url,
            emoji: i.emoji ?? null,
            quantity: i.quantity,
            unit_price: Number(i.price),
            customizations: cs,
            option_ids: cs.filter((c) => c.type === "option" || c.type === "optqty").map((c) => c.id),
            customization_ids: cs.filter((c) => c.type === "topping" || c.type === "side").map((c) => c.id),
            texts: cs.filter((c) => TYPED.includes(c.type)).map((c) => ({ group_id: c.id, text: c.text ?? "" })),
        };
    });

const extrasOf = (i: RestockItem) => (i.customizations ?? []).reduce((s, c) => s + Number(c.price || 0), 0);

/** Today's price of one (product price now, when the shop copy has it) + the saved extras. */
const todayUnit = (i: RestockItem) => {
    const now = snapProduct(i.menu_id);
    return (now ? effectivePrice(now) : Number(i.unit_price)) + extrasOf(i);
};

/** Can this line be ordered today? (Removed from the shop, sold out or price on request: no.) */
export const restockItemState = (i: RestockItem): "ok" | "sold_out" | "removed" => {
    const now = snapProduct(i.menu_id);
    if (!now) return snapProducts() ? "removed" : "ok";   // no shop copy yet: assume it's still there
    if (isSoldOut(now) || priceOnRequest(now)) return "sold_out";
    return "ok";
};

/** Estimated total at today's prices (only lines that can be ordered). */
export const restockEstimate = (items: RestockItem[]) =>
    items.reduce((t, i) => t + (restockItemState(i) === "ok" ? todayUnit(i) * i.quantity : 0), 0);

/** Cart lines at today's prices; skipped = names that can't be ordered now. */
export const restockToCart = (items: RestockItem[]) => {
    const lines: { item: Omit<CartItemType, "quantity">; quantity: number }[] = [];
    const skipped: string[] = [];
    for (const i of items) {
        if (restockItemState(i) !== "ok" || i.quantity < 1) { skipped.push(i.name); continue; }
        const now = snapProduct(i.menu_id);
        lines.push({
            quantity: i.quantity,
            item: {
                id: i.menu_id,
                name: now?.name ?? i.name,
                price: now ? effectivePrice(now) : Number(i.unit_price),
                image_url: now?.image_url ?? i.image_url,
                emoji: now?.emoji ?? i.emoji ?? null,
                customizations: (i.customizations ?? []).map((c) => ({
                    id: c.id, name: c.name, price: Number(c.price), type: c.type,
                    ...(c.text ? { text: c.text } : {}),
                    ...(c.qty ? { qty: Number(c.qty) } : {}),
                    ...(c.unit_price != null ? { unit_price: Number(c.unit_price) } : {}),
                })),
            },
        });
    }
    return { lines, skipped };
};

// Dates are calendar days (YYYY-MM-DD), read in the phone's time zone.
export const todayISO = () => toISO(new Date());
export const toISO = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const fromISO = (s: string) => {
    const [y, m, d] = s.slice(0, 10).split("-").map(Number);
    return new Date(y, (m || 1) - 1, d || 1);
};
export const addDays = (iso: string, days: number) => {
    const d = fromISO(iso);
    d.setDate(d.getDate() + days);
    return toISO(d);
};
/** Whole days from today to the date (0 = today, -1 = yesterday). */
export const daysUntil = (iso: string) => Math.round((fromISO(iso).getTime() - fromISO(todayISO()).getTime()) / 86_400_000);

/** "Due today", "Due tomorrow", "Saturday, 13 December", "Was due Saturday, 13 December". */
export const dueLabel = (iso: string) => {
    const n = daysUntil(iso);
    const long = fromISO(iso).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
    if (n === 0) return "Due today";
    if (n === 1) return "Due tomorrow";
    if (n < 0) return `Was due ${long}`;
    return long;
};

const RESTOCK_KEY = "me:restock";
let restockAt = 0;
const remember = (plans: RestockPlan[]) => { setCached(RESTOCK_KEY, plans, false); restockAt = Date.now(); return plans; };
export const cachedRestockPlans = () => getCached<RestockPlan[]>(RESTOCK_KEY);

const normalisePlan = (r: Record<string, unknown>): RestockPlan => ({
    ...(r as unknown as RestockPlan),
    items: Array.isArray(r.items) ? (r.items as RestockItem[]) : [],
    frequency_days: ([7, 14, 30].includes(Number(r.frequency_days)) ? Number(r.frequency_days) : 14) as RestockFrequency,
    next_date: String(r.next_date ?? todayISO()).slice(0, 10),
    paused: !!r.paused,
});

/** The signed-in customer's baskets (RLS: only their own). Throws if the table isn't there. */
export const getRestockPlans = async (): Promise<RestockPlan[]> => {
    const { data, error } = await supabase.from("restock_plans").select("*").order("next_date").order("created_at");
    if (error) throw new Error(error.message);
    return remember(((data ?? []) as Record<string, unknown>[]).map(normalisePlan));
};

/** For Home: a lightly cached copy (5 minutes); [] when unavailable. */
export const getRestockPlansCached = async (): Promise<RestockPlan[]> => {
    const have = cachedRestockPlans();
    if (have && Date.now() - restockAt < 5 * 60_000) return have;
    try { return await dedupe(RESTOCK_KEY, getRestockPlans); } catch { return have ?? []; }
};

export const createRestockPlan = async (plan: { name: string; items: RestockItem[]; frequency_days: RestockFrequency; next_date: string }) => {
    const { data, error } = await supabase.from("restock_plans").insert({
        name: plan.name.trim().slice(0, RESTOCK_NAME_MAX) || "My restock basket",
        items: plan.items,
        frequency_days: plan.frequency_days,
        next_date: plan.next_date,
    }).select("*").single();
    if (error) {
        if (/relation|does not exist|schema cache/i.test(error.message)) throw new Error("Restock baskets aren’t available yet. Please try again later.");
        throw new Error(error.message);
    }
    const created = normalisePlan(data as Record<string, unknown>);
    remember([...(cachedRestockPlans() ?? []).filter((p) => p.id !== created.id), created]);
    return created;
};

export const updateRestockPlan = async (id: string, changes: Partial<Pick<RestockPlan, "name" | "items" | "frequency_days" | "next_date" | "paused" | "last_ordered_at">>) => {
    const { data, error } = await supabase.from("restock_plans").update(changes).eq("id", id).select("*").single();
    if (error) throw new Error(error.message);
    const updated = normalisePlan(data as Record<string, unknown>);
    remember((cachedRestockPlans() ?? []).map((p) => (p.id === id ? updated : p)));
    return updated;
};

export const deleteRestockPlan = async (id: string) => {
    const { error } = await supabase.from("restock_plans").delete().eq("id", id);
    if (error) throw new Error(error.message);
    remember((cachedRestockPlans() ?? []).filter((p) => p.id !== id));
};

// ---------------------------------------------------------------------------
// 3. Impact
// ---------------------------------------------------------------------------

export type ImpactSettings = {
    meals_per_order: number;
    base_meals: number;
    goal: number;
    goal_label: string;
    /** YYYY-MM-DD or null. */
    next_giveaway: string | null;
    place: string;
    quote: string;
    photos: string[];
};

type RawImpact = (Partial<Omit<ImpactSettings, "photos">> & { enabled?: boolean; photos?: unknown }) | null | undefined;

/** The impact settings, or null when switched off / not set up. */
export const readImpact = (raw: RawImpact): ImpactSettings | null => {
    if (!raw || raw.enabled === false) return null;
    const num = (v: unknown, d: number) => (Number.isFinite(Number(v)) ? Number(v) : d);
    return {
        meals_per_order: num(raw.meals_per_order, 1),
        base_meals: num(raw.base_meals, 0),
        goal: num(raw.goal, 0),
        goal_label: (raw.goal_label ?? "").trim() || "this month",
        next_giveaway: raw.next_giveaway ? String(raw.next_giveaway) : null,
        place: (raw.place ?? "").trim(),
        quote: (raw.quote ?? "").trim(),
        photos: Array.isArray(raw.photos) ? raw.photos.filter((x): x is string => typeof x === "string" && /^https?:\/\//.test(x)) : [],
    };
};

export const useImpactSettings = () => readImpact(useSiteSetting<RawImpact>("impact"));

export type ImpactStats = { my_orders: number; my_meals: number; my_since: string | null; all_meals: number; month_meals: number };

/** impact_stats(); null when it isn't available (before growth.sql) or offline. */
export const getImpactStats = async (): Promise<ImpactStats | null> => {
    const { data, error } = await supabase.rpc("impact_stats");
    if (error || !data) return null;
    const s = data as Record<string, unknown>;
    const n = (v: unknown) => Math.max(0, Math.floor(Number(v ?? 0) || 0));
    return {
        my_orders: n(s.my_orders),
        my_meals: n(s.my_meals),
        my_since: typeof s.my_since === "string" ? s.my_since : null,
        all_meals: n(s.all_meals),
        month_meals: n(s.month_meals),
    };
};
