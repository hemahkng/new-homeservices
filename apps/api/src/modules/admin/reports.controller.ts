import { Body, Controller, Get, Param, ParseIntPipe, ParseUUIDPipe, Put, Query, StreamableFile } from '@nestjs/common';
import { ArrayMaxSize, IsArray, IsLatitude, IsLongitude, IsNumber, IsOptional, Matches, Max, Min } from 'class-validator';
import { Kinds, RequirePerm } from '../../core/decorators';
import { VendorsService } from '../vendors/vendors.service';
import { ReportsService } from './reports.service';
import { StaffService } from './staff.service';

class AreaDto {
  @IsArray() @ArrayMaxSize(300) @Matches(/^\d{6}$/, { each: true }) pincodes: string[];
  @IsLatitude() lat: number;
  @IsLongitude() lng: number;
  @IsNumber() @Min(1) @Max(60) radiusKm: number;
}
class ExpiryDto {
  /** Empty: this paper does not run out. */
  @IsOptional() @Matches(/^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/) expiresOn?: string;
}
const sheet = (data: Buffer, name: string) => new StreamableFile(data, { type: 'text/csv; charset=utf-8', disposition: `attachment; filename="${name}"` });

@Kinds('STAFF')
@Controller('staff')
export class ReportsController {
  constructor(
    private readonly reports: ReportsService,
    private readonly staff: StaffService,
    private readonly vendors: VendorsService,
  ) {}

  @RequirePerm('finance.view')
  @Get('reports/gst')
  async gst(@Query('orgId', ParseUUIDPipe) orgId: string, @Query('month') month: string) {
    const { _lines: _, ...r } = await this.reports.gst(orgId, month);
    return r;
  }

  @RequirePerm('finance.view')
  @Get('reports/gst.csv')
  async gstCsv(@Query('orgId', ParseUUIDPipe) orgId: string, @Query('month') month: string) {
    return sheet(await this.reports.gstCsv(orgId, month), `gst-${month}.csv`);
  }

  @RequirePerm('finance.view')
  @Get('reports/settlement')
  settlement(@Query('orgId', ParseUUIDPipe) orgId: string, @Query('month') month: string) {
    return this.reports.settlement(orgId, month);
  }

  @RequirePerm('finance.view')
  @Get('reports/settlement.pdf')
  async settlementPdf(@Query('orgId', ParseUUIDPipe) orgId: string, @Query('month') month: string) {
    const f = await this.reports.settlementPdf(orgId, month);
    return new StreamableFile(f.data, { type: 'application/pdf', disposition: `attachment; filename="${f.name}"` });
  }

  @RequirePerm('finance.view')
  @Get('reports/tds')
  tds(@Query('orgId', ParseUUIDPipe) orgId: string, @Query('year', ParseIntPipe) year: number) {
    return this.reports.tds(orgId, year);
  }

  @RequirePerm('finance.view')
  @Get('reports/tds.csv')
  async tdsCsv(@Query('orgId', ParseUUIDPipe) orgId: string, @Query('year', ParseIntPipe) year: number) {
    return sheet(await this.reports.tdsCsv(orgId, year), `tds-${year}.csv`);
  }

  @RequirePerm('org.manage')
  @Put('branches/:id/area')
  area(@Param('id', ParseUUIDPipe) id: string, @Body() dto: AreaDto) {
    return this.staff.setArea(id, dto);
  }

  @RequirePerm('vendor.view')
  @Get('papers')
  papers() {
    return this.vendors.papersRunningOut();
  }

  @RequirePerm('vendor.kyc.approve')
  @Put('vendor-documents/:id/expiry')
  expiry(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ExpiryDto) {
    return this.vendors.setExpiry(id, dto.expiresOn ?? null);
  }
}
