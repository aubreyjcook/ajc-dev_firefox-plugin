import type { ExtensionMessage, MessageResponse } from "../shared/messages";
import type { FeedSource, JobKind, MediaItem } from "../shared/types";
import {
  INTERCEPTOR_CONTROL,
  INTERCEPTOR_DELETE,
  INTERCEPTOR_DELETE_RESULT,
  INTERCEPTOR_EVENT,
  INTERCEPTOR_TWEETS_EVENT,
  PAGE_BRIDGE_SOURCE,
} from "../shared/types";
import { createScrollController } from "./scroll";

const PENDING_START_KEY = "xMediaPendingStart";

const scroll = createScrollController();
let jobActive = false;
let jobKind: JobKind = "download";
let jobSource: FeedSource = "bookmarks";
let seenKeys = new Set<string>();
let seenTweetIds = new Set<string>();
let deleteQueued = 0;
let deleteInFlight = 0;

function injectInterceptor(): void {
  if (document.documentElement.dataset.xMediaInterceptor === "1") {
    return;
  }
  document.documentElement.dataset.xMediaInterceptor = "1";

  const pendingBoot = sessionStorage.getItem(PENDING_START_KEY);
  const parsed = parsePending(pendingBoot);
  if (parsed) {
    document.documentElement.dataset.xMediaSource = parsed.source;
  }

  const script = document.createElement("script");
  script.src = browser.runtime.getURL("interceptor.js");
  script.async = false;
  (document.documentElement || document.head || document).appendChild(script);
  script.addEventListener("load", () => script.remove());
}

function parsePending(
  raw: string | null,
): { kind: JobKind; source: FeedSource } | null {
  if (!raw) {
    return null;
  }
  const [kind, source] = raw.split(":");
  if (
    (kind === "download" || kind === "delete") &&
    (source === "bookmarks" || source === "likes")
  ) {
    return { kind, source };
  }
  // Back-compat with older pending values
  if (raw === "bookmarks" || raw === "likes") {
    return { kind: "download", source: raw };
  }
  return null;
}

function setInterceptor(enabled: boolean, source?: FeedSource): void {
  if (enabled && source) {
    document.documentElement.dataset.xMediaSource = source;
  } else {
    delete document.documentElement.dataset.xMediaSource;
  }

  window.postMessage(
    enabled
      ? {
          channel: INTERCEPTOR_CONTROL,
          source: PAGE_BRIDGE_SOURCE,
          action: "enable",
          feed: source,
        }
      : {
          channel: INTERCEPTOR_CONTROL,
          source: PAGE_BRIDGE_SOURCE,
          action: "disable",
        },
    "*",
  );
}

async function sendToBackground(
  message: ExtensionMessage,
): Promise<MessageResponse> {
  try {
    return (await browser.runtime.sendMessage(message)) as MessageResponse;
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function requestDeletes(tweetIds: string[]): void {
  if (!tweetIds.length) {
    return;
  }
  deleteQueued += tweetIds.length;
  deleteInFlight += tweetIds.length;
  scroll.notifyMediaSeen(tweetIds.length);
  void sendToBackground({ type: "ENQUEUE_DELETE", tweetIds });
  window.postMessage(
    {
      channel: INTERCEPTOR_DELETE,
      source: PAGE_BRIDGE_SOURCE,
      feed: jobSource,
      tweetIds,
    },
    "*",
  );
}

function onBridgeMessage(event: MessageEvent): void {
  if (!jobActive || event.source !== window) {
    return;
  }

  const data = event.data as
    | {
        channel?: string;
        source?: string;
        items?: MediaItem[];
        tweetIds?: string[];
        tweetId?: string;
        ok?: boolean;
      }
    | undefined;

  if (!data || data.source !== PAGE_BRIDGE_SOURCE) {
    return;
  }

  if (jobKind === "download" && data.channel === INTERCEPTOR_EVENT) {
    if (!data.items?.length) {
      return;
    }
    const fresh = data.items.filter((item) => {
      if (seenKeys.has(item.key)) {
        return false;
      }
      seenKeys.add(item.key);
      return true;
    });
    if (!fresh.length) {
      return;
    }
    scroll.notifyMediaSeen(fresh.length);
    void sendToBackground({ type: "ENQUEUE_MEDIA", items: fresh });
    return;
  }

  if (jobKind === "delete" && data.channel === INTERCEPTOR_TWEETS_EVENT) {
    if (!data.tweetIds?.length) {
      return;
    }
    const fresh = data.tweetIds.filter((id) => {
      if (seenTweetIds.has(id)) {
        return false;
      }
      seenTweetIds.add(id);
      return true;
    });
    if (!fresh.length) {
      return;
    }
    requestDeletes(fresh);
    return;
  }

  if (jobKind === "delete" && data.channel === INTERCEPTOR_DELETE_RESULT) {
    deleteInFlight = Math.max(0, deleteInFlight - 1);
    deleteQueued = Math.max(0, deleteQueued - 1);
    void sendToBackground({
      type: "DELETE_PROGRESS",
      deleted: data.ok ? 1 : 0,
      failed: data.ok ? 0 : 1,
    });
  }
}

function stopJob(): void {
  jobActive = false;
  sessionStorage.removeItem(PENDING_START_KEY);
  scroll.stop();
  setInterceptor(false);
}

function encodePending(kind: JobKind, source: FeedSource): string {
  return `${kind}:${source}`;
}

function startJob(kind: JobKind, source: FeedSource): void {
  sessionStorage.setItem(PENDING_START_KEY, encodePending(kind, source));
  setInterceptor(true, source);
  location.reload();
}

function resumePending(kind: JobKind, source: FeedSource): void {
  jobKind = kind;
  jobSource = source;
  setInterceptor(true, source);
  jobActive = true;
  seenKeys = new Set();
  seenTweetIds = new Set();
  deleteQueued = 0;
  deleteInFlight = 0;

  const startScroll = () => {
    if (!jobActive) {
      return;
    }
    scroll.start(() => {
      // For delete jobs, wait briefly for in-flight deletes before idle.
      const finish = () => {
        void sendToBackground({ type: "SCROLL_IDLE" });
      };
      if (jobKind === "delete" && deleteInFlight > 0) {
        const timer = window.setInterval(() => {
          if (deleteInFlight <= 0 || !jobActive) {
            window.clearInterval(timer);
            finish();
          }
        }, 400);
        return;
      }
      finish();
    });
  };

  if (document.readyState === "complete") {
    setTimeout(startScroll, 800);
  } else {
    window.addEventListener("load", () => setTimeout(startScroll, 800), {
      once: true,
    });
  }
}

injectInterceptor();
window.addEventListener("message", onBridgeMessage);

const pending = parsePending(sessionStorage.getItem(PENDING_START_KEY));
if (pending) {
  sessionStorage.removeItem(PENDING_START_KEY);
  resumePending(pending.kind, pending.source);
}

browser.runtime.onMessage.addListener((message: ExtensionMessage) => {
  if (message.type === "CONTENT_START") {
    startJob(message.kind, message.source);
    return Promise.resolve({ ok: true } satisfies MessageResponse);
  }

  if (message.type === "CONTENT_STOP") {
    stopJob();
    return Promise.resolve({ ok: true } satisfies MessageResponse);
  }

  return undefined;
});
