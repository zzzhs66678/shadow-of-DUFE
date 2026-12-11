import { catalogTeachingTerms } from "./catalog/teaching-terms.mjs";

const publicStatuses = new Set(["pending", "active"]);

function nameKey(value) {
  return value.normalize("NFKC").trim().replace(/\s+/gu, " ").toLocaleLowerCase("zh-CN");
}

function printedTeacherNames(value) {
  const names = new Map();
  for (const entry of value.normalize("NFKC").split(/[、,;/\n]/u)) {
    const key = nameKey(entry);
    if (key && !names.has(key)) names.set(key, entry.trim());
  }
  return names;
}

function sectionKey(termKey, courseId, sequence, name) {
  return JSON.stringify([termKey, courseId.normalize("NFKC").trim(), String(sequence ?? "").normalize("NFKC").trim().replace(/^0+(?=\d+$)/u, ""), name]);
}

function sequenceFor(meeting) {
  const explicit = meeting.courseSequence ?? meeting.sequence;
  if (explicit !== undefined) return String(explicit);
  const prefix = `${meeting.term}-${meeting.courseId}-`;
  const suffix = `-${meeting.sourceRow}`;
  return meeting.sourceRow && meeting.sectionId?.startsWith(prefix) && meeting.sectionId.endsWith(suffix)
    ? meeting.sectionId.slice(prefix.length, -suffix.length) : "";
}

function append(index, key, value) {
  if (!index.has(key)) index.set(key, []);
  index.get(key).push(value);
}

export function indexTeacherTimetables(catalog, identities, links) {
  const teachers = new Map();
  const registeredNames = new Set();
  const sectionOwners = new Map();
  for (const row of identities) {
    if (!teachers.has(row.id)) {
      registeredNames.add(nameKey(row.display_name));
      teachers.set(row.id, {
        id: row.id, name: row.display_name, college: row.college_name,
        visible: publicStatuses.has(row.identity_status), schedules: [],
      });
    }
    if (!row.term_key) continue;
    const key = sectionKey(row.term_key, row.course_id, row.section_no, nameKey(row.teacher_name_snapshot ?? row.display_name));
    if (!sectionOwners.has(key)) sectionOwners.set(key, new Set());
    sectionOwners.get(key).add(row.id);
  }

  const linkedOwners = new Map();
  for (const { schedule_id: scheduleId, teacher_id: teacherId } of links) {
    append(linkedOwners, scheduleId, teacherId);
  }
  const source = new Map();
  const scheduledNames = new Set();
  const blocks = new Set(catalog.periods.map((period) => period.block));
  for (const meeting of catalog.schedules) {
    if (!Object.hasOwn(catalogTeachingTerms, meeting.term) ||
        !Number.isInteger(meeting.weekday) || meeting.weekday < 1 || meeting.weekday > 7 ||
        !blocks.has(meeting.block) || !meeting.weeks?.length) continue;
    const printedNames = printedTeacherNames(meeting.teacher);
    for (const key of printedNames.keys()) scheduledNames.add(key);
    const sequence = sequenceFor(meeting);
    const { academicTermKey, historical } = catalogTeachingTerms[meeting.term];
    const schedule = {
      id: meeting.id, term: meeting.term, title: meeting.title, courseId: meeting.courseId,
      termKey: academicTermKey, historical,
      weekday: meeting.weekday, block: meeting.block, weeks: meeting.weeks,
      timeText: meeting.timeText, location: [meeting.building, meeting.room].filter(Boolean).join(" "),
      sectionLabel: sequence ? `课序 ${sequence}` : "",
      classNames: meeting.classNames ?? "",
    };

    // Imported overlays cover the complete assignment for the meeting.
    const linked = linkedOwners.get(meeting.id);
    const assigned = linked?.filter(Boolean);
    if (assigned?.length) {
      for (const id of new Set(assigned)) teachers.get(id)?.schedules.push(schedule);
      continue;
    }

    const resolved = new Set();
    for (const [key, name] of printedNames) {
      const owners = !linked && sequence && sectionOwners.get(sectionKey(academicTermKey, meeting.courseId, sequence, key));
      if (owners && owners.size === 1) {
        const [id] = owners;
        if (!resolved.has(id)) {
          teachers.get(id).schedules.push(schedule);
          resolved.add(id);
        }
      } else {
        if (!source.has(key)) source.set(key, { key, name, schedules: [] });
        source.get(key).schedules.push(schedule);
      }
    }
  }
  // Some course listings name a teacher without a schedulable meeting.
  for (const course of catalog.courses ?? []) {
    for (const value of course.teachers) {
      for (const [key, name] of printedTeacherNames(value)) {
        if (!registeredNames.has(key) && !scheduledNames.has(key) && !source.has(key)) {
          source.set(key, { key, name, schedules: [] });
        }
      }
    }
  }
  return { periods: catalog.periods, teachers, source };
}

export function createTeacherTimetableStore(pool, catalogStore, { now = Date.now } = {}) {
  let cached;
  let pending;

  async function read() {
    if (cached && cached.expires > now()) return cached.value;
    pending ??= (async () => {
      const { courses } = await catalogStore.getCatalogCurrent();
      const snapshot = await catalogStore.getCatalogPublicSnapshot(courses.version, "full");
      const [identities, links] = await Promise.all([
        pool.query(`SELECT teacher.id, teacher.display_name, teacher.college_name, teacher.identity_status,
                           section.term_key, section.course_id, section.section_no, section.teacher_name_snapshot
                    FROM teachers AS teacher LEFT JOIN teacher_course_sections AS section
                    ON section.teacher_id = teacher.id AND section.record_status = 'current'`),
        pool.query(`SELECT schedule_id, CASE WHEN record_status = 'current' THEN teacher_id END AS teacher_id
                    FROM course_schedule_teachers WHERE catalog_id = $1
                    UNION
                    SELECT origin.schedule_id, CASE WHEN link.record_status = 'current' THEN link.teacher_id END
                    FROM catalog_schedule_origins AS origin
                    JOIN course_schedule_teachers AS link ON link.catalog_id = origin.origin_catalog_id
                      AND link.schedule_id = origin.schedule_id
                    WHERE origin.catalog_id = $1 AND NOT EXISTS (
                      SELECT 1 FROM course_schedule_teachers AS direct
                      WHERE direct.catalog_id = $1 AND direct.schedule_id = origin.schedule_id
                    )`, [snapshot.catalogId]),
      ]);
      const value = indexTeacherTimetables(JSON.parse(snapshot.fullText), identities.rows, links.rows);
      cached = { value, expires: now() + 15_000 };
      return value;
    })().finally(() => { pending = undefined; });
    return pending;
  }

  return {
    async searchUnlinkedTimetableNames(query) {
      const { source } = await read();
      const key = nameKey(query);
      return [...source.values()]
        .filter((item) => item.key.includes(key))
        .sort((a, b) => Number(b.key === key) - Number(a.key === key) || a.name.localeCompare(b.name, "zh-CN"))
        .map(({ key, name }) => ({ key, name }));
    },
    async getTeacherTimetable({ teacherId, sourceName }) {
      const { teachers, source, periods } = await read();
      if (teacherId) {
        const teacher = teachers.get(teacherId.toLowerCase());
        if (!teacher?.visible) return null;
        const { id, name, college, schedules } = teacher;
        return { teacherId: id, name, college, schedules: schedules.filter((meeting) => !meeting.historical), periods };
      }
      const record = source.get(nameKey(sourceName));
      if (!record) return null;
      return { sourceName: record.key, name: record.name, schedules: record.schedules.filter((meeting) => !meeting.historical), periods };
    },
  };
}
