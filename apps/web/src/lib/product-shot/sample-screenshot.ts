/*
  A neutral, built-in app screenshot (an SVG drawing of a dashboard) for
  the art direction picker when a brand has no scraped images yet, so every
  style still previews on something that looks like real product UI.
*/

export const SAMPLE_SCREENSHOT_SIZE = { width: 1440, height: 900 } as const;

const SAMPLE_SCREENSHOT_SVG = [
  `<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="900" viewBox="0 0 1440 900">`,
  `<rect width="1440" height="900" fill="#f7f7f9"/>`,
  `<rect width="232" height="900" fill="#ffffff"/><rect x="232" width="1" height="900" fill="#ececf1"/>`,
  `<rect x="28" y="28" width="26" height="26" rx="8" fill="#8b8ba0"/><rect x="66" y="35" width="74" height="12" rx="6" fill="#2a2a35"/>`,
  `<rect x="16" y="84" width="200" height="34" rx="8" fill="#eeeef3"/>`,
  ...[0, 1, 2, 3, 4].map(
    (index) => `<rect x="30" y="${96 + index * 44}" width="${[90, 110, 84, 120, 70][index]}" height="10" rx="5" fill="${index === 0 ? "#3a3a48" : "#a5a5b5"}"/>`,
  ),
  `<rect x="268" y="36" width="260" height="20" rx="10" fill="#17171c"/><rect x="268" y="68" width="340" height="11" rx="5.5" fill="#9a9aac"/>`,
  `<rect x="1180" y="36" width="96" height="38" rx="9" fill="#ffffff" stroke="#e3e3ea"/><rect x="1288" y="36" width="124" height="38" rx="9" fill="#2a2a35"/>`,
  ...[0, 1, 2, 3].map(
    (index) =>
      `<rect x="${268 + index * 290}" y="112" width="274" height="124" rx="14" fill="#ffffff" stroke="#ececf1"/>` +
      `<rect x="${290 + index * 290}" y="134" width="80" height="10" rx="5" fill="#a5a5b5"/>` +
      `<rect x="${290 + index * 290}" y="160" width="${[150, 110, 120, 90][index]}" height="24" rx="8" fill="#17171c"/>` +
      `<rect x="${290 + index * 290}" y="200" width="70" height="10" rx="5" fill="${index === 3 ? "#e5484d" : "#30a46c"}"/>`,
  ),
  `<rect x="268" y="256" width="736" height="612" rx="14" fill="#ffffff" stroke="#ececf1"/>`,
  `<rect x="290" y="280" width="150" height="12" rx="6" fill="#2a2a35"/>`,
  `<path d="M290 700 C360 690 400 640 460 648 C540 660 570 590 640 586 C700 582 740 620 800 590 C870 556 900 520 980 500 L980 840 L290 840Z" fill="#8b8ba0" fill-opacity="0.16"/>`,
  `<path d="M290 700 C360 690 400 640 460 648 C540 660 570 590 640 586 C700 582 740 620 800 590 C870 556 900 520 980 500" fill="none" stroke="#5c5c70" stroke-width="4"/>`,
  `<rect x="1024" y="256" width="388" height="612" rx="14" fill="#ffffff" stroke="#ececf1"/>`,
  `<rect x="1046" y="280" width="130" height="12" rx="6" fill="#2a2a35"/>`,
  ...[0, 1, 2, 3, 4, 5].map(
    (index) =>
      `<circle cx="1062" cy="${336 + index * 58}" r="15" fill="${["#fde68a", "#c7d2fe", "#fbcfe8", "#bbf7d0", "#fed7aa", "#e5e7eb"][index]}"/>` +
      `<rect x="1090" y="${331 + index * 58}" width="${[120, 140, 90, 130, 110, 100][index]}" height="10" rx="5" fill="#3a3a48"/>` +
      `<rect x="1350" y="${326 + index * 58}" width="40" height="20" rx="10" fill="#eeeef3"/>`,
  ),
  `</svg>`,
].join("");

export const SAMPLE_SCREENSHOT_URL = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(SAMPLE_SCREENSHOT_SVG)}`;
