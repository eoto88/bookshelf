import { inject } from '@angular/core';
import { Routes } from '@angular/router';
import { I18n } from './i18n/i18n';
import { BookViewer } from './viewer/book-viewer';

/** The bookcase is always on screen; /livre/:id opens the viewer on top of it. */
export const routes: Routes = [
  { path: 'livre/:id', component: BookViewer, title: () => inject(I18n).t.appTitle },
  { path: '**', children: [] },
];
