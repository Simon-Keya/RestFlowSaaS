import { Module } from '@nestjs/common';
import { OrgController } from './org.controller';
import { OrgService } from './org.service';
import { TeamController } from './team.controller';
import { TeamService } from './team.service';
import { PrismaModule } from '../../../prisma/prisma.module';

@Module({
  imports: [PrismaModule],
  controllers: [OrgController, TeamController],
  providers: [OrgService, TeamService],
  exports: [OrgService, TeamService],
})
export class OrgModule {}
