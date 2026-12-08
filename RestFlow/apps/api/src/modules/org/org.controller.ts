import { Body, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { OrgService } from './org.service';

interface AuthUser { id: string; role: string; tenant_id?: string }

@ApiTags('org')
@ApiBearerAuth()
@Controller('tenants/current')
@UseGuards(RolesGuard)
export class OrgController {
  constructor(private readonly org: OrgService) {}

  @Get()
  @ApiOperation({ summary: 'Current tenant profile' })
  getTenant(@CurrentUser() u: AuthUser) {
    return this.org.getCurrentTenant(u.id, u.tenant_id ?? '');
  }

  @Patch()
  @ApiOperation({ summary: 'Update current tenant (OWNER/ADMIN)' })
  patchTenant(@CurrentUser() u: AuthUser, @Body() body: { name?: string }) {
    return this.org.updateCurrentTenant(u.id, u.tenant_id ?? '', body);
  }

  @Get('shops')
  listShops(@CurrentUser() u: AuthUser) {
    return this.org.listShops(u.id, u.tenant_id ?? '');
  }

  @Post('shops')
  createShop(@CurrentUser() u: AuthUser, @Body() body: { name: string; code?: string }) {
    return this.org.createShop(u.id, u.tenant_id ?? '', body);
  }

  @Patch('shops/:shopId')
  updateShop(
    @CurrentUser() u: AuthUser,
    @Param('shopId') shopId: string,
    @Body() body: { name?: string; isActive?: boolean },
  ) {
    return this.org.updateShop(u.id, u.tenant_id ?? '', shopId, body);
  }
}
