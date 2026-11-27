import type { MediaItem } from "../shared/types";

interface VideoVariant {
  bitrate?: number;
  content_type?: string;
  url?: string;
}

interface TweetMedia {
  type?: string;
  media_url_https?: string;
  media_url?: string;
  video_info?: {
    variants?: VideoVariant[];
  };
}

interface TweetLegacy {
  id_str?: string;
  extended_entities?: { media?: TweetMedia[] };
  entities?: { media?: TweetMedia[] };
}

interface TweetResult {
  rest_id?: string;
  legacy?: TweetLegacy;
  tweet?: TweetResult;
}

const SIZE_SUFFIX = /:(?:thumb|small|medium|large|orig)$/i;

/** Force X CDN stills to the original upload resolution. */
export function toOriginalImageUrl(rawUrl: string): string {
  const url = new URL(rawUrl);
  url.pathname = url.pathname.replace(SIZE_SUFFIX, "");

  const format = url.searchParams.get("format");
  url.search = "";
  if (format) {
    url.searchParams.set("format", format);
  }
  url.searchParams.set("name", "orig");
  return url.toString();
}

function extensionFromUrl(url: string, fallback: string): string {
  try {
    const parsed = new URL(url);
    const format = parsed.searchParams.get("format");
    if (format) {
      return format.toLowerCase();
    }
    const match = parsed.pathname.match(/\.([a-z0-9]+)$/i);
    if (match) {
      return match[1].toLowerCase();
    }
  } catch {
    // ignore
  }
  return fallback;
}

function bestVideoVariant(variants: VideoVariant[] | undefined): string | null {
  if (!variants?.length) {
    return null;
  }

  const mp4s = variants.filter(
    (v) => v.content_type === "video/mp4" && typeof v.url === "string",
  );
  if (!mp4s.length) {
    return null;
  }

  mp4s.sort((a, b) => (b.bitrate ?? 0) - (a.bitrate ?? 0));
  return mp4s[0].url ?? null;
}

function unwrapTweet(node: unknown): TweetResult | null {
  if (!node || typeof node !== "object") {
    return null;
  }

  const obj = node as Record<string, unknown>;

  if (obj.tweet && typeof obj.tweet === "object") {
    return unwrapTweet(obj.tweet);
  }

  if (obj.legacy || obj.rest_id) {
    return obj as TweetResult;
  }

  const result = obj.result;
  if (result && typeof result === "object") {
    const r = result as Record<string, unknown>;
    if (r.__typename === "TweetWithVisibilityResults" && r.tweet) {
      return unwrapTweet(r.tweet);
    }
    return unwrapTweet(result);
  }

  return null;
}

function tweetIdOf(tweet: TweetResult): string | null {
  return tweet.legacy?.id_str ?? tweet.rest_id ?? null;
}

function mediaFromTweet(tweet: TweetResult): MediaItem[] {
  const legacy = tweet.legacy;
  if (!legacy) {
    return [];
  }

  const tweetId = tweetIdOf(tweet);
  if (!tweetId) {
    return [];
  }

  const mediaList =
    legacy.extended_entities?.media ?? legacy.entities?.media ?? [];
  const items: MediaItem[] = [];

  mediaList.forEach((media, index) => {
    const type = media.type ?? "photo";

    if (type === "photo") {
      const raw = media.media_url_https ?? media.media_url;
      if (!raw) {
        return;
      }
      const url = toOriginalImageUrl(raw);
      items.push({
        key: `${tweetId}_${index}`,
        tweetId,
        index,
        url,
        extension: extensionFromUrl(url, "jpg"),
        kind: "photo",
      });
      return;
    }

    if (type === "video" || type === "animated_gif") {
      const url = bestVideoVariant(media.video_info?.variants);
      if (!url) {
        return;
      }
      items.push({
        key: `${tweetId}_${index}`,
        tweetId,
        index,
        url,
        extension: extensionFromUrl(url, "mp4"),
        kind: type,
      });
    }
  });

  return items;
}

function walkForTweets(
  node: unknown,
  out: TweetResult[],
  seen: Set<object>,
  requireMedia: boolean,
): void {
  if (!node || typeof node !== "object") {
    return;
  }
  if (seen.has(node as object)) {
    return;
  }
  seen.add(node as object);

  if (Array.isArray(node)) {
    for (const child of node) {
      walkForTweets(child, out, seen, requireMedia);
    }
    return;
  }

  const obj = node as Record<string, unknown>;
  const tweet = unwrapTweet(obj);
  if (tweet && tweetIdOf(tweet)) {
    if (
      !requireMedia ||
      tweet.legacy?.extended_entities?.media ||
      tweet.legacy?.entities?.media
    ) {
      out.push(tweet);
    }
  }

  for (const value of Object.values(obj)) {
    walkForTweets(value, out, seen, requireMedia);
  }
}

export function extractMediaFromGraphQlPayload(payload: unknown): MediaItem[] {
  const tweets: TweetResult[] = [];
  walkForTweets(payload, tweets, new Set(), true);

  const byKey = new Map<string, MediaItem>();
  for (const tweet of tweets) {
    for (const item of mediaFromTweet(tweet)) {
      byKey.set(item.key, item);
    }
  }
  return [...byKey.values()];
}

export function extractTweetIdsFromGraphQlPayload(payload: unknown): string[] {
  const tweets: TweetResult[] = [];
  walkForTweets(payload, tweets, new Set(), false);

  const ids = new Set<string>();
  for (const tweet of tweets) {
    const id = tweetIdOf(tweet);
    if (id) {
      ids.add(id);
    }
  }
  return [...ids];
}

export function isTargetGraphQlUrl(
  url: string,
  source: "bookmarks" | "likes" | "any",
): boolean {
  try {
    const path = new URL(url, location.origin).pathname;
    if (!path.includes("/i/api/graphql/")) {
      return false;
    }
    const op = path.split("/").pop() ?? "";
    if (source === "bookmarks" || source === "any") {
      if (/Bookmarks/i.test(op) || /UserBookmarks/i.test(op)) {
        return true;
      }
    }
    if (source === "likes" || source === "any") {
      if (/Likes/i.test(op) || /UserLikes/i.test(op) || /Favorites/i.test(op)) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}
