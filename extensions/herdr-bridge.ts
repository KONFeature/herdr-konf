import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  CLEAR_AFTER_MS,
  buildRecord,
  childrenFromFinal,
  childrenFromUpdate,
  encodeClear,
  encodeRecord,
  isBackgroundDetails,
  isReportingEnvironment,
  isSubagentDetails,
  recordId,
  runIdOf,
  type ChildSnapshot,
} from "./program-status.ts";
import { SHELL_BLOCKED_LABEL, SHELL_TOOL, ShellWatch, readOverlayState } from "./shell-focus.ts";
import { readFile } from "node:fs/promises";
import { NEEDS_POLL_MS, needsFile, needsLabel } from "./steery-needs.ts";

const DEFAULT_BLOCKED_LABEL = "Waiting for user response";
const SHELL_POLL_MS = 500;

interface BlockedEvent {
  active?: boolean;
  label?: string;
}

/**
 * Reports Pi as blocked through an invisible, non-capturing overlay that carries `blocked`,
 * so Pi's reporter owns the root record. Each blocker is its own blocked source in Pi.
 */
function createBlocker(getCtx: () => ExtensionContext | undefined) {
  let release: (() => void) | undefined;
  let releaseRequested = false;

  const open = (label: string) => {
    const ctx = getCtx();
    if (!ctx || !ctx.hasUI) return;
    releaseRequested = false;
    try {
      const shown = ctx.ui.custom<void>(
        (_tui, _theme, _keybindings, done) => {
          release = () => done();
          if (releaseRequested) done();
          return { render: () => [], invalidate() {} };
        },
        {
          overlay: true,
          overlayOptions: { nonCapturing: true, visible: () => false },
          blocked: { kind: "question", message: label },
        },
      );
      // RPC/headless UIs return undefined: nothing was opened.
      if (shown === undefined) {
        release = undefined;
        return;
      }
      shown.catch(() => {});
    } catch {
      release = undefined;
    }
  };

  const close = () => {
    const done = release;
    release = undefined;
    releaseRequested = true;
    try {
      done?.();
    } catch {
      // The UI is already gone.
    }
  };

  return { open, close };
}

export default function herdrBridge(pi: ExtensionAPI) {
  let latestCtx: ExtensionContext | undefined;

  // ---------------------------------------------------------------------------
  // Feature 1: pi-ask-user "herdr:blocked" -> Pi's own blocked status.
  // ---------------------------------------------------------------------------
  const askBlocker = createBlocker(() => latestCtx);
  let blockedDepth = 0;

  const resetBlocker = () => {
    blockedDepth = 0;
    askBlocker.close();
  };

  pi.events.on("herdr:blocked", (data: unknown) => {
    const event = (data ?? {}) as BlockedEvent;
    if (event.active === true) {
      blockedDepth++;
      if (blockedDepth === 1) askBlocker.open(event.label?.trim() || DEFAULT_BLOCKED_LABEL);
    } else if (event.active === false && blockedDepth > 0) {
      blockedDepth--;
      if (blockedDepth === 0) askBlocker.close();
    }
  });

  // ---------------------------------------------------------------------------
  // Feature 2: foreground pi-subagents children -> OSC 7501 sub-records.
  // ---------------------------------------------------------------------------
  let reporting = false;
  let listeningForResume = false;
  const sent = new Map<string, string>(); // record id -> last sequence written
  const clearTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const callRecords = new Map<string, Set<string>>(); // toolCallId -> record ids

  const write = (data: string) => {
    process.stdout.write(data);
  };

  const cancelClear = (id: string) => {
    const timer = clearTimers.get(id);
    if (timer) clearTimeout(timer);
    clearTimers.delete(id);
  };

  const clearRecord = (id: string) => {
    cancelClear(id);
    if (!sent.delete(id)) return;
    write(encodeClear(id));
  };

  const clearAll = () => {
    for (const id of [...sent.keys()]) clearRecord(id);
    for (const id of [...clearTimers.keys()]) cancelClear(id);
    callRecords.clear();
  };

  const report = (toolCallId: string, runId: string, child: ChildSnapshot) => {
    const id = recordId(runId, child.index);
    if (!id) return;
    const sequence = encodeRecord(buildRecord(id, child));
    let ids = callRecords.get(toolCallId);
    if (!ids) callRecords.set(toolCallId, (ids = new Set()));
    ids.add(id);
    if (sent.get(id) !== sequence) {
      sent.set(id, sequence);
      write(sequence);
    }
    if (child.state === "working") {
      cancelClear(id);
    } else if (!clearTimers.has(id)) {
      const timer = setTimeout(() => clearRecord(id), CLEAR_AFTER_MS);
      timer.unref();
      clearTimers.set(id, timer);
    }
  };

  const resend = () => {
    if (!reporting) return;
    for (const sequence of sent.values()) write(sequence);
  };

  const startReporting = (ctx: ExtensionContext) => {
    reporting = isReportingEnvironment({
      hasUI: ctx.hasUI === true,
      mode: ctx.mode,
      isTTY: process.stdout.isTTY === true,
      env: process.env,
    });
    if (reporting && !listeningForResume && process.platform !== "win32") {
      // Pi clears every record on Ctrl+Z and only re-reports its own root record on resume.
      process.on("SIGCONT", resend);
      listeningForResume = true;
    }
  };

  const stopReporting = () => {
    clearAll();
    reporting = false;
    if (listeningForResume) {
      process.off("SIGCONT", resend);
      listeningForResume = false;
    }
  };

  // ---------------------------------------------------------------------------
  // Feature 3: a focused pi-interactive-shell overlay the user drives -> blocked.
  // pi-interactive-shell has no focus event, so its global coordinator is polled.
  // ---------------------------------------------------------------------------
  const shellBlocker = createBlocker(() => latestCtx);
  const shellWatch = new ShellWatch();
  let shellBlocked = false;
  let shellPoll: ReturnType<typeof setInterval> | undefined;

  const syncShell = () => {
    const blocked = shellWatch.update(readOverlayState());
    if (blocked === shellBlocked) return;
    shellBlocked = blocked;
    if (blocked) shellBlocker.open(SHELL_BLOCKED_LABEL);
    else shellBlocker.close();
  };

  const startShellWatch = (ctx: ExtensionContext) => {
    if (!ctx.hasUI || shellPoll) return;
    shellPoll = setInterval(syncShell, SHELL_POLL_MS);
    shellPoll.unref();
  };

  const stopShellWatch = () => {
    if (shellPoll) clearInterval(shellPoll);
    shellPoll = undefined;
    shellBlocked = false;
    shellBlocker.close();
  };

  pi.events.on("interactive-shell:update", (data: unknown) => {
    if (!shellPoll) return;
    syncShell(); // see the overlay open before its driver changes
    shellWatch.controlChanged((data as { status?: unknown } | undefined)?.status);
    syncShell();
  });

  // ---------------------------------------------------------------------------
  // Feature 4: its Steery session waits on the person -> blocked. The Steery panel (this
  // repository's `steery` mod) lists those sessions in needs.json; only in a Herdr terminal.
  // ---------------------------------------------------------------------------
  const steeryBlocker = createBlocker(() => latestCtx);
  const steeryFile = needsFile(process.env);
  let steeryLabel: string | null = null;
  let steeryPoll: ReturnType<typeof setInterval> | undefined;
  let steeryReading = false;

  const syncSteery = async () => {
    if (steeryReading) return;
    steeryReading = true;
    try {
      const text = await readFile(steeryFile, "utf8").catch(() => null);
      const label = needsLabel(text, latestCtx?.sessionManager.getSessionId(), Date.now());
      if (label === steeryLabel) return;
      if (steeryLabel) steeryBlocker.close();
      steeryLabel = label;
      if (label) steeryBlocker.open(label);
    } catch {
      // A stale context (a session switch under way): the next poll reads again.
    } finally {
      steeryReading = false;
    }
  };

  const startSteeryWatch = (ctx: ExtensionContext) => {
    if (!ctx.hasUI || !process.env.HC_TERMINAL_ID || steeryPoll) return;
    steeryPoll = setInterval(() => void syncSteery(), NEEDS_POLL_MS);
    steeryPoll.unref();
  };

  const stopSteeryWatch = () => {
    if (steeryPoll) clearInterval(steeryPoll);
    steeryPoll = undefined;
    steeryLabel = null;
    steeryBlocker.close();
  };

  pi.on("session_start", (_event, ctx) => {
    latestCtx = ctx;
    startReporting(ctx);
    startShellWatch(ctx);
    startSteeryWatch(ctx);
  });

  pi.on("tool_call", (_event, ctx) => {
    latestCtx = ctx;
  });

  pi.on("tool_execution_start", (event, ctx) => {
    latestCtx = ctx;
    if (event.toolName === SHELL_TOOL) shellWatch.callStarted(event.toolCallId, event.args);
  });

  pi.on("tool_execution_update", (event) => {
    if (!reporting || event.toolName !== "subagent") return;
    const details = (event.partialResult as { details?: unknown } | undefined)?.details;
    if (!isSubagentDetails(details) || isBackgroundDetails(details)) return;
    const runId = runIdOf(details) ?? event.toolCallId;
    for (const child of childrenFromUpdate(details)) report(event.toolCallId, runId, child);
  });

  pi.on("tool_execution_end", (event) => {
    if (event.toolName === SHELL_TOOL) {
      if (shellPoll) syncShell(); // the call's overlay is open by now, or never opened
      shellWatch.callEnded(event.toolCallId);
      return;
    }
    if (!reporting || event.toolName !== "subagent") return;
    const details = (event.result as { details?: unknown } | undefined)?.details;
    if (!isSubagentDetails(details) || isBackgroundDetails(details)) {
      callRecords.delete(event.toolCallId);
      return;
    }
    const runId = runIdOf(details) ?? event.toolCallId;
    for (const child of childrenFromFinal(details, event.isError === true)) report(event.toolCallId, runId, child);
    callRecords.delete(event.toolCallId);
  });

  pi.on("agent_settled", () => {
    resetBlocker(); // safety net: an interrupted prompt must not leave pi blocked
  });

  pi.on("session_shutdown", () => {
    resetBlocker();
    stopShellWatch();
    stopSteeryWatch();
    stopReporting();
    latestCtx = undefined;
  });
}
