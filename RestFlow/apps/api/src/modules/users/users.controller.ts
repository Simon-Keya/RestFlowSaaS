import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Patch,
  Query,
  UseGuards,
  UsePipes,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import {
  ChangeRoleSchema,
  type ChangeRoleDto,
} from './dto/change-role.dto';
import { UsersService } from './users.service';

interface AuthUser {
  id: string;
  email?: string;
  role: string;
  shop_id?: string;
  tenant_id?: string;
  membership_id?: string;
}

@ApiTags('users')
@ApiBearerAuth()
@Controller('users')
@UseGuards(RolesGuard)
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get('me')
  @ApiOperation({ summary: 'Get current authenticated user profile' })
  async getCurrentUser(@CurrentUser() user: AuthUser) {
    const userData = await this.usersService.findById(user.id);
    if (!userData) throw new NotFoundException('User not found');
    return userData;
  }

  @Get()
  @Roles('ADMIN')
  @ApiOperation({ summary: 'List users (ADMIN / MANAGER)' })
  @ApiQuery({ name: 'shopId', required: false })
  @ApiQuery({ name: 'role', required: false })
  @ApiQuery({ name: 'search', required: false })
  async listUsers(
    @CurrentUser() actor: AuthUser,
    @Query('shopId') shopId?: string,
    @Query('role') role?: string,
    @Query('search') search?: string,
  ) {
    if (!actor.shop_id || !actor.tenant_id) {
      throw new ForbiddenException('Active tenant and shop context required');
    }
    // ShopScopeGuard has already validated any requested shop hint against
    // membership_shops and replaced actor.shop_id with the selected branch.
    return this.usersService.findAll({
      shopId: actor.shop_id,
      tenantId: actor.tenant_id,
      role,
      search,
      take: 200,
    });
  }

  @Get(':id')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Get user by ID' })
  async getUserById(@Param('id') id: string, @CurrentUser() actor: AuthUser) {
    if (!actor.tenant_id) throw new ForbiddenException('Active tenant context required');
    const userData = await this.usersService.findByIdInTenant(id, actor.tenant_id);
    if (!userData) throw new NotFoundException('User not found');
    return userData;
  }

  @Patch(':id/role')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Change user role (permission matrix enforced)' })
  @UsePipes(new ZodValidationPipe(ChangeRoleSchema))
  async changeRole(
    @Param('id') id: string,
    @Body() dto: ChangeRoleDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.usersService.changeRole(id, dto.role, {
      id: actor.id,
      email: actor.email,
      role: actor.role,
      shop_id: actor.shop_id ?? '',
      tenant_id: actor.tenant_id ?? '',
    });
  }
}
