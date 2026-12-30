import SwiftUI

/// The Settings rows for the home ZIP code.
struct HomeZipSection: View {
    let setting: HomeZipSetting

    var body: some View {
        Section {
            NavigationLink {
                HomeZipView(setting: setting)
            } label: {
                LabeledContent("Home ZIP code") {
                    if let zip = setting.zip { Text.zipCode(zip) } else if setting.isKnown { Text("Not Set") }
                }
            }
            .accessibilityIdentifier("settings.homeZip")
            .task { await setting.load() }
            if setting.zip != nil {
                Button("Remove Home ZIP") {
                    Task {
                        await setting.remove()
                        AccessibilityNotification.Announcement(setting.errorMessage ?? "Home ZIP code removed").post()
                    }
                }
                .disabled(setting.isWorking)
                .accessibilityIdentifier("settings.removeHomeZip")
            }
        } header: {
            Text("Showtimes")
        } footer: {
            VStack(alignment: .leading, spacing: 4) {
                if let error = setting.errorMessage { Text(error).foregroundStyle(.red) }
                Text("""
                    Showtimes start from here, and your lists offer them only for movies playing nearby. After you \
                    save a new ZIP code, lists usually catch up within a minute, but it can take until the next \
                    morning or longer. It’s saved with your account. Other people can’t see it.
                    """)
            }
        }
    }
}

/// Setting or changing the home ZIP code.
struct HomeZipView: View {
    @Bindable var setting: HomeZipSetting
    @FocusState private var isFocused: Bool
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        Form {
            Section {
                TextField("ZIP code", text: $setting.draft)
                    .keyboardType(.numberPad)
                    .textContentType(.postalCode)
                    .focused($isFocused)
                    .accessibilityIdentifier("home-zip-field")
                Button("Save") {
                    Task {
                        if await setting.save() {
                            dismiss()
                        } else if let error = setting.draftError {
                            AccessibilityNotification.Announcement(error).post()
                        }
                    }
                }
                .disabled(setting.isWorking)
            } footer: {
                if let error = setting.draftError {
                    Text(error).foregroundStyle(.red)
                } else if let zip = setting.offeredZip, zip == setting.draft {
                    Text("\(Text.zipCode(zip)) is from your last showtimes search. It becomes your home ZIP code only if you save it.")
                } else {
                    Text("You can still look up showtimes anywhere else.")
                }
            }
        }
        .navigationTitle("Home ZIP Code")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear {
            setting.edit()
            isFocused = true
        }
    }
}

extension View {
    /// Runs `action` when the home ZIP code changes, wherever that was done, because
    /// the server then answers differently about which movies play nearby.
    func onHomeZipChange(_ action: @escaping () async -> Void) -> some View {
        modifier(HomeZipChange(action: action))
    }
}

private struct HomeZipChange: ViewModifier {
    let action: () async -> Void
    @AppStorage(SavedZipCode.homeKey) private var zip: String?

    func body(content: Content) -> some View {
        content.onChange(of: zip) { Task { await action() } }
    }
}
