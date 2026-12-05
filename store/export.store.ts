import { ExportItem } from "@/type";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

const MAX_QTY = 9999;

type ExportStore = {
    items: ExportItem[];
    /** Adds the line, or adds to the quantity of the same product with the same choices. */
    add: (item: Omit<ExportItem, "key" | "quantity">, quantity: number) => void;
    setQty: (key: string, quantity: number) => void;
    remove: (key: string) => void;
    clear: () => void;
};

const keyOf = (id: string, choices: string[]) => `${id}|${choices.join("|")}`;

/**
 * The export list: products picked in the Export category (with their pack size), sent together
 * as one quote request. Kept on the phone, like the cart, but never paid in the app.
 */
export const useExportStore = create<ExportStore>()(persist((set, get) => ({
    items: [],

    add: (item, quantity) => {
        const key = keyOf(item.id, item.choices);
        const items = get().items;
        const same = items.find((i) => i.key === key);
        set({
            items: same
                ? items.map((i) => (i.key === key ? { ...i, ...item, quantity: Math.min(MAX_QTY, i.quantity + quantity) } : i))
                : [...items, { ...item, key, quantity: Math.min(MAX_QTY, quantity) }],
        });
    },

    setQty: (key, quantity) => set({
        items: quantity <= 0
            ? get().items.filter((i) => i.key !== key)
            : get().items.map((i) => (i.key === key ? { ...i, quantity: Math.min(MAX_QTY, quantity) } : i)),
    }),

    remove: (key) => set({ items: get().items.filter((i) => i.key !== key) }),

    clear: () => set({ items: [] }),
}), {
    name: "uangel-export-list",
    storage: createJSONStorage(() => AsyncStorage),
    partialize: (s) => ({ items: s.items }),
}));

/** How many packs are on the list (for badges). */
export const exportCount = (items: ExportItem[]) => items.reduce((n, i) => n + i.quantity, 0);
