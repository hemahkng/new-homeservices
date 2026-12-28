import { Body, Controller, Get, Param, ParseIntPipe, ParseUUIDPipe, Post, Query, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Max, MaxLength, Min } from 'class-validator';
import { COMPLAINT_KINDS, ComplaintKind } from '@hs/shared';
import { ClaimsService } from './claims.service';
import { PaymentsService } from './payments.service';
import { Kinds, NoMask, RequirePerm } from '../../core/decorators';
import { ClaimDecisionDto, DayQuery, MoveDto, PayLinkDto, RevisitDto } from './dto';
import { AftercareService } from './aftercare.service';
import { InvoicesService } from './invoices.service';
import { OrdersService } from './orders.service';

class RateDto {
  @IsInt() @Min(1) @Max(5) stars: number;
  @IsOptional() @IsArray() @ArrayMaxSize(4) @IsString({ each: true }) tags?: string[];
  @IsOptional() @IsString() @MaxLength(500) comment?: string;
}
class ComplaintDto {
  @IsIn(COMPLAINT_KINDS as unknown as string[]) kind: ComplaintKind;
  @IsOptional() @IsString() @MaxLength(1000) text?: string;
}
class StaffComplaintDto extends ComplaintDto {
  @IsUUID() orderId: string;
}
class TextDto {
  @IsString() @Length(3, 1000) text: string;
}
class ActiveDto {
  @IsBoolean() active: boolean;
  @IsString() @Length(3, 300) reason: string;
}
class WaiveDto {
  @IsString() @Length(3, 300) reason: string;
}

@Kinds('CUSTOMER', 'STAFF')
@Controller('invoices')
export class InvoicesController {
  constructor(private readonly invoices: InvoicesService) {}

  @NoMask()
  @Get(':id/file')
  async file(@Param('id', ParseUUIDPipe) id: string) {
    const f = await this.invoices.pdf(id);
    return new StreamableFile(f.data, { type: 'application/pdf', disposition: `inline; filename="${f.name}"` });
  }
}

@Kinds('CUSTOMER')
@Controller()
export class CustomerAftercareController {
  constructor(private readonly aftercare: AftercareService) {}

  @Post('orders/:id/rating')
  rate(@Param('id', ParseUUIDPipe) id: string, @Body() dto: RateDto) {
    return this.aftercare.rate(id, dto);
  }

  @Post('orders/:id/complaints')
  complain(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ComplaintDto) {
    return this.aftercare.complain(id, dto);
  }

  @Post('complaints/:id/photos')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 8 * 1024 * 1024, files: 1 } }))
  photo(@Param('id', ParseUUIDPipe) id: string, @UploadedFile() file?: Express.Multer.File) {
    return this.aftercare.addPhoto(id, file?.buffer);
  }
}

@Kinds('STAFF')
@Controller('staff')
export class StaffAftercareController {
  constructor(
    private readonly aftercare: AftercareService,
    private readonly orders: OrdersService,
    private readonly claims: ClaimsService,
    private readonly payments: PaymentsService,
  ) {}

  @RequirePerm('complaint.manage')
  @Get('complaints')
  list(@Query('status') status?: string) {
    return this.aftercare.list(status);
  }

  @RequirePerm('complaint.manage')
  @Post('complaints')
  open(@Body() dto: StaffComplaintDto) {
    return this.aftercare.openByStaff(dto);
  }

  @RequirePerm('complaint.manage')
  @Post('complaints/:id/notes')
  note(@Param('id', ParseUUIDPipe) id: string, @Body() dto: TextDto) {
    return this.aftercare.note(id, dto.text);
  }

  @RequirePerm('complaint.manage')
  @Post('complaints/:id/resolve')
  resolve(@Param('id', ParseUUIDPipe) id: string, @Body() dto: TextDto) {
    return this.aftercare.resolve(id, dto.text);
  }

  @NoMask()
  @RequirePerm('complaint.manage')
  @Get('complaints/:id/photos/:n')
  async photo(@Param('id', ParseUUIDPipe) id: string, @Param('n', ParseIntPipe) n: number) {
    const f = await this.aftercare.photo(id, n);
    return new StreamableFile(f.data, { type: f.mime, disposition: 'inline' });
  }

  @RequirePerm('vendor.view')
  @Get('vendors/:membershipId/record')
  record(@Param('membershipId', ParseUUIDPipe) id: string) {
    return this.aftercare.vendorRecord(id);
  }

  @RequirePerm('vendor.kyc.approve')
  @Post('vendors/:membershipId/active')
  active(@Param('membershipId', ParseUUIDPipe) id: string, @Body() dto: ActiveDto) {
    return this.aftercare.setVendorActive(id, dto.active, dto.reason);
  }

  @RequirePerm('complaint.manage')
  @Post('orders/:id/revisit')
  revisit(@Param('id', ParseUUIDPipe) id: string, @Body() dto: RevisitDto) {
    return this.orders.revisit(id, dto);
  }

  @RequirePerm('order.create')
  @Get('orders/:id/slots')
  times(@Param('id', ParseUUIDPipe) id: string, @Query() q: DayQuery) {
    return this.orders.slotsFor(id, q.date);
  }

  @RequirePerm('order.create')
  @Post('orders/:id/reschedule')
  move(@Param('id', ParseUUIDPipe) id: string, @Body() dto: MoveDto) {
    return this.orders.reschedule(id, dto.slotStart);
  }

  @RequirePerm('order.create')
  @Post('orders/:id/paid-to-vendor')
  claim(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ClaimDecisionDto) {
    return this.claims.byStaff(id, dto.yes, dto.reason);
  }

  /** For a customer without the app: the link, also sent by SMS when `send` is set. */
  @RequirePerm('order.create')
  @Post('orders/:id/pay-link')
  payLink(@Param('id', ParseUUIDPipe) id: string, @Body() dto: PayLinkDto) {
    return this.payments.staffLink(id, dto.send === true);
  }

  @RequirePerm('order.override')
  @Post('orders/:id/fee/waive')
  waive(@Param('id', ParseUUIDPipe) id: string, @Body() dto: WaiveDto) {
    return this.orders.waiveFee(id, dto.reason);
  }
}
