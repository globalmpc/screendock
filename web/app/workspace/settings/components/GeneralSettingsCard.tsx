import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";

interface GeneralSettingsCardProps {
  name: string;
  slug: string;
  onNameChange: (value: string) => void;
  onSlugChange: (value: string) => void;
}

export function GeneralSettingsCard({
  name,
  slug,
  onNameChange,
  onSlugChange,
}: GeneralSettingsCardProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>General</CardTitle>
        <CardDescription>Basic workspace information</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="ws-name">Workspace Name</Label>
          <Input
            id="ws-name"
            value={name}
            onChange={(e) => onNameChange(e.target.value)}
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor="ws-slug">Slug</Label>
          <Input
            id="ws-slug"
            value={slug}
            onChange={(e) => onSlugChange(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            Used in URLs: record.example.com/{slug || "your-workspace"}
          </p>
        </div>

        <div className="space-y-2">
          <Label>Logo</Label>
          <div className="flex items-center gap-4">
            <div className="h-16 w-16 rounded-lg bg-muted flex items-center justify-center text-xl font-bold">
              {name.charAt(0) || "W"}
            </div>
            <Button variant="outline" size="sm">
              Upload Logo
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
