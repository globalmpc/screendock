import { FolderDetailView } from "./components/FolderDetailView";

export default function FolderPage({ params }: { params: { id: string } }) {
  return <FolderDetailView folderId={params.id} />;
}
