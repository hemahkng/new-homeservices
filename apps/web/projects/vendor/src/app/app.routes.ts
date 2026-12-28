import { inject } from '@angular/core';
import { CanActivateFn, Router, Routes } from '@angular/router';
import { Prefs, Session } from '@hs/web';
import { Work } from './core/work';

/** Language first, then login. */
const entered: CanActivateFn = () => {
  const router = inject(Router);
  if (!inject(Prefs).welcomed()) return router.parseUrl('/welcome');
  return inject(Session).loggedIn() || router.parseUrl('/login');
};

/** Work screens open only for approved vendors; everyone else sees what is still missing. */
const approved: CanActivateFn = async () => {
  const work = inject(Work);
  const router = inject(Router);
  if (!work.me()) await work.loadMe().catch(() => undefined);
  // Offline: let them in, the jobs screen explains and retries.
  return !work.me() || work.approved() || router.parseUrl('/join');
};

export const routes: Routes = [
  { path: 'welcome', loadComponent: () => import('@hs/web').then((m) => m.WelcomePage) },
  { path: 'login', loadComponent: () => import('@hs/web').then((m) => m.LoginPage) },
  { path: 'join', canActivate: [entered], loadComponent: () => import('./pages/join').then((m) => m.JoinPage) },
  {
    path: '',
    canActivate: [entered, approved],
    children: [
      {
        path: 'tabs',
        loadComponent: () => import('./pages/tabs').then((m) => m.TabsPage),
        children: [
          { path: 'jobs', loadComponent: () => import('./pages/jobs').then((m) => m.JobsPage) },
          { path: 'money', loadComponent: () => import('./pages/money').then((m) => m.MoneyPage) },
          { path: 'calendar', loadComponent: () => import('./pages/calendar').then((m) => m.CalendarPage) },
          { path: 'me', loadComponent: () => import('./pages/me').then((m) => m.MePage) },
          { path: '', pathMatch: 'full', redirectTo: 'jobs' },
        ],
      },
      { path: 'chat/:id', loadComponent: () => import('@hs/web').then((m) => m.ChatPage) },
      { path: 'job/:id', loadComponent: () => import('./pages/job').then((m) => m.JobPage) },
      { path: 'town', loadComponent: () => import('./pages/town').then((m) => m.TownPage) },
      { path: 'papers', loadComponent: () => import('./pages/papers').then((m) => m.PapersPage) },
      { path: 'skills', loadComponent: () => import('./pages/skills').then((m) => m.SkillsPage) },
      { path: '', pathMatch: 'full', redirectTo: 'tabs/jobs' },
    ],
  },
  { path: '**', redirectTo: '' },
];
