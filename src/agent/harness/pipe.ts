import { connect } from "node:net";

const [socket, token] = process.argv.slice(2);
if (socket === undefined || token === undefined) {
  process.stderr.write("Usage: pipe.ts <socket> <token>\n");
  process.exit(2);
}
const link = connect(socket, () => {
  link.write(`${token}\n`);
  process.stdin.pipe(link);
});
link.pipe(process.stdout);
link.on("close", () => process.exit(0));
link.on("error", (error) => {
  process.stderr.write(`Can't connect to Shrimpy tools: ${error.message}\n`);
  process.exit(1);
});
process.stdin.on("end", () => link.end());
