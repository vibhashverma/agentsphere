p = 'apps/web/app/workspace/page.tsx'
s = open(p, encoding='utf8').read()
s = s.replace('const TABS = ["Overview", "Agents", "Knowledge", "Tools", "Run", "Executions", "Approvals", "Audit"] as const;',
              'const TABS = ["Overview", "Agents", "Workflows", "Knowledge", "Tools", "Run", "Executions", "Approvals", "Audit", "Admin"] as const;')
s = s.replace('{TABS.map((t) => <button', '{TABS.filter((t) => t !== "Admin" || me.data?.user?.is_platform_admin).map((t) => <button')
s = s.replace('            {tab === "Knowledge" &&', '            {tab === "Workflows" && <Workflows t={tenantId} />}\n            {tab === "Admin" && <Admin />}\n            {tab === "Knowledge" &&')
s = s.replace('import Field from "@/components/Field";', 'import Field from "@/components/Field";\nimport { Admin, Workflows } from "@/components/WorkflowsAdmin";')
open(p, 'w', encoding='utf8').write(s)

p = 'apps/web/e2e/journey.spec.ts'
e = open(p, encoding='utf8').read()
e += '''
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
  await page.getByRole("button", { name: "Admin" }).click();
  await expect(page.getByText("Platform usage")).toBeVisible();
  await page.screenshot({ path: `${shots}/admin-console.png` });
});
'''
open(p, 'w', encoding='utf8').write(e)
