import { Injectable, InjectionToken, inject } from '@angular/core';
import { Messages, en, fr } from './messages';

export type Lang = 'fr' | 'en';

const LANG_KEY = 'bookshelf.lang';
const MESSAGES: Record<Lang, Messages> = { fr, en };

/** The language chosen in the menu, otherwise the browser's first French or English one, otherwise English. */
export function detectLang(): Lang {
  try {
    const saved = localStorage.getItem(LANG_KEY);
    if (saved === 'fr' || saved === 'en') return saved;
  } catch {
    // Storage unavailable: fall back on the browser.
  }
  for (const tag of navigator.languages ?? [navigator.language]) {
    const lang = tag.slice(0, 2).toLowerCase();
    if (lang === 'fr' || lang === 'en') return lang;
  }
  return 'en';
}

/** The interface language, fixed for the page's lifetime. Tests provide it directly. */
export const APP_LANG = new InjectionToken<Lang>('APP_LANG', { providedIn: 'root', factory: detectLang });

/** Locale for dates and numbers. */
export const localeOf = (lang: Lang) => (lang === 'fr' ? 'fr-FR' : 'en-US');

/**
 * The texts of the interface, in the language chosen at start-up.
 * Changing language reloads the page, so dates, Material's labels and every text switch together.
 */
@Injectable({ providedIn: 'root' })
export class I18n {
  readonly lang = inject(APP_LANG);
  readonly t: Messages = MESSAGES[this.lang];

  constructor() {
    document.documentElement.lang = this.lang;
    document.title = this.t.appTitle;
  }

  setLang(lang: Lang): void {
    if (lang === this.lang) return;
    try {
      localStorage.setItem(LANG_KEY, lang);
    } catch {
      return; // can't remember the choice, so reloading would change nothing
    }
    location.reload();
  }

  toggle(): void {
    this.setLang(this.lang === 'fr' ? 'en' : 'fr');
  }
}
