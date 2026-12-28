import { HttpInterceptorFn, provideHttpClient, withInterceptors } from '@angular/common/http';
import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter, RouteReuseStrategy } from '@angular/router';
import { IonicRouteStrategy, provideIonicAngular } from '@ionic/angular';
import { APP, AppIdentity, authInterceptor, store } from '@hs/web';
import { routes } from './app.routes';

/** Head office can narrow everything to one branch; the choice travels with each request. */
const branchInterceptor: HttpInterceptorFn = (req, next) => {
  const org = store.get<string | null>('branch', null);
  return next(org && req.url.includes('/staff/') ? req.clone({ setHeaders: { 'X-Org-Id': org } }) : req);
};

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes),
    provideHttpClient(withInterceptors([branchInterceptor, authInterceptor])),
    provideIonicAngular({ mode: 'md' }),
    { provide: APP, useValue: { kind: 'staff', afterWelcome: () => '/', afterLogin: '/' } satisfies AppIdentity },
    { provide: RouteReuseStrategy, useClass: IonicRouteStrategy },
  ],
};
