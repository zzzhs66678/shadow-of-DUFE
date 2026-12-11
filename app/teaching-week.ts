export type Term = "fall" | "spring";

export const teachingTerms = {
  fall: { key: "2026-2027-fall", label: "2026–2027 学年第一学期", start: "2026-08-31T00:00:00+08:00" },
  spring: { key: "2026-2027-spring", label: "2026–2027 学年第二学期", start: "2027-03-01T00:00:00+08:00" },
} satisfies Record<Term, { key: string; label: string; start: string }>;

export const teachingWeekCount = 18;
const weekMs = 604_800_000;

export function schoolWeek(date = new Date(), term: Term = "fall") {
  const start = new Date(teachingTerms[term].start);
  const end = new Date(start.getTime() + teachingWeekCount * weekMs);
  if (date < start)
    return {
      state: "before" as const,
      week: 0,
      days: Math.ceil((start.getTime() - date.getTime()) / 86_400_000),
    };
  if (date >= end) return { state: "after" as const, week: teachingWeekCount, days: 0 };
  return {
    state: "active" as const,
    week: Math.floor((date.getTime() - start.getTime()) / weekMs) + 1,
    days: 0,
  };
}

export function scheduleOccursInWeek(schedule: { weeks?: number[]; timeText: string }, week: number) {
  if (week < 1 || week > teachingWeekCount) return false;
  if (Array.isArray(schedule.weeks)) return schedule.weeks.includes(week);
  const weekExpression = schedule.timeText.match(/^(.+?周(?:单周|双周)?)/)?.[1];
  if (!weekExpression) return true;
  if (weekExpression.includes("单周") && week % 2 === 0) return false;
  if (weekExpression.includes("双周") && week % 2 !== 0) return false;
  const ranges = [...weekExpression.matchAll(/(\d+)(?:-(\d+))?/g)];
  if (!ranges.length) return true;
  return ranges.some((match) => {
    const start = Number(match[1]);
    const end = Number(match[2] ?? match[1]);
    return week >= start && week <= end;
  });
}
