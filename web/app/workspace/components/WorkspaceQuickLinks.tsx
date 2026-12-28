import Link from "next/link";
import { Users, FolderOpen, Settings } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";

export function WorkspaceQuickLinks() {
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      <Link href="/workspace/members">
        <Card className="hover:shadow-md transition-shadow cursor-pointer">
          <CardContent className="flex items-center gap-4 p-6">
            <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
              <Users className="h-6 w-6" />
            </div>
            <div>
              <p className="font-medium">Team Members</p>
              <p className="text-sm text-muted-foreground">
                Manage members and roles
              </p>
            </div>
          </CardContent>
        </Card>
      </Link>

      <Link href="/folders">
        <Card className="hover:shadow-md transition-shadow cursor-pointer">
          <CardContent className="flex items-center gap-4 p-6">
            <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-green-50 text-green-600">
              <FolderOpen className="h-6 w-6" />
            </div>
            <div>
              <p className="font-medium">Folders</p>
              <p className="text-sm text-muted-foreground">
                Organize your videos
              </p>
            </div>
          </CardContent>
        </Card>
      </Link>

      <Link href="/workspace/settings">
        <Card className="hover:shadow-md transition-shadow cursor-pointer">
          <CardContent className="flex items-center gap-4 p-6">
            <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-purple-50 text-purple-600">
              <Settings className="h-6 w-6" />
            </div>
            <div>
              <p className="font-medium">Settings</p>
              <p className="text-sm text-muted-foreground">
                Workspace configuration
              </p>
            </div>
          </CardContent>
        </Card>
      </Link>
    </div>
  );
}
