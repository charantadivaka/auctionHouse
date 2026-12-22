import {
  Controller,
  Post,
  Body,
  Get,
  Param,
  Query,
  UseGuards,
  ParseUUIDPipe,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { RatingsService } from './ratings.service';
import { CreateRatingDto } from './dto/create-rating.dto';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { User } from '../users/user.entity';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto';

@ApiTags('ratings')
@Controller('ratings')
export class RatingsController {
  constructor(private readonly ratingsService: RatingsService) {}

  @ApiBearerAuth('JWT')
  @ApiOperation({ summary: "Get current user's rating for an auction" })
  @ApiParam({ name: 'auctionId', description: 'Auction UUID' })
  @UseGuards(JwtAuthGuard)
  @Get('auction/:auctionId/mine')
  async getMyRatingForAuction(
    @Param('auctionId', ParseUUIDPipe) auctionId: string,
    @CurrentUser() user: User,
  ) {
    return this.ratingsService.getMyRatingForAuction(user.id, auctionId);
  }

  @ApiOperation({ summary: 'Get paginated ratings for a seller' })
  @ApiParam({ name: 'sellerId', description: 'Seller user UUID' })
  @Get('seller/:sellerId')
  async getSellerRatings(
    @Param('sellerId', ParseUUIDPipe) sellerId: string,
    @Query() query: PaginationQueryDto,
  ) {
    return this.ratingsService.getBySeller(sellerId, query.page ?? 1, query.limit ?? 10);
  }

  @ApiBearerAuth('JWT')
  @ApiOperation({ summary: 'Submit a seller rating for a completed auction' })
  @UseGuards(JwtAuthGuard)
  @Post()
  async createRating(@Body() createRatingDto: CreateRatingDto, @CurrentUser() user: User) {
    return this.ratingsService.create(user.id, createRatingDto);
  }
}
