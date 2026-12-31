import { TextLink } from './ui/text-link';

export default function SiteFooter() {
  return (
    <footer className="mt-auto border-t border-line">
      <div className="mx-auto w-full max-w-5xl px-4 py-6 text-xs text-muted sm:px-6">
        <p>
          <span className="font-medium text-ink">moviecal</span>
          {' · Movie watchlists with release dates in your calendar.'}
        </p>
        <p className="mt-1">This product uses the TMDb API but is not endorsed or certified by TMDb.</p>
        <p className="mt-1">Where movies can be watched at home comes from JustWatch.</p>
        <p className="mt-1">
          <TextLink href="/privacy" className="inline-flex min-h-11 items-center">Privacy policy</TextLink>
        </p>
      </div>
    </footer>
  );
}
