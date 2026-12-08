import { Book } from './book';

/** Leather colours used for book spines and generated covers. */
const SPINE_COLORS = ['#7b1e1e', '#1f4d3a', '#1e3557', '#8a6a1f', '#4b2346', '#245c5f', '#5b3a1e', '#2f2f35', '#6b2f12', '#3d4f1c'];

export interface SpineLook {
  color: string;
  /** Height as a percentage of the shelf. */
  height: number;
  /** Thickness in pixels on the shelf view. */
  width: number;
}

/** Stable look for a book, derived from its title so it never changes between visits. */
export function spineLook(book: Pick<Book, 'title'>): SpineLook {
  let h = 0;
  for (const ch of book.title) h = (Math.imul(h, 31) + ch.charCodeAt(0)) | 0;
  h = Math.abs(h);
  return {
    color: SPINE_COLORS[h % SPINE_COLORS.length],
    height: 78 + ((h >> 5) % 20),
    width: 24 + ((h >> 9) % 10) + Math.min(book.title.length, 40) / 4,
  };
}
