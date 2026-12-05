// Pure helpers for the interactive-shell part of the Herdr bridge: who drives a pi-interactive-shell
// overlay, and whether a focused one waits on the user. No Pi imports, so `node --test extensions/` runs them.

export type ShellDriver = "user" | "agent";

export interface OverlayState {
  open: boolean;
  focused: boolean;
}

export const SHELL_TOOL = "interactive_shell";
export const SHELL_BLOCKED_LABEL = "Interactive shell waiting for input";
/** Where pi-interactive-shell keeps its coordinator, so it survives /reload. */
export const COORDINATOR_KEY = "__piInteractiveShellCoordinatorV1";

const CLOSED: OverlayState = { open: false, focused: false };

interface ShellArgs {
  command?: unknown;
  spawn?: unknown;
  attach?: unknown;
  sessionId?: unknown;
  mode?: unknown;
  background?: unknown;
}

function driverForMode(mode: unknown): ShellDriver | undefined {
  if (mode === undefined || mode === "interactive") return "user";
  if (mode === "hands-free" || mode === "dispatch") return "agent";
  return undefined; // monitor runs headless
}

/** Who drives the overlay an `interactive_shell` call opens; undefined when the call opens none. */
export function overlayDriverOf(args: unknown): ShellDriver | undefined {
  if (typeof args !== "object" || args === null) return undefined;
  const call = args as ShellArgs;
  if (call.sessionId) return undefined; // query, input or kill on an existing session
  if (call.background === true) return undefined;
  if (call.attach || call.command || call.spawn) return driverForMode(call.mode);
  return undefined;
}

/** Reads pi-interactive-shell's overlay state from its global coordinator; closed when it is not loaded. */
export function readOverlayState(scope: object = globalThis): OverlayState {
  const coordinator = (scope as Record<string, unknown>)[COORDINATOR_KEY] as
    | { isOverlayOpen?: unknown; isOverlayFocused?: unknown }
    | undefined;
  if (typeof coordinator?.isOverlayOpen !== "function") return CLOSED;
  try {
    const open = coordinator.isOverlayOpen() === true;
    const focused = open && typeof coordinator.isOverlayFocused === "function" && coordinator.isOverlayFocused() === true;
    return { open, focused };
  } catch {
    return CLOSED;
  }
}

/**
 * Follows the one overlay pi-interactive-shell can have open. An overlay opened while an
 * `interactive_shell` call runs takes that call's driver; one opened otherwise (`/spawn`, the shortcut)
 * is the user's. Hands-free takeover and resume switch the driver while it is open.
 */
export class ShellWatch {
  private readonly calls = new Map<string, ShellDriver>();
  private open = false;
  private driver: ShellDriver = "user";

  callStarted(toolCallId: string, args: unknown): void {
    const driver = overlayDriverOf(args);
    if (driver) this.calls.set(toolCallId, driver);
  }

  callEnded(toolCallId: string): void {
    this.calls.delete(toolCallId);
  }

  /** `status` of an `interactive-shell:update` event. */
  controlChanged(status: unknown): void {
    if (status === "user-takeover") this.driver = "user";
    else if (status === "agent-resumed") this.driver = "agent";
  }

  /** Takes the overlay's current state; true while a focused overlay the user drives is open. */
  update(state: OverlayState): boolean {
    if (state.open && !this.open) {
      const latest = [...this.calls].at(-1);
      this.driver = latest?.[1] ?? "user";
      if (latest) this.calls.delete(latest[0]);
    }
    this.open = state.open;
    return state.open && state.focused && this.driver === "user";
  }
}
