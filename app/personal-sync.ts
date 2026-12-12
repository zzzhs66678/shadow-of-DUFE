export type PersonalProfile = {
  entranceYear: number;
  college: string;
  majorId: string;
  className: string;
};

export type PersonalPlan = {
  id: string;
  name: string;
  scheduleIds: string[];
};

export type PersonalActivity = {
  id: string;
  title: string;
  weekday: number;
  block: number;
  startTime?: string;
  endTime?: string;
  date?: string;
  repeat?: "none" | "weekly";
  location: string;
  notes: string;
  color: "red" | "blue" | "green" | "amber";
};

export type PersonalAssignment = {
  id: string;
  courseId: string;
  title: string;
  dueDate: string;
  notes: string;
  completed: boolean;
};

export type AcademicMeeting = {
  id: string;
  weekday: number;
  periods: number[];
  block: number;
  weeks: number[];
  weekText: string;
  timeText: string;
  campus: string;
  building: string;
  room: string;
};

export type AcademicSection = {
  id: string;
  courseCode: string;
  courseName: string;
  sectionCode: string;
  credits: string;
  property: string;
  category: string;
  assessmentType: string;
  teachers: string[];
  studyMode: string;
  selectionStatus: string;
  meetings: AcademicMeeting[];
};

export type AcademicExam = {
  id: string;
  courseCode: string;
  courseName: string;
  sectionCode: string;
  examType: string;
  date: string;
  startTime: string;
  endTime: string;
  campus: string;
  building: string;
  room: string;
  location: string;
  seat: string;
  examNumber?: string;
  status: string;
};

export type AcademicSnapshot = {
  schemaVersion: 1;
  id: string;
  academicYear: string;
  term: "fall" | "spring";
  termLabel: string;
  importedAt: string;
  sections: AcademicSection[];
  exams: AcademicExam[];
  examStatus?: "unavailable" | "stale";
};

export type AcademicTrainingPlanCategory = {
  code: string;
  name: string;
  requiredCredits: number | null;
  earnedCredits?: number | null;
  parentCode?: string | null;
};

export type AcademicTrainingPlanCourse = {
  courseCode: string;
  courseName: string;
  categoryCode: string;
  categoryName: string;
  attribute: "required" | "limited" | "elective" | "unknown";
  credits: number | null;
  completionStatus?: "passed" | "in_progress" | "failed" | "not_taken" | "unknown";
  completedTerm?: string;
  replacementCourseCodes: string[];
};

export type AcademicTrainingPlan = {
  schemaVersion: 1;
  planNumber: string;
  planName: string;
  majorCode: string;
  majorName: string;
  cohortYear: number;
  requiredCredits: number;
  earnedCredits?: number | null;
  categories: AcademicTrainingPlanCategory[];
  courses: AcademicTrainingPlanCourse[];
  importedAt: string;
};

export type PersonalSyncState = {
  profile: PersonalProfile | null;
  skipped: boolean;
  plans: PersonalPlan[];
  activePlanId: string;
  activities: PersonalActivity[];
  assignments: PersonalAssignment[];
  academicSnapshots: AcademicSnapshot[];
  trainingPlan: AcademicTrainingPlan | null;
  favoriteRooms: string[];
  recentRooms: string[];
  preferredTerm: "fall" | "spring";
  theme: "system" | "day" | "night";
};

export type PersonalSyncConflict = {
  scope:
    | "profile"
    | "plan"
    | "activity"
    | "assignment"
    | "academic"
    | "trainingPlan"
    | "settings";
  id?: string;
  local: unknown;
  remote: unknown;
};

export type PersonalSyncMetadata = {
  schemaVersion: 1;
  userId: string;
  revision: number;
  baseState: PersonalSyncState;
  pendingConflicts: PersonalSyncConflict[];
  syncedAt: string;
};

export type PersonalSyncResult = {
  state: PersonalSyncState;
  metadata: PersonalSyncMetadata;
  status: "downloaded" | "uploaded" | "unchanged" | "conflict";
};

type CloudSnapshot = {
  revision: number;
  state: PersonalSyncState;
  conflict?: boolean;
  deduplicated?: boolean;
};

const LEGACY_SYNC_METADATA_KEY = "dufesh:personal-sync:v1";
const SYNC_METADATA_PREFIX = "dufesh:personal-sync:v2:user";
const SYNC_RECOVERY_METADATA_PREFIX = "dufesh:personal-sync:v2:recovery:user";

type MetadataStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function syncMetadataKey(userId: string) {
  return `${SYNC_METADATA_PREFIX}:${encodeURIComponent(userId)}`;
}

function syncRecoveryMetadataKey(userId: string) {
  return `${SYNC_RECOVERY_METADATA_PREFIX}:${encodeURIComponent(userId)}`;
}

function unique(values: string[], limit?: number) {
  const result = [...new Set(values)];
  return typeof limit === "number" ? result.slice(0, limit) : result;
}

export function normalizeAcademicTrainingPlan(
  value: unknown,
): AcademicTrainingPlan | null {
  if (!value || typeof value !== "object") return null;
  const plan = value as Partial<AcademicTrainingPlan>;
  const validString = (input: unknown, maximum: number) =>
    typeof input === "string" && input.length > 0 && input.length <= maximum;
  if (
    plan.schemaVersion !== 1 ||
    !validString(plan.planNumber, 100) ||
    !validString(plan.planName, 240) ||
    !validString(plan.majorCode, 80) ||
    !validString(plan.majorName, 160) ||
    !Number.isInteger(plan.cohortYear) ||
    plan.cohortYear! < 2000 ||
    plan.cohortYear! > 2100 ||
    !Number.isFinite(plan.requiredCredits) ||
    plan.requiredCredits! <= 0 ||
    plan.requiredCredits! > 500 ||
    !Array.isArray(plan.categories) ||
    plan.categories.length > 100 ||
    !Array.isArray(plan.courses) ||
    plan.courses.length > 1_500 ||
    typeof plan.importedAt !== "string" ||
    Number.isNaN(Date.parse(plan.importedAt))
  ) {
    return null;
  }
  const categoryCodes = new Set<string>();
  const categories: AcademicTrainingPlanCategory[] = [];
  for (const category of plan.categories) {
    if (
      !category ||
      typeof category !== "object" ||
      !validString(category.code, 80) ||
      !validString(category.name, 160) ||
      (category.requiredCredits !== null &&
        category.requiredCredits !== undefined &&
        (!Number.isFinite(category.requiredCredits) ||
          category.requiredCredits < 0 ||
          category.requiredCredits > 500)) ||
      (category.earnedCredits !== undefined &&
        category.earnedCredits !== null &&
        (!Number.isFinite(category.earnedCredits) ||
          category.earnedCredits < 0 ||
          category.earnedCredits > 500)) ||
      (category.parentCode !== undefined &&
        category.parentCode !== null &&
        !validString(category.parentCode, 80)) ||
      categoryCodes.has(category.code)
    ) {
      return null;
    }
    categoryCodes.add(category.code);
    categories.push({
      code: category.code,
      name: category.name,
      requiredCredits: category.requiredCredits ?? null,
      earnedCredits: category.earnedCredits ?? null,
      parentCode: category.parentCode ?? null,
    });
  }
  if (
    categories.some(
      (category) =>
        category.parentCode === category.code ||
        (category.parentCode != null && !categoryCodes.has(category.parentCode)),
    )
  ) {
    return null;
  }
  const seenCourses = new Set<string>();
  const attributes = new Set(["required", "limited", "elective", "unknown"]);
  const completionStatuses = new Set([
    "passed",
    "in_progress",
    "failed",
    "not_taken",
    "unknown",
  ]);
  const courses: AcademicTrainingPlanCourse[] = [];
  for (const course of plan.courses) {
    if (
      !course ||
      typeof course !== "object" ||
      !validString(course.courseCode, 80) ||
      !validString(course.courseName, 200) ||
      !validString(course.categoryCode, 80) ||
      !validString(course.categoryName, 160) ||
      !attributes.has(course.attribute) ||
      (course.completionStatus !== undefined &&
        !completionStatuses.has(course.completionStatus)) ||
      (course.completedTerm !== undefined &&
        course.completedTerm !== "" &&
        !validString(course.completedTerm, 80)) ||
      (course.credits !== null &&
        (!Number.isFinite(course.credits) ||
          course.credits < 0 ||
          course.credits > 50)) ||
      !Array.isArray(course.replacementCourseCodes) ||
      course.replacementCourseCodes.length > 20 ||
      course.replacementCourseCodes.some(
        (code) => !validString(code, 80),
      )
    ) {
      return null;
    }
    const key = `${course.categoryCode}\u0000${course.courseCode}`;
    if (seenCourses.has(key)) return null;
    seenCourses.add(key);
    courses.push({
      ...course,
      completionStatus: course.completionStatus ?? "unknown",
      completedTerm: course.completedTerm ?? "",
      replacementCourseCodes: unique(course.replacementCourseCodes),
    });
  }
  const earnedCredits =
    plan.earnedCredits === undefined || plan.earnedCredits === null
      ? null
      : Number.isFinite(plan.earnedCredits) &&
          plan.earnedCredits >= 0 &&
          plan.earnedCredits <= 500
        ? plan.earnedCredits
        : Number.NaN;
  if (Number.isNaN(earnedCredits)) return null;
  return {
    schemaVersion: 1,
    planNumber: plan.planNumber!,
    planName: plan.planName!,
    majorCode: plan.majorCode!,
    majorName: plan.majorName!,
    cohortYear: plan.cohortYear!,
    requiredCredits: plan.requiredCredits!,
    earnedCredits,
    categories,
    courses,
    importedAt: plan.importedAt,
  };
}

function normalizeState(state: PersonalSyncState): PersonalSyncState {
  const plans =
    Array.isArray(state.plans) && state.plans.length > 0
      ? state.plans.map((plan) => ({
          ...plan,
          scheduleIds: unique(plan.scheduleIds).sort(),
        }))
      : [{ id: "default", name: "默认课表", scheduleIds: [] }];
  const activePlanId = plans.some((plan) => plan.id === state.activePlanId)
    ? state.activePlanId
    : plans[0].id;

  return {
    profile: state.profile ?? null,
    skipped: Boolean(state.skipped),
    plans,
    activePlanId,
    activities: Array.isArray(state.activities) ? state.activities : [],
    assignments: Array.isArray(state.assignments) ? state.assignments : [],
    academicSnapshots: Array.isArray(state.academicSnapshots)
      ? state.academicSnapshots
          .filter(
            (snapshot) =>
              snapshot?.schemaVersion === 1 &&
              typeof snapshot.id === "string" &&
              (snapshot.term === "fall" || snapshot.term === "spring"),
          )
          .filter(
            (snapshot, index, all) =>
              all.findIndex((item) => item.id === snapshot.id) === index,
          )
          .slice(-12)
      : [],
    trainingPlan: normalizeAcademicTrainingPlan(state.trainingPlan),
    favoriteRooms: unique(state.favoriteRooms ?? [], 100),
    recentRooms: unique(state.recentRooms ?? [], 50),
    preferredTerm: state.preferredTerm === "spring" ? "spring" : "fall",
    theme: ["day", "night"].includes(state.theme) ? state.theme : "system",
  };
}

function equal(left: unknown, right: unknown) {
  // API projections and local editors can insert the same fields in different
  // orders. Compare all values (including event clocks), not property order.
  const canonical = (value: unknown) => JSON.stringify(value, (_key, item) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(Object.keys(item).sort().map((key) => [key, item[key]]))
      : item);
  return canonical(left) === canonical(right);
}

function mergeInitialRecords<T extends { id: string }>(
  remote: T[],
  local: T[],
) {
  const result = remote.map((item) => structuredClone(item));
  const remoteIds = new Set(remote.map((item) => item.id));
  for (const item of local) {
    if (!remoteIds.has(item.id)) result.push(structuredClone(item));
  }
  return result;
}

export function mergeInitialPersonalState(
  localInput: PersonalSyncState,
  remoteInput: PersonalSyncState,
): PersonalSyncState {
  const local = normalizeState(localInput);
  const remote = normalizeState(remoteInput);
  const localPlans = new Map(local.plans.map((plan) => [plan.id, plan]));
  const plans = remote.plans.map((plan) => {
    const localPlan = localPlans.get(plan.id);
    return {
      ...structuredClone(plan),
      scheduleIds: unique([
        ...plan.scheduleIds,
        ...(localPlan?.scheduleIds ?? []),
      ]).sort(),
    };
  });
  const remotePlanIds = new Set(remote.plans.map((plan) => plan.id));
  plans.push(
    ...local.plans
      .filter((plan) => !remotePlanIds.has(plan.id))
      .map((plan) => structuredClone(plan)),
  );
  const activePlanId = plans.some(
    (plan) => plan.id === remote.activePlanId,
  )
    ? remote.activePlanId
    : plans.some((plan) => plan.id === local.activePlanId)
      ? local.activePlanId
      : plans[0].id;

  return normalizeState({
    profile: remote.profile ?? local.profile,
    skipped: remote.profile ? remote.skipped : local.skipped,
    plans,
    activePlanId,
    activities: mergeInitialRecords(remote.activities, local.activities),
    assignments: mergeInitialRecords(remote.assignments, local.assignments),
    academicSnapshots: mergeInitialRecords(
      remote.academicSnapshots,
      local.academicSnapshots,
    ),
    trainingPlan: remote.trainingPlan ?? local.trainingPlan,
    favoriteRooms: unique(
      [...remote.favoriteRooms, ...local.favoriteRooms],
      100,
    ),
    recentRooms: unique([...remote.recentRooms, ...local.recentRooms], 50),
    preferredTerm: remote.preferredTerm,
    theme: remote.theme,
  });
}

/** Bootstrap cache contains explicit additions, never a complete deletion base. */
export function mergeBootstrapPersonalState(
  partialLocalInput: PersonalSyncState,
  cloudInput: PersonalSyncState,
): PersonalSyncState {
  const local = normalizeState(partialLocalInput);
  const cloud = normalizeState(cloudInput);
  const localPlans = new Map(local.plans.map((plan) => [plan.id, plan]));
  const plans = cloud.plans.map((plan) => {
    const partial = localPlans.get(plan.id);
    return {
      ...structuredClone(plan),
      ...(partial && (partial.id !== "default" || partial.name !== "默认课表")
        ? { name: partial.name }
        : {}),
      scheduleIds: unique([...plan.scheduleIds, ...(partial?.scheduleIds ?? [])]).sort(),
    };
  });
  const cloudPlanIds = new Set(cloud.plans.map((plan) => plan.id));
  plans.push(...local.plans
    .filter((plan) => !cloudPlanIds.has(plan.id) &&
      (plan.id !== "default" || plan.name !== "默认课表" || plan.scheduleIds.length > 0))
    .map((plan) => structuredClone(plan)));
  const localActivePlan = localPlans.get(local.activePlanId);
  const explicitLocalPlan = local.activePlanId !== "default" || Boolean(localActivePlan?.scheduleIds.length);
  const activePlanId = explicitLocalPlan && plans.some((plan) => plan.id === local.activePlanId)
    ? local.activePlanId
    : cloud.activePlanId;
  const mergeRecords = <T extends { id: string }>(remote: T[], partial: T[]) => {
    const partialById = new Map(partial.map((item) => [item.id, item]));
    const remoteIds = new Set(remote.map((item) => item.id));
    return [
      ...remote.map((item) => structuredClone(partialById.get(item.id) ?? item)),
      ...partial.filter((item) => !remoteIds.has(item.id)).map((item) => structuredClone(item)),
    ];
  };
  // A fresh import supplies an explicit semester even when it is the default
  // fall value. Without that evidence, default settings keep the cloud choice.
  const explicitLocalTerm = local.preferredTerm !== "fall" ||
    local.academicSnapshots.some((snapshot) => snapshot.term === local.preferredTerm);
  return normalizeState({
    profile: local.profile ?? cloud.profile,
    skipped: local.profile ? local.skipped : cloud.skipped || local.skipped,
    plans,
    activePlanId,
    activities: mergeRecords(cloud.activities, local.activities),
    assignments: mergeRecords(cloud.assignments, local.assignments),
    academicSnapshots: mergeRecords(cloud.academicSnapshots, local.academicSnapshots),
    trainingPlan: local.trainingPlan ?? cloud.trainingPlan,
    favoriteRooms: unique([...local.favoriteRooms, ...cloud.favoriteRooms], 100),
    recentRooms: unique([...local.recentRooms, ...cloud.recentRooms], 50),
    preferredTerm: explicitLocalTerm ? local.preferredTerm : cloud.preferredTerm,
    theme: local.theme !== "system" ? local.theme : cloud.theme,
  });
}

function mergeRecordSet<T extends { id: string }>(
  scope: "plan" | "activity" | "assignment" | "academic",
  base: T[],
  local: T[],
  remote: T[],
  conflicts: PersonalSyncConflict[],
) {
  const baseById = new Map(base.map((item) => [item.id, item]));
  const localById = new Map(local.map((item) => [item.id, item]));
  const remoteById = new Map(remote.map((item) => [item.id, item]));
  const ids = new Set([
    ...baseById.keys(),
    ...localById.keys(),
    ...remoteById.keys(),
  ]);
  const result: T[] = [];

  for (const id of ids) {
    const original = baseById.get(id);
    const localItem = localById.get(id);
    const remoteItem = remoteById.get(id);
    const localChanged = !equal(localItem, original);
    const remoteChanged = !equal(remoteItem, original);

    let selected = original;
    if (localChanged && remoteChanged && !equal(localItem, remoteItem)) {
      conflicts.push({
        scope,
        id,
        local: structuredClone(localItem),
        remote: structuredClone(remoteItem),
      });
      selected = remoteItem;
    } else if (localChanged) {
      selected = localItem;
    } else if (remoteChanged) {
      selected = remoteItem;
    }

    if (selected !== undefined) result.push(structuredClone(selected));
  }
  return result;
}

function mergeAtomic<T>(
  scope: "profile" | "trainingPlan" | "settings",
  base: T,
  local: T,
  remote: T,
  conflicts: PersonalSyncConflict[],
) {
  const localChanged = !equal(local, base);
  const remoteChanged = !equal(remote, base);
  if (localChanged && remoteChanged && !equal(local, remote)) {
    conflicts.push({
      scope,
      local: structuredClone(local),
      remote: structuredClone(remote),
    });
    return structuredClone(remote);
  }
  if (localChanged) return structuredClone(local);
  if (remoteChanged) return structuredClone(remote);
  return structuredClone(base);
}

export function mergePersonalStateThreeWay(
  baseInput: PersonalSyncState,
  localInput: PersonalSyncState,
  remoteInput: PersonalSyncState,
) {
  const base = normalizeState(baseInput);
  const local = normalizeState(localInput);
  const remote = normalizeState(remoteInput);
  const conflicts: PersonalSyncConflict[] = [];
  const profileBundle = mergeAtomic(
    "profile",
    { profile: base.profile, skipped: base.skipped },
    { profile: local.profile, skipped: local.skipped },
    { profile: remote.profile, skipped: remote.skipped },
    conflicts,
  );
  const settings = mergeAtomic(
    "settings",
    {
      activePlanId: base.activePlanId,
      favoriteRooms: base.favoriteRooms,
      recentRooms: base.recentRooms,
      preferredTerm: base.preferredTerm,
      theme: base.theme,
    },
    {
      activePlanId: local.activePlanId,
      favoriteRooms: local.favoriteRooms,
      recentRooms: local.recentRooms,
      preferredTerm: local.preferredTerm,
      theme: local.theme,
    },
    {
      activePlanId: remote.activePlanId,
      favoriteRooms: remote.favoriteRooms,
      recentRooms: remote.recentRooms,
      preferredTerm: remote.preferredTerm,
      theme: remote.theme,
    },
    conflicts,
  );
  const trainingPlan = mergeAtomic(
    "trainingPlan",
    base.trainingPlan,
    local.trainingPlan,
    remote.trainingPlan,
    conflicts,
  );

  const merged = normalizeState({
    ...profileBundle,
    plans: mergeRecordSet(
      "plan",
      base.plans,
      local.plans,
      remote.plans,
      conflicts,
    ),
    activities: mergeRecordSet(
      "activity",
      base.activities,
      local.activities,
      remote.activities,
      conflicts,
    ),
    assignments: mergeRecordSet(
      "assignment",
      base.assignments,
      local.assignments,
      remote.assignments,
      conflicts,
    ),
    academicSnapshots: mergeRecordSet(
      "academic",
      base.academicSnapshots,
      local.academicSnapshots,
      remote.academicSnapshots,
      conflicts,
    ),
    trainingPlan,
    ...settings,
  });

  return { state: merged, conflicts };
}

function mutationId() {
  return `sync-${crypto.randomUUID()}`;
}

export function matchesPersonalSyncBase(state: PersonalSyncState, base: PersonalSyncState) {
  return equal(normalizeState(state), base);
}

// Local edits keep their short debounce, even when the tab is backgrounded.
// Passive reads only run in visible tabs and never overlap an in-flight sync.
export function schedulePersonalSync(
  signal: AbortSignal,
  pendingEdit: boolean,
  sync: () => Promise<void>,
  onFailure: () => void,
) {
  let timer: number | undefined;
  let running = false;
  let failures = 0;
  let earliestRefresh = Date.now() + 10_000;
  const idleDelay = () => 60_000 + Math.random() * 15_000;
  const schedule = (delay: number) => {
    window.clearTimeout(timer);
    if (signal.aborted || (document.hidden && !pendingEdit)) return;
    timer = window.setTimeout(run, delay);
  };
  async function run() {
    if (signal.aborted || running || (document.hidden && !pendingEdit)) return;
    running = true;
    pendingEdit = false;
    try {
      await sync();
      if (signal.aborted) return;
      failures = 0;
      earliestRefresh = Date.now() + 10_000;
      schedule(idleDelay());
    } catch {
      if (signal.aborted) return;
      onFailure();
      const retry = Math.min(300_000, 15_000 * 2 ** failures++ + Math.random() * 5_000);
      earliestRefresh = Date.now() + retry;
      schedule(retry);
    } finally {
      running = false;
    }
  }
  const resume = () => {
    if (running || pendingEdit) return;
    schedule(Math.max(250, earliestRefresh - Date.now()));
  };
  signal.addEventListener("abort", () => window.clearTimeout(timer), { once: true });
  document.addEventListener("visibilitychange", resume, { signal });
  window.addEventListener("online", resume, { signal });
  schedule(pendingEdit ? 1_500 : idleDelay());
}

async function readCloudSnapshot(userId: string, signal?: AbortSignal) {
  const response = await fetch("/api/auth/sync", {
    credentials: "same-origin",
    cache: "no-store",
    headers: { "X-Account-Owner": userId },
    signal,
  });
  if (response.status === 401 || response.status === 409) return null;
  if (!response.ok) throw new Error("cloud_sync_read_failed");
  const snapshot = (await response.json()) as CloudSnapshot;
  return { ...snapshot, state: normalizeState(snapshot.state) };
}

async function writeCloudSnapshot(
  userId: string,
  baseRevision: number,
  state: PersonalSyncState,
  signal?: AbortSignal,
) {
  const response = await fetch("/api/auth/sync", {
    method: "PUT",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", "X-Account-Owner": userId },
    body: JSON.stringify({
      mutationId: mutationId(),
      baseRevision,
      clientUpdatedAt: new Date().toISOString(),
      state: normalizeState(state),
    }),
    signal,
  });
  if (response.status === 401) return null;
  if (response.status !== 200 && response.status !== 409) {
    throw new Error("cloud_sync_write_failed");
  }
  const snapshot = (await response.json()) as CloudSnapshot & { error?: string };
  // A changed account is not a revision conflict. Never merge or retry it.
  if (response.status === 409 && snapshot.error === "account_changed") return null;
  if (response.status === 409 && !snapshot.conflict) throw new Error("cloud_sync_write_failed");
  return { ...snapshot, state: normalizeState(snapshot.state) };
}

function metadata(
  userId: string,
  snapshot: CloudSnapshot,
  pendingConflicts: PersonalSyncConflict[] = [],
): PersonalSyncMetadata {
  return {
    schemaVersion: 1,
    userId,
    revision: snapshot.revision,
    baseState: snapshot.state,
    pendingConflicts,
    syncedAt: new Date().toISOString(),
  };
}

export async function synchronizePersonalState({
  userId,
  localState,
  priorMetadata,
  localStatePresent = true,
  signal,
}: {
  userId: string;
  localState: PersonalSyncState;
  priorMetadata: PersonalSyncMetadata | null;
  localStatePresent?: boolean;
  signal?: AbortSignal;
}): Promise<PersonalSyncResult | null> {
  const local = normalizeState(localState);
  let remote = await readCloudSnapshot(userId, signal);
  if (!remote) return null;

  // A missing cache is not a user deletion. A retained synchronization base
  // must never turn bootstrap's default empty state into a destructive PUT.
  if (!localStatePresent) {
    return {
      state: remote.state,
      metadata: metadata(userId, remote),
      status: "downloaded",
    };
  }

  if (!priorMetadata || priorMetadata.userId !== userId) {
    const merged =
      remote.revision === 0
        ? local
        : mergeInitialPersonalState(local, remote.state);
    if (equal(merged, remote.state)) {
      return {
        state: remote.state,
        metadata: metadata(userId, remote),
        status: "downloaded",
      };
    }
    const written = await writeCloudSnapshot(
      userId,
      remote.revision,
      merged,
      signal,
    );
    if (!written) return null;
    if (written.conflict) {
      remote = written;
      const retriedState = mergeInitialPersonalState(local, remote.state);
      const retry = await writeCloudSnapshot(
        userId,
        remote.revision,
        retriedState,
        signal,
      );
      if (!retry) return null;
      if (retry.conflict) {
        throw new Error("cloud_sync_raced_twice");
      }
      return {
        state: retry.state,
        metadata: metadata(userId, retry),
        status: "uploaded",
      };
    }
    return {
      state: written.state,
      metadata: metadata(userId, written),
      status: "uploaded",
    };
  }

  // An idle tab must never write back a stale copy after another device edits.
  if (equal(local, priorMetadata.baseState)) {
    return {
      state: remote.state,
      metadata: metadata(userId, remote),
      status: equal(local, remote.state) ? "unchanged" : "downloaded",
    };
  }

  const merged = mergePersonalStateThreeWay(
    priorMetadata.baseState,
    local,
    remote.state,
  );
  if (merged.conflicts.length > 0) {
    return {
      state: merged.state,
      metadata: metadata(userId, remote, merged.conflicts),
      status: "conflict",
    };
  }
  if (equal(merged.state, remote.state)) {
    return {
      state: remote.state,
      metadata: metadata(userId, remote),
      status: equal(local, remote.state) ? "unchanged" : "downloaded",
    };
  }

  const written = await writeCloudSnapshot(
    userId,
    remote.revision,
    merged.state,
    signal,
  );
  if (!written) return null;
  if (!written.conflict) {
    return {
      state: written.state,
      metadata: metadata(userId, written),
      status: "uploaded",
    };
  }

  const retryMerge = mergePersonalStateThreeWay(
    remote.state,
    merged.state,
    written.state,
  );
  if (retryMerge.conflicts.length > 0) {
    return {
      state: retryMerge.state,
      metadata: metadata(userId, written, retryMerge.conflicts),
      status: "conflict",
    };
  }
  const retry = await writeCloudSnapshot(
    userId,
    written.revision,
    retryMerge.state,
    signal,
  );
  if (!retry) return null;
  if (retry.conflict) throw new Error("cloud_sync_raced_twice");
  return {
    state: retry.state,
    metadata: metadata(userId, retry),
    status: "uploaded",
  };
}

function parseStoredSyncMetadata(
  raw: string | null,
  userId: string,
): PersonalSyncMetadata | null {
  try {
    const parsed = JSON.parse(raw ?? "null") as
      | PersonalSyncMetadata
      | null;
    if (
      parsed?.schemaVersion !== 1 ||
      parsed.userId !== userId ||
      !userId.trim() ||
      !Number.isSafeInteger(parsed.revision) ||
      parsed.revision < 0 ||
      !parsed.baseState ||
      typeof parsed.baseState !== "object"
    ) {
      return null;
    }
    return {
      ...parsed,
      baseState: normalizeState(parsed.baseState),
      pendingConflicts: Array.isArray(parsed.pendingConflicts)
        ? parsed.pendingConflicts
        : [],
    };
  } catch {
    return null;
  }
}

function hasRecoverablePersonalState(state: PersonalSyncState) {
  return Boolean(
    state.profile ||
    state.skipped ||
    state.plans.length > 1 ||
    state.plans.some((plan) => plan.scheduleIds.length > 0) ||
    state.activities.length ||
    state.assignments.length ||
    state.academicSnapshots.length ||
    state.trainingPlan ||
    state.favoriteRooms.length ||
    state.recentRooms.length,
  );
}

function preserveSyncRecoveryMetadata(
  userId: string,
  raw: string | null,
  storage: MetadataStorage,
) {
  const candidate = parseStoredSyncMetadata(raw, userId);
  if (!candidate || !hasRecoverablePersonalState(candidate.baseState)) return;
  const recoveryKey = syncRecoveryMetadataKey(userId);
  const previous = parseStoredSyncMetadata(storage.getItem(recoveryKey), userId);
  // Keep one bounded, account-scoped last nonempty base. Empty sync results
  // cannot destroy this recovery source, and recovery always needs user action.
  if (!previous || candidate.revision > previous.revision) {
    try {
      storage.setItem(recoveryKey, raw!);
    } catch {
      // A full browser store must not prevent read-only cloud bootstrap.
    }
  }
}

export function loadPersonalSyncRecoveryMetadata(
  userId: string,
  storage: MetadataStorage = localStorage,
): PersonalSyncMetadata | null {
  try {
    return [
      storage.getItem(syncRecoveryMetadataKey(userId)),
      storage.getItem(syncMetadataKey(userId)),
      storage.getItem(LEGACY_SYNC_METADATA_KEY),
    ]
      .map((raw) => parseStoredSyncMetadata(raw, userId))
      .filter((candidate): candidate is PersonalSyncMetadata =>
        Boolean(candidate && hasRecoverablePersonalState(candidate.baseState)))
      .sort((left, right) => right.revision - left.revision)[0] ?? null;
  } catch {
    return null;
  }
}

export function loadPersonalSyncMetadata(
  userId: string,
  storage: MetadataStorage = localStorage,
): PersonalSyncMetadata | null {
  try {
    const key = syncMetadataKey(userId);
    const scoped = storage.getItem(key);
    const legacy = scoped === null
      ? storage.getItem(LEGACY_SYNC_METADATA_KEY)
      : null;
    const raw = scoped ?? legacy;
    const parsed = parseStoredSyncMetadata(raw, userId);
    if (!parsed) return null;
    preserveSyncRecoveryMetadata(userId, raw, storage);
    if (scoped === null && legacy !== null) {
      storage.setItem(key, legacy);
      storage.removeItem(LEGACY_SYNC_METADATA_KEY);
    }
    return parsed;
  } catch {
    return null;
  }
}

export function savePersonalSyncMetadata(
  value: PersonalSyncMetadata,
  storage: MetadataStorage = localStorage,
) {
  preserveSyncRecoveryMetadata(value.userId, storage.getItem(syncMetadataKey(value.userId)), storage);
  const legacy = storage.getItem(LEGACY_SYNC_METADATA_KEY);
  const ownedLegacy = parseStoredSyncMetadata(legacy, value.userId);
  if (ownedLegacy) preserveSyncRecoveryMetadata(value.userId, legacy, storage);
  preserveSyncRecoveryMetadata(value.userId, JSON.stringify(value), storage);
  storage.setItem(syncMetadataKey(value.userId), JSON.stringify(value));
  if (ownedLegacy) storage.removeItem(LEGACY_SYNC_METADATA_KEY);
}

export function clearPersonalSyncMetadata(
  userId?: string,
  storage: MetadataStorage = localStorage,
) {
  if (userId) {
    storage.removeItem(syncMetadataKey(userId));
    storage.removeItem(syncRecoveryMetadataKey(userId));
    const legacy = storage.getItem(LEGACY_SYNC_METADATA_KEY);
    if (parseStoredSyncMetadata(legacy, userId)) {
      storage.removeItem(LEGACY_SYNC_METADATA_KEY);
    }
  } else {
    storage.removeItem(LEGACY_SYNC_METADATA_KEY);
  }
}
