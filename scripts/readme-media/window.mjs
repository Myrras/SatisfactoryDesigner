// A window of the app in headless Chrome, driven over the DevTools protocol, with a
// visible mouse pointer and a recorder.
/* global console, fetch, URL, WebSocket */
import { Buffer } from "node:buffer";
import { execFileSync, spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";

const CHROME =
  process.env.CHROME ??
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

/** Runs in the page: headless Chrome has no pointer of its own. */
const POINTER = `addEventListener("DOMContentLoaded", () => {
  const pointer = document.createElement("div");
  pointer.style.cssText = "position:fixed;left:-50px;top:-50px;z-index:99999;pointer-events:none";
  pointer.innerHTML = '<span style="position:absolute;left:-16px;top:-16px;width:32px;height:32px;border-radius:50%;opacity:0"></span><svg width="26" height="26" style="position:absolute"><path d="M2 1 L2 20 L7 15.5 L10.5 23 L14 21.4 L10.6 14.2 L17 14 Z" fill="#fff" stroke="#111" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  document.documentElement.append(pointer);
  const press = pointer.firstChild;
  addEventListener("pointermove", (e) => { pointer.style.left = e.clientX + "px"; pointer.style.top = e.clientY + "px"; }, true);
  addEventListener("pointerdown", (e) => { press.style.background = e.button === 2 ? "#4fb3ff" : "#ffa927"; press.style.opacity = 0.6; }, true);
  addEventListener("pointerup", () => setTimeout(() => (press.style.opacity = 0), 150), true);
});`;

/** Runs in the page: what the dev mock (\`src/dev/mock.ts\`) makes up comes from the backend. */
const bridge = ({ backend, who, plan, settings }) => `{
  let mock;
  const post = (path, body) => fetch(${JSON.stringify(backend)} + path, { method: "POST", body });
  const own = async (command, args) => {
    switch (command) {
      case "share_send": return void (await post("share_send/${who}", args));
      case "share_next": return (await post("share_next/${who}")).arrayBuffer();
      case "share_start": return (await post("share_start/${who}")).json();
      case "share_join":
      case "share_stop": return void (await post(command + "/${who}"));
      case "recipe_list":
      case "plan_calculate":
      case "plan_summary":
      case "plan_import":
      case "optimise_catalogue":
      case "optimise": return (await post(command, JSON.stringify(args))).json();
      case "settings_load": {
        const { DEFAULTS } = await import("/src/state/settingsStore.ts");
        return { ...DEFAULTS, ...${JSON.stringify(settings)} };
      }
      case "plan_load": return { plan: ${JSON.stringify(plan)}, damaged: null };
      default: return mock(command, args);
    }
  };
  window.__TAURI_INTERNALS__ = { get invoke() { return own; }, set invoke(f) { mock = f; } };
}`;

const BUTTONS = { none: 0, left: 1, right: 2 };

export async function open({
  url,
  backend,
  width = 960,
  height = 560,
  scale = 2,
  dark = true,
  language = "en",
  plan = { version: 1, nodes: [], connections: [] },
  settings = {},
  who = "a",
  pointer = true,
}) {
  const dir = mkdtempSync(join(tmpdir(), "readme-media-"));
  const chrome = spawn(
    CHROME,
    [
      "--headless=new",
      `--user-data-dir=${dir}/profile`,
      "--remote-debugging-port=0",
      `--window-size=${width},${height}`,
      "--no-first-run",
      "--hide-scrollbars",
      "about:blank",
    ],
    { stdio: "ignore" },
  );
  const kill = () => chrome.kill();
  process.on("exit", kill);
  const portFile = `${dir}/profile/DevToolsActivePort`;
  while (!existsSync(portFile)) await sleep(100);
  await sleep(300);
  const port = readFileSync(portFile, "utf8").split("\n")[0];
  const pages = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const socket = new WebSocket(
    pages.find((p) => p.type === "page").webSocketDebuggerUrl,
  );
  await new Promise((done) => (socket.onopen = done));

  let calls = 0;
  const answers = new Map();
  socket.onmessage = ({ data }) => {
    const { id, method, params, result, error } = JSON.parse(data);
    if (id) {
      const { done, fail } = answers.get(id);
      answers.delete(id);
      if (error) fail(new Error(error.message));
      else done(result);
    } else if (method === "Runtime.exceptionThrown") {
      console.error("page:", params.exceptionDetails.exception?.description);
    }
  };
  const send = (method, params = {}) =>
    new Promise((done, fail) => {
      answers.set(++calls, { done, fail });
      socket.send(JSON.stringify({ id: calls, method, params }));
    });
  const js = async (expression) => {
    const { result, exceptionDetails } = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (exceptionDetails) {
      throw new Error(exceptionDetails.exception?.description);
    }
    return result.value;
  };

  await send("Runtime.enable");
  await send("Page.enable");
  await send("Browser.grantPermissions", {
    origin: new URL(url).origin,
    permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"],
  });
  await send("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: scale,
    mobile: false,
  });
  await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  const all = {
    checkUpdates: false,
    language,
    theme: dark ? "dark" : "light",
    ...settings,
  };
  await send("Page.addScriptToEvaluateOnNewDocument", {
    source:
      bridge({ backend, who, plan, settings: all }) + (pointer ? POINTER : ""),
  });
  await send("Page.navigate", { url });
  const loaded = `!!document.querySelector(".react-flow")`;
  for (let i = 0; !(await js(loaded).catch(() => false)); i++) {
    if (i > 100) throw new Error("the app does not start");
    await sleep(200);
  }
  await sleep(1200);

  // --- recording: `[one picture per window, milliseconds]` per frame
  let frames = null;
  let filmedBy = null;
  let partners = [];
  const shot = async (clip) => {
    const { data } = await send("Page.captureScreenshot", {
      format: "png",
      ...(clip && { clip: { ...clip, scale: 1 } }),
    });
    return Buffer.from(data, "base64");
  };
  const frame = async (ms = 70) => {
    if (filmedBy) return filmedBy.frame(ms);
    await sleep(15);
    if (!frames) return;
    const windows = [self, ...partners];
    frames.push([await Promise.all(windows.map((w) => w.shot())), ms]);
  };
  const hold = async (ms) => {
    for (let left = ms; left > 0; left -= 100) {
      await sleep(60);
      await frame(Math.min(left, 100));
    }
  };

  // --- mouse and keys
  let at = [width * 0.5, height * 0.62];
  const mouse = (
    type,
    [x, y],
    button = "none",
    held = button,
    clickCount = 0,
  ) =>
    send("Input.dispatchMouseEvent", {
      type,
      x,
      y,
      button,
      buttons: BUTTONS[held],
      clickCount,
    });
  const move = async (to, button) => {
    const from = at;
    const distance = Math.hypot(to[0] - from[0], to[1] - from[1]);
    const steps = Math.max(2, Math.min(14, Math.round(distance / 30)));
    for (let i = 1; i <= steps; i++) {
      const k = i / steps;
      const eased = k * k * (3 - 2 * k);
      const spot = [0, 1].map((n) => from[n] + (to[n] - from[n]) * eased);
      await mouse("mouseMoved", spot, button);
      await frame();
    }
    at = to;
  };
  const click = async (to, button = "left", count = 1) => {
    await move(to);
    await hold(200);
    for (let n = 1; n <= count; n++) {
      await mouse("mousePressed", to, button, button, n);
      await frame(90);
      await mouse("mouseReleased", to, button, "none", n);
      await frame(90);
    }
    await hold(250);
  };
  /** Along the points, with a button held. */
  const drag = async ([from, ...to], button = "left") => {
    await move(from);
    await hold(200);
    await mouse("mousePressed", from, button, button, 1);
    await frame(120);
    for (const point of to) await move(point, button);
    await hold(250);
    await mouse("mouseReleased", at, button, "none", 1);
    await hold(350);
  };
  const type = async (text) => {
    for (const letter of text) {
      await send("Input.insertText", { text: letter });
      await frame(90);
    }
    await hold(300);
  };
  const press = async (key, windowsVirtualKeyCode, more = {}) => {
    const event = { key, code: key, windowsVirtualKeyCode, ...more };
    await send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...event });
    await send("Input.dispatchKeyEvent", { type: "keyUp", ...event });
    await hold(250);
  };
  /** With Command; `edit` is what macOS makes of it, such as `"copy"`. */
  const command = (letter, edit) =>
    press(letter, letter.toUpperCase().charCodeAt(0), {
      code: `Key${letter.toUpperCase()}`,
      modifiers: 4,
      commands: edit && [edit],
    });

  /** Explains what happens, at the bottom of the picture; `""` hides it. */
  const say = (text) =>
    js(`{
      const id = "readme-caption";
      const caption = document.getElementById(id) ?? document.createElement("div");
      caption.id = id;
      caption.style.cssText = "position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:99998;pointer-events:none;background:#ffa927;color:#111;font:600 17px Barlow,sans-serif;padding:6px 14px;border-radius:6px;white-space:nowrap";
      caption.textContent = ${JSON.stringify(text)};
      caption.hidden = !caption.textContent;
      if (caption.hidden) caption.style.display = "none";
      document.documentElement.append(caption);
    }`);

  // --- finding things
  const box = (find) =>
    js(`(() => {
      const found = ${find};
      if (!found) throw new Error("nothing at " + ${JSON.stringify(find)});
      const { x, y, width, height } = found.getBoundingClientRect();
      return { x, y, width, height };
    })()`);
  /** The middle of what an expression finds. */
  const middle = async (find) => {
    const { x, y, width, height } = await box(find);
    return [x + width / 2, y + height / 2];
  };
  const query = (selector) =>
    middle(`document.querySelector(${JSON.stringify(selector)})`);
  const inNode = (id, selector) =>
    query(`.react-flow__node[data-id="${id}"] ${selector}`);
  const button = (text) =>
    middle(`[...document.querySelectorAll("button, [role^=menuitem]")].find((b) =>
      [b.textContent.trim(), b.firstChild?.textContent.trim(), b.getAttribute("aria-label")].includes(${JSON.stringify(text)}))`);
  const currentPlan = () =>
    js(
      `import("/src/state/planStore.ts").then((m) => m.usePlanStore.getState().plan)`,
    );

  const save = (file) => {
    const list = (n) => {
      const files = frames.map(([pictures, ms], i) => {
        writeFileSync(`${dir}/${n}-${i}.png`, pictures[n]);
        return `file ${n}-${i}.png\nduration ${ms / 1000}`;
      });
      // The last one counts only if it is there twice.
      files.push(`file ${n}-${frames.length - 1}.png`);
      writeFileSync(
        `${dir}/${n}.txt`,
        `ffconcat version 1.0\n${files.join("\n")}\n`,
      );
      return ["-f", "concat", "-safe", "0", "-i", `${dir}/${n}.txt`];
    };
    const palette =
      "split[x][y];[x]palettegen=max_colors=128:stats_mode=diff[p];[y][p]paletteuse=dither=none:diff_mode=rectangle";
    const filter = partners.length
      ? `[0]pad=iw+8:ih:0:0:white[left];[left][1]hstack,${palette}`
      : palette;
    execFileSync("ffmpeg", [
      ...["-v", "error", "-y"],
      ...[self, ...partners].flatMap((_, n) => list(n)),
      ...["-filter_complex", filter, "-fps_mode", "vfr", file],
    ]);
    frames = null;
  };

  const self = {
    js,
    shot,
    frame,
    hold,
    move,
    click,
    drag,
    type,
    press,
    command,
    say,
    box,
    middle,
    query,
    button,
    plan: currentPlan,
    paste: (text) => send("Input.insertText", { text }),
    machine: (id) => inNode(id, 'img[class*="machine"]'),
    limit: (id) => inNode(id, "input"),
    port: (id, handle) =>
      inNode(id, `.react-flow__handle[data-handleid="${handle}"]`),
    /** The id of the newest node with this recipe, or of this type. */
    newest: async (name) =>
      (await currentPlan()).nodes.findLast(
        ({ kind }) => kind.recipe === name || kind.type === name,
      ).id,
    /** Films this window, with others beside it. */
    record: (...others) => {
      partners = others;
      for (const other of others) other.filmWith(self);
      frames = [];
    },
    filmWith: (main) => (filmedBy = main),
    picture: async (file, clip) => {
      mkdirSync(join(file, ".."), { recursive: true });
      writeFileSync(file, await shot(clip));
    },
    save,
    close: async () => {
      process.off("exit", kill);
      socket.close();
      const gone = new Promise((done) => chrome.once("exit", done));
      kill();
      await gone;
      rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    },
  };
  return self;
}
