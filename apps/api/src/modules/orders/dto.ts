import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  MinLength,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsLatitude,
  IsLongitude,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { FEATURES, SUPPORTED_LANGS } from '@hs/shared';

export class CartItemDto {
  @IsUUID() variantId: string;
  @IsInt() @Min(1) @Max(50) qty: number;
}

export class QuoteDto {
  @IsUUID() addressId: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => CartItemDto) items: CartItemDto[];
  /** With a time the answer also says how many vendors, how many days and what is paid when. */
  @IsOptional() @IsDateString() slotStart?: string;
  @IsOptional() @IsString() @MaxLength(20) couponCode?: string;
}

export class PhotoLeadDto {
  @IsLatitude() lat: number;
  @IsLongitude() lng: number;
  @IsOptional() @IsString() @MaxLength(500) text?: string;
  @IsOptional() @IsBoolean() voiceMode?: boolean;
}

export class CouponDto {
  @IsOptional() @IsUUID() orgId?: string;
  @Matches(/^[A-Za-z0-9]{4,15}$/) code: string;
  @IsIn(['PERCENT', 'FLAT']) kind: 'PERCENT' | 'FLAT';
  @IsInt() @Min(1) @Max(10000000) value: number;
  @IsOptional() @IsInt() @Min(100) maxPaise?: number;
  @IsInt() @Min(0) minOrderPaise: number;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) from: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) to: string;
  @IsOptional() @IsInt() @Min(1) totalUses?: number;
  @IsInt() @Min(1) @Max(100) usesPerCustomer: number;
  @IsBoolean() firstOrderOnly: boolean;
}

export class ActiveDto {
  @IsBoolean() active: boolean;
}

export class TestPayDto {
  @IsOptional() @IsBoolean() group?: boolean;
}

export class RevisitDto {
  @IsDateString() slotStart: string;
  @IsBoolean() sameVendor: boolean;
  @IsInt() @Min(0) @Max(1000000) payPaise: number;
}

export class DayQuery {
  @Matches(/^\d{4}-\d{2}-\d{2}$/) date: string;
}

export class MoveDto {
  @IsDateString() slotStart: string;
}

export class SlotsQuery {
  @IsUUID() addressId: string;
  @IsOptional() @IsString() serviceIds?: string; // comma separated
  @IsOptional() @IsString() @MaxLength(1300) items?: string; // variantId:qty, comma separated
  @Matches(/^\d{4}-\d{2}-\d{2}$/) date: string;
}

export class CheckoutDto {
  @IsUUID() quoteId: string;
  @IsUUID() addressId: string;
  @IsDateString() slotStart: string;
  @IsIn(['ONLINE_PREPAID', 'PAY_AFTER']) paymentMode: 'ONLINE_PREPAID' | 'PAY_AFTER';
}

export class CancelDto {
  @IsOptional() @IsString() @MaxLength(200) reason?: string;
  /** The fee the customer saw before saying yes. */
  @IsOptional() @IsInt() @Min(0) feePaise?: number;
  /** Staff: the customer asked for it, so the usual fee applies. */
  @IsOptional() @IsBoolean() byCustomer?: boolean;
}

export class DecideDto {
  @IsBoolean() approve: boolean;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
}

export class LocationDto {
  @Type(() => Number) @IsLatitude() lat: number;
  @Type(() => Number) @IsLongitude() lng: number;
}

export class StartJobDto {
  @IsString() @Length(4, 4) otp: string;
}

export class ExtraItemDto {
  @IsUUID() variantId: string;
  @IsInt() @Min(1) @Max(50) qty: number;
}

export class YesNoDto {
  @IsBoolean() yes: boolean;
}

export class ClaimDecisionDto {
  @IsBoolean() yes: boolean;
  @IsString() @MinLength(3) @MaxLength(300) reason: string;
}

export class PayLinkDto {
  @IsOptional() @IsBoolean() send?: boolean;
}

export class CollectDto {
  @IsInt() @Min(1) amountPaise: number;
  @IsIn(['CASH', 'UPI_TO_VENDOR']) method: 'CASH' | 'UPI_TO_VENDOR';
}

export class OnlineDto {
  @IsBoolean() online: boolean;
}

export class AssignDto {
  @IsUUID() membershipId: string;
  @IsOptional() @IsString() @MaxLength(200) note?: string;
}

export class OverrideChangeDto {
  @IsIn(['SET_PRICE', 'SET_QTY', 'REMOVE_ITEM', 'ORDER_DISCOUNT', 'SET_COMMISSION']) action: string;
  @IsOptional() @IsUUID() itemId?: string;
  @IsOptional() @IsInt() @Min(0) unitPricePaise?: number;
  @IsOptional() @IsInt() @Min(1) qty?: number;
  @IsOptional() @IsInt() @Min(0) discountPaise?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(100) commissionPct?: number;
}

export class OverrideDto {
  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => OverrideChangeDto) changes: OverrideChangeDto[];
  @IsIn(['PRICE_CORRECTION', 'GOODWILL', 'EXTRA_WORK_AGREED', 'DISPUTE_SETTLEMENT', 'FEE_WAIVER', 'OTHER']) reasonCode: string;
  @IsString() @Length(3, 500) note: string;
  @IsIn(['ORG', 'VENDOR', 'SHARED']) fundedBy: 'ORG' | 'VENDOR' | 'SHARED';
}

export class CallMeBackDto {
  @IsString() mobile: string;
  @IsOptional() @IsString() @MaxLength(80) name?: string;
  @IsOptional() @IsIn(SUPPORTED_LANGS as unknown as string[]) lang?: string;
  @Type(() => Number) @IsLatitude() lat: number;
  @Type(() => Number) @IsLongitude() lng: number;
  @IsOptional() @IsObject() context?: Record<string, unknown>;
}

export class LeadDto {
  @IsUUID() orgId: string;
  @IsString() mobile: string;
  @IsOptional() @IsString() @MaxLength(80) name?: string;
  @IsOptional() @IsIn(SUPPORTED_LANGS as unknown as string[]) lang?: string;
  @IsIn(['PHONE', 'MISSED_CALL', 'WHATSAPP', 'WALK_IN']) source: string;
  @IsOptional() @IsObject() context?: Record<string, unknown>;
}

export class LeadPatchDto {
  @IsOptional() @IsIn(['NEW', 'CONTACTED', 'FOLLOW_UP', 'LOST']) status?: string;
  @IsOptional() @IsDateString() followUpAt?: string;
  @IsOptional() @IsString() @MaxLength(80) name?: string;
}

export class AddressInputDto {
  @IsString() @MaxLength(200) line1: string;
  @IsOptional() @IsString() @MaxLength(200) line2?: string;
  @IsOptional() @IsString() @MaxLength(120) landmark?: string;
  @IsString() @MaxLength(80) area: string;
  @IsString() @MaxLength(80) city: string;
  @IsString() @Length(6, 6) pincode: string;
  @IsLatitude() lat: number;
  @IsLongitude() lng: number;
}

export class ConvertLeadDto {
  @IsOptional() @IsString() @MaxLength(80) name?: string;
  @ValidateNested() @Type(() => AddressInputDto) address: AddressInputDto;
  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => CartItemDto) items: CartItemDto[];
  @IsDateString() slotStart: string;
  @IsOptional() @IsUUID() membershipId?: string;
  @IsOptional() @IsString() @MaxLength(20) couponCode?: string;
}

export class OrgStatusDto {
  @IsIn(['LIVE', 'WARNED', 'PAUSED', 'SUSPENDED', 'CLOSED']) status: 'LIVE' | 'WARNED' | 'PAUSED' | 'SUSPENDED' | 'CLOSED';
  @IsString() @Length(3, 500) reason: string;
}

export class FeatureDto {
  @IsUUID() orgId: string;
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsObject() config?: Record<string, unknown>;
}
export const FEATURE_KEYS = Object.values(FEATURES) as string[];

export class RevealDto {
  @IsUUID() userId: string;
  @IsIn(['mobile', 'email']) field: 'mobile' | 'email';
  @IsUUID() orgId: string;
  @IsString() @Length(3, 300) reason: string;
}

export class VerifyPaymentDto {
  @Matches(/^pay_\w{6,40}$/) paymentId: string;
  @Matches(/^order_\w{6,40}$/) gatewayOrderId: string;
  @Matches(/^[0-9a-f]{64}$/) signature: string;
}
