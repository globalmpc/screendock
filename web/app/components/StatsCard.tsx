import type { ElementType } from "react";
import { Skeleton } from "@/components/ui/skeleton";

type StatsCardColor = "violet" | "blue" | "emerald";

interface StatsCardProps {
  title: string;
  value: string;
  icon: ElementType;
  loading: boolean;
  color: StatsCardColor;
}

const colorMap: Record<StatsCardColor, string> = {
  violet: "bg-violet-100 text-violet-600",
  blue: "bg-blue-100 text-blue-600",
  emerald: "bg-emerald-100 text-emerald-600",
};

export function StatsCard({
  title,
  value,
  icon: Icon,
  loading,
  color,
}: StatsCardProps) {
  return (
    <div className="rounded-2xl border border-gray-100 bg-white p-6 shadow-soft transition-all duration-200 hover:shadow-soft-md">
      <div className="flex items-center justify-between">
        <div className="space-y-2">
          <p className="text-sm font-medium text-muted-foreground">{title}</p>
          {loading ? (
            <Skeleton className="h-8 w-24" />
          ) : (
            <p className="text-2xl font-bold tracking-tight">{value}</p>
          )}
        </div>
        <div
          className={`flex h-12 w-12 items-center justify-center rounded-2xl ${colorMap[color]}`}
        >
          <Icon className="h-5 w-5" />
        </div>
      </div>
    </div>
  );
}
