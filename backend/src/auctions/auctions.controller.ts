import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Patch,
  Delete,
  Headers,
  HttpCode,
  HttpStatus,
  UseGuards,
  Query,
  ParseUUIDPipe,
  Req,
  Res,
} from '@nestjs/common';
import { Request, Response } from 'express';
import {
  ApiTags,
  ApiBearerAuth,
  ApiHeader,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
} from '@nestjs/swagger';
import { AuctionsService } from './auctions.service';
import { CreateAuctionDto } from './dto/create-auction.dto';
import { UpdateAuctionDto } from './dto/update-auction.dto';
import { QueryAuctionDto } from './dto/query-auction.dto';
import { PlaceBidDto } from './dto/place-bid.dto';
import { PlaceProxyBidDto } from './dto/place-proxy-bid.dto';
import { Auction, AuctionStatus } from './auction.entity';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { User } from '../users/user.entity';
import { LimitQueryDto } from '../common/dto/pagination-query.dto';
import { OptionalJwtAuthGuard } from '../common/guards/optional-jwt-auth.guard';
import { AuctionsGateway } from './auctions.gateway';

@ApiTags('auctions')
@Controller('auctions')
export class AuctionsController {
  constructor(
    private readonly auctionsService: AuctionsService,
    private readonly auctionsGateway: AuctionsGateway,
  ) {}

  @ApiBearerAuth('JWT')
  @ApiOperation({
    summary: 'Create a new auction',
    description: 'Creates an auction listing. The authenticated user becomes the seller.',
  })
  @ApiResponse({ status: 201, description: 'Auction created successfully.' })
  @ApiResponse({ status: 400, description: 'Invalid input (e.g. end time in the past).' })
  @UseGuards(JwtAuthGuard)
  @Post()
  async create(
    @Body() createAuctionDto: CreateAuctionDto,
    @CurrentUser() user: User,
  ): Promise<Auction> {
    return this.auctionsService.create(createAuctionDto, user.id);
  }

  @ApiOperation({
    summary: 'List all auctions',
    description: 'Returns a paginated, filterable list of auctions.',
  })
  @ApiResponse({ status: 200, description: 'Paginated auction list.' })
  @Get()
  async findAll(@Query() query: QueryAuctionDto) {
    return this.auctionsService.findAll(query);
  }

  @ApiBearerAuth('JWT')
  @ApiOperation({
    summary: "Get current user's auctions",
    description: 'Returns the auctions created by the currently authenticated user.',
  })
  @ApiQuery({ name: 'limit', required: false, example: 4 })
  @UseGuards(JwtAuthGuard)
  @Get('mine')
  async findMine(@CurrentUser() user: User, @Query() query: LimitQueryDto) {
    return this.auctionsService.findMine(user.id, query.limit ?? 4);
  }

  @ApiOperation({ summary: 'Get a single auction by ID' })
  @ApiParam({
    name: 'id',
    description: 'Auction UUID',
    example: '3fa85f64-5717-4562-b3fc-2c963f66afa6',
  })
  @ApiResponse({ status: 200, description: 'Auction found.' })
  @ApiResponse({ status: 404, description: 'Auction not found.' })
  @UseGuards(OptionalJwtAuthGuard)
  @Get(':id')
  async findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: User | null,
    @Req() req: Request,
  ): Promise<Auction> {
    return this.auctionsService.findOne(id, user?.id, req.ip);
  }

  @ApiBearerAuth('JWT')
  @ApiOperation({
    summary: 'Place a bid on an active auction',
    description: 'Places a bid via REST. Emits real-time WebSocket event to all room participants.',
  })
  @ApiParam({ name: 'id', description: 'Auction UUID' })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'Optional client-generated key (1-128 chars) to safely retry bid placement.',
  })
  @ApiResponse({ status: 201, description: 'Bid placed successfully (or replayed safely).' })
  @ApiResponse({ status: 400, description: 'Invalid bid amount or auction not active.' })
  @ApiResponse({ status: 409, description: 'Idempotency-Key reused with a different payload.' })
  @UseGuards(JwtAuthGuard)
  @Post(':id/bid')
  async placeBid(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PlaceBidDto,
    @CurrentUser() user: User,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { auction: updatedAuction, replayed } = await this.auctionsService.placeBidWithMeta(
      id,
      user.id,
      dto.amount,
      { idempotencyKey },
    );
    if (replayed) {
      res.setHeader('Idempotency-Replayed', 'true');
    } else if (this.auctionsGateway?.server) {
      this.auctionsGateway.server.to(`auction-${id}`).emit('bidPlaced', updatedAuction);
    }
    return updatedAuction;
  }

  @ApiBearerAuth('JWT')
  @ApiOperation({
    summary: 'Get the authenticated user’s own proxy max bid for an auction',
    description: 'Never exposes other bidders’ secret max bid amounts.',
  })
  @ApiParam({ name: 'id', description: 'Auction UUID' })
  @UseGuards(JwtAuthGuard)
  @Get(':id/proxy-bid/mine')
  async getMyProxyBid(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: User) {
    return this.auctionsService.getMyProxyBid(id, user.id);
  }

  @ApiBearerAuth('JWT')
  @ApiOperation({
    summary: 'Place or raise a secret proxy/auto-bid on an active auction',
    description:
      'Automatically bids by minimum increment against competing bids without revealing maxAmount.',
  })
  @ApiParam({ name: 'id', description: 'Auction UUID' })
  @ApiResponse({ status: 201, description: 'Proxy bid saved and resolved.' })
  @UseGuards(JwtAuthGuard)
  @Post(':id/proxy-bid')
  async placeProxyBid(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PlaceProxyBidDto,
    @CurrentUser() user: User,
  ) {
    const result = await this.auctionsService.placeProxyBid(id, user.id, dto.maxAmount);
    if (result.bidPlaced && this.auctionsGateway?.server) {
      this.auctionsGateway.server.to(`auction-${id}`).emit('bidPlaced', result.auction);
    }
    return result;
  }

  @ApiBearerAuth('JWT')
  @ApiOperation({
    summary: 'Update an auction',
    description: 'Only the auction creator can update. Cannot update active/ended auctions.',
  })
  @ApiParam({ name: 'id', description: 'Auction UUID' })
  @UseGuards(JwtAuthGuard)
  @Patch(':id')
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() updateDto: UpdateAuctionDto,
    @CurrentUser() user: User,
  ): Promise<Auction> {
    const updated = await this.auctionsService.update(id, updateDto, user.id);
    if (
      (updated.status === AuctionStatus.SOLD || updated.status === AuctionStatus.CANCELLED) &&
      this.auctionsGateway?.server
    ) {
      this.auctionsGateway.server.to(`auction-${id}`).emit('auctionEnded', updated);
    }
    return updated;
  }

  @ApiBearerAuth('JWT')
  @ApiOperation({
    summary: 'Delete an auction',
    description: 'Auction creator or admin can delete. Cannot delete active auctions with bids.',
  })
  @ApiParam({ name: 'id', description: 'Auction UUID' })
  @UseGuards(JwtAuthGuard)
  @Delete(':id')
  async remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: User): Promise<void> {
    await this.auctionsService.remove(id, user.id, user.role);
    if (this.auctionsGateway?.server) {
      this.auctionsGateway.server
        .to(`auction-${id}`)
        .emit('auctionEnded', { id, status: AuctionStatus.CANCELLED });
    }
  }

  @ApiBearerAuth('JWT')
  @ApiOperation({
    summary: 'Manually end an auction early',
    description: 'Seller can end their own auction before the scheduled end time.',
  })
  @ApiParam({ name: 'id', description: 'Auction UUID' })
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  @Post(':id/end')
  async manualEnd(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: User) {
    const endedAuction = await this.auctionsService.manualEndAuction(id, user.id);
    if (endedAuction && this.auctionsGateway?.server) {
      this.auctionsGateway.server.to(`auction-${id}`).emit('auctionEnded', endedAuction);
    }
    return endedAuction;
  }

  @ApiBearerAuth('JWT')
  @ApiOperation({
    summary: 'Instantly purchase an active auction at its Buy-It-Now price',
    description: 'Serialized under the auction row lock; closes the auction immediately.',
  })
  @ApiParam({ name: 'id', description: 'Auction UUID' })
  @ApiResponse({ status: 200, description: 'Auction purchased and marked as sold.' })
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  @Post(':id/buy-now')
  async buyNow(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: User) {
    const soldAuction = await this.auctionsService.buyNow(id, user.id);
    if (this.auctionsGateway?.server) {
      this.auctionsGateway.server.to(`auction-${id}`).emit('auctionEnded', soldAuction);
    }
    return soldAuction;
  }

  @ApiBearerAuth('JWT')
  @ApiOperation({
    summary: 'Mark auction as paid',
    description: 'Auction winner confirms payment. Updates payment status.',
  })
  @ApiParam({ name: 'id', description: 'Auction UUID' })
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  @Post(':id/pay')
  async markAsPaid(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: User) {
    const updatedAuction = await this.auctionsService.markAsPaid(id, user.id);
    if (this.auctionsGateway?.server) {
      this.auctionsGateway.server.to(`auction-${id}`).emit('paymentUpdated', updatedAuction);
    }
    return updatedAuction;
  }
}
