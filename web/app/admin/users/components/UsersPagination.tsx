import type { AdminUser, PaginatedResponse, User } from "@/lib/api";
import { Button } from "@/components/ui/button";

type Pagination = PaginatedResponse<User>["pagination"];

interface UsersPaginationProps {
  pagination?: Pagination;
  page: number;
  onPrevious: () => void;
  onNext: () => void;
}

export function UsersPagination({
  pagination,
  page,
  onPrevious,
  onNext,
}: UsersPaginationProps) {
  if (!pagination || pagination.totalPages <= 1) {
    return null;
  }

  return (
    <div className="flex items-center justify-center gap-2">
      <Button
        variant="outline"
        size="sm"
        disabled={page <= 1}
        onClick={onPrevious}
      >
        Previous
      </Button>
      <span className="text-sm text-muted-foreground">
        Page {page} of {pagination.totalPages}
      </span>
      <Button
        variant="outline"
        size="sm"
        disabled={page >= pagination.totalPages}
        onClick={onNext}
      >
        Next
      </Button>
    </div>
  );
}
