import type { ExtensionMessage, MessageResponse } from "../shared/messages";
import type {
  FeedSource,
  JobKind,
  JobStatus,
  MediaItem,
} from "../shared/types";
import { IDLE_STATUS, isJobRunning } from "../shared/types";

const STORAGE_KEY = "jobStatus";
const DOWNLOAD_CONCURRENCY = 2;

interface QueueEntry {
  item: MediaItem;
}

let status: JobStatus = { ...IDLE_STATUS };
let queue: QueueEntry[] = [];
let activeDownloads = 0;
let scrollFinished = false;
let stopRequested = false;
const seenKeys = new Set<string>();
const seenTweetIds = new Set<string>();

async function persistStatus(): Promise<void> {
  try {
    await browser.storage.session.set({ [STORAGE_KEY]: status });
  } catch {
    await browser.storage.local.set({ [STORAGE_KEY]: status });
  }
}

async function setStatus(patch: Partial<JobStatus>): Promise<void> {
  status = { ...status, ...patch };
  await persistStatus();
  try {
    await browser.runtime.sendMessage({
      type: "JOB_STATUS",
      status,
    } satisfies ExtensionMessage);
  } catch {
    // Popup may be closed
  }
}

function pathWarningFor(source: FeedSource, url: string): string | null {
  try {
    const path = new URL(url).pathname.toLowerCase();
    if (source === "bookmarks" && !path.includes("/i/bookmarks")) {
      return "Active tab does not look like Bookmarks (/i/bookmarks). Continuing anyway.";
    }
    if (source === "likes" && !path.includes("/likes")) {
      return "Active tab does not look like Likes (/likes). Continuing anyway.";
    }
  } catch {
    return "Could not parse the active tab URL.";
  }
  return null;
}

function filenameFor(source: FeedSource, item: MediaItem): string {
  const safeExt = item.extension.replace(/[^a-z0-9]/gi, "") || "bin";
  return `x-media/${source}/${item.tweetId}_${item.index}.${safeExt}`;
}

async function refreshPhase(): Promise<void> {
  if (
    status.phase === "stopped" ||
    status.phase === "error" ||
    status.phase === "completed"
  ) {
    return;
  }

  const pending = queue.length + activeDownloads;
  const done = scrollFinished && pending === 0;

  if (status.kind === "delete") {
    await setStatus({
      queued: status.queued,
      phase: done ? "completed" : status.queued > 0 ? "deleting" : "scrolling",
      message: done
        ? "Completed"
        : status.queued > 0
          ? "Deleting…"
          : "Scrolling…",
    });
    return;
  }

  await setStatus({
    queued: queue.length,
    phase: done ? "completed" : pending > 0 ? "downloading" : "scrolling",
    message: done ? "Completed" : pending > 0 ? "Downloading…" : "Scrolling…",
  });
}

async function processQueue(): Promise<void> {
  while (
    !stopRequested &&
    activeDownloads < DOWNLOAD_CONCURRENCY &&
    queue.length > 0 &&
    status.source &&
    status.kind === "download"
  ) {
    const entry = queue.shift();
    if (!entry) {
      break;
    }

    activeDownloads += 1;
    await setStatus({ queued: queue.length });

    const source = status.source;
    void (async () => {
      try {
        await browser.downloads.download({
          url: entry.item.url,
          filename: filenameFor(source, entry.item),
          conflictAction: "uniquify",
          saveAs: false,
        });
        await setStatus({
          downloaded: status.downloaded + 1,
        });
      } catch {
        await setStatus({
          failed: status.failed + 1,
        });
      } finally {
        activeDownloads -= 1;
        await refreshPhase();
        void processQueue();
      }
    })();
  }

  await refreshPhase();
}

async function enqueueMedia(items: MediaItem[]): Promise<void> {
  if (
    stopRequested ||
    status.kind !== "download" ||
    status.phase === "stopped" ||
    status.phase === "idle"
  ) {
    return;
  }

  let added = 0;
  for (const item of items) {
    if (seenKeys.has(item.key)) {
      continue;
    }
    seenKeys.add(item.key);
    queue.push({ item });
    added += 1;
  }

  if (added > 0) {
    await setStatus({
      found: status.found + added,
      queued: queue.length,
      phase: "downloading",
      message: "Downloading…",
    });
    void processQueue();
  }
}

async function enqueueDelete(tweetIds: string[]): Promise<void> {
  if (
    stopRequested ||
    status.kind !== "delete" ||
    status.phase === "stopped" ||
    status.phase === "idle"
  ) {
    return;
  }

  let added = 0;
  for (const id of tweetIds) {
    if (seenTweetIds.has(id)) {
      continue;
    }
    seenTweetIds.add(id);
    added += 1;
  }

  if (added > 0) {
    await setStatus({
      found: status.found + added,
      queued: status.queued + added,
      phase: "deleting",
      message: "Deleting…",
    });
  }
}

async function onDeleteProgress(deleted: number, failed: number): Promise<void> {
  if (status.kind !== "delete") {
    return;
  }

  const queued = Math.max(0, status.queued - deleted - failed);
  const done = scrollFinished && queued === 0;

  await setStatus({
    deleted: status.deleted + deleted,
    failed: status.failed + failed,
    queued,
    phase: done ? "completed" : queued > 0 ? "deleting" : "scrolling",
    message: done ? "Completed" : queued > 0 ? "Deleting…" : "Scrolling…",
  });
}

async function tellContent(
  tabId: number,
  message: ExtensionMessage,
): Promise<MessageResponse> {
  try {
    return (await browser.tabs.sendMessage(tabId, message)) as MessageResponse;
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function startJob(
  kind: JobKind,
  source: FeedSource,
  tabId: number,
): Promise<MessageResponse> {
  if (isJobRunning(status.phase)) {
    return {
      ok: false,
      error: `A ${status.kind ?? "job"} is already running. Stop it before starting another.`,
    };
  }

  const tab = await browser.tabs.get(tabId);
  const url = tab.url ?? "";
  if (!/https?:\/\/(www\.)?(x|twitter)\.com\//i.test(url)) {
    return { ok: false, error: "Open an x.com or twitter.com tab first." };
  }

  stopRequested = false;
  scrollFinished = false;
  queue = [];
  activeDownloads = 0;
  seenKeys.clear();
  seenTweetIds.clear();

  const warning = pathWarningFor(source, url);
  status = {
    phase: "scrolling",
    kind,
    source,
    tabId,
    found: 0,
    downloaded: 0,
    deleted: 0,
    failed: 0,
    queued: 0,
    message: "Scrolling…",
    pathWarning: warning,
  };
  await persistStatus();

  const response = await tellContent(tabId, {
    type: "CONTENT_START",
    kind,
    source,
  });
  if (!response.ok) {
    status = {
      ...IDLE_STATUS,
      phase: "error",
      message: response.error,
    };
    await persistStatus();
    return response;
  }

  await setStatus({});
  return { ok: true, status, warning: warning ?? undefined };
}

async function stopJob(): Promise<MessageResponse> {
  stopRequested = true;
  queue = [];
  scrollFinished = true;

  if (status.tabId != null) {
    await tellContent(status.tabId, { type: "CONTENT_STOP" });
  }

  await setStatus({
    phase: "stopped",
    message: "Stopped",
    queued: 0,
  });

  return { ok: true, status };
}

async function onScrollIdle(): Promise<void> {
  if (stopRequested) {
    return;
  }
  scrollFinished = true;
  if (status.tabId != null) {
    await tellContent(status.tabId, { type: "CONTENT_STOP" });
  }
  await refreshPhase();
}

browser.runtime.onMessage.addListener((message: ExtensionMessage) => {
  if (message.type === "START_JOB") {
    return startJob(message.kind, message.source, message.tabId);
  }
  if (message.type === "STOP_JOB") {
    return stopJob();
  }
  if (message.type === "GET_STATUS") {
    return Promise.resolve({ ok: true, status } satisfies MessageResponse);
  }
  if (message.type === "ENQUEUE_MEDIA") {
    return enqueueMedia(message.items).then(() => ({ ok: true, status }));
  }
  if (message.type === "ENQUEUE_DELETE") {
    return enqueueDelete(message.tweetIds).then(() => ({ ok: true, status }));
  }
  if (message.type === "DELETE_PROGRESS") {
    return onDeleteProgress(message.deleted, message.failed).then(() => ({
      ok: true,
      status,
    }));
  }
  if (message.type === "SCROLL_IDLE") {
    return onScrollIdle().then(() => ({ ok: true, status }));
  }
  if (message.type === "CONTENT_ERROR") {
    return setStatus({
      phase: "error",
      message: message.message,
    }).then(() => ({ ok: true, status }));
  }
  return undefined;
});

void persistStatus();
