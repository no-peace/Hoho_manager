import { Listener } from "@sapphire/framework";
import { Events, type Message } from "discord.js";
import { env } from "../lib/env.js";

interface StickyChannel {
  channelId: string;
  interval: number;
  currentMessageId: string | null;
}

interface CachedStickyChannel {
  sticky: StickyChannel | null;
  count: number;
  expiresAt: number;
}

const stickyChannels = new Map<string, CachedStickyChannel>();
const pendingLookups = new Set<string>();
const pendingMessageCounts = new Map<string, number>();
const refreshingChannels = new Set<string>();

const MAX_STICKY_CACHE_ENTRIES = 1_000;
const MAX_CONCURRENT_STICKY_LOOKUPS = 4;
const MAX_CONCURRENT_STICKY_REFRESHES = 2;
const STICKY_CACHE_TTL_MS = 60_000;
const LOOKUP_FAILURE_TTL_MS = 10_000;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const cacheStickyChannel = (channelId: string, entry: CachedStickyChannel): void => {
  stickyChannels.delete(channelId);
  stickyChannels.set(channelId, entry);
  while (stickyChannels.size > MAX_STICKY_CACHE_ENTRIES) {
    const oldest = stickyChannels.keys().next().value;
    if (oldest === undefined) break;
    stickyChannels.delete(oldest);
  }
};

const processStickyMessages = (
  channelId: string,
  entry: CachedStickyChannel,
  messageCount: number,
): void => {
  const sticky = entry.sticky;
  if (!sticky) return;

  const interval = Number.isSafeInteger(sticky.interval)
    ? Math.max(5, Math.min(50, sticky.interval))
    : 10;
  entry.count = Math.min(entry.count + messageCount, interval);
  if (
    entry.count < interval ||
    refreshingChannels.has(channelId) ||
    refreshingChannels.size >= MAX_CONCURRENT_STICKY_REFRESHES
  ) return;

  entry.count = 0;
  refreshingChannels.add(channelId);
  void (async () => {
    try {
      const response = await fetch(
        `${env.apiBaseUrl}/api/automation/sticky/${encodeURIComponent(channelId)}/refresh`,
        {
          method: "POST",
          headers: { "x-admin-key": env.adminApiKey },
          signal: AbortSignal.timeout(8_000),
        },
      );
      if (!response.ok) {
        const detail = await response.text();
        throw new Error(`API returned ${response.status}: ${detail}`);
      }
      const result: unknown = await response.json();
      if (!isRecord(result) || typeof result.messageId !== "string") {
        throw new Error("Sticky refresh returned an invalid message ID.");
      }
      const current = stickyChannels.get(channelId);
      if (current?.sticky) {
        cacheStickyChannel(channelId, {
          ...current,
          sticky: { ...current.sticky, currentMessageId: result.messageId },
          expiresAt: Date.now() + STICKY_CACHE_TTL_MS,
        });
      }
    } catch (error) {
      console.warn(`[sticky] Could not refresh sticky message in ${channelId}:`, error);
    } finally {
      refreshingChannels.delete(channelId);
    }
  })();
};

const lookupStickyChannel = async (channelId: string): Promise<void> => {
  try {
    const response = await fetch(
      `${env.apiBaseUrl}/api/automation/sticky/${encodeURIComponent(channelId)}`,
      {
        headers: { "x-admin-key": env.adminApiKey },
        signal: AbortSignal.timeout(5_000),
      },
    );

    if (response.status === 404) {
      await response.body?.cancel().catch(() => undefined);
      cacheStickyChannel(channelId, {
        sticky: null,
        count: 0,
        expiresAt: Date.now() + STICKY_CACHE_TTL_MS,
      });
      return;
    }
    if (!response.ok) {
      const status = response.status;
      await response.body?.cancel().catch(() => undefined);
      throw new Error(`API returned ${status}`);
    }

    const result: unknown = await response.json();
    if (
      !isRecord(result) ||
      result.channelId !== channelId ||
      !Number.isSafeInteger(result.interval) ||
      typeof result.currentMessageId !== "string" && result.currentMessageId !== null
    ) {
      throw new Error("Sticky lookup returned an invalid channel record.");
    }

    const entry: CachedStickyChannel = {
      sticky: {
        channelId,
        interval: result.interval as number,
        currentMessageId: result.currentMessageId,
      },
      count: 0,
      expiresAt: Date.now() + STICKY_CACHE_TTL_MS,
    };
    cacheStickyChannel(channelId, entry);
    processStickyMessages(channelId, entry, pendingMessageCounts.get(channelId) ?? 1);
  } catch (error) {
    cacheStickyChannel(channelId, {
      sticky: null,
      count: 0,
      expiresAt: Date.now() + LOOKUP_FAILURE_TTL_MS,
    });
    console.warn(`[sticky] Could not look up sticky message in ${channelId}:`, error);
  } finally {
    pendingLookups.delete(channelId);
    pendingMessageCounts.delete(channelId);
  }
};

export class StickyMessageListener extends Listener {
  public constructor(context: Listener.LoaderContext, options: Listener.Options) {
    super(context, { ...options, event: Events.MessageCreate });
  }

  public override run(...args: unknown[]): void {
    const message = args[0] as Message;
    if (!message || message.author?.bot || !message.guildId || !message.channelId) return;

    const channelId = message.channelId;
    const now = Date.now();
    const cached = stickyChannels.get(channelId);
    if (cached && cached.expiresAt > now) {
      cacheStickyChannel(channelId, cached);
      processStickyMessages(channelId, cached, 1);
      return;
    }
    if (cached) stickyChannels.delete(channelId);

    if (pendingLookups.has(channelId)) {
      pendingMessageCounts.set(channelId, (pendingMessageCounts.get(channelId) ?? 1) + 1);
      return;
    }
    if (pendingLookups.size >= MAX_CONCURRENT_STICKY_LOOKUPS) return;

    pendingLookups.add(channelId);
    pendingMessageCounts.set(channelId, 1);
    void lookupStickyChannel(channelId);
  }
}
