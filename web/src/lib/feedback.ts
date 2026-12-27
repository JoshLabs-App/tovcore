/** Only our uploaded JPEG paths may become image URLs; never render arbitrary user URLs. */
export function screenshotUrl(path: string): string | null {
  return /^originals\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[a-z0-9]{12}\.jpg$/.test(path)
    ? `https://dl.tovcore.com/${path}` : null;
}
