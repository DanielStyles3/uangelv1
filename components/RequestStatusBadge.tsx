import { Text, View } from "react-native";
import cn from "clsx";
import { ServiceRequestStatus } from "@/type";

// Kept in components/ so Tailwind's content scan picks up these class names.
const STATUS: Record<ServiceRequestStatus, { label: string; bg: string; text: string }> = {
// Dark: a tinted pill with lighter text so it reads on the dark card.
    new:       { label: "Received",   bg: "bg-amber-100 dark:bg-amber-400/15",  text: "text-amber-700 dark:text-amber-300" },
    contacted: { label: "Contacted",  bg: "bg-blue-100 dark:bg-blue-400/15",   text: "text-blue-700 dark:text-blue-300" },
    quoted:    { label: "Quote sent", bg: "bg-indigo-100 dark:bg-indigo-400/15", text: "text-indigo-700 dark:text-indigo-300" },
    confirmed: { label: "Confirmed",  bg: "bg-green-100 dark:bg-green-400/15",  text: "text-green-700 dark:text-green-300" },
    completed: { label: "Completed",  bg: "bg-slate-100 dark:bg-slate-400/15",  text: "text-slate-700 dark:text-slate-300" },
    cancelled: { label: "Cancelled",  bg: "bg-red-100 dark:bg-red-400/15",    text: "text-red-700 dark:text-red-300" },
};

const RequestStatusBadge = ({ status }: { status: ServiceRequestStatus }) => {
    const s = STATUS[status] ?? STATUS.new;
    return (
        <View className={cn("px-3 py-1 rounded-full self-start", s.bg)}>
            <Text className={cn("small-bold", s.text)}>{s.label}</Text>
        </View>
    );
};

export default RequestStatusBadge;
