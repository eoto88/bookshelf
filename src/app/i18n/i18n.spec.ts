import { detectLang } from './i18n';
import { en, fr } from './messages';

describe('detectLang', () => {
  const languages = (list: string[]) => vi.spyOn(navigator, 'languages', 'get').mockReturnValue(list);

  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('keeps the language chosen in the menu', () => {
    languages(['en-US']);
    localStorage.setItem('bookshelf.lang', 'fr');
    expect(detectLang()).toBe('fr');
  });

  it('takes the first French or English language of the browser', () => {
    languages(['de-DE', 'fr-CA', 'en-US']);
    expect(detectLang()).toBe('fr');
  });

  it('falls back on English', () => {
    languages(['de-DE', 'es']);
    expect(detectLang()).toBe('en');
  });
});

describe('messages', () => {
  it('pluralise like each language does', () => {
    expect([0, 1, 2].map(fr.imported)).toEqual(['0 livre ajouté', '1 livre ajouté', '2 livres ajoutés']);
    expect([0, 1, 2].map(en.imported)).toEqual(['0 books added', '1 book added', '2 books added']);
  });
});
