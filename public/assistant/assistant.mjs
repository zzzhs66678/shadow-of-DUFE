import { answer } from "./engine.mjs";

const form = document.getElementById("ask");
const input = document.getElementById("question");
const send = document.getElementById("send");
const history = document.getElementById("history");
const reset = document.getElementById("reset");
const prompts = document.getElementById("prompts");
let context;
let running = false;

function sharedJson(url, validate) {
  let pending;
  return () => pending ??= fetch(url, { credentials: "omit", signal: AbortSignal.timeout(8000) })
    .then((res) => {
      if (!res.ok) throw new Error("Data unavailable");
      return res.json();
    })
    .then((data) => {
      if (!validate(data)) throw new Error("Unexpected data format");
      return data;
    })
    .catch((error) => { pending = undefined; throw error; });
}

const getCatalog = sharedJson("/data/course-data.json", (data) =>
  ["courses", "schedules", "periods", "buildings"].every((key) => Array.isArray(data?.[key])));
const getMaterialManifest = sharedJson("/data/resource-manifest.json", (data) => Array.isArray(data?.materials));

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}
function addMessage(result) {
  const item = element("article", "message assistant");
  item.append(element("h2", "", result.title));
  if (result.mode === "model" && result.summary) {
    item.append(element("p", "summary", result.summary), element("p", "model", result.model + " · 依据东财之影公开资料"));
  }
  item.append(element("p", "", result.text));
  if (result.items?.length) {
    const list = element("ul", "results");
    for (const { title, detail, href } of result.items) {
      const row = element("li");
      const link = element("a");
      link.href = href;
      link.append(element("strong", "", title));
      if (detail) link.append(element("small", "", detail));
      row.append(link);
      list.append(row);
    }
    item.append(list);
  }
  if (result.note) item.append(element("p", "note", result.note));
  const source = element("a", "source", result.source.label + " ↗");
  source.href = result.source.href;
  item.append(source);
  history.append(item);
  return item;
}

async function ask(question) {
  if (!question || running) return;
  running = true;
  send.disabled = true;
  reset.disabled = true;
  reset.hidden = false;
  prompts.hidden = true;
  input.value = "";
  history.append(element("p", "message user", question));
  const status = element("p", "message assistant", "正在查询公开数据并组织回答…");
  history.append(status);
  try {
    const result = await getAnswer(question);
    context = result.context;
    status.remove();
    const message = addMessage(result);
    if (message.getBoundingClientRect().top > window.innerHeight - 165) message.scrollIntoView({ block: "start" });
  } catch {
    status.remove();
    addMessage({
      title: "暂时读不到公开目录",
      text: "可稍后再试，或直接打开东财之影查看。",
      source: { label: "打开东财之影", href: "/" },
    });
    input.value = question;
  } finally {
    input.setCustomValidity("");
    running = false;
    send.disabled = false;
    reset.disabled = false;
  }
}

async function getAnswer(question) {
  try {
    const response = await fetch("./api/answer", {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "omit",
      signal: AbortSignal.timeout(25_000),
      body: JSON.stringify({ question, context }),
    });
    if (response.status === 422) {
      return {
        title: "请去掉个人信息再提问",
        text: "你可以直接发送课程名、教学楼和节次。密码、验证码和联系方式无需提供。",
        source: { label: "打开东财之影", href: "/" },
      };
    }
    if (response.ok) return await response.json();
  } catch {
    // The authoritative public catalog is also available without inference.
  }
  return answer(question, {
    context,
    getCatalog,
    getMaterials: async () => (await getMaterialManifest()).materials,
  });
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const question = input.value.trim();
  if (!question) {
    input.setCustomValidity("请输入问题。");
    input.reportValidity();
    return;
  }
  void ask(question);
});
input.addEventListener("input", () => input.setCustomValidity(""));
input.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || event.shiftKey || event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  form.requestSubmit();
});
for (const button of prompts.querySelectorAll("button")) {
  button.addEventListener("click", () => {
    input.focus({ preventScroll: true });
    void ask(button.lastChild.textContent.trim());
  });
}
reset.addEventListener("click", () => {
  history.replaceChildren();
  context = undefined;
  reset.hidden = true;
  prompts.hidden = false;
  input.value = "";
  input.setCustomValidity("");
  input.focus();
});
