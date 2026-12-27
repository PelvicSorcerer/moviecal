import SwiftUI

/// The layout lists and Search share: poster, title, date, whatever `details`
/// adds under them, and one control. At accessibility text sizes the text
/// moves below the poster and the control, so it keeps the full width.
struct MovieRow<Details: View, Control: View>: View {
    let movie: Movie
    /// Shown in place of the release date.
    var date: Text?
    @ViewBuilder let details: Details
    @ViewBuilder let control: Control

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        layout.showsToSiri(movie)
    }

    @ViewBuilder private var layout: some View {
        if dynamicTypeSize.isAccessibilitySize {
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    poster
                    Spacer()
                    // Read after the movie it belongs to.
                    control.accessibilitySortPriority(-1)
                }
                text
            }
        } else {
            HStack(spacing: 14) {
                poster
                text
                control
            }
        }
    }

    private var text: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(movie.title)
                .font(.headline)
            (date ?? Text(movie.formattedReleaseDate))
                .font(.subheadline)
                .foregroundStyle(.secondary)
            details
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var poster: some View {
        AsyncImage(url: movie.posterURL) { phase in
            if let image = phase.image {
                image.resizable().aspectRatio(contentMode: .fill)
            } else {
                Image(systemName: "film")
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(Color(.secondarySystemFill))
            }
        }
        .frame(width: 60, height: 90)
        .clipShape(RoundedRectangle(cornerRadius: 6))
        .accessibilityHidden(true)
    }
}

/// A row control's symbol, in a touch area larger than the symbol. A tap that
/// misses the touch area opens the movie's page.
struct MovieRowSymbol: View {
    enum Style {
        case plain
        /// On a round background: tinted, or filled with the color.
        case tinted, filled
    }

    let name: String
    let style: Style
    let color: Color

    @ScaledMetric(relativeTo: .title2) private var touchSize = 48
    @ScaledMetric(relativeTo: .title2) private var circleSize = 34

    var body: some View {
        symbol
            .frame(width: max(touchSize, 48), height: max(touchSize, 48))
            .contentShape(.rect)
            // The button has its own words, and a checkmark would add "Selected".
            .accessibilityHidden(true)
    }

    @ViewBuilder private var symbol: some View {
        if style == .plain {
            Image(systemName: name)
                .font(.title)
                .fontWeight(.light)
                .foregroundStyle(color)
        } else {
            Image(systemName: name)
                .font(.headline)
                .foregroundStyle(style == .filled ? Color.white : color)
                .frame(width: circleSize, height: circleSize)
                .background(style == .filled ? color : color.opacity(0.15), in: .circle)
        }
    }
}
