import { Body, Controller, Get, Param, Patch, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { TeamService } from './team.service';

interface AuthUser { id: string; tenant_id?: string }

@ApiTags('org-team')
@ApiBearerAuth()
@Controller()
@UseGuards(RolesGuard)
export class TeamController {
  constructor(private readonly team: TeamService) {}

  @Get('tenants/current/members')
  @ApiOperation({ summary: 'List tenant members' })
  list(@CurrentUser() u: AuthUser) {
    return this.team.listMembers(u.id, u.tenant_id ?? '');
  }

  @Post('tenants/current/invites')
  invite(
    @CurrentUser() u: AuthUser,
    @Body() body: { email: string; role: string; shopIds?: string[]; legacyShopIds?: string[] },
  ) {
    return this.team.invite(u.id, u.tenant_id ?? '', body);
  }

  @Patch('memberships/:id')
  patch(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() body: { role?: string; isActive?: boolean },
  ) {
    return this.team.patchMembership(u.id, u.tenant_id ?? '', id, body);
  }

  @Put('memberships/:id/shops')
  putShops(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() body: { shopIds: string[] },
  ) {
    return this.team.putShops(u.id, u.tenant_id ?? '', id, body);
  }
}
