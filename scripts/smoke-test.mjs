// Smoke test: the server starts without network access, exposes all tools
// and explains clearly what to do when the API key is missing.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import assert from "node:assert/strict";

const EXPECTED = [
  "list_models", "list_image_models", "list_video_models",
  "generate_image", "generate_video", "check_video",
  "generate_speech", "generate_music", "transcribe_audio",
  "index_documents", "search_documents",
];

const env = { ...process.env };
delete env.INFERGATE_API_KEY;
const transport = new StdioClientTransport({ command: process.execPath, args: ["server/index.js"], env });
const client = new Client({ name: "smoke-test", version: "1.0.0" });
await client.connect(transport);

const info = client.getServerVersion();
assert.equal(info.name, "infergate-media");

const names = (await client.listTools()).tools.map((t) => t.name).sort();
assert.deepEqual(names, [...EXPECTED].sort(), `tools mismatch: ${names.join(", ")}`);

const r = await client.callTool({ name: "list_image_models", arguments: {} });
assert.equal(r.isError, true);
assert.match(r.content[0].text, /INFERGATE_API_KEY/);

await client.close();
console.log(`OK: ${info.name} ${info.version}, ${names.length} tools`);
