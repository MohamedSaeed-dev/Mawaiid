import {
  AuthenticationStorage,
  type SessionRecord,
  type SessionStore,
} from '@nestjs/authentication';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/services/prisma.service';
import type { SessionRow } from '../types/session-row.type';

/**
 * Keeps sessions in PostgreSQL for SessionService of @nestjs/authentication,
 * which makes every decision about them. It passes the package's shared tests,
 * in test/integration.
 *
 * Each method is one statement. Reading first and then writing would let a
 * request bring back a session that was ended in between.
 */
@Injectable()
export class SessionStoreService implements SessionStore {
  constructor(
    private readonly prisma: PrismaService,
    storage: AuthenticationStorage,
  ) {
    storage.registerSource({ sessions: this });
  }

  /** Reads the user with it, so that checking a request takes one query. */
  async getSession(id: string): Promise<SessionRecord | undefined> {
    const row = await this.sessions
      .where({ id })
      .include('user', (user) => user.select('id', 'email', 'role'))
      .first();
    // A session without a user cannot exist, because deleting a user ends them.
    if (!row?.user) return undefined;
    const { user, ...session } = row;
    return { ...toRecord(session), extra: user };
  }

  async createSession({
    id,
    userId,
    createdAt,
    expiresAt,
    lastActiveAt,
    mfa,
    metadata,
  }: SessionRecord): Promise<void> {
    await this.sessions.createAndCount([
      {
        id,
        userId,
        createdAt,
        expiresAt,
        lastActiveAt,
        mfa: mfa ?? null,
        metadata: (metadata as SessionRow['metadata']) ?? null,
      },
    ]);
  }

  /** Only forward, and only if the session still exists. */
  async touchSession(id: string, lastActiveAt: Date): Promise<void> {
    await this.sessions
      .where({ id })
      .where((session) => session.lastActiveAt.lt(lastActiveAt))
      .updateAndCount({ lastActiveAt });
  }

  /** Returns whether this call deleted it. Only one of several can. */
  async deleteSession(id: string): Promise<boolean> {
    return (await this.sessions.where({ id }).deleteAndCount()) > 0;
  }

  /**
   * Has no limit, because the package must see all of them to end all of them.
   * They are only the sign-ins of one user's last day.
   */
  async listUserSessions(userId: string): Promise<SessionRecord[]> {
    return (await this.sessions.where({ userId }).all()).map(toRecord);
  }

  async deleteUserSessions(userId: string): Promise<void> {
    await this.sessions.where({ userId }).deleteAndCount();
  }

  private get sessions() {
    return this.prisma.client.orm.public.Session;
  }
}

/** The package expects an empty field to be absent, not null. */
function toRecord({ mfa, metadata, ...session }: SessionRow): SessionRecord {
  return {
    ...session,
    ...(mfa !== null && { mfa: mfa as SessionRecord['mfa'] }),
    ...(metadata !== null && {
      metadata: metadata as SessionRecord['metadata'],
    }),
  };
}
