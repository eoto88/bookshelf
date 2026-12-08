import { Routes } from '@angular/router';
import { BookViewer } from './viewer/book-viewer';

/** The bookcase is always on screen; /livre/:id opens the viewer on top of it. */
export const routes: Routes = [
  { path: 'livre/:id', component: BookViewer, title: 'Ma bibliothèque' },
  { path: '**', children: [] },
];
