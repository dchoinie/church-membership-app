import { test, expect } from '@playwright/test';

/**
 * Giving entry: the "Envelope Number" dropdown must list every assigned envelope number.
 *
 * Regression test for a bug where the dropdown was built from /api/members, which returns at
 * most 100 members per request. In churches with more members, envelope numbers belonging to
 * members late in the alphabet were missing.
 *
 * Read-only: opens the Add Giving Record dialog and closes it without saving.
 *
 * Needs a signed-up account that can edit giving (admin, or giving editor on premium) and is
 * exempt from 2FA, on a church with envelope numbers assigned. Set:
 *   E2E_CHURCH_SUBDOMAIN  the church's subdomain (the test uses http://<subdomain>.lvh.me:3000)
 *   E2E_GIVING_EMAIL      the account's email
 *   E2E_GIVING_PASSWORD   the account's password
 *
 * The bug only shows when the church has more than 100 members; the test notes when it doesn't.
 */

const subdomain = process.env.E2E_CHURCH_SUBDOMAIN;
const email = process.env.E2E_GIVING_EMAIL;
const password = process.env.E2E_GIVING_PASSWORD;
const port = process.env.E2E_PORT || '3000';

test.describe('Giving envelope dropdown', () => {
  test.skip(
    !subdomain || !email || !password,
    'Set E2E_CHURCH_SUBDOMAIN, E2E_GIVING_EMAIL and E2E_GIVING_PASSWORD to run this test',
  );

  const baseUrl = `http://${subdomain}.lvh.me:${port}`;

  test('lists every assigned envelope number', async ({ page }, testInfo) => {
    // Sign in through the auth API on the church's subdomain; the session cookie is shared with the page
    const signIn = await page.request.post(`${baseUrl}/api/auth/sign-in/email`, {
      data: { email, password },
      headers: { Origin: baseUrl },
    });
    expect(signIn.ok(), `Sign-in failed (${signIn.status()}): ${await signIn.text()}`).toBe(true);
    const signInBody = await signIn.json();
    expect(
      signInBody.twoFactorRedirect,
      'This account requires 2FA: use a test account that is exempt from 2FA',
    ).toBeFalsy();

    // Expected: every distinct envelope number in the church (envelope 0 is the "Guest" option)
    const directory = await page.request.get(
      `${baseUrl}/api/reports/envelope-directory?format=json&includeDeceased=true`,
    );
    expect(directory.ok(), `Envelope directory failed (${directory.status()}): ${await directory.text()}`).toBe(true);
    const { members } = (await directory.json()) as { members: Array<{ envelopeNumber: number | null }> };
    const expected = Array.from(
      new Set(members.map((m) => m.envelopeNumber).filter((n): n is number => n !== null && n !== 0)),
    ).sort((a, b) => a - b);
    expect(expected.length, 'This church has no envelope numbers assigned, so there is nothing to check').toBeGreaterThan(0);

    // Record whether this church is big enough to have triggered the original bug
    const membersPage = await page.request.get(`${baseUrl}/api/members?page=1&pageSize=1`);
    if (membersPage.ok()) {
      const total: number | undefined = (await membersPage.json()).pagination?.total;
      const note =
        total === undefined
          ? 'Could not read the member count'
          : total > 100
            ? `Church has ${total} members: more than 100, so this run covers the original bug`
            : `Church has only ${total} members: the original bug needs more than 100, so this run doesn't prove the fix`;
      testInfo.annotations.push({ type: 'member count', description: note });
      console.log(note);
    }

    // Open the giving page and wait for the full envelope list to load
    const envelopeListLoaded = page.waitForResponse(
      (res) => res.url().includes('/api/reports/envelope-directory') && res.url().includes('includeDeceased=true'),
    );
    await page.goto(`${baseUrl}/giving`, { waitUntil: 'domcontentloaded' });
    expect((await envelopeListLoaded).ok()).toBe(true);

    await page.getByRole('button', { name: /Add Giving Record/i }).click();
    const dialog = page.getByRole('dialog', { name: /Add Giving Record/i });
    await expect(dialog).toBeVisible();

    await dialog.getByRole('combobox').filter({ hasText: /Select envelope number/i }).click();
    const listbox = page.getByRole('listbox');
    await expect(listbox).toBeVisible();

    const optionTexts = (await listbox.getByRole('option').allTextContents()).map((t) => t.trim());
    expect(optionTexts).toContain('Guest');
    const shown = optionTexts.filter((t) => t !== 'Guest').map((t) => Number(t));

    const missing = expected.filter((n) => !shown.includes(n));
    const extra = shown.filter((n) => !expected.includes(n));
    console.log(`Dropdown shows ${shown.length} envelope numbers; the church has ${expected.length}`);

    expect(missing, `Envelope numbers missing from the dropdown: ${missing.join(', ')}`).toEqual([]);
    expect(extra, `Unexpected envelope numbers in the dropdown: ${extra.join(', ')}`).toEqual([]);

    // Close without saving anything
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
  });
});
