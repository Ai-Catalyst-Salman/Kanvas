import type { StudioCategory, StudioMeta, StudioModule } from "./index";
import { P, F, swatch, type PalName } from "./palettes";

/**
 * Batch 15: the studio template index (metadata only, a lazy chunk). The
 * pages live in ./builders/<module> and load only when a card is shown,
 * previewed or applied. tests/batch15-studio-templates.test.ts checks every
 * entry against its built pages (count, size, schema).
 */

const CATEGORY: Record<StudioModule, StudioCategory> = {
  events: "Events & Wedding",
  presentations: "Presentations",
  social: "Social Media",
  business: "Business",
  posters: "Posters & Flyers",
  invitations: "Invitations & Cards",
  menus: "Menus & Forms",
  infographics: "Infographics",
};

type PairName = keyof typeof F;

function m(module: StudioModule, id: string, title: string, size: [number, number], pageCount: number, pal: PalName, pair: PairName, tags: string, print = false): StudioMeta {
  return {
    id,
    title,
    category: CATEGORY[module],
    tags: tags.split(" "),
    width: size[0],
    height: size[1],
    pageCount,
    palette: swatch(P[pal]),
    fonts: [F[pair].head, F[pair].body],
    module,
    ...(print ? { print: true } : {}),
  };
}

const DECK: [number, number] = [1920, 1080];
const SQUARE: [number, number] = [1080, 1080];
const STORY: [number, number] = [1080, 1920];
const PORTRAIT: [number, number] = [1080, 1350];
const A4: [number, number] = [1240, 1754];
const POSTER: [number, number] = [1414, 2000];
const FLYER: [number, number] = [1275, 1650];
const CARD: [number, number] = [1050, 1500];

export const STUDIO_TEMPLATES: StudioMeta[] = [
  // Events & Wedding (12 + 3 Batch 3 decks)
  m("events", "royal-indian-wedding-suite", "Royal Indian Wedding Suite", STORY, 4, "royalMaroon", "royal", "wedding indian shaadi save-the-date haldi sangeet reception jharokha arch invite suite story"),
  m("events", "event-run-of-show", "Event Run-of-Show Deck", DECK, 5, "charcoalCitrus", "modern", "run-of-show cue sheet production schedule conference timeline deck"),
  m("events", "wedding-weekend-itinerary", "Wedding Weekend Itinerary", CARD, 3, "sage", "serifSans", "wedding itinerary schedule weekend mehendi sangeet guests"),
  m("events", "gala-dinner-menu", "Gala Dinner Menu", CARD, 2, "onyxGold", "luxe", "gala dinner menu luxury gold courses fundraiser"),
  m("events", "conference-backdrop", "Corporate Conference Backdrop", DECK, 1, "indigoTech", "modern", "conference backdrop stage summit corporate step-and-repeat"),
  m("events", "sangeet-night-poster", "Sangeet Night Poster", POSTER, 1, "midnightNeon", "festive", "sangeet wedding music dance poster bollywood"),
  m("events", "mehendi-welcome-standee", "Mehendi Welcome Standee", [1000, 2400], 1, "emeraldJewel", "royal", "mehendi welcome sign standee wedding henna lotus", true),
  m("events", "wedding-guest-rsvp", "Wedding Guest RSVP Card", CARD, 1, "blush", "classic", "rsvp form wedding guest reply card"),
  m("events", "exhibition-booth-banner", "Exhibition Booth Banner", [2880, 960], 1, "slateSaas", "saas", "exhibition booth banner expo stall trade-show", true),
  m("events", "stage-led-welcome", "Stage LED Welcome Screen", DECK, 1, "sunsetRetail", "poster", "led screen stage welcome kickoff conference"),
  m("events", "artist-lineup-poster", "Artist Lineup Poster", POSTER, 1, "charcoalCitrus", "poster", "lineup festival music concert artists poster"),
  m("events", "event-thank-you-card", "Post-Event Thank You Card", [1500, 1050], 2, "terracotta", "serifSans", "thank-you card gala donors post-event"),

  // Presentations (11 + Batch 3 Quarterly Business Review)
  m("presentations", "startup-investor-pitch", "Startup Investor Pitch Deck", DECK, 6, "midnightNeon", "modern", "pitch investor startup seed fundraising kpi charts deck"),
  m("presentations", "agency-credentials", "Creative Agency Credentials", DECK, 5, "ivoryEditorial", "editorial", "agency credentials portfolio creative studio deck"),
  m("presentations", "client-proposal-cost-sheet", "Client Proposal & Cost Sheet", DECK, 5, "oceanCorporate", "saas", "proposal cost sheet gst budget quote sheets formulas deck"),
  m("presentations", "product-launch-keynote", "Product Launch Keynote", DECK, 5, "indigoTech", "saas", "product launch keynote tech deck"),
  m("presentations", "marketing-campaign-strategy", "Marketing Campaign Strategy", DECK, 5, "coralRetail", "grotesk", "marketing campaign strategy budget channels deck"),
  m("presentations", "annual-impact-report", "Annual Impact Report", DECK, 5, "forest", "serifSans", "impact report annual ngo csr sustainability deck"),
  m("presentations", "event-sponsorship-deck", "Event Sponsorship Deck", DECK, 5, "sunsetRetail", "poster", "sponsorship sponsors festival partnership packages deck"),
  m("presentations", "workshop-training-deck", "Workshop & Training Deck", DECK, 4, "marigold", "playful", "workshop training agenda education deck"),
  m("presentations", "brand-guidelines-deck", "Brand Guidelines Deck", DECK, 5, "monoInk", "grotesk", "brand guidelines logo colour typography deck"),
  m("presentations", "portfolio-showcase", "Portfolio Showcase", DECK, 4, "blush", "fashion", "portfolio photography showcase deck"),
  m("presentations", "sales-playbook", "Sales Playbook", DECK, 4, "peacock", "saas", "sales playbook icp objections funnel deck"),

  // Social Media (12 + Batch 3 Grand Opening post and Save the Date story)
  m("social", "flash-sale-promo", "Flash Sale Promo", SQUARE, 1, "coralRetail", "anton", "instagram sale discount offer post"),
  m("social", "client-testimonial-quote", "Client Testimonial Quote", SQUARE, 1, "lavender", "serifSans", "instagram testimonial review quote post"),
  m("social", "product-spotlight-3d", "Product Spotlight", SQUARE, 1, "peacock", "saas", "instagram product spotlight 3d launch post"),
  m("social", "swipe-carousel-tips", "4-Slide Swipeable Carousel", SQUARE, 4, "sunsetRetail", "grotesk", "instagram carousel swipe tips reels post"),
  m("social", "diwali-greetings-post", "Festive Diwali Greetings", SQUARE, 1, "festiveRed", "festive", "instagram diwali deepavali festival greetings diya post"),
  m("social", "event-countdown-story", "Event Countdown Story", STORY, 1, "midnightNeon", "modern", "instagram countdown story event"),
  m("social", "bts-photo-grid-story", "Behind-the-Scenes Photo Grid", STORY, 1, "ivoryEditorial", "editorial", "instagram behind-the-scenes bts collage grid story"),
  m("social", "we-are-hiring-story", "We’re Hiring Story", STORY, 1, "slateSaas", "saas", "instagram hiring jobs careers story recruitment"),
  m("social", "weekend-offer-story", "Weekend Offer Story", STORY, 1, "marigold", "playful", "instagram offer weekend pizza story"),
  m("social", "linkedin-thought-carousel", "LinkedIn Thought-Leadership Carousel", PORTRAIT, 4, "oceanCorporate", "serifSans", "linkedin carousel thought-leadership hybrid work"),
  m("social", "linkedin-milestone-banner", "LinkedIn Company Milestone Banner", [1584, 396], 1, "onyxGold", "luxe", "linkedin banner cover milestone anniversary"),
  m("social", "youtube-podcast-thumbnail", "YouTube Podcast Thumbnail", [1280, 720], 1, "charcoalCitrus", "anton", "youtube thumbnail podcast video"),

  // Business (12 + Batch 3 Modern Resume)
  m("business", "modern-business-card", "Modern Business Card", [1050, 600], 2, "onyxGold", "luxe", "business card visiting front back", true),
  m("business", "company-letterhead", "Company Letterhead", A4, 1, "oceanCorporate", "saas", "letterhead letter corporate stationery"),
  m("business", "executive-resume", "Executive Resume / CV", A4, 1, "slateSaas", "serifSans", "resume cv executive job profile"),
  m("business", "gst-tax-invoice", "GST Tax Invoice", A4, 1, "oceanCorporate", "saas", "gst invoice tax bill cgst sgst sheet formulas rupee"),
  m("business", "project-quotation", "Project Quotation & Scope", A4, 1, "terracotta", "serifSans", "quotation quote estimate scope proposal"),
  m("business", "pricing-rate-card", "3-Tier Pricing Rate Card", A4, 1, "lavender", "saas", "pricing rate card packages tiers table"),
  m("business", "company-profile-brochure", "Company Profile Brochure", A4, 3, "peacock", "serifSans", "brochure company profile tri-page"),
  m("business", "email-newsletter-header", "Email Newsletter Header", [1200, 480], 1, "sage", "editorial", "newsletter email header banner"),
  m("business", "corporate-hiring-announcement", "Corporate Hiring Announcement", [1200, 1200], 1, "indigoTech", "modern", "hiring announcement careers jobs"),
  m("business", "certificate-of-appreciation", "Certificate of Appreciation", [1754, 1240], 1, "ivoryGold", "royal", "certificate award appreciation landscape"),
  m("business", "official-press-release", "Official Press Release", A4, 1, "monoInk", "classic", "press release media announcement news"),
  m("business", "vip-lanyard-badge", "Event VIP Lanyard Badge", [750, 1200], 1, "onyxGold", "modern", "badge lanyard id vip pass conference", true),

  // Posters & Flyers (10 + Batch 3 Jazz Night poster and Harvest Market flyer)
  m("posters", "mega-festive-sale-poster", "Mega Festive Sale Poster", POSTER, 1, "festiveRed", "anton", "sale diwali festive discount poster"),
  m("posters", "stand-up-comedy-night", "Stand-Up Comedy Night", POSTER, 1, "charcoalCitrus", "grotesk", "comedy standup open-mic poster"),
  m("posters", "box-cricket-tournament", "Box Cricket Tournament Flyer", FLYER, 1, "forest", "anton", "cricket tournament sports league flyer"),
  m("posters", "cafe-grand-launch", "Cafe Grand Launch", FLYER, 1, "terracotta", "retro", "cafe coffee launch opening flyer"),
  m("posters", "yoga-wellness-flyer", "Yoga & Wellness Studio Flyer", FLYER, 1, "sage", "serifSans", "yoga wellness studio classes schedule flyer"),
  m("posters", "tech-hackathon-poster", "Tech Hackathon Poster", POSTER, 1, "indigoTech", "tech", "hackathon tech coding poster"),
  m("posters", "real-estate-showcase", "Real Estate Property Showcase", FLYER, 1, "oceanCorporate", "classic", "real-estate property apartment launch grid flyer"),
  m("posters", "pop-up-flea-market", "Pop-Up Exhibition & Flea Market", FLYER, 1, "coralRetail", "playful", "flea market popup exhibition makers flyer"),
  m("posters", "masterclass-workshop-flyer", "Masterclass Workshop Flyer", FLYER, 1, "ivoryEditorial", "editorial", "masterclass workshop class food flyer"),
  m("posters", "charity-gala-poster", "Charity Gala Evening Poster", POSTER, 1, "royalMaroon", "luxe", "charity gala fundraiser evening poster"),

  // Invitations & Cards (8 + Batch 3 Classic Wedding Invitation)
  m("invitations", "birthday-bash-invite", "Milestone Birthday Bash Invite", CARD, 1, "sunsetRetail", "playful", "birthday party invite 30th milestone"),
  m("invitations", "baby-shower-invite", "Floral Baby Shower Invite", CARD, 1, "blush", "classic", "baby shower invite floral"),
  m("invitations", "griha-pravesh-card", "Griha Pravesh Housewarming Card", CARD, 1, "marigold", "festive", "griha-pravesh housewarming puja invite card"),
  m("invitations", "golden-anniversary-invite", "Golden Anniversary Foil Invite", CARD, 1, "onyxGold", "luxe", "anniversary golden jubilee 50th silver foil invite"),
  m("invitations", "networking-mixer-evite", "Corporate Networking Mixer E-Vite", PORTRAIT, 1, "slateSaas", "modern", "networking mixer evite corporate founders invite"),
  m("invitations", "diwali-wishes-card", "Diwali Warm Wishes Card", SQUARE, 1, "royalMaroon", "festive", "diwali wishes greeting card festival"),
  m("invitations", "eid-mubarak-card", "Eid Mubarak Crescent Card", SQUARE, 1, "emeraldJewel", "royal", "eid mubarak crescent greeting card"),
  m("invitations", "new-year-vip-pass", "New Year VIP Party Pass", [1600, 700], 1, "charcoalCitrus", "poster", "new-year nye party pass ticket vip", true),

  // Menus, Catalogs & Forms (6)
  m("menus", "fine-dining-menu", "Fine Dining Menu", CARD, 2, "emeraldJewel", "luxe", "menu restaurant fine-dining tasting"),
  m("menus", "cafe-bakery-price-board", "Cafe & Bakery Price Board", DECK, 1, "charcoalCitrus", "retro", "menu board cafe bakery price list"),
  m("menus", "wedding-catering-menu", "Wedding Catering Package Menu", A4, 1, "royalMaroon", "royal", "catering wedding menu packages per-plate table"),
  m("menus", "product-lookbook-catalog", "Product Lookbook Catalog", A4, 3, "ivoryEditorial", "fashion", "lookbook catalog product fashion collection grid"),
  m("menus", "client-feedback-nps", "Client Feedback & NPS Survey", PORTRAIT, 1, "peacock", "saas", "form survey feedback nps questionnaire"),
  m("menus", "event-lead-registration", "Event Lead & Registration Card", PORTRAIT, 1, "lavender", "modern", "form lead registration signup expo"),

  // Infographics & Data (6)
  m("infographics", "financial-growth-report", "Financial Growth Report", A4, 2, "oceanCorporate", "saas", "finance report growth revenue charts kpi rupee"),
  m("infographics", "product-roadmap", "Product Roadmap & Milestones", DECK, 1, "midnightNeon", "modern", "roadmap milestones timeline product"),
  m("infographics", "comparison-matrix", "Side-by-Side Comparison Matrix", PORTRAIT, 1, "slateSaas", "saas", "comparison matrix plans table versus"),
  m("infographics", "five-step-process", "5-Step Process Flow", POSTER, 1, "coralRetail", "playful", "process steps flow how-it-works infographic"),
  m("infographics", "social-analytics-snapshot", "Social Analytics Snapshot", DECK, 1, "indigoTech", "saas", "social analytics instagram dashboard report"),
  m("infographics", "survey-insights-dashboard", "Survey Insights Dashboard", DECK, 2, "sage", "serifSans", "survey insights dashboard employee pulse"),
];
