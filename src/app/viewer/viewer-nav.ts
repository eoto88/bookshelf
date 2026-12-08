import { ApplicationRef, Injectable, inject } from '@angular/core';
import { Location } from '@angular/common';
import { NavigationEnd, Router } from '@angular/router';
import { filter, firstValueFrom } from 'rxjs';
import { Book } from '../models/book';
import { BookBrowser } from '../services/book-browser';

export type Motion = 'open' | 'close' | 'next' | 'prev';

/** Shared name of the cover while it travels between the spine and the viewer. */
const COVER = 'book-cover';

type StartViewTransition = (update: () => Promise<void>) => { finished: Promise<void> };

/**
 * Opens, closes and pages through the book viewer (route /livre/:id) with animated
 * transitions, using the browser's View Transitions:
 *
 * - open: the spine clicked in the table or on the shelf grows into the cover and turns to face you;
 * - next / prev: the book slides away and the next one comes in;
 * - close: the cover goes back to its spine.
 *
 * Browsers without View Transitions simply switch without animation. With
 * "reduce motion" turned on, the stylesheet replaces the movements by a short fade.
 */
@Injectable({ providedIn: 'root' })
export class ViewerNav {
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly appRef = inject(ApplicationRef);
  private readonly browser = inject(BookBrowser);
  private openedFromPage = false;
  private busy = false;

  /** Opens the viewer on a book; `spine` is the element it grows from. */
  async open(book: Book, spine?: HTMLElement | null): Promise<void> {
    if (spine) spine.style.viewTransitionName = COVER;
    await this.transition('open', book, async () => {
      if (spine) spine.style.viewTransitionName = '';
      this.openedFromPage = true;
      await this.router.navigate(['/livre', book.id]);
    });
    if (spine) spine.style.viewTransitionName = '';
  }

  /** Goes to another book without adding to the history: "back" still closes the viewer. */
  go(book: Book, motion: 'next' | 'prev'): Promise<void> {
    return this.transition(motion, book, async () => {
      await this.router.navigate(['/livre', book.id], { replaceUrl: true });
    });
  }

  /** Closes the viewer; the cover flies back to the book's spine when it is on screen. */
  async close(id: string): Promise<void> {
    let spine: HTMLElement | null = null;
    await this.transition('close', undefined, async () => {
      if (this.openedFromPage) {
        // Go back rather than forward, so the phone's back button doesn't reopen the book.
        const done = firstValueFrom(this.router.events.pipe(filter((e) => e instanceof NavigationEnd)));
        this.location.back();
        await done;
        this.openedFromPage = false;
      } else {
        await this.router.navigate(['/'], { replaceUrl: true });
      }
      this.appRef.tick();
      this.browser.revealHandler?.(id);
      this.appRef.tick();
      spine = document.querySelector<HTMLElement>(`[data-spine="${CSS.escape(id)}"]`);
      spine?.scrollIntoView({ block: 'center', behavior: 'instant' });
      if (spine) spine.style.viewTransitionName = COVER;
    });
    if (spine) (spine as HTMLElement).style.viewTransitionName = '';
  }

  private async transition(motion: Motion, target: Book | undefined, update: () => Promise<void>): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    const start = (document as Document & { startViewTransition?: StartViewTransition }).startViewTransition?.bind(document);
    try {
      if (!start) {
        await update();
        return;
      }
      // Wait for the next cover image, or the animation would show an empty frame.
      if (target?.coverUrl) await preload(target.coverUrl);
      const root = document.documentElement;
      root.dataset['motion'] = motion;
      const transition = start(async () => {
        await update();
        this.appRef.tick(); // render the new state before the browser takes its picture
      });
      await transition.finished.catch(() => undefined);
      delete root.dataset['motion'];
    } finally {
      this.busy = false;
    }
  }
}

/** Loads an image into the cache, giving up after a short while. */
export function preload(url: string, timeout = 400): Promise<void> {
  return new Promise((resolve) => {
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    const done = () => resolve();
    img.onload = img.onerror = done;
    setTimeout(done, timeout);
    img.src = url;
  });
}
