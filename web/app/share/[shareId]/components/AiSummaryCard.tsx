import type { Video } from "@/lib/api";

interface AiSummaryCardProps {
  video: Video;
}

export function AiSummaryCard({ video }: AiSummaryCardProps) {
  if (!video.summary) {
    return null;
  }

  return (
    <div className="rounded-2xl bg-white p-6 shadow-soft">
      <h3 className="text-sm font-semibold mb-2">AI Summary</h3>
      <p className="text-sm text-muted-foreground">{video.summary}</p>
      {video.keyPoints && video.keyPoints.length > 0 && (
        <div className="mt-3">
          <h4 className="text-xs font-semibold text-muted-foreground uppercase mb-2">
            Key Points
          </h4>
          <ul className="space-y-1">
            {video.keyPoints.map((point, index) => (
              <li
                key={index}
                className="text-sm text-muted-foreground flex gap-2"
              >
                <span className="text-violet-500 shrink-0">•</span>
                {point}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
