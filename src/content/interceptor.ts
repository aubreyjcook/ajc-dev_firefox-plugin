import {
  INTERCEPTOR_CONTROL,
  INTERCEPTOR_DELETE,
  INTERCEPTOR_DELETE_RESULT,
  INTERCEPTOR_EVENT,
  INTERCEPTOR_TWEETS_EVENT,
  PAGE_BRIDGE_SOURCE,
} from "../shared/types";
import {
  extractMediaFromGraphQlPayload,
  extractTweetIdsFromGraphQlPayload,
  isTargetGraphQlUrl,
} from "./media";

type ActiveSource = "bookmarks" | "likes" | null;

declare global {
  interface Window {
    __xMediaDownloaderPatched?: boolean;
  }
}

const PUBLIC_BEARER =
  "AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA";

const FALLBACK_QUERY_IDS: Record<"DeleteBookmark" | "UnfavoriteTweet", string> = {
  DeleteBookmark: "Wlmlj2-xzyS1GN3a6cj-mQ",
  UnfavoriteTweet: "ZYKSe-w7KEslx3JhSIk5LA",
};

let activeSource: ActiveSource = null;
let learnedQueryIds: Partial<Record<"DeleteBookmark" | "UnfavoriteTweet", string>> =
  {};
let lastAuthHeaders: Record<string, string> = {};

function readBootSource(): ActiveSource {
  const boot = document.documentElement.dataset.xMediaSource;
  if (boot === "bookmarks" || boot === "likes") {
    return boot;
  }
  return null;
}

activeSource = readBootSource();

function cookieValue(name: string): string | null {
  const match = document.cookie.match(
    new RegExp(`(?:^|; )${name.replace(/[$()*+.?[\\\]^{|}]/g, "\\$&")}=([^;]*)`),
  );
  return match ? decodeURIComponent(match[1]) : null;
}

function learnQueryIdFromUrl(url: string): void {
  try {
    const path = new URL(url, location.origin).pathname;
    const parts = path.split("/");
    const op = parts[parts.length - 1];
    const queryId = parts[parts.length - 2];
    if (op === "DeleteBookmark" || op === "UnfavoriteTweet") {
      learnedQueryIds[op] = queryId;
    }
  } catch {
    // ignore
  }
}

function captureAuthFromInit(init?: RequestInit): void {
  if (!init?.headers) {
    return;
  }

  const headers = new Headers(init.headers);
  const next: Record<string, string> = { ...lastAuthHeaders };
  for (const key of [
    "authorization",
    "x-csrf-token",
    "x-twitter-auth-type",
    "x-twitter-active-user",
    "x-twitter-client-language",
    "x-client-transaction-id",
  ]) {
    const value = headers.get(key);
    if (value) {
      next[key] = value;
    }
  }
  lastAuthHeaders = next;
}

function buildMutationHeaders(): Record<string, string> {
  const ct0 = cookieValue("ct0");
  return {
    authorization: lastAuthHeaders.authorization ?? `Bearer ${PUBLIC_BEARER}`,
    "content-type": "application/json",
    "x-csrf-token": lastAuthHeaders["x-csrf-token"] ?? ct0 ?? "",
    "x-twitter-auth-type":
      lastAuthHeaders["x-twitter-auth-type"] ?? "OAuth2Session",
    "x-twitter-active-user": lastAuthHeaders["x-twitter-active-user"] ?? "yes",
    "x-twitter-client-language":
      lastAuthHeaders["x-twitter-client-language"] ?? "en",
    ...(lastAuthHeaders["x-client-transaction-id"]
      ? { "x-client-transaction-id": lastAuthHeaders["x-client-transaction-id"] }
      : {}),
  };
}

function queryIdFor(op: "DeleteBookmark" | "UnfavoriteTweet"): string {
  return learnedQueryIds[op] ?? FALLBACK_QUERY_IDS[op];
}

function emitMedia(items: ReturnType<typeof extractMediaFromGraphQlPayload>): void {
  if (!items.length) {
    return;
  }
  window.postMessage(
    {
      channel: INTERCEPTOR_EVENT,
      source: PAGE_BRIDGE_SOURCE,
      items,
    },
    "*",
  );
}

function emitTweetIds(tweetIds: string[]): void {
  if (!tweetIds.length) {
    return;
  }
  window.postMessage(
    {
      channel: INTERCEPTOR_TWEETS_EVENT,
      source: PAGE_BRIDGE_SOURCE,
      tweetIds,
    },
    "*",
  );
}

async function handleResponse(url: string, response: Response): Promise<void> {
  if (!activeSource) {
    return;
  }
  if (!isTargetGraphQlUrl(url, activeSource)) {
    return;
  }
  if (!response.ok) {
    return;
  }

  try {
    const clone = response.clone();
    const payload = await clone.json();
    emitMedia(extractMediaFromGraphQlPayload(payload));
    emitTweetIds(extractTweetIdsFromGraphQlPayload(payload));
  } catch {
    // Ignore non-JSON or parse failures
  }
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") {
    return input;
  }
  if (input instanceof URL) {
    return input.toString();
  }
  return input.url;
}

function patchFetch(): void {
  if (window.__xMediaDownloaderPatched) {
    return;
  }
  window.__xMediaDownloaderPatched = true;

  const originalFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = requestUrl(input);
    if (url.includes("/i/api/graphql/")) {
      captureAuthFromInit(init);
      learnQueryIdFromUrl(url);
    }

    const response = await originalFetch(input, init);
    void handleResponse(url, response);
    return response;
  };
}

async function deleteTweet(
  tweetId: string,
  feed: "bookmarks" | "likes",
): Promise<boolean> {
  const op = feed === "bookmarks" ? "DeleteBookmark" : "UnfavoriteTweet";
  const queryId = queryIdFor(op);
  const response = await fetch(
    `https://x.com/i/api/graphql/${queryId}/${op}`,
    {
      method: "POST",
      credentials: "include",
      headers: buildMutationHeaders(),
      body: JSON.stringify({
        variables: { tweet_id: tweetId },
        queryId,
      }),
    },
  );
  return response.ok;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function deleteTweets(
  tweetIds: string[],
  feed: "bookmarks" | "likes",
): Promise<void> {
  for (const tweetId of tweetIds) {
    let ok = false;
    try {
      ok = await deleteTweet(tweetId, feed);
    } catch {
      ok = false;
    }

    window.postMessage(
      {
        channel: INTERCEPTOR_DELETE_RESULT,
        source: PAGE_BRIDGE_SOURCE,
        tweetId,
        ok,
      },
      "*",
    );

    await sleep(350 + Math.floor(Math.random() * 250));
  }
}

window.addEventListener("message", (event: MessageEvent) => {
  if (event.source !== window) {
    return;
  }
  const data = event.data as
    | {
        channel?: string;
        source?: string;
        action?: "enable" | "disable";
        feed?: "bookmarks" | "likes";
        tweetIds?: string[];
      }
    | undefined;

  if (!data || data.source !== PAGE_BRIDGE_SOURCE) {
    return;
  }

  if (data.channel === INTERCEPTOR_CONTROL) {
    if (data.action === "enable" && data.feed) {
      activeSource = data.feed;
      patchFetch();
      return;
    }
    if (data.action === "disable") {
      activeSource = null;
    }
    return;
  }

  if (
    data.channel === INTERCEPTOR_DELETE &&
    data.feed &&
    data.tweetIds?.length
  ) {
    void deleteTweets(data.tweetIds, data.feed);
  }
});

patchFetch();
