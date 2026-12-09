import { ApplicationConfig, LOCALE_ID, inject, provideBrowserGlobalErrorListeners } from '@angular/core';
import { registerLocaleData } from '@angular/common';
import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { routes } from './app.routes';
import localeFr from '@angular/common/locales/fr';
import { MAT_DATE_LOCALE, provideNativeDateAdapter } from '@angular/material/core';
import { MAT_ICON_DEFAULT_OPTIONS } from '@angular/material/icon';
import { MatPaginatorIntl } from '@angular/material/paginator';
import { MatDatepickerIntl } from '@angular/material/datepicker';
import { APP_LANG, localeOf } from './i18n/i18n';
import { LocalizedDatepickerIntl, LocalizedPaginatorIntl } from './i18n/material-intl';
import { authInterceptor } from './services/auth';

registerLocaleData(localeFr);

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideHttpClient(withFetch(), withInterceptors([authInterceptor])),
    provideRouter(routes, withComponentInputBinding()),
    { provide: LOCALE_ID, useFactory: () => localeOf(inject(APP_LANG)) },
    { provide: MAT_DATE_LOCALE, useFactory: () => localeOf(inject(APP_LANG)) },
    provideNativeDateAdapter(),
    { provide: MatPaginatorIntl, useClass: LocalizedPaginatorIntl },
    { provide: MatDatepickerIntl, useClass: LocalizedDatepickerIntl },
    { provide: MAT_ICON_DEFAULT_OPTIONS, useValue: { fontSet: 'material-symbols-outlined' } },
  ],
};
