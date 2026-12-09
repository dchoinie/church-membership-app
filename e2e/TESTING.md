# E2E Testing Guide

## Current Status

✅ **Critical flows** - Smoke, auth basics (forgot password, verified email)

## Running Tests

```bash
# Run all tests
npm run test:e2e

# Run smoke tests only
npx playwright test smoke

# Run in UI mode
npm run test:e2e:ui

# Run with debug mode
npm run test:e2e:debug
```

## Test Structure

| Spec | Tests |
|------|-------|
| `smoke.spec.ts` | Root page load, sign-in modal |
| `auth-flow.spec.ts` | Forgot password form, verified email param |
| `giving-envelope-dropdown.spec.ts` | Giving entry lists every envelope number (signed-in, read-only; skipped unless the `E2E_*` variables below are set) |

## Environment Variables

- `BETTER_AUTH_SECRET` - Auth (for forgot password flow)
- `E2E_CHURCH_SUBDOMAIN`, `E2E_GIVING_EMAIL`, `E2E_GIVING_PASSWORD` - Signed-in giving test: a church subdomain (opened as `http://<subdomain>.lvh.me:3000`) and an account that can edit giving and is exempt from 2FA. Use a test or staging database, not production.

## Debugging

```bash
npx playwright test --debug
npx playwright codegen http://localhost:3000
```
