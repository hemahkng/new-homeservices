import { inject } from '@angular/core';
import { CanActivateFn, Router, Routes } from '@angular/router';
import { Prefs, Session } from '@hs/web';

/** First run: language and mode, then area. Browsing after that never needs a login. */
const ready: CanActivateFn = () => {
  const prefs = inject(Prefs);
  const router = inject(Router);
  if (!prefs.welcomed()) return router.parseUrl('/welcome');
  if (!prefs.area()) return router.parseUrl('/area');
  return true;
};

const loggedIn: CanActivateFn = (_route, state) =>
  inject(Session).loggedIn() || inject(Router).createUrlTree(['/login'], { queryParams: { next: state.url } });

export const routes: Routes = [
  { path: 'welcome', loadComponent: () => import('@hs/web').then((m) => m.WelcomePage) },
  { path: 'area', loadComponent: () => import('./pages/area').then((m) => m.AreaPage) },
  { path: 'pay/:token', loadComponent: () => import('./pages/pay').then((m) => m.PayPage) },
  {
    path: '',
    canActivate: [ready],
    children: [
      {
        path: 'tabs',
        loadComponent: () => import('./pages/tabs').then((m) => m.TabsPage),
        children: [
          { path: 'home', loadComponent: () => import('./pages/home').then((m) => m.HomePage) },
          { path: 'orders', loadComponent: () => import('./pages/orders').then((m) => m.OrdersPage) },
          { path: 'account', loadComponent: () => import('./pages/account').then((m) => m.AccountPage) },
          { path: '', pathMatch: 'full', redirectTo: 'home' },
        ],
      },
      { path: 'category/:id', loadComponent: () => import('./pages/category').then((m) => m.CategoryPage) },
      { path: 'service/:id', loadComponent: () => import('./pages/service').then((m) => m.ServicePage) },
      { path: 'cart', loadComponent: () => import('./pages/cart').then((m) => m.CartPage) },
      { path: 'login', loadComponent: () => import('@hs/web').then((m) => m.LoginPage) },
      { path: 'book/address', canActivate: [loggedIn], loadComponent: () => import('./pages/address').then((m) => m.AddressPage) },
      { path: 'book/slot', canActivate: [loggedIn], loadComponent: () => import('./pages/slot').then((m) => m.SlotPage) },
      { path: 'book/confirm', canActivate: [loggedIn], loadComponent: () => import('./pages/confirm').then((m) => m.ConfirmPage) },
      { path: 'photos', canActivate: [loggedIn], loadComponent: () => import('./pages/photos').then((m) => m.PhotosPage) },
      { path: 'chat/:id', canActivate: [loggedIn], loadComponent: () => import('@hs/web').then((m) => m.ChatPage) },
      { path: 'order/:id/time', canActivate: [loggedIn], loadComponent: () => import('./pages/slot').then((m) => m.SlotPage) },
      { path: 'order/:id', canActivate: [loggedIn], loadComponent: () => import('./pages/order').then((m) => m.OrderPage) },
      { path: '', pathMatch: 'full', redirectTo: 'tabs/home' },
    ],
  },
  { path: '**', redirectTo: '' },
];
