import XCTest

/// Exercises the required sign-in → main-tabs happy path end to end
/// against the real app process. `-UITestMockAuth` swaps in
/// `UITestFakeSupabaseAuthClient` (Debug-only, see `MoviecalApp`) so the
/// test is deterministic and needs no live Supabase project.
final class SignInToMainTabsUITests: XCTestCase {
    /// These waits resolve in about a second on an idle machine. They are set
    /// far above that because the CI runner is an 8 GB Mac that is routinely
    /// swapping, where the simulator can take tens of seconds to render a
    /// view. The timeout only bounds a hang, so a generous value costs nothing
    /// on a healthy run and prevents a false red on a slow one (MOV-313).
    private static let elementWaitTimeout: TimeInterval = 45

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    func testSignInTransitionsToMainTabs() throws {
        let app = XCUIApplication()
        app.launchArguments += ["-UITestMockAuth"]
        app.launch()

        let emailField = app.textFields["signIn.email"]
        XCTAssertTrue(emailField.waitForExistence(timeout: Self.elementWaitTimeout))
        emailField.tap()
        emailField.typeText("person@example.com")

        let passwordField = app.secureTextFields["signIn.password"]
        XCTAssertTrue(passwordField.exists)
        passwordField.tap()
        passwordField.typeText("correct horse battery")

        // Showing the password keeps what was typed and keeps the keyboard.
        app.buttons["signIn.showPassword"].tap()
        let shownPassword = app.textFields["signIn.password"]
        XCTAssertTrue(shownPassword.waitForExistence(timeout: Self.elementWaitTimeout))
        XCTAssertEqual(shownPassword.value as? String, "correct horse battery")
        shownPassword.typeText(" staple")
        XCTAssertEqual(shownPassword.value as? String, "correct horse battery staple")

        app.buttons["signIn.showPassword"].tap()
        XCTAssertTrue(passwordField.waitForExistence(timeout: Self.elementWaitTimeout))

        app.buttons["signIn.submit"].tap()

        // iOS may offer to save the password, which hides the tabs until it is answered.
        let notNow = app.buttons["Not Now"]
        if notNow.waitForExistence(timeout: 10) { notNow.tap() }

        let tabBar = app.tabBars.firstMatch
        XCTAssertTrue(tabBar.buttons["Search"].waitForExistence(timeout: Self.elementWaitTimeout))
        XCTAssertTrue(tabBar.buttons["Watchlists"].exists)
        XCTAssertFalse(tabBar.buttons["Settings"].exists)

        // Settings is behind the account button on every tab.
        for tab in ["Search", "Watchlists", "Friends"] {
            tabBar.buttons[tab].tap()
            let account = app.buttons["account-button"]
            XCTAssertTrue(account.waitForExistence(timeout: Self.elementWaitTimeout))
            XCTAssertEqual(account.label, "Account and Settings")
            account.tap()
            XCTAssertTrue(app.buttons["settings.deleteAccount"].waitForExistence(timeout: Self.elementWaitTimeout))
            app.buttons["settings.close"].tap()
            XCTAssertTrue(app.buttons["settings.close"].waitForNonExistence(timeout: Self.elementWaitTimeout))
        }

        // Signing out takes Settings away with it.
        app.buttons["account-button"].tap()
        let signOut = app.buttons["settings.signOut"]
        XCTAssertTrue(signOut.waitForExistence(timeout: Self.elementWaitTimeout))
        signOut.tap()
        XCTAssertTrue(app.textFields["signIn.email"].waitForExistence(timeout: Self.elementWaitTimeout))
        XCTAssertFalse(signOut.exists)
    }
}
