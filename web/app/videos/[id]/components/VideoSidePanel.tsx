"use client";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CommentThread } from "@/components/comments/CommentThread";
import { VideoDetails } from "@/components/video/VideoDetails";
import type { Video } from "@/lib/api";
import { VideoTranscriptTab } from "./VideoTranscriptTab";
import { VideoSummaryTab } from "./VideoSummaryTab";
import { VideoNotesTab } from "./VideoNotesTab";

interface VideoSidePanelProps {
  video: Video;
  videoId: string;
  currentTime: number;
  isCreator: boolean;
  onUpdate: () => void;
}

export function VideoSidePanel({
  video,
  videoId,
  currentTime,
  isCreator,
  onUpdate,
}: VideoSidePanelProps) {
  return (
    <div className="rounded-2xl bg-white shadow-soft overflow-hidden">
      <Tabs defaultValue="comments" className="w-full">
        <TabsList className="w-full rounded-none border-b bg-transparent h-11 px-1">
          <TabsTrigger
            value="comments"
            className="flex-1 text-xs rounded-lg data-[state=active]:bg-violet-50 data-[state=active]:text-violet-700"
          >
            Comments
          </TabsTrigger>
          <TabsTrigger
            value="transcript"
            className="flex-1 text-xs rounded-lg data-[state=active]:bg-violet-50 data-[state=active]:text-violet-700"
          >
            Transcript
          </TabsTrigger>
          <TabsTrigger
            value="summary"
            className="flex-1 text-xs rounded-lg data-[state=active]:bg-violet-50 data-[state=active]:text-violet-700"
          >
            Summary
          </TabsTrigger>
          <TabsTrigger
            value="notes"
            className="flex-1 text-xs rounded-lg data-[state=active]:bg-violet-50 data-[state=active]:text-violet-700"
          >
            Notes
          </TabsTrigger>
          <TabsTrigger
            value="details"
            className="flex-1 text-xs rounded-lg data-[state=active]:bg-violet-50 data-[state=active]:text-violet-700"
          >
            Details
          </TabsTrigger>
        </TabsList>

        <TabsContent value="comments" className="p-3">
          <CommentThread videoId={videoId} currentTime={currentTime} />
        </TabsContent>

        <TabsContent value="transcript" className="p-4 max-h-[500px] overflow-y-auto">
          <VideoTranscriptTab video={video} />
        </TabsContent>

        <TabsContent value="summary" className="p-4 max-h-[500px] overflow-y-auto">
          <VideoSummaryTab video={video} />
        </TabsContent>

        <TabsContent value="notes" className="p-4">
          <VideoNotesTab />
        </TabsContent>

        <TabsContent value="details" className="p-3">
          <VideoDetails video={video} editable={isCreator} onUpdate={onUpdate} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
