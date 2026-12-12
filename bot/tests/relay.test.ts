import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InteractionResponseType, MessageFlags } from "discord.js";
import { container } from "@sapphire/framework";
import { RawInteractionRelay } from "../src/listeners/interactionRelay.js";
import { env } from "../src/lib/env.js";

const mockContext: any = {
  root: "/mock/root",
  path: "/mock/listeners/relay.ts",
  name: "interactionRelay",
};

describe("bot/listeners: RawInteractionRelay Gateway & Fallback Suite", () => {
  let relay: RawInteractionRelay;
  let mockLogger: any;

  beforeEach(() => {
    vi.clearAllMocks();
    mockLogger = {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      debug: vi.fn(),
    };
    (container as any).logger = mockLogger;

    relay = new RawInteractionRelay(mockContext, {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  describe("Packet Filtering", () => {
    it("ignores non-INTERACTION_CREATE gateway packets", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch");

      await relay.run({ t: "MESSAGE_CREATE", d: {} });
      await relay.run({ t: "GUILD_CREATE", d: {} });
      await relay.run({ t: null, d: null });

      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it("ignores slash command (type 2) and autocomplete (type 4) interactions", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch");

      // Slash command (handled by Sapphire command system)
      await relay.run({ t: "INTERACTION_CREATE", d: { type: 2, id: "1" } });
      // Autocomplete (handled by Sapphire autocomplete system)
      await relay.run({ t: "INTERACTION_CREATE", d: { type: 4, id: "2" } });
      // Ping
      await relay.run({ t: "INTERACTION_CREATE", d: { type: 1, id: "3" } });

      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it("relays MessageComponent (type 3) and ModalSubmit (type 5) interactions", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
        ok: true,
        json: async () => ({ ok: true }),
      } as any);

      await relay.run({
        t: "INTERACTION_CREATE",
        d: { type: 3, id: "123456789012345678", token: "tok_1" },
      });

      await relay.run({
        t: "INTERACTION_CREATE",
        d: { type: 5, id: "223456789012345678", token: "tok_2" },
      });

      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });
  });

  describe("API Relay Protocol & Headers", () => {
    it("sends request with x-admin-key header and serialized JSON body", async () => {
      let capturedRequest: any;
      vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
        capturedRequest = { url, init };
        return { ok: true, json: async () => ({ ok: true }) } as any;
      });

      const interaction = {
        type: 3,
        id: "323456789012345678",
        token: "secret_token",
        data: { custom_id: "action:dud" },
      };

      await relay.run({ t: "INTERACTION_CREATE", d: interaction });

      expect(capturedRequest.url).toBe(`${env.apiBaseUrl}/api/interactions/relay`);
      expect(capturedRequest.init.method).toBe("POST");
      expect(capturedRequest.init.headers).toEqual({
        "Content-Type": "application/json",
        "x-admin-key": env.adminApiKey,
      });

      const parsedBody = JSON.parse(capturedRequest.init.body);
      expect(parsedBody.id).toBe("323456789012345678");
      expect(parsedBody.data.custom_id).toBe("action:dud");
    });

    it("safely serializes BigInt snowflake properties to strings", async () => {
      let capturedBody: string = "";
      vi.spyOn(globalThis, "fetch").mockImplementation(async (_, init) => {
        capturedBody = init?.body as string;
        return { ok: true, json: async () => ({ ok: true }) } as any;
      });

      const interactionWithBigInt = {
        type: 3,
        id: "423456789012345678",
        token: "tok",
        guild_id: 123456789012345678n, // BigInt
      };

      await relay.run({ t: "INTERACTION_CREATE", d: interactionWithBigInt });

      const parsed = JSON.parse(capturedBody);
      expect(parsed.guild_id).toBe("123456789012345678");
    });
  });

  describe("2,600ms relay fallback deadline", () => {
    it("aborts a slow API relay without sending a potentially duplicate fallback", async () => {
      vi.useFakeTimers();

      let abortSignal: AbortSignal | undefined;
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation((_, init) => {
        abortSignal = init?.signal as AbortSignal;
        return new Promise((_, reject) => {
          abortSignal?.addEventListener("abort", () => {
            const err = new Error("The operation was aborted");
            err.name = "AbortError";
            reject(err);
          });
        });
      });

      const interaction = { type: 3, id: "523456789012345678", token: "tok_late" };
      const relayPromise = relay.run({ t: "INTERACTION_CREATE", d: interaction });

      await vi.advanceTimersByTimeAsync(2550);
      await relayPromise;

      expect(abortSignal?.aborted).toBe(true);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(mockLogger.warn).toHaveBeenCalledWith(
        expect.stringContaining("timed out; fallback suppressed"),
      );
    });
  });

  describe("Discord REST Fallback Callback Dispatch", () => {
    it("dispatches fallback only when the API explicitly confirms no callback was attempted", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(new Response(JSON.stringify({
          callbackAttempted: false,
          error: "The interaction acknowledgement budget was exhausted before callback delivery.",
        }), {
          status: 504,
          headers: { "Content-Type": "application/json" },
        }))
        .mockResolvedValueOnce(new Response(null, { status: 204 }));

      const interaction = { type: 3, id: "623456789012345678", token: "tok_fail" };

      await relay.run({ t: "INTERACTION_CREATE", d: interaction });

      expect(mockLogger.warn).toHaveBeenCalledWith(
        expect.stringContaining("API rejected relay: 504"),
      );
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      const [fallbackUrl, fallbackInit] = fetchSpy.mock.calls[1] ?? [];
      expect(String(fallbackUrl)).toBe(
        "https://discord.com/api/v10/interactions/623456789012345678/tok_fail/callback",
      );
      expect(JSON.parse(String(fallbackInit?.body))).toEqual({
        type: InteractionResponseType.ChannelMessageWithSource,
        data: {
          content: "⚠️ The action service is temporarily unavailable. Please try again later.",
          flags: MessageFlags.Ephemeral,
        },
      });
    });

    it("suppresses fallback for an unmarked HTTP 500 delivery state", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response("Internal Action Executor Crash", { status: 500 }),
      );

      await relay.run({
        t: "INTERACTION_CREATE",
        d: { type: 5, id: "723456789012345679", token: "tok_ambiguous" },
      });

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(mockLogger.warn).toHaveBeenCalledWith(
        expect.stringContaining("fallback suppressed because callback delivery may already have been attempted"),
      );
    });

    it("uses a fallback when fetch proves the API connection was refused", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch")
        .mockRejectedValueOnce(new Error("fetch failed", { cause: { code: "ECONNREFUSED" } }))
        .mockResolvedValueOnce(new Response(null, { status: 204 }));

      const interaction = { type: 5, id: "723456789012345678", token: "tok_err" };

      await relay.run({ t: "INTERACTION_CREATE", d: interaction });

      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.stringContaining("connection was refused"),
        expect.any(Error),
      );
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(String(fetchSpy.mock.calls[1]?.[0])).toContain(
        "/interactions/723456789012345678/tok_err/callback",
      );
    });

    it("does not send a relay request when rawInteraction has a missing id or token", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch");

      await relay.run({ t: "INTERACTION_CREATE", d: { type: 3 } });

      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it("safely catches and logs a failed direct Discord fallback request", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch")
        .mockRejectedValueOnce(new Error("fetch failed", { cause: { code: "ECONNREFUSED" } }))
        .mockRejectedValueOnce(new Error("Network drop"));

      const interaction = { type: 3, id: "823456789012345678", token: "tok_ghost" };

      await expect(
        relay.run({ t: "INTERACTION_CREATE", d: interaction }),
      ).resolves.not.toThrow();

      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.stringContaining("Fallback response failed for interaction 823456789012345678"),
        expect.any(Error),
      );
    });
  });
});
