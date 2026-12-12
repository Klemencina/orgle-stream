import { locales } from '@/i18n/request';

// Only these public pages can share HTML. Concert and account data load in the browser.
export function generateStaticParams() {
  return locales.map(locale => ({ locale }));
}

export default function PublicLayout({ children }: { children: React.ReactNode }) {
  return children;
}
