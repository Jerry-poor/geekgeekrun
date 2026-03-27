import { MigrationInterface, QueryRunner } from "typeorm"

export class AddConversationAgentTables1769000000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "conversation_session" (
        "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
        "platform" varchar NOT NULL,
        "encryptBossId" varchar NOT NULL,
        "encryptJobId" varchar NOT NULL,
        "encryptCurrentUserId" varchar NOT NULL,
        "openclawThreadId" varchar NOT NULL,
        "status" varchar NOT NULL,
        "lastSyncedMid" varchar,
        "lastInboundAt" datetime,
        "lastOutboundAt" datetime,
        "lastErrorMessage" varchar,
        "createdAt" datetime NOT NULL,
        "updatedAt" datetime NOT NULL
      );`
    )
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_conversation_session_key" ON "conversation_session" ("platform", "encryptBossId", "encryptJobId", "encryptCurrentUserId");`
    )
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_conversation_session_status_updatedAt" ON "conversation_session" ("status", "updatedAt");`
    )

    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "conversation_turn_log" (
        "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
        "sessionId" integer NOT NULL,
        "triggerMessageMid" varchar NOT NULL,
        "openclawRunId" varchar,
        "decisionAction" varchar NOT NULL,
        "replyText" varchar,
        "confidence" float,
        "status" varchar NOT NULL,
        "errorMessage" varchar,
        "createdAt" datetime NOT NULL
      );`
    )
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_conversation_turn_log_session_mid" ON "conversation_turn_log" ("sessionId", "triggerMessageMid");`
    )
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_conversation_turn_log_status_createdAt" ON "conversation_turn_log" ("status", "createdAt");`
    )

    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "conversation_message_checkpoint" (
        "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
        "sessionId" integer NOT NULL,
        "mid" varchar NOT NULL,
        "direction" varchar NOT NULL,
        "messageTime" datetime,
        "syncedAt" datetime NOT NULL
      );`
    )
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_conversation_message_checkpoint_session_mid" ON "conversation_message_checkpoint" ("sessionId", "mid");`
    )
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_conversation_message_checkpoint_session_syncedAt" ON "conversation_message_checkpoint" ("sessionId", "syncedAt");`
    )
  }

  public async down(_queryRunner: QueryRunner): Promise<void> {
  }
}
