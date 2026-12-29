// Stands in for the app's backend: real numbers from `designer-core` over HTTP, and a
// line between two test windows. On loopback only.
import { Buffer } from "node:buffer";
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:http";
import process from "node:process";

export const CODE = "sfdexample7invite7code7only7for7this7picture";

/** A made-up file, with a recipe that does not exist. */
const IMPORTED = JSON.stringify({
  Version: "1.0",
  Theme: "dark",
  Data: [
    { Name: "Iron Ore", X: 0, Y: 100, Max: "120" },
    { Name: "Iron Ingot", X: 240, Y: 100, Inputs: { "Iron Ore": [0] } },
    { Name: "Iron Plate", X: 480, Y: 20, Inputs: { "Iron Ingot": [1] } },
    { Name: "Old Alloy Plate", X: 480, Y: 180, Inputs: { "Iron Ingot": [1] } },
  ],
});

/** As `cargo` says where it is: the target folder differs per setup. */
function buildTool(root) {
  const args =
    "build --release -p designer-core --example readme_media --message-format=json";
  const lines = execFileSync("cargo", args.split(" "), {
    cwd: root,
    maxBuffer: 1 << 28,
    stdio: ["ignore", "pipe", "inherit"],
  });
  return lines
    .toString()
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line))
    .find((m) => m.target?.name === "readme_media" && m.executable).executable;
}

export async function startBackend(root) {
  const tool = buildTool(root);

  // Per window what it still has to hear, and its call that waits for that.
  const queue = { a: [], b: [] };
  const waiting = {};
  const push = (to, kind, body = Buffer.alloc(0)) => {
    const message = Buffer.concat([Buffer.from([kind]), body]);
    if (!waiting[to]) return queue[to].push(message);
    waiting[to].end(message);
    delete waiting[to];
  };

  const server = createServer(async (req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    const [, command, who] = req.url.split("/");
    const other = who === "a" ? "b" : "a";
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    // The first byte of an event is its type, see `shareNext`.
    switch (command) {
      case "share_start":
        for (const w of ["a", "b"]) {
          queue[w] = [];
          delete waiting[w];
        }
        return res.end(JSON.stringify({ code: CODE, local: false }));
      case "share_join":
        push("a", 1);
        push("b", 1);
        return res.end();
      case "share_send":
        push(other, 0, body);
        return res.end();
      case "share_stop":
        return res.end();
      case "share_next":
        if (queue[who].length) return res.end(queue[who].shift());
        waiting[who] = res;
        return;
    }
    const child = spawn(tool, [command], {
      stdio: ["pipe", "pipe", "inherit"],
    });
    child.stdout.pipe(res);
    child.stdin.end(command === "plan_import" ? IMPORTED : body);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  process.on("exit", () => server.close());
  return `http://127.0.0.1:${server.address().port}/`;
}
