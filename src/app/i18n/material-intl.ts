import { Injectable, inject } from '@angular/core';
import { MatPaginatorIntl } from '@angular/material/paginator';
import { MatDatepickerIntl } from '@angular/material/datepicker';
import { I18n } from './i18n';

@Injectable()
export class LocalizedPaginatorIntl extends MatPaginatorIntl {
  private readonly t = inject(I18n).t;
  override itemsPerPageLabel = this.t.itemsPerPage;
  override nextPageLabel = this.t.nextPage;
  override previousPageLabel = this.t.previousPage;
  override firstPageLabel = this.t.firstPage;
  override lastPageLabel = this.t.lastPage;
  override getRangeLabel = (page: number, pageSize: number, length: number): string => {
    if (length === 0 || pageSize === 0) return this.t.pageRange(0, 0, 0);
    const start = page * pageSize;
    return this.t.pageRange(start + 1, Math.min(start + pageSize, length), length);
  };
}

@Injectable()
export class LocalizedDatepickerIntl extends MatDatepickerIntl {
  private readonly t = inject(I18n).t;
  override calendarLabel = this.t.calendar;
  override openCalendarLabel = this.t.openCalendar;
  override closeCalendarLabel = this.t.closeCalendar;
  override prevMonthLabel = this.t.previousMonth;
  override nextMonthLabel = this.t.nextMonth;
  override prevYearLabel = this.t.previousYear;
  override nextYearLabel = this.t.nextYear;
  override prevMultiYearLabel = this.t.previous24Years;
  override nextMultiYearLabel = this.t.next24Years;
  override switchToMonthViewLabel = this.t.chooseDate;
  override switchToMultiYearViewLabel = this.t.chooseMonthYear;
}
