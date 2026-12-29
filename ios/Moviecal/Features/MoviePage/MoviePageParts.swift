import SwiftUI

extension View {
    /// Makes a movie's row open its page. The row's own buttons keep working.
    func opensPage(for value: some Hashable) -> some View {
        NavigationLink(value: value) { self }
            .navigationLinkIndicatorVisibility(.hidden)
    }
}

/// A picture from TMDb, or `placeholder` until it arrives.
struct MoviePagePicture<Placeholder: View>: View {
    let url: URL?
    @ViewBuilder let placeholder: Placeholder

    var body: some View {
        AsyncImage(url: url) { phase in
            if let image = phase.image {
                image.resizable().aspectRatio(contentMode: .fill)
            } else {
                placeholder
            }
        }
    }
}

struct MoviePageSymbol: View {
    let name: String

    var body: some View {
        Image(systemName: name)
            .font(.title)
            .foregroundStyle(.secondary)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Color(.secondarySystemFill))
    }
}

/// The poster, showing the row's small one until the large one arrives.
struct MoviePagePoster: View {
    let movie: Movie
    let width: CGFloat

    var body: some View {
        MoviePagePicture(url: movie.largePosterURL) {
            MoviePagePicture(url: movie.posterURL) { MoviePageSymbol(name: "film") }
        }
        .frame(width: width, height: width * 1.5)
        .clipShape(RoundedRectangle(cornerRadius: 12))
        .accessibilityHidden(true)
    }
}

/// What the movie is about.
struct MoviePageOverview: View {
    let text: String?
    /// Whether a missing overview is known to be missing.
    let isComplete: Bool

    var body: some View {
        let overview = text ?? ""
        if !overview.isEmpty || isComplete {
            VStack(alignment: .leading, spacing: 8) {
                Text("Overview")
                    .font(.title3.bold())
                    .accessibilityAddTraits(.isHeader)
                Text(overview.isEmpty ? "No overview yet." : overview)
                    .foregroundStyle(overview.isEmpty ? .secondary : .primary)
            }
        }
    }
}

struct MoviePageLoadFailure: View {
    var reason: String?
    let onRetry: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(["Couldn't load everything about this movie.", reason].compactMap { $0 }.joined(separator: " "))
            Button("Retry", action: onRetry)
                .frame(minWidth: 44, minHeight: 44, alignment: .leading)
        }
    }
}

/// Rows grouped on one rounded background.
struct MoviePageCard<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        VStack(spacing: 0) { content }
            .buttonStyle(.plain)
            .padding(.leading, 16)
            .background(Color(.secondarySystemBackground), in: .rect(cornerRadius: 20))
    }
}

struct MoviePageRow<Accessory: View>: View {
    let title: String
    var subtitle: String?
    /// Puts a worded accessory under the title at accessibility text sizes.
    var stacksLargeText = false
    @ViewBuilder let accessory: Accessory

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        let layout = stacksLargeText && dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
            : AnyLayout(HStackLayout(spacing: 12))
        layout {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                if let subtitle {
                    Text(subtitle)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
            }
            .multilineTextAlignment(.leading)
            .frame(maxWidth: .infinity, alignment: .leading)
            accessory
        }
        .foregroundStyle(Color.primary)
        .padding(.vertical, 10)
        .padding(.trailing, 16)
        .frame(minHeight: 52)
        // The gap between the words and the symbol responds too.
        .contentShape(.rect)
    }
}

/// The list picker's rows, in a menu: one switch for each list the person can edit.
struct MovieListToggles: View {
    let lists: [WatchlistSummary]
    let listIds: Set<String>
    let savingIds: Set<String>
    let onSetOnList: (WatchlistSummary, Bool) -> Void

    var body: some View {
        ForEach(lists) { list in
            Toggle(list.name, isOn: Binding(
                get: { listIds.contains(list.id) },
                set: { onSetOnList(list, $0) }
            ))
            .disabled(savingIds.contains(list.id))
        }
    }
}

/// The cast, side by side or, at accessibility text sizes, one per line.
struct MoviePageCredits: View {
    let cast: [MovieDetails.CastMember]
    let directors: [String]
    /// Lets the row of people run to the edges of the page.
    let isFullWidth: Bool

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @ScaledMetric(relativeTo: .footnote) private var memberWidth = 84

    var body: some View {
        if !cast.isEmpty || !directors.isEmpty {
            VStack(alignment: .leading, spacing: 12) {
                if !cast.isEmpty {
                    Text("Cast")
                        .font(.title3.bold())
                        .accessibilityAddTraits(.isHeader)
                    if dynamicTypeSize.isAccessibilitySize {
                        VStack(alignment: .leading, spacing: 16) { members }
                    } else {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(alignment: .top, spacing: 12) { members }
                        }
                        .scrollClipDisabled(isFullWidth)
                    }
                }
                if !directors.isEmpty {
                    Text("Directed by \(directors.joined(separator: ", "))")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
            }
        }
    }

    private var members: some View {
        ForEach(Array(cast.enumerated()), id: \.offset) { _, member in
            let isLargeText = dynamicTypeSize.isAccessibilitySize
            let layout = isLargeText
                ? AnyLayout(HStackLayout(spacing: 16))
                : AnyLayout(VStackLayout(spacing: 6))
            layout {
                MoviePagePicture(url: member.photoURL) { MoviePageSymbol(name: "person.fill") }
                    // Portraits are taller than wide, so keep the top, where the face is.
                    .frame(width: 72, height: 72, alignment: .top)
                    .clipShape(.circle)
                VStack(alignment: isLargeText ? .leading : .center, spacing: 2) {
                    Text(member.name)
                        .font(.footnote.weight(.semibold))
                    if let character = member.character {
                        Text(character)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }
                .multilineTextAlignment(isLargeText ? .leading : .center)
                // Wraps long names instead of cutting them off.
                .fixedSize(horizontal: false, vertical: true)
            }
            .frame(width: isLargeText ? nil : memberWidth)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(member.character.map { "\(member.name) as \($0)" } ?? member.name)
        }
    }
}
