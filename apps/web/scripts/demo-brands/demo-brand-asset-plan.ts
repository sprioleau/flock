/*
  The curated source URLs behind public/demo-brands/<slug>/. Every URL was
  read from the brand's live homepage (see collect-homepage-images.ts) in
  December 2026.
*/
export interface DemoBrandAssetSource {
  file: string;
  url: string;
  background?: string;
  isPassthrough?: boolean;
}

export interface DemoBrandAssetPlan {
  slug: string;
  assets: DemoBrandAssetSource[];
}

const PATAGONIA_CDN = "https://www.patagonia.com.au/cdn/shop/files";
const STARBUCKS_CDN = "https://cloudassets.starbucks.com/is/image/sbuxcorp";
const STARBUCKS_SIZE = "?wid=1600&fmt=jpeg&qlt=85";
const ALLBIRDS_CDN = "https://www.allbirds.com/cdn/shop/files";

export const DEMO_BRAND_ASSET_PLAN: DemoBrandAssetPlan[] = [
  {
    slug: "patagonia",
    assets: [
      { file: "hero-surf.jpg", url: `${PATAGONIA_CDN}/68bf2a8b122f7956d0f958d92b52d771b7a20764_1920x.jpg?v=1793231213` },
      { file: "hero-synchilla.jpg", url: `${PATAGONIA_CDN}/S26_BFCM_HP_Banner_01_1920x.jpg?v=1794890236` },
      { file: "lifestyle-canoes.jpg", url: `${PATAGONIA_CDN}/RJ_Hero_Image_Little_Canoes_01_c70db971-b546-4bda-bb83-74f4591b6a44.jpg?v=1789953268` },
      { file: "lifestyle-climbing.jpg", url: `${PATAGONIA_CDN}/sport4.jpg?v=1648010503` },
      { file: "lifestyle-repair.jpg", url: `${PATAGONIA_CDN}/Homepage_Banner_-_Mobile-2_92c472ca-bb12-4e6e-ab81-8a8da1395d9b.jpg?v=1778473422` },
      { file: "product-torrentshell.jpg", url: "https://cdn.shopify.com/s/files/1/1605/8669/files/85241_GEMG_BK1.jpg?v=1772710258", background: "#f5f5f5" },
      { file: "product-synchilla.jpg", url: "https://cdn.shopify.com/s/files/1/1605/8669/files/25551_OTSM_GNL1.jpg?v=1787105097", background: "#f5f5f5" },
      { file: "product-fjord-flannel.jpg", url: "https://cdn.shopify.com/s/files/1/1605/8669/files/42410_PSHB.jpg", background: "#f5f5f5" },
      { file: "social-card.jpg", url: `${PATAGONIA_CDN}/classic_patagonia_2_332edfff-2c4c-48ae-98a0-0dbd8fdc3511.jpg?v=1636785812` },
      { file: "favicon.png", url: `${PATAGONIA_CDN}/favicon_32x32.png?v=1685686479`, isPassthrough: true },
    ],
  },
  {
    slug: "starbucks",
    assets: [
      { file: "hero-holiday-cups.jpg", url: `${STARBUCKS_CDN}/HolidayLaunch_Homepage_US${STARBUCKS_SIZE}` },
      { file: "hero-snowcap-collection.jpg", url: `${STARBUCKS_CDN}/FY27HolidayOwned-SnowcapCollection-Homepage-IMG${STARBUCKS_SIZE}` },
      { file: "product-holiday-treats.jpg", url: `${STARBUCKS_CDN}/001_Sugarplumcheesedanishsnowmancookiecranberryblissbar-HomepageWebsiteStripe-IMG-2${STARBUCKS_SIZE}` },
      { file: "lifestyle-starbucks-shop.jpg", url: `${STARBUCKS_CDN}/FY27_Starbucks_Shop_Web_Stripe${STARBUCKS_SIZE}` },
      { file: "detail-holiday-blend.jpg", url: `${STARBUCKS_CDN}/001_HolidayBlend-HomepageWebsiteStripe-IMG-9${STARBUCKS_SIZE}` },
      { file: "detail-egift-cards.jpg", url: `${STARBUCKS_CDN}/Frame-90${STARBUCKS_SIZE}` },
      { file: "logo.svg", url: "https://www.starbucks.com/assets/icons/siren.svg" },
      { file: "social-card.png", url: "https://www.starbucks.com/assets/icons/summary_square.png", isPassthrough: true },
      { file: "favicon.png", url: "https://www.starbucks.com/apple-touch-icon.png", isPassthrough: true },
    ],
  },
  {
    slug: "allbirds",
    assets: [
      { file: "hero-holiday-gifts.jpg", url: `${ALLBIRDS_CDN}/25Q4_Holiday_Site_Homepage_Hero_Group_Desktop_16x9_V2.jpg?v=1764615196&width=2560` },
      { file: "lifestyle-cruiser.jpg", url: `${ALLBIRDS_CDN}/Men_s_Cruiser_-_Shadow_Blue_Natural_White_Sole_-A12856M110_PROMO_TILE.jpg?v=1793129044&width=1600` },
      { file: "lifestyle-terralux.jpg", url: `${ALLBIRDS_CDN}/26Q1_Terralux_Collections-TilePromo-4Grid-1x1_AssetName_Desktop_2x3_02_f21a1dc1-4f9e-41d4-91bf-d20e262540ec.jpg?v=1793128596&width=1600` },
      { file: "lifestyle-wool-cruiser-waterproof.jpg", url: `${ALLBIRDS_CDN}/Women_s_Wool_Cruiser_Waterproof_-_Natural_Black_Natural_Black_Sole_-A11779W090_MOBILE_BANNER.jpg?v=1793820550&width=1600` },
      { file: "product-runner-nz-slip-on.jpg", url: `${ALLBIRDS_CDN}/A12622_26Q1_Runner-NZ-Slip-On-Mushroom-Mushroom_PDP_LEFT.png?v=1768951251&width=1600`, background: "#f5f4f2" },
      { file: "product-canvas-cruiser.jpg", url: `${ALLBIRDS_CDN}/A12852_26Q1_Cruiser-Canvas-Sea-Spray-Natural-White-Sole_PDP_LEFT_55c168b7-1ef8-43d8-8516-aa8a1a0c633f.png?width=1600`, background: "#f5f4f2" },
      { file: "social-card.jpg", url: "https://www.allbirds.com/cdn/shop/files/logo-seo.jpg?v=1753720776" },
      { file: "favicon.png", url: "https://www.allbirds.com/cdn/shop/files/favicon.png?v=1719584207", isPassthrough: true },
    ],
  },
];

/*
  The Patagonia and Allbirds wordmarks are inline SVGs in each site's header
  (no standalone file URL), so they were captured from the rendered DOM with
  Playwright and saved directly as public/demo-brands/<slug>/logo.svg.
*/
