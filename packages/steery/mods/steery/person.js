// An action Steery lets only the person take (send words, snooze), as a view runs and draws
// it. It goes with the person's own sign-in (api.asPerson). When there is none on this
// computer, `steery login` starts one, its page opens in the browser, and the action waits for
// the person's approval (one sign-in lasts 10 minutes), then runs again with the same request
// (the same ids), so Steery reads it as the same action.

import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import * as api from "./api.js";
import { button, spinner } from "./ui.js";

export class PersonAction {
  constructor() {
    /** `{ label, phase: "running" | "signin" | "error", code?, url?, error? }`, or null. */
    this.job = null;
  }

  get busy() {
    return this.job !== null && this.job.phase !== "error";
  }

  /** Makes `request` (one of model.personRequests) in `workspace`, unless one is under way
   *  (false). `label`: what the view says while it runs ("Snoozing"). `then(out, cx)` gets
   *  Steery's answer; it is not called when the request failed (the bar says why) or the person
   *  cancelled. Busy at once, so a second press does nothing. */
  start(cx, workspace, label, request, then = null) {
    if (this.busy) return false;
    const job = { label, phase: "running" };
    this.job = job;
    cx.notify();
    cx.spawn(async (cx) => {
      const done = await this.run(cx, job, workspace, request);
      if (done) then?.(done.out, cx);
      cx.notify();
    });
    return true;
  }

  async run(cx, job, workspace, request) {
    for (let signedIn = false; ;) {
      try {
        const out = await api.asPerson(workspace, request);
        if (this.job !== job) return null;
        this.job = null;
        cx.notify();
        return { out };
      } catch (e) {
        if (this.job !== job) return null;
        if (!(e instanceof api.SignInNeeded) || signedIn) {
          job.phase = "error";
          job.error = e?.message ?? String(e);
          cx.notify();
          return null;
        }
        signedIn = await this.signIn(cx, job, e.signIn);
        if (!signedIn) return null;
        job.phase = "running";
        cx.notify();
      }
    }
  }

  /** Starts the sign-in (or takes the one under way), opens its page, and waits until the
   *  person approves it (true) or cancels. A code that expires gives way to a new one. */
  async signIn(cx, job, asked) {
    try {
      let r = asked ? { done: false, signIn: asked } : await api.signIn(0);
      if (r.done) return true;
      Object.assign(job, { phase: "signin", code: r.signIn.code, url: r.signIn.url });
      cx.open_url(r.signIn.url);
      cx.notify();
      while (this.job === job) {
        r = await api.signIn(30);
        if (this.job !== job) return false;
        if (r.done) return true;
        if (r.signIn.code !== job.code) Object.assign(job, { code: r.signIn.code, url: r.signIn.url });
        cx.notify();
      }
      return false;
    } catch (e) {
      if (this.job === job) Object.assign(job, { phase: "error", error: e?.message ?? String(e) });
      cx.notify();
      return false;
    }
  }

  cancel(cx) {
    this.job = null;
    cx.notify();
  }

  /** The line under the view's buttons while an action runs, waits for the sign-in or failed. */
  bar(t, id) {
    const job = this.job;
    if (!job) return null;
    const row = h_flex().id(`person-${id}`).px(12).py(7).gap(8).items_center().flex_none().border_t(1).border_color(t.border);
    if (job.phase === "running") {
      return row.child(spinner(t)).child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.muted).child(`${job.label}…`));
    }
    if (job.phase === "signin") {
      return row.child(spinner(t))
        .child(div().flex_1().min_w(0).text_size(11.5).line_height("16px").text_color(t.muted)
          .child(`Approve the sign-in in your browser (code ${job.code}). It lasts 10 minutes.`))
        .child(button(t, `person-page-${id}`, "Open page", (_e, cx) => cx.open_url(job.url)))
        .child(button(t, `person-cancel-${id}`, "Cancel", (_e, cx) => this.cancel(cx)));
    }
    return row.child(div().flex_1().min_w(0).text_size(11.5).line_height("16px").text_color(t.blocked).child(`${job.label} failed: ${job.error}`))
      .child(button(t, `person-ok-${id}`, "OK", (_e, cx) => this.cancel(cx)));
  }
}
