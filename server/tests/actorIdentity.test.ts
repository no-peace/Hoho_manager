import { describe, expect, it } from "vitest";
import { ApiError } from "../src/utils/errors.js";
import {
  assertNoAuthorUserIdOverride,
  resolveAuthenticatedActorDiscordId,
  resolveMachineActorDiscordId,
} from "../src/utils/actorIdentity.js";

describe("authenticated actor identity", () => {
  it("prefers the verified staff context ID", () => {
    expect(resolveAuthenticatedActorDiscordId("123456789012345678", "223456789012345678"))
      .toBe("123456789012345678");
  });

  it("uses a verified session Discord ID when no staff ID is present", () => {
    expect(resolveAuthenticatedActorDiscordId(null, "223456789012345678"))
      .toBe("223456789012345678");
  });

  it("does not invent an actor for machine admin-key requests", () => {
    expect(resolveAuthenticatedActorDiscordId(null, undefined)).toBe("");
  });

  it("accepts machine actor IDs only when the private admin key is authenticated", () => {
    expect(resolveMachineActorDiscordId("123456789012345678", true))
      .toBe("123456789012345678");
    expect(resolveMachineActorDiscordId("123456789012345678", false)).toBe("");
    expect(resolveMachineActorDiscordId("not-a-discord-id", true)).toBe("");
    expect(resolveMachineActorDiscordId(null, true)).toBe("");
  });

  it("rejects caller-supplied author identity overrides", () => {
    expect(() => assertNoAuthorUserIdOverride("123456789012345678"))
      .toThrow(ApiError);
    expect(() => assertNoAuthorUserIdOverride(null)).not.toThrow();
    expect(() => assertNoAuthorUserIdOverride(undefined)).not.toThrow();
  });
});
