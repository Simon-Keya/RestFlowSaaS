import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { MeService } from './me.service';

interface AuthUser {
  id: string;
  email?: string;
  role: string;
}

@ApiTags('me')
@ApiBearerAuth()
@Controller('me')
@UseGuards(RolesGuard)
export class MeController {
  constructor(private readonly meService: MeService) {}

  @Get('context')
  @ApiOperation({
    summary: 'S0: membership + shop grants for shop switcher and post-login routing',
  })
  async context(@CurrentUser() user: AuthUser) {
    return this.meService.getContext(user.id);
  }
}
