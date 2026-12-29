import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { settingsPath, sharedSkillsPath, workspaceContextPath } from "../folder/index.ts";
import { expectArguments, parsing, UsageError } from "../usage/index.ts";
import type { Command } from "./command.ts";
import { ABOUT_LISTEN, LISTEN_OPTION, listenAddresses } from "./listen.ts";
import { serveUntilStopped } from "./serve.ts";

const serve: Command = {
  name: "gateway serve",
  usage: "--data <dir> [--listen <host:port>]...",
  summary: "Run the gateway in the foreground until it is told to stop. shrimpy up starts it for you.",
  details:
    "The gateway keeps the roster of who is on the network in the data directory, which is made if it does " +
    "not exist. Your name there is set in settings.json in your Shrimpy folder, as {\"name\": \"...\"}, which the " +
    "gateway reads when it starts and whenever the file changes. The gateway's key is in state/key.pem in the data " +
    "directory, made when there is none. It syncs workspace context (Markdown files in context/) and shared skills " +
    "(skills/, filtered by optional include-agents/exclude-agents front matter) from your Shrimpy folder to all " +
    "agents within a few seconds of any change. Prints one JSON " +
    "line when it is listening. SIGTERM or " +
    `Ctrl+C stops it. ${ABOUT_LISTEN} The JSON line has the ` +
    "addresses it listens on as listen, each with the port it got, and names the file as listenKept when this " +
    "start took them from it, and has null there when it did not. It has the fingerprint of the gateway's key as " +
    "fingerprint, which every invitation's link carries. An address that can't be listened on stops " +
    "the start, and the error says which and why. The gateway also serves the web client's page for browsers, at a " +
    "door of its own, and the JSON line has where a browser opens it as page. Without settings it listens on " +
    "127.0.0.1:7448. settings.json sets where it listens, and the certificate and key it serves HTTPS with, as " +
    '{"page": {"listen": "<host:port>", "certificate": "<file>", "key": "<file>"}}, read when the gateway starts. ' +
    "Away from this machine's loopback address it needs a certificate. A door that can't open stays shut, and the " +
    "gateway starts all the same and says why, with page null in the JSON line.",
  async run(args, io) {
    const { values, positionals } = parsing(() =>
      parseArgs({
        args,
        options: {
          data: { type: "string" },
          ...LISTEN_OPTION,
        },
        allowPositionals: true,
      }),
    );
    expectArguments(positionals, []);
    if (values.data === undefined) throw new UsageError("Missing --data.");
    if (values.data === "") throw new UsageError("--data needs a directory.");
    const dataDir = resolve(values.data);
    const listen = listenAddresses(values.listen);
    return serveUntilStopped(
      io,
      async () => {
        // Loaded here, so that no other command loads the gateway or bundles the page.
        const { startGateway } = await import("../../gateway/index.ts");
        const { bundlePage } = await import("../../clients/web/node.ts");
        return startGateway({ dataDir, listen, settings: settingsPath(), context: workspaceContextPath(), skills: sharedSkillsPath(), page: await bundlePage() });
      },
      ({ socket, listening, listeningAsKept, fingerprint, page }) => ({
        event: "listening",
        dataDir,
        socket,
        listen: listening,
        listenKept: listeningAsKept ?? null,
        fingerprint,
        page: page ?? null,
        pid: process.pid,
      }),
    );
  },
};

export const gatewayCommands: Command[] = [serve];
