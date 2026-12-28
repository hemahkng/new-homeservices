import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsNumber, IsObject, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { Kinds, NoMask, RequirePerm } from '../../core/decorators';
import { badRequest } from '../../core/errors';
import { CatalogAdminService, Level } from './catalog-admin.service';
import { MoneyService } from './money.service';

class TransferDto {
  @IsUUID() id: string;
  @IsUUID() orgId: string;
  @IsIn(['VENDOR', 'CUSTOMER', 'HQ']) party: 'VENDOR' | 'CUSTOMER' | 'HQ';
  @IsIn(['OUT', 'IN']) direction: 'OUT' | 'IN';
  @IsOptional() @IsUUID() membershipId?: string;
  @IsOptional() @IsUUID() orderId?: string;
  @IsInt() @Min(1) @Max(2_000_000_000) amountPaise: number;
  @IsIn(['UPI', 'BANK', 'CASH']) method: 'UPI' | 'BANK' | 'CASH';
  @IsOptional() @Matches(/^\s*[A-Za-z0-9/-]{4,40}\s*$/) reference?: string;
  @Matches(/^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/) paidOn: string;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
}
class RefundDto {
  @IsUUID() id: string;
  @IsUUID() orgId: string;
  @IsUUID() orderId: string;
  @IsInt() @Min(100) @Max(2_000_000_000) amountPaise: number;
}
class DecideDto {
  @IsBoolean() approve: boolean;
  @IsOptional() @IsString() @MaxLength(300) reason?: string;
}
class WhyDto {
  @IsString() @Length(3, 300) reason: string;
}
class AgreementDto {
  @IsIn(['COMMISSION_SHARE', 'GMV_SHARE']) shareModel: 'COMMISSION_SHARE' | 'GMV_SHARE';
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(100) sharePct: number;
  @IsInt() @Min(1) @Max(90) dueDays: number;
}
class VariantDto {
  @IsInt() @Min(100) @Max(100_000_000) basePricePaise: number;
  @IsInt() @Min(100) @Max(100_000_000) minPricePaise: number;
  @IsInt() @Min(100) @Max(100_000_000) maxPricePaise: number;
  @IsInt() @Min(5) @Max(600) durationMin: number;
  @IsInt() @Min(0) @Max(730) warrantyDays: number;
  @IsIn([0, 5, 12, 18, 28, 40]) gstRate: number;
}
class NodeDto {
  @IsOptional() @IsUUID() parentId?: string;
  @IsObject() names: Record<string, string>;
  @IsOptional() @IsString() @MaxLength(1000) keywords?: string;
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @ValidateNested() @Type(() => VariantDto) variant?: VariantDto;
}
class RuleDto {
  @IsOptional() @IsUUID() orgId?: string;
  @IsIn(['DEFAULT', 'CATEGORY', 'SUBCATEGORY', 'SERVICE', 'VARIANT']) scopeType: 'DEFAULT' | 'CATEGORY' | 'SUBCATEGORY' | 'SERVICE' | 'VARIANT';
  @IsOptional() @IsUUID() scopeId?: string;
  @IsIn(['PERCENT', 'FLAT']) type: 'PERCENT' | 'FLAT';
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(10_000_000) value: number;
}
const level = (v: string): Level => {
  if (!['category', 'subcategory', 'service', 'variant'].includes(v)) throw badRequest('VALIDATION', 'Unknown level');
  return v as Level;
};

@Kinds('STAFF')
@Controller('staff/finance')
export class MoneyController {
  constructor(private readonly money: MoneyService) {}

  @RequirePerm('finance.view')
  @Get('settlement')
  settlement(@Query('orgId', ParseUUIDPipe) orgId: string) {
    return this.money.settlement(orgId);
  }

  @RequirePerm('finance.view')
  @Get('orders-due')
  ordersDue(@Query('orgId', ParseUUIDPipe) orgId: string) {
    return this.money.ordersDue(orgId);
  }

  @RequirePerm('finance.view')
  @Get('transfers')
  list(@Query('orgId') orgId?: string, @Query('status') status?: string) {
    if (orgId && !/^[0-9a-f-]{36}$/i.test(orgId)) throw badRequest('VALIDATION', 'Unknown branch');
    return this.money.list(orgId || null, status || undefined);
  }

  @RequirePerm('finance.manage')
  @Post('transfers')
  record(@Body() dto: TransferDto) {
    return this.money.record(dto);
  }

  @RequirePerm('finance.manage')
  @Post('refunds')
  refund(@Body() dto: RefundDto) {
    return this.money.refund(dto);
  }

  @RequirePerm('finance.manage')
  @Post('refunds/:id/retry')
  retryRefund(@Param('id', ParseUUIDPipe) id: string) {
    return this.money.retryRefund(id);
  }

  @RequirePerm('finance.settle')
  @Post('transfers/:id/decision')
  decide(@Param('id', ParseUUIDPipe) id: string, @Body() dto: DecideDto) {
    return this.money.decide(id, dto.approve, dto.reason);
  }

  @RequirePerm('finance.manage')
  @Post('transfers/:id/reverse')
  reverse(@Param('id', ParseUUIDPipe) id: string, @Body() dto: WhyDto) {
    return this.money.reverse(id, dto.reason);
  }

  @NoMask()
  @RequirePerm('pii.view')
  @Post('payout-account/:membershipId')
  payoutAccount(@Param('membershipId', ParseUUIDPipe) id: string) {
    return this.money.payoutAccount(id);
  }

  @RequirePerm('org.manage')
  @Put('agreement/:orgId')
  agreement(@Param('orgId', ParseUUIDPipe) orgId: string, @Body() dto: AgreementDto) {
    return this.money.setAgreement(orgId, dto);
  }
}

@Kinds('STAFF')
@Controller('staff')
export class CatalogAdminController {
  constructor(private readonly catalog: CatalogAdminService) {}

  @RequirePerm('catalog.manage')
  @Get('catalog')
  tree() {
    return this.catalog.tree();
  }

  @RequirePerm('catalog.manage')
  @Post('catalog/:level')
  create(@Param('level') l: string, @Body() dto: NodeDto) {
    return this.catalog.create(level(l), dto.parentId, dto);
  }

  @RequirePerm('catalog.manage')
  @Put('catalog/:level/:id')
  update(@Param('level') l: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: NodeDto) {
    return this.catalog.update(level(l), id, dto);
  }

  @RequirePerm('catalog.manage')
  @Get('commission')
  rules() {
    return this.catalog.rules();
  }

  @RequirePerm('catalog.manage')
  @Put('commission')
  setRule(@Body() dto: RuleDto) {
    return this.catalog.setRule({ ...dto, orgId: dto.orgId ?? null, scopeId: dto.scopeId ?? null });
  }

  @RequirePerm('catalog.manage')
  @Delete('commission/:id')
  removeRule(@Param('id', ParseUUIDPipe) id: string) {
    return this.catalog.removeRule(id);
  }
}
