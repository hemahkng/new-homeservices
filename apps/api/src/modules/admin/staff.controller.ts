import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsLatitude, IsLongitude, IsNumber, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min } from 'class-validator';
import { ROLE_KEYS, RoleKey, SUPPORTED_LANGS } from '@hs/shared';
import { Kinds, NoMask, RequirePerm } from '../../core/decorators';
import { OverrideService } from '../orders/override.service';
import { StaffService } from './staff.service';

class PlaceQuery {
  @Type(() => Number) @IsLatitude() lat: number;
  @Type(() => Number) @IsLongitude() lng: number;
  @IsOptional() @Matches(/^\d{6}$/) pincode?: string;
  @IsOptional() @Matches(/^[0-9a-f-]{36}(,[0-9a-f-]{36})*$/i) serviceIds?: string;
  /** variantId:qty, so that long work and several trades are planned right. */
  @IsOptional() @Matches(/^[0-9a-f-]{36}:\d{1,2}(,[0-9a-f-]{36}:\d{1,2}){0,29}$/i) items?: string;
}
class StaffSlotsQuery extends PlaceQuery {
  @Matches(/^\d{4}-\d{2}-\d{2}$/) date: string;
}
class StaffVendorsQuery extends PlaceQuery {
  @IsDateString() slotStart: string;
}
class ReasonDto {
  @IsString() @Length(3, 300) reason: string;
}
class PriceDto {
  @IsUUID() orgId: string;
  @IsInt() @Min(0) pricePaise: number;
  @IsBoolean() active: boolean;
}
class BranchDto {
  @Matches(/^[A-Z]{3,5}$/) code: string;
  @IsString() @Length(2, 60) name: string;
  @IsString() @Length(1, 60) localName: string;
  @IsIn(['FRANCHISE', 'HQ_OWNED']) type: 'FRANCHISE' | 'HQ_OWNED';
  @IsIn(SUPPORTED_LANGS as unknown as string[]) lang: string;
  @IsIn(['COMMISSION_SHARE', 'GMV_SHARE']) shareModel: 'COMMISSION_SHARE' | 'GMV_SHARE';
  @IsNumber() @Min(0) @Max(100) sharePct: number;
  @IsArray() @ArrayMaxSize(300) @Matches(/^\d{6}$/, { each: true }) pincodes: string[];
  @IsLatitude() lat: number;
  @IsLongitude() lng: number;
  @IsNumber() @Min(1) @Max(60) radiusKm: number;
}
class PaymentAccountDto {
  @Matches(/^rzp_(test|live)_\w+$/) keyId: string;
  @IsString() @Length(8, 200) keySecret: string;
  @IsString() @Length(8, 200) webhookSecret: string;
}
class BillDto {
  @IsString() @Length(2, 120) legalName: string;
  @IsString() @Length(5, 300) address: string;
  @IsOptional() @Matches(/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/) gstin?: string;
}
class AddStaffDto {
  @IsString() @Length(2, 80) name: string;
  @IsString() @MaxLength(16) mobile: string;
  @IsIn(ROLE_KEYS as unknown as string[]) roleKey: RoleKey;
  @IsOptional() @IsUUID() orgId?: string;
}

@Kinds('STAFF')
@Controller('staff')
export class StaffPanelController {
  constructor(
    private readonly staff: StaffService,
    private readonly overrides: OverrideService,
  ) {}

  @Get('me')
  me() {
    return this.staff.me();
  }

  @RequirePerm('order.view')
  @Get('dashboard')
  dashboard() {
    return this.staff.dashboard();
  }

  @RequirePerm('order.create')
  @Get('slots')
  slots(@Query() q: StaffSlotsQuery) {
    return this.staff.slots(q);
  }

  @RequirePerm('order.create')
  @Get('available-vendors')
  vendorsFor(@Query() q: StaffVendorsQuery) {
    return this.staff.vendorsFor(q);
  }

  @NoMask()
  @RequirePerm('pii.view')
  @Post('leads/:id/reveal')
  revealLead(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto) {
    return this.staff.revealLead(id, dto.reason);
  }

  @RequirePerm('order.view')
  @Get('order-overrides')
  overridesList(@Query('status') status?: string, @Query('orderId') orderId?: string) {
    return this.overrides.list(status, orderId);
  }

  @RequirePerm('catalog.price.local', 'catalog.manage')
  @Get('prices')
  prices(@Query('orgId', ParseUUIDPipe) orgId: string) {
    return this.staff.prices(orgId);
  }

  @RequirePerm('catalog.price.local', 'catalog.manage')
  @Put('prices/:variantId')
  setPrice(@Param('variantId', ParseUUIDPipe) id: string, @Body() dto: PriceDto) {
    return this.staff.setPrice(id, dto);
  }

  @RequirePerm('feature.edit', 'feature.edit.allowed')
  @Get('features')
  features(@Query('orgId', ParseUUIDPipe) orgId: string) {
    return this.staff.featureList(orgId);
  }

  @RequirePerm('finance.view')
  @Get('finance/vendors')
  vendorBalances(@Query('orgId', ParseUUIDPipe) orgId: string) {
    return this.staff.vendorBalances(orgId);
  }

  @RequirePerm('org.manage', 'org.status')
  @Get('branches')
  branches() {
    return this.staff.branches();
  }

  @RequirePerm('org.manage')
  @Post('branches')
  createBranch(@Body() dto: BranchDto) {
    return this.staff.createBranch(dto);
  }

  @RequirePerm('org.manage')
  @Put('branches/:id/payment-account')
  paymentAccount(@Param('id', ParseUUIDPipe) id: string, @Body() dto: PaymentAccountDto) {
    return this.staff.setPaymentAccount(id, dto);
  }

  @RequirePerm('org.manage')
  @Put('branches/:id/bill')
  billDetails(@Param('id', ParseUUIDPipe) id: string, @Body() dto: BillDto) {
    return this.staff.setBillDetails(id, dto);
  }

  @RequirePerm('staff.manage')
  @Get('users')
  users(@Query('orgId') orgId?: string) {
    return this.staff.staffUsers(orgId || undefined);
  }

  @RequirePerm('staff.manage')
  @Post('users')
  addUser(@Body() dto: AddStaffDto) {
    return this.staff.addStaff({ ...dto, orgId: dto.orgId ?? null });
  }

  @RequirePerm('staff.manage')
  @Delete('users/:roleId')
  removeUser(@Param('roleId', ParseUUIDPipe) id: string) {
    return this.staff.removeStaff(id);
  }

  @RequirePerm('audit.view')
  @Get('activity')
  activity(@Query('action') action?: string) {
    return this.staff.activity(action || undefined);
  }
}
