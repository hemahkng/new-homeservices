import { Body, Controller, Get, Headers, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, StreamableFile } from '@nestjs/common';
import { Request } from 'express';
import { FeatureKey } from '@hs/shared';
import { Kinds, NoMask, Public, RequirePerm } from '../../core/decorators';
import { RequestContext } from '../../core/request-context';
import { FeaturesService } from '../../core/features.service';
import { badRequest } from '../../core/errors';
import { OrdersService } from './orders.service';
import { AssignmentService } from './assignment.service';
import { VendorJobsService } from './vendor-jobs.service';
import { OverrideService, OverrideChange, OverrideRequest } from './override.service';
import { LeadsService } from './leads.service';
import { ClaimsService } from './claims.service';
import { PaymentsService } from './payments.service';
import { AdminService } from '../admin/admin.service';
import { RevisitDto, TestPayDto, VerifyPaymentDto, YesNoDto, DayQuery, MoveDto,
  AssignDto,
  CallMeBackDto,
  CancelDto,
  CheckoutDto,
  CollectDto,
  ConvertLeadDto,
  DecideDto,
  ExtraItemDto,
  FEATURE_KEYS,
  FeatureDto,
  LeadDto,
  LeadPatchDto,
  LocationDto,
  OnlineDto,
  OrgStatusDto,
  OverrideDto,
  QuoteDto,
  RevealDto,
  SlotsQuery,
  StartJobDto,
} from './dto';

/* ───────────────────────── Customer ───────────────────────── */

@Kinds('CUSTOMER')
@Controller()
export class CustomerOrdersController {
  constructor(
    private readonly orders: OrdersService,
    private readonly payments: PaymentsService,
    private readonly claims: ClaimsService,
  ) {}

  @Post('quotes')
  quote(@Body() dto: QuoteDto) {
    return this.orders.quote(dto.addressId, dto.items, dto.slotStart, dto.couponCode);
  }

  @Get('slots')
  slots(@Query() q: SlotsQuery) {
    return this.orders.slots(q.addressId, q, q.date);
  }

  @NoMask()
  @Post('orders')
  checkout(@Body() dto: CheckoutDto) {
    return this.orders.checkout(dto);
  }

  @Get('orders')
  list() {
    return this.orders.myOrders();
  }

  @NoMask()
  @Get('orders/:id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.orders.myOrder(id);
  }

  @NoMask()
  @Get('orders/:id/vendor-photo')
  async vendorPhoto(@Param('id', ParseUUIDPipe) id: string) {
    const f = await this.orders.vendorPhoto(id);
    return new StreamableFile(f.data, { type: f.mime, disposition: 'inline' });
  }

  @NoMask()
  @Get('orders/:id/photos/:photoId/file')
  async photo(@Param('id', ParseUUIDPipe) id: string, @Param('photoId', ParseUUIDPipe) photoId: string) {
    const f = await this.orders.myPhoto(id, photoId);
    return new StreamableFile(f.data, { type: f.mime, disposition: 'inline' });
  }

  @Post('orders/:id/pay')
  pay(@Param('id', ParseUUIDPipe) id: string) {
    return this.payments.pay(id);
  }

  @Post('orders/:id/pay/verify')
  verify(@Param('id', ParseUUIDPipe) id: string, @Body() dto: VerifyPaymentDto) {
    return this.payments.verify(id, dto);
  }

  @Post('orders/:id/test-pay')
  testPay(@Param('id', ParseUUIDPipe) id: string, @Body() dto: TestPayDto) {
    return this.payments.testPay(id, dto.group === true);
  }

  @Get('orders/:id/slots')
  times(@Param('id', ParseUUIDPipe) id: string, @Query() q: DayQuery) {
    return this.orders.slotsFor(id, q.date);
  }

  @NoMask()
  @Post('orders/:id/reschedule')
  move(@Param('id', ParseUUIDPipe) id: string, @Body() dto: MoveDto) {
    return this.orders.reschedule(id, dto.slotStart);
  }

  /** The vendor says the customer paid them: is that so? */
  @NoMask()
  @Post('orders/:id/paid-to-vendor')
  paidToVendor(@Param('id', ParseUUIDPipe) id: string, @Body() dto: YesNoDto) {
    return this.claims.byCustomer(id, dto.yes);
  }

  @NoMask()
  @Post('orders/:id/cancel')
  cancel(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelDto) {
    return this.orders.cancelByCustomer(id, dto.reason, dto.feePaise);
  }

  @NoMask()
  @Post('orders/:id/extra-items/:itemId/decision')
  decideExtra(@Param('id', ParseUUIDPipe) id: string, @Param('itemId', ParseUUIDPipe) itemId: string, @Body() dto: DecideDto) {
    return this.orders.decideExtra(id, itemId, dto.approve);
  }
}

/* ───────────────────────── Vendor ───────────────────────── */

@Kinds('VENDOR')
@Controller('vendor')
export class VendorController {
  constructor(
    private readonly jobs: VendorJobsService,
    private readonly assignment: AssignmentService,
    private readonly payments: PaymentsService,
  ) {}

  @Put('online')
  online(@Body() dto: OnlineDto) {
    return this.jobs.setOnline(dto.online);
  }

  @Get('offers')
  offers() {
    return this.jobs.offers();
  }

  @Post('offers/:id/accept')
  accept(@Param('id', ParseUUIDPipe) id: string) {
    return this.assignment.accept(id);
  }

  @Post('offers/:id/reject')
  async reject(@Param('id', ParseUUIDPipe) id: string) {
    await this.assignment.reject(id);
    return { ok: true };
  }

  @Get('jobs')
  list(@Query('status') status?: string) {
    return this.jobs.jobs(status);
  }

  @Get('jobs/:id')
  job(@Param('id', ParseUUIDPipe) id: string) {
    return this.jobs.job(id);
  }

  @Post('jobs/:id/on-the-way')
  onTheWay(@Param('id', ParseUUIDPipe) id: string) {
    return this.jobs.onTheWay(id);
  }

  @Post('jobs/:id/arrived')
  arrived(@Param('id', ParseUUIDPipe) id: string, @Body() dto: LocationDto) {
    return this.jobs.arrived(id, dto.lat, dto.lng);
  }

  @Post('jobs/:id/start')
  start(@Param('id', ParseUUIDPipe) id: string, @Body() dto: StartJobDto) {
    return this.jobs.start(id, dto.otp);
  }

  @Post('jobs/:id/extra-items')
  extra(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ExtraItemDto) {
    return this.jobs.addExtra(id, dto.variantId, dto.qty);
  }

  @Post('jobs/:id/complete')
  complete(@Param('id', ParseUUIDPipe) id: string) {
    return this.jobs.complete(id);
  }

  @Post('jobs/:id/collect')
  collect(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CollectDto) {
    return this.jobs.collect(id, dto.amountPaise, dto.method);
  }

  /** Shown as a QR code: the customer pays the branch online on their own phone, without logging in. */
  @Post('jobs/:id/pay-link')
  async payLink(@Param('id', ParseUUIDPipe) id: string) {
    await this.jobs.job(id);
    return this.payments.link(id);
  }
}

/* ───────────────────────── Staff (HQ, org admin, finance, executive) ───────────────────────── */

@Kinds('STAFF')
@Controller('staff')
export class StaffController {
  constructor(
    private readonly orders: OrdersService,
    private readonly assignment: AssignmentService,
    private readonly overrides: OverrideService,
    private readonly leads: LeadsService,
    private readonly admin: AdminService,
    private readonly features: FeaturesService,
  ) {}

  @Get('orgs')
  orgs() {
    return this.admin.orgsList();
  }

  @RequirePerm('order.view')
  @Get('orders')
  list(@Query('status') status?: string, @Query('q') q?: string, @Query('day') day?: string) {
    return this.orders.staffList(status, q, day);
  }

  @RequirePerm('order.view')
  @Get('orders/:id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.orders.staffView(id);
  }

  @RequirePerm('order.assign')
  @Get('orders/:id/candidates')
  candidates(@Param('id', ParseUUIDPipe) id: string) {
    return this.leads.candidates(id);
  }

  @RequirePerm('order.assign')
  @Post('orders/:id/assign')
  async assign(@Param('id', ParseUUIDPipe) id: string, @Body() dto: AssignDto) {
    await this.assignment.manualAssign(id, dto.membershipId, dto.note);
    return this.orders.staffView(id);
  }

  @RequirePerm('order.cancel')
  @Post('orders/:id/cancel')
  cancel(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelDto) {
    return this.orders.cancel(id, { kind: 'STAFF', id: RequestContext.current().userId! }, dto.reason, dto.byCustomer === true);
  }

  @RequirePerm('order.override', 'order.override.request')
  @Post('orders/:id/overrides')
  override(@Param('id', ParseUUIDPipe) id: string, @Body() dto: OverrideDto) {
    return this.overrides.request(id, { ...dto, changes: dto.changes as OverrideChange[] } as OverrideRequest);
  }

  @RequirePerm('order.override.approve')
  @Post('order-overrides/:id/decision')
  decide(@Param('id', ParseUUIDPipe) id: string, @Body() dto: DecideDto) {
    return this.overrides.decide(id, dto.approve, dto.note);
  }

  @RequirePerm('lead.manage')
  @Get('leads')
  leadsList(@Query('status') status?: string) {
    return this.leads.list(status);
  }

  @RequirePerm('lead.manage')
  @Post('leads')
  leadCreate(@Body() dto: LeadDto) {
    return this.leads.create(dto);
  }

  @RequirePerm('lead.manage')
  @Patch('leads/:id')
  leadPatch(@Param('id', ParseUUIDPipe) id: string, @Body() dto: LeadPatchDto) {
    return this.leads.update(id, dto);
  }

  @RequirePerm('order.create')
  @Post('leads/:id/convert')
  convert(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ConvertLeadDto) {
    return this.leads.convert(id, dto);
  }

  @Put('orgs/:id/status')
  orgStatus(@Param('id', ParseUUIDPipe) id: string, @Body() dto: OrgStatusDto) {
    return this.admin.setOrgStatus(id, dto.status, dto.reason);
  }

  @Put('features/:key')
  feature(@Param('key') key: string, @Body() dto: FeatureDto) {
    if (!FEATURE_KEYS.includes(key)) throw badRequest('UNKNOWN_FEATURE', `Unknown feature ${key}`);
    return this.features.setForOrg(key as FeatureKey, dto.orgId, { enabled: dto.enabled, config: dto.config });
  }

  @NoMask()
  @RequirePerm('pii.view')
  @Post('pii/reveal')
  reveal(@Body() dto: RevealDto) {
    return this.admin.revealPii(dto);
  }

  @RequirePerm('finance.view')
  @Get('finance/balances')
  balances(@Query('orgId', ParseUUIDPipe) orgId: string) {
    return this.admin.balances(orgId);
  }
}

/* ───────────────────────── Public: call-back leads, payment webhooks, app config ───────────────────────── */

@Public()
@Controller()
export class PublicController {
  constructor(
    private readonly leads: LeadsService,
    private readonly payments: PaymentsService,
    private readonly features: FeaturesService,
  ) {}

  /** "Talk to us" → "Call me back". */
  @Post('leads/call-me-back')
  callMeBack(@Body() dto: CallMeBackDto) {
    return this.leads.callMeBack(dto);
  }

  @Get('pay/:token')
  payPage(@Param('token') token: string) {
    return this.payments.linkInfo(token);
  }

  @Post('pay/:token')
  payStart(@Param('token') token: string) {
    return this.payments.linkPay(token);
  }

  @Post('pay/:token/verify')
  payVerify(@Param('token') token: string, @Body() dto: VerifyPaymentDto) {
    return this.payments.linkVerify(token, dto);
  }

  @Post('pay/:token/test-pay')
  payTest(@Param('token') token: string) {
    return this.payments.linkTestPay(token);
  }

  @Post('payments/webhook/:orgCode')
  webhook(@Param('orgCode') orgCode: string, @Req() req: Request & { rawBody?: Buffer }, @Headers('x-razorpay-signature') sig?: string) {
    return this.payments.webhook(orgCode, req.rawBody ?? Buffer.from(JSON.stringify(req.body)), sig);
  }

  /** Read by the apps at start: which features are on for this org, their public settings, languages. */
  @Get('config')
  async config(@Query('orgId', ParseUUIDPipe) orgId: string) {
    const keys = ['CART_SPLIT', 'COUPONS', 'MULTI_DAY', 'NO_SHOW', 'CANCEL_FEE', 'CASH_PAYMENT', 'CALLS', 'CHAT', 'TRAVEL_MODE'] as FeatureKey[];
    const entries = await Promise.all(keys.map(async (k) => [k, await this.features.get(k, orgId)] as const));
    const features = Object.fromEntries(entries.map(([k, f]) => [k, { enabled: f.enabled, config: f.config }]));
    return { orgId, features, minAppVersion: process.env.MIN_APP_VERSION ?? '1.0.0' };
  }
}
