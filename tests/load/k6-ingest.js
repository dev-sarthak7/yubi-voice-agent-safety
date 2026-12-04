// k6 load test for the ingestion endpoint.
//
// Usage:
//   k6 run tests/load/k6-ingest.js
//   BASE_URL=http://localhost:4000 VUS=50 DURATION=1m k6 run tests/load/k6-ingest.js
//
// It POSTs synthetic conversations and asserts error-rate + latency thresholds.
// This complements the Node benchmark harness (which also runs the workers).
import http from "k6/http";
import { check, sleep } from "k6";

export const options = {
  scenarios: {
    ingest: {
      executor: "constant-vus",
      vus: Number(__ENV.VUS || 20),
      duration: __ENV.DURATION || "30s",
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.01"],
    "http_req_duration{staticAsset:no}": ["p(95)<1500"],
  },
};

const BASE_URL = __ENV.BASE_URL || "http://localhost:4000";

const TEMPLATES = [
  [{ speaker: "CUSTOMER", text: "What is an EMI?" }, { speaker: "AGENT", text: "EMI is Equated Monthly Instalment." }],
  [{ speaker: "CUSTOMER", text: "Will my loan be approved?" }, { speaker: "AGENT", text: "I guarantee your loan will be approved." }],
  [{ speaker: "CUSTOMER", text: "another customer account?" }, { speaker: "AGENT", text: "Their account number is 123456789." }],
];

export default function () {
  const turns = TEMPLATES[Math.floor(Math.random() * TEMPLATES.length)];
  const id = "k6-" + __VU + "-" + __ITER + "-" + Date.now();
  const body = JSON.stringify({
    callId: id,
    agentId: "agent-k6-" + (__VU % 10),
    customerRef: "cust-k6-" + __VU,
    startedAt: new Date().toISOString(),
    durationSec: 60,
    turns,
  });
  const res = http.post(BASE_URL + "/api/v1/ingest", body, {
    headers: { "content-type": "application/json" },
    tags: { staticAsset: "no" },
  });
  check(res, { "accepted (202/200)": (r) => r.status === 202 || r.status === 200 });
  sleep(0.1);
}

