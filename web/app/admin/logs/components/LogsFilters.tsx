import { Search } from "lucide-react";
import { LOG_ACTIONS } from "../hooks/useAdminLogs";

interface LogsFiltersProps {
  search: string;
  onSearchChange: (value: string) => void;
  action: string;
  onActionChange: (value: string) => void;
}

export function LogsFilters({
  search,
  onSearchChange,
  action,
  onActionChange,
}: LogsFiltersProps) {
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-gray-100 bg-white p-4 shadow-soft sm:flex-row">
      <div className="relative flex-1 max-w-sm">
        <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <input
          type="text"
          placeholder="Search by user name or email..."
          className="w-full h-10 rounded-xl border border-gray-200 bg-gray-50/80 pl-10 pr-4 text-sm focus:border-violet-300 focus:bg-white focus:outline-none focus:ring-2 focus:ring-violet-500/20 transition-all"
          value={search}
          onChange={(event) => onSearchChange(event.target.value)}
        />
      </div>
      <select
        value={action}
        onChange={(event) => onActionChange(event.target.value)}
        className="h-10 rounded-xl border border-gray-200 bg-white px-3 text-sm focus:border-violet-300 focus:outline-none focus:ring-2 focus:ring-violet-500/20"
      >
        <option value="">All actions</option>
        {LOG_ACTIONS.map((logAction) => (
          <option key={logAction} value={logAction}>
            {logAction}
          </option>
        ))}
      </select>
    </div>
  );
}
