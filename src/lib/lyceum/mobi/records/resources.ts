import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type sharpType from "sharp";
import { textualResourcePath } from "../../package/paths";
import type { LyceumPackage, LyceumTextualResource } from "../../schema/types";
import { resolveKindleFirmwareProfile, type KindleFirmwareProfile } from "../../kindle/firmwareQuirks";

type SharpFactory = typeof sharpType;
const require = createRequire(import.meta.url);
/** MathJax draws with 1000 units per em, whatever the declared size. */
const MATHJAX_UNITS_PER_EM = 1000;
/** Sharp on a 300 ppi screen at the larger reading sizes. */
const EQUATION_PIXELS_PER_EM = 80;
/** libvips works on the four threads of Node's pool. */
const PARALLEL_IMAGES = 4;
let sharpFactoryPromise: Promise<SharpFactory> | null = null;

export interface KindleImagePreparation {
  pkg: LyceumPackage;
  convertedImageCount: number;
  resizedImageCount: number;
  thumbnailGenerated: boolean;
  firmwareProfile: string;
  warnings: string[];
}

async function getSharp(): Promise<SharpFactory> {
  sharpFactoryPromise ||= Promise.resolve(require("sharp") as SharpFactory);
  return sharpFactoryPromise;
}

export function hydrateTextualResources(pkg: LyceumPackage): LyceumPackage {
  if (!pkg.textual?.resources?.length) return pkg;

  return {
    ...pkg,
    textual: {
      ...pkg.textual,
      resources: pkg.textual.resources.map((resource) => {
        if (resource.data) return resource;
        try {
          return {
            ...resource,
            data: fs.readFileSync(textualResourcePath(pkg.rootPath, resource.href)),
          };
        } catch {
          return resource;
        }
      }),
    },
  };
}

function resourceBytes(resource: LyceumTextualResource): Uint8Array | null {
  if (resource.data instanceof ArrayBuffer) return new Uint8Array(resource.data);
  if (resource.data) return new Uint8Array(resource.data.buffer, resource.data.byteOffset, resource.data.byteLength);
  return null;
}

function hasManifestProperty(resource: LyceumTextualResource, property: string) {
  return Boolean(resource.properties?.split(/\s+/).includes(property));
}

function appendManifestProperty(properties: string | undefined, property: string) {
  const parts = (properties || "").split(/\s+/).filter(Boolean);
  if (!parts.includes(property)) parts.push(property);
  return parts.join(" ");
}

function thumbnailHrefFor(resource: LyceumTextualResource) {
  const parsed = path.posix.parse(resource.href.replace(/\\/g, "/"));
  const directory = parsed.dir ? `${parsed.dir}/` : "resources/";
  const baseName = parsed.name || resource.id || "cover";
  return `${directory}${baseName}-thumbnail.jpg`;
}

async function convertImageForKindle(resource: LyceumTextualResource, profile: KindleFirmwareProfile): Promise<{
  resource: LyceumTextualResource;
  converted: boolean;
  resized: boolean;
}> {
  const data = resourceBytes(resource);
  if (!data || data.length === 0 || !resource.mediaType.startsWith("image/")) {
    return { resource, converted: false, resized: false };
  }

  const normalizedType = resource.mediaType.toLowerCase();
  const sharp = await getSharp();
  let source = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  let metadata = await sharp(source, { animated: normalizedType === "image/gif" }).metadata();
  const sourceEdge = Math.max(metadata.width || 0, metadata.height || 0);
  if (metadata.format === "svg") {
    // Equations often declare sizes of tens of thousands of pixels. Drawing
    // them that large only to shrink them afterwards took minutes per book,
    // so the vector is drawn at its final size.
    const unitsPerEm = /\bid="MJX-/.test(source.toString("latin1")) ? MATHJAX_UNITS_PER_EM : 0;
    const wantedEdge = Math.min(profile.maxImageEdge, unitsPerEm ? Math.ceil(sourceEdge * (EQUATION_PIXELS_PER_EM / unitsPerEm)) : sourceEdge);
    if (wantedEdge < sourceEdge) {
      const density = Math.max(1, (metadata.density || 72) * (wantedEdge / sourceEdge));
      source = await sharp(source, { density }).png({ compressionLevel: 1 }).toBuffer();
      metadata = await sharp(source).metadata();
    }
  }
  const longestEdge = Math.max(metadata.width || 0, metadata.height || 0);
  // An alpha channel that is fully opaque (e.g. rendered PDF pages) is dead
  // weight: multi-MB RGBA PNGs stall the Kindle renderer. Those become JPEG.
  const hasAlpha = Boolean(metadata.hasAlpha);
  const needsTransparency = hasAlpha && !(await sharp(source, { animated: false }).stats()).isOpaque;
  const opaqueAlpha = hasAlpha && !needsTransparency;
  const tooLarge = longestEdge > profile.maxImageEdge || data.length > profile.maxImageBytes;
  const shouldConvert = !profile.safeImageTypes.has(normalizedType) || opaqueAlpha;

  if (!tooLarge && !shouldConvert) {
    return { resource, converted: false, resized: false };
  }

  const base = sharp(source, { animated: false }).rotate();
  const resized = longestEdge > profile.maxImageEdge
    ? base.resize({
      width: profile.maxImageEdge,
      height: profile.maxImageEdge,
      fit: "inside",
      withoutEnlargement: true,
    })
    : base;
  let output: Buffer;
  let mediaType: string;
  if (needsTransparency) {
    // Drawings compress as well at level 6, several times faster.
    output = await resized.png({ compressionLevel: normalizedType === "image/svg+xml" ? 6 : 9, palette: data.length > profile.maxImageBytes }).toBuffer();
    mediaType = "image/png";
  } else {
    output = await resized.flatten({ background: "#ffffff" }).jpeg({ quality: 85, mozjpeg: true }).toBuffer();
    mediaType = "image/jpeg";
    // Still above the budget: step quality down rather than ship a huge record.
    for (const quality of [75, 65, 55]) {
      if (output.length <= profile.maxImageBytes) break;
      output = await sharp(output).jpeg({ quality, mozjpeg: true }).toBuffer();
    }
  }

  return {
    resource: {
      ...resource,
      mediaType,
      data: Uint8Array.from(output),
    },
    converted: shouldConvert || mediaType !== normalizedType,
    resized: sourceEdge > profile.maxImageEdge,
  };
}

async function buildCoverThumbnail(coverResource: LyceumTextualResource, profile: KindleFirmwareProfile): Promise<LyceumTextualResource | null> {
  const data = resourceBytes(coverResource);
  if (!data || data.length === 0) return null;

  const sharp = await getSharp();
  const output = await sharp(Buffer.from(data), { animated: false })
    .rotate()
    .resize({
      width: profile.thumbnailWidth,
      height: profile.thumbnailHeight,
      fit: "inside",
      withoutEnlargement: true,
    })
    .jpeg({ quality: 80, mozjpeg: true })
    .toBuffer();

  return {
    id: `${coverResource.id || "cover"}-thumbnail`,
    href: thumbnailHrefFor(coverResource),
    mediaType: "image/jpeg",
    properties: "kindle-thumbnail",
    data: Uint8Array.from(output),
  };
}

export async function prepareKindleImages(pkg: LyceumPackage, profileId?: string): Promise<KindleImagePreparation> {
  const profile = resolveKindleFirmwareProfile(profileId);
  if (!pkg.textual?.resources?.length) {
    return {
      pkg,
      convertedImageCount: 0,
      resizedImageCount: 0,
      thumbnailGenerated: false,
      firmwareProfile: profile.id,
      warnings: [],
    };
  }

  const warnings: string[] = [];
  let convertedImageCount = 0;
  let resizedImageCount = 0;
  const sources = pkg.textual.resources;
  const resources = [...sources];

  // Each conversion decodes a whole image, so only a few run at once.
  let next = 0;
  const work = async () => {
    while (next < sources.length) {
      const index = next;
      next += 1;
      const resource = sources[index]!;
      if (!resource.mediaType.startsWith("image/")) continue;
      try {
        const prepared = await convertImageForKindle(resource, profile);
        resources[index] = prepared.resource;
        if (prepared.converted) convertedImageCount += 1;
        if (prepared.resized) resizedImageCount += 1;
      } catch (error) {
        warnings.push(`Imagem ${resource.href} nao pode ser preparada para Kindle (${error instanceof Error ? error.message : "erro desconhecido"}); sera omitida se o formato nao for suportado.`);
      }
    }
  };
  await Promise.all(Array.from({ length: PARALLEL_IMAGES }, work));

  const coverResource = resources.find((resource) => hasManifestProperty(resource, "cover-image"));
  let thumbnailGenerated = false;
  if (coverResource && !resources.some((resource) => hasManifestProperty(resource, "kindle-thumbnail"))) {
    try {
      const thumbnail = await buildCoverThumbnail(coverResource, profile);
      if (thumbnail) {
        resources.push({
          ...thumbnail,
          properties: appendManifestProperty(thumbnail.properties, "kindle-thumbnail"),
        });
        thumbnailGenerated = true;
      }
    } catch (error) {
      warnings.push(`Thumbnail Kindle da capa ${coverResource.href} nao pode ser gerado (${error instanceof Error ? error.message : "erro desconhecido"}).`);
    }
  }

  return {
    pkg: {
      ...pkg,
      textual: {
        ...pkg.textual,
        resources,
      },
    },
    convertedImageCount,
    resizedImageCount,
    thumbnailGenerated,
    firmwareProfile: profile.id,
    warnings,
  };
}
