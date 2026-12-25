import SwiftUI
import XCTest
@testable import Moviecal

@MainActor
final class MoviePosterStoreTests: XCTestCase {
    private let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    private let url = URL(string: "https://image.tmdb.org/t/p/w200/dune.jpg")!

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: directory)
    }

    private func image() -> Data {
        UIGraphicsImageRenderer(size: CGSize(width: 20, height: 30)).pngData { context in
            UIColor.orange.setFill()
            context.fill(CGRect(x: 0, y: 0, width: 20, height: 30))
        }
    }

    private func store(_ fetch: @escaping @Sendable (URL) async throws -> Data) -> MoviePosterStore {
        MoviePosterStore(directory: directory, patience: .milliseconds(200), fetch: fetch)
    }

    func testAPosterIsKeptAndNotFetchedAgain() async {
        let image = image()
        await store { _ in image }.load([url, nil, url])
        let offline = store { _ in throw URLError(.notConnectedToInternet) }
        await offline.load([url])

        XCTAssertEqual(offline.data(for: url), image)
    }

    func testAMissingOrBrokenPosterIsLeftOut() async {
        let offline = store { _ in throw URLError(.notConnectedToInternet) }
        await offline.load([url])
        XCTAssertNil(offline.data(for: url))

        let notAnImage = store { _ in Data("oops".utf8) }
        await notAnImage.load([url])
        XCTAssertNil(notAnImage.data(for: url))
        XCTAssertNil(notAnImage.data(for: nil))
    }

    func testASlowPosterIsNotWaitedForAndOthersAreKept() async {
        let image = image()
        let slow = URL(string: "https://image.tmdb.org/t/p/w200/slow.jpg")!
        let store = store { url in
            if url.lastPathComponent == "slow.jpg" { try await Task.sleep(for: .seconds(30)) }
            return image
        }
        let start = ContinuousClock.now
        await store.load([slow, url])

        XCTAssertLessThan(ContinuousClock.now - start, .seconds(5))
        XCTAssertNil(store.data(for: slow))
        XCTAssertEqual(store.data(for: url), image)
    }

    func testTheCardDrawsWithAndWithoutAPoster() async {
        let image = image()
        let store = store { _ in image }
        let movie = MovieEntity(MovieSearchResult(
            tmdbId: 1, title: "Dune", releaseDate: "2021-09-15", posterPath: "/dune.jpg", overview: nil
        ))
        XCTAssertNil(MovieCard(movie, posters: store).poster)
        XCTAssertNotNil(ImageRenderer(content: MovieCard(movie, posters: store)).uiImage)

        await store.load([movie.posterURL])

        XCTAssertNotNil(MovieCard(movie, posters: store).poster)
        XCTAssertNotNil(ImageRenderer(content: MovieCard(movie, posters: store)).uiImage)
    }
}
