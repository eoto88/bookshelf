import { collator, compareValues } from './collation';

describe('Canadian French collation', () => {
  const sorted = (list: string[]) => [...list].sort(collator.compare);

  it('puts accented letters with their base letter, not after Z', () => {
    expect(sorted(['Zola', 'Émile', 'Eco', 'Été', 'Alire'])).toEqual(['Alire', 'Eco', 'Émile', 'Été', 'Zola']);
  });

  it('compares accents from the end of the word, as in French dictionaries', () => {
    expect(sorted(['côté', 'coté', 'côte', 'cote'])).toEqual(['cote', 'côte', 'coté', 'côté']);
  });

  it('ignores case and orders numbers by value', () => {
    expect(sorted(['tome 10', 'Tome 2', 'Tome 1'])).toEqual(['Tome 1', 'Tome 2', 'tome 10']);
    expect(sorted(['le vide', 'Le Silence', 'Le Vide'])[0]).toBe('Le Silence');
  });

  it('keeps empty values last', () => {
    expect(['', 'B', undefined, 'A'].sort(compareValues)).toEqual(['A', 'B', '', undefined]);
  });
});
