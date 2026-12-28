import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsLatitude, IsLongitude, IsOptional, IsString, Length, MaxLength } from 'class-validator';
import { LocationsService } from './locations.service';
import { MapsService } from './maps.service';
import { Kinds, NoMask, Public } from '../../core/decorators';

class ServiceabilityQuery {
  @Type(() => Number) @IsLatitude() lat: number;
  @Type(() => Number) @IsLongitude() lng: number;
  @IsOptional() @IsString() @Length(6, 6) pincode?: string;
}

class AddressDto {
  @IsOptional() @IsString() @MaxLength(30) label?: string;
  @IsString() @MaxLength(200) line1: string;
  @IsOptional() @IsString() @MaxLength(200) line2?: string;
  @IsOptional() @IsString() @MaxLength(120) landmark?: string;
  @IsString() @MaxLength(80) area: string;
  @IsString() @MaxLength(80) city: string;
  @IsString() @Length(6, 6) pincode: string;
  @Type(() => Number) @IsLatitude() lat: number;
  @Type(() => Number) @IsLongitude() lng: number;
}

class FindDto {
  @IsString() @MaxLength(200) line1: string;
  @IsString() @MaxLength(80) area: string;
  @IsString() @MaxLength(80) city: string;
  @IsString() @Length(6, 6) pincode: string;
}

class PlaceDto {
  @IsLatitude() lat: number;
  @IsLongitude() lng: number;
}

class RouteDto {
  @IsLatitude() fromLat: number;
  @IsLongitude() fromLng: number;
  @IsLatitude() toLat: number;
  @IsLongitude() toLng: number;
}

@Controller()
export class LocationsController {
  constructor(
    private readonly locations: LocationsService,
    private readonly maps: MapsService,
  ) {}

  /** Which org serves this location? "Not served" shows "coming soon" in the app. */
  @Public()
  @Get('serviceability')
  serviceability(@Query() q: ServiceabilityQuery) {
    return this.locations.resolve(q.lat, q.lng, q.pincode);
  }

  @Public()
  @Get('areas')
  areas(@Query('lang') lang?: string) {
    return this.locations.areas(lang ?? 'ta');
  }

  @NoMask()
  @Kinds('CUSTOMER')
  @Get('addresses')
  list() {
    return this.locations.listAddresses();
  }

  @NoMask()
  @Kinds('CUSTOMER')
  @Post('addresses')
  add(@Body() dto: AddressDto) {
    return this.locations.addAddress(dto as any);
  }

  /** Corrects a saved address or its pin. Bookings already made keep the address they were made with. */
  @NoMask()
  @Kinds('CUSTOMER')
  @Put('addresses/:id')
  change(@Param('id', ParseUUIDPipe) id: string, @Body() dto: AddressDto) {
    return this.locations.changeAddress(id, dto);
  }

  // POST, so that addresses and positions stay out of web server logs
  @NoMask()
  @Kinds('CUSTOMER')
  @Post('maps/find')
  async find(@Body() dto: FindDto) {
    return { found: await this.maps.find(dto) };
  }

  @NoMask()
  @Kinds('CUSTOMER')
  @Post('maps/place')
  async place(@Body() dto: PlaceDto) {
    return { place: await this.maps.place(dto) };
  }

  @NoMask()
  @Kinds('CUSTOMER', 'VENDOR')
  @Post('maps/route')
  async route(@Body() d: RouteDto) {
    return { route: await this.maps.route({ lat: d.fromLat, lng: d.fromLng }, { lat: d.toLat, lng: d.toLng }) };
  }
}
