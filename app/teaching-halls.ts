export const teachingHalls = ["之远楼", "笃行楼", "书音楼", "播慧楼", "砺金楼"];

export function teachingHall(building: string) {
  const name = building.split(" · ").at(-1)?.trim() ?? "";
  return teachingHalls.find((hall) => name === hall || name.startsWith(hall + "(") || name.startsWith(hall + "（"));
}
