# Atelier

The sandboxes of your [Atelier](https://github.com/KONFeature/atelier) servers in Herdr: see what runs, spawn one from a repo, and open it as a Herdr machine, with its spaces, terminals and agents' status like any machine you reach with ssh.

## What you see

A panel, **Atelier**, with one section per server you added: its name, address, a **Spawn** button and a gear to edit it. When ssh into its sandboxes wouldn't work yet, a box says why, with **Set up ssh** or **Add this computer's key**. Signed out, it says so, with **Sign in**. Under it, your sandboxes (**Mine**), or every one you can reach (**All**, each with its owner), running ones first:

- a dot: green running, the working color while it boots, dim when paused, red on error;
- its name (or id), then its repo · branch, and `pauses in 1h 20m` when the server pauses idle sandboxes (else its state, such as `paused`);
- on the right, once opened in Herdr: its agents' most urgent status (`working`, `needs you`, `done`, `idle`), else `open` (a space there) or `attached` (a machine, no space). While it does something: a spinner and the step (`Resuming`, `Connecting`, `Opening`, `Pausing`).

Click a row for its actions: **Open**, **Pause** (running), **Detach** (opened), **Copy ssh**, **Console** (its page in the web console) and **Destroy** (click twice). Double-click a row to open it.

**Spawn** asks for a repository (your GitHub repos on that server, searchable), a branch (the default one if empty, with the repo's branches to pick) and an optional name, then shows the spawn's progress until it opens.

## How it behaves

- **Open** resumes the sandbox if it's paused, adds it as a Herdr machine named `<server>-<sandbox id>` (`hc machine add <id>@<ssh Host> --install`, which copies herdr-core into it the first time), then shows its space. With none, it makes one in the repo's folder (`/home/dev/<repo>`) running `pi` when the sandbox has it, else a shell.
- The machine's herdr-core keeps the terminals, spaces and tabs in the sandbox: through a dropped connection they keep running, and Herdr reconnects. Through a pause, the spaces and tabs stay; terminals come back as shells in their folders.
- **Pause** detaches the machine first, then pauses: Herdr reconnecting to a machine it knows would wake the sandbox through the gateway. **Open** adds it again, and its spaces come back. **Destroy** detaches it too.
- A sandbox destroyed elsewhere (the console, the MCP, a colleague) is detached by itself: about once a minute, the panel asks the server about each opened sandbox Herdr can't reach, and detaches it when the server no longer has it, with a notification. It does so while the panel is hidden too, once it has shown since Herdr started.
- **Spawn** sends the server what the console's repo card sends: it boots a prebuild of the branch (or of the repo, switched to the branch) when there is one, else clones the repo at boot and runs the setup it detected (`bun install`). Nothing new is baked. It runs in the server's default org, with the server's default image and resources. Closing the dialog leaves the sandbox booting; it shows in the panel.
- The list reloads every 20 seconds while the panel is on screen, and when it comes back.
- `Cmd+Shift+A` (palette: **Atelier Sandboxes**) shows the panel, and hides it when it shows. On a layout without an Atelier block it opens the panel as a dialog. With this repository's [`tabs-names`](../tabs-names/RECIPE.md), the tab bar has an **Atelier** button too.

## Adding a server

The **+** in the panel's header. Paste its **address** (`atelier.example.com`) and press **Sign in**: the browser opens the server's consent page (sign in with GitHub there if you aren't), you **Allow** Herdr, and the tab says *Signed in*. Back in Herdr the server is saved:

- its **name** (`work`, sandboxes become machines named `work-<id>`) comes from the server's ssh Host (`atelier-work`) or its address, unless you typed one;
- its **ssh Host** is the one the server names (`domain.ssh.alias`) or `atelier-<name>`, whichever ssh already takes to the gateway. Type one to choose.

Then it checks ssh: that `ssh -G <Host>` reaches the server's gateway, and that the key it uses is one of your SSH keys on the server. If not, it offers the fix (also in the panel, later):

- **Set up ssh** writes what the console's Settings › SSH keys setup writes: `~/.ssh/<Host>/` with a new key (unless one is there), the gateway's host key and a `Host <Host>` block, and `Include ~/.ssh/<Host>/config` at the top of `~/.ssh/config` (the old file is kept as `~/.ssh/<Host>/config.backup`). Then it adds the key on the server.
- **Add this computer's key** adds the public half of the key `ssh <Host>` uses to your SSH keys on the server.

**Later** leaves it: listing works without ssh, Open doesn't.

A server older than Atelier 3.2 has no browser sign-in: **Use an API key instead** takes one from the console's Settings › API Keys (full scope).

**Sign in again** (the gear) replaces the sign-in and ends the old one on the server. **Remove** ends it too, and detaches the server's sandboxes.

## Built from

Install `mods/atelier/` and put a block for it in your layout. This repository's `herdr-konf` layout has it as the `atelier` child of the right panel's stack, beside Files, Git and Search:

```json
{ "id": "atelier", "type": "block", "content": { "mod": "atelier" } }
```

`keys.json` binds `cmd-shift-a` to `mod.open:atelier`.

- Servers (name, address, ssh Host) are in Herdr's shared state (`atelier.servers`). Sign-ins (and API keys) are in `<app home>/data/atelier/tokens.json`, mode 600 in a 700 folder, never in shared state.
- The sign-in is OAuth 2.1 with PKCE and a loopback redirect: Herdr registers itself on the server as a public client named Herdr at each sign-in, and catches the browser's answer on `127.0.0.1` with a one-shot `python3` listener (a mod can't listen). Access tokens last an hour and renew themselves; the sign-in lasts while Herdr uses it (90 days unused). You see it, and can end it, in the console's Settings › Connected apps.
- The panel adds its block's id to the shared `workspace.panels` list, so the tab bar brings it back with its space, as it does for Search.
- `model.js` holds the pure logic (names, addresses, the ssh check, rows, the spawn request, the layout toggle) with `model.test.mjs`.

## Watch out

- Herdr's ssh goes through the server's gateway, which only production servers have. A sandbox paused by the server's idle rule while opened in Herdr is woken again by Herdr reconnecting: detach it, or pause it from the panel.
- The sign-in (or API key) carries your rights on that server (the `full` scope). It sits in a file only your user can read.
- Signing in needs `python3` on this computer (macOS has it with the developer tools git comes with).
- Opening a sandbox switches to its space, and the panel goes with the space switch, like Files and Git. The tab bar's **Atelier** (or `Cmd+Shift+A`) brings it back.
- A sign-in ended elsewhere (Connected apps, or 90 days unused) shows as *Signed out* in its section, with **Sign in**.

## Done when

Add a server by its address and **Sign in**: after **Allow** in the browser, its sandboxes list with their repo and state, and an hour later they still do. Open a running one: a space opens on `<server>-<id>` with pi in the repo's folder, and its status shows on the row. Pause it from the panel: it stays paused. Open it again: it resumes and its space comes back. Spawn from a repo: the dialog follows the boot and opens it.
