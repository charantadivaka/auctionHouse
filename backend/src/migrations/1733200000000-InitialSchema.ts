import { MigrationInterface, QueryRunner } from 'typeorm';

export class InitialSchema1733200000000 implements MigrationInterface {
  name = 'InitialSchema1733200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);

    await queryRunner.query(`
      DO $$ BEGIN
        CREATE TYPE "users_role_enum" AS ENUM ('user', 'admin');
      EXCEPTION WHEN duplicate_object THEN null; END $$;
    `);
    await queryRunner.query(`
      DO $$ BEGIN
        CREATE TYPE "auctions_condition_enum" AS ENUM ('new', 'like_new', 'good', 'fair', 'poor');
      EXCEPTION WHEN duplicate_object THEN null; END $$;
    `);
    await queryRunner.query(`
      DO $$ BEGIN
        CREATE TYPE "auctions_auctiontype_enum" AS ENUM ('timed', 'manual');
      EXCEPTION WHEN duplicate_object THEN null; END $$;
    `);
    await queryRunner.query(`
      DO $$ BEGIN
        CREATE TYPE "auctions_status_enum" AS ENUM ('pending', 'active', 'sold', 'cancelled');
      EXCEPTION WHEN duplicate_object THEN null; END $$;
    `);
    await queryRunner.query(`
      DO $$ BEGIN
        CREATE TYPE "auctions_paymentstatus_enum" AS ENUM ('none', 'pending', 'paid', 'failed');
      EXCEPTION WHEN duplicate_object THEN null; END $$;
    `);
    await queryRunner.query(`
      DO $$ BEGIN
        CREATE TYPE "notifications_type_enum" AS ENUM (
          'outbid', 'auction_ending', 'auction_won', 'auction_lost', 'payment_status', 'new_bid'
        );
      EXCEPTION WHEN duplicate_object THEN null; END $$;
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "users" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "name" character varying NOT NULL,
        "email" character varying NOT NULL,
        "password" character varying NOT NULL,
        "role" "users_role_enum" NOT NULL DEFAULT 'user',
        "isEmailVerified" boolean NOT NULL DEFAULT true,
        "isActive" boolean NOT NULL DEFAULT true,
        "avatarUrl" character varying,
        "bio" text,
        "location" character varying,
        "phone" character varying,
        "resetPasswordToken" character varying,
        "resetPasswordExpires" TIMESTAMP WITH TIME ZONE,
        "emailVerificationToken" character varying,
        "emailVerificationExpires" TIMESTAMP WITH TIME ZONE,
        "refreshToken" character varying,
        "followersCount" integer NOT NULL DEFAULT 0,
        "followingCount" integer NOT NULL DEFAULT 0,
        "sellerRating" numeric(3,2) NOT NULL DEFAULT 0,
        "totalRatingsCount" integer NOT NULL DEFAULT 0,
        "totalSales" integer NOT NULL DEFAULT 0,
        "totalPurchases" integer NOT NULL DEFAULT 0,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "UQ_users_email" UNIQUE ("email"),
        CONSTRAINT "PK_users" PRIMARY KEY ("id")
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "categories" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "name" character varying NOT NULL,
        "slug" character varying NOT NULL,
        "description" text,
        "iconUrl" character varying,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "UQ_categories_name" UNIQUE ("name"),
        CONSTRAINT "UQ_categories_slug" UNIQUE ("slug"),
        CONSTRAINT "PK_categories" PRIMARY KEY ("id")
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "auctions" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "title" character varying NOT NULL,
        "description" text NOT NULL,
        "images" text NOT NULL DEFAULT '[]',
        "categoryId" uuid,
        "condition" "auctions_condition_enum" NOT NULL DEFAULT 'good',
        "startingPrice" numeric(10,2) NOT NULL,
        "currentPrice" numeric(10,2) NOT NULL,
        "minBidIncrement" numeric(10,2) NOT NULL DEFAULT 1,
        "reservePrice" numeric(10,2),
        "isReserveMet" boolean NOT NULL DEFAULT false,
        "videoUrl" character varying,
        "auctionType" "auctions_auctiontype_enum" NOT NULL DEFAULT 'timed',
        "status" "auctions_status_enum" NOT NULL DEFAULT 'active',
        "paymentStatus" "auctions_paymentstatus_enum" NOT NULL DEFAULT 'none',
        "startTime" TIMESTAMP WITH TIME ZONE NOT NULL,
        "endTime" TIMESTAMP WITH TIME ZONE NOT NULL,
        "creatorId" uuid,
        "winnerId" character varying,
        "viewCount" integer NOT NULL DEFAULT 0,
        "watcherCount" integer NOT NULL DEFAULT 0,
        "location" character varying,
        "shippingInfo" text,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_auctions" PRIMARY KEY ("id"),
        CONSTRAINT "FK_auctions_category" FOREIGN KEY ("categoryId") REFERENCES "categories"("id") ON DELETE SET NULL,
        CONSTRAINT "FK_auctions_creator" FOREIGN KEY ("creatorId") REFERENCES "users"("id") ON DELETE NO ACTION
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_auctions_status_endTime" ON "auctions" ("status", "endTime")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_auction_created_at" ON "auctions" ("createdAt")`,
    );

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "bids" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "amount" numeric(10,2) NOT NULL,
        "bidderId" uuid,
        "auctionId" uuid,
        "isWinningBid" boolean NOT NULL DEFAULT false,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_bids" PRIMARY KEY ("id"),
        CONSTRAINT "FK_bids_bidder" FOREIGN KEY ("bidderId") REFERENCES "users"("id") ON DELETE NO ACTION,
        CONSTRAINT "FK_bids_auction" FOREIGN KEY ("auctionId") REFERENCES "auctions"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_bids_auction_amount" ON "bids" ("auctionId", "amount")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_bids_auction_createdAt" ON "bids" ("auctionId", "createdAt")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_bids_bidder_createdAt" ON "bids" ("bidderId", "createdAt")`,
    );

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "follows" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "followerId" uuid,
        "followingId" uuid,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "UQ_follows_pair" UNIQUE ("followerId", "followingId"),
        CONSTRAINT "PK_follows" PRIMARY KEY ("id"),
        CONSTRAINT "FK_follows_follower" FOREIGN KEY ("followerId") REFERENCES "users"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_follows_following" FOREIGN KEY ("followingId") REFERENCES "users"("id") ON DELETE CASCADE
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "watchlist_items" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "userId" uuid,
        "auctionId" uuid,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "UQ_watchlist_pair" UNIQUE ("userId", "auctionId"),
        CONSTRAINT "PK_watchlist_items" PRIMARY KEY ("id"),
        CONSTRAINT "FK_watchlist_user" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_watchlist_auction" FOREIGN KEY ("auctionId") REFERENCES "auctions"("id") ON DELETE CASCADE
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "ratings" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "reviewerId" uuid,
        "sellerId" uuid,
        "auctionId" uuid,
        "stars" integer NOT NULL,
        "comment" text,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "CHK_ratings_stars" CHECK ("stars" >= 1 AND "stars" <= 5),
        CONSTRAINT "UQ_ratings_reviewer_auction" UNIQUE ("reviewerId", "auctionId"),
        CONSTRAINT "PK_ratings" PRIMARY KEY ("id"),
        CONSTRAINT "FK_ratings_reviewer" FOREIGN KEY ("reviewerId") REFERENCES "users"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_ratings_seller" FOREIGN KEY ("sellerId") REFERENCES "users"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_ratings_auction" FOREIGN KEY ("auctionId") REFERENCES "auctions"("id") ON DELETE CASCADE
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "notifications" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "userId" uuid,
        "type" "notifications_type_enum" NOT NULL,
        "message" character varying NOT NULL,
        "relatedAuctionId" character varying,
        "isRead" boolean NOT NULL DEFAULT false,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_notifications" PRIMARY KEY ("id"),
        CONSTRAINT "FK_notifications_user" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_notifications_user_isRead" ON "notifications" ("userId", "isRead")`,
    );

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "chat_messages" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "auctionId" uuid,
        "senderId" uuid,
        "content" text NOT NULL,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_chat_messages" PRIMARY KEY ("id"),
        CONSTRAINT "FK_chat_auction" FOREIGN KEY ("auctionId") REFERENCES "auctions"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_chat_sender" FOREIGN KEY ("senderId") REFERENCES "users"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_chat_auction_createdAt" ON "chat_messages" ("auctionId", "createdAt")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "chat_messages"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "notifications"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "ratings"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "watchlist_items"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "follows"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "bids"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "auctions"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "categories"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "users"`);
  }
}
