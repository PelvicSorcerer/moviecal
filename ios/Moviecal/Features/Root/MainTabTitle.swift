import SwiftUI

extension View {
    /// Titles a main tab, with the large title in the top row where it fits.
    /// A screen that is also shown as a sheet passes `isTab` false there, for a
    /// small title that leaves room for the sheet's buttons.
    func mainTabTitle(_ title: String, isTab: Bool = true) -> some View {
        modifier(MainTabTitle(title: title, isTab: isTab))
    }
}

private struct MainTabTitle: ViewModifier {
    let title: String
    let isTab: Bool
    @Environment(\.hasVerticalToolbar) private var hasVerticalToolbar

    func body(content: Content) -> some View {
        content
            .navigationTitle(title)
            .toolbarTitleDisplayMode(displayMode)
    }

    private var displayMode: ToolbarTitleDisplayMode {
        guard isTab else { return .inline }
        let position = MainTabTitlePosition(
            isPhone: UIDevice.current.userInterfaceIdiom == .phone,
            hasVerticalToolbar: hasVerticalToolbar
        )
        return switch position {
        case .topRow: .inlineLarge
        case .automatic: .automatic
        }
    }
}

/// Where a main tab's large title goes.
enum MainTabTitlePosition {
    case topRow
    case automatic

    /// iPad has its tabs in the top row, which would hide the title there. A
    /// vertical toolbar, as on a folded iPhone Duo, already leaves that row free.
    init(isPhone: Bool, hasVerticalToolbar: Bool) {
        self = isPhone && !hasVerticalToolbar ? .topRow : .automatic
    }
}
