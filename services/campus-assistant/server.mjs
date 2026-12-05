import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { answer } from "../../public/assistant/engine.mjs";

const modelName = "Qwen2.5-0.5B-Instruct";
const origin = process.env.ASSISTANT_ORIGIN || "https://dufesh.cn";
const inferenceUrl = (process.env.ASSISTANT_MODEL_URL || "http://dufesh-assistant-model:8080") + "/v1/chat/completions";
const dataPath = process.env.ASSISTANT_DATA_DIR || "/data";
const [catalog, manifest] = await Promise.all(["course-data.json", "resource-manifest.json"].map(async (name) =>
  JSON.parse(await readFile(dataPath + "/" + name, "utf8"))));
const catalogOptions = { getCatalog: async () => catalog, getMaterials: async () => manifest.materials };
const rateLimits = new Map();
let inFlight = false;
let nextGlobalRequest = 0;

function admitted(ip) {
  const now = Date.now();
  if (inFlight || now < nextGlobalRequest) return false;
  for (const [key, { until }] of rateLimits) {
    if (now >= until) rateLimits.delete(key);
  }
  const previous = rateLimits.get(ip);
  if (previous?.count >= 10 || (!previous && rateLimits.size >= 500)) return false;
  rateLimits.set(ip, { count: (previous?.count ?? 0) + 1, until: previous?.until ?? now + 60_000 });
  nextGlobalRequest = now + 800;
  return true;
}

function reply(response, status, payload) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  response.end(JSON.stringify(payload));
}

async function readBody(request) {
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > 4096) throw new Error("Oversized input");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function roomContext(raw) {
  if (raw?.intent !== "rooms") return undefined;
  return {
    intent: "rooms",
    date: typeof raw.date === "string" && /^\d{4}-\d{2}-\d{2}$/u.test(raw.date) ? raw.date : undefined,
    block: Number.isInteger(raw.block) && raw.block > 0 && raw.block <= catalog.periods.length ? raw.block : undefined,
    building: raw.building === "*" || catalog.buildings.includes(raw.building) ? raw.building : undefined,
  };
}

function word(value) {
  return JSON.stringify(value);
}
function alternative(values) {
  return values.length === 1 ? word(values[0]) : "(" + values.map(word).join(" | ") + ")";
}

function groundedPlan(question, result) {
  const items = result.items ?? [];
  const facts = items.slice(0, 3).map(({ title, detail }) => title + "｜" + detail).join("\n");
  if (result.context?.intent === "rooms" && items.length) {
    const [date] = result.text.split("｜");
    const evidence = items.slice(0, 2).map(({ title, detail }) => {
      const [building, count] = title.split(" · ");
      const rooms = detail.replace(/ 等$/u, "").split("、").slice(0, 3).join("、");
      return building + (rooms ? "可先看 " + rooms + " 等。" : "有" + count + "。");
    });
    return {
      prompt: date + "\n" + evidence.join("\n"),
      segments: [["按排课推算，", "可查看以下教室："], evidence],
    };
  }
  if (result.source.href.startsWith("/?view=catalog&course=") && items.length) {
    const onlyTeacher = /老师|教师|谁教|谁讲|谁上|谁授课/u.test(question) && !/何时|时间|哪天|几时|地点|哪儿|哪里|几点/u.test(question);
    const lines = items.slice(0, 3).map(({ title, detail }) => {
      const [teacher, term] = title.split(" · ");
      const [firstMeeting] = detail.split("\n");
      return onlyTeacher ? teacher + "授课。" : teacher + "，" + term + " " + firstMeeting + "。";
    });
    return {
      prompt: result.title + "\n" + (onlyTeacher ? lines.join("\n") : facts),
      segments: [onlyTeacher ? ["公开课表显示，", "其中一个教学班由"] : ["公开课表中，", "教学班记录为："], lines],
    };
  }
  if (result.source.href === "/materials" && items.length) {
    const files = items.filter(({ title }) => title.length <= 70).slice(0, 3).map(({ title }) => "「" + title + "」");
    if (!files.length) return undefined;
    return {
      prompt: result.title + "\n" + facts,
      segments: [["公开资料中找到了", "你可以先查看"], files, ["。"]],
    };
  }
  if (result.source.href === "/?view=schedule") {
    return {
      prompt: result.text,
      segments: [["可以在「我的课表」中导入。", "先打开「我的课表」。"],
        ["选择「导入班级课程」，选好班级后核对再保存。", "选好实际班级后确认导入，也可以手动添加具体教学班。"]],
    };
  }
  return undefined;
}

async function askModel(question, evidence, grammar, signal, maxTokens = 80) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(20_000)]);
  const response = await fetch(inferenceUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    signal: deadline,
    body: JSON.stringify({
      model: modelName,
      stream: false,
      temperature: 0.2,
      max_tokens: maxTokens,
      grammar,
      messages: [
        { role: "user", content: "依据资料简短回答。问：" + question + "\n资料：" + evidence },
      ],
    }),
  });
  if (!response.ok) throw new Error("Model unavailable");
  const output = await response.json();
  const choice = output.choices?.[0];
  const text = choice?.message?.content?.trim();
  if (choice?.finish_reason !== "stop" || !text || !(output.usage?.completion_tokens > 0)) {
    throw new Error("Incomplete inference");
  }
  return text;
}

function groundedOutput(text, sequence) {
  let offsets = new Set([0]);
  for (const alternatives of sequence) {
    offsets = new Set([...offsets].flatMap((offset) => alternatives
      .filter((value) => text.startsWith(value, offset)).map((value) => offset + value.length)));
  }
  return sequence.length > 0 && offsets.has(text.length);
}

const intents = ["course", "timetable", "rooms", "materials", "about", "unknown"];
const tooSensitive = /(?:验证码|密码|口令|会话令牌|身份证号)\s*[:：=]\s*\S|1[3-9]\d{9}|[\w.+-]+@[\w.-]+\.[a-z]{2,}/iu;
const server = createServer({ requestTimeout: 30_000, headersTimeout: 5000, maxHeaderSize: 8192 }, async (request, response) => {
  if (request.url !== "/assistant/api/answer") return reply(response, 404, { error: "not_found" });
  if (request.method !== "POST") return reply(response, 405, { error: "method" });
  if (request.headers.origin !== origin || !/^application\/json(?:;|$)/iu.test(request.headers["content-type"] ?? "")) {
    return reply(response, 403, { error: "origin_or_content_type" });
  }
  let body;
  try { body = await readBody(request); } catch { return reply(response, 400, { error: "invalid_json" }); }
  const question = typeof body?.question === "string" ? body.question.normalize("NFKC").trim() : "";
  if (!question || question.length > 240) return reply(response, 400, { error: "question_length" });
  if (tooSensitive.test(question)) return reply(response, 422, { error: "private_input" });
  const ip = String(request.headers["x-forwarded-for"] || request.socket.remoteAddress).slice(0, 64);
  if (!admitted(ip)) return reply(response, 429, { error: "busy" });

  inFlight = true;
  const cancellation = new AbortController();
  const timer = setTimeout(() => cancellation.abort(), 23_000);
  response.once("close", () => cancellation.abort());
  try {
    const options = { ...catalogOptions, context: roomContext(body.context) };
    let result = await answer(question, options);
    if (result.title === "可以换个问法问我") {
      const hint = await askModel(question, "按语义分类。course 课程；timetable 个人课表；rooms 空教室；materials 学习资料；about 网站；unknown 其他。只输出一项。", "root ::= " + alternative(intents), cancellation.signal, 8);
      if (intents.includes(hint) && hint !== "unknown") result = await answer(question, { ...options, intentHint: hint });
    }
    const plan = groundedPlan(question, result);
    if (!plan) return reply(response, 200, { ...result, mode: "catalog" });
    const grammar = "root ::= " + plan.segments.map(alternative).join(" ");
    const summary = await askModel(question, plan.prompt, grammar, cancellation.signal).catch(() => "");
    if (!groundedOutput(summary, plan.segments)) return reply(response, 200, { ...result, mode: "catalog" });
    return reply(response, 200, { ...result, summary, model: modelName, mode: "model" });
  } catch {
    if (!response.destroyed) reply(response, 503, { error: "model_unavailable" });
  } finally {
    clearTimeout(timer);
    inFlight = false;
  }
});
server.listen(Number(process.env.PORT || 18144), "0.0.0.0");
