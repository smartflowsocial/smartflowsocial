/* eslint-disable testing-library/prefer-screen-queries -- Cypress specs use cy commands, not RTL render queries. */
import { runSupportScript } from "../support/commands";
import { TEST_NPUB } from "../support/nostr-test-keys";

function seedPostedPost(caption: string): Cypress.Chainable<string> {
  return runSupportScript(
    "tests/e2e/support/create-posted-post.ts",
    [TEST_NPUB, caption],
    { failOnNonZeroExit: false }
  ).then(({ stdout }) => {
    const postId = stdout
      .match(/<postId>\s*([^<]+)\s*<\/postId>/s)?.[1]
      ?.trim();
    expect(postId, "seeded posted postId").to.be.a("string").and.not.empty;
    return postId as string;
  });
}

describe("Core: Published lifecycle", () => {
  beforeEach(() => {
    cy.loginNostr({ npub: TEST_NPUB });
  });

  afterEach(() => {
    cy.cleanupNostrUser({ npub: TEST_NPUB });
  });

  it("loads published page and shows seeded posted row", () => {
    const caption = `e2e-pub-${Date.now().toString().slice(-6)}`;
    seedPostedPost(caption).then(() => {
      cy.visitAndCheck("/dashboard/published");
      cy.assertPathname("/dashboard/published");
      cy.getByTestId("published-type-segments").should("be.visible");
      cy.contains(caption, { timeout: 20000 }).should("be.visible");
    });
  });

  it("rejects an unbound delete and acknowledges the confirmed deletion", () => {
    const caption = `e2e-del-pub-${Date.now().toString().slice(-6)}`;
    seedPostedPost(caption).then((postId) => {
      cy.request({
        method: "POST",
        headers: {
          Origin: Cypress.config("baseUrl") ?? "http://localhost:3000",
        },
        url: "/api/dashboard/published",
        form: true,
        failOnStatusCode: false,
        body: { _action: "delete", postId },
      })
        .its("status")
        .should("equal", 409);

      cy.intercept("POST", "/api/dashboard/published").as(
        "withinSessionDelete"
      );
      cy.visitAndCheck("/dashboard/published");
      cy.get('button[aria-label^="Account:"][data-state="closed"]').should(
        "be.visible"
      );
      cy.contains("tr", caption)
        .find('[role="checkbox"]')
        .should("be.visible")
        .focus();
      cy.press(Cypress.Keyboard.Keys.SPACE);
      cy.contains("tr", caption)
        .find('[role="checkbox"]')
        .should("have.attr", "aria-checked", "true");
      cy.contains("button", /^Delete$/)
        .filter(":visible")
        .click();
      cy.get('[role="alertdialog"]').within(() => {
        cy.contains("button", "Delete selected posts").click();
      });
      cy.wait("@withinSessionDelete")
        .its("response.body")
        .should("deep.equal", {
          success: true,
          results: [{ id: postId, type: "post", outcome: "deleted" }],
        });
      cy.contains(caption).should("not.exist");
    });
  });
});
/* eslint-enable testing-library/prefer-screen-queries */
