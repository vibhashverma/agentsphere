import { expect, test, type Page } from "@playwright/test";
import path from "node:path";

const shots = path.resolve(__dirname, "../../../evidence/assessment-01-frontend");
async function login(page: Page, email: string) {
  await page.goto("/");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("demo-password-123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "AgentSphere" })).toBeVisible();
  await page.waitForURL("**/workspace");
}

test("invalid login shows a safe error", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Email").fill("owner@acme.test");
  await page.getByLabel("Password").fill("wrong-password-123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("invalid credentials")).toBeVisible();
  await page.getByLabel("Password").fill("x");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("At least 10 characters")).toBeVisible();
});

test("builder journey: create agent, run, approval, trace", async ({ page }) => {
  await login(page, "owner@acme.test");
  await expect(page.getByText("Tokens this month")).toBeVisible();
  await page.screenshot({ path: `${shots}/usage-dashboard.png` });

  await page.getByRole("button", { name: "Agents" }).click();
  await page.getByRole("button", { name: "Create & publish v1" }).click(); // empty form -> client validation
  await expect(page.getByText("Name is required")).toBeVisible();
  const name = `Support bot ${Date.now()}`;
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("System prompt").fill("You are a support assistant.");
  await page.getByLabel("echo").check();
  await page.getByLabel(/send_email/).check();
  await page.getByRole("button", { name: "Create & publish v1" }).click();
  await expect(page.getByRole("button", { name })).toBeVisible();
  await page.screenshot({ path: `${shots}/agent-builder.png` });
  await page.getByRole("button", { name }).click();
  await expect(page.getByText("You are a support assistant.")).toBeVisible();
  await page.screenshot({ path: `${shots}/prompt-version-history.png` });

  await page.getByRole("button", { name: "Run" }).click();
  await page.getByLabel("Agent").selectOption({ label: name });
  await page.getByLabel("Input").fill('hello [[tool:echo {"text":"hi"}]]');
  await page.getByRole("button", { name: "Run agent" }).click();
  await expect(page.getByTestId("output")).toContainText("Completed using echo");
  await page.screenshot({ path: `${shots}/execution-trace.png` });

  await page.getByLabel("Input").fill('mail [[tool:send_email {"to":"a@b.test","body":"hi"}]]');
  await page.getByRole("button", { name: "Run agent" }).click();
  await expect(page.getByText("Status: awaiting_approval")).toBeVisible();
  await page.getByRole("button", { name: "Approvals" }).click();
  await page.getByRole("button", { name: "Approve" }).first().click();
  await expect(page.getByText("approved").first()).toBeVisible();
  await page.screenshot({ path: `${shots}/workflow-approval.png` });
});

test("auditor is blocked server-side from creating agents", async ({ page }) => {
  await login(page, "auditor@acme.test");
  await page.getByRole("button", { name: "Agents" }).click();
  await page.getByLabel("Name").fill("nope");
  await page.getByLabel("System prompt").fill("x");
  await page.getByRole("button", { name: "Create & publish v1" }).click();
  await expect(page.getByText(/requires agent:write/)).toBeVisible();
  await page.screenshot({ path: `${shots}/auditor-forbidden.png` });
});

test("knowledge upload ingests and retrieves", async ({ page }) => {
  await login(page, "owner@acme.test");
  await page.getByRole("button", { name: "Knowledge" }).click();
  await page.getByLabel("New source name").fill(`KB ${Date.now()}`);
  await page.getByRole("button", { name: "Add source" }).click();
  await page.locator('input[type=file]').last().setInputFiles({ name: `policy-${Date.now()}.txt`, mimeType: "text/plain", buffer: Buffer.from("Refunds are processed within 14 days of purchase.") });
  await expect(page.getByText(/ready, 1 chunks/).first()).toBeVisible({ timeout: 15000 });
  await page.getByLabel("Retrieval test query").last().fill("refund days");
  await page.getByRole("button", { name: "Search" }).last().click();
  await expect(page.getByText(/Refunds are processed/).first()).toBeVisible();
  await page.screenshot({ path: `${shots}/knowledge-ingestion.png` });
});

test("workflow builder: build, run, approve", async ({ page }) => {
  await login(page, "owner@acme.test");
  await page.getByRole("button", { name: "Workflows" }).click();
  const wf = `Report flow ${Date.now()}`;
  await page.getByLabel("Workflow name").fill(wf);
  await page.getByRole("button", { name: "+ agent" }).click();
  await page.getByLabel("Step 1 agent").selectOption({ index: 1 });
  await page.getByLabel("Step 1 prompt").fill("Summarise {{input}}");
  await page.getByRole("button", { name: "+ approval" }).click();
  await page.getByLabel("Step 2 message").fill("Publish summary?");
  await page.getByRole("button", { name: "Save & publish" }).click();
  const card = page.getByTestId("wf").filter({ hasText: wf });
  await expect(card).toBeVisible();
  await page.getByLabel("Workflow run input").fill("Q3 numbers");
  await card.getByRole("button", { name: "Run" }).click();
  await expect(page.getByText(/awaiting_approval — step 1/).first()).toBeVisible();
  await page.screenshot({ path: `${shots}/workflow-builder.png` });
  await page.getByRole("button", { name: "Approvals" }).click();
  await page.getByRole("button", { name: "Approve" }).first().click();
  await page.getByRole("button", { name: "Workflows" }).click();
  await expect(page.getByText(/succeeded — step 2/).first()).toBeVisible();
});

test("platform admin sees the admin console", async ({ page }) => {
  await login(page, "admin@platform.test");
  await expect(page.getByText("Platform usage")).toBeVisible();
  await page.screenshot({ path: `${shots}/admin-console.png` });
});
