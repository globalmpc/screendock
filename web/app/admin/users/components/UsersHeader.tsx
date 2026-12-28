interface UsersHeaderProps {
  total: number;
}

export function UsersHeader({ total }: UsersHeaderProps) {
  return (
    <div>
      <h1 className="text-2xl font-bold tracking-tight">User Management</h1>
      <p className="text-muted-foreground">{total} total users</p>
    </div>
  );
}
