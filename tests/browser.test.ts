import { expect, test } from "bun:test";
import {
  assertLightpandaSupport,
  BrowserSession,
  detectLightpandaSupport,
  lightpandaServeArgs,
  parseLightpandaVersion,
  supportsLightpandaVersion,
  withAbort,
  withTimeout,
} from "../src/browser.ts";
import type { StealthProxy } from "../src/stealth.ts";

test("lightpandaServeArgs loads iframe sub-resources", () => {
  const args = lightpandaServeArgs(4321, [
    "--http-proxy",
    "http://127.0.0.1:1",
  ]);
  expect(args).toEqual([
    "serve",
    "--host",
    "127.0.0.1",
    "--port",
    "4321",
    "--log-level",
    "error",
    "--load-resources",
    "iframe",
    "--load-resources",
    "stylesheet",
    "--load-resources",
    "image",
    "--load-resources",
    "worker",
    "--http-proxy",
    "http://127.0.0.1:1",
  ]);
});

test("parseLightpandaVersion reads the version banner", () => {
  expect(parseLightpandaVersion("1.0.6\n")).toBe("1.0.6");
  expect(parseLightpandaVersion("0.3.7")).toBe("0.3.7");
  expect(parseLightpandaVersion("not a version")).toBeNull();
});

test("supportsLightpandaVersion accepts 1.x and rejects 0.x", () => {
  expect(supportsLightpandaVersion("1.0.6")).toBe(true);
  expect(supportsLightpandaVersion("1.1.0")).toBe(true);
  expect(supportsLightpandaVersion("0.3.7")).toBe(false);
  expect(supportsLightpandaVersion(null)).toBe(false);
});

test("detectLightpandaSupport reports capability and version", async () => {
  const support = await detectLightpandaSupport(
    "lightpanda",
    async (_exe, args) => {
      if (args[0] === "version")
        return { code: 0, stdout: "1.0.6\n", stderr: "" };
      return {
        code: 0,
        stdout: "  --load-resources <RESOURCE>\n",
        stderr: "",
      };
    },
  );
  expect(support.version).toBe("1.0.6");
  expect(support.supportsLoadResources).toBe(true);
});

test("detectLightpandaSupport flags lightpanda 0.3.x as unsupported", async () => {
  const support = await detectLightpandaSupport(
    "lightpanda",
    async (_exe, args) => {
      if (args[0] === "version")
        return { code: 0, stdout: "0.3.7", stderr: "" };
      return {
        code: 0,
        stdout: "usage: lightpanda serve [OPTIONS]",
        stderr: "",
      };
    },
  );
  expect(support.version).toBe("0.3.7");
  expect(support.supportsLoadResources).toBe(false);
});

test("assertLightpandaSupport rejects 0.3.x with an upgrade hint", () => {
  expect(() =>
    assertLightpandaSupport({ version: "0.3.7", supportsLoadResources: false }),
  ).toThrow(/0\.3\.7.*1\.0\.0/s);
  expect(() =>
    assertLightpandaSupport({ version: "1.0.6", supportsLoadResources: true }),
  ).not.toThrow();
});

test("withTimeout returns the value when the promise resolves in time", async () => {
  const fast = new Promise<string>((r) => setTimeout(() => r("ok"), 5));
  expect(await withTimeout(fast, 1000, "timed out")).toBe("ok");
});

test("withTimeout rejects with msg when the promise hangs", async () => {
  const stuck = new Promise<string>(() => {}); // never settles, no timer refs
  await expect(withTimeout(stuck, 30, "timed out")).rejects.toThrow(
    "timed out",
  );
});

test("withTimeout forwards a non-timeout rejection unchanged", async () => {
  const fail = Promise.reject(new Error("boom"));
  await expect(withTimeout(fail, 1000, "timed out")).rejects.toThrow("boom");
});

test("withAbort releases a stuck operation when reset", async () => {
  const controller = new AbortController();
  const stuck = new Promise<string>(() => {});
  const pending = withAbort(stuck, controller.signal, "mint reset");
  controller.abort();

  await expect(pending).rejects.toMatchObject({
    name: "AbortError",
    message: "mint reset",
  });
});

test("proxy-mode browser fails closed when stealth startup fails", async () => {
  let stops = 0;
  const stealth = {
    async start() {
      throw new Error("unavailable");
    },
    async stop() {
      stops++;
    },
  } as unknown as StealthProxy;
  const session = new BrowserSession({
    lightpandaPath: "unused",
    requireStealth: true,
    stealthFactory: () => stealth,
  });
  const internals = session as unknown as {
    startBrowser(gen: number): Promise<void>;
  };

  await expect(internals.startBrowser(0)).rejects.toThrow(
    "required stealth proxy unavailable",
  );
  expect(stops).toBe(1);
});

test("browser reset detaches a stuck startup from the next generation", async () => {
  const session = new BrowserSession({ lightpandaPath: "unused" });
  const internals = session as unknown as {
    startBrowser(gen: number): Promise<void>;
  };
  let starts = 0;
  internals.startBrowser = async () => {
    starts++;
    return new Promise<void>(() => {});
  };

  const first = session.mintToken();
  while (starts < 1) await Bun.sleep(1);
  await session.reset();
  await expect(first).rejects.toMatchObject({ name: "AbortError" });

  const second = session.mintToken();
  const deadline = Date.now() + 100;
  while (starts < 2 && Date.now() < deadline) await Bun.sleep(1);
  expect(starts).toBe(2);

  await session.reset();
  await expect(second).rejects.toMatchObject({ name: "AbortError" });
});
