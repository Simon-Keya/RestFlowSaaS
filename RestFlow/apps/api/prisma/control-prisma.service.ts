import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

/**
 * Separate, narrowly privileged connection for trusted control-plane RPCs
 * that operate on tenant hierarchy and provider-control data without granting
 * the application role broad cross-tenant table access.
 * In production CONTROL_DATABASE_URL must use a database role with explicit,
 * minimal grants; it must not be the tenant application role or a superuser.
 */
@Injectable()
export class ControlPrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  constructor() {
    const url = process.env.CONTROL_DATABASE_URL?.trim();
    if (process.env.NODE_ENV === 'production' && !url) {
      throw new Error('CONTROL_DATABASE_URL is required in production');
    }
    if (
      process.env.NODE_ENV === 'production' &&
      url &&
      url === process.env.DATABASE_URL?.trim()
    ) {
      throw new Error('CONTROL_DATABASE_URL must use a distinct least-privilege credential from DATABASE_URL');
    }
    super({
      datasources: { db: { url: url || process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/restflow' } },
    });
  }

  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
