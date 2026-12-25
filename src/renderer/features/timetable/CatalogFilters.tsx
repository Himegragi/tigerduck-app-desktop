import { periods, weekdays, type CatalogCourse, type TimetableCourse } from "../../../shared/timetable";
import { useMessages } from "../../localization";

export const defaultFilters = { department: "", level: "", dimension: "", slots: [] as string[],
  hideConflicts: false, generalOnly: false, englishTaught: false, intensive: false, excludeAlliance: false };
type Filters = typeof defaultFilters;

export function slots(course: TimetableCourse) {
  return course.meetings.map(({ weekday, period }) => weekday + period);
}

export function admits(course: CatalogCourse, filters: Filters) {
  const level = course.courseNo[2];
  const meetings = slots(course);
  return (!filters.department || course.department === filters.department) &&
    (!filters.dimension || course.dimension === filters.dimension) &&
    (!filters.level || (filters.level === "undergraduate" ? /^[1-4G]$/ : /^[5-9]$/).test(level)) &&
    (!filters.generalOnly || !!course.dimension) && (!filters.englishTaught || course.englishTaught) &&
    (!filters.intensive || course.intensive) && (!filters.excludeAlliance || !course.alliance) &&
    (!filters.slots.length || (meetings.length > 0 && meetings.every(slot => filters.slots.includes(slot))));
}

const days = ["weekday_mon_short", "weekday_tue_short", "weekday_wed_short", "weekday_thu_short",
  "weekday_fri_short", "weekday_sat_short"] as const;

export function CatalogFilters({ filters, change, catalog, busy }: {
  filters: Filters; change(filters: Filters): void; catalog: CatalogCourse[]; busy: Set<string>;
}) {
  const messages = useMessages();
  const groups = (field: "department" | "dimension") => [...new Set(catalog.map(course => course[field]).filter(Boolean))].sort();
  const toggles = { hideConflicts: messages.course_search_hide_conflicts, generalOnly: messages.course_search_general_only,
    englishTaught: messages.course_search_english_taught, intensive: messages.course_search_intensive,
    excludeAlliance: messages.course_search_exclude_alliance };
  return <div className="catalog-filters">
    {(["department", "dimension"] as const).map(field => <label key={field}>{messages[`course_search_${field}`]}
      <select value={filters[field]} onChange={event => change({ ...filters, [field]: event.target.value })}>
        <option value="">{messages.course_search_any}</option>
        {groups(field).map(name => <option key={name}>{name}</option>)}
      </select></label>)}
    <label>{messages.course_search_level}<select value={filters.level}
      onChange={event => change({ ...filters, level: event.target.value })}>
      <option value="">{messages.course_search_level_all}</option>
      <option value="undergraduate">{messages.course_search_level_undergraduate}</option>
      <option value="graduate">{messages.course_search_level_graduate}</option>
    </select></label>
    {Object.entries(toggles).map(([key, label]) => <label key={key}><input type="checkbox"
      checked={filters[key as keyof typeof toggles]} onChange={event => change({ ...filters, [key]: event.target.checked })} />
      {label}</label>)}
    <details><summary>{messages.course_search_periods}</summary><table><thead><tr><th />
      {days.map(day => <th key={day}>{messages[day]}</th>)}</tr></thead><tbody>
      {Object.keys(periods).map(period => <tr key={period}><th>{period}</th>{days.map((day, i) => {
        const slot = weekdays[i] + period;
        return <td key={slot}><input type="checkbox" aria-label={messages[day] + " " + period}
          checked={filters.slots.includes(slot)} onChange={event => change({ ...filters, slots: event.target.checked
            ? [...filters.slots, slot] : filters.slots.filter(item => item !== slot) })} /></td>;
      })}</tr>)}</tbody></table>
      <button onClick={() => change({ ...filters, slots: [] })}>{messages.course_search_clear_periods}</button>
      <button onClick={() => change({ ...filters, slots: weekdays.slice(0, 6).flatMap(day =>
        Object.keys(periods).map(period => day + period)).filter(slot => !busy.has(slot)) })}>
        {messages.course_search_select_free_periods}</button>
    </details>
    <button onClick={() => change(defaultFilters)}>{messages.course_search_reset_filters}</button>
  </div>;
}
