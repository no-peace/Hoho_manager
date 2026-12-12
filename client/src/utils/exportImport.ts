import { MessageFlags } from "@dmb/shared";
import type {
  ComponentNode,
  EmbedData,
  EmbedField,
  EmbedMedia,
  GalleryItem,
  MessageData,
  SelectOption,
} from "@dmb/shared";
import { EDITOR_MODES, uid } from "./constants";
import type { EditorMode } from "./constants";

export interface QueryData {
  version?: "d2" | string;
  messages: { data: MessageData }[];
  mode?: EditorMode;
}

export interface ParsedQueryData extends MessageData {
  messages: MessageData[];
  mode?: EditorMode;
}

type UnknownRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is UnknownRecord =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const requireRecord = (value: unknown, label: string): UnknownRecord => {
  if (!isRecord(value)) throw new Error(`${label} must be an object.`);
  return value;
};

const readArray = (value: unknown, label: string): unknown[] => {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new Error(`${label} must be an array.`);
  return value;
};

const readMedia = (value: unknown, label: string): EmbedMedia => {
  const media = requireRecord(value, label);
  if (typeof media.url !== "string") throw new Error(`${label} must include a URL string.`);
  return { ...media, url: media.url };
};

const createId = (value: unknown, usedIds: Set<string>): string => {
  if (typeof value === "string" && value.trim().length > 0 && !usedIds.has(value)) {
    usedIds.add(value);
    return value;
  }
  let id = uid();
  while (usedIds.has(id)) id = uid();
  usedIds.add(id);
  return id;
};

export const getEditorModeForDiscordMessage = (message: unknown): EditorMode => {
  if (!isRecord(message)) return EDITOR_MODES.CLASSIC;
  const flags = message.flags;
  return typeof flags === "number" && (flags & MessageFlags.IsComponentsV2) !== 0
    ? EDITOR_MODES.V2
    : EDITOR_MODES.CLASSIC;
};

const hydrateComponentNode = (raw: unknown, usedIds: Set<string>): ComponentNode => {
  const component = requireRecord(raw, "Component");
  if (typeof component.type !== "number" || !Number.isInteger(component.type)) {
    throw new Error("Every component must have an integer type.");
  }

  const node: ComponentNode = {
    ...component,
    type: component.type as ComponentNode["type"],
    _id: createId(component._id, usedIds),
  };

  if (component.accessory !== undefined && component.accessory !== null) {
    node.accessory = hydrateComponentNode(component.accessory, usedIds);
  }
  if (component.components !== undefined && component.components !== null) {
    node.components = readArray(component.components, "Component children")
      .map((child) => hydrateComponentNode(child, usedIds));
  }
  if (component.options !== undefined && component.options !== null) {
    node.options = readArray(component.options, "Select options").map((rawOption): SelectOption => {
      const option = requireRecord(rawOption, "Select option");
      if (typeof option.label !== "string" || typeof option.value !== "string") {
        throw new Error("Every select option must have string label and value fields.");
      }
      return {
        ...option,
        _id: createId(option._id, usedIds),
        label: option.label,
        value: option.value,
      } as SelectOption;
    });
  }
  if (component.items !== undefined && component.items !== null) {
    node.items = readArray(component.items, "Gallery items").map((rawItem): GalleryItem => {
      const item = requireRecord(rawItem, "Gallery item");
      return {
        ...item,
        _id: createId(item._id, usedIds),
        media: readMedia(item.media, "Gallery item media"),
      } as GalleryItem;
    });
  }
  if (component.media !== undefined && component.media !== null) {
    node.media = readMedia(component.media, "Component media");
  }
  if (component.file !== undefined && component.file !== null) {
    node.file = readMedia(component.file, "Component file");
  }
  return node;
};

const normalizeEmbed = (raw: unknown, usedIds: Set<string>): EmbedData => {
  const embed = requireRecord(raw, "Embed");
  const fields = readArray(embed.fields, "Embed fields").map((rawField): EmbedField => {
    const field = requireRecord(rawField, "Embed field");
    if (typeof field.name !== "string" || typeof field.value !== "string") {
      throw new Error("Every embed field must have string name and value fields.");
    }
    return {
      ...field,
      _id: createId(field._id, usedIds),
      name: field.name,
      value: field.value,
    } as EmbedField;
  });

  return {
    ...embed,
    _id: createId(embed._id, usedIds),
    fields,
  } as EmbedData;
};

const normalizePoll = (raw: unknown, usedIds: Set<string>): MessageData["poll"] => {
  if (raw === undefined || raw === null) return undefined;
  const poll = requireRecord(raw, "Poll");
  const question = requireRecord(poll.question, "Poll question");
  if (typeof question.text !== "string") throw new Error("Poll question must include text.");
  if (typeof poll.duration !== "number" || !Number.isFinite(poll.duration)) {
    throw new Error("Poll duration must be a finite number.");
  }
  if (typeof poll.allow_multiselect !== "boolean") {
    throw new Error("Poll allow_multiselect must be a boolean.");
  }
  const answers = readArray(poll.answers, "Poll answers").map((rawAnswer) => {
    const answer = requireRecord(rawAnswer, "Poll answer");
    const media = requireRecord(answer.poll_media, "Poll answer media");
    if (typeof media.text !== "string") throw new Error("Poll answer media must include text.");
    return {
      ...answer,
      _id: createId(answer._id, usedIds),
      poll_media: { ...media, text: media.text },
    };
  });
  return {
    ...poll,
    question: { ...question, text: question.text },
    answers,
    duration: poll.duration,
    allow_multiselect: poll.allow_multiselect,
  } as NonNullable<MessageData["poll"]>;
};

const normalizeMessageData = (raw: unknown): MessageData => {
  let item = requireRecord(raw, "Message");
  if (item.data !== undefined) item = requireRecord(item.data, "Message data");

  if (item.content !== undefined && item.content !== null && typeof item.content !== "string") {
    throw new Error("Message content must be a string.");
  }
  if (item.thread_name !== undefined && item.thread_name !== null && typeof item.thread_name !== "string") {
    throw new Error("Message thread_name must be a string.");
  }
  if (item.flags !== undefined && (typeof item.flags !== "number" || !Number.isSafeInteger(item.flags))) {
    throw new Error("Message flags must be an integer.");
  }

  const usedIds = new Set<string>();
  const normalized = { ...item };
  delete normalized.username;
  delete normalized.avatar_url;

  return {
    ...normalized,
    _id: createId(item._id, usedIds),
    content: typeof item.content === "string" ? item.content : "",
    thread_name: typeof item.thread_name === "string" ? item.thread_name : "",
    ...(typeof item.flags === "number" ? { flags: item.flags } : {}),
    embeds: readArray(item.embeds, "Message embeds").map((embed) => normalizeEmbed(embed, usedIds)),
    components: readArray(item.components, "Message components")
      .map((component) => hydrateComponentNode(component, usedIds)),
    ...(item.poll !== undefined ? { poll: normalizePoll(item.poll, usedIds) } : {}),
  } as MessageData;
};

export const fromQueryData = (parsed: unknown): ParsedQueryData => {
  if (!isRecord(parsed)) throw new Error("The imported document must be a JSON object.");

  const wrapperMode = parsed.mode === EDITOR_MODES.V2 || parsed.mode === EDITOR_MODES.CLASSIC
    ? parsed.mode
    : undefined;
  let rawData = parsed;
  if (isRecord(parsed.data) && parsed.messages === undefined && parsed.backups === undefined) {
    rawData = parsed.data;
  }

  const messageKeys = [
    "content",
    "embeds",
    "components",
    "poll",
    "flags",
    "message_reference",
    "allowed_mentions",
    "thread_name",
    "thread_id",
    "exploit_name",
    "message_link",
    "link_mode",
    "edit_channel_id",
    "edit_message_id",
  ];
  const hasMessageFields = messageKeys.some((key) => key in rawData);
  const hasDocumentCollection = rawData.messages !== undefined || rawData.backups !== undefined;
  const metadataKeys = new Set(["version", "backup_id", "mode", "name"]);
  if (
    !hasMessageFields &&
    !hasDocumentCollection &&
    Object.keys(rawData).some((key) => !metadataKeys.has(key))
  ) {
    throw new Error("The imported JSON does not contain a supported message or backup document.");
  }

  let rawList: unknown[] = [];
  if (rawData.backups !== undefined) {
    const backups = readArray(rawData.backups, "Backup list");
    const firstBackup = backups[0];
    if (firstBackup !== undefined) {
      const backup = requireRecord(firstBackup, "Backup");
      if (backup.messages === undefined) throw new Error("Backup must include a messages array.");
      rawList = readArray(backup.messages, "Backup messages");
    }
  }
  if (rawList.length === 0 && rawData.messages !== undefined) {
    rawList = readArray(rawData.messages, "Messages");
  }
  if (rawList.length === 0 && hasMessageFields) rawList = [rawData];

  if (rawList.length > 10) throw new Error("A workspace can contain no more than 10 messages.");
  const allMessages = rawList.length > 0
    ? rawList.map(normalizeMessageData)
    : [normalizeMessageData({})];
  const primary = allMessages[0] ?? normalizeMessageData({});
  const mode = wrapperMode ?? (
    rawData.mode === EDITOR_MODES.V2 || rawData.mode === EDITOR_MODES.CLASSIC
      ? rawData.mode
      : undefined
  );

  return {
    ...primary,
    messages: allMessages,
    ...(mode ? { mode } : {}),
  };
};

export const toQueryData = (
  payload: MessageData | MessageData[],
  mode?: EditorMode,
): QueryData => {
  const messages = Array.isArray(payload) ? payload : [payload];
  return {
    version: "d2",
    messages: messages.map((message) => ({ data: message })),
    ...(mode ? { mode } : {}),
  };
};

export const parseImportedJson = (text: string): unknown => JSON.parse(text) as unknown;

export const downloadJson = (payload: QueryData, filename: string): void => {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename.endsWith(".json") ? filename : `${filename}.json`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
};
