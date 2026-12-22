import { Controller, Get, Param, Patch, Query, UseGuards, ParseUUIDPipe } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { AdminService } from './admin.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { UserRole } from '../users/user.entity';
import { AdminUsersQueryDto } from './dto/admin-users-query.dto';

@ApiTags('admin')
@ApiBearerAuth('JWT')
@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @ApiOperation({ summary: 'Get platform-wide admin statistics' })
  @Get('stats')
  async getStats() {
    return this.adminService.getStats();
  }

  @ApiOperation({ summary: 'List users with pagination and search (admin)' })
  @Get('users')
  async getAllUsers(@Query() query: AdminUsersQueryDto) {
    return this.adminService.getAllUsers(query.page ?? 1, query.limit ?? 20, query.search);
  }

  @ApiOperation({ summary: 'Ban or unban a user account (admin)' })
  @ApiParam({ name: 'id', description: 'User UUID' })
  @Patch('users/:id/toggle-status')
  async toggleUserStatus(@Param('id', ParseUUIDPipe) id: string) {
    return this.adminService.toggleUserStatus(id);
  }

  @ApiOperation({ summary: 'Cancel an active or pending auction (admin)' })
  @ApiParam({ name: 'id', description: 'Auction UUID' })
  @Patch('auctions/:id/cancel')
  async cancelAuction(@Param('id', ParseUUIDPipe) id: string) {
    await this.adminService.cancelAuction(id);
    return { success: true };
  }
}
