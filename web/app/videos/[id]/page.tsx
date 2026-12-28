import { VideoDetail } from "./components/VideoDetail";

export default function VideoPage({ params }: { params: { id: string } }) {
  return <VideoDetail videoId={params.id} />;
}
