import type { AdminLogEntry } from "@/lib/api";
import { formatRelativeTime } from "@/lib/utils";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

interface LogsTableProps {
  logs: AdminLogEntry[];
}

const ACTION_STYLES: Record<string, string> = {
  "auth.login": "bg-emerald-50 text-emerald-700",
  "auth.login_failed": "bg-red-50 text-red-600",
  "auth.register": "bg-blue-50 text-blue-700",
  "video.create": "bg-violet-50 text-violet-700",
  "video.upload_complete": "bg-indigo-50 text-indigo-700",
  "video.delete": "bg-amber-50 text-amber-700",
  "video.shared_view": "bg-gray-100 text-gray-600",
};

export function LogsTable({ logs }: LogsTableProps) {
  if (logs.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-gray-200 bg-white py-16">
        <p className="text-sm text-muted-foreground">No activity logs found</p>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-gray-100 bg-white shadow-soft overflow-hidden">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Time</TableHead>
            <TableHead>User</TableHead>
            <TableHead>Action</TableHead>
            <TableHead>Details</TableHead>
            <TableHead>IP</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {logs.map((log) => (
            <TableRow key={log.id}>
              <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                {new Date(log.createdAt).toLocaleString()}
                <span className="block text-[10px]">
                  {formatRelativeTime(log.createdAt)}
                </span>
              </TableCell>
              <TableCell>
                {log.userName ? (
                  <div>
                    <p className="text-sm font-medium">{log.userName}</p>
                    <p className="text-xs text-muted-foreground">{log.userEmail}</p>
                  </div>
                ) : (
                  <span className="text-xs text-muted-foreground">Anonymous</span>
                )}
              </TableCell>
              <TableCell>
                <span
                  className={`inline-block rounded-lg px-2 py-1 text-xs font-medium ${ACTION_STYLES[log.action] || "bg-gray-100 text-gray-600"}`}
                >
                  {log.action}
                </span>
              </TableCell>
              <TableCell className="max-w-[280px]">
                <p className="truncate text-xs text-muted-foreground">
                  {log.metadata ? JSON.stringify(log.metadata) : log.targetId || "—"}
                </p>
              </TableCell>
              <TableCell className="text-xs text-muted-foreground">
                {log.ipAddress || "—"}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
