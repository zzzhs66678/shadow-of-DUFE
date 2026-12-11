import { clientAddress } from "./request-security.mjs";
import { parseCookies } from "./cookies.mjs";
import { isOpaqueToken, tokenDigest } from "./tokens.mjs";
import {
  validateTeacherReviewCommentCreate,
  validateTeacherReviewCommentUpdate,
  validateTeacherReviewDelete,
  validateTeacherReviewWrite,
} from "./teacher-review-contract.mjs";

const STABLE_COURSE_KEY = /^[A-Za-z0-9:_-]+$/u;

function sendJson(response, statusCode, body, { privateResponse = false, cacheControl } = {}) {
  response.statusCode = statusCode;
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.setHeader(
    "Cache-Control",
    cacheControl ?? (privateResponse ? "no-store, private" : "public, max-age=60, stale-while-revalidate=300"),
  );
  if (privateResponse) response.setHeader("Pragma", "no-cache");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.end(JSON.stringify(body));
}

function methodNotAllowed(response, allow) {
  response.setHeader("Allow", allow);
  sendJson(response, 405, { error: "method_not_allowed" });
}

function isUuid(value) {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value);
}

function encodeCursor(value) {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

function decodeCursor(value, fields) {
  if (!value) return null;
  if (value.length > 512 || !/^[A-Za-z0-9_-]+$/u.test(value)) return undefined;
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
    if (Object.keys(parsed).sort().join("|") !== [...fields].sort().join("|")) return undefined;
    if (fields.some((field) => typeof parsed[field] !== "string")) return undefined;
    if (!isUuid(parsed.id)) return undefined;
    return parsed;
  } catch {
    return undefined;
  }
}

function boundedText(value, maxLength) {
  const text = String(value ?? "").normalize("NFKC").trim();
  return text.length <= maxLength ? text : null;
}

function trustedOrigin(request, allowedOrigins) {
  const origin = request.headers.origin;
  return typeof origin === "string" && allowedOrigins.has(origin);
}


async function readJsonBody(request, maxBytes = 16_384) {
  const contentType = String(request.headers["content-type"] ?? "")
    .split(";", 1)[0]
    .trim()
    .toLowerCase();
  if (contentType !== "application/json") return null;
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) return null;
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return null;
  }
}

async function optionalSession(request, store, config) {
  const token = parseCookies(request.headers.cookie).get(config.sessionCookie);
  if (!isOpaqueToken(token)) return null;
  return store.getActiveSession(tokenDigest(token, config.tokenPepper));
}

async function writeRateAllowed(request, userId, rateLimiters, config) {
  const accountLimiter = rateLimiters.teacherReviewWrite ?? rateLimiters.write;
  const networkLimiter = rateLimiters.teacherReviewIp ?? rateLimiters.write;
  const userKey = tokenDigest(`teacher-review:user:${userId}`, config.tokenPepper);
  const ipKey = tokenDigest(
    `teacher-review:ip:${clientAddress(request, config)}`,
    config.tokenPepper,
  );
  if (!(await accountLimiter.consume(userKey))) return false;
  return networkLimiter.consume(ipKey);
}

function withoutCursor(item) {
  const result = { ...item };
  delete result.cursor;
  return result;
}

function handleCommunityWriteError(error, response) {
  if (error?.code === "COMMUNITY_POSTING_FORBIDDEN" || error?.code === "COMMUNITY_ACTION_FORBIDDEN") {
    sendJson(response, 403, { error: error.code === "COMMUNITY_POSTING_FORBIDDEN" ? "community_posting_forbidden" : "community_action_forbidden" }, { privateResponse: true });
    return true;
  }
  if (["COMMUNITY_CONTENT_UNAVAILABLE", "COMMUNITY_REPLY_TARGET_UNAVAILABLE"].includes(error?.code)) {
    sendJson(response, 409, { error: "community_content_unavailable" }, { privateResponse: true });
    return true;
  }
  if (error?.code === "COMMUNITY_VERSION_CONFLICT") {
    sendJson(response, 409, { error: "community_version_conflict", currentVersion: error.currentVersion }, { privateResponse: true });
    return true;
  }
  return false;
}

export function createTeacherRequestHandler({ store, config, rateLimiters }) {
  return async function handleTeacherRequest(request, response, url) {
    if (!url.pathname.startsWith("/api/teachers")) return false;

    if (url.pathname === "/api/teachers/colleges") {
      if (request.method !== "GET") {
        methodNotAllowed(response, "GET");
        return true;
      }
      if (url.searchParams.size) {
        sendJson(response, 400, { error: "invalid_teacher_colleges_query" });
        return true;
      }
      sendJson(response, 200, { items: await store.listPublicTeacherColleges() });
      return true;
    }

    if (url.pathname === "/api/teachers/timetable") {
      if (request.method !== "GET") {
        methodNotAllowed(response, "GET");
        return true;
      }
      const query = boundedText(url.searchParams.get("q"), 64);
      const sourceName = boundedText(url.searchParams.get("sourceName"), 160);
      const teacherId = url.searchParams.get("teacherId");
      if (url.searchParams.size !== 1 || (!query && !sourceName && !isUuid(teacherId))) {
        sendJson(response, 400, { error: "invalid_teacher_timetable_query" });
        return true;
      }
      const cache = { cacheControl: "public, max-age=15" };
      try {
        if (query) {
          sendJson(response, 200, { items: await store.searchUnlinkedTimetableNames(query) }, cache);
        } else {
          const timetable = await store.getTeacherTimetable({ teacherId, sourceName });
          sendJson(response, timetable ? 200 : 404, timetable ?? { error: "teacher_timetable_not_found" }, cache);
        }
      } catch (error) {
        if (!String(error?.code).startsWith("CATALOG_")) throw error;
        sendJson(response, 503, { error: "teacher_timetable_unavailable" });
      }
      return true;
    }

    if (url.pathname === "/api/teachers/by-schedule") {
      if (request.method !== "GET") {
        methodNotAllowed(response, "GET");
        return true;
      }
      const keys = [...url.searchParams.keys()];
      const catalogId = boundedText(url.searchParams.get("catalogId"), 80);
      const scheduleId = boundedText(url.searchParams.get("scheduleId"), 160);
      const validKeys = keys.length === 2 &&
        new Set(keys).size === 2 &&
        keys.every((key) => key === "catalogId" || key === "scheduleId");
      if (
        !validKeys ||
        !catalogId ||
        !scheduleId ||
        !STABLE_COURSE_KEY.test(catalogId) ||
        !STABLE_COURSE_KEY.test(scheduleId)
      ) {
        sendJson(response, 400, { error: "invalid_teacher_schedule_query" });
        return true;
      }
      const teachers = await store.listPublicTeachersBySchedule({ catalogId, scheduleId });
      sendJson(response, 200, { items: teachers });
      return true;
    }

    if (url.pathname === "/api/teachers") {
      if (request.method !== "GET") {
        methodNotAllowed(response, "GET");
        return true;
      }
      const keys = [...url.searchParams.keys()];
      const allowedKeys = new Set(["q", "college", "limit", "after"]);
      const query = boundedText(url.searchParams.get("q"), 64);
      const college = boundedText(url.searchParams.get("college"), 160);
      const limitValue = url.searchParams.get("limit") ?? "30";
      const limit = /^\d{1,2}$/u.test(limitValue) ? Number(limitValue) : 0;
      const after = decodeCursor(
        url.searchParams.get("after"),
        ["normalizedName", "normalizedCollege", "id"],
      );
      if (
        keys.some((key) => !allowedKeys.has(key)) || new Set(keys).size !== keys.length ||
        query === null || college === null || limit < 1 || limit > 50 || after === undefined ||
        (after && (after.normalizedName.length > 160 || after.normalizedCollege.length > 160))
      ) {
        sendJson(response, 400, { error: "invalid_teacher_query" });
        return true;
      }
      const teachers = await store.listPublicTeachers({ query, college, after, limit });
      const last = teachers.length === limit ? teachers.at(-1) : null;
      sendJson(response, 200, {
        items: teachers.map(withoutCursor),
        nextCursor: last ? encodeCursor(last.cursor) : null,
      });
      return true;
    }

    const reviewCommentsMatch = url.pathname.match(
      /^\/api\/teachers\/([0-9a-f-]{36})\/reviews\/([0-9a-f-]{36})\/comments$/iu,
    );
    if (reviewCommentsMatch) {
      if (!isUuid(reviewCommentsMatch[1]) || !isUuid(reviewCommentsMatch[2])) {
        sendJson(response, 404, { error: "teacher_review_not_found" });
        return true;
      }
      if (!["GET", "POST"].includes(request.method)) {
        methodNotAllowed(response, "GET, POST");
        return true;
      }
      const session = await optionalSession(request, store, config);
      if (request.method === "GET") {
        const limitValue = url.searchParams.get("limit") ?? "20";
        const limit = /^\d{1,2}$/u.test(limitValue) ? Number(limitValue) : 0;
        const after = decodeCursor(url.searchParams.get("after"), ["createdAt", "id"]);
        if (limit < 1 || limit > 30 || after === undefined) {
          sendJson(response, 400, { error: "invalid_teacher_review_comment_query" });
          return true;
        }
        const reviewExists = await store.getPublicTeacherReviewForTeacher({
          teacherId: reviewCommentsMatch[1], reviewId: reviewCommentsMatch[2],
        });
        if (!reviewExists) {
          sendJson(response, 404, { error: "teacher_review_not_found" }, { privateResponse: true });
          return true;
        }
        const result = await store.listTeacherReviewComments({
          reviewId: reviewCommentsMatch[2], viewerUserId: session?.userId ?? null,
          after, limit,
        });
        sendJson(response, 200, { items: result.items, nextCursor: result.nextCursor ? encodeCursor(result.nextCursor) : null }, { privateResponse: true });
        return true;
      }
      if (!trustedOrigin(request, config.allowedOrigins)) {
        sendJson(response, 403, { error: "untrusted_origin" }, { privateResponse: true });
        return true;
      }
      if (!session) {
        sendJson(response, 401, { error: "authentication_required" }, { privateResponse: true });
        return true;
      }
      if (!(await writeRateAllowed(request, session.userId, rateLimiters, config))) {
        response.setHeader("Retry-After", "300");
        sendJson(response, 429, { error: "teacher_review_rate_limit_exceeded" }, { privateResponse: true });
        return true;
      }
      const input = validateTeacherReviewCommentCreate(await readJsonBody(request));
      if (!input) {
        sendJson(response, 400, { error: "invalid_teacher_review_comment" }, { privateResponse: true });
        return true;
      }
      try {
        const comment = await store.createTeacherReviewComment({
          teacherId: reviewCommentsMatch[1], reviewId: reviewCommentsMatch[2],
          userId: session.userId, ...input,
        });
        sendJson(response, 201, { comment }, { privateResponse: true });
      } catch (error) {
        if (!handleCommunityWriteError(error, response)) throw error;
      }
      return true;
    }

    const reviewCommentMatch = url.pathname.match(
      /^\/api\/teachers\/review-comments\/([0-9a-f-]{36})$/iu,
    );
    if (reviewCommentMatch) {
      if (!isUuid(reviewCommentMatch[1])) {
        sendJson(response, 404, { error: "teacher_review_comment_not_found" }, { privateResponse: true });
        return true;
      }
      if (!["PATCH", "DELETE"].includes(request.method)) {
        methodNotAllowed(response, "PATCH, DELETE");
        return true;
      }
      if (!trustedOrigin(request, config.allowedOrigins)) {
        sendJson(response, 403, { error: "untrusted_origin" }, { privateResponse: true });
        return true;
      }
      const session = await optionalSession(request, store, config);
      if (!session) {
        sendJson(response, 401, { error: "authentication_required" }, { privateResponse: true });
        return true;
      }
      if (!(await writeRateAllowed(request, session.userId, rateLimiters, config))) {
        response.setHeader("Retry-After", "300");
        sendJson(response, 429, { error: "teacher_review_rate_limit_exceeded" }, { privateResponse: true });
        return true;
      }
      const rawBody = await readJsonBody(request);
      const input = request.method === "PATCH"
        ? validateTeacherReviewCommentUpdate(rawBody)
        : validateTeacherReviewDelete(rawBody);
      if (!input) {
        sendJson(response, 400, { error: "invalid_teacher_review_comment" }, { privateResponse: true });
        return true;
      }
      try {
        const comment = request.method === "PATCH"
          ? await store.updateTeacherReviewComment({ commentId: reviewCommentMatch[1], userId: session.userId, ...input })
          : await store.deleteTeacherReviewComment({ commentId: reviewCommentMatch[1], userId: session.userId, ...input });
        sendJson(response, 200, { comment }, { privateResponse: true });
      } catch (error) {
        if (!handleCommunityWriteError(error, response)) throw error;
      }
      return true;
    }

    const myReviewMatch = url.pathname.match(
      /^\/api\/teachers\/([0-9a-f-]{36})\/my-review$/iu,
    );
    if (myReviewMatch) {
      if (!isUuid(myReviewMatch[1])) {
        sendJson(response, 404, { error: "teacher_not_found" }, { privateResponse: true });
        return true;
      }
      if (!["GET", "PUT", "DELETE"].includes(request.method)) {
        methodNotAllowed(response, "GET, PUT, DELETE");
        return true;
      }
      if (
        request.method !== "GET" &&
        !trustedOrigin(request, config.allowedOrigins)
      ) {
        sendJson(response, 403, { error: "untrusted_origin" }, { privateResponse: true });
        return true;
      }
      const session = await optionalSession(request, store, config);
      if (!session) {
        sendJson(response, 401, { error: "authentication_required" }, { privateResponse: true });
        return true;
      }
      if (request.method === "GET") {
        const teacher = await store.getPublicTeacherDetail(myReviewMatch[1]);
        if (!teacher) {
          sendJson(response, 404, { error: "teacher_not_found" }, { privateResponse: true });
          return true;
        }
        const review = await store.getUserTeacherReview({
          teacherId: myReviewMatch[1],
          userId: session.userId,
        });
        sendJson(response, 200, { review }, { privateResponse: true });
        return true;
      }
      if (
        !(await writeRateAllowed(
          request,
          session.userId,
          rateLimiters,
          config,
        ))
      ) {
        response.setHeader("Retry-After", "300");
        sendJson(
          response,
          429,
          { error: "teacher_review_rate_limit_exceeded" },
          { privateResponse: true },
        );
        return true;
      }
      const body = await readJsonBody(request);
      try {
        if (request.method === "PUT") {
          const input = validateTeacherReviewWrite(body);
          if (!input) {
            sendJson(response, 400, { error: "invalid_teacher_review" }, { privateResponse: true });
            return true;
          }
          const review = await store.saveUserTeacherReview({
            teacherId: myReviewMatch[1],
            userId: session.userId,
            ...input,
          });
          sendJson(
            response,
            input.expectedVersion === null ? 201 : 200,
            { review },
            { privateResponse: true },
          );
          return true;
        }
        const input = validateTeacherReviewDelete(body);
        if (!input) {
          sendJson(response, 400, { error: "invalid_teacher_review_delete" }, { privateResponse: true });
          return true;
        }
        const review = await store.deleteUserTeacherReview({
          teacherId: myReviewMatch[1],
          userId: session.userId,
          ...input,
        });
        sendJson(response, 200, { review }, { privateResponse: true });
        return true;
      } catch (error) {
        if (error?.code === "TEACHER_REVIEW_TARGET_NOT_FOUND") {
          sendJson(response, 404, { error: "teacher_not_found" }, { privateResponse: true });
          return true;
        }
        if (error?.code === "TEACHER_REVIEW_NOT_FOUND") {
          sendJson(response, 404, { error: "teacher_review_not_found" }, { privateResponse: true });
          return true;
        }
        if (error?.code === "TEACHER_REVIEW_VERSION_CONFLICT") {
          sendJson(
            response,
            409,
            { error: "teacher_review_version_conflict", currentVersion: error.currentVersion },
            { privateResponse: true },
          );
          return true;
        }
        if (error?.code === "COMMUNITY_CONTENT_UNAVAILABLE") {
          sendJson(response, 409, { error: "community_content_unavailable" }, { privateResponse: true });
          return true;
        }
        throw error;
      }
    }

    const reviewsMatch = url.pathname.match(
      /^\/api\/teachers\/([0-9a-f-]{36})\/reviews$/iu,
    );
    if (reviewsMatch) {
      if (request.method !== "GET") {
        methodNotAllowed(response, "GET");
        return true;
      }
      if (!isUuid(reviewsMatch[1])) {
        sendJson(response, 404, { error: "teacher_not_found" });
        return true;
      }
      const keys = [...url.searchParams.keys()];
      const allowedKeys = new Set(["q", "sort", "limit", "after"]);
      const query = boundedText(url.searchParams.get("q"), 64);
      const sort = url.searchParams.get("sort") ?? "latest";
      const limitValue = url.searchParams.get("limit") ?? "20";
      const limit = /^\d{1,2}$/u.test(limitValue) ? Number(limitValue) : 0;
      const cursorFields = sort === "discussed"
        ? ["discussionCount", "publishedAt", "id"]
        : sort === "relevant"
          ? ["matchPosition", "publishedAt", "id"]
          : ["publishedAt", "id"];
      const after = decodeCursor(url.searchParams.get("after"), cursorFields);
      const invalidCursorValue = after && (
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(after.publishedAt) ||
        Number.isNaN(Date.parse(after.publishedAt)) ||
        (sort === "discussed" && !/^\d{1,10}$/u.test(after.discussionCount)) ||
        (sort === "relevant" && !/^[1-9]\d{0,4}$/u.test(after.matchPosition))
      );
      if (
        keys.some((key) => !allowedKeys.has(key)) ||
        [...new Set(keys)].some((key) => url.searchParams.getAll(key).length !== 1) ||
        query === null ||
        !["latest", "discussed", "relevant"].includes(sort) ||
        (sort === "relevant" && !query) ||
        limit < 1 || limit > 30 || after === undefined || invalidCursorValue
      ) {
        sendJson(response, 400, { error: "invalid_teacher_review_query" });
        return true;
      }
      const teacher = await store.getPublicTeacherDetail(reviewsMatch[1]);
      if (!teacher) {
        sendJson(response, 404, { error: "teacher_not_found" });
        return true;
      }
      const reviews = await store.listPublicTeacherReviews({
        teacherId: reviewsMatch[1],
        query,
        sort,
        after,
        limit,
      });
      const last = reviews.length === limit ? reviews.at(-1) : null;
      sendJson(response, 200, {
        items: reviews.map(withoutCursor),
        nextCursor: last ? encodeCursor(last.cursor) : null,
      });
      return true;
    }

    const detailMatch = url.pathname.match(/^\/api\/teachers\/([0-9a-f-]{36})$/iu);
    if (detailMatch) {
      if (request.method !== "GET") {
        methodNotAllowed(response, "GET");
        return true;
      }
      if (!isUuid(detailMatch[1])) {
        sendJson(response, 404, { error: "teacher_not_found" });
        return true;
      }
      const teacher = await store.getPublicTeacherDetail(detailMatch[1]);
      if (!teacher) {
        sendJson(response, 404, { error: "teacher_not_found" });
      } else {
        sendJson(response, 200, { teacher });
      }
      return true;
    }

    sendJson(response, 404, { error: "not_found" });
    return true;
  };
}
