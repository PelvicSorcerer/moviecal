import SwiftUI

/// The button at the top of each main tab that opens Settings.
struct AccountButton: ToolbarContent {
    @Environment(AppNavigator.self) private var navigator: AppNavigator?

    var body: some ToolbarContent {
        // Sets it apart from the tab's own buttons.
        if #available(iOS 26.0, *) {
            ToolbarSpacer(.fixed, placement: .primaryAction)
        }
        // Stays beside the title where the toolbar is vertical, as on a folded iPhone Duo.
        if #available(iOS 27.1, *) {
            item.axisBehavior(.horizontalOnly)
        } else {
            item
        }
    }

    private var item: some ToolbarContent {
        ToolbarItem(placement: .primaryAction) {
            Button {
                navigator?.isShowingSettings = true
            } label: {
                Label("Account and Settings", systemImage: "person.crop.circle")
            }
            // What people may say to Voice Control.
            .accessibilityInputLabels(["Settings", "Account", "Account and Settings"])
            .accessibilityIdentifier("account-button")
        }
    }
}
