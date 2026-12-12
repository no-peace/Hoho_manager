import { describe, expect, it, beforeEach } from "vitest";
import { fromQueryData, toQueryData } from "../../utils/exportImport";
import { useMessageStore } from "../messageStore";
import { ComponentType, ButtonStyle, type MessageData } from "@dmb/shared";
import { useActionStore } from "../actionStore";

describe("Export / Import & Store Parity (INV-5)", () => {
  beforeEach(() => {
    useMessageStore.getState().reset();
    useActionStore.getState().reset();
  });

  it("parses Discohook backup file containing 3 messages in backups[0].messages without losing secondary messages (RB-02, RB-04)", () => {
    const discohookBackup = {
      backups: [
        {
          name: "Main Backup",
          messages: [
            { data: { content: "Message 1" } },
            { data: { content: "Message 2" } },
            { data: { content: "Message 3" } },
          ],
        },
      ],
    };

    const parsed = fromQueryData(discohookBackup);

    expect(parsed.messages).toHaveLength(3);
    expect(parsed.messages[0].content).toBe("Message 1");
    expect(parsed.messages[1].content).toBe("Message 2");
    expect(parsed.messages[2].content).toBe("Message 3");
    expect(parsed.content).toBe("Message 1"); // primary matches first message
  });

  it("parses standard QueryData with 5 messages retaining all 5 in messages array (RB-03, RB-05)", () => {
    const queryData = {
      version: "d2",
      messages: [
        { data: { content: "Msg A" } },
        { data: { content: "Msg B" } },
        { data: { content: "Msg C" } },
        { data: { content: "Msg D" } },
        { data: { content: "Msg E" } },
      ],
    };

    const parsed = fromQueryData(queryData);

    expect(parsed.messages).toHaveLength(5);
    expect(parsed.messages.map((m) => m.content)).toEqual([
      "Msg A",
      "Msg B",
      "Msg C",
      "Msg D",
      "Msg E",
    ]);
  });

  it("generates unique fresh _id values for all imported embeds, fields, and components", () => {
    const payload = {
      messages: [
        {
          data: {
            content: "Card with embeds",
            embeds: [
              {
                title: "Embed 1",
                fields: [{ name: "F1", value: "V1" }, { name: "F2", value: "V2" }],
              },
            ],
            components: [
              {
                type: ComponentType.ActionRow,
                components: [
                  {
                    type: ComponentType.Button,
                    style: ButtonStyle.Primary,
                    label: "Action",
                  },
                ],
              },
            ],
          },
        },
      ],
    };

    const parsed = fromQueryData(payload);
    const msg = parsed.messages[0];

    expect(msg.embeds).toHaveLength(1);
    expect(msg.embeds![0]._id).toBeDefined();
    expect(msg.embeds![0].fields![0]._id).toBeDefined();
    expect(msg.embeds![0].fields![1]._id).toBeDefined();
    expect(msg.embeds![0].fields![0]._id).not.toBe(msg.embeds![0].fields![1]._id);

    expect(msg.components).toHaveLength(1);
    expect(msg.components![0]._id).toBeDefined();
    expect(msg.components![0].components![0]._id).toBeDefined();
  });

  it("falls back to QueryData when the optional backups collection is empty", () => {
    const parsed = fromQueryData({
      backups: [],
      messages: [{ data: { content: "Fallback message" } }],
    });

    expect(parsed.messages).toHaveLength(1);
    expect(parsed.messages[0]?.content).toBe("Fallback message");
  });

  it("rejects unrelated JSON objects instead of replacing the workspace with a blank message", () => {
    expect(() => fromQueryData({ unrelated: "value" })).toThrow(
      "The imported JSON does not contain a supported message or backup document.",
    );
  });

  it("assigns stable IDs to imported select options and gallery items", () => {
    const parsed = fromQueryData({
      messages: [
        {
          data: {
            content: "Components",
            components: [
              { type: 3, options: [{ label: "One", value: "one" }, { label: "Two", value: "two" }] },
              { type: 12, items: [{ media: { url: "https://example.com/one.png" } }] },
            ],
          },
        },
      ],
    });
    const [select, gallery] = parsed.messages[0]?.components ?? [];

    expect(select?.options?.every((option) => Boolean(option._id))).toBe(true);
    expect(new Set(select?.options?.map((option) => option._id)).size).toBe(2);
    expect(gallery?.items?.[0]?._id).toBeTruthy();
  });

  it("rejects malformed component trees before they enter editor state", () => {
    expect(() => fromQueryData({
      messages: [{ data: { content: "Invalid", components: [{ label: "Missing type" }] } }],
    })).toThrow("Every component must have an integer type.");
  });

  it("serializes array of 4 messages into valid QueryData document via toQueryData", () => {
    const messages: MessageData[] = [
      { content: "Part 1", thread_name: "", embeds: [], components: [] },
      { content: "Part 2", thread_name: "", embeds: [], components: [] },
      { content: "Part 3", thread_name: "", embeds: [], components: [] },
      { content: "Part 4", thread_name: "", embeds: [], components: [] },
    ];

    const result = toQueryData(messages);

    expect(result.version).toBe("d2");
    expect(result.messages).toHaveLength(4);
    expect(result.messages[0].data.content).toBe("Part 1");
    expect(result.messages[3].data.content).toBe("Part 4");
  });

  it("loads 3-message payload into messageStore: sets length=3, activeIndex=0, and points data to messages[0]", () => {
    const multiMessageDoc = {
      version: "d2",
      messages: [
        { data: { content: "First" } },
        { data: { content: "Second" } },
        { data: { content: "Third" } },
      ],
    };

    useMessageStore.getState().load(multiMessageDoc);

    const state = useMessageStore.getState();
    expect(state.messages).toHaveLength(3);
    expect(state.activeMessageIndex).toBe(0);
    expect(state.data.content).toBe("First");
    expect(state.messages[0].content).toBe("First");
    expect(state.messages[1].content).toBe("Second");
    expect(state.messages[2].content).toBe("Third");
  });

  it("repairs missing nested identities in persisted legacy editor state", () => {
    const legacyMessage: MessageData = {
      content: "Legacy",
      thread_name: "",
      embeds: [{ title: "Embed", fields: [{ name: "Field", value: "Value" }] }],
      components: [
        {
          type: 3,
          options: [{ label: "Option", value: "option" }],
        },
        {
          type: 12,
          items: [{ media: { url: "https://example.com/image.png" } }],
        },
      ],
    };
    useMessageStore.setState({
      data: legacyMessage,
      messages: [legacyMessage],
      activeMessageIndex: 0,
    });

    useMessageStore.getState().ensureStableIds();

    const normalized = useMessageStore.getState().messages[0]!;
    expect(normalized._id).toBeTruthy();
    expect(normalized.embeds[0]?._id).toBeTruthy();
    expect(normalized.embeds[0]?.fields?.[0]?._id).toBeTruthy();
    expect(normalized.components[0]?._id).toBeTruthy();
    expect(normalized.components[0]?.options?.[0]?._id).toBeTruthy();
    expect(normalized.components[1]?.items?.[0]?._id).toBeTruthy();
  });

  it("assigns stable IDs to action steps before they enter sortable flow state", () => {
    useActionStore.getState().setFlow("button:legacy", [
      { type: "dud", config: {} },
    ]);

    const step = useActionStore.getState().getFlow("button:legacy")[0];
    expect(step?._id).toBeTruthy();
  });

  it("duplicates selected message with deep cloned components and re-generated IDs via duplicateMessage()", () => {
    useMessageStore.getState().load({
      messages: [
        {
          data: {
            content: "Original Message",
            embeds: [{ title: "Emb", fields: [{ name: "Field1", value: "Val1" }] }],
            components: [
              {
                type: ComponentType.ActionRow,
                custom_id: "action:dud:1",
                components: [
                  {
                    type: ComponentType.Button,
                    style: ButtonStyle.Primary,
                    label: "Original Button",
                  },
                ],
              },
            ],
          },
        },
      ],
    });

    expect(useMessageStore.getState().messages).toHaveLength(1);

    // Duplicate message at index 0
    useMessageStore.getState().duplicateMessage(0);

    const state = useMessageStore.getState();
    expect(state.messages).toHaveLength(2);
    expect(state.activeMessageIndex).toBe(1);

    const original = state.messages[0];
    const duplicate = state.messages[1];

    expect(duplicate.content).toBe(original.content);
    // Deep clone check: embeds have different _ids
    expect(duplicate.embeds![0]._id).not.toBe(original.embeds![0]._id);
    expect(duplicate.components![0]._id).not.toBe(original.components![0]._id);
  });
});
