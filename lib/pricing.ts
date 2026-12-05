import { MenuItem } from "@/type";

type Priced = Pick<MenuItem, "price"> & Partial<Pick<MenuItem, "sale_price" | "sale_ends_at">>;
type Stocked = Partial<Pick<MenuItem, "is_available" | "stock_qty">>;

/** The sale price, when the sale is on: below the normal price and not ended yet. */
const liveSale = (item: Priced): number | null => {
    if (item.sale_price === null || item.sale_price === undefined || item.sale_price === "") return null;
    const sale = Number(item.sale_price);
    if (!Number.isFinite(sale) || sale < 0 || sale >= Number(item.price)) return null;
    if (item.sale_ends_at && new Date(item.sale_ends_at).getTime() <= Date.now()) return null;
    return sale;
};

/** What one costs right now (same rule as the server's menu_effective_price). */
export const effectivePrice = (item: Priced): number => liveSale(item) ?? Number(item.price);

export const isOnSale = (item: Priced): boolean => liveSale(item) !== null;

/** How much off, as a whole percent (20 for "-20%"); 0 when not on sale. */
export const salePercent = (item: Priced): number => {
    const sale = liveSale(item);
    const price = Number(item.price);
    return sale === null || !price ? 0 : Math.round((1 - sale / price) * 100);
};

/** Switched off by the admin, or none left. */
export const isSoldOut = (item: Stocked): boolean => item.is_available === false || item.stock_qty === 0;

/** 1–5 left: the number, for an "Only N left" hint. null otherwise (not counted, plenty, or none). */
export const lowStock = (item: Stocked): number | null =>
    typeof item.stock_qty === "number" && item.stock_qty >= 1 && item.stock_qty <= 5 ? item.stock_qty : null;

/** Products inside a category: the admin's order (sort_order), then A–Z. */
export const byShelfOrder = (a: Pick<MenuItem, "name" | "sort_order">, b: Pick<MenuItem, "name" | "sort_order">): number =>
    (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.name.localeCompare(b.name);
