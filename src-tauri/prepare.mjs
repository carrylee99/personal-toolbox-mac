import { build } from "esbuild";
import { readFile, writeFile, copyFile, cp, mkdir, readdir, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

process.chdir(fileURLToPath(new URL(".", import.meta.url)));
const require = createRequire(import.meta.url);
await rm("web", { recursive: true, force: true });
await mkdir("web/assets", { recursive: true });
await cp("bridge/quota", "web/quota", { recursive: true });
// 主窗口按需加载，浮窗使用同一套工具和样式。
for (const file of ["tools.html", "tools-host.js", "tools-host.css", "tools-panel.css"]) {
  await copyFile("bridge/tools/" + file, "web/" + file);
}
await build({
  entryPoints: ["bridge/tools/panel.js"], outfile: "web/tools-panel.js",
  alias: {diff: require.resolve("diff")}, bundle: true, format: "esm", platform: "browser", target: "safari15"
});
await mkdir("icons", { recursive: true });
await copyFile("../assets/logo.png", "web/assets/logo.png");
const sizes = [16, 32, 128, 256, 512];
await mkdir("icons/icon.iconset", { recursive: true });
for (const size of sizes) {
  for (const scale of [1, 2]) {
    const dim = String(size * scale);
    const filename = "icon_" + size + "x" + size + (scale === 2 ? "@2x" : "") + ".png";
    execFileSync("sips", ["-z", dim, dim, "../assets/logo.png", "--out", "icons/icon.iconset/" + filename]);
  }
}
execFileSync("iconutil", ["-c", "icns", "icons/icon.iconset", "-o", "icons/icon.icns"]);
await copyFile("icons/icon.iconset/icon_128x128.png", "icons/icon.png");

// 同一套页面分别打包，旧 Electron 入口、名称和资源路径保持不变。
for (const file of await readdir("../src")) {
  if (!/\.(html|css|js)$/.test(file)) {
    continue;
  }
  let source = await readFile("../src/" + file, "utf8");
  if (file.endsWith(".html")) {
    source = source.replaceAll("记性不好", "记性真不好")
      .replace("默认 ⌥ T", "默认 ⌥ ⇧ T")
      .replace("../assets/", "./assets/")
      .replace(/connect-src [^;]+;/, "connect-src 'self' ipc: http://ipc.localhost;")
      .replace("</head>", '<script src="./bridge.js"></script></head>');
  }
  if (file === "index.html") {
    // 常驻编辑器只在独立新版加载，Electron 仍使用原来的抽屉。
    await cp("bridge/tabler", "web/tabler", { recursive: true });
    await copyFile("bridge/modules.css", "web/modules.css");
    await copyFile("bridge/memo-paper.css", "web/memo-paper.css");
    await copyFile("bridge/memo-paper.js", "web/memo-paper.js");
    source = source.replace("</head>", '<link rel="stylesheet" href="./memo-paper.css" /><link rel="stylesheet" href="./modules.css" /><link rel="stylesheet" href="./tools-host.css" /></head>')
      .replace('<script src="./renderer.js">', '<script src="./memo-paper.js"></script><script src="./tools-host.js"></script><script src="./renderer.js">');
  }
  if (file === "index.html" || file === "notch.html") {
    const entry = file === "index.html" ? "renderer.js" : "notch.js";
    source = source.replace(`<script src="./${entry}">`, `<script src="./quota/quota.js"></script><script src="./${entry}">`);
    source = source.replace("</head>", '<link rel="stylesheet" href="./quota/host.css" /></head>');
  }
  if (file === "notch.css") {
    source += "\n" + await readFile("bridge/notch-mac.css", "utf8");
  }
  await writeFile("web/" + file, source);
}
await build({
  entryPoints: ["bridge/index.js"], outfile: "web/bridge.js", bundle: true,
  platform: "browser", target: "safari15", minify: true,
  define: {"process.pid":"1","process.cwd":"virtualCwd"},
  alias: {
    electron: path.resolve("bridge/desktop.js"),
    "node:fs/promises": path.resolve("bridge/files.js"),
    "node:path": require.resolve("path-browserify"),
    "node:crypto": path.resolve("bridge/hash.js"),
    "node:http": path.resolve("bridge/transport.js"),
    "node:https": path.resolve("bridge/transport.js"),
    "node:zlib": path.resolve("bridge/transport.js"),
    "node:os": path.resolve("bridge/transport.js"),
    diff: require.resolve("diff")
  },
  banner:{js:"var virtualCwd = () => '/';"}
});
