import React, { useState, useMemo } from 'react';
import { 
  format, 
  addMonths, 
  subMonths, 
  startOfMonth, 
  endOfMonth, 
  startOfWeek, 
  endOfWeek, 
  eachDayOfInterval, 
  isSameMonth, 
  isSameDay, 
  isToday,
  parseISO,
  setMonth,
  setYear,
  getYear,
  getMonth
} from 'date-fns';
import { ChevronLeft, ChevronRight, ChevronDown, X } from 'lucide-react';
import { useBackClose } from '../hooks/useBackClose';

interface CustomDatePickerProps {
  value: string; // yyyy-MM-dd
  onChange: (date: string) => void;
  isOpen: boolean;
  onClose: () => void;
  label?: string;
  /** Last pickable day (yyyy-MM-dd). Later days are greyed out and can't be chosen; months and years
   *  wholly after it can't be paged or jumped to. */
  maxDate?: string;
}

type ViewMode = 'calendar' | 'selector';

const WEEK = { weekStartsOn: 1 } as const;

const DatePickerPanel: React.FC<Omit<CustomDatePickerProps, 'isOpen'>> = ({
  value,
  onChange,
  onClose,
  label = "Select Date",
  maxDate
}) => {
  const selectedDate = useMemo(() => value ? parseISO(value) : new Date(), [value]);
  const [viewDate, setViewDate] = useState(selectedDate);
  useBackClose(onClose);
  const [viewMode, setViewMode] = useState<ViewMode>('calendar');
  
  const [yearPageOffset, setYearPageOffset] = useState(0);

  const monthStart = startOfMonth(viewDate);
  const monthEnd = endOfMonth(monthStart);
  const startDate = startOfWeek(monthStart, WEEK);
  let endDate = endOfWeek(monthEnd, WEEK);

  // Always show 6 rows (42 cells) for consistent height
  let calendarDays = eachDayOfInterval({ start: startDate, end: endDate });
  while (calendarDays.length < 42) {
    endDate = endOfWeek(new Date(endDate.getTime() + 86400000), WEEK);
    calendarDays = eachDayOfInterval({ start: startDate, end: endDate });
  }

  const weekDays = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  
  /* Five years, the selected one dead centre with two either side. Eight of them shared the same
     column height as the month grid beside it, which left each row about 38px tall — under any
     reasonable touch target, and dense enough to read as a list rather than something to tap. Five
     rows in that same space are half again as tall, and an odd count is what lets the selection sit
     in the middle rather than "center-ish". */
  const VISIBLE_YEARS = 5;
  const activeYear = getYear(viewDate);
  // With a limit, the list ends at the limit's year rather than offering years that can't be picked:
  // the selection sits in the middle until that would run past it, then the window stops there
  // (2022–2026 with 2026 at the bottom, not 2024–2028 with two dead rows). Paging steps from that
  // clamped window, so going up and back down returns to the same five years.
  const maxYear = maxDate ? Number(maxDate.slice(0, 4)) : undefined;
  const centredStart = activeYear - Math.floor(VISIBLE_YEARS / 2);
  const lastStart = maxYear === undefined ? Infinity : maxYear - VISIBLE_YEARS + 1;
  const yearStart = Math.min(Math.min(centredStart, lastStart) + yearPageOffset, lastStart);
  const visibleYears = Array.from({ length: VISIBLE_YEARS }, (_, i) => yearStart + i);
  const canPageYearsDown = maxYear === undefined || yearStart + VISIBLE_YEARS - 1 < maxYear;

  // String compares are exact here: every date is yyyy-MM-dd or yyyy-MM.
  const maxMonth = maxDate?.slice(0, 7);
  const isDayAfterMax = (date: Date) => !!maxDate && format(date, 'yyyy-MM-dd') > maxDate;
  const isMonthAfterMax = (date: Date) => !!maxMonth && format(date, 'yyyy-MM') > maxMonth;
  const canGoNext = !isMonthAfterMax(addMonths(monthStart, 1));
  // Jumping to a later year from the selector can land past the limit (Dec of next year when the
  // limit is this April); pull the view back to the limit's month rather than show a dead grid.
  const clampToMax = (date: Date) => (maxDate && isMonthAfterMax(date) ? startOfMonth(parseISO(maxDate)) : date);

  const handlePrevMonth = () => setViewDate(subMonths(viewDate, 1));
  const handleNextMonth = () => { if (canGoNext) setViewDate(addMonths(viewDate, 1)); };
  
  const handleDateSelect = (date: Date) => {
    if (isDayAfterMax(date)) return;
    onChange(format(date, 'yyyy-MM-dd'));
    onClose();
  };

  return (
    <div className="modal-overlay" onClick={onClose} style={{ zIndex: 9999 }}>
      <div 
        className="modal-content" 
        onClick={e => e.stopPropagation()}
      >
        <div className="modal-header">
          <div className="flex-col">
            <span className="text-xs text-muted uppercase font-bold text-mono" style={{ letterSpacing: '2px' }}>{label}</span>
            <h3 className="text-mono" style={{ fontSize: '1.25rem' }}>
              {format(selectedDate, 'EEE, d MMM yyyy')}
            </h3>
          </div>
          <button onClick={onClose}><X /></button>
        </div>

        <div className="modal-body flex-col gap-4" style={{ padding: '1rem 1.5rem' }}>
          <div style={{ background: 'rgba(255,255,255,0.03)', borderRadius: '20px', padding: '1.25rem', border: '1px solid var(--border-color)', minHeight: '320px', display: 'flex', flexDirection: 'column' }}>
            
            {viewMode === 'calendar' ? (
              <>
                {/* Calendar Header */}
                <div className="flex justify-between align-center" style={{ marginBottom: '1.5rem' }}>
                  <button 
                    // Paging the year list is a move within one visit to the selector, so it starts
                    // from the active year each time the selector is opened. Done here, at the only
                    // way in, rather than in an effect watching viewMode.
                    onClick={() => { setYearPageOffset(0); setViewMode('selector'); }}
                    className="flex align-center gap-2 text-mono uppercase clickable" 
                    style={{ margin: 0, fontSize: '0.9rem', fontWeight: 800, background: 'var(--bg-hover)', padding: '0.4rem 0.8rem', borderRadius: '8px', border: '1px solid var(--border-color)' }}
                  >
                    {format(viewDate, 'MMMM yyyy')}
                    <ChevronDown size={14} className="text-primary" />
                  </button>
                  <div className="flex gap-1">
                    <button 
                      onClick={handlePrevMonth}
                      className="flex-center"
                      style={{ width: '32px', height: '32px', borderRadius: '8px', background: 'var(--bg-hover)', border: '1px solid var(--border-color)' }}
                    >
                      <ChevronLeft size={18} />
                    </button>
                    <button 
                      onClick={handleNextMonth}
                      disabled={!canGoNext}
                      aria-label="Next month"
                      className="flex-center"
                      style={{ width: '32px', height: '32px', borderRadius: '8px', background: 'var(--bg-hover)', border: '1px solid var(--border-color)', opacity: canGoNext ? 1 : 0.3, cursor: canGoNext ? 'pointer' : 'default' }}
                    >
                      <ChevronRight size={18} />
                    </button>
                  </div>
                </div>

                {/* Calendar Grid */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: '4px', position: 'relative', isolation: 'isolate' }}>
                  <div
                    aria-hidden
                    style={{ position: 'absolute', top: 0, bottom: 0, right: 0, width: 'calc((100% - 24px) * 2 / 7 + 4px)', background: 'color-mix(in srgb, var(--text-primary) 4%, transparent)', borderRadius: '10px', zIndex: -1, pointerEvents: 'none' }}
                  />
                  {weekDays.map((day, i) => (
                    <div key={i} className="text-center text-xs text-muted font-bold" style={{ padding: '0.5rem 0' }}>
                      {day}
                    </div>
                  ))}
                  {calendarDays.map((date, i) => {
                    const isSelected = isSameDay(date, selectedDate);
                    const isCurrentMonth = isSameMonth(date, monthStart);
                    const isCurrentDay = isToday(date);
                    const isDisabled = isDayAfterMax(date);
                    const isWeekend = i % 7 >= 5;

                    return (
                      <div
                        key={i}
                        onClick={() => handleDateSelect(date)}
                        aria-disabled={isDisabled || undefined}
                        className={`flex-center text-mono${isDisabled ? '' : ' clickable'}`}
                        style={{
                          height: '40px',
                          fontSize: '0.8rem',
                          borderRadius: '10px',
                          background: isSelected ? 'var(--success)' : 'transparent',
                          color: isSelected ? '#000' : (isCurrentMonth && !isWeekend ? 'var(--text-primary)' : 'var(--text-secondary)'),
                          opacity: isDisabled ? 0.18 : (isCurrentMonth ? 1 : 0.3),
                          cursor: isDisabled ? 'default' : undefined,
                          position: 'relative',
                          fontWeight: isSelected || isCurrentDay ? 800 : 400
                        }}
                      >
                        {format(date, 'd')}
                        {isCurrentDay && !isSelected && (
                          <div style={{ 
                            position: 'absolute', 
                            bottom: '4px', 
                            width: '4px', 
                            height: '4px', 
                            borderRadius: '50%', 
                            background: 'var(--success)' 
                          }} />
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            ) : (
              <div className="flex-col flex-1" style={{ minHeight: '0' }}>
                <div className="flex justify-between row-with-action align-center" style={{ marginBottom: '1rem' }}>
                  <span className="text-xs text-mono text-muted">Jump to Date</span>
                  <button 
                    onClick={() => setViewMode('calendar')}
                    className="text-xs font-bold text-primary text-mono uppercase"
                  >
                    Back to Grid
                  </button>
                </div>
                
                <div className="flex gap-3" style={{ minHeight: '0' }}>
                  {/* Month Grid */}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px', flex: 1 }}>
                    {months.map((m, i) => {
                      const isCurrent = getMonth(viewDate) === i;
                      const isDisabled = isMonthAfterMax(setMonth(startOfMonth(viewDate), i));
                      return (
                        <button
                          key={m}
                          disabled={isDisabled}
                          onClick={() => {
                            setViewDate(setMonth(viewDate, i));
                            setViewMode('calendar');
                          }}
                          className="text-mono uppercase"
                          style={{
                            padding: '0.5rem 0',
                            borderRadius: '10px',
                            fontSize: '0.75rem',
                            fontWeight: isCurrent ? 800 : 400,
                            background: isCurrent ? 'var(--primary-soft)' : 'var(--bg-hover)',
                            border: `1px solid ${isCurrent ? 'var(--accent)' : 'var(--border-color)'}`,
                            color: isCurrent ? 'var(--accent)' : 'var(--text-primary)',
                            opacity: isDisabled ? 0.3 : 1
                          }}
                        >
                          {m}
                        </button>
                      );
                    })}
                  </div>

                  {/* Year Column */}
                  <div 
                    style={{ 
                      width: '80px', 
                      display: 'flex', 
                      flexDirection: 'column', 
                      paddingLeft: '12px',
                      borderLeft: '1px solid var(--border-color)'
                    }}
                  >
                    <button 
                      onClick={() => setYearPageOffset(prev => prev - VISIBLE_YEARS)}
                      className="flex-center text-muted"
                      style={{ padding: '0.4rem 0', minHeight: '32px', flexShrink: 0 }}
                    >
                      <ChevronLeft size={14} style={{ transform: 'rotate(90deg)' }} />
                    </button>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '1px', flex: 1 }}>
                      {visibleYears.map(y => {
                        const isCurrent = getYear(viewDate) === y;
                        return (
                          <button
                            key={y}
                            onClick={() => { setViewDate(clampToMax(setYear(viewDate, y))); setYearPageOffset(0); }}
                            className="text-mono"
                            style={{
                              padding: '0.35rem 0',
                              minHeight: '44px',
                              borderRadius: '8px',
                              fontSize: '0.8rem',
                              fontWeight: isCurrent ? 800 : 400,
                              background: isCurrent ? 'var(--primary-soft)' : 'transparent',
                              color: isCurrent ? 'var(--accent)' : 'var(--text-secondary)',
                              flex: 1
                            }}
                          >
                            {y}
                          </button>
                        );
                      })}
                    </div>
                    <button
                      onClick={() => { if (canPageYearsDown) setYearPageOffset(prev => prev + VISIBLE_YEARS); }}
                      disabled={!canPageYearsDown}
                      className="flex-center text-muted"
                      style={{ padding: '0.4rem 0', minHeight: '32px', flexShrink: 0, opacity: canPageYearsDown ? 1 : 0.25 }}
                    >
                      <ChevronLeft size={14} style={{ transform: 'rotate(-90deg)' }} />
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

// Mounted only while open, which is the whole point: the panel's useState initialisers then run on
// every open, so it always starts on the month `value` names.
//
// It used to render null while STAYING mounted, so those initialisers ran exactly once — on first
// construction — and whatever month that was got frozen. Editing an entry made it visible: the log
// form seeds its state with today and loads the real date in a later effect, so the picker latched
// onto today, and opening it on an April transaction showed an August grid beneath a header
// correctly reading "Fri, 17 Apr 2026" — selectedDate is derived and kept up, viewDate never did.
//
// Doing it by remount rather than by syncing in an effect also resets the month/year pane and the
// year paging for free, and leaves no stale view state to go wrong later.
const CustomDatePicker: React.FC<CustomDatePickerProps> = ({ isOpen, ...rest }) =>
  isOpen ? <DatePickerPanel {...rest} /> : null;

export default CustomDatePicker;
