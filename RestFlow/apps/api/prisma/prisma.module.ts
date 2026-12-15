// apps/api/prisma/prisma.module.ts
import { Module } from '@nestjs/common';
import { PrismaService } from './prisma.service';
import { ControlPrismaService } from './control-prisma.service';

@Module({
  providers: [PrismaService, ControlPrismaService],
  exports: [PrismaService, ControlPrismaService],
})
export class PrismaModule {}
