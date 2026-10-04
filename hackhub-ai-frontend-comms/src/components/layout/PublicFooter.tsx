import { Link } from "react-router-dom";

const footerLinks = {
  product: [
    { label: "Features", href: "#features" },
    { label: "How it works", href: "#how-it-works" },
    { label: "AI Evaluation", href: "#ai" },
  ],
  roles: [
    { label: "For Students", href: "/register" },
    { label: "For Organizers", href: "/login" },
    { label: "For Judges", href: "/login" },
  ],
  resources: [
    { label: "Documentation", href: "#" },
    { label: "API Reference", href: "#" },
    { label: "Support", href: "#" },
  ],
};

export function PublicFooter() {
  return (
    <footer className="border-t-3 border-[var(--hackhub-ink)] bg-[var(--hackhub-cream-dark)] py-16">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="grid gap-12 sm:grid-cols-2 lg:grid-cols-4">
          {/* Brand */}
          <div>
            <div className="flex items-center gap-2.5">
              <span className="text-[var(--hackhub-orange)] text-xl font-bold font-[var(--font-display)]">✦</span>
              <span className="text-[15px] font-bold tracking-tight text-[var(--hackhub-ink)] font-[var(--font-display)]">
                HackHub AI
              </span>
            </div>
            <p className="mt-4 text-sm leading-relaxed text-[var(--hackhub-ink-muted)]">
              AI-Powered Innovation & Hackathon Operating System. From registration to results.
            </p>
          </div>

          {/* Product Links */}
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--hackhub-ink)]">
              Product
            </h3>
            <ul className="mt-4 space-y-3">
              {footerLinks.product.map((link) => (
                <li key={link.label}>
                  <a
                    href={link.href}
                    className="text-sm text-[var(--hackhub-ink-muted)] transition-colors hover:text-[var(--hackhub-orange)]"
                  >
                    {link.label}
                  </a>
                </li>
              ))}
            </ul>
          </div>

          {/* Role Links */}
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--hackhub-ink)]">
              Roles
            </h3>
            <ul className="mt-4 space-y-3">
              {footerLinks.roles.map((link) => (
                <li key={link.label}>
                  <Link
                    to={link.href}
                    className="text-sm text-[var(--hackhub-ink-muted)] transition-colors hover:text-[var(--hackhub-orange)]"
                  >
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {/* Resources */}
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--hackhub-ink)]">
              Resources
            </h3>
            <ul className="mt-4 space-y-3">
              {footerLinks.resources.map((link) => (
                <li key={link.label}>
                  <a
                    href={link.href}
                    className="text-sm text-[var(--hackhub-ink-muted)] transition-colors hover:text-[var(--hackhub-orange)]"
                  >
                    {link.label}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="mt-16 flex flex-col items-center justify-between gap-4 border-t-2 border-[var(--hackhub-ink)]/10 pt-8 sm:flex-row">
          <p className="text-xs text-[var(--hackhub-ink-muted)]">
            © {new Date().getFullYear()} HackHub AI. All rights reserved.
          </p>
          <div className="flex items-center gap-1.5 text-xs text-[var(--hackhub-ink-muted)]">
            <span className="text-[var(--hackhub-orange)]">✦</span>
            Built for builders
          </div>
        </div>
      </div>
    </footer>
  );
}
