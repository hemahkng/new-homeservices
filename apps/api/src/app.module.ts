import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { CoreModule } from './core/core.module';
import { AuthGuard } from './core/auth.guard';
import { MaskingInterceptor } from './core/masking.interceptor';
import { AllExceptionsFilter } from './core/errors';
import { AuthService } from './modules/auth/auth.service';
import { AuthController } from './modules/auth/auth.controller';
import { LocationsService } from './modules/locations/locations.service';
import { MapsService } from './modules/locations/maps.service';
import { LocationsController } from './modules/locations/locations.controller';
import { CatalogService } from './modules/catalog/catalog.service';
import { CatalogController } from './modules/catalog/catalog.controller';
import { PricingService } from './modules/pricing/pricing.service';
import { LedgerService } from './modules/ledger/ledger.service';
import { OrderStateService } from './modules/orders/order-state.service';
import { EarningsService } from './modules/orders/earnings.service';
import { AssignmentService } from './modules/orders/assignment.service';
import { OrdersService } from './modules/orders/orders.service';
import { ClaimsService } from './modules/orders/claims.service';
import { UpkeepService } from './modules/orders/upkeep.service';
import { PaymentsGateway } from './modules/orders/payments.gateway';
import { VendorJobsService } from './modules/orders/vendor-jobs.service';
import { OverrideService } from './modules/orders/override.service';
import { LeadsService } from './modules/orders/leads.service';
import { PaymentsService } from './modules/orders/payments.service';
import { VendorsService } from './modules/vendors/vendors.service';
import { StaffVendorsController, VendorSelfController } from './modules/vendors/vendors.controller';
import { StaffService } from './modules/admin/staff.service';
import { StaffPanelController } from './modules/admin/staff.controller';
import { MoneyService } from './modules/admin/money.service';
import { CatalogAdminService } from './modules/admin/catalog-admin.service';
import { CatalogAdminController, MoneyController } from './modules/admin/money.controller';
import { AftercareService } from './modules/orders/aftercare.service';
import { InvoicesService } from './modules/orders/invoices.service';
import { CustomerAftercareController, InvoicesController, StaffAftercareController } from './modules/orders/aftercare.controller';
import { HealthController } from './core/health.controller';
import { ChatService } from './modules/orders/chat.service';
import { CouponsService } from './modules/orders/coupons.service';
import { OffersController, PhotoRequestsController } from './modules/orders/offers.controller';
import { ReportsController } from './modules/admin/reports.controller';
import { ReportsService } from './modules/admin/reports.service';
import { PlannerService } from './modules/orders/planner.service';
import { CallsService } from './modules/orders/calls.service';
import { ChatController, CallsController, ConnectionsController } from './modules/orders/calls.controller';
import { ConnectionsService } from './modules/admin/connections.service';
import { MovesService } from './modules/vendors/moves.service';
import { AccountService } from './modules/auth/account.service';
import { AdminService } from './modules/admin/admin.service';
import { CustomerOrdersController, PublicController, StaffController, VendorController } from './modules/orders/orders.controllers';

@Module({
  imports: [CoreModule],
  controllers: [AuthController, LocationsController, CatalogController, CustomerOrdersController, VendorController, VendorSelfController, CallsController, ChatController, HealthController, ConnectionsController, PhotoRequestsController, OffersController, ReportsController, StaffPanelController, CustomerAftercareController, InvoicesController, StaffAftercareController, MoneyController, CatalogAdminController, StaffController, StaffVendorsController, PublicController],
  providers: [
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_INTERCEPTOR, useClass: MaskingInterceptor },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    AuthService,
    LocationsService,
    MapsService,
    ClaimsService,
    UpkeepService,
    CatalogService,
    PricingService,
    LedgerService,
    OrderStateService,
    EarningsService,
    AssignmentService,
    OrdersService,
    PaymentsGateway,
    VendorJobsService,
    OverrideService,
    LeadsService,
    PaymentsService,
    AdminService,
    StaffService,
    CallsService,
    PlannerService,
    CouponsService,
    ChatService,
    ReportsService,
    ConnectionsService,
    AftercareService,
    InvoicesService,
    MoneyService,
    CatalogAdminService,
    VendorsService,
    MovesService,
    AccountService,
  ],
})
export class AppModule {}
