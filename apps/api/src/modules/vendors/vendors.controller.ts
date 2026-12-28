import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Query, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsLatitude, IsLongitude, IsNumber, IsObject, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { Kinds, NoMask, RequirePerm } from '../../core/decorators';
import { VendorJobsService } from '../orders/vendor-jobs.service';
import { MovesService } from './moves.service';
import { DOC_TYPES, DocType, VendorsService } from './vendors.service';

class RegisterDto {
  @IsString() @Length(2, 80) name: string;
  @IsUUID() orgId: string;
  @IsLatitude() baseLat: number;
  @IsLongitude() baseLng: number;
  @IsNumber() @Min(1) @Max(50) radiusKm: number;
  @IsArray() @ArrayMaxSize(100) @IsUUID('all', { each: true }) serviceIds: string[];
}
class SkillsDto {
  @IsArray() @ArrayMaxSize(100) @IsUUID('all', { each: true }) serviceIds: string[];
}
class DocumentDto {
  @IsIn(DOC_TYPES as unknown as string[]) type: DocType;
  @IsOptional() @Matches(/^\d{4}$/) aadhaarLast4?: string;
}
class PayoutDto {
  @IsIn(['UPI', 'BANK']) kind: 'UPI' | 'BANK';
  @IsString() @Length(2, 80) holder: string;
  @IsString() @MaxLength(60) account: string;
  @IsOptional() @IsString() @MaxLength(11) ifsc?: string;
}
class SubmitDto {
  @IsString() termsVersion: string;
}
class DayDto {
  @IsInt() @Min(0) @Max(6) weekday: number;
  @IsInt() @Min(0) @Max(1440) startMin: number;
  @IsInt() @Min(0) @Max(1440) endMin: number;
}
class ScheduleDto {
  @IsArray() @ArrayMaxSize(7) @ValidateNested({ each: true }) @Type(() => DayDto) days: DayDto[];
}
class LeaveDto {
  @IsDateString() @Length(10, 10) from: string;
  @IsDateString() @Length(10, 10) to: string;
  @IsOptional() @IsBoolean() giveUpJobs?: boolean;
}
class HelpDto {
  @IsOptional() @IsObject() context?: Record<string, unknown>;
}
class PhotoDto {
  @IsIn(['BEFORE', 'PROGRESS', 'AFTER']) kind: 'BEFORE' | 'PROGRESS' | 'AFTER';
  @Type(() => Number) @IsLatitude() lat: number;
  @Type(() => Number) @IsLongitude() lng: number;
  @IsDateString() takenAt: string;
}
class PointDto {
  @IsLatitude() lat: number;
  @IsLongitude() lng: number;
}
class MoveDto {
  @IsIn(['TRAVEL', 'TRANSFER']) kind: 'TRAVEL' | 'TRANSFER';
  @IsUUID() orgId: string;
  @IsLatitude() baseLat: number;
  @IsLongitude() baseLng: number;
  @IsNumber() @Min(1) @Max(50) radiusKm: number;
  @IsOptional() @IsDateString() @Length(10, 10) from?: string;
  @IsOptional() @IsInt() @Min(1) @Max(60) days?: number;
  @IsOptional() @IsBoolean() homeToo?: boolean;
}
class MoveDecisionDto {
  @IsBoolean() approve: boolean;
  @IsOptional() @IsString() @MaxLength(300) reason?: string;
}
class DecisionDto {
  @IsBoolean() approve: boolean;
  @IsOptional() @IsString() @MaxLength(300) reason?: string;
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) rejectDocumentIds?: string[];
}

const upload = () => FileInterceptor('file', { limits: { fileSize: 8 * 1024 * 1024, files: 1 } });

@Kinds('VENDOR')
@Controller('vendor')
export class VendorSelfController {
  constructor(
    private readonly vendors: VendorsService,
    private readonly moves: MovesService,
    private readonly jobs: VendorJobsService,
  ) {}

  @Get('me')
  me() {
    return this.vendors.me();
  }

  @Post('register')
  register(@Body() dto: RegisterDto) {
    return this.vendors.register(dto);
  }

  @Put('skills')
  skills(@Body() dto: SkillsDto) {
    return this.vendors.setSkills(dto.serviceIds);
  }

  @Post('documents')
  @UseInterceptors(upload())
  document(@Body() dto: DocumentDto, @UploadedFile() file?: Express.Multer.File) {
    return this.vendors.addDocument(dto.type, file?.buffer, dto.aadhaarLast4);
  }

  @Put('payout')
  payout(@Body() dto: PayoutDto) {
    return this.vendors.setPayout(dto);
  }

  @Post('submit')
  submit(@Body() dto: SubmitDto) {
    return this.vendors.submit(dto.termsVersion);
  }

  @Get('schedule')
  schedule() {
    return this.vendors.schedule();
  }

  @Put('schedule')
  setSchedule(@Body() dto: ScheduleDto) {
    return this.vendors.setSchedule(dto.days);
  }

  @Post('leaves')
  leave(@Body() dto: LeaveDto) {
    return this.vendors.addLeave(dto.from, dto.to, dto.giveUpJobs ?? false);
  }

  @Delete('leaves/:id')
  cancelLeave(@Param('id', ParseUUIDPipe) id: string) {
    return this.vendors.removeLeave(id);
  }

  @Get('earnings')
  earnings() {
    return this.vendors.earnings();
  }

  @Post('moves')
  async move(@Body() dto: MoveDto) {
    await this.moves.ask(dto);
    return this.vendors.me();
  }

  @Delete('moves/:id')
  async stopMove(@Param('id', ParseUUIDPipe) id: string) {
    await this.moves.stop(id);
    return this.vendors.me();
  }

  @Post('help')
  help(@Body() dto: HelpDto) {
    return this.vendors.askForHelp(dto.context ?? {});
  }

  @Post('jobs/:id/photos')
  @UseInterceptors(upload())
  photo(@Param('id', ParseUUIDPipe) id: string, @Body() dto: PhotoDto, @UploadedFile() file?: Express.Multer.File) {
    return this.jobs.addPhoto(id, dto, file?.buffer);
  }

  @Post('jobs/:id/stage')
  stage(@Param('id', ParseUUIDPipe) id: string) {
    return this.jobs.stageDone(id);
  }

  @Post('jobs/:id/location')
  location(@Param('id', ParseUUIDPipe) id: string, @Body() dto: PointDto) {
    return this.jobs.reportLocation(id, dto.lat, dto.lng);
  }

  @Post('jobs/:id/no-show')
  noShow(@Param('id', ParseUUIDPipe) id: string) {
    return this.jobs.noShow(id);
  }
}

@Kinds('STAFF')
@Controller('staff')
export class StaffVendorsController {
  constructor(
    private readonly vendors: VendorsService,
    private readonly moves: MovesService,
    private readonly jobs: VendorJobsService,
  ) {}

  @RequirePerm('vendor.view')
  @Get('moves')
  waitingMoves() {
    return this.moves.waiting();
  }

  @RequirePerm('vendor.kyc.approve')
  @Post('moves/:id/decision')
  decideMove(@Param('id', ParseUUIDPipe) id: string, @Body() dto: MoveDecisionDto) {
    return this.moves.decide(id, dto.approve, dto.reason);
  }

  @RequirePerm('vendor.view')
  @Get('vendors')
  list(@Query('kycStatus') kycStatus?: string) {
    return this.vendors.staffList(kycStatus);
  }

  @RequirePerm('vendor.view')
  @Get('vendors/:membershipId')
  get(@Param('membershipId', ParseUUIDPipe) id: string) {
    return this.vendors.staffView(id);
  }

  @RequirePerm('vendor.kyc.approve')
  @Post('vendors/:membershipId/decision')
  decide(@Param('membershipId', ParseUUIDPipe) id: string, @Body() dto: DecisionDto) {
    return this.vendors.decide(id, dto);
  }

  @NoMask()
  @RequirePerm('vendor.kyc.approve')
  @Get('vendor-documents/:id/file')
  async file(@Param('id', ParseUUIDPipe) id: string) {
    const f = await this.vendors.documentFile(id);
    return new StreamableFile(f.data, { type: f.mime, disposition: 'inline' });
  }

  @RequirePerm('order.view')
  @Get('orders/:id/photos')
  photos(@Param('id', ParseUUIDPipe) id: string) {
    return this.jobs.staffPhotos(id);
  }

  @NoMask()
  @RequirePerm('order.view')
  @Get('order-photos/:id/file')
  async photoFile(@Param('id', ParseUUIDPipe) id: string) {
    const f = await this.jobs.photoFile(id);
    return new StreamableFile(f.data, { type: f.mime, disposition: 'inline' });
  }
}
