// Default compliance & legal page content; owner can customize every page in Studio → Pages & Legal.

export type LegalKey = "legalPrivacy" | "legalTerms" | "legalAbout" | "legalDmca" | "legalContact";

export const DEFAULT_CONTACT_EMAIL = "loopgramchannel@gmail.com";

export const LEGAL_META: Record<
  LegalKey,
  {
    path: "/privacy" | "/terms" | "/about" | "/dmca" | "/contact";
    label: string;
    title: string;
    description: string;
  }
> = {
  legalPrivacy: {
    path: "/privacy",
    label: "Privacy Policy",
    title: "Privacy Policy — LoopgramChannel",
    description: "What LoopgramChannel stores on your device and which services deliver the site.",
  },
  legalTerms: {
    path: "/terms",
    label: "Terms of Service",
    title: "Terms of Service — LoopgramChannel",
    description: "Terms and conditions for using LoopgramChannel.",
  },
  legalAbout: {
    path: "/about",
    label: "About Us",
    title: "About Us — LoopgramChannel",
    description: "Learn about LoopgramChannel, our mission, and how to contact our team.",
  },
  legalDmca: {
    path: "/dmca",
    label: "DMCA & Copyright",
    title: "DMCA & Copyright Policy — LoopgramChannel",
    description: "How to submit a copyright takedown notice to LoopgramChannel.",
  },
  legalContact: {
    path: "/contact",
    label: "Contact Us",
    title: "Contact Us — LoopgramChannel",
    description:
      "Get in touch with the LoopgramChannel team for support, feedback, or copyright inquiries.",
  },
};

export const LEGAL_KEYS: readonly LegalKey[] = [
  "legalPrivacy",
  "legalTerms",
  "legalAbout",
  "legalDmca",
  "legalContact",
];

export const DEFAULT_LEGAL: Record<LegalKey, string> = {
  legalPrivacy: `Last updated: December 2026

LoopgramChannel respects your privacy. This Privacy Policy explains what information is collected when you visit loopgramchannel.com and how it is used.

## What We Collect
Nothing. LoopgramChannel has no visitor accounts, no likes, no comments, no view counters, no advertising and no analytics. Watching videos does not send any information about you to us.

## What Stays On Your Device
To make the site work better for you, your browser keeps a few things in its own local storage. They never leave your device:
- Which videos you already watched and which topics you watch most, used only to pick what to show you next.
- Your sound choice, your Data Saver choice and your recent searches.
- A saved copy of the latest video list, so the site still opens on a weak connection.
You can erase all of it at any time by clearing this site's data in your browser settings.

## Services That Deliver The Site
- Hosting and media: pages and video files are delivered by Cloudflare, which processes technical request data such as your IP address in order to deliver them, under its own privacy policy.
- Video embeds: some posts play through embedded players such as YouTube (youtube-nocookie.com). Those players may collect technical playback data under their own privacy policies once you press play.

## Contact Us
If you have questions about this Privacy Policy, email us at loopgramchannel@gmail.com.`,

  legalTerms: `Last updated: December 2026

By accessing or using LoopgramChannel (loopgramchannel.com), you agree to be bound by these Terms of Service.

## Use of the Service
You may browse and watch content on LoopgramChannel for personal, non-commercial use. You agree not to misuse the platform, attempt unauthorized access, scrape data, or interfere with normal site operations.

## Content & Third-Party Links
LoopgramChannel curates and publishes video posts, shorts, and links to third-party platforms such as YouTube. All trademarks, logos, and third-party media remain the property of their respective owners.

## Disclaimers
The service is provided "as is" without warranties of any kind. We may update, modify, or discontinue any part of the site at any time without prior notice.

## Contact
For questions regarding these Terms, contact loopgramchannel@gmail.com.`,

  legalAbout: `Welcome to LoopgramChannel — your destination for trending Shorts, entertaining clips, music highlights, gaming moments, and curated video posts.

## Our Mission
We aim to make discovering short-form and long-form videos fast, clean, and enjoyable on both mobile and desktop devices.

## Editorial & Curation
Every post featured on LoopgramChannel is selected and managed by our editorial team through Loopgram Studio.

## Contact
For general inquiries or creator collaborations, reach us at loopgramchannel@gmail.com.`,

  legalDmca: `LoopgramChannel respects the intellectual property rights of others and complies with the Digital Millennium Copyright Act (DMCA).

## Submitting a Takedown Notice
If you believe that content hosted or linked on LoopgramChannel infringes your copyright, please send a written notice to our designated copyright agent at loopgramchannel@gmail.com containing:
- Your name, organization (if any), and contact email address.
- Identification of the copyrighted work claimed to have been infringed.
- The exact URL(s) on loopgramchannel.com where the material appears.
- A statement that you have a good-faith belief that the disputed use is not authorized by the copyright owner, its agent, or the law.
- A statement, under penalty of perjury, that the information in your notice is accurate and that you are the copyright owner or authorized to act on their behalf.

## Response Time
We review all valid takedown requests promptly and remove or disable access to infringing material as required by law.`,

  legalContact: `We welcome questions, feedback and creator inquiries at LoopgramChannel.

## Official Email
Reach our editorial and support team directly at loopgramchannel@gmail.com.

## Response Time
We review all messages and aim to respond within 24 to 48 business hours.

## How We Can Help
- General Feedback & Suggestions: Share ideas for new topics, playlists, or site improvements.
- Technical Support: Report broken videos, playback issues, or page errors (please include the page link).
- Copyright & DMCA Requests: Send formal takedown notices with the exact URL and proof of ownership, or review our DMCA policy at /dmca.

## Publisher Information
LoopgramChannel is an independent digital media and video curation platform operated by the LoopgramChannel editorial team.`,
};

export function resolveLegalText(saved: string | undefined | null, key: LegalKey): string {
  const trimmed = typeof saved === "string" ? saved.trim() : "";
  return trimmed.length > 0 ? trimmed : DEFAULT_LEGAL[key];
}
