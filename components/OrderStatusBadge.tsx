import { Text, View } from "react-native";
import cn from "clsx";
import { ORDER_STATUS_LABELS } from "@/constants";
import { OrderStatus } from "@/type";

// Dark: a tinted pill with lighter text so it reads on the dark card.
const STYLES: Record<OrderStatus, { bg: string; text: string }> = {
    awaiting_payment: { bg: "bg-orange-100 dark:bg-orange-400/15", text: "text-orange-700 dark:text-orange-300" },
    pending:    { bg: "bg-amber-100 dark:bg-amber-400/15",  text: "text-amber-700 dark:text-amber-300" },
    confirmed:  { bg: "bg-blue-100 dark:bg-blue-400/15",   text: "text-blue-700 dark:text-blue-300" },
    preparing:  { bg: "bg-orange-100 dark:bg-orange-400/15", text: "text-orange-700 dark:text-orange-300" },
    on_the_way: { bg: "bg-indigo-100 dark:bg-indigo-400/15", text: "text-indigo-700 dark:text-indigo-300" },
    delivered:  { bg: "bg-green-100 dark:bg-green-400/15",  text: "text-green-700 dark:text-green-300" },
    cancelled:  { bg: "bg-red-100 dark:bg-red-400/15",    text: "text-red-700 dark:text-red-300" },
};

const OrderStatusBadge = ({ status }: { status: OrderStatus }) => {
    const style = STYLES[status] ?? STYLES.pending;

    return (
        <View className={cn("px-3 py-1 rounded-full self-start", style.bg)}>
            <Text className={cn("small-bold", style.text)}>{ORDER_STATUS_LABELS[status] ?? status}</Text>
        </View>
    );
};

export default OrderStatusBadge;
