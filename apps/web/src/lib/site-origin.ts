/*
  The production site. Demo brand photos are served from its
  public/demo-brands, and an email built where no request origin is at hand
  (an agent's test send) points its image proxy URLs here, because a sent
  email has to work wherever it is opened.
*/
export const PRODUCTION_SITE_ORIGIN = "https://flockto.email";
