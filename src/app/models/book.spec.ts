import { dayToDate, localDay, readingDateProblem, withStatus } from './book';

describe('reading rules', () => {
  const today = '2026-12-08';

  it('records today when a book is started or finished', () => {
    expect(withStatus(undefined, { status: 'reading' }, today)).toEqual({ status: 'reading', startedOn: today });
    expect(withStatus({ status: 'reading', startedOn: '2026-12-01' }, { status: 'read' }, today)).toEqual({
      status: 'read',
      startedOn: '2026-12-01',
      finishedOn: today,
    });
  });

  it('treats starting a finished book as a re-read', () => {
    expect(withStatus({ status: 'read', startedOn: '2020-01-01', finishedOn: '2020-02-01', rating: 5 }, { status: 'reading' }, today)).toEqual({
      status: 'reading',
      startedOn: today,
      rating: 5,
    });
  });

  it('keeps given dates, and removes only the status with "unset"', () => {
    expect(withStatus(undefined, { status: 'read', finishedOn: '2026-03-02' }, today)).toEqual({ status: 'read', finishedOn: '2026-03-02' });
    expect(withStatus({ status: 'read', finishedOn: '2026-03-02', rating: 4 }, { status: 'unset' }, today)).toEqual({ finishedOn: '2026-03-02', rating: 4 });
    expect(withStatus({ status: 'to-read' }, { status: 'unset' }, today)).toBeUndefined();
  });

  it('finds impossible dates', () => {
    expect(readingDateProblem({ startedOn: '2026-12-09' }, today)).toBe('startInFuture');
    expect(readingDateProblem({ finishedOn: '2027-01-01' }, today)).toBe('finishInFuture');
    expect(readingDateProblem({ startedOn: '2026-03-02', finishedOn: '2026-03-01' }, today)).toBe('finishBeforeStart');
    expect(readingDateProblem({ startedOn: '2026-03-01', finishedOn: '2026-03-01T12:00:00.000Z' }, today)).toBeUndefined();
  });

  it('reads and writes days in local time, never shifted by the time zone', () => {
    const d = dayToDate('2026-12-08');
    expect([d.getFullYear(), d.getMonth(), d.getDate()]).toEqual([2026, 11, 8]);
    expect(dayToDate('2026-02-01T12:00:00.000Z').getDate()).toBe(1);
    expect(localDay(new Date(2026, 11, 8, 23, 30))).toBe('2026-12-08');
  });
});
