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

const DEFAULT_BLOCKED_LABEL = "Waiting for user response";

interface BlockedEvent {
  active?: boolean;
  label?: string;
}

export default function herdrBridge(pi: ExtensionAPI) {
  let latestCtx: ExtensionContext | undefined;

  // ---------------------------------------------------------------------------
  // Feature 1: pi-ask-user "herdr:blocked" -> Pi's own blocked status.
  // An invisible, non-capturing overlay carries `blocked`, so Pi's reporter owns the root record.
  // ---------------------------------------------------------------------------
  let blockedDepth = 0;
  let releaseBlocker: (() => void) | undefined;
  let releaseRequested = false;

  const openBlocker = (label: string) => {
    const ctx = latestCtx;
    if (!ctx || !ctx.hasUI) return;
    releaseRequested = false;
    try {
      const shown = ctx.ui.custom<void>(
        (_tui, _theme, _keybindings, done) => {
          releaseBlocker = () => done();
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
        releaseBlocker = undefined;
        return;
      }
      shown.catch(() => {});
    } catch {
      releaseBlocker = undefined;
    }
  };

  const closeBlocker = () => {
    const release = releaseBlocker;
    releaseBlocker = undefined;
    releaseRequested = true;
    try {
      release?.();
    } catch {
      // The UI is already gone.
    }
  };

  const resetBlocker = () => {
    blockedDepth = 0;
    closeBlocker();
  };

  pi.events.on("herdr:blocked", (data: unknown) => {
    const event = (data ?? {}) as BlockedEvent;
    if (event.active === true) {
      blockedDepth++;
      if (blockedDepth === 1) openBlocker(event.label?.trim() || DEFAULT_BLOCKED_LABEL);
    } else if (event.active === false && blockedDepth > 0) {
      blockedDepth--;
      if (blockedDepth === 0) closeBlocker();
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

  pi.on("session_start", (_event, ctx) => {
    latestCtx = ctx;
    startReporting(ctx);
  });

  pi.on("tool_call", (_event, ctx) => {
    latestCtx = ctx;
  });

  pi.on("tool_execution_start", (_event, ctx) => {
    latestCtx = ctx;
  });

  pi.on("tool_execution_update", (event) => {
    if (!reporting || event.toolName !== "subagent") return;
    const details = (event.partialResult as { details?: unknown } | undefined)?.details;
    if (!isSubagentDetails(details) || isBackgroundDetails(details)) return;
    const runId = runIdOf(details) ?? event.toolCallId;
    for (const child of childrenFromUpdate(details)) report(event.toolCallId, runId, child);
  });

  pi.on("tool_execution_end", (event) => {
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
    stopReporting();
    latestCtx = undefined;
  });
}
