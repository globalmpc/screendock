"use client";

import { useRecordPage } from "../hooks/useRecordPage";
import { ViewerRestriction } from "./ViewerRestriction";
import { RecordStudio } from "./RecordStudio";
import { DriveRequired } from "./DriveRequired";

export function RecordView() {
  const { isViewer, folderId, needsDrive } = useRecordPage();

  if (isViewer) {
    return <ViewerRestriction />;
  }

  if (needsDrive) {
    return <DriveRequired />;
  }

  return <RecordStudio folderId={folderId} />;
}
