import { Body, Controller, Get, Headers, HttpCode, HttpStatus, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { BillingService } from './billing.service';
import { Public } from '../../common/decorators/public.decorator';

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

  @Public()
  @Post('webhooks/stripe')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Verified Stripe billing webhook' })
  stripeWebhook(
    @Req() req: Request,
    @Headers('stripe-signature') signature: string,
  ) {
    const rawBody = (req as Request & { rawBody?: Buffer }).rawBody || req.body;
    if (!Buffer.isBuffer(rawBody) && typeof rawBody !== 'string') {
      throw new Error('Stripe webhook requires the raw request body');
    }
    return this.billing.handleStripeWebhook(rawBody, signature);
  }
}
