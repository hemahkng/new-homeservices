import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { SUPPORTED_LANGS } from '@hs/shared';
import { CatalogService } from './catalog.service';
import { Public } from '../../core/decorators';

class CatalogQuery {
  @IsUUID() orgId: string;
  @IsOptional() @IsIn(SUPPORTED_LANGS as unknown as string[]) lang?: string;
}

/** Public catalog: browsing never needs login. */
@Public()
@Controller('catalog')
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  /** Everything the app needs to browse and search, in one call. */
  @Get('tree')
  tree(@Query() q: CatalogQuery) {
    return this.catalog.tree(q.orgId, q.lang ?? 'ta');
  }

  @Get('categories')
  categories(@Query() q: CatalogQuery) {
    return this.catalog.categories(q.orgId, q.lang ?? 'ta');
  }

  @Get('categories/:id/subcategories')
  subcategories(@Param('id', ParseUUIDPipe) id: string, @Query() q: CatalogQuery) {
    return this.catalog.subcategories(id, q.orgId, q.lang ?? 'ta');
  }

  @Get('subcategories/:id/services')
  services(@Param('id', ParseUUIDPipe) id: string, @Query() q: CatalogQuery) {
    return this.catalog.services(id, q.orgId, q.lang ?? 'ta');
  }

  @Get('services/:id')
  service(@Param('id', ParseUUIDPipe) id: string, @Query() q: CatalogQuery) {
    return this.catalog.service(id, q.orgId, q.lang ?? 'ta');
  }
}
