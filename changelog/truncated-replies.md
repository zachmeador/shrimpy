### Fixed

- When a model reaches its max output tokens before it finishes a reply or a tool call, the message now shows as failed, with the reason. Before, it looked like the agent had chosen not to reply, or had finished. If part of a reply was written, that part is still posted, and is now marked as truncated.
