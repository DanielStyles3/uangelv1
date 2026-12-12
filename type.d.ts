import type { ReactNode } from "react";
import type { ImageSourcePropType } from "react-native";

// Row shapes for the tables in supabase/schema.sql

export interface MenuItem {
    id: string;
    name: string;
    price: number;
    /** Admin's "Price on request" switch: no price shown, customers send an enquiry. */
    hide_price?: boolean | null;
    /** null until a real photo is added; show `emoji` as the placeholder instead. */
    image_url: string | null;
    emoji: string | null;
    description: string;
    calories: number | null;
    protein: number | null;
    rating: number;
    /** false = sold out: still shown, but can't be added to the cart. */
    is_available?: boolean;
    /** Christmas giving pack: no delivery to the buyer, hidden from normal lists. */
    is_campaign?: boolean;
    /** Set in Admin › Products. null = the category's standard fee / delivery note. */
    delivery_fee?: number | string | null;
    delivery_note?: string | null;
    /** Always a subcategory id. */
    category_id: string | null;
    created_at: string;
    /** Sale: applies while below `price` and before sale_ends_at (null = no end). See lib/pricing.ts. */
    sale_price?: number | string | null;
    sale_ends_at?: string | null;
    /** Extra photos shown after image_url (the main photo) on the product page. */
    images?: string[] | null;
    /** null = not counted; 0 = sold out; the server refuses more than this. */
    stock_qty?: number | null;
    /** Labels like "New", "Best seller", "Spicy". */
    badges?: string[] | null;
    /** Order inside its category: lower first, then name A–Z. */
    sort_order?: number | null;
    /** Shown in Home's "Featured" row. */
    is_featured?: boolean | null;
}

/**
 * Two levels: main categories (parent_id === null, shown on Home as cards) and
 * subcategories (parent_id = a main category). Products belong to subcategories.
 */
export interface Category {
    id: string;
    name: string;
    description: string | null;
    parent_id: string | null;
    emoji: string | null;
    /** Card background color, e.g. '#D33B0D' (also the fallback behind the photo). */
    color: string | null;
    /** Photo for the Home card / subcategory tile. Fall back to `emoji` if null or it fails to load. */
    image_url: string | null;
    sort_order: number;
    /** e.g. 'Standard next-day delivery' (The Local Market). */
    delivery_note: string | null;
    /** 'service' = no products; customers send a request (Catering, Events & Celebrations). */
    kind: 'products' | 'service';
    /** Products here are made to order (Wedding Cakes): "Send an enquiry" instead of Add to cart. */
    enquiry_only?: boolean;
    /** Export (and everything inside it): products go on the export list for a quote, not in the cart. */
    is_export?: boolean;
    /** Hidden by the admin (with everything inside it): left out of the app. */
    is_hidden?: boolean;
    created_at: string;
}

/** A Home banner from the admin Promotions page (only live ones reach the app). */
export interface Promotion {
    id: string;
    eyebrow: string | null;
    title: string;
    cta: string;
    image_url: string;
    color: string;
    /** 'category' → category page, 'product' → product page, 'service' → request form. */
    link_type: 'none' | 'category' | 'product' | 'service';
    link_id: string | null;
}

export interface SubcategoryWithCount extends Category {
    /** Options under this one (Catering › Events has the event types). */
    child_count?: number;
    product_count: number;
}

export interface Customization {
    id: string;
    name: string;
    price: number;
    type: string;
    created_at: string;
    /** 1 = a tick box; 2+ = the customer taps + / − up to this many (per item). */
    max_qty?: number | null;
}

export interface User {
    id: string;
    name: string;
    email: string;
    avatar: string | null;
    phone: string | null;
    address: string | null;
    city: string | null;
    state: string | null;
    /** Delivery extras: a landmark for the rider, and the rider's call number (null = use `phone`). */
    landmark?: string | null;
    delivery_phone?: string | null;
    created_at: string;
}

export type ProfileUpdate = Partial<Pick<User, 'name' | 'phone' | 'address' | 'city' | 'state' | 'landmark' | 'delivery_phone'>>;

export type OrderStatus = 'awaiting_payment' | 'pending' | 'confirmed' | 'preparing' | 'on_the_way' | 'delivered' | 'cancelled';
export type PaymentStatus = 'unpaid' | 'paid' | 'failed' | 'refunded';
/**
 * 'paystack' = everything paid online; 'pay_on_delivery' = delivery fee paid online,
 * the items paid to the rider. cash/transfer only exist on old orders.
 */
export type PaymentMethod = 'paystack' | 'pay_on_delivery' | 'cash' | 'transfer';
/** What the customer can choose at checkout. */
export type CheckoutPaymentMethod = 'paystack' | 'pay_on_delivery';

export interface OrderItem {
    id: string;
    order_id: string;
    menu_id: string | null;
    name: string;
    image_url: string | null;
    unit_price: number;
    quantity: number;
    customizations: CartCustomization[];
    line_total: number;
}

export interface Order {
    id: string;
    user_id: string;
    status: OrderStatus;
    /** Mixed same-day + next-day carts only: 'together' (all tomorrow) or 'split' (two deliveries). */
    delivery_plan?: DeliveryPlan | null;
    payment_method: PaymentMethod;
    payment_status: PaymentStatus;
    paystack_reference: string | null;
    paid_at: string | null;
    subtotal: number;
    delivery_fee: number;
    total: number;
    /** Charged via Paystack: the total, or only the delivery fee for pay on delivery. null on old orders (= total). */
    online_amount: number | null;
    /** Pay on delivery: what the rider collects (the subtotal); 0 otherwise. */
    balance_due: number;
    balance_collected_at: string | null;
    delivery_address: string;
    city: string;
    state: string;
    phone: string;
    note: string | null;
    created_at: string;
    /** Send food home (supabase/growth.sql): delivered to someone else; address/phone are the recipient's. */
    is_gift?: boolean | null;
    gift_recipient_name?: string | null;
    gift_from_name?: string | null;
    gift_note?: string | null;
    gift_currency?: string | null;
    /** Photo of the delivery at the door, added by the admin. */
    delivery_photo_url?: string | null;
    order_items?: OrderItem[];
}

export type ServiceRequestStatus = 'new' | 'contacted' | 'quoted' | 'confirmed' | 'completed' | 'cancelled';

export interface ServiceRequest {
    id: string;
    user_id: string;
    category_id: string | null;
    subcategory_id: string | null;
    service: string;
    event_type: string;
    full_name: string;
    phone: string;
    email: string | null;
    /** YYYY-MM-DD */
    event_date: string;
    /** Last day, for catering over several days (a week, a month, a year…). null = one day. */
    end_date?: string | null;
    /** "Specific dates": every chosen day (event_date is the first). null otherwise. */
    event_dates?: string[] | null;
    guest_count: number;
    budget: number;
    address: string;
    city: string;
    state: string;
    details: string | null;
    /** 'Morning' | 'Afternoon' | 'Evening' */
    event_time?: string | null;
    /** 'Indoor' | 'Outdoor' | 'Not sure yet' */
    venue_type?: string | null;
    /** What the customer needs, e.g. ['Food', 'Drinks', 'Decor']. */
    needs?: string[];
    /** The amount the business quoted (set in the admin). */
    quote_amount?: number | null;
    /** Answers to the service's own questions (e.g. Private Chef: cuisine, what the chef should do). */
    answers?: RequestAnswer[];
    status: ServiceRequestStatus;
    created_at: string;
}

export interface RequestAnswer { question: string; answer: string }

/** A question a service type asks in its request form (set in Admin › Categories). */
export interface RequestQuestion {
    id: string;
    category_id: string;
    question: string;
    /** 'single' = pick one, 'multi' = pick any, 'text' = type an answer. */
    kind: 'single' | 'multi' | 'text';
    choices: string[];
    required: boolean;
    placeholder: string | null;
    sort_order: number;
}

export type NewServiceRequest = Omit<ServiceRequest, 'id' | 'user_id' | 'status' | 'created_at' | 'quote_amount'>;

export interface PlaceOrderParams {
    items: CartItemType[];
    address: string;
    city: string;
    state: string;
    phone: string;
    /** Default 'paystack' (pay everything now). */
    paymentMethod?: CheckoutPaymentMethod;
    note?: string;
    /** Same-day + next-day items: 'together' (all tomorrow, one fee) or 'split' (two runs, two fees). */
    deliveryPlan?: DeliveryPlan;
}

export type DeliveryPlan = 'together' | 'split';

/** delivery_quote(): fees for each choice, and whether the cart mixes same-day and next-day items. */
export interface DeliveryQuote {
    together: number;
    today: number;
    tomorrow: number;
    split: number;
    has_both: boolean;
}

export interface CartCustomization {
    id: string;
    name: string;
    /** The whole line: unit price × qty. */
    price: number;
    /**
     * 'topping' | 'side' (add-ons), 'option' (a chosen option value), 'optqty' (a "how many" choice),
     * 'bulk' (only in carts from older app versions: a bulk pack, price = pack price − the single price),
     * 'text' / 'number' / 'date' / 'photo' / 'yesno' (id = option group id).
     */
    type: string;
    /** Typed answers: the message, the number, the date (YYYY-MM-DD), the photo's link, Yes / No. */
    text?: string;
    /** How many (add-ons and "how many" choices); missing = 1. */
    qty?: number;
    /** Price of one, when qty > 1 is possible. */
    unit_price?: number;
}

/** "Customise your cake": a question on a product (Size, Flavour, Message on the cake…). */
export interface OptionGroup {
    id: string;
    menu_id: string;
    name: string;
    /**
     * 'single' = pick one value; 'text' = type something; 'number' = type a number (number cakes),
     * priced by its digit count: option_values named "1 digit", "2 digits"… carry each price.
     */
    kind: 'single' | 'multi' | 'qty' | 'text' | 'number' | 'date' | 'photo' | 'yesno';
    required: boolean;
    max_length: number | null;
    placeholder: string | null;
    sort_order: number;
    /** 'multi': the most choices a customer can pick. */
    max_select?: number | null;
    /** 'date': how many days ahead the earliest date is. */
    min_days?: number | null;
    option_values: OptionValue[];
}

export interface OptionValue {
    id: string;
    group_id: string;
    name: string;
    price: number;
    hint: string | null;
    swatch: string | null;
    sort_order: number;
    /** 'qty' questions: the most of this choice per item. */
    max_qty?: number | null;
}

export interface CartItemType {
    id: string; // menu item id
    name: string;
    price: number;
    image_url: string | null;
    /** Placeholder when image_url is null. */
    emoji?: string | null;
    quantity: number;
    customizations?: CartCustomization[];
}

/** A cart the customer chose to keep for later (My orders → Active). Stored on the phone. */
export interface SavedCart {
    id: string;
    savedAt: string;
    items: CartItemType[];
}

/** A line on the export list (stored on the phone until it's sent as a quote request). */
export interface ExportItem {
    /** Line id: product id + its choices, so the same product in two pack sizes is two lines. */
    key: string;
    id: string;
    name: string;
    image_url: string | null;
    emoji?: string | null;
    /** Price of one with its choices (0 with priceOnRequest). */
    unit_price: number;
    /** "Price on request" products: priced in the quote. */
    price_on_request?: boolean;
    /** The chosen pack size and other choices, as text ("Pack size: 25kg bag"). */
    choices: string[];
    quantity: number;
}

export interface CartStore {
    items: CartItemType[];
    savedCarts: SavedCart[];
    /** Keeps the current cart in My orders → Active and empties the cart. */
    saveCartForLater: () => void;
    /** Puts a saved cart back into the cart (replacing what's there) and removes it from the saved list. */
    restoreSavedCart: (id: string) => void;
    deleteSavedCart: (id: string) => void;
    addItem: (item: Omit<CartItemType, "quantity">, quantity?: number) => void;
    removeItem: (id: string, customizations: CartCustomization[]) => void;
    /** Edited from the cart: the line at `index` becomes this (merged if an identical line exists). */
    replaceItem: (index: number, item: Omit<CartItemType, "quantity">, quantity: number) => void;
    increaseQty: (id: string, customizations: CartCustomization[]) => void;
    decreaseQty: (id: string, customizations: CartCustomization[]) => void;
    clearCart: () => void;
    getTotalItems: () => number;
    getTotalPrice: () => number;
}

export interface TabBarIconProps {
    focused: boolean;
    icon: ImageSourcePropType;
    title: string;
}

export interface PaymentInfoStripeProps {
    label: string;
    value: string;
    labelStyle?: string;
    valueStyle?: string;
}

export interface CustomButtonProps {
    onPress?: () => void;
    title?: string;
    style?: string;
    leftIcon?: ReactNode;
    textStyle?: string;
    isLoading?: boolean;
}

export interface CustomHeaderProps {
    title?: string;
    /** Show the search shortcut on the right (default true). */
    showSearch?: boolean;
}

export interface CustomInputProps {
    placeholder?: string;
    value?: string;
    onChangeText?: (text: string) => void;
    label: string;
    secureTextEntry?: boolean;
    keyboardType?: "default" | "email-address" | "numeric" | "phone-pad";
    autoCapitalize?: "none" | "sentences" | "words" | "characters";
    multiline?: boolean;
    editable?: boolean;
}

export interface ProfileFieldProps {
    label: string;
    value: string;
    icon: ImageSourcePropType;
}

export interface CreateUserParams {
    email: string;
    password: string;
    name: string;
}

export interface SignInParams {
    email: string;
    password: string;
}

// A type alias (not an interface) so it satisfies useFetch's Record<string, ...> constraint.
export type GetMenuParams = {
    category?: string;
    query?: string;
    limit?: number;
}
