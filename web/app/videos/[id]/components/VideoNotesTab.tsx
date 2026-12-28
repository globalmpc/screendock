export function VideoNotesTab() {
  return (
    <div className="flex flex-col items-center justify-center py-16 text-center px-6">
      <div className="text-5xl mb-4">📝</div>
      <h3 className="text-base font-semibold text-foreground">Your notebook awaits</h3>
      <p className="text-sm text-muted-foreground mt-2 max-w-xs">
        Soon you&apos;ll be able to jot down thoughts, bookmark key moments, and add
        personal notes while watching. Stay tuned!
      </p>
      <div className="mt-4 flex items-center gap-1.5 text-xs text-amber-600 font-medium bg-amber-50 rounded-full px-3 py-1.5">
        <span className="inline-block h-1.5 w-1.5 rounded-full bg-amber-400 animate-pulse" />
        Launching soon
      </div>
    </div>
  );
}
