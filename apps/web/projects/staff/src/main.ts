import { bootstrapApplication } from '@angular/platform-browser';
import { store } from '@hs/web';
import { App } from './app/app';
import { appConfig } from './app/app.config';

// The office works in English unless the person chose otherwise.
if (!store.get('lang', null)) store.set('lang', 'en');

bootstrapApplication(App, appConfig).catch((err) => console.error(err));
