import type { AdminStorage } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

interface StorageByUserTableProps {
  storage?: AdminStorage;
}

export function StorageByUserTable({ storage }: StorageByUserTableProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Storage by User</CardTitle>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>User</TableHead>
              <TableHead>Videos</TableHead>
              <TableHead>Storage Used</TableHead>
              <TableHead className="w-[200px]">Usage</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {(storage?.byUser || []).map((item) => {
              const percent = storage?.totalBytes
                ? Math.round((item.bytes / storage.totalBytes) * 100)
                : 0;

              return (
                <TableRow key={item.userId}>
                  <TableCell>
                    <p className="font-medium text-sm">
                      {item.userName || "Unknown"}
                    </p>
                  </TableCell>
                  <TableCell>{item.videoCount}</TableCell>
                  <TableCell>{item.formatted}</TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <Progress value={percent} className="h-2 flex-1" />
                      <span className="text-xs text-muted-foreground w-10 text-right">
                        {percent}%
                      </span>
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
