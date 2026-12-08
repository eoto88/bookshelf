import { cleanTitle, firstAuthor, parseGoogle, parseOpenLibrary } from './book-lookup';

describe('book lookup', () => {
  it('cleans titles and authors before searching', () => {
    expect(cleanTitle('Black Hat Python (2e édition)')).toBe('Black Hat Python');
    expect(cleanTitle('Jean Philippe & Damien, tome 2 : Des brebis égarées')).toBe('Des brebis égarées');
    expect(firstAuthor('Justin Seitz, Tim Arnold')).toBe('Justin Seitz');
    expect(firstAuthor('Romain Gary (Émile Ajar)')).toBe('Romain Gary');
    expect(firstAuthor(undefined)).toBe('');
  });

  it('parses Google Books volumes', () => {
    const [r] = parseGoogle({
      items: [
        {
          volumeInfo: {
            title: 'Le Vide',
            authors: ['Patrick Senécal'],
            publishedDate: '2007-05-01',
            publisher: 'Alire',
            language: 'fr',
            industryIdentifiers: [
              { type: 'ISBN_10', identifier: '2896150122' },
              { type: 'ISBN_13', identifier: '9782896150120' },
            ],
            imageLinks: { thumbnail: 'http://books.google.com/x?id=1&edge=curl' },
          },
        },
      ],
    });
    expect(r).toEqual({
      source: 'Google Books',
      title: 'Le Vide',
      author: 'Patrick Senécal',
      year: 2007,
      publisher: 'Alire',
      isbn: '9782896150120',
      language: 'fr',
      coverUrl: 'https://books.google.com/x?id=1',
    });
    expect(parseGoogle({})).toEqual([]);
  });

  it('parses Open Library docs', () => {
    const [r] = parseOpenLibrary({
      docs: [
        {
          title: 'Stupeur et tremblements',
          author_name: ['Amélie Nothomb'],
          first_publish_year: 1999,
          publisher: ['Albin Michel', 'Le Livre de poche'],
          isbn: ['2226108096', '9782253150718'],
          cover_i: 42,
          language: ['eng', 'fre'],
        },
      ],
    });
    expect(r.isbn).toBe('9782253150718');
    expect(r.coverUrl).toBe('https://covers.openlibrary.org/b/id/42-M.jpg');
    expect(r.language).toBe('fr');
    expect(r.publisher).toBe('Albin Michel');
  });
});
