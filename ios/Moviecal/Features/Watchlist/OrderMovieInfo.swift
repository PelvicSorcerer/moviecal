import Observation
import SwiftUI

/// What a movie in a question of Help Me Order is about, for someone who has forgotten.
@Observable
@MainActor
final class OrderMovieInfo {
    private(set) var details: MovieDetails?
    private(set) var isLoading = false
    private(set) var loadFailed = false
    /// Why, when it was too many movie lookups.
    private(set) var tooManyLookupsText: String?

    private let known: Movie
    private let apiClient: APIClient

    init(movie: Movie, apiClient: APIClient) {
        known = movie
        self.apiClient = apiClient
    }

    /// The list already knows what it's about, so that shows at once.
    var movie: Movie { known.updated(with: details) }

    func load() async {
        guard details == nil, !isLoading else { return }
        isLoading = true
        defer { isLoading = false }
        loadFailed = false
        tooManyLookupsText = nil
        do {
            details = try await apiClient.fetchMovieDetails(tmdbId: known.tmdbId).movie
        } catch {
            // Gone back to the question.
            guard !Task.isCancelled else { return }
            loadFailed = true
            tooManyLookupsText = error.tooManyLookupsText
        }
    }
}

/// Opens beside the question, in the same sheet. It has nothing that answers the
/// question or changes a list.
struct OrderMovieInfoView: View {
    @State private var info: OrderMovieInfo

    init(info: OrderMovieInfo) {
        _info = State(initialValue: info)
    }

    var body: some View {
        OrderMovieInfoContentView(info: info)
            .showsToSiri(info.movie)
            .navigationTitle("About")
            .navigationBarTitleDisplayMode(.inline)
            .task { await info.load() }
    }
}

/// The content, apart from the loading so it can be snapshot-tested.
struct OrderMovieInfoContentView: View {
    let info: OrderMovieInfo

    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 16))
            : AnyLayout(HStackLayout(alignment: .bottom, spacing: 18))
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                layout {
                    MoviePagePoster(movie: info.movie, width: 110)
                    heading
                }
                MoviePageOverview(text: info.movie.overview, isComplete: info.details != nil)
                if info.isLoading {
                    ProgressView("Loading details…").frame(maxWidth: .infinity)
                } else if info.loadFailed {
                    MoviePageLoadFailure(reason: info.tooManyLookupsText) { Task { await info.load() } }
                }
                if let details = info.details {
                    MoviePageCredits(cast: details.cast, directors: details.directors, isFullWidth: true)
                }
            }
            .frame(maxWidth: 560, alignment: .leading)
            .padding(20)
            .frame(maxWidth: .infinity)
        }
    }

    private var heading: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(verbatim: info.movie.title)
                .font(.title2.bold())
                .accessibilityAddTraits(.isHeader)
            ForEach(info.movie.facts(with: info.details), id: \.shown) {
                Text($0.shown).accessibilityLabel($0.spoken)
            }
            .font(.subheadline)
            .foregroundStyle(.secondary)
        }
    }
}

/// Below a movie's card, not on it, so that a tap here can't choose the movie.
struct OrderAboutButton: View {
    let movie: Movie
    let onAbout: (Movie) -> Void

    var body: some View {
        Button { onAbout(movie) } label: {
            Label("About", systemImage: "info.circle")
                .font(.subheadline.weight(.medium))
                .frame(maxWidth: .infinity, minHeight: 44)
                .contentShape(.rect)
        }
        .accessibilityLabel("About \(movie.title)")
        .accessibilityHint("Shows what it’s about, without choosing it")
        .accessibilityIdentifier("order.about-\(movie.tmdbId)")
    }
}
