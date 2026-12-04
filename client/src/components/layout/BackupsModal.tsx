import React, { useEffect, useMemo, useRef, useState } from "react";
import { Download, Edit3, Upload, RefreshCw, CalendarClock, Trash2 } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { Button } from "../ui/Button";
import { Modal } from "../ui/Modal";
import { Checkbox } from "../ui/Field";
import { DateTimePickerPopover } from "../ui/DateTimePickerPopover";
import { useTemplates } from "../../hooks/useTemplates";
import { useTemplateStore } from "../../store/templateStore";
import { useMessageStore } from "../../store/messageStore";
import { useActionStore } from "../../store/actionStore";
import { useGlobalStore, getServerNow } from "../../store/globalStore";
import { downloadJson, getEditorModeForDiscordMessage, parseImportedJson, toQueryData } from "../../utils/exportImport";
import api, { request, type TemplateSummary, type TrackedMessageSummary } from "../../api/client";

type TemplateWithTracking = TemplateSummary & {
  trackingRecord?: TrackedMessageSummary;
};

const ScheduledMessageModal = React.lazy(() => import("./ScheduledMessageModal").then((module) => ({ default: module.ScheduledMessageModal })));

export interface BackupsModalProps {
  open: boolean;
  onClose: () => void;
}

export const BackupsModal: React.FC<{ open: boolean; onClose: () => void }> = ({
  open,
  onClose,
}) => {
  const { templates, saveCurrent, loadTemplate, refresh } = useTemplates();
  const [filter, setFilter] = useState<"all" | "tracked" | "templates" | "schedules">("all");
  const [templateName, setTemplateName] = useState("");
  const [trackOnSave, setTrackOnSave] = useState(false);
  const [addToBotCommand, setAddToBotCommand] = useState(false);
  const [expiryEnabled, setExpiryEnabled] = useState(true);
  const [scheduledExpiry, setScheduledExpiry] = useState<string | null>(
    () => new Date(getServerNow().getTime() + 14 * 86_400_000).toISOString(),
  );
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editTracked, setEditTracked] = useState(false);
  const [editExpiresAt, setEditExpiresAt] = useState<string | null>(null);
  const [editTrackingRecordId, setEditTrackingRecordId] = useState<number | null>(null);
  const [loadingTemplateTracking, setLoadingTemplateTracking] = useState(false);
  const [trackedList, setTrackedList] = useState<TrackedMessageSummary[]>([]);
  const [loadingTracked, setLoadingTracked] = useState(false);
  const [trackedNextCursor, setTrackedNextCursor] = useState<number | null>(null);
  const [trackedHasMore, setTrackedHasMore] = useState(false);
  const [loadingMoreTracked, setLoadingMoreTracked] = useState(false);
  const [scheduleRows, setScheduleRows] = useState<Array<{ id: number; channel_id: string; next_run_at: string | null; enabled: number; cron_expr: string | null }>>([]);
  const [loadingSchedules, setLoadingSchedules] = useState(false);
  const [scheduleModalOpen, setScheduleModalOpen] = useState(false);
  const currentUser = useGlobalStore((state) => state.currentUser);
  const selectedGuildId = useGlobalStore((state) => state.selectedGuildId);
  const canManageAutomation = Boolean(currentUser?.isAdmin || currentUser?.staffPermissions?.can_manage_automation);
  const currentName = useTemplateStore((state) => state.currentName);
  const currentTemplateId = useTemplateStore((state) => state.currentId);
  const editorData = useMessageStore((state) => state.data) as any;
  const editorMessages = useMessageStore((state) => state.messages);
  const editorMode = useMessageStore((state) => state.mode);
  const editorFlows = useActionStore((state) => state.flows);
  const [savedTemplateBaseline, setSavedTemplateBaseline] = useState<{ data: unknown; actions: unknown[] } | null>(null);
  const currentDocument = useMemo(() => {
    if (!open) return null;
    const messagesToSave = editorMessages && editorMessages.length > 0 ? editorMessages : [editorData];
    return toQueryData(messagesToSave, editorMode);
  }, [open, editorData, editorMessages, editorMode]);
  const currentActions = useMemo(() => useActionStore.getState().toList(), [editorFlows]);
  const currentTemplateModified = Boolean(open && savedTemplateBaseline && (
    JSON.stringify(savedTemplateBaseline.data) !== JSON.stringify(currentDocument) ||
    JSON.stringify(savedTemplateBaseline.actions) !== JSON.stringify(currentActions)
  ));
  const getEditorPayload = useMessageStore((state) => state.getPayload);
  const openBotModal = useGlobalStore((state) => state.openBotModal);
  const setCurrentName = useTemplateStore((state) => state.setCurrentName);
  const remove = useTemplateStore((state) => state.remove);
  const { showToast, openConfirm } = useGlobalStore();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const trackedListGeneration = useRef(0);
  const templateEditGeneration = useRef(0);

  const refreshTracked = async (isCurrent: () => boolean = () => true) => {
    const generation = ++trackedListGeneration.current;
    if (isCurrent()) {
      setLoadingTracked(true);
      setLoadingMoreTracked(false);
    }
    try {
      const response = await api.tracking.list();
      if (isCurrent() && generation === trackedListGeneration.current) {
        setTrackedList(response.messages ?? []);
        setTrackedNextCursor(response.nextCursor);
        setTrackedHasMore(response.hasMore);
      }
    } catch (error: unknown) {
      if (isCurrent() && generation === trackedListGeneration.current) {
        showToast(error instanceof Error ? error.message : "Failed to load tracked messages", "error");
        setTrackedList([]);
        setTrackedNextCursor(null);
        setTrackedHasMore(false);
      }
    } finally {
      if (isCurrent() && generation === trackedListGeneration.current) setLoadingTracked(false);
    }
  };

  const loadMoreTracked = async () => {
    const cursor = trackedNextCursor;
    if (cursor === null || !trackedHasMore || loadingMoreTracked) return;

    const generation = trackedListGeneration.current;
    setLoadingMoreTracked(true);
    try {
      const response = await api.tracking.list(cursor);
      if (generation !== trackedListGeneration.current) return;
      setTrackedList((current) => {
        const existingIds = new Set(current.map((item) => item.id));
        return [...current, ...response.messages.filter((item) => !existingIds.has(item.id))];
      });
      setTrackedNextCursor(response.nextCursor);
      setTrackedHasMore(response.hasMore);
    } catch (error: unknown) {
      if (generation === trackedListGeneration.current) {
        showToast(error instanceof Error ? error.message : "Failed to load more tracked messages", "error");
      }
    } finally {
      if (generation === trackedListGeneration.current) setLoadingMoreTracked(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void refreshTracked(() => !cancelled);
    return () => {
      cancelled = true;
    };
  }, [open]);

  const refreshSchedules = async (isCurrent: () => boolean = () => true) => {
    if (!selectedGuildId) {
      if (isCurrent()) setScheduleRows([]);
      return;
    }
    if (isCurrent()) setLoadingSchedules(true);
    try {
      const rows = await request<typeof scheduleRows>(`/api/automation/schedules?guildId=${encodeURIComponent(selectedGuildId)}`);
      if (isCurrent()) setScheduleRows(Array.isArray(rows) ? rows : []);
    } catch (error: any) {
      if (isCurrent()) {
        showToast(error?.message || "Failed to load schedules", "error");
        setScheduleRows([]);
      }
    } finally {
      if (isCurrent()) setLoadingSchedules(false);
    }
  };

  useEffect(() => {
    if (!open || filter !== "schedules" || !canManageAutomation) return;
    let cancelled = false;
    void refreshSchedules(() => !cancelled);
    return () => {
      cancelled = true;
    };
  }, [open, filter, selectedGuildId, canManageAutomation]);

  useEffect(() => {
    if (!canManageAutomation && filter === "schedules") setFilter("all");
  }, [canManageAutomation, filter]);

  useEffect(() => {
    if (!open || !currentTemplateId) {
      setSavedTemplateBaseline(null);
      return;
    }
    let cancelled = false;
    void api.templates.get(currentTemplateId).then(({ template }) => {
      if (!cancelled) {
        setSavedTemplateBaseline({
          data: template.data,
          actions: template.actions ?? [],
        });
      }
    }).catch(() => {
      if (!cancelled) setSavedTemplateBaseline(null);
    });
    return () => { cancelled = true; };
  }, [open, currentTemplateId]);

  if (!open) return null;

  const resolveNewExpiry = (): string | null => {
    if (!expiryEnabled) return null;
    const expiry = scheduledExpiry
      ? new Date(scheduledExpiry)
      : new Date(getServerNow().getTime() + 14 * 86_400_000);
    if (!Number.isFinite(expiry.getTime()) || expiry.getTime() <= getServerNow().getTime()) {
      throw new Error("Expiry date must be in the future.");
    }
    return expiry.toISOString();
  };

  const handleSave = async () => {
    try {
      const expiresAt = resolveNewExpiry();
      if (templateName.trim()) setCurrentName(templateName.trim());
      await saveCurrent(expiresAt, trackOnSave);
      const savedName = templateName.trim() || currentName.trim() || "Untitled Backup";
      setTemplateName("");
      await refresh();
      if (addToBotCommand) {
        if (!currentUser?.isAdmin) throw new Error("Head Admin access is required to add a bot command.");
        const response = await api.templates.list(savedName);
        const savedTemplate = response.templates.find((item) => item.name.toLowerCase() === savedName.toLowerCase());
        if (!savedTemplate) throw new Error("Backup saved, but its template could not be found for command setup.");
        await api.executors.upsert({
          id: `template_${savedTemplate.id}`,
          title: savedTemplate.name,
          enabled: true,
          template_id: savedTemplate.id,
        });
      }
      setAddToBotCommand(false);
      showToast(addToBotCommand ? "Backup saved and added to /exploit" : "Backup saved successfully", "success");
    } catch (error: any) {
      showToast(error?.message || "Failed to save backup", "error");
    }
  };

  const beginEditTemplate = async (item: TemplateWithTracking) => {
    const generation = ++templateEditGeneration.current;
    setEditingKey(`template-${item.id}`);
    setEditName(item.name);
    setEditTracked(Boolean(item.is_tracked || item.trackingRecord));
    setEditTrackingRecordId(item.trackingRecord?.id ?? null);
    setEditExpiresAt(
      item.trackingRecord?.expiresAt
        ? new Date(item.trackingRecord.expiresAt).toISOString()
        : item.expires_at
          ? new Date(item.expires_at).toISOString()
          : null,
    );

    if (!item.trackingRecord) {
      setLoadingTemplateTracking(true);
      try {
        const { message } = await api.tracking.byTemplate(item.id);
        if (generation !== templateEditGeneration.current) return;
        if (message) {
          setEditTrackingRecordId(message.id);
          setEditTracked(true);
          setEditExpiresAt(message.expiresAt ? new Date(message.expiresAt).toISOString() : null);
        }
      } catch (error: unknown) {
        if (generation === templateEditGeneration.current) {
          const message = error instanceof Error ? error.message : "Unknown error";
          showToast(`Could not load linked tracking details: ${message}`, "error");
        }
      } finally {
        if (generation === templateEditGeneration.current) setLoadingTemplateTracking(false);
      }
    } else {
      setLoadingTemplateTracking(false);
    }
  };

  const beginEditTracked = (item: TrackedMessageSummary) => {
    templateEditGeneration.current += 1;
    setLoadingTemplateTracking(false);
    setEditTrackingRecordId(null);
    setEditingKey(`tracked-${item.id}`);
    setEditName(item.name || `Message ${item.messageId}`);
    setEditTracked(true);
    setEditExpiresAt(item.expiresAt ? new Date(item.expiresAt).toISOString() : null);
  };

  const saveItemEdit = async (
    item: TemplateWithTracking | TrackedMessageSummary,
    kind: "template" | "tracked",
  ) => {
    try {
      if (editExpiresAt) {
        const expiry = new Date(editExpiresAt);
        if (!Number.isFinite(expiry.getTime()) || expiry.getTime() <= getServerNow().getTime()) {
          throw new Error("Expiry date must be in the future.");
        }
      }
      if (kind === "template") {
        if (!("user_id" in item)) throw new Error("Template record is invalid.");
        await api.templates.update(item.id, {
          name: editName.trim() || "Untitled Backup",
          expiresAt: editExpiresAt,
          isTracked: editTracked,
        });
        await refresh();
        const trackingRecordId =
          ("trackingRecord" in item ? item.trackingRecord?.id : undefined) ?? editTrackingRecordId;
        if (trackingRecordId !== null) {
          if (editTracked) {
            await api.tracking.update(trackingRecordId, {
              name: editName.trim() || null,
              expiresAt: editExpiresAt,
              track: true,
            });
          } else {
            await api.tracking.untrack(trackingRecordId);
          }
          await refreshTracked();
        }
      } else {
        if (!("channelId" in item)) throw new Error("Tracked message record is invalid.");
        await api.tracking.update(item.id, {
          name: editName.trim() || null,
          expiresAt: editExpiresAt,
          track: editTracked,
        });
        await refreshTracked();
      }
      setEditingKey(null);
      setEditTrackingRecordId(null);
      templateEditGeneration.current += 1;
      setLoadingTemplateTracking(false);
      showToast("Backup settings updated", "success");
    } catch (error: unknown) {
      showToast(error instanceof Error ? error.message : "Failed to update backup", "error");
    }
  };

  const handleOverwriteBackup = async (item: any) => {
    try {
      await saveCurrent(item.expiresAt ?? null, item.isTracked);
      await refresh();
      showToast("Existing backup overwritten with the current editor content", "success");
    } catch (error: any) {
      showToast(error?.message || "Failed to overwrite backup", "error");
    }
  };

  const handleEditTrackedMessage = (item: any) => {
    try {
      const rawPayload = item.source?.rawPayload;
      if (typeof rawPayload !== "string") throw new Error("This tracked message has no saved source payload.");
      const payload = JSON.parse(rawPayload);
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
        throw new Error("The saved tracked payload is invalid.");
      }
      const store = useMessageStore.getState();
      store.load({
        data: {
          ...payload,
          link_mode: "edit",
          edit_channel_id: item.source.channelId,
          edit_message_id: item.source.messageId,
        },
        mode: getEditorModeForDiscordMessage(payload),
      });
      onClose();
      openBotModal("edit");
    } catch (error: any) {
      showToast(error?.message || "Failed to load tracked message", "error");
    }
  };

  const handleOverwriteTrackedMessage = async (item: any) => {
    try {
      const payload = useMessageStore.getState().getPayload();
      const flows = useActionStore.getState().toRegistrations();
      await api.send({
        mode: "bot",
        channelId: item.source.channelId,
        editMessageId: item.source.messageId,
        payload,
        flows,
        track: true,
        trackName: item.name,
        ...(item.source.templateId ? { templateId: item.source.templateId } : {}),
        ...(item.source.exploitName ? { exploitName: item.source.exploitName } : {}),
        ...(item.expiresAt ? { expiresAt: item.expiresAt } : {}),
      });
      await refreshTracked();
      showToast("Existing bot message edited and tracking refreshed", "success");
    } catch (error: any) {
      showToast(error?.message || "Failed to edit tracked bot message", "error");
    }
  };

  const handleAddToBotCommand = async (item: any) => {
    if (!currentUser?.isAdmin) {
      showToast("Head Admin access is required to configure /exploit commands", "error");
      return;
    }
    try {
      const title = typeof item.source?.exploitName === "string" && item.source.exploitName.trim()
        ? item.source.exploitName.trim()
        : item.name;
      const rawPayload = item.kind === "tracked" ? item.source?.rawPayload : null;
      if (item.kind === "tracked" && !item.source?.templateId && !rawPayload) {
        showToast("This tracked message has no saved payload to use as a command template", "error");
        return;
      }
      await api.executors.upsert({
        id: item.source?.templateId
          ? `template_${item.source.templateId}`
          : item.kind === "template"
            ? `template_${item.id}`
            : `tracked_${item.id}`,
        title,
        enabled: true,
        ...(item.kind === "template" ? { template_id: item.id } : { custom_payload: rawPayload }),
      });
      showToast("Added to /exploit. Messages sent through the command are tracked automatically.", "success");
    } catch (error: any) {
      showToast(error?.message || "Failed to add bot command", "error");
    }
  };

  const handleUntrack = async (id: number) => {
    try {
      await api.tracking.untrack(id);
      setTrackedList((current) => current.filter((item) => item.id !== id));
      showToast("Stopped tracking message", "info");
    } catch (error: any) {
      showToast(error?.message || "Failed to stop tracking", "error");
    }
  };

  const handleLoad = (id: number) => {
    openConfirm({
      title: "Load Saved Template",
      message: "Load this template? Current unsaved changes will be overwritten.",
      confirmLabel: "Load Template",
      onConfirm: async () => {
        await loadTemplate(id);
        showToast("Template loaded into studio", "success");
        onClose();
      },
    });
  };

  const handleDeleteTemplate = (id: number) => {
    openConfirm({
      title: "Delete Backup",
      message: "This permanently deletes the saved template. This cannot be undone.",
      confirmLabel: "Delete",
      danger: true,
      onConfirm: async () => {
        await remove(id);
        showToast("Backup deleted", "info");
      },
    });
  };

  const handleExportJson = () => {
    const store = useMessageStore.getState();
    const queryData = toQueryData(store.messages, store.mode);
    downloadJson(queryData, `${currentName.trim() || "hoho-messages"}.json`);
    showToast("Exported JSON file", "info");
  };

  const handleImportJson = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const document = parseImportedJson(text);
      useMessageStore.getState().load({
        data: document,
        mode: document?.mode,
      });
      setCurrentName(file.name.replace(/\.json$/i, ""));
      showToast("Imported JSON file into studio", "success");
      onClose();
    } catch (error: any) {
      showToast(error?.message || "Invalid JSON file format", "error");
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const trackedByTemplate = new Map<number, TrackedMessageSummary>();
  for (const item of trackedList) {
    const templateId = Number(item.templateId);
    if (Number.isSafeInteger(templateId) && templateId > 0 && !trackedByTemplate.has(templateId)) {
      trackedByTemplate.set(templateId, item);
    }
  }
  const items = [
    ...templates.map((item) => {
      const linkedTracking = trackedByTemplate.get(item.id);
      return {
        kind: "template" as const,
        key: `template-${item.id}`,
        id: item.id,
        name: item.name,
        isTracked: Boolean(item.is_tracked || linkedTracking),
        expiresAt: linkedTracking?.expiresAt ?? item.expires_at ?? null,
        updatedAt: item.updated_at,
        source: { ...item, trackingRecord: linkedTracking },
      };
    }),
    ...trackedList
      .filter((item) => !Number.isFinite(Number(item.templateId)) || Number(item.templateId) <= 0)
      .map((item) => ({
        kind: "tracked" as const,
        key: `tracked-${item.id}`,
        id: item.id,
        name: item.name || `Message ${item.messageId}`,
        isTracked: true,
        expiresAt: item.expiresAt ?? null,
        updatedAt: item.updatedAt ?? item.createdAt,
        source: item,
      })),
  ];
  const visibleItems = items.filter((item) => {
    if (filter === "tracked") return item.isTracked;
    if (filter === "templates") return item.kind === "template";
    return filter !== "schedules";
  });

  return (
    <Modal open={open} onClose={onClose} title="Backups & Tracking" width="max-w-2xl">
      {filter !== "schedules" && (
      <section className="space-y-3 rounded-xl border border-[#272D3A] bg-[#10131A] p-3">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={templateName}
            onChange={(event) => setTemplateName(event.target.value)}
            placeholder="Template / Tracked Backup name..."
            className="min-w-0 flex-1 rounded-lg border border-[#272D3A] bg-[#10131A] px-3 py-2 text-xs text-[#F1F3F9] outline-none focus:border-[#818CF8]"
          />
          <Button size="sm" variant="primary" onClick={() => void handleSave()}>
            Save Backup
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <Checkbox
            checked={trackOnSave}
            onChange={setTrackOnSave}
            label="Track Message"
            className="text-xs"
          />
          {currentUser?.isAdmin && (
            <Checkbox
              checked={addToBotCommand}
              onChange={setAddToBotCommand}
              label="Add to /exploit command"
              className="text-xs"
            />
          )}
          <Checkbox
            checked={expiryEnabled}
            onChange={setExpiryEnabled}
            label="Custom Expiry Date"
            className="text-xs"
          />
          {expiryEnabled && (
            <DateTimePickerPopover
              value={scheduledExpiry}
              onChange={setScheduledExpiry}
              placeholder="14-day default expiry"
            />
          )}
        </div>
        <p className="text-[10px] text-[#A1A8B8]">
          Tracking keeps dynamic user and exploit placeholders synchronized. New backups expire after 14 days by default.
        </p>
      </section>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 rounded-lg border border-[#272D3A] bg-[#1D2230] p-1 overflow-x-auto no-scrollbar max-w-full">
          {([
            ["all", `All · ${items.length}${trackedHasMore ? "+" : ""}`],
            ["tracked", `Tracked Only · ${items.filter((item) => item.isTracked).length}${trackedHasMore ? "+" : ""}`],
            ["templates", `Saved Templates · ${templates.length}`],
            ["schedules", "Schedules"],
          ] as const).filter(([value]) => value !== "schedules" || canManageAutomation).map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setFilter(value)}
              className={`rounded-md px-2.5 py-1.5 text-[11px] font-semibold transition-colors shrink-0 whitespace-nowrap ${filter === value ? "bg-[#818CF8] text-white" : "text-[#A1A8B8] hover:text-white"}`}
            >
              {label}
            </button>
          ))}
        </div>
        {filter !== "schedules" && <div className="flex items-center gap-2">
          <Button size="sm" variant="secondary" icon={Download} onClick={handleExportJson}>
            Export
          </Button>
          <Button size="sm" variant="secondary" icon={Upload} onClick={() => fileInputRef.current?.click()}>
            Import
          </Button>
          <input
            type="file"
            ref={fileInputRef}
            className="hidden"
            accept=".json,application/json"
            onChange={(event) => void handleImportJson(event)}
          />
        </div>}
      </div>

      {filter === "schedules" ? (
        <section className="space-y-2 rounded-xl border border-[#272D3A] bg-[#10131A] p-3">
          <div className="flex items-center justify-between gap-2">
            <div><p className="text-xs font-bold text-[#F1F3F9]">Scheduled messages</p><p className="text-[10px] text-[#A1A8B8]">Manage one-off and recurring posts for the selected server.</p></div>
            <Button size="sm" variant="primary" icon={CalendarClock} onClick={() => setScheduleModalOpen(true)}>Schedule current</Button>
          </div>
          {loadingSchedules ? <p className="py-5 text-center text-xs text-[#A1A8B8]">Loading schedules...</p> : scheduleRows.length === 0 ? <p className="rounded-lg border border-dashed border-[#272D3A] p-5 text-center text-xs text-[#A1A8B8]">No schedules for this server yet.</p> : scheduleRows.map((row) => (
            <div key={row.id} className="flex items-center gap-2 rounded-lg border border-[#272D3A] bg-[#161A23] p-2.5">
              <div className="min-w-0 flex-1"><p className="text-xs font-semibold text-[#F1F3F9]">Channel {row.channel_id}</p><p className="text-[10px] text-[#A1A8B8]">{row.next_run_at ? new Date(row.next_run_at).toLocaleString() : "No next run"} · {row.cron_expr ? "Recurring" : "One time"}</p></div>
              <button type="button" onClick={() => void request(`/api/automation/schedules/${row.id}`, { method: "PATCH", body: { enabled: !row.enabled } }).then(() => refreshSchedules()).catch((error) => showToast(error?.message || "Could not update schedule", "error"))} className="rounded-md border border-[#272D3A] px-2 py-1 text-[10px] text-[#A1A8B8] hover:text-white">{row.enabled ? "Pause" : "Resume"}</button>
              <button type="button" onClick={() => void request(`/api/automation/schedules/${row.id}`, { method: "DELETE" }).then(() => refreshSchedules()).catch((error) => showToast(error?.message || "Could not delete schedule", "error"))} aria-label="Delete schedule" className="rounded p-1.5 text-[#F87171] hover:bg-[#F87171]/10"><Trash2 size={13} /></button>
            </div>
          ))}
        </section>
      ) : (
      <div className="max-h-[52vh] space-y-2 overflow-y-auto pr-1 custom-scrollbar">
        {loadingTracked ? (
          <div className="flex items-center justify-center gap-2 py-6 text-xs text-[#A1A8B8]"><RefreshCw size={15} className="animate-spin text-[#818CF8]" /><span>Loading tracked messages…</span></div>
        ) : visibleItems.length === 0 ? (
          <p className="py-8 text-center text-xs text-[#A1A8B8]">
            No items in this view yet. Save a template or enable tracking when dispatching a message.
          </p>
        ) : visibleItems.map((item) => (
          <article key={item.key} className="space-y-2 rounded-lg border border-[#272D3A] bg-[#161A23] p-3 transition-[border-color,background-color] duration-150 hover:border-[#252B3A]">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="truncate text-xs font-semibold text-[#F1F3F9]">{item.name}</p>
                  <span className="rounded border border-[#252B3A] px-1.5 py-0.5 text-[9px] uppercase tracking-wide text-[#A1A8B8]">
                    {item.kind === "template" ? "Saved template" : "Tracked message"}
                  </span>
                  {item.isTracked && <span className="rounded border border-[#818CF8]/40 px-1.5 py-0.5 text-[9px] text-[#aab0ff]">Tracking on</span>}
                </div>
                <p className="mt-1 truncate text-[10px] text-[#A1A8B8]">
                  {item.kind === "template"
                    ? `Updated ${new Date(item.updatedAt).toLocaleString()}`
                    : `Channel ${item.source.channelId} · Message ${item.source.messageId}`}
                  {" · "}
                  {item.expiresAt ? `Expires ${new Date(item.expiresAt).toLocaleString()}` : "No expiry"}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {item.kind === "template" && currentTemplateId === item.id && currentTemplateModified && (
                  <Button size="sm" variant="primary" onClick={() => void handleOverwriteBackup(item)}>
                    Overwrite Backup
                  </Button>
                )}
                {item.kind === "tracked" && item.source.rawPayload && (
                  <Button size="sm" variant="secondary" onClick={() => handleEditTrackedMessage(item)}>
                    Edit Bot Message
                  </Button>
                )}
                {item.kind === "tracked" && editorData?.link_mode === "edit" &&
                  editorData?.edit_channel_id === item.source.channelId &&
                  editorData?.edit_message_id === item.source.messageId &&
                  (() => {
                    try {
                      return typeof item.source.rawPayload === "string" &&
                        item.source.rawPayload.length > 0 &&
                        JSON.stringify(getEditorPayload()) !== JSON.stringify(JSON.parse(item.source.rawPayload));
                    } catch {
                      return false;
                    }
                  })() && (
                    <Button size="sm" variant="primary" onClick={() => void handleOverwriteTrackedMessage(item)}>
                      Overwrite Tracked Message
                    </Button>
                  )}
                {item.kind === "template" && (
                  <Button size="sm" variant="ghost" onClick={() => handleLoad(item.id)}>
                    Load
                  </Button>
                )}
                {currentUser?.isAdmin && (
                  <Button size="sm" variant="secondary" onClick={() => void handleAddToBotCommand(item)}>
                    Add to Bot Commands
                  </Button>
                )}
                <button
                  type="button"
                  onClick={() => item.kind === "template" ? beginEditTemplate(item.source) : beginEditTracked(item.source)}
                  className="rounded-md p-2 text-[#A1A8B8] hover:bg-[#161A23] hover:text-white"
                  title="Edit backup settings"
                >
                  <Edit3 size={13} />
                </button>
                {item.kind === "template" ? (
                  <button type="button" onClick={() => handleDeleteTemplate(item.id)} className="rounded-md p-2 text-[#A1A8B8] hover:bg-[#F87171]/15 hover:text-[#F87171]" title="Delete backup">×</button>
                ) : (
                  <button type="button" onClick={() => void handleUntrack(item.id)} className="rounded-md px-2 py-1 text-[10px] text-[#F87171] hover:bg-[#F87171]/15">Untrack</button>
                )}
              </div>
            </div>

            <AnimatePresence>
              {editingKey === item.key && (
                <motion.div
                  initial={{ opacity: 0, scale: 0.98, y: -4 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.98, y: -4 }}
                  transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                  style={{ transformOrigin: "top left" }}
                  className="space-y-3 border-t border-[#161A23] pt-3"
                >
                  <input
                    type="text"
                    value={editName}
                    onChange={(event) => setEditName(event.target.value)}
                    placeholder="Backup name"
                    className="w-full rounded-lg border border-[#252B3A] bg-[#10131A] px-3 py-2 text-xs text-[#F1F3F9] outline-none focus:border-[#818CF8]"
                  />
                  <div className="flex flex-wrap items-center gap-4">
                    <Checkbox checked={editTracked} onChange={setEditTracked} label="Track Message" className="text-xs" />
                    <DateTimePickerPopover
                      value={editExpiresAt}
                      onChange={setEditExpiresAt}
                      placeholder="No expiry"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setEditingKey(null);
                        setEditTrackingRecordId(null);
                        templateEditGeneration.current += 1;
                        setLoadingTemplateTracking(false);
                      }}
                    >
                      Cancel
                    </Button>
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={item.kind === "template" && loadingTemplateTracking}
                      onClick={() => void saveItemEdit(item.source, item.kind)}
                    >
                      Save Changes
                    </Button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </article>
        ))}
        {!loadingTracked && trackedHasMore && (filter === "all" || filter === "tracked") && (
          <div className="flex justify-center py-2">
            <Button
              size="sm"
              variant="secondary"
              loading={loadingMoreTracked}
              disabled={loadingMoreTracked}
              onClick={() => void loadMoreTracked()}
            >
              Load more tracked messages
            </Button>
          </div>
        )}
      </div>
      )}
      <React.Suspense fallback={null}><ScheduledMessageModal open={scheduleModalOpen} onClose={() => { setScheduleModalOpen(false); void refreshSchedules(); }} /></React.Suspense>
    </Modal>
  );
};

export default BackupsModal;
