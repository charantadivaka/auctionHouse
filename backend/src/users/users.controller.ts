import {
  Controller,
  Get,
  Param,
  Patch,
  Body,
  UseGuards,
  Query,
  Post,
  Delete,
  ParseUUIDPipe,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiParam, ApiResponse } from '@nestjs/swagger';
import { UsersService } from './users.service';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { User, UserRole } from './user.entity';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto';

@ApiTags('users')
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @ApiBearerAuth('JWT')
  @ApiOperation({
    summary: '[Admin] List all users',
    description: 'Paginated list of all registered users. Admin role required.',
  })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ADMIN)
  @Get()
  async findAll(@Query() query: PaginationQueryDto) {
    return this.usersService.findAll(query.page ?? 1, query.limit ?? 20);
  }

  @ApiBearerAuth('JWT')
  @ApiOperation({
    summary: 'Get dashboard stats for the current user',
    description: 'Returns summary stats: active auctions, won auctions, total bids, etc.',
  })
  @UseGuards(JwtAuthGuard)
  @Get('me/dashboard')
  async getMyDashboard(@CurrentUser() user: User) {
    return this.usersService.getDashboardStats(user.id);
  }

  @ApiBearerAuth('JWT')
  @ApiOperation({ summary: 'Update current user profile' })
  @UseGuards(JwtAuthGuard)
  @Patch('me')
  async updateProfile(@CurrentUser() user: User, @Body() dto: UpdateProfileDto) {
    const updated = await this.usersService.updateProfile(user.id, dto);
    const { password: _pw, refreshToken: _rt, resetPasswordToken: _rpt, ...rest } = updated as any;
    return rest;
  }

  @ApiOperation({ summary: 'Get a user public profile by ID' })
  @ApiParam({ name: 'id', description: 'User UUID' })
  @ApiResponse({ status: 200, description: 'Public user profile (no sensitive fields).' })
  @ApiResponse({ status: 404, description: 'User not found.' })
  @Get(':id')
  async findOne(@Param('id', ParseUUIDPipe) id: string) {
    const user = await this.usersService.findOne(id);
    return this.usersService.sanitizePublicUser(user);
  }

  @ApiOperation({ summary: "Get a user's auction history" })
  @ApiParam({ name: 'id', description: 'User UUID' })
  @Get(':id/auctions')
  async getAuctionHistory(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQueryDto,
  ) {
    return this.usersService.getAuctionHistory(id, query.page ?? 1, query.limit ?? 10);
  }

  @ApiOperation({ summary: "Get a user's followers" })
  @ApiParam({ name: 'id', description: 'User UUID' })
  @Get(':id/followers')
  async getFollowers(@Param('id', ParseUUIDPipe) id: string, @Query() query: PaginationQueryDto) {
    return this.usersService.getFollowers(id, query.page ?? 1, query.limit ?? 20);
  }

  @ApiOperation({ summary: 'Get users that a user is following' })
  @ApiParam({ name: 'id', description: 'User UUID' })
  @Get(':id/following')
  async getFollowing(@Param('id', ParseUUIDPipe) id: string, @Query() query: PaginationQueryDto) {
    return this.usersService.getFollowing(id, query.page ?? 1, query.limit ?? 20);
  }

  @ApiBearerAuth('JWT')
  @ApiOperation({ summary: 'Check if you are following a user' })
  @ApiParam({ name: 'id', description: 'Target user UUID' })
  @UseGuards(JwtAuthGuard)
  @Get(':id/is-following')
  async isFollowing(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: User) {
    return { isFollowing: await this.usersService.isFollowing(user.id, id) };
  }

  @ApiBearerAuth('JWT')
  @ApiOperation({ summary: 'Follow a user' })
  @ApiParam({ name: 'id', description: 'User UUID to follow' })
  @UseGuards(JwtAuthGuard)
  @Post(':id/follow')
  async follow(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: User) {
    return this.usersService.followUser(user.id, id);
  }

  @ApiBearerAuth('JWT')
  @ApiOperation({ summary: 'Unfollow a user' })
  @ApiParam({ name: 'id', description: 'User UUID to unfollow' })
  @UseGuards(JwtAuthGuard)
  @Delete(':id/follow')
  async unfollow(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: User) {
    return this.usersService.unfollowUser(user.id, id);
  }
}
