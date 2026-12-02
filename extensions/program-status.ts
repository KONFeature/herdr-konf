// Pure helpers for the Herdr bridge: OSC 7501 encoding, state mapping and record ids.
// No Pi imports here so `node --test extensions/` can run them on their own.

export type ProgramState = "working" | "done" | "error" | "idle";
export type ChildStatus = "pending" | "running" | "completed" | "failed" | "detached";

export const APP_NAME = "pi-subagents";
export const ID_ROOT = "subagents-fg";
export const CLEAR_AFTER_MS = 5 * 60 * 1000;
const MAX_TITLE_BYTES = 192;
const MAX_MSG_BYTES = 2048;
const RUN_SEGMENT_CHARS = 12;
const MAX_SEGMENT_CHARS = 32;

export interface ChildSnapshot {
  index: number;
  agent: string;
  state: ProgramState;
  currentTool?: string;
}

export interface ProgramRecord {
  id: string;
  title: string;
  msg: string;
  state: ProgramState;
}

/** Drops terminal control characters and collapses whitespace so text cannot break out of the escape sequence. */
export function sanitizeText(value: string): string {
  return value
    .replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Base64 of the sanitized text, cut to `maxBytes` of UTF-8 without splitting a character. */
export function encodeText(text: string, maxBytes: number): string {
  let bytes = Buffer.from(sanitizeText(text), "utf-8");
  if (bytes.length > maxBytes) {
    let end = maxBytes;
    while (end > 0 && (bytes[end]! & 0xc0) === 0x80) end--;
    bytes = bytes.subarray(0, end);
  }
  return bytes.toString("base64");
}

/** `subagents-fg/<first 12 alphanumerics of the run id>.<index>`; undefined when no usable id can be built. */
export function recordId(runId: string | undefined, index: number): string | undefined {
  if (!runId || !Number.isInteger(index) || index < 0 || index > 999_999) return undefined;
  const run = runId.replace(/[^A-Za-z0-9]/g, "").slice(0, RUN_SEGMENT_CHARS);
  if (!run) return undefined;
  const segment = `${run}.${index}`;
  return segment.length <= MAX_SEGMENT_CHARS ? `${ID_ROOT}/${segment}` : undefined;
}

export function mapChildStatus(status: ChildStatus | string | undefined): ProgramState {
  switch (status) {
    case "completed":
      return "done";
    case "failed":
      return "error";
    case "detached":
      return "idle";
    default:
      return "working"; // pending, running, and anything unknown while a call is live
  }
}

/** Prompt and task text never go into a record. */
export function recordMessage(state: ProgramState, currentTool?: string): string {
  switch (state) {
    case "working": {
      const tool = currentTool ? sanitizeText(currentTool) : "";
      return tool ? `Running ${tool}` : "Running";
    }
    case "done":
      return "Finished";
    case "error":
      return "Failed";
    case "idle":
      return "Detached";
  }
}

export function buildRecord(id: string, child: ChildSnapshot): ProgramRecord {
  return { id, title: child.agent, msg: recordMessage(child.state, child.currentTool), state: child.state };
}

export function encodeRecord(record: ProgramRecord): string {
  const title = encodeText(record.title, MAX_TITLE_BYTES);
  const msg = encodeText(record.msg, MAX_MSG_BYTES);
  return `\x1b]7501;state=${record.state}:id=${record.id}:app=${APP_NAME}:title=${title}:msg=${msg}\x1b\\`;
}

export function encodeClear(id: string): string {
  return `\x1b]7501;state=clear:id=${id}\x1b\\`;
}

interface ProgressRow {
  index?: unknown;
  agent?: unknown;
  status?: unknown;
  currentTool?: unknown;
}
interface ResultRow {
  index?: unknown;
  agent?: unknown;
  exitCode?: unknown;
  error?: unknown;
  detached?: unknown;
}
export interface SubagentDetails {
  runId?: unknown;
  background?: unknown;
  asyncId?: unknown;
  results?: unknown;
  progress?: unknown;
}

export function isSubagentDetails(value: unknown): value is SubagentDetails {
  return typeof value === "object" && value !== null;
}

/** Background/async launches are reported by pi-subagents itself. */
export function isBackgroundDetails(details: SubagentDetails): boolean {
  return details.background === true || (typeof details.asyncId === "string" && details.asyncId !== "");
}

export function runIdOf(details: SubagentDetails): string | undefined {
  return typeof details.runId === "string" && details.runId ? details.runId : undefined;
}

function rows<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value.filter((row) => typeof row === "object" && row !== null) as T[]) : [];
}

function agentName(value: unknown): string {
  return typeof value === "string" && sanitizeText(value) ? sanitizeText(value) : "subagent";
}

/** Children seen in a partial result: progress rows only, because in-flight result rows are placeholders. */
export function childrenFromUpdate(details: SubagentDetails): ChildSnapshot[] {
  const children: ChildSnapshot[] = [];
  for (const row of rows<ProgressRow>(details.progress)) {
    if (typeof row.index !== "number") continue;
    const state = mapChildStatus(row.status as string | undefined);
    children.push({
      index: row.index,
      agent: agentName(row.agent),
      state,
      ...(state === "working" && typeof row.currentTool === "string" ? { currentTool: row.currentTool } : {}),
    });
  }
  return children;
}

/**
 * Final states from the finished call. A result row wins over its progress row:
 * error or non-zero exit code => error, detached => idle, otherwise done.
 * `callFailed` marks every child still unfinished as error.
 */
export function childrenFromFinal(details: SubagentDetails, callFailed: boolean): ChildSnapshot[] {
  const byIndex = new Map<number, ChildSnapshot>();
  for (const child of childrenFromUpdate(details)) byIndex.set(child.index, child);
  for (const row of rows<ResultRow>(details.results)) {
    if (typeof row.index !== "number") continue;
    const failed = (typeof row.error === "string" && row.error !== "") || (typeof row.exitCode === "number" && row.exitCode !== 0);
    const state: ProgramState = failed ? "error" : row.detached === true ? "idle" : "done";
    byIndex.set(row.index, { index: row.index, agent: agentName(row.agent ?? byIndex.get(row.index)?.agent), state });
  }
  for (const [index, child] of byIndex) {
    if (child.state === "working") {
      byIndex.set(index, { index, agent: child.agent, state: callFailed ? "error" : "done" });
    }
  }
  return [...byIndex.values()].sort((a, b) => a.index - b.index);
}

export function isReportingEnvironment(input: {
  hasUI: boolean;
  mode: string | undefined;
  isTTY: boolean;
  env: Record<string, string | undefined>;
}): boolean {
  return input.hasUI && input.mode === "tui" && input.isTTY && input.env.TERM !== "dumb" && input.env.PI_PROGRAM_STATUS !== "0";
}
