const links = {
  home: { label: "今日学习台", href: "/" },
  course: { label: "课程目录", href: "/?view=catalog" },
  timetable: { label: "我的课表", href: "/?view=schedule" },
  rooms: { label: "空教室查询", href: "/?view=rooms" },
  materials: { label: "学习资料", href: "/materials" },
};
const dayMs = 86_400_000;
const termStarts = { fall: Date.parse("2026-08-31"), spring: Date.parse("2027-03-01") };
const termLabels = { fall: "秋学期", spring: "春学期" };
const weekdays = ["日", "一", "二", "三", "四", "五", "六"];
const numeral = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };

const examples = {
  course: [
    "我想查一门课", "课程详情怎么找", "课程号是什么", "这门课是哪位老师讲的", "哪个老师上课",
    "查一下开课教师和上课时间", "老师是谁", "怎么查看课程安排", "上课的地点在哪", "哪天上课", "教学班怎么找", "我在哪里可以看授课教师",
  ],
  timetable: [
    "怎么把班级课程放进我的课表", "如何导入班级课程", "我的课表在哪里", "想把一门课加进课表",
    "班级课程怎么导入", "第一次用怎么导入课表", "可以帮我查我的课表吗", "我个人下一节有什么课", "课表有冲突怎么办",
  ],
  rooms: [
    "明天第三节哪里能自习", "查找空教室", "有没有没排课的教室", "哪有空闲的教室",
    "现在有空教室吗", "上午哪里可以自习", "教室一周排课表怎么看", "哪个教室晚上没课", "教学楼有没有空位", "自习室在哪", "哪里有地方看书", "找个地方学习",
  ],
  materials: [
    "到哪里找学习资料", "想找课件和讲义", "有没有往年试卷", "教材在哪里", "找复习资料",
    "学习资料下载", "上传资料", "在哪里找到课程题库", "我想找考试真题", "想看资料和习题",
  ],
  about: [
    "你是谁", "你好", "这个网站有什么用", "东财之影是什么", "校园助手能做什么", "你会什么",
    "这是学校官网吗", "你是不是官方的", "怎样使用这个网站", "下次课和作业截止时间怎么看",
  ],
};

export function normalize(text) {
  return text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

function features(text) {
  const clean = normalize(text);
  const counts = new Map();
  for (const width of [1, 2, 3]) {
    for (let i = 0; i <= clean.length - width; i++) {
      const gram = clean.slice(i, i + width);
      counts.set(gram, Math.min(2, (counts.get(gram) || 0) + 1));
    }
  }
  return counts;
}

const samples = Object.entries(examples).flatMap(([intent, texts]) => texts.map((text) => ({ intent, grams: features(text) })));
const frequencies = new Map();
for (const { grams } of samples) {
  for (const gram of grams.keys()) frequencies.set(gram, (frequencies.get(gram) || 0) + 1);
}
function vector(grams) {
  return new Map([...grams].filter(([gram]) => frequencies.has(gram)).map(([gram, count]) => [
    gram, count * (0.35 + 0.6 * (gram.length - 1)) * Math.log(1 + samples.length / frequencies.get(gram)),
  ]));
}
const magnitude = (weights) => Math.hypot(...weights.values());
const model = samples.map(({ intent, grams }) => {
  const weights = vector(grams);
  return { intent, weights, length: magnitude(weights) };
});

export function classify(question) {
  const query = vector(features(question));
  const length = magnitude(query);
  if (!length) return { intent: "unknown", confidence: 0 };
  const scores = new Map();
  for (const sample of model) {
    let dot = 0;
    for (const [gram, weight] of query) dot += weight * (sample.weights.get(gram) || 0);
    const score = dot / (sample.length * length);
    scores.set(sample.intent, Math.max(score, scores.get(sample.intent) || 0));
  }
  const [[intent, confidence], [, next]] = [...scores].sort((a, b) => b[1] - a[1]);
  return { intent: confidence >= 0.32 && confidence - next >= 0.055 ? intent : "unknown", confidence };
}

function response(title, text, source, extra = {}) {
  return { title, text, source, ...extra };
}

function dateISO(now) {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

function dayFromQuestion(question, now) {
  const today = Date.parse(dateISO(now));
  const explicit = question.match(/(?:(20\d{2})[-/.年])?(\d{1,2})[-/.月](\d{1,2})(?:日|号)?(?!\d)/u);
  if (explicit) {
    const year = Number(explicit[1] || dateISO(now).slice(0, 4));
    const month = Number(explicit[2]);
    const day = Number(explicit[3]);
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date.toISOString().slice(0, 10) : null;
  }
  const relative = [["后天", 2], ["明天", 1], ["今天", 0], ["现在", 0], ["昨天", -1]];
  const offset = relative.find(([word]) => question.includes(word));
  if (offset) return new Date(today + offset[1] * dayMs).toISOString().slice(0, 10);
  const weekly = question.match(/(下|本|这)?(?:周|星期|礼拜)([一二三四五六日天])/u);
  if (!weekly) return undefined;
  const currentDay = new Date(today).getUTCDay() || 7;
  const targetDay = numeral[weekly[2]] || 7;
  let delta = targetDay - currentDay;
  if (weekly[1] === "下" || (!weekly[1] && delta < 0)) delta += 7;
  return new Date(today + delta * dayMs).toISOString().slice(0, 10);
}

function blockFromQuestion(question, now, periods) {
  const explicit = question.match(/第?\s*(\d{1,2}|[一二三四五六七八九十])(?:\s*[-–至到]\s*(\d{1,2}|[一二三四五六七八九十]))?\s*节/u);
  if (explicit) {
    const first = numeral[explicit[1]] || Number(explicit[1]);
    const last = explicit[2] ? numeral[explicit[2]] || Number(explicit[2]) : first;
    const block = Math.ceil(first / 2);
    return first >= 1 && block <= periods.length && Math.ceil(last / 2) === block && last >= first ? block : null;
  }
  if (!question.includes("现在")) return undefined;
  const clock = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(now);
  return periods.find(({ time }) => {
    const [start, end] = time.match(/\d{2}:\d{2}/g) ?? [];
    return start <= clock && clock < end;
  })?.block ?? null;
}

function getTerm(date) {
  const day = Date.parse(date);
  for (const [term, start] of Object.entries(termStarts)) {
    const week = Math.floor((day - start) / (7 * dayMs)) + 1;
    if (week >= 1 && week <= 18) return { term, week, weekday: new Date(day).getUTCDay() || 7 };
  }
  return null;
}

function buildingFromQuestion(question, buildings) {
  const names = buildings.filter((building) => question.includes(building) || question.includes(building.replace(/楼$/u, "")));
  if (names.length === 1) return names[0];
  if (names.length > 1 || question.includes("所有楼") || question.includes("不限楼栋") || question.includes("全校")) return "*";
  return undefined;
}

function classroomHref({ date, block, building, term }) {
  const params = new URLSearchParams({ view: "rooms", "room-date": date, "room-block": String(block), "room-term": term });
  if (building) params.set("room-building", building);
  return "/?" + params;
}

function roomAnswer(question, catalog, previous, now) {
  const date = dayFromQuestion(question, now);
  const block = blockFromQuestion(question, now, catalog.periods);
  const building = buildingFromQuestion(question, catalog.buildings);
  if (/怎么|如何|怎么看|在哪查|如何使用/u.test(question) && date === undefined && block === undefined && !building) {
    return response("按日期和节次找空教室", "打开空教室查询，选择日期、节次和教学楼，再按楼层查看。点具体教室可以打开它的一周课表。空闲情况根据课程表推算，临时占用以现场为准。", links.rooms);
  }
  const context = { intent: "rooms", date: date === undefined ? previous?.date : date, block: block === undefined ? previous?.block : block, building: building ?? previous?.building };
  if (!context.date || !context.block) {
    const prompt = !context.date && !context.block ? "告诉我哪一天、哪一节" : !context.date ? "还需要一个有效的日期" : "还需要一个明确的节次";
    return response(prompt, "你可以说「明天第3节」或「12月7日第5节」。教学楼可以一起填写。", links.rooms, { context });
  }
  const semester = getTerm(context.date);
  if (!semester) return response("这个日期没有可用的学期排课", context.date + " 不在网站当前可查询的学期范围内。你可以换个日期，或查看学校通知。", links.rooms, { context });
  const { term, week, weekday } = semester;
  const groups = new Map();
  for (const row of catalog.schedules) {
    if (row.term !== term || !row.room || !catalog.buildings.includes(row.building) || (context.building && context.building !== "*" && row.building !== context.building)) continue;
    if (!groups.has(row.building)) groups.set(row.building, { rooms: new Set(), busy: new Set() });
    const group = groups.get(row.building);
    group.rooms.add(row.room);
    if (row.weekday === weekday && row.block === context.block && (!Array.isArray(row.weeks) || row.weeks.includes(week))) group.busy.add(row.room);
  }
  const candidates = [...groups].map(([name, group]) => [name, [...group.rooms].filter((room) => !group.busy.has(room)).sort((a, b) => a.localeCompare(b, "zh-CN", { numeric: true }))]);
  const picked = context.building === "*" ? undefined : context.building;
  const period = catalog.periods.find(({ block }) => block === context.block);
  const items = candidates.filter(([, rooms]) => rooms.length).map(([name, rooms]) => ({
    title: name + " · " + rooms.length + " 间排课空闲",
    detail: rooms.slice(0, 8).join("、") + (rooms.length > 8 ? " 等" : ""),
    href: classroomHref({ ...context, building: name, term }),
  }));
  return response(items.length ? "按排课推算的空教室" : "这个时段暂无匹配的空教室",
    context.date + "（周" + weekdays[weekday % 7] + "）｜第" + week + "教学周｜" + period.short + " " + period.time,
    { ...links.rooms, href: classroomHref({ ...context, building: picked, term }) },
    { items, note: "依据东财之影公开课表推算，临时调课、考试和现场占用请另行核实。", context });
}

function courseMatches(question, courses) {
  const normalized = normalize(question);
  const codes = new Set((question.match(/(?<![a-z\d])\d{8}[a-z]?(?![a-z\d])/gi) ?? []).map((code) => code.toUpperCase()));
  const exact = courses.filter(({ id }) => codes.has(id.toUpperCase()));
  if (exact.length) return exact;
  const names = courses.map((course) => [course, normalize(course.title)]).filter(([, title]) => title.length > 1 && normalized.includes(title));
  if (names.length) {
    const longest = Math.max(...names.map(([, title]) => title.length));
    return names.filter(([, title]) => title.length === longest).map(([course]) => course);
  }
  const fragment = normalize(question.replace(/请问|帮我|能不能|可以|课程号|的(?:老师|教师|上课时间|上课地点)|搜索|查一下|查找|查看|怎么|课程|是谁|在哪|上课|时间|老师|教师|安排|吗|？/gu, ""));
  return fragment.length >= 3 ? courses.filter((course) => normalize(course.title).includes(fragment)).slice(0, 6) : [];
}

function courseHref(courseId, meetingId) {
  const params = new URLSearchParams({ view: "catalog", course: courseId });
  if (meetingId) params.set("meeting", meetingId);
  return "/?" + params;
}

function courseAnswer(matches, question, catalog) {
  if (!matches.length) return response("按课程名或课程号查课", "打开课程目录搜索课程名，再进入具体教学班查看老师、上课时段和教室。也可以把课程名或课程号发给我。", links.course);
  if (matches.length > 1) return response("找到几门相近的课程", "请确认课程号或开课学院，再查询具体教学班。", links.course, {
    items: matches.slice(0, 6).map((course) => ({ title: course.title, detail: course.id + " · " + course.college, href: courseHref(course.id) })),
  });
  const [course] = matches;
  let rows = catalog.schedules.filter((row) => row.courseId === course.id);
  if (question.includes("秋学期")) rows = rows.filter((row) => row.term === "fall");
  if (question.includes("春学期")) rows = rows.filter((row) => row.term === "spring");
  const teacherMatches = rows.filter((row) => row.teacher && question.includes(row.teacher));
  if (teacherMatches.length) rows = teacherMatches;
  const groups = new Map();
  for (const row of rows) {
    const key = row.sectionId || row.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  const items = [...groups.values()].slice(0, 4).map((meetings) => {
    const [first] = meetings;
    const sequence = first.sectionId?.split("-").at(2);
    return {
      title: [first.teacher, termLabels[first.term], sequence && "课序 " + sequence].filter(Boolean).join(" · "),
      detail: meetings.map((row) => [row.timeText, [row.building, row.room].filter(Boolean).join(" ")].filter(Boolean).join("｜")).join("\n"),
      href: courseHref(course.id, first.id),
    };
  });
  return response(course.title, [course.id, course.college, course.credits && course.credits + " 学分"].filter(Boolean).join("｜"),
    { label: "查看课程与全部教学班", href: courseHref(course.id) },
    { items, note: !items.length ? "当前公开目录没有匹配的上课时段。" : groups.size > items.length ? "展示前 " + items.length + " 个教学班，共 " + groups.size + " 个。请按课序号和有效周次核对。" : "添加课表前，请核对课序号和有效周次。" });
}

function courseNameFromMaterial(question, courses) {
  return courseMatches(question.replace(/教材|讲义|课件|题库|试卷|资料|真题|习题|复习|获取|有没有|哪里|可以|下载|找/gu, ""), courses)[0];
}

export async function answer(question, { getCatalog, getMaterials, context, intentHint, now = new Date() }) {
  const input = question.normalize("NFKC").trim();
  const classified = intentHint ? { intent: intentHint } : classify(input);
  const isRoomFollowup = context?.intent === "rooms" &&
    /^(?:那|换成|想看|改成|选)?(?:20\d{2}[-年]|\d{1,2}月|[今明昨后]天|现在|第?[0-9一二三四五六七八九十]+节|[^\s，。？！]{1,10}楼|不限楼栋|所有楼)/u.test(input);
  const isRoom = /空教室|自习|教室.{0,5}(空|没课)|排课空闲|(?:哪里|哪儿|地方).{0,4}看书/u.test(input) || isRoomFollowup;
  const isPersonal = /我的.{0,4}(课表|下一节)|个人.{0,4}(课表|下一节)|我.{0,2}下一节|导入.{0,4}(班级|课表)|课表.{0,5}冲突/u.test(input);
  const isMaterial = /课件|讲义|教材|真题|试卷|资料|题库|习题/u.test(input);
  if (isRoom) return roomAnswer(input, await getCatalog(), isRoomFollowup || context?.intent === "rooms" ? context : null, now);
  if (/下一节/u.test(input) && isPersonal) return response("在今日学习台查看下一节课", "打开今日学习台查看当天安排和下一节课。如果页面还没有显示课程，请先到「我的课表」导入或手动添加课程。", links.home, {
    note: "个人安排只在你打开网站时可见。",
  });
  if (isPersonal || classified.intent === "timetable") {
    return response("把班级课程加到课表", "打开「我的课表」→「导入班级课程」，选定实际班级后先核对再导入。也可以在课程目录手动选择具体教学班。你自己的下一节课和日程在今日学习台查看。", links.timetable, {
      note: "助手仅检索公开数据，个人课表由你在网站里查看和编辑。",
    });
  }
  if (isMaterial || classified.intent === "materials") {
    const catalog = await getCatalog();
    const course = courseNameFromMaterial(input, catalog.courses);
    const all = course ? await getMaterials() : [];
    const items = all.filter((material) => material.courseIds?.includes(course?.id) || material.courseTitle === course?.title)
      .slice(0, 5).map(({ name, kind, id }) => ({ title: name, detail: kind, href: "/materials/" + encodeURIComponent(id) }));
    return response(course ? course.title + " · 学习资料" : "在学习资料页找课件和复习资料",
      items.length ? "公开目录中找到以下文件，可以打开详情查看。" : course ? "公开目录没有查到匹配文件。可到资料页用课程名或教师名再查找。" : "打开学习资料页按课程名、教师或关键字检索。也可以把课程名发给我，例如「Python网络数据抓取的课件」。", links.materials, { items });
  }
  if (classified.intent === "rooms") return roomAnswer(input, await getCatalog(), context, now);
  if (classified.intent === "about" && !/查|在哪|哪天|上课|学分/u.test(input)) return response("我是东财之影校园学习助手", "我可以查看公开课程和资料目录，按课表推算空教室，也能帮你找到个人课表和今日学习台的操作入口。", links.home);
  const catalog = await getCatalog();
  const matches = courseMatches(input, catalog.courses);
  if (matches.length || classified.intent === "course") return courseAnswer(matches, input, catalog);
  return response("可以换个问法问我", "试试发一个课程名、课序号，或说「明天第3节哪有空教室」。我也能告诉你在哪里导入课表和找学习资料。", links.home);
}
