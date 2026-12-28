import Link from "next/link";
import { ChevronRight, Home } from "lucide-react";

interface FolderBreadcrumbProps {
  folderName: string;
}

export function FolderBreadcrumb({ folderName }: FolderBreadcrumbProps) {
  return (
    <nav className="flex items-center gap-1 text-sm text-muted-foreground">
      <Link
        href="/folders"
        className="flex items-center gap-1 hover:text-foreground"
      >
        <Home className="h-4 w-4" />
        Folders
      </Link>
      <ChevronRight className="h-4 w-4" />
      <span className="text-foreground font-medium">{folderName}</span>
    </nav>
  );
}
