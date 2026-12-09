import type { BrandKit } from "@/lib/brand-kit";

/*
  Campaign copy for the three demo drafts, written in one of three registers
  picked from the kit's tone of voice. Every line is brand-agnostic (it only
  leans on the brand name, tagline and product names) so it reads as real
  for an outdoor label, a skincare line or a coffee roaster alike.
*/

export type VoiceRegister = "lively" | "refined" | "warm";

const LIVELY_DESCRIPTORS = new Set(["playful", "energetic", "irreverent", "optimistic"]);
const REFINED_DESCRIPTORS = new Set(["serious", "authoritative", "technical"]);

export function pickVoiceRegister(kit: BrandKit): VoiceRegister {
  const descriptors = (kit.toneOfVoice?.descriptors ?? []).map((descriptor) =>
    descriptor.toLowerCase(),
  );
  const livelyScore = descriptors.filter((descriptor) => LIVELY_DESCRIPTORS.has(descriptor)).length;
  const refinedScore = descriptors.filter((descriptor) => REFINED_DESCRIPTORS.has(descriptor)).length;
  if (livelyScore > refinedScore) {
    return "lively";
  }
  if (refinedScore > livelyScore || kit.toneOfVoice?.formality === "formal") {
    return "refined";
  }
  return "warm";
}

export type CopyContext = {
  name: string;
  tagline: string;
  products: string[];
  /*
    Short uppercase token for the promo code, e.g. "TIDE".
  */
  slugCode: string;
};

function product(context: CopyContext, index: number): string {
  return context.products[index % context.products.length] ?? context.name;
}

export function buildHeroLaunchCopy(register: VoiceRegister, context: CopyContext) {
  const lead = product(context, 0);
  return {
    nav: ["Shop", "New in", "Stories"],
    eyebrow: { lively: "Just landed", refined: "The new season", warm: "New this season" }[register],
    headline: context.tagline,
    body: {
      lively: `${lead} just dropped and we can't stop talking about it. Get in early, before everyone else catches on.`,
      refined: `Introducing ${lead}. Considered in every detail and made to be lived with for years, it anchors our new collection.`,
      warm: `Meet ${lead}, our newest arrival, made with the same care that goes into everything at ${context.name}. Take a first look before it's everywhere.`,
    }[register],
    /*
      Every action in this draft is "Shop": the button twice, the product links once each.
    */
    cta: { lively: "Shop the drop", refined: "Shop the collection", warm: "Shop the new season" }[register],
    gridEyebrow: "The edit",
    gridTitle: { lively: "Fresh picks", refined: "The collection", warm: "Our favorites" }[register],
    gridIntro: {
      lively: "The pieces our team keeps stealing from the sample rack.",
      refined: "A considered selection from the new season.",
      warm: "A few of our favorites, chosen for the season ahead.",
    }[register],
    productLink: "Shop now →",
    perks: [
      { title: "Free shipping", detail: "On orders over $100" },
      { title: "Easy returns", detail: "30 days, no questions" },
      { title: "Members first", detail: "Early access to new drops" },
    ],
  };
}

export function buildFieldJournalCopy(register: VoiceRegister, context: CopyContext) {
  const featured = product(context, 1);
  return {
    issue: `The ${context.name} Journal · Issue 07`,
    kicker: "Field notes",
    headline: `The making of ${featured}`,
    noteLabel: "From the studio",
    signOff: `The ${context.name} team`,
    lede: {
      lively: "Sketches, scrapped prototypes and one very long road trip. Here's the unfiltered story.",
      refined: "From first sketch to finished piece: a closer look at how our newest work comes together.",
      warm: "A slower look at how our newest pieces come together, from the first sketch to the people who wear them.",
    }[register],
    intro: `It's a simple idea that's surprisingly hard to get right, so this season we went back to the beginning. We spent months with the people who use our things every day, listened closely and rebuilt from there.`,
    chapters: [
      {
        label: "Chapter one",
        title: featured,
        body: `Every ${featured} starts with a question: how could it be better, and last longer? We tested, tweaked and tested again until it earned its place.`,
        link: "Read the story →",
      },
      {
        label: "Chapter two",
        title: product(context, 2),
        body: `${product(context, 2)} is the piece our team reaches for first. Here's why it quietly became a favorite, and how to make it yours.`,
        link: "Read chapter two →",
      },
    ],
    quote: {
      lively: "If it doesn't make us grin, it doesn't ship.",
      refined: "Good design is mostly the discipline of leaving things out.",
      warm: "We'd rather make one thing well than ten things fast.",
    }[register],
    quoteAttribution: `The ${context.name} design team`,
    /*
      Every action in this draft is "Read": the chapter links and the closing button.
    */
    closingTitle: "Keep reading",
    closingBody: "The full story, with behind-the-scenes photos and notes from the team, is waiting on the journal.",
    cta: "Read the full journal",
  };
}

export function buildSeasonSaleCopy(register: VoiceRegister, context: CopyContext) {
  return {
    strip: "Free shipping on every order this week",
    eyebrow: { lively: "Ready, set, save", refined: "For a limited time", warm: "This week only" }[register],
    headline: "The Season Sale",
    subhead: `Up to 30% off ${product(context, 0)}, ${product(context, 1)} and more. Ends Sunday at midnight.`,
    cta: "Shop the sale",
    gridTitle: { lively: "Going fast", refined: "Most wanted, now reduced", warm: "Our most-loved, now on sale" }[register],
    cardBadges: ["25% off", "30% off", "20% off", "25% off", "30% off", "20% off"],
    cardLink: "Shop now →",
    codeIntro: "Members take an extra 10% with code",
    code: `${context.slugCode}10`,
    codeFinePrint: "Applied at checkout. Not valid on gift cards.",
  };
}

/*
  Shared closing lines for every footer.
*/
export function buildFooterCopy(context: CopyContext) {
  return {
    reason: `You're receiving this email because you signed up for news from ${context.name}.`,
    links: ["View in browser", "Preferences"],
    unsubscribe: "Unsubscribe",
  };
}
