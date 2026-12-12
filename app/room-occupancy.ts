// Public room queries cover these four campus time slots. A meeting's block
// records its start only, so a single meeting can occupy multiple slots.
const blockPeriods = [[1, 2], [3, 4], [5, 6, 7], [8, 9, 10]];
type RoomLesson = { block: number; periods?: readonly number[] };

function lessonPeriods(lesson: RoomLesson) {
  return lesson.periods?.length ? lesson.periods : blockPeriods[lesson.block - 1];
}

export function occupiesRoomBlock(lesson: RoomLesson, block: number) {
  const selected = blockPeriods[block - 1];
  return Boolean(selected && lessonPeriods(lesson)?.some((period) => selected.includes(period)));
}

/** Input is one room's meetings for one specific teaching date. */
export function roomBlockUse<T extends RoomLesson>(lessons: readonly T[], block: number) {
  const last = blockPeriods[block - 1]?.at(-1);
  if (!last) return null;
  let nextPeriod: number | undefined;
  let unknown = false;
  for (const lesson of lessons) {
    if (occupiesRoomBlock(lesson, block)) return { lesson, nextPeriod: undefined };
    const periods = lessonPeriods(lesson);
    if (!periods?.length) unknown = true;
    for (const period of periods ?? []) {
      if (!Number.isInteger(period) || period < 1 || period > 14) unknown = true;
      else if (period > last && (!nextPeriod || period < nextPeriod)) nextPeriod = period;
    }
  }
  return unknown ? null : { lesson: undefined, nextPeriod };
}

export function indexRoomSchedules<T extends { term: string; building: string; room: string }>(
  schedules: readonly T[], buildings: readonly string[], term: string,
) {
  const schedulesByRoom = new Map<string, T[]>();
  const roomsByBuilding = new Map<string, string[]>();
  for (const item of schedules) {
    if (item.term !== term || !buildings.includes(item.building) || !item.room) continue;
    const key = `${item.building}|${item.room}`;
    const existing = schedulesByRoom.get(key);
    if (existing) {
      existing.push(item);
    } else {
      schedulesByRoom.set(key, [item]);
      const rooms = roomsByBuilding.get(item.building) ?? [];
      rooms.push(item.room);
      roomsByBuilding.set(item.building, rooms);
    }
  }
  for (const rooms of roomsByBuilding.values()) {
    rooms.sort((a, b) => a.localeCompare(b, "zh-CN", { numeric: true }));
  }
  return { schedulesByRoom, roomsByBuilding };
}
