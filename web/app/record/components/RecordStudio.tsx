import { Sparkles, FolderOpen } from "lucide-react";
import { ScreenRecorder } from "@/components/recorder/ScreenRecorder";

interface RecordStudioProps {
  folderId: string | undefined;
}

export function RecordStudio({ folderId }: RecordStudioProps) {
  return (
    <div className="mx-auto max-w-5xl animate-fade-in">
      <div className="mb-8">
        <div className="flex items-center gap-2 mb-1">
          <Sparkles className="h-4 w-4 text-violet-500" />
          <span className="text-sm font-medium text-violet-600">Studio</span>
        </div>
        <h1 className="text-2xl font-bold tracking-tight">Record</h1>
        <p className="text-muted-foreground mt-1">
          Record your screen, camera, or both. Share instantly with your team.
        </p>
        {folderId && (
          <div className="mt-2 flex items-center gap-1.5 text-sm text-violet-600 bg-violet-50 rounded-lg px-3 py-1.5 w-fit">
            <FolderOpen className="h-3.5 w-3.5" />
            Recording will be saved to this folder
          </div>
        )}
      </div>
      <ScreenRecorder folderId={folderId} />
    </div>
  );
}
