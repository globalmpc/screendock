"use client";

import { useAdminUsers } from "../hooks/useAdminUsers";
import { UsersHeader } from "./UsersHeader";
import { UsersSearch } from "./UsersSearch";
import { UsersTable } from "./UsersTable";
import { UsersPagination } from "./UsersPagination";

export function AdminUsersView() {
  const {
    users,
    pagination,
    isLoading,
    search,
    page,
    handleSearchChange,
    goToPreviousPage,
    goToNextPage,
    updateUserRole,
  } = useAdminUsers();

  return (
    <div className="space-y-6">
      <UsersHeader total={pagination?.total || 0} />
      <UsersSearch value={search} onChange={handleSearchChange} />
      <UsersTable
        users={users}
        isLoading={isLoading}
        onRoleChange={updateUserRole}
      />
      <UsersPagination
        pagination={pagination}
        page={page}
        onPrevious={goToPreviousPage}
        onNext={goToNextPage}
      />
    </div>
  );
}
