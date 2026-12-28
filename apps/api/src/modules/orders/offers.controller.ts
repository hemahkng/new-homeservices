import { Body, Controller, Get, Param, ParseIntPipe, ParseUUIDPipe, Post, Query, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Kinds, NoMask, RequirePerm } from '../../core/decorators';
import { CouponsService } from './coupons.service';
import { ActiveDto, CouponDto, PhotoLeadDto } from './dto';
import { LeadsService } from './leads.service';

@Kinds('CUSTOMER')
@Controller('photo-requests')
export class PhotoRequestsController {
  constructor(private readonly leads: LeadsService) {}

  @Post()
  create(@Body() dto: PhotoLeadDto) {
    return this.leads.fromPhotos(dto);
  }

  @Post(':id/photos')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 8 * 1024 * 1024, files: 1 } }))
  photo(@Param('id', ParseUUIDPipe) id: string, @UploadedFile() file?: Express.Multer.File) {
    return this.leads.addPhoto(id, file?.buffer);
  }
}

@Kinds('STAFF')
@Controller('staff')
export class OffersController {
  constructor(
    private readonly coupons: CouponsService,
    private readonly leads: LeadsService,
  ) {}

  @NoMask()
  @RequirePerm('lead.manage')
  @Get('leads/:id/photos/:n')
  async leadPhoto(@Param('id', ParseUUIDPipe) id: string, @Param('n', ParseIntPipe) n: number) {
    const f = await this.leads.photo(id, n);
    return new StreamableFile(f.data, { type: f.mime, disposition: 'inline' });
  }

  @RequirePerm('catalog.price.local', 'catalog.manage')
  @Get('coupons')
  list(@Query('orgId') orgId?: string) {
    return this.coupons.list(orgId || undefined);
  }

  @RequirePerm('catalog.price.local', 'catalog.manage')
  @Post('coupons')
  create(@Body() dto: CouponDto) {
    return this.coupons.create({ ...dto, orgId: dto.orgId ?? null });
  }

  @RequirePerm('catalog.price.local', 'catalog.manage')
  @Post('coupons/:id/active')
  active(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ActiveDto) {
    return this.coupons.setActive(id, dto.active);
  }
}
