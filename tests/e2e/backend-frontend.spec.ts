import { join } from 'node:path';
import { expect, test, type Page, type Response } from '@playwright/test';

const isPost = (response: Response, action: string) =>
  new URL(response.url()).pathname.endsWith(`/api/lab/${action}`) && response.request().method() === 'POST';

async function verifyApi(page: Page, response: Response) {
  expect(response.status()).toBe(200);
  if (process.env.TL_REQUIRE_SPLIT === '1') {
    const frontend = new URL(page.url()).origin;
    expect(new URL(response.url()).origin).not.toBe(frontend);
    expect(new URL(response.url()).protocol).toBe('https:');
    expect(await response.headerValue('access-control-allow-origin')).toBe(frontend);
  }
  return response.json();
}

async function navigate(page: Page, mobile: boolean, tool: 'Host Checker' | 'Domain Explorer' | 'IP Hunter' | 'Test History') {
  if (!mobile) {
    await page.getByRole('navigation', { name: 'Workspace navigation' }).getByRole('link', { name: tool, exact: true }).click();
  } else {
    const tab = tool === 'Host Checker' ? 'Check' : tool === 'Test History' ? 'More' : 'Discover';
    await page.getByRole('navigation', { name: 'Mobile navigation' }).getByRole('button', { name: tab, exact: true }).click();
    if (tab !== 'Check') await page.getByRole('dialog').getByRole('button', { name: tool, exact: true }).click();
  }
  await expect(page.getByRole('heading', { name: tool, exact: true })).toBeVisible();
}

test('DNS-only result, local analyzer, history, and active permission gate', async ({ page, isMobile }, info) => {
  await page.goto('./');
  await navigate(page, isMobile, 'Host Checker');
  await page.getByRole('textbox', { name: 'Hostname', exact: true }).fill('example.com');
  const [response] = await Promise.all([
    page.waitForResponse(r => isPost(r, 'check')),
    page.getByRole('button', { name: 'Run DNS check', exact: true }).click(),
  ]);
  const { report } = await verifyApi(page, response);
  expect(report.hostname ?? report.host).toBe('example.com');
  expect(report.addresses ?? report.ips).not.toHaveLength(0);
  expect(['dns', 'dns-only']).toContain(report.authorization);
  await expect(page.getByText('Not tested', { exact: true })).toHaveCount(5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(await page.evaluate(() => innerWidth));
  if (process.env.TL_QA_DIR) await page.screenshot({ path: join(process.env.TL_QA_DIR, `${info.project.name.toLowerCase()}-split-api.png`) });

  await page.getByRole('button', { name: 'Authorized checks', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Verify & run checks', exact: true })).toBeDisabled();
  const [status] = await Promise.all([
    page.waitForResponse(r => isPost(r, 'status')),
    page.getByRole('button', { name: 'Analyze results', exact: true }).click(),
  ]);
  const analyzer = await verifyApi(page, status);
  await expect(page.getByText('Verify an endpoint you control', { exact: true })).toBeVisible();
  if (!analyzer.ai) await expect(page.getByText(/No AI key is configured/)).toBeVisible();
  await navigate(page, isMobile, 'Test History');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('tunnellab.history.v1') ?? '[]'));
  expect(saved.map((s: { id: string }) => s.id)).toContain(report.id);
});

test('public DNS, certificate provenance tab, and reverse-IP lookup', async ({ page, isMobile }) => {
  await page.goto('./');
  await navigate(page, isMobile, 'Domain Explorer');
  await page.getByRole('textbox', { name: 'Domain name', exact: true }).fill('example.com');
  const [domain] = await Promise.all([
    page.waitForResponse(r => isPost(r, 'domain')),
    page.getByRole('button', { name: 'Explore domain', exact: true }).click(),
  ]);
  const data = await verifyApi(page, domain);
  expect(data.records.map((r: { type: string }) => r.type)).toEqual(['A', 'AAAA', 'CNAME', 'NS', 'MX']);
  await expect(page.getByRole('button', { name: 'Open in Host Checker' })).toBeVisible();
  await page.getByRole('button', { name: 'Certificates', exact: true }).click();
  await expect(page.getByText(/publicly logged certificates|public certificate log entries/)).toBeVisible();

  await navigate(page, isMobile, 'IP Hunter');
  await page.getByRole('textbox', { name: 'Public IP address', exact: true }).fill('2606:4700:4700::1111');
  const [ip] = await Promise.all([
    page.waitForResponse(r => isPost(r, 'ip')),
    page.getByRole('button', { name: 'Find domains', exact: true }).click(),
  ]);
  const intel = await verifyApi(page, ip);
  expect(intel.ip).toBe('2606:4700:4700::1111');
  expect(intel.sources).toHaveLength(3);
  const ptr = (intel.candidates ?? intel.names)[0];
  if (ptr) await expect(page.getByText(ptr.name, { exact: true }).first()).toBeVisible();
  else await expect(page.getByText(/No (candidate domains|matching hostnames|candidate names)/)).toBeVisible();
});
