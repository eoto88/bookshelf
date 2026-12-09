import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { App } from './app/app';
import { SESSION, loadSession } from './app/services/auth';

// Who is signed in is known before the app starts; without a session, this goes to the sign-in page.
loadSession()
  .then((session) => bootstrapApplication(App, { providers: [...appConfig.providers, { provide: SESSION, useValue: session }] }))
  .catch((err) => console.error(err));
