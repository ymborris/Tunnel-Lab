import assert from "node:assert/strict";
import { test } from "node:test";
import net from "node:net";
import tls from "node:tls";
import { createHash } from "node:crypto";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  httpProbe,
  parseHead,
  socketProbe,
  type Dial,
} from "../src/lib/server/probes";
// Loopback is used only to unit-test the wire helpers. No runtime path bypasses destination checks.
async function fixture(
  handler: (a: string, s: net.Socket) => void,
  fn: (d: Dial) => Promise<void>,
) {
  const server = net.createServer((s) => {
    s.setTimeout(5000, () => s.destroy());
    s.on("error", () => {});
    let all = "";
    s.on("data", (b) => {
      all += b.toString();
      if (all.includes("\r\n\r\n")) handler(all, s);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    await fn({
      hostname: "owned.example.com",
      port: (server.address() as net.AddressInfo).port,
      address: "127.0.0.1",
      encrypted: false,
      path: "/socket",
    });
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
}
test("valid and malformed HTTP head parsing", () => {
  assert.equal(parseHead("HTTP/1.1 200 OK\r\nConnection: close").status, 200);
  assert.throws(() => parseHead("HTTP/1.1 200 OK\r\n Folded: nope"));
});
test("real TCP, HTTP and WebSocket exchanges with a controlled fixture", async () => {
  await fixture(
    (raw, s) => {
      const k = /Sec-WebSocket-Key: (.+)\r\n/.exec(raw)?.[1];
      if (!k) s.end("HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n");
      else
        s.end(
          `HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Accept: ${createHash(
            "sha1",
          )
            .update(k + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
            .digest("base64")}\r\n\r\n`,
        );
    },
    async (d) => {
      assert.equal((await socketProbe(d, "tcp")).status, "available");
      assert.equal((await httpProbe(d, "http")).httpStatus, 200);
      assert.equal((await httpProbe(d, "websocket")).status, "available");
    },
  );
});
test("CONNECT self-target only, authentication status, and no tunnel data", async () => {
  let sent = "";
  await fixture(
    (raw, s) => {
      sent += raw;
      s.end("HTTP/1.1 200 Connection Established\r\n\r\n");
    },
    async (d) => {
      assert.equal(
        (await httpProbe(d, "connect", "another.example.com:443")).status,
        "not-tested",
      );
      assert.equal(
        (await httpProbe(d, "connect", "127.0.0.1:443")).status,
        "available",
      );
      assert.match(sent, /^CONNECT 127\.0\.0\.1:443 HTTP\/1\.1\r\n/);
      assert.equal(sent.indexOf("\r\n\r\n"), sent.length - 4);
    },
  );
  await fixture(
    (_raw, s) => s.end("HTTP/1.1 407 Proxy Authentication Required\r\n\r\n"),
    async (d) => {
      assert.equal(
        (await httpProbe(d, "connect", "127.0.0.1:443")).status,
        "auth-required",
      );
    },
  );
});
test("does not follow redirects or accept an invalid WebSocket key", async () => {
  await fixture(
    (raw, s) =>
      s.end(
        raw.includes("Upgrade: websocket")
          ? "HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Accept: wrong\r\n\r\n"
          : "HTTP/1.1 302 Found\r\nLocation: https://127.0.0.1/\r\n\r\n",
      ),
    async (d) => {
      assert.equal((await httpProbe(d, "http")).httpStatus, 302);
      assert.equal((await httpProbe(d, "websocket")).status, "unsupported");
    },
  );
});
test("absolute socket deadline", async () => {
  await fixture(
    () => {},
    async (d) => assert.equal((await httpProbe(d, "http")).status, "timed-out"),
  );
});
test(
  "real TLS: untrusted, trusted, and hostname mismatch",
  { skip: spawnSync("openssl", ["version"]).status !== 0 },
  async () => {
    const folder = mkdtempSync(join(tmpdir(), "tl-test-")),
      key = join(folder, "key.pem"),
      cert = join(folder, "cert.pem");
    let server: tls.Server | undefined;
    try {
      execFileSync(
        "openssl",
        [
          "req",
          "-x509",
          "-nodes",
          "-newkey",
          "rsa:2048",
          "-keyout",
          key,
          "-out",
          cert,
          "-days",
          "1",
          "-subj",
          "/CN=owned.example.com",
          "-addext",
          "subjectAltName=DNS:owned.example.com",
        ],
        { stdio: "ignore" },
      );
      server = tls.createServer({
        key: readFileSync(key),
        cert: readFileSync(cert),
      });
      await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
      const port = (server.address() as net.AddressInfo).port;
      assert.equal(
        (
          await socketProbe(
            {
              hostname: "owned.example.com",
              address: "127.0.0.1",
              port,
              encrypted: true,
              path: "/",
            },
            "tls",
          )
        ).status,
        "unavailable",
      );
      const x = await new Promise<{
        status: number | null;
        out: string;
        err: string;
      }>((res, rej) => {
        const p = spawn(
          process.execPath,
          ["--import", "tsx", "tests/fixtures/tls-check.ts", String(port)],
          { env: { ...process.env, NODE_EXTRA_CA_CERTS: cert } },
        );
        let out = "",
          err = "";
        p.stdout.on("data", (v) => (out += v));
        p.stderr.on("data", (v) => (err += v));
        p.on("error", rej);
        p.on("close", (status) => res({ status, out, err }));
      });
      assert.equal(x.status, 0, x.err);
      assert.deepEqual(JSON.parse(x.out), [
        "available",
        "unavailable",
        "The certificate does not match the hostname (SNI).",
      ]);
    } finally {
      if (server) await new Promise<void>((r) => server!.close(() => r()));
      rmSync(folder, { recursive: true, force: true });
    }
  },
);
