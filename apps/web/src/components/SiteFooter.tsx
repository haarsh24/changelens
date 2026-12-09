const SITE = "https://kumarharsh.in/";

/** One slim, centred line on every page. Its height is reserved by --footer-h, so full-height views still fit. */
export function SiteFooter() {
  return (
    <footer className="mx-auto flex h-(--footer-h) w-full max-w-6xl items-center justify-center border-t px-4 text-xs text-muted sm:px-6">
      <p className="truncate text-center">
        Made with precision by{" "}
        <a href={SITE} target="_blank" rel="noopener noreferrer" className="link">
          Harsh
        </a>
      </p>
    </footer>
  );
}
