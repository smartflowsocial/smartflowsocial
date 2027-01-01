import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { AxeBuilder } from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

import { fixtureTime } from "./fixture-time.mjs";
import { lookupNote } from "./lookup-fixture.mjs";

const routes = [
  { id: "sign-in", route: "/", ready: "Browser Extension", anonymous: true },
  { id: "dashboard", route: "/dashboard", ready: "main" },
  {
    id: "calendar",
    route: `/dashboard/calendar?date=${fixtureTime.toISOString().slice(0, 10)}`,
    ready: "Today",
  },
  { id: "composer", route: "/dashboard/compose", ready: "Save draft" },
  {
    id: "analytics-unavailable",
    route: "/dashboard/analytics",
    ready: "Analytics",
  },
  {
    id: "giveaway-builder",
    route: "/dashboard/giveaway/new",
    ready: "New giveaway",
  },
  {
    id: "broadcast-builder",
    route: "/dashboard/broadcasts/new",
    ready:
      "The local estimate is incomplete or unavailable. Retry or choose explicit recipients.",
  },
  { id: "settings", route: "/dashboard/settings", ready: "Settings" },
];

const devices = {
  desktop: { width: 1440, height: 900 },
  mobile: { width: 390, height: 844 },
};

async function setFixtureSession(page, cookie) {
  if (!cookie) throw new Error("Synthetic session is missing");
  const origin = new URL(
    process.env["VISUAL_ORIGIN"] ?? "http://127.0.0.1:3000"
  ).origin;
  await page
    .context()
    .addCookies([
      { name: "__session", value: cookie, url: origin, httpOnly: true },
    ]);
}

async function openFixture(page, fixture, theme, viewport) {
  const origin = new URL(
    process.env["VISUAL_ORIGIN"] ?? "http://127.0.0.1:3000"
  ).origin;
  await page.setViewportSize(viewport);
  await page.clock.setFixedTime(fixtureTime);
  await page.emulateMedia({ colorScheme: theme });
  await page.addInitScript(() => {
    const violations = [];
    window.qualificationViolations = violations;
    addEventListener("securitypolicyviolation", ({ violatedDirective }) => {
      violations.push(violatedDirective);
    });
  });
  await page.route("**/*", (route) => {
    const target = new URL(route.request().url());
    return target.origin === origin ? route.continue() : route.abort();
  });
  if (!fixture.anonymous) {
    await setFixtureSession(
      page,
      fixture.session ?? process.env["VISUAL_SESSION"]
    );
  }
  const response = await page.goto(fixture.route);
  expect(response?.ok()).toBe(true);
  const scriptPolicy = response
    ?.headers()
    ["content-security-policy"]?.split(";")
    .find((directive) => directive.trim().startsWith("script-src "));
  expect(scriptPolicy).toMatch(/'nonce-[^']+'/);
  expect(scriptPolicy).not.toMatch(/unsafe-inline|unsafe-eval/);
  expect(new URL(page.url()).pathname).toBe(
    new URL(fixture.route, origin).pathname
  );
  if (fixture.ready === "main") {
    await expect(page.getByRole("main")).toBeVisible();
  } else {
    await expect(
      page
        .getByText(fixture.ready, { exact: true })
        .filter({ visible: true })
        .first()
    ).toBeVisible();
  }
  if (!fixture.anonymous) {
    // The SSR placeholder advertises a dialog but only the hydrated trigger sets data-state.
    await expect(
      page.getByRole("button", { name: /^Account:/ })
    ).toHaveAttribute("data-state", "closed");
  }
  await expect(page.locator("html")).toHaveClass(
    theme === "dark" ? /\bdark\b/ : /^(?!.*\bdark\b)/
  );
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}

function imageHash(image) {
  return createHash("sha256").update(image).digest("hex");
}

async function expectCaptureState(page, fixture) {
  if (fixture.route === "/dashboard") {
    await expect(
      page
        .getByText("Synthetic calendar entry", { exact: true })
        .filter({ visible: true })
        .first()
    ).toBeVisible();
  }
  if (fixture.id === "mobile-navigation") {
    await expect(page.locator("#page-sidebar")).toBeInViewport({ ratio: 0.9 });
  }
  if (fixture.id === "calendar") {
    const queues = page
      .getByText("All queues", { exact: true })
      .filter({ visible: true });
    await expect(queues).toBeVisible();
    const header = page.locator('[data-calendar-days-header="true"]');
    await expect(header).toBeVisible();
    await expect
      .poll(() =>
        header.evaluate((element) => {
          let parent = element.parentElement;
          while (parent && getComputedStyle(parent).overflowY !== "auto")
            parent = parent.parentElement;
          return parent?.scrollTop ?? 0;
        })
      )
      .toBeGreaterThan(0);
  }

  if (fixture.id === "composer") {
    await expect(
      page.getByText("Media uploads disabled", { exact: true })
    ).toBeVisible();
  }
  if (fixture.id === "giveaway-builder") {
    await expect(
      page.getByRole("textbox", { name: "Optional title" })
    ).toBeVisible();
  }
  if (fixture.id.startsWith("broadcast-")) {
    await expect(
      page
        .getByText("Estimated audience size:", { exact: true })
        .locator("..")
        .getByText("Unavailable", { exact: true })
    ).toBeVisible();
  }
  if (fixture.id.startsWith("settings")) {
    const presence = page.locator(
      '[aria-label="Show my picture on smartflow.social"]'
    );
    await expect(presence).toHaveAttribute("aria-checked", "false");
    await expect(presence).toBeEnabled();
  }
}

function focusWasRestored(control) {
  return expect(control)
    .toBeFocused({ timeout: 1_500 })
    .then(
      () => true,
      () => false
    );
}

async function capture(page, testInfo, fixture, theme, device, readFocus) {
  const commit = process.env["VISUAL_COMMIT"];
  if (!commit || !/^[a-f0-9]{40}$/.test(commit))
    throw new Error("Visual commit identity is missing");
  const browser = testInfo.project.name;
  const directory = join("artifacts", browser, theme, device, fixture.id);
  await mkdir(directory, { recursive: true });
  // Stabilize motion using Playwright's screenshot option while keeping the page's production CSP.
  const options = { animations: "disabled", caret: "hide", scale: "css" };
  let stable;
  await expect(async () => {
    await expectCaptureState(page, fixture);
    const first = await page.screenshot(options);
    const next = await page.screenshot(options);
    await expectCaptureState(page, fixture);
    expect(imageHash(next)).toBe(imageHash(first));
    stable = next;
  }).toPass({ timeout: 12_000 });
  await writeFile(join(directory, "screen.png"), stable);

  const settingsSelect = fixture.id === "settings-select";
  const auditClosedSelect = settingsSelect && browser === "firefox";
  if (auditClosedSelect) {
    // Firefox CI crashes while axe inspects the expanded listbox in either frame mode.
    // Preserve the expanded screenshot and keyboard evidence, then audit the closed document.
    await page.keyboard.press("Escape");
    await expect(page.getByRole("listbox")).toBeHidden();
    await expect(
      page.getByRole("combobox", { name: "Settings section" })
    ).toBeFocused();
  }
  const auditExpandedSelect = settingsSelect && !auditClosedSelect;
  const dialog = page.getByRole("dialog").or(page.getByRole("alertdialog"));
  const dialogOpen = (await dialog.count()) > 0;
  let audit = new AxeBuilder({ page })
    .options({ xpath: true })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]);
  if (dialogOpen)
    audit = audit.include('[role="dialog"], [role="alertdialog"]');
  if (fixture.id === "mobile-navigation")
    audit = audit.include("#page-sidebar");
  if (auditExpandedSelect) audit = audit.include('[role="listbox"]');
  const results = await audit.analyze();
  // Dimmed or covered content has its own page capture. Keep hidden-focus
  // checks document-wide even while the open dialog or sidebar is audited.
  const background =
    dialogOpen || fixture.id === "mobile-navigation" || auditExpandedSelect
      ? (
          await new AxeBuilder({ page })
            .options({ xpath: true })
            .withRules(["aria-hidden-focus"])
            .analyze()
        ).violations
      : [];
  const violations = [
    ...results.violations.filter(
      ({ id }) => !background.some((violation) => violation.id === id)
    ),
    ...background,
  ]
    .filter(({ impact }) => impact === "serious" || impact === "critical")
    .map(({ id, impact, nodes }) => ({
      id,
      impact,
      targets: nodes.map(({ target }) => target),
      locations: nodes.map(({ xpath, target }) => xpath ?? target),
    }));
  const focusRestored = await readFocus?.();
  const csp = await page.evaluate(() => window.qualificationViolations);
  await writeFile(
    join(directory, "evidence.json"),
    JSON.stringify(
      {
        commit,
        browser,
        theme,
        viewport: devices[device],
        route: fixture.route,
        fixture: fixture.id,
        fixtureTimestamp: fixtureTime.toISOString(),
        imageSha256: imageHash(stable),
        violations,
        accessibilityScope: dialogOpen
          ? "active dialog and document hidden-focus"
          : fixture.id === "mobile-navigation"
            ? "mobile navigation and document hidden-focus"
            : auditExpandedSelect
              ? "expanded settings listbox and document hidden-focus"
              : auditClosedSelect
                ? "document after closing the settings listbox with Escape"
                : "document",
        focusRestored,
        csp,
      },
      null,
      2
    )
  );
  expect(csp, "Production CSP violations during the interaction").toEqual([]);
}

for (const theme of ["light", "dark"]) {
  for (const [device, viewport] of Object.entries(devices)) {
    for (const fixture of routes) {
      test(`${theme} ${device} ${fixture.id}`, async ({ page }, testInfo) => {
        await openFixture(page, fixture, theme, viewport);
        await capture(page, testInfo, fixture, theme, device);
      });
    }

    test(`${theme} ${device} account switching`, async ({ page }, testInfo) => {
      const sessionKey = `${testInfo.project.name}/${theme}/${device}`;
      const sessions = JSON.parse(process.env.VISUAL_SWITCH_SESSIONS ?? "{}")[
        sessionKey
      ];
      const fixture = {
        ...routes[1],
        id: "account-switch",
        session: sessions?.parent,
      };
      if (!sessions) throw new Error("Synthetic switch sessions are missing");
      await openFixture(page, fixture, theme, viewport);
      const account = page.getByRole("button", { name: /^Account:/ });
      await account.press("Enter");
      const dialog = page.getByRole("dialog", { name: "Account" });
      const child = dialog.getByRole("button", { name: "Switch", exact: true });
      await expect(child).toBeVisible();
      await capture(page, testInfo, fixture, theme, device);
      if (process.env.VISUAL_ACK_ACCOUNT_SWITCH !== "true") return;
      await child.click();
      await expect
        .poll(() => new URL(page.url()).searchParams.get("expectedPubkey"))
        .toBe(process.env.VISUAL_CHILD_NPUB);
      await expect
        .poll(async () =>
          (await page.context().cookies()).some(
            ({ name }) => name === "__session"
          )
        )
        .toBe(false);

      const revokedSession = await page
        .context()
        .request.get("/api/dashboard/published", {
          headers: { Cookie: `__session=${sessions.parent}` },
          maxRedirects: 0,
        });
      expect(revokedSession.status()).toBe(302);

      await expect(
        page
          .getByText(routes[0].ready, { exact: true })
          .filter({ visible: true })
      ).toBeVisible();
      await setFixtureSession(page, sessions.child);
      await page.goto("/dashboard");
      await expect(account).toHaveAttribute("data-state", "closed");
      await account.press("Enter");
      await dialog.getByRole("button", { name: "Switch to parent" }).click();
      await expect
        .poll(() => new URL(page.url()).searchParams.get("expectedPubkey"))
        .toBe(process.env.VISUAL_PARENT_NPUB);
      await expect
        .poll(async () =>
          (await page.context().cookies()).some(
            ({ name }) => name === "__session"
          )
        )
        .toBe(false);
    });

    test(`${theme} ${device} published deletion confirmation`, async ({
      page,
    }, testInfo) => {
      const fixture = {
        id: "published-delete",
        route: "/dashboard/published",
        ready: "Synthetic published note",
      };
      await openFixture(page, fixture, theme, viewport);
      const item = page.getByRole("checkbox").filter({ visible: true }).last();
      await item.press("Space");
      const remove = page
        .getByRole("button", { name: "Delete", exact: true })
        .filter({ visible: true });
      await expect(remove).toBeEnabled();

      if (
        process.env.VISUAL_REVISION === "after" &&
        process.env.VISUAL_CONFIRM_PUBLISHED_DELETE === "true"
      ) {
        await remove.press("Enter");
        const confirm = page.getByRole("alertdialog", {
          name: "Delete selected posts?",
        });
        await expect(
          confirm.getByRole("button", { name: "Cancel" })
        ).toBeFocused();
        await capture(page, testInfo, fixture, theme, device);
        await page.keyboard.press("Escape");
        await expect(confirm).toHaveCount(0);
        await expect(remove).toBeFocused();
        await expect(
          page
            .getByText(fixture.ready, { exact: true })
            .filter({ visible: true })
            .first()
        ).toBeVisible();
      } else {
        await capture(page, testInfo, fixture, theme, device);
      }
    });

    test(`${theme} ${device} account dialog keyboard access`, async ({
      page,
    }, testInfo) => {
      const fixture = { ...routes[1], id: "account-dialog" };
      await openFixture(page, fixture, theme, viewport);
      const trigger = page.getByRole("button", { name: /^Account:/ });
      await trigger.press("Enter");
      const dialog = page.getByRole("dialog", { name: "Account" });
      await expect(dialog).toBeVisible();
      await expect(
        dialog.getByRole("button", { name: "Switch", exact: true })
      ).toBeVisible();
      await expect
        .poll(() => page.locator("body").getAttribute("data-scroll-locked"))
        .not.toBeNull();
      await page.keyboard.press("Tab");
      await expect(dialog.locator(":focus")).toBeVisible();
      await capture(page, testInfo, fixture, theme, device);
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(trigger).toBeFocused();
      await expect(page.locator("body")).not.toHaveAttribute(
        "data-scroll-locked",
        /.+/
      );
    });
  }

  test(`${theme} mobile navigation opens and restores keyboard focus`, async ({
    page,
  }, testInfo) => {
    const fixture = { ...routes[1], id: "mobile-navigation" };
    await openFixture(page, fixture, theme, devices.mobile);
    const trigger = page.getByRole("button", { name: "Open navigation" });
    await trigger.press("Enter");
    const close = page.getByRole("button", { name: "Close navigation" });
    await expect(close).toBeFocused();
    await capture(page, testInfo, fixture, theme, "mobile", async () => {
      await close.press("Enter");
      await expect(trigger).toHaveAttribute("aria-expanded", "false");
      return focusWasRestored(trigger);
    });
  });
}

for (const theme of ["light", "dark"]) {
  test(`${theme} mobile reply sheet`, async ({ page }, testInfo) => {
    const fixture = {
      id: "reply-sheet",
      route: `/dashboard/search/posts?q=${lookupNote.id}`,
      ready: lookupNote.content,
    };
    await openFixture(page, fixture, theme, devices.mobile);
    const reply = page.getByRole("button", { name: "Reply", exact: true });
    const sheet = page.getByRole("dialog", { name: "Reply" });
    await page.waitForLoadState("load");
    await expect(async () => {
      if (!(await sheet.isVisible())) await reply.press("Enter");
      await expect(sheet).toBeVisible({ timeout: 800 });
    }).toPass({ timeout: 5_000 });
    await expect
      .poll(() => page.locator("body").getAttribute("data-scroll-locked"))
      .not.toBeNull();
    await page.keyboard.press("Tab");
    await expect(sheet.locator(":focus")).toBeVisible();
    await capture(page, testInfo, fixture, theme, "mobile");
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
  });

  test(`${theme} desktop calendar dropdown`, async ({ page }, testInfo) => {
    const fixture = { ...routes[2], id: "calendar-dropdown" };
    await openFixture(page, fixture, theme, devices.desktop);
    await page.getByRole("button", { name: "Next", exact: true }).click();
    const slot = page
      .getByRole("button", { name: "Open composer in this slot" })
      .first();
    await slot.press("Enter");
    await page
      .getByRole("button", { name: "Create in this slot" })
      .press("Enter");
    const menu = page.getByRole("menu");
    await expect(
      menu.getByRole("menuitem", { name: "Composer (Post)", exact: true })
    ).toBeVisible();
    await capture(page, testInfo, fixture, theme, "desktop", async () => {
      await page.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);
      return focusWasRestored(slot);
    });
  });

  test(`${theme} mobile calendar popover`, async ({ page }, testInfo) => {
    const fixture = { ...routes[2], id: "calendar-popover" };
    await openFixture(page, fixture, theme, devices.mobile);
    await page.getByRole("radio", { name: "Day view", exact: true }).click();
    const trigger = page.getByRole("button", { name: "Pick a date" });
    await trigger.press("Enter");
    await expect(
      page.getByRole("button", { name: "Next month" })
    ).toBeVisible();
    await capture(page, testInfo, fixture, theme, "mobile");
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
  });

  test(`${theme} mobile settings select`, async ({ page }, testInfo) => {
    const fixture = { ...routes[7], id: "settings-select" };
    await openFixture(page, fixture, theme, devices.mobile);
    const trigger = page.getByRole("combobox", { name: "Settings section" });
    const listbox = page.getByRole("listbox");
    await expect(async () => {
      if (await listbox.isVisible()) return;
      await trigger.focus();
      await expect(trigger).toBeFocused({ timeout: 500 });
      await trigger.press("Enter");
      await expect(listbox).toBeVisible({ timeout: 700 });
    }).toPass({ timeout: 5_000 });
    await capture(page, testInfo, fixture, theme, "mobile");
    if (await listbox.isVisible()) await page.keyboard.press("Escape");
    await expect(listbox).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test(`${theme} broadcast required field validation`, async ({
    page,
  }, testInfo) => {
    const fixture = { ...routes[6], id: "broadcast-validation" };
    await openFixture(page, fixture, theme, devices.desktop);
    const input = page.locator("#broadcast-internal-name");
    await input.scrollIntoViewIfNeeded();
    const valid = await input.evaluate((field) => field.reportValidity());
    expect(valid).toBe(false);
    await expect(input).toBeFocused();
    await capture(page, testInfo, fixture, theme, "desktop");
  });
}
