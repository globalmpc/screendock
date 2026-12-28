"use client";

import { useAdminStorage } from "../hooks/useAdminStorage";
import { StorageSkeleton } from "./StorageSkeleton";
import { StorageHeader } from "./StorageHeader";
import { StorageOverviewCard } from "./StorageOverviewCard";
import { StorageByUserTable } from "./StorageByUserTable";

export function AdminStorageView() {
  const { storage, isLoading } = useAdminStorage();

  if (isLoading) {
    return <StorageSkeleton />;
  }

  return (
    <div className="space-y-6">
      <StorageHeader />
      <StorageOverviewCard storage={storage} />
      <StorageByUserTable storage={storage} />
    </div>
  );
}
