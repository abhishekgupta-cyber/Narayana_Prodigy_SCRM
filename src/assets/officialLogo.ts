// Official Narayana Prodigy Logo (949 x 293 transparent PNG)
// Always loaded directly from same-origin /assets/logo.png without base64 fallback.
export const OFFICIAL_LOGO_URL = '/assets/logo.png';
export const OFFICIAL_LOGO_WIDTH = 949;
export const OFFICIAL_LOGO_HEIGHT = 293;
export const OFFICIAL_LOGO_ASPECT_RATIO = 949 / 293;

let cachedLogoBytes: Uint8Array | null = null;
let inflightLogoPromise: Promise<Uint8Array | null> | null = null;

function waitForImageElement(src: string): Promise<void> {
  return new Promise((resolve) => {
    if (typeof Image === 'undefined') {
      resolve();
      return;
    }
    const img = new Image();
    img.onload = () => {
      if (typeof img.decode === 'function') {
        img.decode().then(() => resolve(), () => resolve());
      } else {
        resolve();
      }
    };
    img.onerror = () => resolve();
    img.src = src;
  });
}

export async function loadOfficialLogoBytes(): Promise<Uint8Array | null> {
  if (cachedLogoBytes) return cachedLogoBytes;
  if (inflightLogoPromise) return inflightLogoPromise;

  inflightLogoPromise = (async () => {
    try {
      if (typeof window !== 'undefined' && typeof fetch === 'function') {
        const [, res] = await Promise.all([
          waitForImageElement(OFFICIAL_LOGO_URL),
          fetch(OFFICIAL_LOGO_URL, { cache: 'force-cache' }),
        ]);
        if (!res.ok) return null;
        const buf = await res.arrayBuffer();
        const bytes = new Uint8Array(buf);
        if (bytes.byteLength > 0) {
          cachedLogoBytes = bytes;
          return bytes;
        }
        return null;
      }

      // Node CLI verification environment (no DOM/same-origin HTTP server)
      const fsModName = 'fs';
      const pathModName = 'path';
      const fsMod = await import(/* @vite-ignore */ fsModName);
      const pathMod = await import(/* @vite-ignore */ pathModName);
      const filePath = pathMod.join(process.cwd(), 'public', 'assets', 'logo.png');
      if (fsMod.existsSync(filePath)) {
        const buf = fsMod.readFileSync(filePath);
        const bytes = new Uint8Array(buf);
        if (bytes.byteLength > 0) {
          cachedLogoBytes = bytes;
          return bytes;
        }
      }
      return null;
    } catch {
      return null;
    } finally {
      inflightLogoPromise = null;
    }
  })();

  return inflightLogoPromise;
}
