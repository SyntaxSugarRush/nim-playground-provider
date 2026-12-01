import { expect, test } from "bun:test";
import { join } from "node:path";

const root = join(import.meta.dir, "..");

// Env defaults live in a module-level object, so read them from a child
// process with the override variables removed.
const readEnv = async (names: string[]): Promise<Record<string, string>> => {
  const env = { ...process.env };
  for (const name of names) delete env[name];
  const child = Bun.spawn(
    [
      process.execPath,
      "-e",
      `import { env } from "./src/constants.ts"; console.log(JSON.stringify({
        headers: env.upstreamHeadersTimeoutMs,
        body: env.upstreamBodyTimeoutMs,
      }));`,
    ],
    { cwd: root, env, stdout: "pipe", stderr: "pipe" },
  );
  const [code, stdout] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
  ]);
  expect(code).toBe(0);
  return JSON.parse(stdout.trim());
};

test("upstream timeouts default past NVIDIA's queue delay", async () => {
  const values = await readEnv([
    "UPSTREAM_HEADERS_TIMEOUT_MS",
    "UPSTREAM_BODY_TIMEOUT_MS",
  ]);
  expect(Number(values.headers)).toBe(600_000);
  expect(Number(values.body)).toBe(300_000);
});

test("upstream timeouts honour env overrides", async () => {
  const child = Bun.spawn(
    [
      process.execPath,
      "-e",
      `import { env } from "./src/constants.ts"; console.log(env.upstreamHeadersTimeoutMs);`,
    ],
    {
      cwd: root,
      env: {
        ...process.env,
        UPSTREAM_HEADERS_TIMEOUT_MS: "450000",
        UPSTREAM_BODY_TIMEOUT_MS: "450000",
      },
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const [code, stdout] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
  ]);
  expect(code).toBe(0);
  expect(stdout.trim()).toBe("450000");
});

test("Dockerfile raises Bun's HTTP idle timeout past the upstream ceiling", async () => {
  const dockerfile = await Bun.file(join(root, "Dockerfile")).text();
  expect(dockerfile).toContain("ENV BUN_CONFIG_HTTP_IDLE_TIMEOUT=900");
});
