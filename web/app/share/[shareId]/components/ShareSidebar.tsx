import { MessageSquare, FileText, Info } from "lucide-react";
import type { Video } from "@/lib/api";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CommentsTab } from "./CommentsTab";
import { TranscriptTab } from "./TranscriptTab";
import { DetailsTab } from "./DetailsTab";

interface ShareSidebarProps {
  video: Video;
}

export function ShareSidebar({ video }: ShareSidebarProps) {
  const comments = video.comments || [];

  return (
    <div className="rounded-2xl bg-white shadow-soft overflow-hidden">
      <Tabs defaultValue="comments" className="h-full">
        <TabsList className="w-full rounded-none border-b bg-transparent h-12 px-2">
          <TabsTrigger
            value="comments"
            className="flex-1 gap-1.5 rounded-lg data-[state=active]:bg-violet-50 data-[state=active]:text-violet-700"
          >
            <MessageSquare className="h-3.5 w-3.5" />
            Comments ({comments.length})
          </TabsTrigger>
          <TabsTrigger
            value="transcript"
            className="flex-1 gap-1.5 rounded-lg data-[state=active]:bg-violet-50 data-[state=active]:text-violet-700"
          >
            <FileText className="h-3.5 w-3.5" />
            Transcript
          </TabsTrigger>
          <TabsTrigger
            value="details"
            className="flex-1 gap-1.5 rounded-lg data-[state=active]:bg-violet-50 data-[state=active]:text-violet-700"
          >
            <Info className="h-3.5 w-3.5" />
            Details
          </TabsTrigger>
        </TabsList>

        <TabsContent
          value="comments"
          className="p-4 max-h-[600px] overflow-y-auto"
        >
          <CommentsTab comments={comments} />
        </TabsContent>

        <TabsContent
          value="transcript"
          className="p-4 max-h-[600px] overflow-y-auto"
        >
          <TranscriptTab transcript={video.transcription} />
        </TabsContent>

        <TabsContent value="details" className="p-4">
          <DetailsTab video={video} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
