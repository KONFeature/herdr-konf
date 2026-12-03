# Atelier

The sandboxes of your [Atelier](https://github.com/KONFeature/atelier) servers in Herdr: see what runs, spawn one from a repo, and open it as a Herdr machine, with its spaces, terminals and agents' status like any machine you reach with ssh.

## What you see

A panel, **Atelier**, with one section per server you added: its name, address, a **Spawn** button and a gear to edit it. Under it, your sandboxes (**Mine**), or every one you can reach (**All**, each with its owner), running ones first:

- a dot: green running, the working color while it boots, dim when paused, red on error;
- its name (or id), then its repo · branch, and `pauses in 1h 20m` when the server pauses idle sandboxes (else its state, such as `paused`);
- on the right, once opened in Herdr: its agents' most urgent status (`working`, `needs you`, `done`, `idle`), else `open` (a space there) or `attached` (a machine, no space). While it does something: a spinner and the step (`Resuming`, `Connecting`, `Opening`, `Pausing`).

Click a row for its actions: **Open**, **Pause** (running), **Detach** (opened), **Copy ssh**, **Console** (its page in the web console) and **Destroy** (click twice). Double-click a row to open it.

**Spawn** asks for a repository (your GitHub repos on that server, searchable), a branch (the default one if empty, with the repo's branches to pick) and an optional name, then shows the spawn's progress until it opens.

## How it behaves

- **Open** resumes the sandbox if it's paused, adds it as a Herdr machine named `<server>-<sandbox id>` (`hc machine add <id>@<ssh Host> --install`, which copies herdr-core into it the first time), then shows its space. With none, it makes one in the repo's folder (`/home/dev/<repo>`) running `pi` when the sandbox has it, else a shell.
- The machine's herdr-core keeps the terminals, spaces and tabs in the sandbox: through a dropped connection they keep running, and Herdr reconnects. Through a pause, the spaces and tabs stay; terminals come back as shells in their folders.
- **Pause** detaches the machine first, then pauses: Herdr reconnecting to a machine it knows would wake the sandbox through the gateway. **Open** adds it again, and its spaces come back. **Destroy** detaches it too.
- **Spawn** sends the server what the console's repo card sends: it boots a prebuild of the branch (or of the repo, switched to the branch) when there is one, else clones the repo at boot and runs the setup it detected (`bun install`). Nothing new is baked. It runs in the server's default org, with the server's default image and resources. Closing the dialog leaves the sandbox booting; it shows in the panel.
- The list reloads every 20 seconds while the panel is on screen, and when it comes back.
- `Cmd+Shift+A` (palette: **Atelier Sandboxes**) shows the panel, and hides it when it shows. On a layout without an Atelier block it opens the panel as a dialog.

## Adding a server

The **+** in the panel's header. It asks for:

- a short **name** (`work`): sandboxes become machines named `work-<id>`;
- its **address** (`atelier.example.com`);
- an **API key** from the console's Settings › API Keys, with the full scope;
- the **ssh Host** the console's ssh setup wrote for it (Settings › SSH keys). Servers name it themselves (`domain.ssh.alias`); for an older server it defaults to `atelier-<name>`.

Saving checks the key (it reads the server's ssh gateway address) and that `ssh -G <Host>` reaches that address. If not, it says so and saves on a second click: listing works without ssh, Open doesn't.

## Built from

Install `mods/atelier/` and put a block for it in your layout. This repository's `herdr-konf` layout has it as the `atelier` child of the right panel's stack, beside Files, Git and Search:

```json
{ "id": "atelier", "type": "block", "content": { "mod": "atelier" } }
```

`keys.json` binds `cmd-shift-a` to `mod.open:atelier`.

- Servers (name, address, ssh Host) are in Herdr's shared state (`atelier.servers`). API keys are in `<app home>/data/atelier/tokens.json`, mode 600, never in shared state.
- The panel adds its block's id to the shared `workspace.panels` list, so the tab bar brings it back with its space, as it does for Search.
- `model.js` holds the pure logic (names, addresses, the ssh check, rows, the spawn request, the layout toggle) with `model.test.mjs`.

## Watch out

- Herdr's ssh goes through the server's gateway, which only production servers have. A sandbox paused by the server's idle rule while opened in Herdr is woken again by Herdr reconnecting: detach it, or pause it from the panel.
- The API key is a bearer token with your rights on that server. It sits in a file only your user can read.
- Opening a sandbox switches to its space, and the panel goes with the space switch, like Files and Git. `Cmd+Shift+A` brings it back.
- A new server's key is checked when you save it, not afterwards: a key revoked later shows as a 401 in its section.

## Done when

Add a server: its sandboxes list with their repo and state. Open a running one: a space opens on `<server>-<id>` with pi in the repo's folder, and its status shows on the row. Pause it from the panel: it stays paused. Open it again: it resumes and its space comes back. Spawn from a repo: the dialog follows the boot and opens it.
