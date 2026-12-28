import { Shield, Users, Eye } from "lucide-react";
import { Badge } from "@/components/ui/badge";

interface RoleBadgeProps {
  role: string;
}

export function RoleBadge({ role }: RoleBadgeProps) {
  switch (role) {
    case "ADMIN":
      return (
        <Badge className="bg-violet-100 text-violet-700 hover:bg-violet-100 border-0 gap-1">
          <Shield className="h-3 w-3" /> Admin
        </Badge>
      );
    case "MEMBER":
      return (
        <Badge className="bg-blue-50 text-blue-700 hover:bg-blue-50 border-0 gap-1">
          <Users className="h-3 w-3" /> Member
        </Badge>
      );
    default:
      return (
        <Badge className="bg-gray-100 text-gray-700 hover:bg-gray-100 border-0 gap-1">
          <Eye className="h-3 w-3" /> Viewer
        </Badge>
      );
  }
}
