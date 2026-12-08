import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { BillingService } from './billing.service';

interface AuthUser { id: string; tenant_id: string }

@ApiTags('billing')
@ApiBearerAuth()
@Controller('tenants/current/billing')
@UseGuards(RolesGuard)
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  @Get()
  @ApiOperation({ summary: 'Subscription summary' })
  get(@CurrentUser() u: AuthUser) {
    return this.billing.getSubscription(u.id, u.tenant_id);
  }

  @Post('portal-session')
  portal(@CurrentUser() u: AuthUser, @Body() body: { returnUrl?: string }) {
    return this.billing.createPortalSession(u.id, u.tenant_id, body.returnUrl || '');
  }

}
