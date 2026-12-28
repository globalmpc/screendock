import { Button } from "@/components/ui/button";

interface SettingsFooterProps {
  isSaving: boolean;
  onSave: () => void;
}

export function SettingsFooter({ isSaving, onSave }: SettingsFooterProps) {
  return (
    <div className="flex justify-end">
      <Button onClick={onSave} disabled={isSaving}>
        {isSaving ? "Saving..." : "Save Changes"}
      </Button>
    </div>
  );
}
