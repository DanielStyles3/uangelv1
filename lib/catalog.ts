import { BULK_PACK_COLUMNS, getHomeProducts, HomeProduct, OPTION_GROUP_COLUMNS } from "@/lib/api";
import { warmAppConfig } from "@/lib/appConfig";
import { emitShopChange, getCached, warm } from "@/lib/dataCache";
import { prefetchThumbs } from "@/lib/images";
import { supabase } from "@/lib/supabase";
import { AppState, AppStateStatus } from "react-native";
import { BulkPack, Category, MenuItem, OptionGroup, SubcategoryWithCount } from "@/type";

/**
 * One snapshot of the whole shop (every category at every level + every product), loaded while
 * the splash plays and saved on the phone. Category and section pages draw themselves from it
 * instantly, with no spinner, and the screen's own fetch then refreshes it quietly.
 */
export type Catalog = {
    categories: (Category & { product_count: number })[];
    products: HomeProduct[];
    /** "Customise" questions by product id (cakes: size, flavour…). Products with none aren't listed. */
    options?: Record<string, OptionGroup[]>;
    /** Bulk packs by product id (Local Market: by the bag, carton…). Products with none aren't listed. */
    bulk?: Record<string, BulkPack[]>;
};

export const CATALOG_KEY = "shop:catalog:{}";

const CATEGORY_COLUMNS = 'id, name, description, parent_id, emoji, color, image_url, sort_order, delivery_note, kind, enquiry_only, created_at';

/**
 * Every product's questions. The server sends at most 1,000 rows per request, so read in pages
 * (otherwise, past 1,000 questions, some products would silently show none).
 */
const loadAllOptionGroups = async (): Promise<{ data: OptionGroup[] | null; error: { message: string } | null }> => {
    const PAGE = 1000;
    const all: OptionGroup[] = [];
    for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase.from("option_groups")
            .select(OPTION_GROUP_COLUMNS)
            .order("sort_order").order("id")
            .range(from, from + PAGE - 1);
        if (error) return { data: null, error };
        all.push(...((data ?? []) as unknown as OptionGroup[]));
        if ((data ?? []).length < PAGE) return { data: all, error: null };
    }
};

/** Every bulk pack (paged like the questions), or null if they can't be read. */
const loadAllBulkPacks = async (): Promise<BulkPack[] | null> => {
    const PAGE = 1000;
    const all: BulkPack[] = [];
    for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase.from("bulk_packs").select(BULK_PACK_COLUMNS)
            .order("sort_order").order("price").order("id").range(from, from + PAGE - 1);
        if (error) return null;
        all.push(...((data ?? []) as BulkPack[]));
        if ((data ?? []).length < PAGE) return all;
    }
};

export const loadCatalog = async (): Promise<Catalog> => {
    const [cats, products, opts, packs] = await Promise.all([
        supabase.from("categories").select(`${CATEGORY_COLUMNS}, menu (count)`).order("sort_order"),
        getHomeProducts(),
        loadAllOptionGroups(),
        loadAllBulkPacks(),
    ]);
    if (cats.error) throw new Error(cats.error.message);
    const categories = ((cats.data ?? []) as unknown as (Category & { menu: { count: number }[] })[])
        .map(({ menu, ...c }) => ({ ...c, product_count: menu?.[0]?.count ?? 0 }));

    // Choices per product; only trusted when the query worked (otherwise the page fetches its own).
    let options: Record<string, OptionGroup[]> | undefined;
    if (!opts.error) {
        options = {};
        for (const g of (opts.data ?? []) as OptionGroup[]) {
            (options[g.menu_id] ??= []).push({ ...g, option_values: [...(g.option_values ?? [])].sort((a, b) => a.sort_order - b.sort_order) });
        }
    }
    // Bulk packs per product; only trusted when the query worked (before the table exists it doesn't).
    let bulk: Record<string, BulkPack[]> | undefined;
    if (packs) {
        bulk = {};
        for (const b of packs) (bulk[b.menu_id] ??= []).push({ ...b, price: Number(b.price) });
    }
    return { categories, products, options, bulk };
};

/**
 * Load (or refresh) the snapshot and pull the first photos onto the phone. Screens call this when
 * they open; it only really fetches if the copy is over 30s old (or `force`, for live changes).
 */
let warmedAt = 0;
export const warmCatalog = (force = false): Promise<void> => {
    if (!force && catalog() && Date.now() - warmedAt < 30_000) return Promise.resolve();
    warmedAt = Date.now();
    return warm(CATALOG_KEY, loadCatalog).then(() => {
        const c = catalog();
        // Only what the customer sees first: category pictures + the best-rated products (Home's rows).
        // Not every product: thousands of photos would clog the connection and slow the visible ones.
        if (c) prefetchThumbs([...c.categories.map((x) => x.image_url), ...c.products.slice(0, 60).map((p) => p.image_url)]);
    });
};

export const catalog = () => getCached<Catalog>(CATALOG_KEY);

/**
 * Live shop: when the admin adds or edits a product, category, choice or promotion, refresh the
 * snapshot and every open shop screen within a couple of seconds (no pull-to-refresh needed).
 */
let listening = false;
export const listenForShopChanges = () => {
    if (listening) return;
    listening = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const changed = () => {
        if (timer) clearTimeout(timer);
        // Several rows usually change together (a product + its photo + its choices): wait a moment.
        // Plus a random 0–20 s, so thousands of open phones don't all reload the shop in the
        // same second after one edit (that spike is what would slow the server down).
        timer = setTimeout(() => {
            timer = null;
            Promise.all([warmCatalog(true), warmAppConfig(true)]).finally(emitShopChange);
        }, 1500 + Math.random() * 20_000);
    };
    // site_settings = App settings (contacts, fees, wording, forms) and the banners' text.
    const tables = ["menu", "categories", "option_groups", "option_values", "promotions", "site_settings", "request_questions", "bulk_packs", "menu_categories"];
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let firstLink = true; // the app already loads the shop at launch
    let failures = 0;
    const connect = () => {
        if (retry) { clearTimeout(retry); retry = null; }
        if (channel) supabase.removeChannel(channel);
        let ch = supabase.channel(`shop-changes-${Date.now()}`);
        for (const table of tables) ch = ch.on("postgres_changes", { event: "*", schema: "public", table }, changed);
        channel = ch.subscribe((status) => {
            // Live link failed (bad network, or the server is full): try again, waiting longer each
            // time (5 s, 10 s, 20 s… up to 5 min, a little random), and catch up on anything missed.
            if ((status === "CHANNEL_ERROR" || status === "TIMED_OUT") && !retry) {
                const wait = Math.min(300_000, 5000 * 2 ** failures++) * (0.75 + Math.random() * 0.5);
                retry = setTimeout(connect, wait);
            }
            // Reconnected (e.g. the app was reopened): catch up only if the shop copy is over
            // 10 minutes old; re-downloading it on every reopen is what would load the server.
            if (status === "SUBSCRIBED") {
                failures = 0;
                if (!firstLink && Date.now() - warmedAt > 10 * 60_000) changed();
                firstLink = false;
            }
        });
    };
    connect();
    // Phones drop the live link while the app is in the background: when it's opened again,
    // reconnect and reload the shop, so products added meanwhile show straight away.
    let last: string | null | undefined = AppState.currentState;
    AppState.addEventListener("change", (next: AppStateStatus) => {
        if (/inactive|background/.test(String(last)) && next === "active") connect();
        last = next;
    });
};

export const snapCategory = (id?: string | null): Category | undefined =>
    id ? catalog()?.categories.find((c) => c.id === id) : undefined;

export const snapSubcategories = (parentId?: string | null): SubcategoryWithCount[] | undefined => {
    const c = catalog();
    if (!c || !parentId) return undefined;
    const children = c.categories.filter((x) => x.parent_id === parentId);
    return children.map((x) => ({
        ...x,
        child_count: c.categories.filter((y) => y.parent_id === x.id).length,
    })) as SubcategoryWithCount[];
};

/** The main categories, in display order (Home circles, Search chips). */
export const snapMainCategories = (): Category[] | undefined => {
    const c = catalog();
    if (!c) return undefined;
    return c.categories.filter((x) => !x.parent_id).sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
};

/** Search results straight from the snapshot (same rules as getMenu: category, name contains, A–Z). */
export const snapSearch = (category?: string, query?: string, limit?: number): MenuItem[] | undefined => {
    const c = catalog();
    if (!c) return undefined;
    let list: MenuItem[] = category ? snapMenu(category) ?? [] : [...c.products].sort((a, b) => a.name.localeCompare(b.name));
    const q = query?.trim().toLowerCase();
    if (q) list = list.filter((p) => p.name.toLowerCase().includes(q));
    return limit ? list.slice(0, limit) : list;
};

/** A product's choices from the snapshot ([] = none), or undefined when the snapshot can't tell. */
export const snapOptions = (menuId?: string | null): OptionGroup[] | undefined => {
    const c = catalog();
    if (!menuId || !c?.options || !c.products.some((p) => p.id === menuId)) return undefined;
    return c.options[menuId] ?? [];
};

export const snapProduct =(id?: string | null): MenuItem | undefined =>
    id ? catalog()?.products.find((p) => p.id === id) : undefined;

/** Every product, best-rated first (Home rows). */
export const snapProducts = (): HomeProduct[] | undefined => catalog()?.products;

/** Is the product filed in (or also shown in) one of these categories? */
export const inCategories = (p: HomeProduct, ids: Set<string>) =>
    (!!p.category_id && ids.has(p.category_id)) || !!p.extra_category_ids?.some((x) => ids.has(x));

/** A product's bulk packs ([] = none), or undefined when the snapshot can't tell. */
export const snapBulkPacks = (menuId?: string | null): BulkPack[] | undefined => {
    const c = catalog();
    if (!menuId || !c?.bulk || !c.products.some((p) => p.id === menuId)) return undefined;
    return c.bulk[menuId] ?? [];
};

/** Products of a category and everything inside it (any depth), A–Z like the server. */
export const snapMenu = (categoryId?: string | null): MenuItem[] | undefined => {
    const c = catalog();
    if (!c || !categoryId) return undefined;
    const ids = treeIds(c, categoryId);
    return c.products
        .filter((p) => inCategories(p, ids))
        .sort((a, b) => a.name.localeCompare(b.name));
};

// ---------------------------------------------------------------------------
// Tree helpers (any depth): Local Market › Fruits & Vegetables › Fruits › Bananas
// ---------------------------------------------------------------------------

/** A category and all the categories inside it. */
export const treeIds = (c: Catalog, id: string): Set<string> => {
    const out = new Set([id]);
    let grew = true;
    while (grew) {
        grew = false;
        for (const x of c.categories) {
            if (x.parent_id && out.has(x.parent_id) && !out.has(x.id)) { out.add(x.id); grew = true; }
        }
    }
    return out;
};

/** From the top: [main, …, the category itself]. */
export const pathTo = (c: Catalog, id?: string | null): Category[] => {
    const byId = new Map(c.categories.map((x) => [x.id, x]));
    const out: Category[] = [];
    let cur = id ? byId.get(id) : undefined;
    for (let i = 0; cur && i < 10; i++) {
        out.unshift(cur);
        cur = cur.parent_id ? byId.get(cur.parent_id) : undefined;
    }
    return out;
};

export const snapPath = (id?: string | null): Category[] | undefined => {
    const c = catalog();
    return c && id ? pathTo(c, id) : undefined;
};

/**
 * Made to order, price agreed with the customer (wedding cakes): no price is shown anywhere.
 * Same rule as the server's is_enquiry_only(): the admin's "Price on request" switch on the
 * product, or filed under an enquiry-only category.
 */
export const priceOnRequest = (item?: { hide_price?: boolean | null; category_id?: string | null } | null): boolean => {
    if (!item) return false;
    if (item.hide_price) return true;
    const c = catalog();
    return !!c && !!item.category_id && pathTo(c, item.category_id).some((x) => x.enquiry_only);
};

/** Children in display order. */
export const childrenOf = (c: Catalog, id: string) =>
    c.categories.filter((x) => x.parent_id === id).sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.name.localeCompare(b.name));

/** Products sitting directly in this category (not in the ones inside it). */
export const productsIn = (c: Catalog, id: string) =>
    c.products.filter((p) => p.category_id === id || !!p.extra_category_ids?.includes(id)).sort((a, b) => a.name.localeCompare(b.name));

/** How many products are in this category or anywhere inside it (empty branches are hidden). */
export const countIn = (c: Catalog, id: string) => {
    const ids = treeIds(c, id);
    return c.products.reduce((n, p) => n + (inCategories(p, ids) ? 1 : 0), 0);
};
