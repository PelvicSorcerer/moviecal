import SwiftUI
@testable import Moviecal

/// The list Siri shows when it isn't clear which movie to remove. An extension, so
/// the lane without a simulator skips it with the other snapshots.
extension AppShellSnapshotTests {
    func testSiriRemovalChoiceSnapshots() {
        let movies = [("1978-10-25", 1), ("2007-08-31", 2), ("2018-10-19", 3), ("1998-08-05", 4)].map { date, id in
            MovieEntity(MovieSearchResult(
                tmdbId: id, title: "Halloween", releaseDate: date, posterPath: nil, overview: nil
            ))
        }
        let list = RemovalChoiceList(movies: movies, chosen: 2, outcomes: [3: .done, 4: .failed(.offline)])
            .background(Color(.systemBackground))
        let size = CGSize(width: 360, height: 320)
        assertSnapshot(of: list, named: "Siri-Removal-Choices", size: size)
        assertSnapshot(of: list.preferredColorScheme(.dark), named: "Siri-Removal-Choices-Dark", size: size)
    }
}
