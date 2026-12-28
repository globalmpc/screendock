import { X } from "lucide-react";

interface CreateFolderModalProps {
  name: string;
  onNameChange: (name: string) => void;
  onClose: () => void;
  onSubmit: () => void;
  isCreating: boolean;
}

export function CreateFolderModal({
  name,
  onNameChange,
  onClose,
  onSubmit,
  isCreating,
}: CreateFolderModalProps) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm">
      <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl animate-scale-in">
        <div className="flex items-center justify-between mb-5">
          <h2 className="text-lg font-semibold">Create Folder</h2>
          <button
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-gray-100 transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-sm font-medium">Folder Name</label>
            <input
              placeholder="e.g., Engineering, Product, All Hands"
              value={name}
              onChange={(event) => onNameChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && name.trim()) {
                  onSubmit();
                }
              }}
              className="w-full h-10 rounded-xl border border-gray-200 bg-white px-4 text-sm placeholder:text-muted-foreground focus:border-violet-300 focus:outline-none focus:ring-2 focus:ring-violet-500/20 transition-all"
              autoFocus
            />
          </div>
          <div className="flex gap-3">
            <button
              onClick={onClose}
              className="flex-1 h-10 rounded-xl border border-gray-200 text-sm font-medium hover:bg-gray-50 transition-all"
            >
              Cancel
            </button>
            <button
              onClick={onSubmit}
              disabled={!name.trim() || isCreating}
              className="flex-1 h-10 rounded-xl bg-violet-600 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
            >
              {isCreating ? "Creating..." : "Create"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
