import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../core/database/services/prisma.service';
import { AccountNotFoundError } from '../errors/make-admin.errors';

/** Decides who is an admin. Only a command on the server uses it. */
@Injectable()
export class AdminsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Makes an existing account an admin. Repeating it changes nothing. */
  async add(id: string): Promise<void> {
    const changed = await this.prisma.client.orm.public.User.where({
      id,
    }).updateAndCount({ role: 'ADMIN' });
    if (changed === 0) throw new AccountNotFoundError(id);
  }
}
