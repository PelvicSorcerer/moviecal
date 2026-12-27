import SwiftUI

/// The calendar subscription's page, in Settings and from the calendar tip: add
/// the link to a calendar app, copy it, share it and reset it.
struct CalendarSubscriptionView: View {
    @Environment(\.openURL) private var openURL
    @Environment(FirstSteps.self) private var firstSteps: FirstSteps?
    @State private var viewModel: CalendarSubscriptionViewModel

    init(apiClient: APIClient) {
        _viewModel = State(initialValue: CalendarSubscriptionViewModel(apiClient: apiClient))
    }

    var body: some View {
        CalendarSubscriptionContentView(
            state: viewModel.state,
            isConfirmingRotation: viewModel.isConfirmingRotation,
            isRotating: viewModel.isRotating,
            rotationErrorMessage: viewModel.rotationErrorMessage,
            didCopyLink: viewModel.didCopyLink,
            appleCalendarFailed: viewModel.appleCalendarFailed,
            onCopyLink: {
                viewModel.copyLink()
                firstSteps?.end(.calendarSetUp)
                AccessibilityNotification.Announcement(CopyCalendarLinkButton.copiedTitle).post()
            },
            onOpenAppleCalendar: {
                viewModel.openInAppleCalendar { url, completion in
                    openURL(url) { accepted in
                        if accepted { firstSteps?.end(.calendarSetUp) }
                        completion(accepted)
                    }
                }
            },
            onRetry: { await viewModel.load() },
            onRequestRotation: { viewModel.requestRotation() },
            onCancelRotation: { viewModel.cancelRotation() },
            onConfirmRotation: { await viewModel.confirmRotation() }
        )
        .task {
            firstSteps?.end(.calendarTip)
            // Runs again on the way back from an app's steps.
            if viewModel.state == .idle { await viewModel.load() }
        }
    }
}

/// The page's content, separate so each state can be snapshot-tested. The
/// subscription URL is a bearer credential for the feed
/// (`docs/api/v1-contract.md`), so it is never shown or logged. It leaves the
/// app only through Copy Link, the share sheet and Open in Apple Calendar.
struct CalendarSubscriptionContentView: View {
    let state: CalendarSubscriptionViewModel.LoadState
    var isConfirmingRotation = false
    var isRotating = false
    var rotationErrorMessage: String?
    var didCopyLink = false
    var appleCalendarFailed = false
    var onCopyLink: () -> Void = {}
    var onOpenAppleCalendar: () -> Void = {}
    var onRetry: () async -> Void = {}
    var onRequestRotation: () -> Void = {}
    var onCancelRotation: () -> Void = {}
    var onConfirmRotation: () async -> Void = {}

    var body: some View {
        Form {
            switch state {
            case .idle, .loading:
                HStack {
                    ProgressView()
                    Text("Loading calendar link…")
                        .foregroundStyle(.secondary)
                }
                .accessibilityIdentifier("settings.calendarSubscription.loading")
            case .loaded(let url):
                appleCalendarSection
                otherAppsSection
                linkSection(url)
            case .failed(let message):
                Label(message, systemImage: "exclamationmark.triangle")
                    .foregroundStyle(.red)
                    .accessibilityIdentifier("settings.calendarSubscription.error")
                Button("Retry") {
                    Task { await onRetry() }
                }
                .accessibilityIdentifier("settings.calendarSubscription.retry")
            }
        }
        .navigationTitle("Calendar Subscription")
        .navigationBarTitleDisplayMode(.inline)
    }

    private var appleCalendarSection: some View {
        Section {
            Button(action: onOpenAppleCalendar) {
                Label("Open in Apple Calendar", systemImage: "calendar.badge.plus")
            }
            .disabled(isRotating)
            .accessibilityIdentifier("settings.calendarSubscription.openApple")
        } footer: {
            if appleCalendarFailed {
                Text("Could not open Apple Calendar. Copy the link and add it there instead.")
                    .foregroundStyle(.red)
                    .accessibilityIdentifier("settings.calendarSubscription.openApple.error")
            } else {
                Text(
                    "Choose Subscribe when Calendar opens. New dates keep arriving, and your "
                        + "calendar app decides how often it checks."
                )
            }
        }
    }

    private var otherAppsSection: some View {
        Section {
            ForEach(OtherCalendarApp.allCases, id: \.self) { app in
                NavigationLink(app.name) {
                    CalendarAppStepsView(
                        app: app,
                        didCopyLink: didCopyLink,
                        onCopyLink: onCopyLink
                    )
                }
                .disabled(isRotating)
                .accessibilityIdentifier("settings.calendarSubscription.steps.\(app.rawValue)")
            }
        } header: {
            Text("Other Calendar Apps")
        } footer: {
            Text(
                "Tap an app for its steps. Subscribe to the link instead of importing a file, "
                    + "so new dates keep arriving."
            )
        }
    }

    private func linkSection(_ url: URL) -> some View {
        Section {
            CopyCalendarLinkButton(didCopy: didCopyLink, action: onCopyLink)
                .disabled(isRotating)
            ShareLink(item: url) {
                Label("Share Calendar Link", systemImage: "square.and.arrow.up")
            }
            .disabled(isRotating)
            .accessibilityIdentifier("settings.calendarSubscription.share")
            Button("Reset Link", role: .destructive, action: onRequestRotation)
                .disabled(isRotating)
                .accessibilityIdentifier("settings.calendarSubscription.rotate")
                .confirmationDialog(
                    "Reset your calendar link?",
                    isPresented: Binding(
                        get: { isConfirmingRotation },
                        set: { if !$0 { onCancelRotation() } }
                    ),
                    titleVisibility: .visible
                ) {
                    Button("Reset Link", role: .destructive) {
                        Task { await onConfirmRotation() }
                    }
                    .accessibilityIdentifier("settings.calendarSubscription.rotate.confirm")
                    Button("Cancel", role: .cancel) {}
                } message: {
                    Text(
                        "Calendars using the current link will stop updating. You will need "
                            + "to add the new link to each of them again."
                    )
                }
        } header: {
            Text("Your Link")
        } footer: {
            VStack(alignment: .leading, spacing: 8) {
                if let rotationErrorMessage {
                    Text(rotationErrorMessage)
                        .foregroundStyle(.red)
                        .accessibilityIdentifier("settings.calendarSubscription.rotate.error")
                }
                Text("Keep this link private. Anyone who has it can see your calendar until you reset it.")
            }
        }
    }
}

struct CopyCalendarLinkButton: View {
    static let copiedTitle = "Link Copied"

    let didCopy: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Label(
                didCopy ? Self.copiedTitle : "Copy Link",
                systemImage: didCopy ? "checkmark" : "doc.on.doc"
            )
        }
        .accessibilityIdentifier("settings.calendarSubscription.copy")
    }
}

/// Calendar apps that take the link by hand, on their websites.
enum OtherCalendarApp: String, CaseIterable {
    case google, outlook

    var name: String {
        switch self {
        case .google: "Google Calendar"
        case .outlook: "Outlook"
        }
    }

    var steps: String {
        switch self {
        case .google:
            "On the web, choose + next to Other calendars, then From URL. Paste your link "
                + "and choose Add calendar."
        case .outlook:
            "On the web, open Calendar, then Add calendar, then Subscribe from web. Paste "
                + "your link, name the calendar and choose Import."
        }
    }
}

struct CalendarAppStepsView: View {
    let app: OtherCalendarApp
    /// This page's own copy: an open page is not redrawn when the page that
    /// opened it changes.
    @State var didCopyLink: Bool
    let onCopyLink: () -> Void

    var body: some View {
        Form {
            Section {
                CopyCalendarLinkButton(didCopy: didCopyLink) {
                    onCopyLink()
                    didCopyLink = true
                }
            } footer: {
                Text("Keep this link private. Anyone who has it can see your calendar until you reset it.")
            }
            Section("Steps") {
                Text(app.steps)
            }
        }
        .navigationTitle(app.name)
        .navigationBarTitleDisplayMode(.inline)
    }
}
