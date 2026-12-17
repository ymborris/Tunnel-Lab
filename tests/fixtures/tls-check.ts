import { socketProbe } from "../../src/lib/server/probes";
async function run() {
  const d = {
    hostname: "owned.example.com",
    address: "127.0.0.1",
    encrypted: true,
    path: "/",
    port: Number(process.argv[2]),
  };
  const a = await socketProbe(d, "tls"),
    b = await socketProbe({ ...d, hostname: "wrong.example.com" }, "tls");
  console.log(JSON.stringify([a.status, b.status, b.detail]));
}
void run();
