import AsyncStorage from "@react-native-async-storage/async-storage";

/**
 * Remembers what screens loaded, so they open with content straight away and refresh quietly.
 *  - Every fetch is kept in memory (instant when you go back to a screen).
 *  - Fetches with a name (`key`) are also saved on the phone, so the shop shows instantly
 *    the next time the app opens, even before the network answers (or with no network).
 *  - Keys starting with "me:" belong to the signed-in customer and are wiped on sign-out.
 */
// Each saved item is its own AsyncStorage entry, and big ones (the shop snapshot: thousands of
// products) are split into pieces: Android can't read back a single entry over ~2 MB, and the
// old all-in-one copy ("data-cache-v1") grew past that, so it was silently never restored.
const OLD_KEY = "data-cache-v1";
const PREFIX = "dc2:";
const INDEX_KEY = `${PREFIX}index`;    // { key: number of pieces }
const PIECE_CHARS = 400_000;
const MAX_TOTAL_CHARS = 4_500_000;     // Android keeps AsyncStorage under 6 MB in total

const memory = new Map<string, unknown>();
const saved = new Set<string>();          // keys that should be written to the phone
const inFlight = new Map<string, Promise<unknown>>();
let hydrated = false;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let saving: Promise<void> = Promise.resolve();

export const getCached = <T>(key: string): T | undefined => memory.get(key) as T | undefined;

export const setCached = (key: string, value: unknown, persist: boolean) => {
    memory.set(key, value);
    if (!persist) return;
    saved.add(key);
    scheduleSave();
};

const scheduleSave = () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
        saveTimer = null;
        // One save at a time (a slow phone may still be writing the last one).
        saving = saving.then(save).catch(() => {});
    }, 800);
};

let savedIndex: Record<string, number> = {};
let lastWritten = new Map<string, string>();   // what's already on the phone (skip unchanged items)

const save = async () => {
    // The shop snapshot first (it makes every screen instant), then the rest, within the budget.
    const keys = [...saved].filter((k) => memory.has(k))
        .sort((a, b) => Number(b.startsWith("shop:catalog")) - Number(a.startsWith("shop:catalog")));
    const index: Record<string, number> = {};
    const writes: [string, string][] = [];
    const written = new Map<string, string>();
    let total = 0;
    for (const k of keys) {
        const text = JSON.stringify(memory.get(k));
        if (text === undefined || total + text.length > MAX_TOTAL_CHARS) continue;
        total += text.length;
        const pieces = Math.max(1, Math.ceil(text.length / PIECE_CHARS));
        index[k] = pieces;
        written.set(k, text);
        if (lastWritten.get(k) === text && savedIndex[k] === pieces) continue;
        for (let i = 0; i < pieces; i++) writes.push([`${PREFIX}${k}#${i}`, text.slice(i * PIECE_CHARS, (i + 1) * PIECE_CHARS)]);
    }
    // Pieces that are no longer needed (an item dropped, or now shorter).
    const stale: string[] = [];
    for (const [k, n] of Object.entries(savedIndex)) {
        for (let i = index[k] ?? 0; i < n; i++) stale.push(`${PREFIX}${k}#${i}`);
    }
    if (stale.length) await AsyncStorage.multiRemove(stale);
    if (writes.length) await AsyncStorage.multiSet(writes);
    await AsyncStorage.setItem(INDEX_KEY, JSON.stringify(index));
    savedIndex = index;
    lastWritten = written;
};

/** Load the saved copy into memory. Called once while the splash is showing. */
export const hydrateDataCache = async () => {
    if (hydrated) return;
    hydrated = true;
    AsyncStorage.removeItem(OLD_KEY).catch(() => {});   // the old all-in-one copy (often too big to read)
    try {
        const indexText = await AsyncStorage.getItem(INDEX_KEY);
        if (!indexText) return;
        savedIndex = JSON.parse(indexText) as Record<string, number>;
        const names = Object.entries(savedIndex).flatMap(([k, n]) => Array.from({ length: n }, (_, i) => `${PREFIX}${k}#${i}`));
        const got = new Map(await AsyncStorage.multiGet(names));
        for (const [k, n] of Object.entries(savedIndex)) {
            try {
                const parts = Array.from({ length: n }, (_, i) => got.get(`${PREFIX}${k}#${i}`));
                if (parts.some((x) => x == null)) continue;   // incomplete: fetch it fresh instead
                const text = parts.join("");
                if (!memory.has(k)) memory.set(k, JSON.parse(text));   // anything fetched meanwhile is newer
                lastWritten.set(k, text);
                saved.add(k);
            } catch {
                // A broken saved item is simply ignored.
            }
        }
    } catch {
        // A broken saved copy is simply ignored.
    }
};

/** Run a fetch once even if several screens ask for the same thing at the same time. */
export const dedupe = <T>(key: string, run: () => Promise<T>): Promise<T> => {
    const existing = inFlight.get(key);
    if (existing) return existing as Promise<T>;
    const p = run().finally(() => inFlight.delete(key));
    inFlight.set(key, p);
    return p;
};

/** Start loading something before its screen opens (e.g. Home while the splash plays). */
export const warm = <T>(key: string, run: () => Promise<T>) =>
    dedupe(key, run).then((v) => setCached(key, v, true)).catch(() => {});

// "The shop changed" (the admin added or edited something): open shop screens refetch quietly.
const shopListeners = new Set<() => void>();
export const onShopChange = (listener: () => void) => {
    shopListeners.add(listener);
    return () => { shopListeners.delete(listener); };
};
export const emitShopChange = () => shopListeners.forEach((l) => l());

/** Forget the signed-in customer's data (orders, stats…) on sign-out. */
export const clearPersonalCache = () => {
    for (const k of [...memory.keys()]) if (k.startsWith("me:") || k.startsWith("fn:")) memory.delete(k);
    for (const k of [...saved]) if (k.startsWith("me:")) saved.delete(k);
    scheduleSave();
};
