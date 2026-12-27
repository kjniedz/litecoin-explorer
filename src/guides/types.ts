import type { Child } from 'hono/jsx';

export interface Guide {
  slug: string;
  /** H1 on the page. */
  title: string;
  /** <title>, under 60 characters before the brand. */
  seoTitle: string;
  /** Meta description, 120 to 160 characters. */
  description: string;
  /** One line on the /learn hub card. */
  blurb: string;
  body: () => Child;
  /** Questions and answers rendered at the end and as FAQPage JSON-LD (plain text answers). */
  faq?: [string, string][];
  /** Slugs of guides on the same site to suggest at the end. */
  related?: string[];
}

/** The date guides were last checked against chain parameters. */
export const GUIDES_UPDATED = '2026-12-27';
