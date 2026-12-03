// The v0.3.0 calls the screens use (docs/IPC.md): addresses, envelope, site, terms.
// All of them exist in electron/preload.js; this module only names them in one place and settles shapes.
export const xapi = {
  addresses: api.addresses,
  envelope: api.envelope,
  site: api.site,
  terms: api.terms,
  hasPreview: typeof api.envelope.preview === 'function',
};

/** `{ presets: [{ id, label, widthMm, heightMm }], custom: { minWidthMm, minHeightMm, maxWidthMm, maxHeightMm } }` */
export async function envelopeSizes() {
  const r = await api.envelope.sizes();
  return { presets: r.presets || [], custom: r.custom || null };
}
