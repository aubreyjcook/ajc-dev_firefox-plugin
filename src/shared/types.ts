export type FeedSource = "bookmarks" | "likes";

export type JobKind = "download" | "delete";

export type JobPhase =
  | "idle"
  | "scrolling"
  | "downloading"
  | "deleting"
  | "completed"
  | "stopped"
  | "error";

export interface MediaItem {
  key: string;
  tweetId: string;
  index: number;
  url: string;
  extension: string;
  kind: "photo" | "video" | "animated_gif";
}

export interface JobStatus {
  phase: JobPhase;
  kind: JobKind | null;
  source: FeedSource | null;
  tabId: number | null;
  found: number;
  downloaded: number;
  deleted: number;
  failed: number;
  queued: number;
  message: string;
  pathWarning: string | null;
}

export const IDLE_STATUS: JobStatus = {
  phase: "idle",
  kind: null,
  source: null,
  tabId: null,
  found: 0,
  downloaded: 0,
  deleted: 0,
  failed: 0,
  queued: 0,
  message: "Idle",
  pathWarning: null,
};

export const INTERCEPTOR_EVENT = "x-media-downloader:media";
export const INTERCEPTOR_TWEETS_EVENT = "x-media-downloader:tweets";
export const INTERCEPTOR_CONTROL = "x-media-downloader:control";
export const INTERCEPTOR_DELETE = "x-media-downloader:delete";
export const INTERCEPTOR_DELETE_RESULT = "x-media-downloader:delete-result";
export const PAGE_BRIDGE_SOURCE = "x-media-downloader";

export function isJobRunning(phase: JobPhase): boolean {
  return (
    phase === "scrolling" || phase === "downloading" || phase === "deleting"
  );
}
