-- Stage 3: chat messages gain structured parts, model and provider provenance; sessions
-- gain the same provenance plus the branch fields from the spec's edit-branches model.
-- SQLite has no IF NOT EXISTS for columns, so initialize_database applies each ALTER
-- only when pragma_table_info reports the column missing.
ALTER TABLE chat_messages ADD COLUMN parts_json TEXT;
ALTER TABLE chat_messages ADD COLUMN model TEXT;
ALTER TABLE chat_messages ADD COLUMN provider TEXT;
ALTER TABLE chat_sessions ADD COLUMN model TEXT;
ALTER TABLE chat_sessions ADD COLUMN provider TEXT;
ALTER TABLE chat_sessions ADD COLUMN parent_session_id TEXT;
ALTER TABLE chat_sessions ADD COLUMN branch_point_message_id TEXT;
