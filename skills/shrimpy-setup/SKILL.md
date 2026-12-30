---
name: shrimpy-setup
description: Use when asked to set up or start Shrimpy, configure models or providers, or troubleshoot why a program isn't running.
---

# Setting up and fixing Shrimpy

`shrimpy up` starts the gateway, the chat server and every agent in the Shrimpy folder, and restarts any of them that exits. `shrimpy install` runs it as a service of the user's OS account. The Shrimpy folder is `~/shrimpy`, or the folder `SHRIMPY_DIR` names.

## Before you change anything

- **`shrimpy up` and the `serve` commands run until someone stops them,** so they don't return in your shell. Have the user run them in a terminal.
- **If you are one of Shrimpy's agents, don't stop or restart Shrimpy,** except to update it (see shrimpy-update). You would stop too, and couldn't start it again. Ask the user to do it. For a service, they run `shrimpy install` again. If `shrimpy up` runs in a terminal, they press Ctrl+C there and run it again.
- **Never edit or delete anything in `gateway/` or `chat/` in the Shrimpy folder.** `chat/` has every message. `gateway/` has the list of members and the key that other machines recognize the gateway by.
- **Ask the user before you move or delete an agent's `state/agent.sqlite`,** even if an error message says to. All of the agent's sessions are in it.
- **Keep API keys out of the chat.** Don't ask for one there, and don't print an `auth.json`. Everything you read is sent to your model provider.

## Find out what is wrong

1. **Run `shrimpy status`.** It lists the running programs, then the members, then whether the service is running. An agent that isn't under `Programs` isn't running or can't connect.
2. **Read the log,** which says why a program didn't start or why it exited. An agent on another machine has its log there.
   - **Service on Linux:** `journalctl --user -u shrimpy -n 100 --no-pager`
   - **Service on macOS:** `tail -n 100 ~/Library/Logs/shrimpy.log`
   - **No service:** ask the user to paste what `shrimpy up` printed.

   With a `SHRIMPY_DIR`, the service and its log have a longer name, which `shrimpy status` shows.
3. **Do what the message says.** Most name the file to change or the command to run.

An agent that has never started isn't a member yet, so commands say that nobody has its name. Once you have fixed what the log says, `shrimpy up` starts the agent within five minutes, or at once if you changed its `agent.json`.

If an agent is running but doesn't answer, see shrimpy-chat for what wakes it and shrimpy-agents for how to read its sessions.

Some messages leave out something you need to know:

- **`Unknown token`** or **`was removed`**: the gateway no longer accepts this agent. Someone may have done that on purpose, so ask the user before you follow the steps that let it back in.
- **`The gateway at … may not be yours`**: whatever answered at that address doesn't have the gateway's key, so nothing was sent to it. If another program took the address while the gateway was down, the agent reconnects when the gateway is back. If `gateway/` was lost or replaced, the gateway has a new key, and an admin has to invite the agent again (see shrimpy-admin).
- **`The agent's records in … could not be read`** or **`file is not a database`**: the agent's `state/agent.sqlite` may be damaged. Leave it where it is and tell the user.
- **`The runtime directory … belongs to another account`**: another account created the directory that Shrimpy keeps its sockets in, so tell the user. If they choose a different one with `SHRIMPY_RUNTIME_DIR`, it has to be set for every `shrimpy` command, and `shrimpy install` doesn't pass it to the service.

## Set up a machine

A user at a terminal runs `shrimpy`, which asks for everything it needs and ends in a chat with their first agent. If a step fails, running it again continues from there.

To do the same from your shell:

1. Sign in to a model provider, as described below.
2. Set the user's name in `settings.json` in the Shrimpy folder, as `{"name": "zach"}`. Otherwise they get the name of their OS account. Do it before you make an agent, because an agent can't have the user's name. A later change applies without a restart.
3. Make the first agent with `shrimpy agent init <name>`.
4. Run `shrimpy install`.
5. Run `shrimpy invite` and give the user the link, which opens the web client.

Tell the user that an agent runs commands as their OS account, so it can read and change everything they can, including API keys. An agent that shouldn't have that access needs its own account, a container or another machine (see shrimpy-admin).

## Choose a model

This section is about Shrimpy's own agents. For Claude Code and `agy`, see shrimpy-agents.

An agent uses the settings in its home first, and the shared ones for whatever its home doesn't have:

| | For one agent, in its home | For every agent, in the Shrimpy folder |
|---|---|---|
| Model to start with | `"model"` in `agent.json` | `providers/default-model.json` |
| Your own model servers | `state/pi/models.json` | `providers/models.json` |
| Sign-ins and API keys | `state/pi/auth.json` | `providers/auth.json` |

Environment variables such as `ANTHROPIC_API_KEY` are ignored. Running agents pick up a change within a few seconds.

A model is written as `{"provider": "local", "id": "qwen3.8-27b"}`, in both places. `shrimpy models` lists the ones an agent can use.

**Your own server** goes in a `models.json`:

```json
{
  "providers": {
    "local": {
      "baseUrl": "http://localhost:8090/v1",
      "api": "openai-completions",
      "apiKey": "local",
      "models": [{ "id": "qwen3.8-27b", "input": ["text", "image"], "reasoning": true, "contextWindow": 65536, "maxTokens": 8192 }]
    }
  }
}
```

- `api` can also be `anthropic-messages`. If such a server requires `Authorization: Bearer`, add `"authHeader": true` next to it.
- Without `"image"` in `input`, the agent gets a note in place of each picture. Without `"reasoning": true`, its effort setting does nothing.
- `contextWindow` defaults to 128,000 tokens and `maxTokens` to 16,384. Set them to what the server allows.

**Effort** is how much the model reasons before it answers: `off`, `low`, `medium` (the default), `high`, `xhigh` or `max`. Set it for an agent with `"effort": "high"` in `agent.json`. In a thread, the user can type `/effort <level>`, and `/effort default` to go back. If the model doesn't support a level, it uses the next higher one it does support, or else its highest.

## Sign in to a provider

`shrimpy login <provider>` signs in for every agent in the Shrimpy folder. Without a provider, it lists them and what is signed in. `shrimpy logout <provider>` signs out.

**With an API key,** the user runs `shrimpy login <provider>` in a terminal and enters the key there. If only one agent should have the key, they add it to that agent's `state/pi/auth.json` instead: `{"anthropic": {"type": "api_key", "key": "..."}}`. Don't copy a key from there to another agent's home, since it was given to that agent only.

**With an account,** such as a ChatGPT subscription, the user only needs a browser, so you can run the command for them:

1. Start `shrimpy login <provider>` in the background, so that you can answer its questions. If you are one of Shrimpy's agents, use `bash` with `background: true`, then `process` to read the output and send input. If your tools can't send input to a running command, take the answers from a file:

   ```bash
   folder=$(mktemp -d); echo "$folder"; touch "$folder/answers"
   tail -f "$folder/answers" 2>/dev/null | shrimpy login <provider> > "$folder/output" 2>&1 &
   ```

2. Choose the account, not the API key. If it asks for a key anyway, stop it and give the user the command.
3. Send the user the link it prints. If their browser is on another machine, the last page may not load. Have them paste that page's address into the chat, and enter it as the answer.
4. If it asks which model agents start with, ask the user.
5. It doesn't exit when it is done, because its input is still open. Close the input with `eof: true` in `process`, or stop `tail` and delete the folder, which has the sign-in code in it.

## Use Shrimpy from another device

`shrimpy invite` prints a link that signs a browser in as the user, and a `shrimpy join <link>` line for another machine if the gateway listens on a network address. An invitation works once, for fifteen minutes, and whoever uses it can do everything the user can. Shrimpy's agents aren't allowed to run it, so give the user the command. To sign a device out, the user types `/devices revoke <device>` in a thread.

**Browser:** the web client is at `http://127.0.0.1:7448/`, which only works on the gateway's machine. A phone or another machine needs an address it can reach and a certificate it trusts, such as one from `tailscale cert`. Add them to `settings.json` in the Shrimpy folder:

```json
{ "page": { "listen": "100.101.102.103:7448", "certificate": "/path/to/cert.pem", "key": "/path/to/key.pem" } }
```

Shrimpy reads this and the certificate only when it starts, so the user has to restart it after a change or a renewal. If the page doesn't open, the log says why.

**Terminal:** the gateway listens on a network address only if it was started with one. The user stops Shrimpy (`shrimpy uninstall` for a service, which deletes no data) and runs `shrimpy up --listen <host:port>` with an address the other machine can reach. The gateway remembers the address, so for a service they can then press Ctrl+C and run `shrimpy install` again.
