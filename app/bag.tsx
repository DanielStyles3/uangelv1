import Cart from "@/app/(tabs)/cart";

/**
 * The cart opened from a shop page (Home, a category, a product): the same screen as the Cart tab,
 * but stacked on top with a back button, so customers return to exactly where they were.
 */
export default function Bag() {
    return <Cart showBack />;
}
