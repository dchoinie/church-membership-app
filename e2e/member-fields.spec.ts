import { test, expect, type Page, type APIRequestContext } from '@playwright/test';

/**
 * Member fields: every field on the Add Member dialog and the member edit page must save,
 * change and clear. Checks what the server stored (via the API) after each save.
 *
 * Writes data: creates a test household and member ("E2E Member Fields ...") and deletes them
 * at the end, even when the test fails. Use a test church if you have one.
 *
 * Needs a signed-up account that can edit members and is exempt from 2FA. Set:
 *   E2E_CHURCH_SUBDOMAIN   the church's subdomain (the test uses http://<subdomain>.lvh.me:3000)
 *   E2E_MEMBERS_EMAIL      the account's email (falls back to E2E_GIVING_EMAIL)
 *   E2E_MEMBERS_PASSWORD   the account's password (falls back to E2E_GIVING_PASSWORD)
 */

const subdomain = process.env.E2E_CHURCH_SUBDOMAIN;
const email = process.env.E2E_MEMBERS_EMAIL || process.env.E2E_GIVING_EMAIL;
const password = process.env.E2E_MEMBERS_PASSWORD || process.env.E2E_GIVING_PASSWORD;
const port = process.env.E2E_PORT || '3000';
const baseUrl = `http://${subdomain}.lvh.me:${port}`;

type FieldValues = {
  text: Record<string, string>; // label -> value, for text, email, tel, number and date inputs
  select: Record<string, string>; // label -> option shown
  expected: Record<string, unknown>; // API field -> value stored
};

const stamp = Date.now();

const filled: FieldValues = {
  text: {
    'First Name *': 'E2E',
    'Last Name *': `Member Fields ${stamp}`,
    'Middle Name': 'Middle',
    'Preferred Name': 'Pref',
    Suffix: 'Jr.',
    Title: 'Dr.',
    'Maiden Name': 'Maiden',
    'Date of Birth': '1980-02-29',
    Email: `e2e-fields-${stamp}@example.com`,
    'Email 2': 'second@example.com',
    'Phone Home': '507-555-0100',
    'Phone Cell 1': '507-555-0101',
    'Phone Cell 2': '507-555-0102',
    'Baptism Date': '1980-04-06',
    'Confirmation Date': '1994-05-22',
    'Wedding Anniversary': '2005-06-18',
    'Date Received': '2010-01-03',
    'Date Removed': '2025-12-31',
    'Deceased Date': '2025-12-30',
    'Membership Code': 'COMM',
    'Envelope Number': '98765',
  },
  select: {
    Sex: 'Female',
    'Role in Household': 'Spouse',
    'Received By': 'Transfer',
    'Removed By': 'Death',
    'Participation Status': 'Homebound',
  },
  expected: {
    firstName: 'E2E',
    lastName: `Member Fields ${stamp}`,
    middleName: 'Middle',
    preferredName: 'Pref',
    suffix: 'Jr.',
    title: 'Dr.',
    maidenName: 'Maiden',
    dateOfBirth: '1980-02-29',
    email1: `e2e-fields-${stamp}@example.com`,
    email2: 'second@example.com',
    phoneHome: '507-555-0100',
    phoneCell1: '507-555-0101',
    phoneCell2: '507-555-0102',
    baptismDate: '1980-04-06',
    confirmationDate: '1994-05-22',
    weddingAnniversaryDate: '2005-06-18',
    dateReceived: '2010-01-03',
    dateRemoved: '2025-12-31',
    deceasedDate: '2025-12-30',
    membershipCode: 'COMM',
    envelopeNumber: 98765,
    sex: 'female',
    sequence: 'spouse',
    receivedBy: 'transfer',
    removedBy: 'death',
    participation: 'homebound',
  },
};

const changed: FieldValues = {
  text: {
    'First Name *': 'E2E2',
    'Last Name *': `Member Fields ${stamp} B`,
    'Middle Name': 'Mid2',
    'Preferred Name': 'Pref2',
    Suffix: 'Sr.',
    Title: 'Mrs.',
    'Maiden Name': 'Maiden2',
    'Date of Birth': '1975-12-01',
    Email: `e2e-fields-${stamp}-b@example.com`,
    'Email 2': 'two@example.com',
    'Phone Home': '1',
    'Phone Cell 1': '2',
    'Phone Cell 2': '3',
    'Baptism Date': '1975-12-25',
    'Confirmation Date': '1990-04-01',
    'Wedding Anniversary': '2000-01-01',
    'Date Received': '2011-02-02',
    'Date Removed': '2024-03-03',
    'Deceased Date': '2024-03-01',
    'Membership Code': 'VOTING',
    'Envelope Number': '98766',
  },
  select: {
    Sex: 'Male',
    'Role in Household': 'Head of House',
    'Received By': 'Adult Confirmation',
    'Removed By': 'Transfer',
    'Participation Status': 'Military',
  },
  expected: {
    firstName: 'E2E2',
    lastName: `Member Fields ${stamp} B`,
    middleName: 'Mid2',
    preferredName: 'Pref2',
    suffix: 'Sr.',
    title: 'Mrs.',
    maidenName: 'Maiden2',
    dateOfBirth: '1975-12-01',
    email1: `e2e-fields-${stamp}-b@example.com`,
    email2: 'two@example.com',
    phoneHome: '1',
    phoneCell1: '2',
    phoneCell2: '3',
    baptismDate: '1975-12-25',
    confirmationDate: '1990-04-01',
    weddingAnniversaryDate: '2000-01-01',
    dateReceived: '2011-02-02',
    dateRemoved: '2024-03-03',
    deceasedDate: '2024-03-01',
    membershipCode: 'VOTING',
    envelopeNumber: 98766,
    sex: 'male',
    sequence: 'head_of_house',
    receivedBy: 'adult_confirmation',
    removedBy: 'transfer',
    participation: 'military',
  },
};

// Every optional field emptied; names must stay
const clearedText = Object.fromEntries(
  Object.keys(changed.text)
    .filter((label) => !label.endsWith('*'))
    .map((label) => [label, '']),
);
const cleared: FieldValues = {
  text: clearedText,
  select: {
    Sex: '— None —',
    'Role in Household': '— None —',
    'Received By': '— None —',
    'Removed By': '— None —',
    'Participation Status': 'Active',
  },
  expected: Object.fromEntries(
    Object.entries(changed.expected).map(([key, value]) => [
      key,
      key === 'firstName' || key === 'lastName' ? value : key === 'participation' ? 'active' : null,
    ]),
  ),
};

async function csrfHeaders(request: APIRequestContext) {
  const response = await request.get(`${baseUrl}/api/csrf-token`);
  expect(response.ok(), 'Could not get a CSRF token').toBe(true);
  return { 'x-csrf-token': (await response.json()).token as string, Origin: baseUrl };
}

async function fillFields(page: Page, values: FieldValues, scope = page.locator('body')) {
  for (const [label, value] of Object.entries(values.text)) {
    await scope.getByLabel(label, { exact: true }).fill(value);
  }
  for (const [label, option] of Object.entries(values.select)) {
    await scope.getByLabel(label, { exact: true }).click();
    await page.getByRole('option', { name: option, exact: true }).click();
  }
}

async function expectSaved(request: APIRequestContext, memberId: string, step: string, expected: Record<string, unknown>) {
  const response = await request.get(`${baseUrl}/api/members/${memberId}`);
  expect(response.ok(), `${step}: could not read the member back`).toBe(true);
  const { member } = await response.json();
  const saved = Object.fromEntries(Object.keys(expected).map((key) => [key, member[key] ?? null]));
  expect(saved, `${step}: saved values`).toEqual(expected);
}

test.describe('Member fields', () => {
  // The dev server compiles each page on first use, which can take well over the default 10s
  test.use({ actionTimeout: 60_000, navigationTimeout: 120_000 });

  test.skip(
    !subdomain || !email || !password,
    'Set E2E_CHURCH_SUBDOMAIN, E2E_MEMBERS_EMAIL and E2E_MEMBERS_PASSWORD to run this test',
  );

  test('every field saves, changes and clears', async ({ page }) => {
    test.setTimeout(600_000);

    // The pages report save errors with alert(); record them so a failure says why
    const alerts: string[] = [];
    page.on('dialog', async (dialog) => {
      alerts.push(dialog.message());
      await dialog.dismiss();
    });
    const saved = async (step: string, done: () => Promise<void>) => {
      try {
        await done();
      } catch (error) {
        throw new Error(`${step} didn't finish.${alerts.length ? ` The page said: ${alerts.join(' | ')}` : ''}
${error}`);
      }
    };

    const signIn = await page.request.post(`${baseUrl}/api/auth/sign-in/email`, {
      data: { email, password },
      headers: { Origin: baseUrl },
    });
    expect(signIn.ok(), `Sign-in failed (${signIn.status()}): ${await signIn.text()}`).toBe(true);
    expect((await signIn.json()).twoFactorRedirect, 'Use a test account that is exempt from 2FA').toBeFalsy();

    const headers = await csrfHeaders(page.request);
    const created = await page.request.post(`${baseUrl}/api/families`, {
      data: { name: `E2E Member Fields ${stamp}`, type: 'single' },
      headers,
    });
    expect(created.ok(), `Could not create the test household: ${await created.text()}`).toBe(true);
    const householdId: string = (await created.json()).household.id;
    let memberId: string | null = null;

    try {
      // 1. Add Member dialog, every field filled
      await page.goto(`${baseUrl}/membership/household/${householdId}`);
      await page.getByRole('button', { name: 'Add Member' }).first().click();
      const dialog = page.getByRole('dialog', { name: 'Add Member to Household' });
      await fillFields(page, filled, dialog);
      await dialog.getByRole('button', { name: 'Add Member' }).click();
      await saved('Add Member', () => expect(dialog).toBeHidden({ timeout: 60_000 }));

      const householdResponse = await page.request.get(`${baseUrl}/api/families/${householdId}`);
      const householdMembers: Array<{ id: string }> = (await householdResponse.json()).members;
      expect(householdMembers, 'The new member should be in the test household').toHaveLength(1);
      memberId = householdMembers[0].id;
      await expectSaved(page.request, memberId, 'Add Member', filled.expected);

      // 2. Edit page, every field changed
      await page.goto(`${baseUrl}/membership/${memberId}?edit=true`);
      await expect(page.getByLabel('First Name *', { exact: true })).toHaveValue(filled.expected.firstName as string, { timeout: 60_000 });
      await fillFields(page, changed);
      await page.getByRole('button', { name: 'Save' }).click();
      await saved('Edit, every field changed', () =>
        // The button reads "Saving..." while the save runs: wait until neither shows
        expect(page.getByRole('button', { name: /^(Save|Saving)/ })).toBeHidden({ timeout: 60_000 }),
      );
      await expectSaved(page.request, memberId, 'Edit, every field changed', changed.expected);

      // 3. Edit page, every optional field cleared
      await page.goto(`${baseUrl}/membership/${memberId}?edit=true`);
      await expect(page.getByLabel('First Name *', { exact: true })).toHaveValue(changed.expected.firstName as string, { timeout: 60_000 });
      await fillFields(page, cleared);
      await page.getByRole('button', { name: 'Save' }).click();
      await saved('Edit, every field cleared', () =>
        // The button reads "Saving..." while the save runs: wait until neither shows
        expect(page.getByRole('button', { name: /^(Save|Saving)/ })).toBeHidden({ timeout: 60_000 }),
      );
      await expectSaved(page.request, memberId, 'Edit, every field cleared', cleared.expected);
    } finally {
      // Delete everyone in the test household (a failed run may have added a member before
      // its id was known), then the household, which can only be deleted once it's empty
      const cleanupHeaders = await csrfHeaders(page.request);
      const current = await page.request.get(`${baseUrl}/api/families/${householdId}`);
      const leftover: Array<{ id: string }> = current.ok() ? (await current.json()).members ?? [] : [];
      const memberIds = new Set([...leftover.map((m) => m.id), ...(memberId ? [memberId] : [])]);
      for (const id of memberIds) {
        await page.request.delete(`${baseUrl}/api/members/${id}`, { headers: cleanupHeaders });
      }
      const removed = await page.request.delete(`${baseUrl}/api/families/${householdId}`, { headers: cleanupHeaders });
      if (!removed.ok()) {
        console.warn(`Could not delete the test household ${householdId}: ${await removed.text()}`);
      }
    }
  });
});
