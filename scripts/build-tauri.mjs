import { spawnSync } from "node:child_process";

const bundles = {
  linux: ["--bundles", "deb,rpm"],
  darwin: ["--bundles", "app,dmg"],
  win32: ["--bundles", "msi,nsis"],
}[process.platform];

if (!bundles) {
  throw new Error(`Tauri-Builds werden auf ${process.platform} nicht unterstützt.`);
}

const result = spawnSync(
  process.platform === "win32" ? "tauri.cmd" : "tauri",
  ["build", ...bundles],
  { stdio: "inherit", shell: process.platform === "win32" },
);

if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
