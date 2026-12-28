import type { AdminUser } from "@/lib/api";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { UsersTableRow } from "./UsersTableRow";

interface UsersTableProps {
  users: AdminUser[];
  isLoading: boolean;
  onRoleChange: (userId: string, role: string) => void;
}

export function UsersTable({ users, isLoading, onRoleChange }: UsersTableProps) {
  if (isLoading) {
    return <Skeleton className="h-96 w-full" />;
  }

  return (
    <div className="rounded-md border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>User</TableHead>
            <TableHead>Email</TableHead>
            <TableHead>Role</TableHead>
            <TableHead>Joined</TableHead>
            <TableHead>Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {users.map((user) => (
            <UsersTableRow
              key={user.id}
              user={user}
              onRoleChange={onRoleChange}
            />
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
