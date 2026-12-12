import { useMemo, useState, useEffect } from "react";
import {
  ChevronDown,
  ChevronUp,
  Plus,
  Trash2,
  Shield,
} from "lucide-react";
import { AdaptiveFields, SetVariableModes } from "@dmb/shared";
import type { ActionConfig, FlowStep } from "@dmb/shared";
import { Button, IconButton } from "../ui/Button";
import { Checkbox, Select, TextArea, TextField } from "../ui/Field";
import { createStep, useActionStore } from "../../store/actionStore";
import { useGlobalStore } from "../../store/globalStore";
import { uid } from "../../utils/constants";
import { DragHandle, SortableItem, SortableList } from "../ui/SortableList";
import { useDiscordCacheStore } from "../../store/discordCacheStore";

interface ConfigField {
  key: string;
  label: string;
  placeholder?: string;
  textarea?: boolean;
  type?: string;
}

const CONFIG_FIELDS: Record<string, readonly ConfigField[]> = {
  dud: [],
  add_role: [{ key: "roleId", label: "Role ID", placeholder: "123456789012345678" }],
  remove_role: [{ key: "roleId", label: "Role ID", placeholder: "123456789012345678" }],
  toggle_role: [{ key: "roleId", label: "Role ID", placeholder: "123456789012345678" }],
  send_ephemeral_reply: [{ key: "content", label: "Reply text", textarea: true }],
  send_dm: [{ key: "content", label: "DM text", textarea: true }],
  send_message: [
    { key: "channelId", label: "Channel or Thread ID (defaults to current channel)", placeholder: "123456789012345678" },
    { key: "content", label: "Message", textarea: true },
  ],
  delete_message: [],
  create_thread: [{ key: "name", label: "Thread name", placeholder: "Support ticket" }],
  wait: [{ key: "seconds", label: "Seconds", placeholder: "1", type: "number" }],
  stop: [
    {
      key: "content",
      label: "Message (optional)",
      textarea: true,
      placeholder: "Leave empty to acknowledge the click silently",
    },
  ],
};

const CHECK_KEY = "check";
const SET_VARIABLE_KEY = "set_variable";
const OPEN_MODAL_KEY = "open_modal";

const asText = (value: unknown): string =>
  typeof value === "string" ? value : value == null ? "" : String(value);

export interface ModalInputField {
  customId: string;
  label: string;
  style: number;
  fieldType: "text_input" | "string_select" | "user_select" | "role_select" | "channel_select" | "mentionable_select" | "radio_group" | "checkbox_group" | "checkbox" | "file_upload" | "text_display";
  placeholder?: string;
  required?: boolean;
  minLength?: number;
  maxLength?: number;
  minValues?: number;
  maxValues?: number;
  optionsText?: string;
  content?: string;
  channelTypes?: number[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const modalFieldFromComponent = (
  component: unknown,
  label?: string,
  required?: boolean,
  fallbackIndex = 0,
): ModalInputField => {
  const record = isRecord(component) ? component : {};
  const typeMap: Record<number, ModalInputField["fieldType"]> = {
    4: "text_input",
    3: "string_select",
    5: "user_select",
    6: "role_select",
    7: "mentionable_select",
    8: "channel_select",
    21: "radio_group",
    22: "checkbox_group",
    23: "checkbox",
    19: "file_upload",
    10: "text_display",
  };
  const fieldType = typeMap[Number(record.type)] ?? "text_input";
  const options = Array.isArray(record.options)
    ? record.options
        .filter(isRecord)
        .map((option) => [
          asText(option.label),
          asText(option.value),
          asText(option.description),
        ].join(" | "))
        .join("\n")
    : "";
  const customId = typeof record.custom_id === "string" && record.custom_id.length > 0
    ? record.custom_id
    : typeof record.customId === "string" && record.customId.length > 0
      ? record.customId
      : `field_${fallbackIndex + 1}`;

  return {
    customId,
    label: label ?? (
      typeof record.label === "string"
        ? record.label
        : typeof record.description === "string"
          ? record.description
          : "Question"
    ),
    fieldType,
    style: Number(record.style) === 2 ? 2 : 1,
    placeholder: typeof record.placeholder === "string" ? record.placeholder : "",
    required: required ?? record.required !== false,
    minLength: typeof record.min_length === "number" ? record.min_length : undefined,
    maxLength: typeof record.max_length === "number" ? record.max_length : undefined,
    minValues: typeof record.min_values === "number" ? record.min_values : undefined,
    maxValues: typeof record.max_values === "number" ? record.max_values : undefined,
    optionsText: options,
    content: typeof record.content === "string" ? record.content : "",
    channelTypes: Array.isArray(record.channel_types)
      ? record.channel_types.filter(
          (value): value is number => typeof value === "number" && Number.isInteger(value),
        )
      : undefined,
  };
};

const parseModalComponents = (components: unknown): ModalInputField[] => {
  if (!Array.isArray(components)) return [];
  const fields: ModalInputField[] = [];
  for (const item of components) {
    if (!isRecord(item)) continue;
    if (item.type === 1 && Array.isArray(item.components)) {
      for (const input of item.components) {
        if (isRecord(input)) {
          fields.push(modalFieldFromComponent(input, undefined, undefined, fields.length));
        }
      }
    } else if (item.type === 18 && isRecord(item.component)) {
      const label = typeof item.label === "string" ? item.label : undefined;
      const required = typeof item.required === "boolean" ? item.required : undefined;
      fields.push(modalFieldFromComponent(item.component, label, required, fields.length));
    } else if (typeof item.type === "number" && Number.isInteger(item.type) && item.type !== 0) {
      fields.push(modalFieldFromComponent(item, undefined, undefined, fields.length));
    }
  }
  return fields.slice(0, 5);
};

const formatModalComponents = (fields: ModalInputField[]) => fields.slice(0, 5).map((field) => {
  const options = (field.optionsText ?? "").split("\n").map((line) => line.trim()).filter(Boolean).map((line, index) => {
    const [label, value, description] = line.split("|").map((part) => part.trim());
    return { label: label || `Option ${index + 1}`, value: value || `option_${index + 1}`, ...(description ? { description } : {}) };
  });
  if (field.fieldType === "text_display") {
    return { type: 10, content: field.content?.trim() || field.label.trim() || "Instructions" };
  }
  const componentType: Record<ModalInputField["fieldType"], number> = {
    text_input: 4, string_select: 3, user_select: 5, role_select: 6,
    channel_select: 8, mentionable_select: 7, radio_group: 21,
    checkbox_group: 22, checkbox: 23, file_upload: 19, text_display: 10,
  };
  const component: Record<string, unknown> = {
    type: componentType[field.fieldType],
    custom_id: field.customId.trim() || `field_${uid()}`,
  };
  if (field.fieldType === "text_input") {
    Object.assign(component, {
      style: field.style === 2 ? 2 : 1,
      placeholder: field.placeholder?.trim() || undefined,
      min_length: field.minLength,
      max_length: field.maxLength,
    });
  } else if (["string_select", "radio_group", "checkbox_group"].includes(field.fieldType)) {
    component.options = options;
    component.placeholder = field.placeholder?.trim() || undefined;
    if (field.fieldType === "string_select" || field.fieldType === "checkbox_group") {
      component.min_values = field.minValues ?? 0;
      component.max_values = field.maxValues ?? Math.max(1, options.length);
    }
  } else if (["user_select", "role_select", "channel_select", "mentionable_select"].includes(field.fieldType)) {
    component.placeholder = field.placeholder?.trim() || undefined;
    component.min_values = field.minValues ?? 1;
    component.max_values = field.maxValues ?? 1;
    if (field.fieldType === "channel_select" && field.channelTypes?.length) component.channel_types = field.channelTypes;
  } else if (field.fieldType === "file_upload") {
    component.min_values = field.minValues ?? 0;
    component.max_values = field.maxValues ?? 1;
  } else if (field.fieldType === "checkbox") {
    component.default = false;
  }
  return {
    type: 18,
    label: field.label.trim() || "Question",
    required: field.required !== false,
    component,
  };
});

export const DiscordModalPreview = ({
  title,
  inputs,
}: {
  title: string;
  inputs: ModalInputField[];
}) => {
  return (
    <div className="rounded-lg bg-[#313338] border border-[#272D3A] overflow-hidden shadow-xl font-sans w-full my-2">
      <div className="bg-[#161A23] px-4 py-3 border-b border-[#272D3A] flex items-center justify-between">
        <h4 className="text-sm font-bold text-white truncate">
          {title || "Modal Preview"}
        </h4>
        <span className="text-xs text-[#A1A8B8] font-semibold cursor-default">✕</span>
      </div>

      <div className="p-4 space-y-3 bg-[#313338]">
        {inputs.length === 0 ? (
          <p className="text-xs text-[#A1A8B8] text-center py-3">No input fields added yet</p>
        ) : (
          inputs.map((inp, idx) => {
            const options = (inp.optionsText ?? "").split("\n").map((line) => line.split("|")[0]?.trim()).filter(Boolean);
            if (inp.fieldType === "text_display") {
              return <div key={idx} className="rounded-md border border-[#272D3A] bg-[#272D3A]/60 p-2.5 text-xs text-[#F1F3F9] whitespace-pre-wrap">{inp.content || inp.label}</div>;
            }
            return (
              <div key={idx} className="space-y-1">
                <label className="block text-xs font-bold uppercase tracking-wider text-[#b5bac1]">
                  {inp.label || `Question ${idx + 1}`}
                  {inp.required !== false && <span className="text-[#da373c] ml-1">*</span>}
                </label>
                {inp.fieldType === "text_input" ? (
                  inp.style === 2
                    ? <div className="min-h-[60px] rounded bg-[#272D3A] border border-[#111214] p-2 text-xs text-[#A1A8B8]">{inp.placeholder || "Paragraph response..."}</div>
                    : <div className="h-8 rounded bg-[#272D3A] border border-[#111214] px-2.5 flex items-center text-xs text-[#A1A8B8]">{inp.placeholder || "Short answer..."}</div>
                ) : inp.fieldType === "checkbox" ? (
                  <div className="flex items-center gap-2 rounded bg-[#272D3A] border border-[#111214] px-2.5 py-2 text-xs text-[#A1A8B8]"><span className="h-4 w-4 rounded border border-[#A1A8B8]" /> Checkbox</div>
                ) : inp.fieldType === "file_upload" ? (
                  <div className="rounded border border-dashed border-[#818CF8]/60 bg-[#272D3A] px-3 py-4 text-center text-xs text-[#A1A8B8]">Upload file(s) · max {inp.maxValues ?? 1}</div>
                ) : ["string_select", "user_select", "role_select", "channel_select", "mentionable_select"].includes(inp.fieldType) ? (
                  <div className="h-9 rounded bg-[#272D3A] border border-[#111214] px-2.5 flex items-center text-xs text-[#A1A8B8]">{inp.placeholder || `Select ${inp.fieldType.replace(/_/g, " ")}...`}</div>
                ) : (
                  <div className="space-y-1 rounded bg-[#272D3A] border border-[#111214] p-2">
                    {options.map((option, optionIndex) => <div key={optionIndex} className="flex items-center gap-2 text-xs text-[#A1A8B8]"><span className={`h-3.5 w-3.5 shrink-0 border border-[#A1A8B8] ${inp.fieldType === "radio_group" ? "rounded-full" : "rounded"}`} />{option}</div>)}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      <div className="bg-[#161A23] px-4 py-2.5 flex items-center justify-end gap-2 border-t border-[#272D3A]">
        <span className="text-xs text-[#F1F3F9] px-2.5 py-1">Cancel</span>
        <button
          type="button"
          className="bg-[#818CF8] text-white text-xs font-semibold px-3.5 py-1 rounded shadow-sm"
        >
          Submit
        </button>
      </div>
    </div>
  );
};

export const RoleSelect: React.FC<{
  guildId: string | null;
  value: string;
  onChange: (val: string) => void;
}> = ({ guildId, value, onChange }) => {
  const roles = useDiscordCacheStore((state) => guildId ? state.roles[guildId] : undefined);
  const fetchRoles = useDiscordCacheStore((state) => state.fetchRoles);
  const availableRoles = roles ?? [];
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!guildId || roles) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    void fetchRoles(guildId).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [guildId, roles, fetchRoles]);

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <label className="text-xs font-semibold text-[#F1F3F9]">Discord Role</label>
        {loading && <span className="text-[10px] text-[#818CF8] animate-pulse">Loading roles...</span>}
      </div>
      {availableRoles.length > 0 && (
        <Select
          label="Server Role"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          options={[
            { value: "", label: "-- Select a role --" },
            ...availableRoles.map((role) => ({ value: role.id, label: `@${role.name}` })),
          ]}
        />
      )}
      <TextField
        label={availableRoles.length > 0 ? "Or enter Role ID manually" : "Role ID"}
        value={value}
        placeholder="123456789012345678"
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
};

export interface StepListProps {
  steps: FlowStep[];
  onChange: (steps: FlowStep[]) => void;
  depth: number;
}

export const StepList = ({ steps, onChange, depth }: StepListProps) => {
  const [addingType, setAddingType] = useState<string>("add_role");
  const nested = depth > 0;
  const selectedGuildId = useGlobalStore((state) => state.selectedGuildId);

  const actionTypes = useActionStore((state) => state.actionTypes);
  const typeOptions = useMemo(
    () =>
      actionTypes
        .filter((action) => action.type !== "dud")
        .map((action) => ({ value: action.type, label: action.type.replace(/_/g, " ") })),
    [actionTypes],
  );

  const patch = (index: number, next: FlowStep): void => {
    onChange(steps.map((step, i) => (i === index ? next : step)));
  };

  const patchConfig = (index: number, config: ActionConfig): void => {
    const step = steps[index];
    if (!step) return;
    patch(index, { ...step, config });
  };

  const remove = (index: number): void => {
    onChange(steps.filter((_, i) => i !== index));
  };

  const changeType = (index: number, type: string): void => {
    const step = steps[index];
    if (!step) return;
    patch(index, { ...createStep(type as FlowStep["type"]), _id: step._id });
  };

  const renderFields = (index: number, step: FlowStep) => {
    const config = step.config ?? {};

    if (step.type === SET_VARIABLE_KEY) {
      const mode = asText(config.varType) || "static";

      return (
        <>
          <TextField
            label="Variable name"
            value={asText(config.name)}
            placeholder="userId"
            onChange={(event) => patchConfig(index, { ...config, name: event.target.value })}
          />
          <Select
            label="Value source"
            value={mode}
            onChange={(event) => patchConfig(index, { ...config, varType: event.target.value })}
            options={SetVariableModes.map((entry) => ({ value: entry.value, label: entry.label }))}
          />
          {mode === "adaptive" ? (
            <Select
              label="Reading"
              value={asText(config.value)}
              onChange={(event) => patchConfig(index, { ...config, value: event.target.value })}
              options={[
                { value: "", label: "Choose a field…" },
                ...AdaptiveFields.map((field) => ({ value: field, label: field })),
              ]}
            />
          ) : (
            <TextField
              label={mode === "get" ? "Variable to copy" : "Value"}
              variables
              value={asText(config.value)}
              placeholder={mode === "get" ? "userId" : "member"}
              onChange={(event) => patchConfig(index, { ...config, value: event.target.value })}
            />
          )}
        </>
      );
    }

    if (step.type === OPEN_MODAL_KEY) {
      const inputFields = parseModalComponents(config.components);

      const updateInputs = (nextInputs: ModalInputField[]) => {
        patchConfig(index, {
          ...config,
          components: formatModalComponents(nextInputs),
        });
      };

      const addInput = () => {
        if (inputFields.length >= 5) return;
        updateInputs([
          ...inputFields,
          {
            customId: `field_${inputFields.length + 1}`,
            label: `Question ${inputFields.length + 1}`,
            fieldType: "text_input",
            style: 1,
            placeholder: "",
            required: true,
          },
        ]);
      };

      const patchInput = (i: number, patchData: Partial<ModalInputField>) => {
        const next = [...inputFields];
        next[i] = { ...next[i], ...patchData };
        updateInputs(next);
      };

      const removeInput = (i: number) => {
        updateInputs(inputFields.filter((_, idx) => idx !== i));
      };

      const moveInput = (idx: number, delta: number) => {
        const target = idx + delta;
        if (target < 0 || target >= inputFields.length) return;
        const next = [...inputFields];
        const [removed] = next.splice(idx, 1);
        next.splice(target, 0, removed);
        updateInputs(next);
      };

      return (
        <div className="space-y-3">
          <TextField
            label="Modal Title"
            variables
            value={asText(config.title)}
            placeholder="Application Form"
            onChange={(e) => patchConfig(index, { ...config, title: e.target.value })}
          />
          <TextField
            label="Modal Custom ID"
            value={asText(config.customId)}
            placeholder="app_modal"
            onChange={(e) => patchConfig(index, { ...config, customId: e.target.value })}
          />

          {/* Discord Modal Live Preview Mockup */}
          <div className="pt-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-[#A1A8B8] block mb-1">
              Live Modal Mockup
            </span>
            <DiscordModalPreview
              title={asText(config.title) || "Application Form"}
              inputs={inputFields}
            />
          </div>

          <div className="pt-2 pb-1">
            <BranchEditor
              label="When Modal is Submitted (Then)"
              steps={Array.isArray(config.then) ? config.then : []}
              depth={depth + 1}
              onChange={(nextThen) => patchConfig(index, { ...config, then: nextThen })}
            />
          </div>

          <div className="space-y-2 pt-1 border-t border-[#272D3A]">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#b5bac1]">
                Form Inputs ({inputFields.length}/5)
              </span>
              {inputFields.length < 5 && (
                <Button size="sm" icon={Plus} onClick={addInput}>
                  Add Input
                </Button>
              )}
            </div>

            {inputFields.length === 0 ? (
              <p className="text-[11px] text-[#A1A8B8] py-2">
                Click &ldquo;Add Input&rdquo; to add a text question to this modal (up to 5 inputs).
              </p>
            ) : (
              <div className="space-y-2">
                {inputFields.map((input, fieldIdx) => (
                  <div
                    key={fieldIdx}
                    className="p-2.5 rounded bg-[#272D3A]/70 border border-[#161A23] space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={fieldIdx === 0}
                          onClick={() => moveInput(fieldIdx, -1)}
                          className="p-1 rounded text-[#A1A8B8] hover:text-white hover:bg-[#252B3A] disabled:opacity-20 transition-colors"
                          title="Move Question Up"
                        >
                          <ChevronUp size={13} />
                        </button>
                        <button
                          type="button"
                          disabled={fieldIdx === inputFields.length - 1}
                          onClick={() => moveInput(fieldIdx, 1)}
                          className="p-1 rounded text-[#A1A8B8] hover:text-white hover:bg-[#252B3A] disabled:opacity-20 transition-colors"
                          title="Move Question Down"
                        >
                          <ChevronDown size={13} />
                        </button>
                        <span className="text-[11px] font-bold text-[#b5bac1] ml-1">
                          #{fieldIdx + 1}
                        </span>
                      </div>
                      <div className="flex-1">
                        <TextField
                          label="Label"
                          variables
                          value={input.label}
                          placeholder="e.g. Why should we accept you?"
                          onChange={(e) => patchInput(fieldIdx, { label: e.target.value })}
                        />
                      </div>
                      <IconButton
                        icon={Trash2}
                        label="Delete input"
                        onClick={() => removeInput(fieldIdx)}
                        className="text-[#f28b8b] hover:bg-[#da373c]/10 mt-4"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <Select
                        label="Field Type"
                        value={input.fieldType}
                        onChange={(e) => patchInput(fieldIdx, { fieldType: e.target.value as ModalInputField["fieldType"] })}
                        options={[
                          { value: "text_input", label: "Text Input" },
                          { value: "string_select", label: "String Select" },
                          { value: "user_select", label: "User Select" },
                          { value: "role_select", label: "Role Select" },
                          { value: "channel_select", label: "Channel Select" },
                          { value: "mentionable_select", label: "Mentionable Select" },
                          { value: "radio_group", label: "Radio Group" },
                          { value: "checkbox_group", label: "Checkbox Group" },
                          { value: "checkbox", label: "Checkbox" },
                          { value: "file_upload", label: "File Upload" },
                          { value: "text_display", label: "Text Display" },
                        ]}
                      />
                      <TextField
                        label="Variable Key (custom_id)"
                        value={input.customId}
                        placeholder="reason"
                        onChange={(e) => patchInput(fieldIdx, { customId: e.target.value })}
                      />
                      {input.fieldType === "text_input" ? (
                        <Select
                          label="Input Style"
                          value={String(input.style)}
                          onChange={(e) => patchInput(fieldIdx, { style: Number(e.target.value) })}
                          options={[
                            { value: "1", label: "Short (Single Line)" },
                            { value: "2", label: "Paragraph (Multi-line)" },
                          ]}
                        />
                      ) : null}
                    </div>

                    {input.fieldType === "text_input" || input.fieldType.includes("select") ? (
                      <TextField
                        label="Placeholder (optional)"
                        variables
                        value={input.placeholder ?? ""}
                        placeholder="Type your answer here..."
                        onChange={(e) => patchInput(fieldIdx, { placeholder: e.target.value })}
                      />
                    ) : null}
                    {input.fieldType === "text_display" ? (
                      <TextArea label="Read-only Instructions" value={input.content ?? ""} onChange={(e) => patchInput(fieldIdx, { content: e.target.value })} />
                    ) : null}
                    {["string_select", "radio_group", "checkbox_group"].includes(input.fieldType) ? (
                      <TextArea label="Options (one per line: Label | value | description)" value={input.optionsText ?? ""} onChange={(e) => patchInput(fieldIdx, { optionsText: e.target.value })} />
                    ) : null}
                    {input.fieldType === "file_upload" ? (
                      <div className="grid grid-cols-2 gap-2">
                        <TextField label="Minimum files" type="number" value={String(input.minValues ?? 0)} onChange={(e) => patchInput(fieldIdx, { minValues: Number(e.target.value) })} />
                        <TextField label="Maximum files" type="number" value={String(input.maxValues ?? 1)} onChange={(e) => patchInput(fieldIdx, { maxValues: Number(e.target.value) })} />
                      </div>
                    ) : null}

                    {/* Character Limits */}
                    <div className="grid grid-cols-2 gap-2">
                      <TextField
                        label="Min Length (0 - 4000)"
                        type="number"
                        value={input.minLength !== undefined ? String(input.minLength) : ""}
                        placeholder="0"
                        onChange={(e) =>
                          patchInput(fieldIdx, {
                            minLength: e.target.value === "" ? undefined : Number(e.target.value),
                          })
                        }
                      />
                      <TextField
                        label="Max Length (1 - 4000)"
                        type="number"
                        value={input.maxLength !== undefined ? String(input.maxLength) : ""}
                        placeholder="4000"
                        onChange={(e) =>
                          patchInput(fieldIdx, {
                            maxLength: e.target.value === "" ? undefined : Number(e.target.value),
                          })
                        }
                      />
                    </div>

                    {/* Variable Syntax Helper Pills */}
                    <div className="flex items-center gap-1.5 flex-wrap pt-1 border-t border-[#161A23]">
                      <span className="text-[10px] text-[#A1A8B8]">Variable:</span>
                      <span
                        className="text-[10px] font-mono bg-[#111214] text-[#818CF8] px-1.5 py-0.5 rounded border border-[#818CF8]/40"
                        title="Direct variable"
                      >
                        {"{{"}{input.customId}{"}}"}
                      </span>
                      <span
                        className="text-[10px] font-mono bg-[#111214] text-[#A1A8B8] px-1.5 py-0.5 rounded border border-[#252B3A]"
                        title="Scoped variable"
                      >
                        {"{{"}input.{input.customId}{"}}"}
                      </span>
                    </div>

                    <Checkbox
                      label="Required"
                      checked={input.required !== false}
                      onChange={(required) => patchInput(fieldIdx, { required })}
                    />
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      );
    }

    if (step.type === CHECK_KEY) {
      const isMemberHasRole = config.checkType === "member_has_role" || config.function === "member_has_role";
      const roleMode = asText(config.roleMode || config.mode) || "static";
      const roleId = asText(config.roleId || config.role || config.value);
      const target = asText(config.target) || "member";

      const left = asText(config.left);
      const op = asText(config.op || config.operator) || "==";
      const right = asText(config.right);

      const passSteps = Array.isArray(config.pass)
        ? config.pass
        : Array.isArray(config.then)
          ? config.then
          : [];
      const failSteps = Array.isArray(config.fail)
        ? config.fail
        : Array.isArray(config.else)
          ? config.else
          : [];

      return (
        <div className="space-y-3">
          {/* Check Type Toggle */}
          <div className="flex items-center gap-1 bg-[#272D3A] p-1 rounded border border-[#111214]">
            <button
              type="button"
              onClick={() => patchConfig(index, { ...config, checkType: "member_has_role", function: "member_has_role" })}
              className={`flex-1 py-1 px-2 rounded text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 ${
                isMemberHasRole ? "bg-[#818CF8] text-white" : "text-[#A1A8B8] hover:text-white"
              }`}
            >
              <Shield size={13} /> Member has role
            </button>
            <button
              type="button"
              onClick={() => {
                const next = { ...config };
                delete next.checkType;
                if (next.function === "member_has_role") delete next.function;
                patchConfig(index, next);
              }}
              className={`flex-1 py-1 px-2 rounded text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 ${
                !isMemberHasRole ? "bg-[#818CF8] text-white" : "text-[#A1A8B8] hover:text-white"
              }`}
            >
              Comparison (A == B)
            </button>
          </div>

          {isMemberHasRole ? (
            <div className="space-y-3 bg-[#272D3A] p-3 rounded-lg border border-[#161A23]">
              <div className="grid grid-cols-2 gap-2">
                <Select
                  label="Target Member"
                  value={target}
                  onChange={(e) => patchConfig(index, { ...config, target: e.target.value })}
                  options={[
                    { value: "member", label: "Triggering User (Clicker)" },
                    { value: "selected_member", label: "Selected User / Context" },
                  ]}
                />
                <Select
                  label="Role Selection Mode"
                  value={roleMode}
                  onChange={(e) => patchConfig(index, { ...config, roleMode: e.target.value, mode: e.target.value })}
                  options={[
                    { value: "static", label: "Static (Guild Role / ID)" },
                    { value: "adaptive", label: "Adaptive ({variable})" },
                    { value: "mirror", label: "Mirror / Get (from user)" },
                  ]}
                />
              </div>

              {roleMode === "static" ? (
                <RoleSelect
                  guildId={selectedGuildId}
                  value={roleId}
                  onChange={(val) => patchConfig(index, { ...config, roleId: val, role: val, value: val })}
                />
              ) : roleMode === "adaptive" ? (
                <TextField
                  label="Role Variable (Adaptive)"
                  variables
                  value={roleId}
                  placeholder="selected_role or {target_role_id}"
                  hint="Reads role ID dynamically from flow variable"
                  onChange={(e) => patchConfig(index, { ...config, roleId: e.target.value, role: e.target.value, value: e.target.value })}
                />
              ) : (
                <TextField
                  label="Mirror Source Variable"
                  variables
                  value={roleId}
                  placeholder="author.roles or target.role_id"
                  hint="Mirrors role from external context or variable"
                  onChange={(e) => patchConfig(index, { ...config, roleId: e.target.value, role: e.target.value, value: e.target.value })}
                />
              )}
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-2">
              <TextField
                label="Left side"
                variables
                value={left}
                placeholder="{user.id}"
                onChange={(e) => patchConfig(index, { ...config, left: e.target.value })}
              />
              <Select
                label="Condition"
                value={op}
                onChange={(e) => patchConfig(index, { ...config, op: e.target.value, operator: e.target.value })}
                options={[
                  { value: "==", label: "equals (==)" },
                  { value: "!=", label: "not equals (!=)" },
                  { value: ">", label: "greater than (>)" },
                  { value: ">=", label: "greater or equal (>=)" },
                  { value: "<", label: "less than (<)" },
                  { value: "<=", label: "less or equal (<=)" },
                  { value: "includes", label: "includes" },
                  { value: "starts_with", label: "starts with" },
                  { value: "ends_with", label: "ends with" },
                  { value: "is_empty", label: "is empty" },
                  { value: "is_not_empty", label: "is not empty" },
                ]}
              />
              <TextField
                label="Right side"
                variables
                value={right}
                placeholder="123456789"
                onChange={(e) => patchConfig(index, { ...config, right: e.target.value })}
              />
            </div>
          )}

          <div className="border-l-[3px] border-l-[#23a55a] pl-3">
            <BranchEditor
              label={isMemberHasRole ? "Has Role (Then)" : "Condition Passed (Then)"}
              steps={passSteps}
              depth={depth + 1}
              onChange={(nextPass) => patchConfig(index, { ...config, pass: nextPass, then: nextPass })}
            />
          </div>

          <div className="border-l-[3px] border-l-[#da373c] pl-3">
            <BranchEditor
              label={isMemberHasRole ? "Does Not Have Role (Else)" : "Condition Failed (Else)"}
              steps={failSteps}
              depth={depth + 1}
              onChange={(nextFail) => patchConfig(index, { ...config, fail: nextFail, else: nextFail })}
            />
          </div>
        </div>
      );
    }

    const fields = CONFIG_FIELDS[step.type] ?? [];
    return (
      <>
        {fields.map((field) =>
          field.textarea ? (
            <TextArea
              key={field.key}
              label={field.label}
              variables={true}
              value={asText(config[field.key])}
              placeholder={field.placeholder}
              onChange={(event) =>
                patchConfig(index, { ...config, [field.key]: event.target.value })
              }
            />
          ) : (
            <TextField
              key={field.key}
              label={field.label}
              type={field.type}
              variables={true}
              value={asText(config[field.key])}
              placeholder={field.placeholder}
              onChange={(event) =>
                patchConfig(index, { ...config, [field.key]: event.target.value })
              }
            />
          ),
        )}
      </>
    );
  };

  const stepIds = steps.map((step) => step._id!);
  const handleReorderSteps = (activeId: string, overId: string) => {
    const from = stepIds.indexOf(activeId);
    const to = stepIds.indexOf(overId);
    if (from < 0 || to < 0 || from === to) return;
    const next = steps.map((step) => step._id ? step : { ...step, _id: uid() });
    const [moved] = next.splice(from, 1);
    if (!moved) return;
    next.splice(to, 0, moved);
    onChange(next);
  };

  return (
    <div className="space-y-2">
      <SortableList items={stepIds} onReorder={handleReorderSteps} strategy="vertical" renderOverlay={(activeId) => `Step ${stepIds.indexOf(activeId) + 1}`} className="space-y-2">
      {steps.map((step, index) => {
        const stepId = step._id!;
        return (
        <SortableItem key={stepId} id={stepId}>
        <div className="rounded-lg border border-[#272D3A] bg-[#161A23] p-3 space-y-2.5 shadow-sm">
          <div className="flex items-center justify-between gap-2 border-b border-[#272D3A] pb-2">
            <div className="flex items-center gap-1.5">
              <DragHandle label="Drag to reorder flow step" />
              <span className="shrink-0 rounded border border-[#272D3A] bg-[#10131A] px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[#b5bac1]">#{index + 1}</span>
            </div>
            <Select
              className="flex-1 max-w-[220px]"
              value={step.type}
              onChange={(event) => changeType(index, event.target.value)}
              options={typeOptions}
            />
            <div className="flex items-center gap-1">
              <IconButton
                icon={Trash2}
                label="Delete step"
                onClick={() => remove(index)}
                className="text-[#f28b8b] hover:bg-[#da373c]/10"
              />
            </div>
          </div>

          <div className="sortable-collapse-on-drag space-y-2 pt-1">{renderFields(index, step)}</div>
        </div>
        </SortableItem>
        );
      })}
      </SortableList>

      <div className="flex items-end gap-2 pt-1">
        <Select
          className="flex-1"
          label={nested ? "Add to this branch" : "Add a step"}
          value={addingType}
          onChange={(event) => setAddingType(event.target.value)}
          options={typeOptions}
        />
        <Button
          size="sm"
          icon={Plus}
          onClick={() => onChange([...steps, createStep(addingType as FlowStep["type"])])}
        >
          Add
        </Button>
      </div>
    </div>
  );
};

const BranchEditor = ({
  label,
  steps,
  depth,
  onChange,
}: {
  label: string;
  steps: FlowStep[];
  depth: number;
  onChange: (steps: FlowStep[]) => void;
}) => {
  const [open, setOpen] = useState(true);
  const isPassBranch = /Then|Passed/.test(label);
  const isFailBranch = /Else|Failed/.test(label);

  return (
    <div className={`rounded-md border border-[#272D3A] border-l-[3px] ${isPassBranch ? "border-l-[#23a55a]" : isFailBranch ? "border-l-[#da373c]" : "border-l-[#252B3A]"} bg-[#272D3A]/40 overflow-hidden`}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center gap-1 px-3 py-2 text-left text-[11px] font-bold uppercase tracking-wider text-[#b5bac1] transition-colors hover:text-white"
      >
        {open ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
        {label}
        <span className="ml-auto font-normal normal-case text-[#A1A8B8]">
          {steps.length} step{steps.length === 1 ? "" : "s"}
        </span>
      </button>

      {open && (
        <div className="border-t border-[#272D3A] p-2.5">
          <StepList steps={steps} onChange={onChange} depth={depth} />
        </div>
      )}
    </div>
  );
};

export default StepList;