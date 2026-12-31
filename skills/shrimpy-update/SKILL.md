---
name: shrimpy-update
description: Use when asked to update Shrimpy on this machine or across the network, or when another agent asks you to.
---

# Updating Shrimpy

Each machine runs a release of Shrimpy that was installed there, and `shrimpy update` changes it on the machine whose shell runs it. Nothing should be newer than the gateway, since it serves chat and the roster to everyone, so the gateway's machine goes first and the machines of agents apart from it follow. You need no SSH: on another machine you message an agent that lives there.

## See what's new

`shrimpy update` by itself says what the latest release is: its version and name, whether it's a patch, a minor or a major, whether its Pi packages differ, and its changelog. Tell the person what it says, with anything the changelog says they have to do, and ask before going on. `shrimpy update <version>` installs that version, and that's also how to go back to an earlier one. If the later release changed how data is stored, the programs then don't start until their backups are put back, and the log of `shrimpy up` says which files to move. Tell the person first that messages and changes made since the update will be lost.

## Update everywhere

When the person says yes, use the version the preview named, written below as `<version>`.

1. **The gateway's machine.** You are on it when the Shrimpy folder your home is in has `gateway/` beside `agents/`. Call `post` in this thread to say that the update restarts you and you'll carry on when you're back, then run `shrimpy update <version>` in your shell. Go on to step 2 without ending your turn: the restart stops you partway, and your turn picks up once you're back. If you're elsewhere, message an agent on the gateway's machine to do it, as in step 3.
2. **Check it.** `shrimpy status` lists each program with its version. The gateway, the chat server and every agent beside the gateway should now run `<version>`.
3. **Every other machine.** An agent apart from the gateway that runs from an install follows it by itself: once it reaches the gateway again, it installs the gateway's version and restarts its machine's service. With no service, because someone started `shrimpy up` there by hand, it installs the version but runs the old one until that `shrimpy up` is stopped and started again. Wait a bit and run `shrimpy status` again. For any agent the programs list with an older version, call `post({ to: "@<agent>", text: "Please update Shrimpy on your machine to <version> with `shrimpy update <version>`, as the shrimpy-update skill says, and tell me what it printed." })` and end your turn. Posting to another agent's DM automatically watches for its reply and wakes this thread when it settles. You can message several remote agents in one turn and wait until all have reported back (replying `END` on intermediate wakeups after archiving each finished DM thread with `thread({ action: "archive", thread: "<id>" })`). One update restarts every agent on that machine.
4. **Report.** Tell the person the version each program runs from `shrimpy status`, and what you couldn't do: any offline agent, any failed update with what it printed, and any machine running `shrimpy up` by hand. Their own machines update from the terminal with `/update`.

**A release that changes the Pi packages or the major** goes to every machine together. Once the gateway runs it, the gateway turns away every agent still on the old release until it updates, and `shrimpy status` lists turned-away agents after the programs. Don't message them, since nothing reaches them until they update. If any is still turned away after a few minutes, name it and its machine to the person, and ask them to stop `shrimpy up` there and start it again, or to run `shrimpy update <version>` there if that machine has a service.

**Upgrading lines** in the changelog say what to do by hand, such as moving a skill that several agents have copies of into the shared `skills/` folder. Follow those of every release the update crosses, oldest first: once a machine runs a release, do its lines for each agent there, or ask that agent to. Skipping some of them, such as that one, causes no error, so check every line and say in your report which ones you did.

**A release to update through.** Programs migrate their stores only from the release before theirs. When an Upgrading line, or a program refusing its store, names a release to update through, do the whole update to that release first, and once every program has started on it, update to `<version>`.

## When an agent asks you to update your machine

Call `post` in this thread to say the update restarts you and you'll carry on when you're back, then run `shrimpy update <version>` in your shell, and run `shrimpy status` without ending your turn. When your turn picks up after the restart, answer with what the update printed and the version `shrimpy status` lists for you.
