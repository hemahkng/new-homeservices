import { inject } from '@angular/core';
import { CanActivateFn, Router, Routes } from '@angular/router';
import type { Permission } from '@hs/shared';
import { Session } from '@hs/web';
import { Office } from './core/office';

const loggedIn: CanActivateFn = (_r, state) => inject(Session).loggedIn() || inject(Router).createUrlTree(['/login'], { queryParams: { next: state.url } });

/** Hides pages a role cannot use. The API refuses them anyway. */
const may = (...perms: Permission[]): CanActivateFn => async () => {
  const office = inject(Office);
  const router = inject(Router);
  if (!office.me()) await office.load().catch(() => undefined);
  return perms.some((p) => office.can(p)) || router.parseUrl('/today');
};

export const routes: Routes = [
  { path: 'login', loadComponent: () => import('@hs/web').then((m) => m.LoginPage) },
  {
    path: '',
    canActivate: [loggedIn],
    loadComponent: () => import('./pages/shell').then((m) => m.Shell),
    children: [
      { path: 'today', loadComponent: () => import('./pages/today').then((m) => m.TodayPage) },
      { path: 'orders', loadComponent: () => import('./pages/orders').then((m) => m.OrdersPage) },
      { path: 'orders/:id', loadComponent: () => import('./pages/order').then((m) => m.OrderPage) },
      { path: 'calls', canActivate: [may('lead.manage')], loadComponent: () => import('./pages/calls').then((m) => m.CallsPage) },
      { path: 'book', canActivate: [may('order.create')], loadComponent: () => import('./pages/book').then((m) => m.BookPage) },
      { path: 'complaints', canActivate: [may('complaint.manage')], loadComponent: () => import('./pages/complaints').then((m) => m.ComplaintsPage) },
      { path: 'approvals', canActivate: [may('order.override.approve')], loadComponent: () => import('./pages/approvals').then((m) => m.ApprovalsPage) },
      { path: 'vendors', canActivate: [may('vendor.view')], loadComponent: () => import('./pages/vendors').then((m) => m.VendorsPage) },
      { path: 'vendors/:id', canActivate: [may('vendor.view')], loadComponent: () => import('./pages/vendor').then((m) => m.VendorPage) },
      { path: 'prices', canActivate: [may('catalog.price.local', 'catalog.manage')], loadComponent: () => import('./pages/prices').then((m) => m.PricesPage) },
      { path: 'catalog', canActivate: [may('catalog.manage')], loadComponent: () => import('./pages/catalog').then((m) => m.CatalogPage) },
      { path: 'money', canActivate: [may('finance.view')], loadComponent: () => import('./pages/money').then((m) => m.MoneyPage) },
      { path: 'coupons', canActivate: [may('catalog.price.local', 'catalog.manage')], loadComponent: () => import('./pages/coupons').then((m) => m.CouponsPage) },
      { path: 'reports', canActivate: [may('finance.view')], loadComponent: () => import('./pages/reports').then((m) => m.ReportsPage) },
      { path: 'settings', canActivate: [may('feature.edit', 'feature.edit.allowed')], loadComponent: () => import('./pages/settings').then((m) => m.SettingsPage) },
      { path: 'branches', canActivate: [may('org.status', 'org.manage')], loadComponent: () => import('./pages/branches').then((m) => m.BranchesPage) },
      { path: 'staff', canActivate: [may('staff.manage')], loadComponent: () => import('./pages/people').then((m) => m.PeoplePage) },
      { path: 'connections', canActivate: [may('org.manage')], loadComponent: () => import('./pages/connections').then((m) => m.ConnectionsPage) },
      { path: 'activity', canActivate: [may('audit.view')], loadComponent: () => import('./pages/activity').then((m) => m.ActivityPage) },
      { path: '', pathMatch: 'full', redirectTo: 'today' },
    ],
  },
  { path: '**', redirectTo: '' },
];
