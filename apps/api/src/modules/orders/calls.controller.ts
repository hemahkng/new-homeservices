import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { Kinds, Public, RequirePerm } from '../../core/decorators';
import { ConnectionsService } from '../admin/connections.service';
import { CallsService } from './calls.service';
import { ChatService } from './chat.service';

class ToDto {
  @IsIn(['CUSTOMER', 'VENDOR']) to: 'CUSTOMER' | 'VENDOR';
}
class MessageDto {
  @IsOptional() @IsString() @MaxLength(20) preset?: string;
  @IsOptional() @IsString() @MaxLength(300) text?: string;
}
class TestDto {
  @IsIn(['sms', 'push', 'call', 'payments']) what: 'sms' | 'push' | 'call' | 'payments';
  @IsOptional() @IsUUID() orgId?: string;
}

@Controller()
export class CallsController {
  constructor(private readonly calls: CallsService) {}

  @Kinds('CUSTOMER')
  @Post('orders/:id/call')
  customer(@Param('id', ParseUUIDPipe) id: string) {
    return this.calls.byParty(id, 'CUSTOMER');
  }

  @Kinds('VENDOR')
  @Post('vendor/jobs/:id/call')
  vendor(@Param('id', ParseUUIDPipe) id: string) {
    return this.calls.byParty(id, 'VENDOR');
  }

  @Kinds('STAFF')
  @RequirePerm('order.view')
  @Post('staff/orders/:id/call')
  staff(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ToDto) {
    return this.calls.byStaff(id, dto.to);
  }

  @Kinds('STAFF')
  @RequirePerm('order.view')
  @Get('staff/orders/:id/calls')
  list(@Param('id', ParseUUIDPipe) id: string) {
    return this.calls.forOrder(id);
  }

  @Kinds('STAFF')
  @RequirePerm('lead.manage')
  @Post('staff/leads/:id/call')
  lead(@Param('id', ParseUUIDPipe) id: string) {
    return this.calls.byStaffToLead(id);
  }

  @Public()
  @HttpCode(200)
  @Post('calls/webhook/:secret')
  report(@Param('secret') secret: string, @Body() body: Record<string, unknown>) {
    return this.calls.report(secret, body);
  }
}

@Controller()
export class ChatController {
  constructor(private readonly chat: ChatService) {}

  @Kinds('CUSTOMER')
  @Get('orders/:id/messages')
  customer(@Param('id', ParseUUIDPipe) id: string) {
    return this.chat.list(id, 'CUSTOMER');
  }

  @Kinds('CUSTOMER')
  @Post('orders/:id/messages')
  fromCustomer(@Param('id', ParseUUIDPipe) id: string, @Body() dto: MessageDto) {
    return this.chat.send(id, 'CUSTOMER', dto);
  }

  @Kinds('VENDOR')
  @Get('vendor/jobs/:id/messages')
  vendor(@Param('id', ParseUUIDPipe) id: string) {
    return this.chat.list(id, 'VENDOR');
  }

  @Kinds('VENDOR')
  @Post('vendor/jobs/:id/messages')
  fromVendor(@Param('id', ParseUUIDPipe) id: string, @Body() dto: MessageDto) {
    return this.chat.send(id, 'VENDOR', dto);
  }

  @Kinds('STAFF')
  @RequirePerm('order.view')
  @Get('staff/orders/:id/messages')
  staff(@Param('id', ParseUUIDPipe) id: string) {
    return this.chat.forStaff(id);
  }
}

@Kinds('STAFF')
@Controller('staff/connections')
export class ConnectionsController {
  constructor(private readonly connections: ConnectionsService) {}

  @RequirePerm('org.manage')
  @Get()
  status() {
    return this.connections.status();
  }

  @RequirePerm('org.manage')
  @Post('test')
  test(@Body() dto: TestDto) {
    return this.connections.test(dto.what, dto.orgId);
  }
}
