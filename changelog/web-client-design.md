### Changed

- The lighthouse's lamp is always lit in the web and terminal clients. It goes dark only without a connection to the gateway.
- In the web client the header casts a shadow on the agents and rooms scrolled under it.
- On a phone the web client lists agents and rooms in two columns.
- On a tablet, or a folding phone turned sideways, the agents and rooms fill the screen until one is opened. The terminal client does the same from 96 to 127 columns.
- In an agent's files, a folder's arrow and name expand it in the tree, and the arrow at the end of its row opens its page. The rows are shorter.
- An empty folder in an agent's files says "empty" and doesn't open, in the web and terminal clients.
- In an agent's files, `context/` opens as one page in the web and terminal clients: every file the agent reads from it, in the agent's order, then what the agent skips and why.
- Several inputs queued for an agent take one row, such as "16 queued". It opens to a line for each in the web client, and Ctrl+O lists the first four in the terminal client.
- On a phone or a tablet, Return adds a line to a message in the web client, and the send button sends it. With a keyboard attached, Ctrl+Enter or Cmd+Enter sends it too. The line of keys under the input is gone there.

### Fixed

- iPhones and iPads no longer zoom in on the web client when an input is tapped in landscape or on a tablet.
- A message queued for an agent shows its own words. It started with what the agent is told about the thread.
