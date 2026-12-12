// bot/src/listeners/interactionRelay.ts
import { Listener } from "@sapphire/framework";
import { InteractionResponseType, MessageFlags } from "discord.js";
import { env } from "../lib/env.js";

const RELAY_TIMEOUT_MS = 2_500;
const FALLBACK_SAFE_STATUSES = new Set([400, 401, 403, 404, 413, 422, 429]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const isInteractionCallbackTarget = (
  value: unknown,
): value is { id: string; token: string } => {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === "string" &&
    /^\d{17,20}$/.test(value.id) &&
    typeof value.token === "string" &&
    value.token.length > 0 &&
    value.token.length <= 512 &&
    /^[A-Za-z0-9._-]+$/.test(value.token)
  );
};

const isDefinitelyNotSent = (error: unknown): boolean => {
  if (!(error instanceof Error) || !("cause" in error) || !isRecord(error.cause)) return false;
  const code = error.cause.code;
  return code === "ECONNREFUSED" || code === "ENOTFOUND" || code === "EAI_AGAIN";
};

export class RawInteractionRelay extends Listener {
  public constructor(context: Listener.LoaderContext, options: Listener.Options) {
    super(context, {
      ...options,
      event: "raw",
    });
  }

  public async run(packet: unknown): Promise<void> {
    if (!isRecord(packet) || packet.t !== "INTERACTION_CREATE") return;

    const rawInteraction = packet.d;

    // Only relay MessageComponent (3) and ModalSubmit (5) to the Express action engine.
    // Slash commands (2) and Autocomplete (4) are handled in-process by Sapphire.
    if (
      !isRecord(rawInteraction) ||
      (rawInteraction.type !== 3 && rawInteraction.type !== 5) ||
      !isInteractionCallbackTarget(rawInteraction)
    ) return;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), RELAY_TIMEOUT_MS);

    try {
      const response = await fetch(`${env.apiBaseUrl}/api/interactions/relay`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-admin-key": env.adminApiKey,
        },
        body: JSON.stringify(rawInteraction, (_, value) =>
          typeof value === "bigint" ? value.toString() : value,
        ),
        signal: controller.signal,
      });

      if (!response.ok) {
        const detail = await response.text();
        this.container.logger.warn(`API rejected relay: ${response.status} - ${detail}`);
        let callbackDefinitelyNotAttempted = FALLBACK_SAFE_STATUSES.has(response.status);
        if (response.status === 500 || response.status === 504) {
          try {
            const failure: unknown = JSON.parse(detail);
            callbackDefinitelyNotAttempted =
              isRecord(failure) && failure.callbackAttempted === false;
          } catch {
            callbackDefinitelyNotAttempted = false;
          }
        }
        if (callbackDefinitelyNotAttempted) {
          await this.sendFallbackResponse(rawInteraction);
        } else {
          this.container.logger.warn(
            `Relay returned ${response.status}; fallback suppressed because callback delivery may already have been attempted.`,
          );
        }
      } else {
        await response.body?.cancel().catch(() => undefined);
        this.container.logger.info("Successfully relayed component/modal interaction to API.");
      }
    } catch (error) {
      if (controller.signal.aborted) {
        this.container.logger.warn(
          "Interaction relay timed out; fallback suppressed because callback delivery status is unknown.",
        );
      } else if (isDefinitelyNotSent(error)) {
        this.container.logger.error("Interaction API connection was refused or could not be resolved.", error);
        await this.sendFallbackResponse(rawInteraction);
      } else {
        this.container.logger.error(
          "Interaction relay failed with an unknown delivery state; fallback suppressed to avoid a duplicate initial response.",
          error,
        );
      }
    } finally {
      clearTimeout(timeout);
    }
  }

  /**
   * Sends one direct, non-retried callback only when the API confirms that no
   * callback was attempted or the network connection never reached the API.
   */
  private async sendFallbackResponse(rawInteraction: unknown): Promise<void> {
    if (!isInteractionCallbackTarget(rawInteraction)) return;

    try {
      const response = await fetch(
        `https://discord.com/api/v10/interactions/${rawInteraction.id}/${rawInteraction.token}/callback`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            type: InteractionResponseType.ChannelMessageWithSource,
            data: {
              content: "⚠️ The action service is temporarily unavailable. Please try again later.",
              flags: MessageFlags.Ephemeral,
            },
          }),
          signal: AbortSignal.timeout(350),
        },
      );
      if (!response.ok) {
        const status = response.status;
        await response.body?.cancel().catch(() => undefined);
        throw new Error(`Discord rejected the fallback callback with status ${status}.`);
      }
      await response.body?.cancel().catch(() => undefined);
      this.container.logger.info(
        `Dispatched fallback ephemeral error response for interaction ${rawInteraction.id}`,
      );
    } catch (error) {
      this.container.logger.error(
        `Fallback response failed for interaction ${rawInteraction.id}:`,
        error,
      );
    }
  }
}