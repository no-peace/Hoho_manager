import { db } from "../config/database.js";

export interface TrackedMessageRecord {
  id: number;
  channel_id: string;
  message_id: string;
  template_id: number | null;
  template_access_verified: number;
  exploit_name: string | null;
  author_user_id: string | null;
  raw_payload: string | null;
  last_payload_hash: string;
  created_at: number;
  updated_at: number;
  last_checked_at: number;
  name?: string | null;
  expires_at?: string | null;
}

const MAX_LAST_CHECKED_ENTRIES = 500;
const lastCheckedById = new Map<number, number>();

const rememberLastChecked = (id: number, timestamp = Date.now()): void => {
  lastCheckedById.delete(id);
  lastCheckedById.set(id, timestamp);
  if (lastCheckedById.size > MAX_LAST_CHECKED_ENTRIES) {
    const oldestId = lastCheckedById.keys().next().value;
    if (oldestId !== undefined) lastCheckedById.delete(oldestId);
  }
};

export interface UpsertTrackedMessageInput {
  channel_id: string;
  message_id: string;
  template_id?: number | null;
  template_access_verified?: number;
  exploit_name?: string | null;
  author_user_id?: string | null;
  raw_payload?: string | null;
  last_payload_hash: string;
  name?: string | null;
  expires_at?: string | null;
}

export const trackedMessageRepository = {
  async upsert(data: UpsertTrackedMessageInput): Promise<TrackedMessageRecord> {
    const now = Date.now();
    const existing = await db.get<TrackedMessageRecord>(
      `SELECT * FROM tracked_messages WHERE channel_id = @channel_id AND message_id = @message_id`,
      { channel_id: data.channel_id, message_id: data.message_id },
    );

    if (existing) {
      await db.run(
        `UPDATE tracked_messages
            SET template_id = @template_id,
                template_access_verified = @template_access_verified,
                exploit_name = @exploit_name,
                author_user_id = @author_user_id,
                raw_payload = @raw_payload,
                last_payload_hash = @last_payload_hash,
                name = @name,
                expires_at = @expires_at,
                updated_at = @now,
                last_checked_at = @now
          WHERE id = @id`,
        {
          id: existing.id,
          template_id: data.template_id ?? existing.template_id,
          template_access_verified: data.template_access_verified ?? existing.template_access_verified ?? 0,
          exploit_name: data.exploit_name ?? existing.exploit_name,
          author_user_id: data.author_user_id ?? existing.author_user_id,
          raw_payload: data.raw_payload !== undefined ? data.raw_payload : existing.raw_payload,
          last_payload_hash: data.last_payload_hash,
          name: data.name !== undefined ? data.name : existing.name ?? null,
          expires_at: data.expires_at !== undefined ? data.expires_at : existing.expires_at ?? null,
          now,
        },
      );
      rememberLastChecked(existing.id, now);
      return {
        ...existing,
        template_id: data.template_id ?? existing.template_id,
        template_access_verified: data.template_access_verified ?? existing.template_access_verified ?? 0,
        exploit_name: data.exploit_name ?? existing.exploit_name,
        author_user_id: data.author_user_id ?? existing.author_user_id,
        raw_payload: data.raw_payload !== undefined ? data.raw_payload : existing.raw_payload,
        last_payload_hash: data.last_payload_hash,
        name: data.name !== undefined ? data.name : existing.name ?? null,
        expires_at: data.expires_at !== undefined ? data.expires_at : existing.expires_at ?? null,
        updated_at: now,
        last_checked_at: now,
      };
    }

    const result = await db.run(
      `INSERT INTO tracked_messages (
         channel_id, message_id, template_id, template_access_verified, exploit_name, author_user_id, raw_payload, last_payload_hash, name, expires_at, created_at, updated_at, last_checked_at
       ) VALUES (
         @channel_id, @message_id, @template_id, @template_access_verified, @exploit_name, @author_user_id, @raw_payload, @last_payload_hash, @name, @expires_at, @now, @now, @now
       )`,
      {
        channel_id: data.channel_id,
        message_id: data.message_id,
        template_id: data.template_id ?? null,
        template_access_verified: data.template_access_verified ?? 0,
        exploit_name: data.exploit_name ?? null,
        author_user_id: data.author_user_id ?? null,
        raw_payload: data.raw_payload ?? null,
        last_payload_hash: data.last_payload_hash,
        name: data.name ?? null,
        expires_at: data.expires_at ?? null,
        now,
      },
    );

    const insertedId = Number(result.lastInsertRowid);
    rememberLastChecked(insertedId, now);
    return {
      id: insertedId,
      channel_id: data.channel_id,
      message_id: data.message_id,
      template_id: data.template_id ?? null,
      template_access_verified: data.template_access_verified ?? 0,
      exploit_name: data.exploit_name ?? null,
      author_user_id: data.author_user_id ?? null,
      raw_payload: data.raw_payload ?? null,
      last_payload_hash: data.last_payload_hash,
      name: data.name ?? null,
      expires_at: data.expires_at ?? null,
      created_at: now,
      updated_at: now,
      last_checked_at: now,
    };
  },

  async listBatch(afterId: number, limit: number): Promise<TrackedMessageRecord[]> {
    const boundedLimit = Math.min(100, Math.max(1, Math.floor(limit)));
    const rows = await db.query<TrackedMessageRecord>(
      `SELECT * FROM tracked_messages
       WHERE id > @afterId
       ORDER BY id ASC
       LIMIT @limit`,
      { afterId: Math.max(0, Math.floor(afterId)), limit: boundedLimit },
    );
    return rows.map((row) => ({
      ...row,
      last_checked_at: Math.max(row.last_checked_at ?? 0, lastCheckedById.get(row.id) ?? 0),
    }));
  },

  async listPage(
    beforeId: number | null,
    limit: number,
  ): Promise<{
    records: TrackedMessageRecord[];
    nextCursor: number | null;
    hasMore: boolean;
  }> {
    const boundedLimit = Math.min(50, Math.max(1, Math.floor(limit)));
    const rows = await db.query<TrackedMessageRecord>(
      beforeId === null
        ? `SELECT * FROM tracked_messages ORDER BY id DESC LIMIT @limit`
        : `SELECT * FROM tracked_messages WHERE id < @beforeId ORDER BY id DESC LIMIT @limit`,
      {
        ...(beforeId === null ? {} : { beforeId }),
        limit: boundedLimit + 1,
      },
    );
    const hasMore = rows.length > boundedLimit;
    const pageRows = hasMore ? rows.slice(0, boundedLimit) : rows;
    const records = pageRows.map((row) => ({
      ...row,
      last_checked_at: Math.max(row.last_checked_at ?? 0, lastCheckedById.get(row.id) ?? 0),
    }));
    return {
      records,
      nextCursor: hasMore && records.length > 0 ? records[records.length - 1]!.id : null,
      hasMore,
    };
  },

  async findLatestByTemplateId(templateId: number): Promise<TrackedMessageRecord | undefined> {
    return db.get<TrackedMessageRecord>(
      `SELECT * FROM tracked_messages
       WHERE template_id = @templateId
       ORDER BY updated_at DESC, id DESC
       LIMIT 1`,
      { templateId },
    );
  },

  async findById(id: number): Promise<TrackedMessageRecord | undefined> {
    return db.get<TrackedMessageRecord>(
      `SELECT * FROM tracked_messages WHERE id = @id`,
      { id },
    );
  },

  recordCheckInMemory(id: number, timestamp = Date.now()): void {
    rememberLastChecked(id, timestamp);
  },

  async findByMessage(channelId: string, messageId: string): Promise<TrackedMessageRecord | undefined> {
    return db.get<TrackedMessageRecord>(
      `SELECT * FROM tracked_messages WHERE channel_id = @channelId AND message_id = @messageId`,
      { channelId, messageId },
    );
  },

  async updateHashAndCheck(id: number, hash: string): Promise<void> {
    const now = Date.now();
    rememberLastChecked(id, now);
    await db.run(
      `UPDATE tracked_messages
          SET last_payload_hash = @hash,
              updated_at = @now,
              last_checked_at = @now
        WHERE id = @id`,
      { id, hash, now },
    );
  },

  async updateConfig(id: number, data: { name?: string | null; expires_at?: string | null }): Promise<void> {
    const fields: string[] = [];
    const params: Record<string, unknown> = { id, now: Date.now() };
    if (data.name !== undefined) { fields.push("name = @name"); params.name = data.name; }
    if (data.expires_at !== undefined) { fields.push("expires_at = @expires_at"); params.expires_at = data.expires_at; }
    if (fields.length === 0) return;
    fields.push("updated_at = @now");
    await db.run(`UPDATE tracked_messages SET ${fields.join(", ")} WHERE id = @id`, params);
  },

  async updateLastChecked(id: number): Promise<void> {
    rememberLastChecked(id);
  },

  async delete(channelId: string, messageId: string): Promise<void> {
    const existing = await this.findByMessage(channelId, messageId);
    if (existing) lastCheckedById.delete(existing.id);
    await db.run(
      `DELETE FROM tracked_messages WHERE channel_id = @channelId AND message_id = @messageId`,
      { channelId, messageId },
    );
  },

  async deleteById(id: number): Promise<void> {
    lastCheckedById.delete(id);
    await db.run(`DELETE FROM tracked_messages WHERE id = @id`, { id });
  },
};
