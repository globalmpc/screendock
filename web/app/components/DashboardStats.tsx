import { Video, Eye, HardDrive } from "lucide-react";
import { formatNumber, formatFileSize } from "@/lib/utils";
import { StatsCard } from "./StatsCard";

interface DashboardStatsProps {
  totalVideos: number;
  totalViews: number;
  storageUsed: number;
  loading: boolean;
}

export function DashboardStats({
  totalVideos,
  totalViews,
  storageUsed,
  loading,
}: DashboardStatsProps) {
  return (
    <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
      <StatsCard
        title="Total Videos"
        value={formatNumber(totalVideos)}
        icon={Video}
        loading={loading}
        color="violet"
      />
      <StatsCard
        title="Total Views"
        value={formatNumber(totalViews)}
        icon={Eye}
        loading={loading}
        color="blue"
      />
      <StatsCard
        title="Storage Used"
        value={formatFileSize(storageUsed)}
        icon={HardDrive}
        loading={loading}
        color="emerald"
      />
    </div>
  );
}
