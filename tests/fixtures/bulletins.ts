import { createServer, type RequestListener } from "node:http";
import { test as desktopTest, withDesktop } from "./electron";
import { listen } from "./network";

export const sampleBulletin = {
  id: 105,
  external_id: "131404",
  title: "【學務處】生活助學金",
  title_clean: "生活助學金申請",
  canonical_org: "student_affairs",
  content_tags: ["scholarship"],
  importance: "normal",
  summary: "助學金摘要",
  source_url: "https://bulletin.ntust.edu.tw/p/bulletin-105",
  posted_at: "2026-11-26T00:00:00Z",
  is_deleted: false,
  source: "ntust_general",
};

export const test = desktopTest.extend<{
  backendHandler: { respond: RequestListener };
  schoolOrigin: string;
}, {
  servers: {
    backend: string;
    school: string;
    handler: { respond: RequestListener };
  };
}>({
  // eslint-disable-next-line no-empty-pattern
  servers: [async ({}, use) => {
    const handler: { respond: RequestListener } = {
      respond: (_request, response) => response.writeHead(404).end(),
    };
    await using backendServer = createServer((request, response) => handler.respond(request, response));
    await using schoolServer = createServer((_request, response) => response.end("學校公告原文"));
    const [backend, school] = await Promise.all([listen(backendServer), listen(schoolServer)]);
    await use({ backend, school, handler });
  }, { scope: "worker" }],
  backendHandler: async ({ servers }, use) => {
    try {
      await use(servers.handler);
    } finally {
      servers.handler.respond = (_request, response) => response.writeHead(404).end();
    }
  },
  schoolOrigin: async ({ servers }, use) => {
    await use(servers.school);
  },
  desktop: async ({ servers }, use, testInfo) => {
    await withDesktop(use, testInfo, { backend: servers.backend, school: servers.school });
  },
});

export { expect } from "@playwright/test";
