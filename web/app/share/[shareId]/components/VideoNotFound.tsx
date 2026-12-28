export function VideoNotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#FAFAFA] p-4">
      <div className="w-full max-w-sm rounded-2xl bg-white p-8 shadow-soft text-center">
        <p className="text-lg font-bold">Video not found</p>
        <p className="text-sm text-muted-foreground mt-2">
          This video may have been deleted or the link is invalid.
        </p>
      </div>
    </div>
  );
}
