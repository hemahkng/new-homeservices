import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter, RouteReuseStrategy } from '@angular/router';
import { IonicRouteStrategy, provideIonicAngular } from '@ionic/angular';
import { routes } from './app.routes';
import { APP, AppIdentity, authInterceptor } from '@hs/web';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes),
    provideHttpClient(withInterceptors([authInterceptor])),
    provideIonicAngular({ mode: 'md' }),
    { provide: APP, useValue: { kind: 'vendor', afterWelcome: () => '/tabs/jobs', afterLogin: '/tabs/jobs' } satisfies AppIdentity },
    { provide: RouteReuseStrategy, useClass: IonicRouteStrategy },
  ],
};
