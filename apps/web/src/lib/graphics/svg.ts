import type { Box, GraphicLayout } from "./layout";

/*
  A layout as SVG markup. The editor shows this very markup and the server
  rasterizes it, with each image's address swapped for its bytes.
*/

function attribute(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function round(value: number): string {
  return String(Math.round(value * 100) / 100);
}

function rect(box: Box, extra = ""): string {
  return `<rect x="${round(box.x)}" y="${round(box.y)}" width="${round(box.width)}" height="${round(box.height)}"${extra}/>`;
}

/*
  Shows only the inked part of a file, at exactly the given box.
*/
function croppedImage({ box, source, href, extra = "" }: { box: Box; source: { width: number; height: number; crop: Box }; href: string; extra?: string }): string {
  const viewBox = [source.crop.x * source.width, source.crop.y * source.height, source.crop.width * source.width, source.crop.height * source.height]
    .map(round)
    .join(" ");
  return `<svg x="${round(box.x)}" y="${round(box.y)}" width="${round(box.width)}" height="${round(box.height)}" viewBox="${viewBox}" preserveAspectRatio="none"${extra}><image href="${attribute(href)}" width="${round(source.width)}" height="${round(source.height)}" preserveAspectRatio="none"/></svg>`;
}

function tintMatrix(color: string): string {
  const [red, green, blue] = [1, 3, 5].map((start) => (Number.parseInt(color.slice(start, start + 2), 16) / 255).toFixed(4));
  return `0 0 0 0 ${red} 0 0 0 0 ${green} 0 0 0 0 ${blue} 0 0 0 1 0`;
}

export function buildGraphicSvg({
  layout,
  idPrefix = "g",
  resolveHref = (url) => url,
}: {
  layout: GraphicLayout;
  /*
    Unique per drawing when several share a page.
  */
  idPrefix?: string;
  resolveHref?: (url: string) => string;
}): string {
  const { width, height } = layout.canvas;
  const defs: string[] = [];
  const body: string[] = [rect({ x: 0, y: 0, width, height }, ` fill="${layout.ground}"`)];

  if (layout.field !== null) {
    body.push(rect(layout.field, ` fill="${layout.field.color}" fill-opacity="${layout.field.opacity}"`));
  }

  if (layout.product !== null) {
    const { product } = layout;
    const centerX = product.x + product.width / 2;
    const centerY = product.y + product.height / 2;
    const transform = product.rotation === 0 ? "" : ` transform="rotate(${product.rotation} ${round(centerX)} ${round(centerY)})"`;
    const shadowId = `${idPrefix}-shadow`;
    const href = resolveHref(product.source.url);
    if (product.source.isCutout) {
      defs.push(
        `<filter id="${shadowId}" x="-20%" y="-10%" width="140%" height="130%"><feGaussianBlur stdDeviation="${round(width * 0.018)}"/></filter>`,
        `<filter id="${idPrefix}-black" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="${tintMatrix("#000000")}"/></filter>`,
      );
      const shadow = croppedImage({ box: { ...product, y: product.y + width * 0.02 }, source: product.source, href, extra: ` filter="url(#${idPrefix}-black)"` });
      body.push(`<g data-part="product"${transform}><g filter="url(#${shadowId})" opacity="0.28">${shadow}</g>${croppedImage({ box: product, source: product.source, href })}</g>`);
    } else {
      defs.push(
        `<filter id="${shadowId}" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="${round(width * 0.026)}"/></filter>`,
        `<clipPath id="${idPrefix}-clip">${rect(product, ` rx="${round(product.radius)}"`)}</clipPath>`,
      );
      const shadow = product.radius === 0 ? "" : rect({ ...product, y: product.y + width * 0.018 }, ` rx="${round(product.radius)}" fill="#000000" fill-opacity="0.3" filter="url(#${shadowId})"`);
      body.push(
        `<g data-part="product"${transform}>${shadow}<g clip-path="url(#${idPrefix}-clip)">${croppedImage({ box: product, source: product.source, href })}</g></g>`,
      );
    }
  }

  if (layout.panel !== null) {
    body.push(rect(layout.panel, ` rx="${round(layout.panel.radius)}" fill="${layout.panel.color}"`));
  }

  if (layout.logo !== null) {
    const { logo } = layout;
    if (logo.tint !== null) {
      defs.push(`<filter id="${idPrefix}-logo" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="${tintMatrix(logo.tint)}"/></filter>`);
    }
    const image = croppedImage({ box: logo, source: logo.source, href: resolveHref(logo.source.url) });
    body.push(logo.tint === null ? image : `<g filter="url(#${idPrefix}-logo)">${image}</g>`);
  }

  if (layout.tag !== null) {
    body.push(rect(layout.tag, ` rx="${round(layout.tag.height / 2)}" fill="${layout.tag.color}" fill-opacity="0.16"`));
  }
  if (layout.cta !== null) {
    body.push(rect(layout.cta, ` rx="${round(layout.cta.height / 2)}" fill="${layout.cta.color}"`));
  }
  for (const text of layout.texts) {
    body.push(`<path d="${text.path}" fill="${text.color}"${text.opacity === 1 ? "" : ` fill-opacity="${text.opacity}"`}/>`);
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${defs.length === 0 ? "" : `<defs>${defs.join("")}</defs>`}${body.join("")}</svg>`;
}
