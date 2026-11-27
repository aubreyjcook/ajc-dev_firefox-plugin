import type { FeedSource, JobKind, JobStatus, MediaItem } from "./types";

export type ExtensionMessage =
  | { type: "START_JOB"; kind: JobKind; source: FeedSource; tabId: number }
  | { type: "STOP_JOB" }
  | { type: "GET_STATUS" }
  | { type: "ENQUEUE_MEDIA"; items: MediaItem[] }
  | { type: "ENQUEUE_DELETE"; tweetIds: string[] }
  | { type: "DELETE_PROGRESS"; deleted: number; failed: number }
  | { type: "SCROLL_IDLE" }
  | { type: "CONTENT_ERROR"; message: string }
  | { type: "JOB_STATUS"; status: JobStatus }
  | { type: "CONTENT_START"; kind: JobKind; source: FeedSource }
  | { type: "CONTENT_STOP" };

export type MessageResponse =
  | { ok: true; status?: JobStatus; warning?: string }
  | { ok: false; error: string };
