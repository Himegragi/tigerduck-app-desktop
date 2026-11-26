import { once } from "node:events";
import { createServer, type RequestListener, type Server } from "node:http";
import { test as desktopTest, withDesktop } from "./electron";

async function listen(server: Server) {
  await once(server.listen(0, "127.0.0.1"), "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing test server address");
  return `http://127.0.0.1:${address.port}`;
}

interface Handler {
  respond: RequestListener;
}

const notFound: RequestListener = (_request, response) => response.writeHead(404).end();

export const test = desktopTest.extend<{
  desktopBuild: "production" | "test";
  backendHandler: Handler;
  schoolHandler: Handler;
  schoolOrigin: string;
  backendOrigin: string;
}, {
  servers: {
    backend: string;
    school: string;
    backendHandler: Handler;
    schoolHandler: Handler;
  };
}>({
  desktopBuild: ["test", { option: true }],
  // eslint-disable-next-line no-empty-pattern
  servers: [async ({}, use) => {
    const backendHandler = { respond: notFound };
    const schoolHandler = { respond: notFound };
    await using backendServer = createServer((request, response) => backendHandler.respond(request, response));
    await using schoolServer = createServer((request, response) => schoolHandler.respond(request, response));
    const [backend, school] = await Promise.all([listen(backendServer), listen(schoolServer)]);
    await use({ backend, school, backendHandler, schoolHandler });
  }, { scope: "worker" }],
  backendHandler: async ({ servers }, use) => {
    try {
      await use(servers.backendHandler);
    } finally {
      servers.backendHandler.respond = notFound;
    }
  },
  schoolHandler: async ({ servers }, use) => {
    try {
      await use(servers.schoolHandler);
    } finally {
      servers.schoolHandler.respond = notFound;
    }
  },
  schoolOrigin: async ({ servers }, use) => {
    await use(servers.school);
  },
  backendOrigin: async ({ servers }, use) => {
    await use(servers.backend);
  },
  desktop: async ({ desktopBuild, servers, systemLanguages }, use, testInfo) => {
    await withDesktop(use, testInfo, {
      systemLanguages,
      build: desktopBuild,
      testEndpoints: { backend: servers.backend, school: servers.school },
    });
  },
});

export { expect } from "@playwright/test";
