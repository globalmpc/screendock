// Public site identity, shared by page metadata and share-link previews.

export const SITE_URL = (
  process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000"
).replace(/\/$/, "");

// Product name shown in metadata, footer and structured data
export const SITE_NAME = process.env.NEXT_PUBLIC_APP_NAME || "ScreenDock";
